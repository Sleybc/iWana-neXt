import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  type ContractResponse,
  type PortalSearchIdentifierKind,
  type PortalSearchItem,
} from '@iwana/shared';
import { IPrivacyMarksReadPort } from '../../privacy/ports/privacy-marks-read.port';
import {
  applyPortalSearchStatementTimeout,
  escapePortalSearchLikePattern,
  PortalSearchProviderMarker,
  type PortalSearchExecution,
  type PortalSearchProvider,
  type PortalSearchProviderResult,
} from '../../search/ports/portal-search-provider.port';
import {
  canSeeBlockedTitulars,
  portalSearchPrivacy,
  portalSearchText,
} from './crm-portal-search.util';

type ContractStatus = ContractResponse['status'];

interface ContractRow {
  id: string;
  subscriber_id: string;
  alias: string | null;
  status: ContractStatus;
  matched_field: 'alias' | 'address';
  plan_name: string | null;
  municipality: string | null;
  anonymized_at: Date | null;
  blocked: boolean;
  total: string;
}

/**
 * Contratos por alias y dirección de instalación; la dirección no se devuelve (ADR-119 §2.1).
 * Permiso copiado de `GET /crm/contracts` (`ContractsController.findAll`).
 */
@PortalSearchProviderMarker()
@Injectable()
export class ContractsPortalSearchProvider implements PortalSearchProvider {
  readonly group = 'contract' as const;
  readonly requiredPermission = AccessPermissionKey.CRM_CONTRACTS_READ;
  readonly identifierKinds: PortalSearchIdentifierKind[] = [];
  readonly searchesText = true;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(IPrivacyMarksReadPort) private readonly privacyMarks: IPrivacyMarksReadPort,
  ) {}

  async search({
    query,
    actor,
    limit,
    budgetMs,
  }: PortalSearchExecution): Promise<PortalSearchProviderResult> {
    const text = query.text;
    if (!text) return { items: [], total: 0, blockedServed: 0 };
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const canSeeBlocked = canSeeBlockedTitulars(actor.permissions);
    // ADR-120 D-3 (SR5-08): buscar por dirección y mostrar el municipio revela datos de dirección.
    const canAddress = actor.permissions.has(AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST);
    const addressMatch = canAddress ? " OR c.installation_address ILIKE $3 ESCAPE '\\'" : '';
    // D5: el titular del contrato bloqueado o anonimizado se excluye en el SQL.
    const visibility = canSeeBlocked
      ? ''
      : 'AND s.anonymized_at IS NULL AND (s.party_id IS NULL OR s.party_id <> ALL($2::uuid[]))';

    const rows = await runInTenantSchema(this.dataSource, schemaName, async (queryRunner) => {
      await applyPortalSearchStatementTimeout(queryRunner, budgetMs);
      // Las marcas se leen en la misma transacción: mismo `statement_timeout` y una sola conexión.
      const blockedPartyIds = await this.privacyMarks.partyIdsWithActiveMark('DATOS_BLOQUEADOS', {
        manager: queryRunner.manager,
      });
      return (await queryRunner.query(
        `SELECT c.id, c.subscriber_id, c.alias, c.status::text AS status,
                CASE WHEN c.alias ILIKE $3 ESCAPE '\\' THEN 'alias' ELSE 'address' END AS matched_field,
                COALESCE(c.plan_snapshot_json->>'name', c.plan_snapshot_json->>'planName') AS plan_name,
                c.installation_city AS municipality, s.anonymized_at,
                COALESCE(s.party_id = ANY($2::uuid[]), false) AS blocked,
                COUNT(*) OVER () AS total
           FROM contracts c
           JOIN subscribers s ON s.id = c.subscriber_id AND s.tenant_id = c.tenant_id
          WHERE c.tenant_id = $1
            AND c.deleted_at IS NULL
            AND s.deleted_at IS NULL
            ${visibility}
            AND (c.alias ILIKE $3 ESCAPE '\\'${addressMatch})
          ORDER BY c.alias, c.id
          LIMIT $4`,
        [tenantId, blockedPartyIds, `%${escapePortalSearchLikePattern(text)}%`, limit],
      )) as ContractRow[];
    });

    let blockedServed = 0;
    const items = rows.map((row): PortalSearchItem => {
      const privacy = portalSearchPrivacy(row.anonymized_at, row.blocked);
      if (privacy !== 'none') blockedServed += 1;
      return {
        type: 'contract' as const,
        id: row.id,
        // §2.1 y spec P-7: alias y municipio se ocultan si el titular está bloqueado o anonimizado.
        title: privacy === 'none' ? portalSearchText(row.alias) : null,
        privacy,
        subscriberId: row.subscriber_id,
        status: row.status,
        planName: portalSearchText(row.plan_name),
        municipality: privacy === 'none' && canAddress ? portalSearchText(row.municipality) : null,
        // Con el titular protegido el alias no se muestra: tampoco se revela que coincidió por él.
        matchedField: privacy === 'none' ? row.matched_field : null,
        matchedBy: null,
      };
    });
    return { items, total: Number(rows[0]?.total ?? 0), blockedServed };
  }
}
