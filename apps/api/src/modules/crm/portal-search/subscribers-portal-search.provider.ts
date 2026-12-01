import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { LISTED_SUBSCRIBER_SCOPE_SQL, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  PersonType,
  SubscriberStatus,
  UserRole,
  type PortalSearchIdentifierKind,
  type PortalSearchItem,
} from '@iwana/shared';
import { decryptAes256Gcm, loadPiiAesGcmKeyPair } from '../../../common/crypto/aes-gcm.util';
import { hashDocumentNumber } from '../../../common/crypto/hash-document.util';
import { hashEmail } from '../../../common/crypto/hash-email.util';
import { hmacPii, resolvePiiHashKey } from '../../../common/crypto/pii-hash-key.util';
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
 * Suscriptores en la búsqueda del portal (ADR-119 §2.1). Roles y permiso copiados de
 * `GET /crm/subscribers` (`SubscribersController.findAll`).
 */
@PortalSearchProviderMarker()
@Injectable()
export class SubscribersPortalSearchProvider implements PortalSearchProvider {
  readonly group = 'subscriber' as const;
  readonly requiredRoles = [
    UserRole.ADMIN,
    UserRole.NOC,
    UserRole.SALES,
    UserRole.SUPPORT,
    UserRole.ACCOUNTANT,
  ];
  readonly requiredPermission = AccessPermissionKey.CRM_SUBSCRIBERS_READ;
  readonly identifierKinds: PortalSearchIdentifierKind[] = ['document', 'phone', 'email'];
  readonly searchesText = true;

  private readonly piiHashKey: Buffer;
  private readonly encryptionKeys: ReturnType<typeof loadPiiAesGcmKeyPair>;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    configService: ConfigService,
    @Inject(IPrivacyMarksReadPort) private readonly privacyMarks: IPrivacyMarksReadPort,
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

    const document = query.identifiers.get('document');
    const phone = query.identifiers.get('phone');
    const email = query.identifiers.get('email');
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
        `SELECT * FROM (
           SELECT s.id, s.person_type, s.status, s.first_name, s.last_name, s.business_name,
                  s.nit, s.document_number_encrypted, s.anonymized_at,
                  COALESCE(s.party_id = ANY($2::uuid[]), false) AS blocked,
                  ${PRIMARY_SERVICE_PROJECTION_SQL}->>'city' AS municipality,
                  CASE WHEN ${documentMatch} THEN 'document'
                       WHEN ${phoneMatch} THEN 'phone'
                       WHEN ${emailMatch} THEN 'email' END AS matched_by,
                  COUNT(*) OVER () AS total
             FROM subscribers s
            WHERE s.tenant_id = $1
              AND s.deleted_at IS NULL
              AND ${LISTED_SUBSCRIBER_SCOPE_SQL}
              ${visibility}
              AND (${documentMatch} OR ${phoneMatch} OR ${emailMatch} OR ${textMatch})
         ) matched
         ORDER BY matched.matched_by IS NULL, matched.business_name, matched.first_name,
                  matched.last_name, matched.id
         LIMIT $9`,
        params(blockedPartyIds),
      )) as SubscriberRow[];
    });

    let blockedServed = 0;
    const items = rows.map((row): PortalSearchItem => {
      const privacy = portalSearchPrivacy(row.anonymized_at, row.blocked);
      if (privacy !== 'none') blockedServed += 1;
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
