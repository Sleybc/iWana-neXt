import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { LISTED_SUBSCRIBER_SCOPE_SQL, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  AuditAction,
  PersonType,
  SubscriberStatus,
  type PortalSearchIdentifierKind,
  type PortalSearchItem,
  type SubscriberLookupIdentifierKind,
  type SubscriberLookupSurface,
} from '@iwana/shared';
import { decryptAes256Gcm, loadPiiAesGcmKeyPair } from '../../../common/crypto/aes-gcm.util';
import { hashDocumentNumber } from '../../../common/crypto/hash-document.util';
import { hashEmail } from '../../../common/crypto/hash-email.util';
import { hmacPii, resolvePiiHashKey } from '../../../common/crypto/pii-hash-key.util';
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
import { PRIMARY_SERVICE_PROJECTION_SQL } from '../subscribers/subscribers.service';
import { maskDocumentNumber } from '../subscribers/subscriber-projection';
import { SubscriberAccessMonitor } from '../subscribers/access/subscriber-access-monitor.service';
import {
  canSeeBlockedTitulars,
  documentVariants,
  phoneVariants,
  portalSearchPrivacy,
  portalSearchText,
} from './crm-portal-search.util';

interface SubscriberRow {
  id: string;
  person_type: PersonType;
  status: SubscriberStatus;
  first_name: string | null;
  last_name: string | null;
  business_name: string | null;
  nit: string | null;
  document_number_encrypted: string | null;
  anonymized_at: Date | null;
  blocked: boolean;
  municipality: string | null;
  matched_by: PortalSearchIdentifierKind | null;
  total: string;
}

/**
 * Suscriptores en la búsqueda del portal (ADR-119 §2.1). Sin techo de roles (ADR-120 ola 1): el
 * grupo lo decide `crm.subscribers.list`, el mismo permiso de `GET /crm/subscribers`.
 *
 * Búsqueda por identificador (ADR-120 RF-ACC-33, SR-02 y SR-12): solo con
 * `crm.subscribers.lookup`; sin él, la consulta por documento, teléfono o correo no compara
 * identificadores. Una coincidencia por identificador responde solo id y nombre visible (contrato
 * v3: estado, municipio y documento en null; tipo, tipo de persona, privacidad y `matchedBy`), excluye al
 * titular bloqueado o anonimizado para cualquier lector y queda auditada también sin resultados.
 * El contador por hora lo aplica `PortalSearchService`, en la cubeta compartida con el CRM.
 */
@PortalSearchProviderMarker()
@Injectable()
export class SubscribersPortalSearchProvider implements PortalSearchProvider {
  readonly group = 'subscriber' as const;
  readonly requiredPermission = AccessPermissionKey.CRM_SUBSCRIBERS_LIST;
  readonly identifierKinds: PortalSearchIdentifierKind[] = ['document', 'phone', 'email'];
  readonly searchesText = true;

