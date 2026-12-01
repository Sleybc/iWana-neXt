import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  type AcquisitionChannel,
  ExpedienteStatus,
  UserRole,
  type PortalSearchIdentifierKind,
  type PortalSearchItem,
} from '@iwana/shared';
import { hashDocumentNumber } from '../../../common/crypto/hash-document.util';
import { resolvePiiHashKey } from '../../../common/crypto/pii-hash-key.util';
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
  documentVariants,
  portalSearchPrivacy,
  portalSearchText,
} from './crm-portal-search.util';

interface OpportunityRow {
  id: string;
  full_name: string | null;
  status: ExpedienteStatus;
  channel: AcquisitionChannel;
  municipality: string | null;
  created_at: Date;
  anonymized_at: Date | null;
  blocked: boolean;
  matched_by: PortalSearchIdentifierKind | null;
  total: string;
}

/**
 * Oportunidades comerciales = expedientes de CRM (ADR-067 cl. 4; `OpportunitiesModule` está
 * desmontado). Roles y permiso copiados de `GET /crm/expedientes` (`ExpedientesController.findAll`).
 */
@PortalSearchProviderMarker()
@Injectable()
export class OpportunitiesPortalSearchProvider implements PortalSearchProvider {
  readonly group = 'opportunity' as const;
  readonly requiredRoles = [
    UserRole.ADMIN,
    UserRole.NOC,
    UserRole.SALES,
    UserRole.SUPPORT,
    UserRole.AUDITOR,
  ];
  readonly requiredPermission = AccessPermissionKey.CRM_EXPEDIENTES_READ;
  readonly identifierKinds: PortalSearchIdentifierKind[] = ['document'];
  readonly searchesText = true;

  private readonly piiHashKey: Buffer;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    configService: ConfigService,
    @Inject(IPrivacyMarksReadPort) private readonly privacyMarks: IPrivacyMarksReadPort,
  ) {
    this.piiHashKey = resolvePiiHashKey(configService);
  }

  async search({
    query,
    actor,
    limit,
    budgetMs,
  }: PortalSearchExecution): Promise<PortalSearchProviderResult> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const canSeeBlocked = canSeeBlockedTitulars(actor.permissions);
    const document = query.identifiers.get('document');
    const blocked = `EXISTS (SELECT 1 FROM subscribers bs
       WHERE bs.expediente_id = e.id AND bs.tenant_id = e.tenant_id
         AND bs.party_id = ANY($2::uuid[]))`;
    const documentMatch = 'e.document_number_hmac = ANY($3::text[])';
    // D5: expediente anonimizado o ligado a un titular bloqueado, fuera del SQL sin canSeeBlocked.
    const visibility = canSeeBlocked ? '' : `AND e.anonymized_at IS NULL AND NOT ${blocked}`;

    const rows = await runInTenantSchema(this.dataSource, schemaName, async (queryRunner) => {
      await applyPortalSearchStatementTimeout(queryRunner, budgetMs);
      // Las marcas se leen en la misma transacción: mismo `statement_timeout` y una sola conexión.
      const blockedPartyIds = await this.privacyMarks.partyIdsWithActiveMark('DATOS_BLOQUEADOS', {
        manager: queryRunner.manager,
      });
      return (await queryRunner.query(
        `SELECT * FROM (
           SELECT e.id, e.full_name, e.status, e.acquisition_channel AS channel,
                  e.municipality, e.created_at, e.anonymized_at, ${blocked} AS blocked,
                  CASE WHEN ${documentMatch} THEN 'document' END AS matched_by,
                  COUNT(*) OVER () AS total
             FROM expediente_records e
            WHERE e.tenant_id = $1
              AND e.deleted_at IS NULL
              ${visibility}
              AND (${documentMatch}
                OR ($4::text IS NOT NULL AND e.full_name ILIKE $4 ESCAPE '\\'))
         ) matched
         ORDER BY matched.matched_by IS NULL, matched.created_at DESC, matched.id
         LIMIT $5`,
        [
          tenantId,
          blockedPartyIds,
          document
            ? documentVariants(query.normalized, document).map((value) =>
                hashDocumentNumber(value, this.piiHashKey),
              )
            : [],
          query.text ? `%${escapePortalSearchLikePattern(query.text)}%` : null,
          limit,
        ],
      )) as OpportunityRow[];
    });

    let blockedServed = 0;
    const items = rows.map((row): PortalSearchItem => {
      const privacy = portalSearchPrivacy(row.anonymized_at, row.blocked);
      if (privacy !== 'none') blockedServed += 1;
      return {
        type: 'opportunity' as const,
        id: row.id,
        title: privacy === 'anonymized' ? null : portalSearchText(row.full_name),
        privacy,
        status: row.status,
        channel: row.channel,
        municipality: privacy === 'none' ? portalSearchText(row.municipality) : null,
        createdAt: new Date(row.created_at).toISOString(),
        matchedBy: row.matched_by,
      };
    });
    return { items, total: Number(rows[0]?.total ?? 0), blockedServed };
  }
}
