import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  type AcquisitionChannel,
  AuditAction,
  ExpedienteStatus,
  type PortalSearchIdentifierKind,
  type PortalSearchItem,
  type SubscriberLookupIdentifierKind,
  type SubscriberLookupSurface,
} from '@iwana/shared';
import { hashDocumentNumber } from '../../../common/crypto/hash-document.util';
import { resolvePiiHashKey } from '../../../common/crypto/pii-hash-key.util';
import { AuditService } from '../../audit/audit.service';
import { IPrivacyMarksReadPort } from '../../privacy/ports/privacy-marks-read.port';
import {
  applyPortalSearchStatementTimeout,
  escapePortalSearchLikePattern,
  PortalSearchProviderMarker,
  type PortalSearchExecution,
  type PortalSearchProvider,
  type PortalSearchProviderResult,
} from '../../search/ports/portal-search-provider.port';
import { SubscriberAccessMonitor } from '../subscribers/access/subscriber-access-monitor.service';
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
 * desmontado). Permiso copiado de `GET /crm/expedientes` (`ExpedientesController.findAll`).
 *
 * Coincidencia por documento exacto (ADR-120 ola 7, D-8bis, RF-ACC-33): solo con
 * `crm.subscribers.lookup`; sin él no se compara el documento, como en el proveedor de
 * suscriptores. Con él, la consulta queda auditada también sin resultados y suma al aviso por hora.
 * El contador por hora lo aplica `PortalSearchService`, en la cubeta compartida.
 */
@PortalSearchProviderMarker()
@Injectable()
export class OpportunitiesPortalSearchProvider implements PortalSearchProvider {
  readonly group = 'opportunity' as const;
  readonly requiredPermission = AccessPermissionKey.CRM_EXPEDIENTES_LIST;
  readonly identifierKinds: PortalSearchIdentifierKind[] = ['document'];
  readonly searchesText = true;

  private readonly piiHashKey: Buffer;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    configService: ConfigService,
    @Inject(IPrivacyMarksReadPort) private readonly privacyMarks: IPrivacyMarksReadPort,
    // Opcional para los armados que solo leen los campos declarativos; sin él, una búsqueda por
    // documento falla cerrado (el grupo queda en error).
    @Optional() private readonly auditService?: AuditService,
    @Optional() private readonly accessMonitor?: SubscriberAccessMonitor,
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
    const canAddress = actor.permissions.has(AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST);
    // D-8bis: sin `lookup` no se compara el documento.
    const document = actor.permissions.has(AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP)
      ? query.identifiers.get('document')
      : undefined;
    const lookupAudit = document ? this.auditService : undefined;
    if (document && !lookupAudit) {
      throw new Error('Búsqueda por documento sin auditoría disponible');
    }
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
      const matched = (await queryRunner.query(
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
      if (lookupAudit) {
        // SR-12: también sin resultados; sin el documento ni su HMAC.
        const found = matched.filter((row) => row.matched_by !== null).map((row) => row.id);
        await lookupAudit.logWithin(
          {
            action: AuditAction.LIST_ACCESS,
            entityType: 'SubscriberLookup',
            entityId: 'N/A',
            userId: actor.userId,
            newValue: {
              role: actor.role,
              surface: 'portal.search' satisfies SubscriberLookupSurface,
              identifierKinds: ['documentNumber'] satisfies SubscriberLookupIdentifierKind[],
              resultCount: found.length,
              expedienteIds: found,
            },
          },
          queryRunner.manager,
        );
      }
      return matched;
    });
    if (document) await this.accessMonitor?.lookup(actor.userId);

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
        municipality: privacy === 'none' && canAddress ? portalSearchText(row.municipality) : null,
        createdAt: new Date(row.created_at).toISOString(),
        matchedBy: row.matched_by,
      };
    });
    return { items, total: Number(rows[0]?.total ?? 0), blockedServed };
  }
}