  private readonly piiHashKey: Buffer;
  private readonly encryptionKeys: ReturnType<typeof loadPiiAesGcmKeyPair>;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    configService: ConfigService,
    @Inject(IPrivacyMarksReadPort) private readonly privacyMarks: IPrivacyMarksReadPort,
    // Opcional para los armados que solo leen los campos declarativos; sin él, una búsqueda por
    // identificador falla cerrado (el grupo queda en error).
    @Optional() private readonly auditService?: AuditService,
    @Optional() private readonly accessMonitor?: SubscriberAccessMonitor,
  ) {
    this.piiHashKey = resolvePiiHashKey(configService);
    this.encryptionKeys = loadPiiAesGcmKeyPair(configService);
  }

  async search({
    query,
    actor,
    limit,
    budgetMs,
  }: PortalSearchExecution): Promise<PortalSearchProviderResult> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const canSeeBlocked = canSeeBlockedTitulars(actor.permissions);
    // SR-02: sin `lookup` no se compara ningún identificador.
    const canLookup = actor.permissions.has(AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP);

    const document = canLookup ? query.identifiers.get('document') : undefined;
    const phone = canLookup ? query.identifiers.get('phone') : undefined;
    const email = canLookup ? query.identifiers.get('email') : undefined;
    const isLookup = Boolean(document || phone || email);
    // Vocabulario único de la auditoría `SubscriberLookup` (B7-H7): el documento compara también
    // el NIT.
    const identifierKinds: SubscriberLookupIdentifierKind[] = [
      ...(document ? (['documentNumber', 'nit'] as const) : []),
      ...(email ? (['email'] as const) : []),
      ...(phone ? (['phone'] as const) : []),
    ];
    const lookupAudit = isLookup ? this.auditService : undefined;
    if (isLookup && !lookupAudit) {
      throw new Error('Búsqueda por identificador sin auditoría disponible');
    }
    const [nitBase, nitDigit] = document ? document.split('-') : [];
    const params = (blockedPartyIds: string[]) => [
      tenantId,
      blockedPartyIds,
      document
        ? documentVariants(query.normalized, document).map((value) =>
            hashDocumentNumber(value, this.piiHashKey),
          )
        : [],
      nitBase ?? null,
      nitDigit ?? null,
      phone
        ? phoneVariants(query.normalized, phone).map((value) => hmacPii(value, this.piiHashKey))
        : [],
      email ? hashEmail(email, this.piiHashKey) : null,
      query.text ? `%${escapePortalSearchLikePattern(query.text)}%` : null,
      limit,
    ];
    // Igualdad por HMAC para identificadores; ILIKE escapado solo para texto libre (D4, D7).
    const documentMatch = `(s.document_number_hmac = ANY($3::text[])
      OR (s.nit = $4 AND (CAST($5 AS text) IS NULL OR s.nit_verification_digit IS NULL
        OR s.nit_verification_digit = $5)))`;
    const phoneMatch = 's.phone_hmac = ANY($6::text[])';
    const emailMatch = 's.email_hmac = $7';
    const textMatch = `($8::text IS NOT NULL AND (s.first_name ILIKE $8 ESCAPE '\\'
      OR s.last_name ILIKE $8 ESCAPE '\\'
      OR concat_ws(' ', s.first_name, s.last_name) ILIKE $8 ESCAPE '\\'
      OR s.business_name ILIKE $8 ESCAPE '\\'
      OR s.commercial_name ILIKE $8 ESCAPE '\\'))`;
    // D5: sin canSeeBlocked, bloqueados y anonimizados se excluyen en el SQL (también del total).
    const unprotected =
      's.anonymized_at IS NULL AND (s.party_id IS NULL OR s.party_id <> ALL($2::uuid[]))';
    const visibility = canSeeBlocked ? '' : `AND ${unprotected}`;
    // SR-12: por identificador, el titular protegido responde como inexistente para todos.
    const identifierMatch = `(${unprotected} AND (${documentMatch} OR ${phoneMatch} OR ${emailMatch}))`;

    const rows = await runInTenantSchema(this.dataSource, schemaName, async (queryRunner) => {
      await applyPortalSearchStatementTimeout(queryRunner, budgetMs);
      // Las marcas se leen en la misma transacción: mismo `statement_timeout` y una sola conexión.
      const blockedPartyIds = await this.privacyMarks.partyIdsWithActiveMark('DATOS_BLOQUEADOS', {
        manager: queryRunner.manager,
      });
      const matched = (await queryRunner.query(
        `SELECT * FROM (
           SELECT s.id, s.person_type, s.status, s.first_name, s.last_name, s.business_name,
                  s.nit, s.document_number_encrypted, s.anonymized_at,
                  COALESCE(s.party_id = ANY($2::uuid[]), false) AS blocked,
                  ${PRIMARY_SERVICE_PROJECTION_SQL}->>'city' AS municipality,
                  CASE WHEN NOT (${unprotected}) THEN NULL
                       WHEN ${documentMatch} THEN 'document'
                       WHEN ${phoneMatch} THEN 'phone'
                       WHEN ${emailMatch} THEN 'email' END AS matched_by,
                  COUNT(*) OVER () AS total
             FROM subscribers s
            WHERE s.tenant_id = $1
              AND s.deleted_at IS NULL
              AND ${LISTED_SUBSCRIBER_SCOPE_SQL}
              ${visibility}
              AND (${identifierMatch} OR ${textMatch})
         ) matched
         ORDER BY matched.matched_by IS NULL, matched.business_name, matched.first_name,
                  matched.last_name, matched.id
         LIMIT $9`,
        params(blockedPartyIds),
      )) as SubscriberRow[];
      if (lookupAudit) {
        // SR-12: también sin resultados; sin el término ni su HMAC.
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
              identifierKinds,
              resultCount: found.length,
              subscriberIds: found,
            },
          },
          queryRunner.manager,
        );
      }
      return matched;
    });
    if (isLookup) await this.accessMonitor?.lookup(actor.userId);

    let blockedServed = 0;
    const items = rows.map((row): PortalSearchItem => {
      const privacy = portalSearchPrivacy(row.anonymized_at, row.blocked);
      if (privacy !== 'none') blockedServed += 1;
      if (row.matched_by !== null) {
        // RF-ACC-33: solo id y nombre visible; tipo, tipo de persona, privacidad y `matchedBy`
        // (contrato v3) no son personales.
        return {
          type: 'subscriber' as const,
          id: row.id,
          title: this.displayName(row),
          privacy,
          status: null,
          personType: row.person_type,
          municipality: null,
          maskedDocument: null,
          matchedBy: row.matched_by,
        };
      }
      return {
        type: 'subscriber' as const,
        id: row.id,
        title: privacy === 'anonymized' ? null : this.displayName(row),
        privacy,
        status: row.status,
        personType: row.person_type,
        municipality: privacy === 'none' ? portalSearchText(row.municipality) : null,
        // §2.1: siempre enmascarado, también con CRM_SUBSCRIBERS_DOCUMENT_READ.
        maskedDocument: privacy === 'anonymized' ? null : this.maskedDocument(row),
        matchedBy: row.matched_by,
      };
    });
    return { items, total: Number(rows[0]?.total ?? 0), blockedServed };
  }

  private displayName(row: SubscriberRow): string | null {
    const name =
      row.person_type === PersonType.JURIDICA
        ? row.business_name
        : [row.first_name, row.last_name].filter(Boolean).join(' ');
    return portalSearchText(name);
  }

  private maskedDocument(row: SubscriberRow): string | null {
    let document: string | null = row.person_type === PersonType.JURIDICA ? row.nit : null;
    if (!document && row.document_number_encrypted) {
      try {
        document = decryptAes256Gcm(
          row.document_number_encrypted,
          this.encryptionKeys.activeKey,
          this.encryptionKeys.previousKey,
        );
      } catch {
        document = null;
      }
    }
    // Sin puntos ni espacios: «10.000.001» se muestra «••••0001», no «••••••.001».
    const masked = maskDocumentNumber(document?.replace(/[\s.]/gu, '') ?? null);
    // Un documento de 4 o menos caracteres queda cubierto entero; no aporta para distinguir.
    return masked && /[^•]/u.test(masked) ? masked : null;
  }
}
