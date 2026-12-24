import type { TitularWriteReference } from '../ports/titular-write-reference';
import type { QueryRunner } from 'typeorm';
import { assertTitularWritable } from './guards/assert-titular-writable';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, SelectQueryBuilder } from 'typeorm';
import { z } from 'zod';
import {
  LISTED_SUBSCRIBER_SCOPE_SQL,
  runInTenantSchema,
  summarizeErrorForLog,
  TenantContext,
} from '@iwana/db';
import { clampPage } from '../../../common/pagination/clamp-page';
import { clampLimit } from '../../../common/pagination/clamp-limit';
import { applySort } from '../../../common/pagination/apply-sort';
import { buildPageMeta } from '../../../common/pagination/build-page-meta';
import { hashDocumentNumber } from '../../../common/crypto/hash-document.util';
import { hashEmail } from '../../../common/crypto/hash-email.util';
import {
  createFiscalDocumentCrypto,
  type FiscalDocumentCrypto,
} from '../../../common/crypto/fiscal-document.util';
import { hmacPii, resolvePiiHashKey } from '../../../common/crypto/pii-hash-key.util';
import {
  PersonType,
  CustomerSegment,
  SubscriberStatus,
  DocumentType,
  ExpedienteStatus,
  AuditAction,
  ConsentChannel,
  DocumentTypeParty,
  PartyContactType,
  PartyRoleType,
  PartyType,
  ConsentStatus,
  ConsentType,
  VatResponsibility,
  isRutResponsibilitiesRequired,
  type DataPurpose,
  type DataAuthorizationView,
  type ContractResponse,
  type PrivacyMark,
  type ProvisioningReadinessSummary,
  type RequestSummary,
  type RutResponsibility,
  type Subscriber360ExpedienteSummary,
  type Subscriber360Quote,
  type Subscriber360Response,
  type Subscriber360TimelineSeedItem,
  SubscriberQueueCountsSchema,
  type SubscriberQueueCounts,
  type SubscriberPrimaryService,
  legalRepresentativeSchema,
  nitVerificationDigitSchema,
  rutResponsibilitiesSchema,
} from '@iwana/shared';
import { Subscriber } from './entities/subscriber.entity';
import { hasRealContact } from './subscriber-contact.util';
import {
  CONTACT_PENDING_SQL,
  FISCAL_INCOMPLETE_SQL,
  HAS_LIVE_SERVICES_SQL,
  PENDING_ACTIVATION_SCOPE_SQL,
} from './subscriber-queue-predicates';
import { VatTreatmentService } from './vat-treatment.service';
import { SubscriberStatusTransitionService } from './subscriber-status-transition.service';
import { AuditService } from '../../audit/audit.service';
import {
  decryptAes256Gcm,
  encryptAes256Gcm,
  loadPiiAesGcmKeyPair,
} from '../../../common/crypto/aes-gcm.util';
import { ExpedienteRecord } from '../expedientes/entities/expediente-record.entity';
import { ConsentRecord } from '../expedientes/entities/consent-record-v2.entity';
import { assertTitularAuthorized } from './assert-titular-authorized';
import { consentFacts, mostRecentFirst } from '../expedientes/data-authorization';
import { Contract } from '../contracts/entities/contract.entity';
import { projectContractsForRead } from '../contracts/contract-read-projection';
import { IPartyWritePort } from '../../parties/ports/party-write.port';
import { IPartyReadPort } from '../../parties/ports/party-read.port';
import { IPrivacyAuthorizationWritePort } from '../../privacy/ports/privacy-authorization-write.port';
import { IPrivacyAuthorizationReadPort } from '../../privacy/ports/privacy-authorization-read.port';
import { IPrivacyLegalTextReadPort } from '../../privacy/ports/privacy-legal-text-read.port';
import { IPrivacyMarksReadPort } from '../../privacy/ports/privacy-marks-read.port';
import { IPrivacyRequestsReadPort } from '../../privacy/requests/ports/privacy-requests-read.port';
import {
  calculateNitVerificationDigit,
  parseExpedienteNit,
} from '../../../common/crypto/nit-verification-digit.adapter';
import { evaluateProvisioningReadiness, evaluateLegalConsent } from '../provisioning-readiness';
import { PlanCatalogReadPort } from '../../commercial/ports/plan-catalog-read.port';
import {
  CrmSubscriberReadPort,
  type CrmTicketPartyLookup,
  type CrmTicketPartySnapshot,
} from '../ports/crm-subscriber-read.port';
import { findTicketRequesterIdsByName, resolveTicketParties } from './ticket-party-resolution';
import { CrmQuoteReadPort } from '../ports/crm-quote-read.port';
import { ContractAutoCreationPort } from '../ports/contract-auto-creation.port';
import { ExpedienteActivationRetryPort } from '../ports/expediente-activation-retry.port';
import type { SubscriberActivationRequirements } from '../ports/crm-subscriber-read.port';
import { evaluateActivationRequirements } from './subscriber-activation-requirements';
import { ANONYMIZED } from '../privacy-adapters/titular-erasure/titular-erasure-sql';
import { titularAnonymizedConflict } from './guards/titular-anonymized-conflict';

// Lista, búsquedas y conteos: `LISTED_SUBSCRIBER_SCOPE_SQL` de `@iwana/db` (definición única
// de CRM, compartida con el muestreador de uso por empresa, ADR-114).

const SUBSCRIBER_SECTION_SCHEMAS = {
  identification: z
    .object({
      documentType: z.string().optional(),
      documentNumber: z.string().min(3).max(50).optional(),
      firstName: z.string().min(1).max(300).optional(),
      lastName: z.string().min(1).max(300).optional(),
      birthDate: z.string().optional(),
      nit: z.string().min(5).max(20).optional(),
      nitVerificationDigit: nitVerificationDigitSchema.optional(),
      businessName: z.string().min(1).max(300).optional(),
      commercialName: z.string().max(300).optional(),
      legalRepresentative: legalRepresentativeSchema.optional(),
      vatResponsibility: z.nativeEnum(VatResponsibility).optional(),
      rutResponsibilities: rutResponsibilitiesSchema.optional(),
    })
    .strict(),
  contact: z
    .object({
      email: z.string().email().max(500).optional(),
      phone: z.string().min(5).max(100).optional(),
      altContactName: z.string().max(160).optional(),
      altContactPhone: z.string().max(100).optional(),
      whatsapp: z.string().max(50).optional(),
    })
    .strict(),
  location: z
    .object({
      address: z.string().min(1).max(500).optional(),
      neighborhood: z.string().max(100).optional(),
      city: z.string().max(50).optional(),
      department: z.string().max(50).optional(),
      postalCode: z.string().max(20).optional(),
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
      coverageNodeId: z.string().guid().optional(),
    })
    .strict(),
  segmentFiscal: z
    .object({
      personType: z.nativeEnum(PersonType).optional(),
      customerSegment: z.nativeEnum(CustomerSegment).optional(),
      stratum: z.number().int().min(1).max(6).nullable().optional(),
    })
    .strict(),
  services: z
    .object({
      externalId: z.string().max(160).optional(),
    })
    .strict(),
  compliance: z
    .object({
      manualOverrideReason: z.string().min(10).max(500).nullable().optional(),
    })
    .strict(),
} as const;

/**
 * Servicio CRUD del suscriptor con cifrado PII, búsqueda determinista
 * y cálculo automático de tratamiento IVA.
 */

/**
 * Campos ordenables del recurso Subscriber.
 * Vacío hasta Ola 2 (creación de índices compuestos).
 * ADR-065 Ola 1.
 */
const SORTABLE_FIELDS: string[] = [];

/**
 * 404 de un suscriptor inexistente. El alcance «asignados» responde exactamente el mismo, cuerpo
 * incluido, para no revelar que el suscriptor existe (ADR-120 SR-03).
 */
export function subscriberNotFound(id: string): NotFoundException {
  return new NotFoundException(`Suscriptor ${id} no encontrado`);
}

/** Proyección interna antes de serializar el sujeto protegido en el controller. */
type Subscriber360ServiceView = Omit<
  Subscriber360Response,
  'subscriber' | 'privacyDetailsRestricted'
> & {
  subscriber: Subscriber;
};

type OperationalSubscriber = Subscriber & {
  hasLiveContracts: boolean;
  primaryService: SubscriberPrimaryService | null;
  otherLiveServicesCount: number;
  primaryServicePlanId: string | null;
  privacyMarks?: PrivacyMark[];
};

interface PrimaryServiceProjectionRaw {
  contractId: string;
  planId: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'DRAFT';
  city: string | null;
  alias: string | null;
  liveCount: string | number;
}

interface OperationalServiceRaw {
  primary_service_projection?: string | PrimaryServiceProjectionRaw | null;
  // Alias de compatibilidad con fixtures de las pruebas unitarias.
  primary_service_contract_id?: string | null;
  primary_service_plan_id?: string | null;
  primary_service_status?: 'ACTIVE' | 'SUSPENDED' | 'DRAFT' | null;
  primary_service_city?: string | null;
  primary_service_alias?: string | null;
  primary_service_live_count?: string | number | null;
}

export const PRIMARY_SERVICE_PROJECTION_SQL = `(
  SELECT jsonb_build_object(
    'contractId', primary_contract.id,
    'planId', primary_contract.plan_id,
    'status', primary_contract.status::text,
    'city', primary_contract.installation_city,
    'alias', primary_contract.alias,
    'liveCount', primary_contract.live_count
  )
    FROM (
      SELECT contract.id,
             contract.plan_id,
             contract.status,
             contract.installation_city,
             contract.alias,
             COUNT(*) FILTER (
               WHERE contract.status::text IN ('ACTIVE', 'SUSPENDED')
             ) OVER () AS live_count
        FROM contracts contract
       WHERE contract.subscriber_id = s.id
         AND contract.tenant_id = s.tenant_id
         AND contract.deleted_at IS NULL
         AND contract.status::text IN ('ACTIVE', 'SUSPENDED', 'DRAFT')
       ORDER BY CASE contract.status::text
                  WHEN 'ACTIVE' THEN 0
                  WHEN 'SUSPENDED' THEN 1
                  ELSE 2
                END,
                CASE
                  WHEN contract.status::text IN ('ACTIVE', 'SUSPENDED')
                  THEN contract.start_date
                END ASC NULLS LAST,
                CASE
                  WHEN contract.status::text = 'DRAFT'
                  THEN contract.start_date
                END DESC NULLS LAST,
                contract.created_at ASC,
                contract.id ASC
    ) primary_contract
   LIMIT 1
)`;

function addPrimaryServiceProjection(query: SelectQueryBuilder<Subscriber>): void {
  query.addSelect(PRIMARY_SERVICE_PROJECTION_SQL, 'primary_service_projection');
}

function mapOperationalRows(
  entities: Subscriber[],
  rawRows: OperationalServiceRaw[],
): OperationalSubscriber[] {
  return entities.map((subscriber, index) => {
    const raw = rawRows[index] ?? {};
    const projection =
      typeof raw.primary_service_projection === 'string'
        ? (JSON.parse(raw.primary_service_projection) as PrimaryServiceProjectionRaw)
        : raw.primary_service_projection;
    const legacyProjection = projection ? null : raw;
    const contractId =
      projection?.contractId ?? legacyProjection?.primary_service_contract_id ?? null;
    const planId = projection?.planId ?? legacyProjection?.primary_service_plan_id ?? null;
    const status = projection?.status ?? legacyProjection?.primary_service_status ?? null;
    const liveCount = Number(
      projection?.liveCount ?? legacyProjection?.primary_service_live_count ?? 0,
    );
    const primaryService =
      contractId && status
        ? {
            contractId,
            planName: null,
            status,
            city: projection?.city ?? legacyProjection?.primary_service_city ?? null,
            alias: projection?.alias ?? legacyProjection?.primary_service_alias ?? null,
          }
        : null;

    return Object.assign(subscriber, {
      hasLiveContracts: liveCount > 0,
      primaryService,
      primaryServicePlanId: planId,
      otherLiveServicesCount: Math.max(
        0,
        liveCount - (status === 'ACTIVE' || status === 'SUSPENDED' ? 1 : 0),
      ),
    });
  });
}

function isConsentChannel(value: string): value is ConsentChannel {
  return Object.values(ConsentChannel).includes(value as ConsentChannel);
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

@Injectable()
export class SubscribersService implements CrmSubscriberReadPort {
  private readonly encryptionKey: Buffer;
  private readonly encryptionKeyPrevious: Buffer[];
  private readonly piiHashKey: Buffer;
  private readonly fiscalDocumentCrypto: FiscalDocumentCrypto;
  private readonly logger = new Logger(SubscribersService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
    private readonly vatTreatmentService: VatTreatmentService,
    private readonly statusTransitionService: SubscriberStatusTransitionService,
    private readonly auditService: AuditService,
    private readonly partyWritePort: IPartyWritePort,
    @Inject(PlanCatalogReadPort)
    private readonly planCatalogReadPort: PlanCatalogReadPort,
    @Optional()
    @Inject(IPrivacyAuthorizationWritePort)
    private readonly privacyAuthorizationWritePort?: IPrivacyAuthorizationWritePort,
    @Optional()
    @Inject(IPrivacyAuthorizationReadPort)
    private readonly privacyAuthorizationReadPort?: IPrivacyAuthorizationReadPort,
    @Optional()
    @Inject(IPrivacyLegalTextReadPort)
    private readonly privacyLegalTextReadPort?: IPrivacyLegalTextReadPort,
    @Optional()
    @Inject(IPrivacyMarksReadPort)
    private readonly privacyMarksReadPort?: IPrivacyMarksReadPort,
    @Optional()
    @Inject(IPrivacyRequestsReadPort)
    private readonly privacyRequestsReadPort?: IPrivacyRequestsReadPort,
    @Optional()
    @Inject(IPartyReadPort)
    private readonly partyReadPort?: IPartyReadPort,
    @Optional()
    @Inject(CrmQuoteReadPort)
    private readonly crmQuoteReadPort?: CrmQuoteReadPort,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {
    const keys = loadPiiAesGcmKeyPair(this.configService);
    this.encryptionKey = keys.activeKey;
    this.encryptionKeyPrevious = keys.previousKey;
    this.piiHashKey = resolvePiiHashKey(this.configService);
    this.fiscalDocumentCrypto = createFiscalDocumentCrypto(this.configService);
  }

  // ── CRUD ──

  /**
   * Crear un suscriptor con cifrado PII y cálculo automático de IVA.
   */
  async create(
    dto: {
      personType: PersonType;
      customerSegment: CustomerSegment;
      // Persona natural
      documentType?: string | undefined;
      documentNumber?: string | undefined;
      firstName?: string | undefined;
      lastName?: string | undefined;
      stratum?: number | null | undefined;
      birthDate?: string | undefined;
      // Persona jurídica
      nit?: string | undefined;
      nitVerificationDigit?: string | undefined;
      businessName?: string | undefined;
      commercialName?: string | undefined;
      legalRepresentative?:
        | { fullName: string; documentType: DocumentType; documentNumber: string }
        | undefined;
      vatResponsibility?: VatResponsibility | null | undefined;
      rutResponsibilities?: RutResponsibility[] | undefined;
      // Compartido
      email?: string | undefined;
      phone?: string | undefined;
      altContactName?: string | undefined;
      altContactPhone?: string | undefined;
      whatsapp?: string | undefined;
      address: string;
      neighborhood?: string | undefined;
      city?: string | undefined;
      department?: string | undefined;
      postalCode?: string | undefined;
      latitude?: number | undefined;
      longitude?: number | undefined;
      coverageNodeId?: string | undefined;
      externalId?: string | undefined;
      expedienteId?: string | undefined;
      manualOverrideReason?: string | undefined;
      initialStatus?: SubscriberStatus | undefined;
      convertedAt?: Date | undefined;
      activatedAt?: Date | undefined;
      // Vínculo a Party (MOD08 — ADR-030 F4/F5)
      partyId?: string | null | undefined;
      /** Identidad entregada por la conversión; no forma parte del contrato HTTP. */
      partyDocumentNumber?: string | undefined;
      partyDocumentType?: DocumentTypeParty | undefined;
      authorizationChannel?: ConsentChannel | undefined;
      authorizations?: Array<{
        purpose: DataPurpose;
        granted: boolean;
        legalTextId: string;
      }>;
    },
    actorId: string,
    requestContext: { ip: string | null; userAgent: string | null } = {
      ip: null,
      userAgent: null,
    },
  ): Promise<Subscriber> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const isConversion = Boolean(dto.expedienteId && dto.convertedAt);
    if (!isConversion && !dto.email && !dto.phone) {
      throw new UnprocessableEntityException({
        code: 'SUBSCRIBER_CONTACT_REQUIRED',
        message: 'Registra al menos un teléfono o un correo.',
      });
    }
    if (!isConversion && dto.authorizations?.length && !dto.authorizationChannel) {
      throw new BadRequestException('Debe indicar el medio de las autorizaciones del alta.');
    }
    if (
      !isConversion &&
      !dto.authorizations?.some(
        (authorization) =>
          authorization.purpose === 'TRATAMIENTO_CONTRACTUAL' && authorization.granted,
      )
    ) {
      throw new UnprocessableEntityException({
        code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED',
        message: 'Se requiere autorización vigente para el tratamiento contractual.',
      });
    }

    // Calcular tratamiento IVA y régimen tributario
    const { vatTreatment } = this.vatTreatmentService.applyTaxFields(
      dto.personType,
      dto.stratum ?? null,
      dto.customerSegment,
    );

    // Cifrar PII
    const emailEncrypted = dto.email ? this.encryptValue(dto.email) : null;
    const phoneEncrypted = dto.phone ? this.encryptValue(dto.phone) : null;
    const altContactPhoneEncrypted = dto.altContactPhone
      ? this.encryptValue(dto.altContactPhone)
      : null;
    const parsedNit = dto.nit ? parseExpedienteNit(dto.nit) : null;
    const nit = parsedNit?.nit ?? dto.nit ?? null;
    const nitVerificationDigit = parsedNit?.verificationDigit ?? dto.nitVerificationDigit ?? null;
    if (
      parsedNit?.verificationDigit &&
      dto.nitVerificationDigit &&
      parsedNit.verificationDigit !== dto.nitVerificationDigit
    ) {
      throw new BadRequestException('El dígito de verificación del NIT no coincide.');
    }
    if (
      !isConversion &&
      dto.personType === PersonType.JURIDICA &&
      (!nit || !nitVerificationDigit)
    ) {
      throw new BadRequestException('El NIT y su dígito de verificación son obligatorios.');
    }
    if (!isConversion && dto.personType === PersonType.JURIDICA && !dto.legalRepresentative) {
      throw new BadRequestException('El representante legal es obligatorio para persona jurídica.');
    }
    if (
      nit &&
      nitVerificationDigit &&
      calculateNitVerificationDigit(nit) !== nitVerificationDigit
    ) {
      throw new BadRequestException('El dígito de verificación del NIT no coincide.');
    }

    const documentNumberEncrypted = dto.documentNumber
      ? this.encryptValue(dto.documentNumber)
      : null;

    // Hash determinista para búsqueda por documento/email/teléfono (migración 014)
    const documentNumberHash = dto.documentNumber
      ? hashDocumentNumber(dto.documentNumber, this.piiHashKey)
      : null;
    const emailHash = dto.email ? hashEmail(dto.email, this.piiHashKey) : null;
    const phoneHash = dto.phone ? this.hmacPhoneHash(dto.phone) : null;
    const normalizedManualReason = dto.manualOverrideReason?.trim();

    if (normalizedManualReason && normalizedManualReason.length < 10) {
      throw new BadRequestException(
        'manualOverrideReason debe tener al menos 10 caracteres para el alta manual.',
      );
    }

    const entity = new Subscriber();
    entity.tenantId = tenantId;
    entity.personType = dto.personType;
    entity.customerSegment = dto.customerSegment;
    entity.documentType = (dto.documentType as DocumentType | undefined) ?? null;
    entity.documentNumberEncrypted = documentNumberEncrypted;
    entity.documentNumberHash = documentNumberHash;
    entity.emailHash = emailHash;
    entity.phoneHash = phoneHash;
    entity.firstName = dto.firstName ?? null;
    entity.lastName = dto.lastName ?? null;
    entity.stratum = dto.stratum ?? null;
    entity.birthDate = dto.birthDate || null;
    entity.nit = nit;
    entity.nitVerificationDigit = nitVerificationDigit;
    entity.businessName = dto.businessName ?? null;
    entity.commercialName = dto.commercialName ?? null;
    entity.legalRepresentativeId = null;
    entity.legalRepresentativePartyId = null;
    entity.emailEncrypted = emailEncrypted;
    entity.phoneEncrypted = phoneEncrypted;
    entity.altContactName = dto.altContactName ?? null;
    entity.altContactPhoneEncrypted = altContactPhoneEncrypted;
    entity.whatsapp = null;
    entity.whatsappEncrypted = dto.whatsapp ? this.encryptValue(dto.whatsapp) : null;
    entity.whatsappHmac = dto.whatsapp ? this.hmacPhoneHash(dto.whatsapp.trim()) : null;
    entity.vatTreatment = vatTreatment;
    entity.vatResponsibility = dto.vatResponsibility ?? null;
    entity.rutResponsibilities = dto.rutResponsibilities ?? [];
    entity.address = dto.address;
    entity.neighborhood = dto.neighborhood ?? null;
    entity.city = dto.city ?? null;
    entity.department = dto.department ?? null;
    entity.postalCode = dto.postalCode ?? null;
    entity.latitude = dto.latitude ?? null;
    entity.longitude = dto.longitude ?? null;
    entity.coverageNodeId = dto.coverageNodeId ?? null;
    entity.expedienteId = dto.expedienteId ?? null;
    entity.convertedAt = dto.convertedAt ?? null;
    entity.activatedAt = dto.activatedAt ?? null;
    entity.manualOverrideReason = normalizedManualReason ?? null;
    entity.status = dto.initialStatus ?? SubscriberStatus.LEAD;
    entity.externalId = dto.externalId ?? null;
    entity.createdBy = actorId;
    // Vínculo a Party (MOD08 — ADR-030)
    entity.partyId = dto.partyId ?? null;

    let saved: Subscriber;
    try {
      saved = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
        if (isConversion && dto.expedienteId) {
          const sourceExpediente = await qr.manager.findOne(ExpedienteRecord, {
            where: { id: dto.expedienteId },
            lock: { mode: 'pessimistic_write' },
          });
          if (!sourceExpediente) {
            throw new NotFoundException(`Expediente ${dto.expedienteId} no encontrado.`);
          }
          if (sourceExpediente.anonymizedAt != null) throw titularAnonymizedConflict();
        }
        const partyDocumentNumber =
          dto.partyDocumentNumber ??
          (dto.personType === PersonType.JURIDICA ? nit : dto.documentNumber);
        if (partyDocumentNumber) {
          const documentType =
            dto.partyDocumentType ?? this.toPartyDocumentType(dto.documentType, dto.personType);
          const displayName =
            dto.personType === PersonType.JURIDICA
              ? (dto.businessName ?? dto.commercialName ?? 'Sin nombre')
              : [dto.firstName, dto.lastName].filter(Boolean).join(' ').trim() || 'Sin nombre';
          const party = await this.partyWritePort.ensurePartyWithRole(
            {
              partyType:
                dto.personType === PersonType.NATURAL ? PartyType.NATURAL : PartyType.ORGANIZATION,
              documentType,
              documentNumber: partyDocumentNumber,
              displayName: displayName.slice(0, 160),
              legalName:
                dto.personType === PersonType.JURIDICA
                  ? (dto.businessName ?? null)
                  : [dto.firstName, dto.lastName].filter(Boolean).join(' ').trim() || null,
              contacts: [
                ...(dto.email
                  ? [{ type: PartyContactType.EMAIL, value: dto.email, isPrimary: true }]
                  : []),
                ...(dto.phone
                  ? [{ type: PartyContactType.PHONE, value: dto.phone, isPrimary: true }]
                  : []),
              ],
              address: dto.address,
              city: dto.city ?? null,
              department: dto.department ?? null,
              latitude: dto.latitude ?? null,
              longitude: dto.longitude ?? null,
            },
            PartyRoleType.CUSTOMER,
            { manager: qr.manager, actorUserId: actorId },
          );
          entity.partyId = party.partyId;
        }

        if (!entity.partyId) {
          throw new UnprocessableEntityException({
            code: 'SUBSCRIBER_PARTY_REQUIRED',
            message: 'No fue posible vincular el suscriptor con su titular.',
          });
        }
        const partyId = entity.partyId;

        if (!isConversion && dto.personType === PersonType.JURIDICA && dto.legalRepresentative) {
          const representativeName = dto.legalRepresentative.fullName.trim();
          const representative = await this.partyWritePort.ensurePartyWithRole(
            {
              partyType: PartyType.NATURAL,
              documentType: this.toPartyDocumentType(
                dto.legalRepresentative.documentType,
                PersonType.NATURAL,
              ),
              documentNumber: dto.legalRepresentative.documentNumber,
              displayName: representativeName.slice(0, 160),
              legalName: representativeName,
            },
            PartyRoleType.LEGAL_REPRESENTATIVE,
            { manager: qr.manager, actorUserId: actorId },
          );
          entity.legalRepresentativePartyId = representative.partyId;
          entity.legalRepresentativeDisplayName = representative.identity.displayName;
        }

        const authorizationWriter = this.requireAuthorizationWriter();
        if (isConversion && dto.expedienteId) {
          const sourceConsents = await qr.manager.find(ConsentRecord, {
            where: { expedienteId: dto.expedienteId },
            order: { obtainedAt: 'ASC', id: 'ASC' },
          });
          const timeline: Array<{ purpose: DataPurpose; granted: boolean; at: Date }> = [];
          for (const consent of sourceConsents) {
            // Preferencia de contacto: se queda en consent_records (ADR-094 §D2, regla 5).
            if (consent.consentType === ConsentType.CONTACTO_OPERATIVO) continue;
            const purpose = this.mapConsentPurpose(consent.consentType);
            const { granted: initialGranted, revokedAt } = consentFacts(consent);
            const legalText = await this.findConsentLegalText(consent.legalTextVersion);
            const recordSourceConsent = (granted: boolean, capturedAt: Date, sourceRef: string) => {
              const input = {
                partyId,
                purpose,
                granted,
                legalTextId: legalText?.id ?? null,
                capturedAt: capturedAt.toISOString(),
                sourceRef,
                actorId,
              };
              const context = {
                ip: consent.ipAddress,
                userAgent: null,
                manager: qr.manager,
              };

              if (!legalText || !isConsentChannel(consent.channel)) {
                return authorizationWriter.record(
                  { ...input, kind: 'LEGACY_IMPORT', channel: consent.channel },
                  context,
                );
              }

              return authorizationWriter.record(
                {
                  ...input,
                  kind: granted ? 'GRANT' : 'REVOCATION',
                  channel: consent.channel,
                },
                context,
              );
            };

            await recordSourceConsent(
              initialGranted,
              consent.obtainedAt,
              `consent_records:${consent.id}`,
            );
            timeline.push({ purpose, granted: initialGranted, at: consent.obtainedAt });

            if (revokedAt) {
              await recordSourceConsent(
                false,
                revokedAt,
                `consent_records:${consent.id}:revocation`,
              );
              timeline.push({ purpose, granted: false, at: revokedAt });
            }
          }

          const latestTreatment = timeline
            .filter((item) => item.purpose === 'TRATAMIENTO_CONTRACTUAL')
            .sort(mostRecentFirst)[0];
          if (!latestTreatment?.granted) {
            throw new UnprocessableEntityException({
              code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED',
              reason: 'OPPORTUNITY_AUTHORIZATION_MISSING',
              message:
                'Falta la autorización de tratamiento de datos en la oportunidad. Regístrala en Autorizaciones y vuelve a intentarlo.',
            });
          }
          // Los eventos recién importados conservan su fecha: gana el último hecho del titular.
          await assertTitularAuthorized(
            this.privacyAuthorizationReadPort,
            partyId,
            qr.manager,
            'HOLDER_AUTHORIZATION_MISSING',
          );
        } else {
          const authorizationChannel = dto.authorizationChannel;
          if (dto.authorizations?.length && !authorizationChannel) {
            throw new BadRequestException('Debe indicar el medio de las autorizaciones del alta.');
          }
          for (const authorization of dto.authorizations ?? []) {
            await authorizationWriter.record(
              {
                partyId: entity.partyId,
                purpose: authorization.purpose,
                granted: authorization.granted,
                channel: authorizationChannel!,
                legalTextId: authorization.legalTextId,
                actorId,
              },
              {
                ip: requestContext.ip,
                userAgent: requestContext.userAgent,
                manager: qr.manager,
              },
            );
          }
        }

        return qr.manager.save(Subscriber, entity);
      });
    } catch (error) {
      if (dto.expedienteId && this.isExpedienteUniqueViolation(error)) {
        const existing = await this.findByExpedienteId(dto.expedienteId);
        if (existing) return this.decryptSubscriberFields(existing);
      }
      throw error;
    }

    this.logger.log(`Suscriptor creado: ${saved.id} [${dto.personType}/${dto.customerSegment}]`);

    // Registro de auditoría — sin PII en texto plano
    await this.auditService.log({
      action: AuditAction.CREATE,
      entityType: 'Subscriber',
      entityId: saved.id,
      userId: actorId,
      newValue: {
        personType: dto.personType,
        customerSegment: dto.customerSegment,
        vatTreatment,
        status: entity.status,
        expedienteId: entity.expedienteId,
        convertedAt: entity.convertedAt,
        activatedAt: entity.activatedAt,
        manualOverride: Boolean(entity.manualOverrideReason),
      },
    });

    return this.findById(saved.id);
  }

  /**
   * Listar suscriptores con filtros y paginación.
   */
  async findAll(filters: {
    status?: SubscriberStatus | undefined;
    personType?: PersonType | undefined;
    customerSegment?: CustomerSegment | undefined;
    stratum?: number | undefined;
    search?: string | undefined;
    /**
     * Solo con `true` la búsqueda libre compara documento, teléfono, correo y NIT de persona
     * natural (ADR-120 SR-02, SEC-07). Por defecto no; el NIT de persona jurídica sigue.
     */
    matchIdentifiers?: boolean | undefined;
    contactPending?: boolean | undefined;
    fiscalIncomplete?: boolean | undefined;
    withoutLiveServices?: boolean | undefined;
    /** Bandeja «Por activar»: sustituye el alcance de la lista por {@link PENDING_ACTIVATION_SCOPE_SQL}. */
    pendingActivation?: boolean | undefined;
    tagId?: string | undefined;
    excludeBlocked?: boolean | undefined;
    canSeeBlocked?: boolean | undefined;
    page?: number | undefined;
    limit?: number | undefined;
    sortBy?: string | undefined;
    sortDir?: 'asc' | 'desc' | undefined;
  }): Promise<{
    data: OperationalSubscriber[];
    total: number;
    meta: ReturnType<typeof buildPageMeta>;
  }> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    // H-1 / D-2: tope de limit 100 antes de clampPage (Ley 1581 — no amplificar extracción PII).
    const cappedLimit = clampLimit(filters.limit);
    const { page, limit } = clampPage(filters.page ?? 1, cappedLimit);
    const blockedPartyIds = filters.excludeBlocked ? await this.getBlockedPartyIds() : [];

    const { data, total, sortResult } = await runInTenantSchema(
      this.dataSource,
      schemaName,
      async (qr) => {
        const query = qr.manager.createQueryBuilder(Subscriber, 's');
        addPrimaryServiceProjection(query);

        query.andWhere('s.tenantId = :tenantId', { tenantId });
        if (filters.pendingActivation) {
          // Mismo criterio que el conteo: el titular anonimizado no entra en la bandeja.
          query.andWhere(PENDING_ACTIVATION_SCOPE_SQL).andWhere('s.anonymizedAt IS NULL');
        } else {
          query.andWhere(LISTED_SUBSCRIBER_SCOPE_SQL);
        }

        if (filters.status) {
          query.andWhere('s.status = :status', { status: filters.status });
          if (
            filters.status === SubscriberStatus.ACTIVE ||
            filters.status === SubscriberStatus.SUSPENDED
          ) {
            query.andWhere('s.anonymizedAt IS NULL');
          }
        }
        if (filters.personType)
          query.andWhere('s.personType = :personType', { personType: filters.personType });
        if (filters.customerSegment)
          query.andWhere('s.customerSegment = :customerSegment', {
            customerSegment: filters.customerSegment,
          });
        if (filters.stratum) query.andWhere('s.stratum = :stratum', { stratum: filters.stratum });

        if (filters.contactPending !== undefined) {
          query.andWhere(
            `(s.anonymized_at IS NULL AND ${filters.contactPending ? CONTACT_PENDING_SQL : `NOT ${CONTACT_PENDING_SQL}`})`,
          );
        }
        if (filters.fiscalIncomplete !== undefined) {
          query.andWhere(
            `(s.anonymized_at IS NULL AND ${filters.fiscalIncomplete ? FISCAL_INCOMPLETE_SQL : `NOT ${FISCAL_INCOMPLETE_SQL}`})`,
          );
        }
        if (filters.withoutLiveServices !== undefined) {
          query.andWhere(
            `(s.anonymized_at IS NULL AND ${filters.withoutLiveServices ? `NOT ${HAS_LIVE_SERVICES_SQL}` : HAS_LIVE_SERVICES_SQL})`,
          );
        }

        if (filters.tagId) {
          query.andWhere(
            `EXISTS (SELECT 1 FROM subscriber_tag_assignments sta
                      JOIN subscriber_tags st ON st.id = sta.tag_id AND st.deleted_at IS NULL
                     WHERE sta.subscriber_id = s.id AND sta.tag_id = :tagId)`,
            { tagId: filters.tagId },
          );
        }

        // La entrada libre llega por el body POST. Escapamos también el carácter
        // escape para que %, _ y \\ se interpreten literalmente en ILIKE.
        const term = filters.search;
        if (term) {
          const unformattedNit = term.replace(/\./gu, '');
          const nitWithDigit = /^(\d{5,15})-(\d)$/u.exec(unformattedNit);
          const searchPattern = `%${escapeLikePattern(term)}%`;
          const escapeClause = String.raw`ESCAPE E'\\'`;
          const nitMatch = `(s.nit ILIKE :search ${escapeClause}
              OR (s.nit = :nitBase AND (CAST(:nitDigit AS text) IS NULL
                OR s.nitVerificationDigit IS NULL OR s.nitVerificationDigit = :nitDigit)))`;
          // SEC-07: comparar identificadores es opt-in explícito (`true`); por defecto, no.
          const matchIdentifiers = filters.matchIdentifiers === true;
          // SR-02: sin `lookup` solo sigue el NIT de persona jurídica, que identifica a la empresa.
          const identifierMatch = matchIdentifiers
            ? `OR ${nitMatch}
              OR s.documentNumberHash = :docHash
              OR s.phoneHash = :phoneHash
              OR s.emailHash = :emailHash`
            : `OR (s.personType = :juridica AND ${nitMatch})`;
          query.andWhere(
            `(s.firstName ILIKE :search ${escapeClause}
              OR s.lastName ILIKE :search ${escapeClause}
              OR concat_ws(' ', s.firstName, s.lastName) ILIKE :search ${escapeClause}
              OR s.businessName ILIKE :search ${escapeClause}
              OR s.commercialName ILIKE :search ${escapeClause}
              ${identifierMatch})`,
            {
              search: searchPattern,
              nitBase: nitWithDigit?.[1] ?? unformattedNit,
              nitDigit: nitWithDigit?.[2] ?? null,
              ...(matchIdentifiers
                ? {
                    docHash: hashDocumentNumber(term, this.piiHashKey),
                    phoneHash: this.hmacPhoneHash(term),
                    emailHash: hashEmail(term, this.piiHashKey),
                  }
                : { juridica: PersonType.JURIDICA }),
            },
          );
        }

        if (blockedPartyIds.length > 0) {
          query.andWhere(
            '(s.partyId IS NULL OR s.partyId <> ALL(CAST(:blockedPartyIds AS uuid[])))',
            {
              blockedPartyIds,
            },
          );
        }

        // Default primero: TypeORM orderBy() reemplaza el ORDER BY acumulado (O-7(b)).
        query.orderBy('s.createdAt', 'DESC').addOrderBy('s.id', 'DESC');
        const sortResult = applySort(query, SORTABLE_FIELDS, filters.sortBy, filters.sortDir);
        query.skip((page - 1) * limit).take(limit);

        const result = await query.getRawAndEntities();
        const count = await query.clone().getCount();
        const rows = mapOperationalRows(result.entities, result.raw as OperationalServiceRaw[]);
        return { data: rows, total: count, sortResult };
      },
    );

    await this.hydratePrimaryServicePlanNames(data, tenantId, schemaName);

    // Descifrar PII para respuesta
    const hydratedData: OperationalSubscriber[] = data.map((subscriber: OperationalSubscriber) => {
      this.decryptSubscriberFields(subscriber);
      subscriber.hasLiveContracts = subscriber.hasLiveContracts === true;
      return subscriber;
    });
    await this.hydrateLegalRepresentativeDisplayNames(hydratedData, filters.canSeeBlocked);
    const marksByParty = await this.privacyMarksReadPort?.activeMarks(
      hydratedData.flatMap((subscriber) => (subscriber.partyId ? [subscriber.partyId] : [])),
    );
    const dataWithMarks: OperationalSubscriber[] = hydratedData.map((subscriber) =>
      Object.assign(subscriber, {
        hasLiveContracts: subscriber.hasLiveContracts,
        privacyMarks: subscriber.partyId ? (marksByParty?.[subscriber.partyId] ?? []) : [],
      }),
    );

    return {
      data: dataWithMarks,
      total,
      meta: buildPageMeta({
        total,
        page,
        limit,
        randomAccess: true,
        sortableFields: SORTABLE_FIELDS,
        sortBy: sortResult.appliedSortBy ?? undefined,
        sortDir: sortResult.appliedSortDir ?? undefined,
      }),
    };
  }

  /** Conteos globales del tenant en una sola agregación PostgreSQL. */
  async getQueueCounts(): Promise<SubscriberQueueCounts> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows = (await qr.query(
        `SELECT
           COUNT(*) FILTER (WHERE s.status::text = 'ACTIVE') AS active,
           COUNT(*) FILTER (WHERE s.status::text = 'SUSPENDED') AS suspended,
           COUNT(*) FILTER (WHERE ${CONTACT_PENDING_SQL}) AS contact_pending,
           COUNT(*) FILTER (WHERE ${FISCAL_INCOMPLETE_SQL}) AS fiscal_incomplete,
           COUNT(*) FILTER (WHERE NOT ${HAS_LIVE_SERVICES_SQL}) AS without_live_services
         FROM subscribers s
         WHERE s.tenant_id = $1
           AND s.deleted_at IS NULL
           AND s.anonymized_at IS NULL
           AND ${LISTED_SUBSCRIBER_SCOPE_SQL}`,
        [tenantId],
      )) as Array<{
        active: string | number;
        suspended: string | number;
        contact_pending: string | number;
        fiscal_incomplete: string | number;
        without_live_services: string | number;
      }>;
      const counts = rows[0];
      // Alcance aparte: la bandeja «Por activar» no entra en los conteos de arriba.
      const pending = (await qr.query(
        `SELECT count(*)::int AS total
           FROM subscribers s
          WHERE s.tenant_id = $1
            AND s.deleted_at IS NULL
            AND s.anonymized_at IS NULL
            AND ${PENDING_ACTIVATION_SCOPE_SQL}`,
        [tenantId],
      )) as Array<{ total: number | string }>;
      return SubscriberQueueCountsSchema.parse({
        active: Number(counts?.active ?? 0),
        suspended: Number(counts?.suspended ?? 0),
        contactPending: Number(counts?.contact_pending ?? 0),
        fiscalIncomplete: Number(counts?.fiscal_incomplete ?? 0),
        withoutLiveServices: Number(counts?.without_live_services ?? 0),
        pendingActivation: Number(pending?.[0]?.total ?? 0),
      });
    });
  }

  private async hydratePrimaryServicePlanNames(
    subscribers: OperationalSubscriber[],
    tenantId: string,
    schemaName: string,
  ): Promise<void> {
    const ids = [
      ...new Set(
        subscribers.flatMap((subscriber) =>
          subscriber.primaryServicePlanId ? [subscriber.primaryServicePlanId] : [],
        ),
      ),
    ];
    if (ids.length === 0) return;
    const plansById = await this.planCatalogReadPort.getPlansByIds(tenantId, schemaName, ids);
    for (const subscriber of subscribers) {
      const primaryService = subscriber.primaryService;
      const planId = subscriber.primaryServicePlanId;
      if (!primaryService || !planId) continue;
      const plan = plansById.get(planId);
      primaryService.planName = plan?.active ? plan.name : null;
    }
  }

  /**
   * Obtener suscriptor por ID con PII descifrado.
   */
  async findById(id: string, canSeeBlocked = false): Promise<Subscriber> {
    const { schemaName } = TenantContext.getOrThrow();

    const entity = await runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      qr.manager.findOne(Subscriber, { where: { id } }),
    );

    if (!entity) {
      throw subscriberNotFound(id);
    }

    const hydrated = this.decryptSubscriberFields(entity);
    await this.hydrateLegalRepresentativeDisplayNames([hydrated], canSeeBlocked);
    return hydrated;
  }

  /**
   * Actualizar suscriptor. Recalcula IVA si cambia personType o stratum.
   */
  async update(
    id: string,
    dto: {
      personType?: PersonType | undefined;
      customerSegment?: CustomerSegment | undefined;
      documentType?: string | undefined;
      documentNumber?: string | undefined;
      firstName?: string | undefined;
      lastName?: string | undefined;
      stratum?: number | null | undefined;
      birthDate?: string | undefined;
      nit?: string | undefined;
      nitVerificationDigit?: string | undefined;
      businessName?: string | undefined;
      commercialName?: string | undefined;
      legalRepresentative?:
        | { fullName: string; documentType: DocumentType; documentNumber: string }
        | undefined;
      vatResponsibility?: VatResponsibility | undefined;
      rutResponsibilities?: RutResponsibility[] | undefined;
      email?: string | null | undefined;
      phone?: string | null | undefined;
      altContactName?: string | undefined;
      altContactPhone?: string | undefined;
      whatsapp?: string | undefined;
      address?: string | undefined;
      neighborhood?: string | undefined;
      city?: string | undefined;
      department?: string | undefined;
      postalCode?: string | undefined;
      latitude?: number | undefined;
      longitude?: number | undefined;
      coverageNodeId?: string | undefined;
      externalId?: string | undefined;
      expedienteId?: string | null | undefined;
      manualOverrideReason?: string | null | undefined;
    },
    actorId: string,
    options: { canWriteDocument?: boolean; canManageContracts?: boolean } = {},
  ): Promise<Subscriber> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    let pendingAutoContractExpedienteId: string | null = null;
    let prospectExpedienteId: string | null = null;
    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = await qr.manager.findOne(Subscriber, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!entity) throw new NotFoundException(`Suscriptor ${id} no encontrado`);
      if (entity.anonymizedAt != null) throw titularAnonymizedConflict();
      // N-1: el segmento se propaga a contratos; sin crm.contracts.manage no se escribe nada.
      if (dto.customerSegment && dto.customerSegment !== entity.customerSegment) {
        await this.assertCanSyncOpenContracts(
          qr.manager,
          tenantId,
          id,
          dto.customerSegment,
          options.canManageContracts === true,
        );
      }

      const effectivePersonType = dto.personType ?? entity.personType;
      const effectiveVatResponsibility = dto.vatResponsibility ?? entity.vatResponsibility;
      const effectiveRutResponsibilities = dto.rutResponsibilities ?? entity.rutResponsibilities;
      if (
        (dto.personType !== undefined ||
          dto.vatResponsibility !== undefined ||
          dto.rutResponsibilities !== undefined) &&
        isRutResponsibilitiesRequired({
          personType: effectivePersonType,
          vatResponsibility: effectiveVatResponsibility,
        }) &&
        !effectiveRutResponsibilities?.length
      ) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Payload invalido para el boundary externo de CRM.',
          details: {
            formErrors: [],
            fieldErrors: {
              rutResponsibilities: ['Selecciona al menos una responsabilidad del RUT'],
            },
          },
        });
      }

      const nextEmailEncrypted =
        dto.email === undefined
          ? entity.emailEncrypted
          : dto.email
            ? this.encryptValue(dto.email)
            : null;
      const nextPhoneEncrypted =
        dto.phone === undefined
          ? entity.phoneEncrypted
          : dto.phone
            ? this.encryptValue(dto.phone)
            : null;
      if (
        entity.status === SubscriberStatus.ACTIVE &&
        !hasRealContact({ emailEncrypted: nextEmailEncrypted, phoneEncrypted: nextPhoneEncrypted })
      ) {
        throw new UnprocessableEntityException({
          code: 'SUBSCRIBER_CONTACT_REQUIRED',
          message: 'Un suscriptor activo necesita al menos un teléfono o un correo.',
        });
      }

      // Recalcular IVA si cambia personType o stratum
      const effectiveStratum = dto.stratum !== undefined ? dto.stratum : entity.stratum;
      const effectiveSegment = dto.customerSegment ?? entity.customerSegment;

      if (dto.personType || dto.stratum !== undefined || dto.customerSegment) {
        const { vatTreatment } = this.vatTreatmentService.applyTaxFields(
          effectivePersonType,
          effectiveStratum,
          effectiveSegment,
        );
        entity.vatTreatment = vatTreatment;
      }

      // Actualizar campos
      if (dto.personType) entity.personType = dto.personType;
      const previousSegment = entity.customerSegment;
      if (dto.customerSegment) entity.customerSegment = dto.customerSegment;
      if (dto.documentType !== undefined)
        entity.documentType = (dto.documentType as DocumentType | undefined) ?? null;
      if (dto.documentNumber !== undefined) {
        entity.documentNumberEncrypted = dto.documentNumber
          ? this.encryptValue(dto.documentNumber)
          : null;
        entity.documentNumberHash = dto.documentNumber
          ? hashDocumentNumber(dto.documentNumber, this.piiHashKey)
          : null;
      }
      if (dto.firstName !== undefined) entity.firstName = dto.firstName;
      if (dto.lastName !== undefined) entity.lastName = dto.lastName;
      if (dto.stratum !== undefined) entity.stratum = dto.stratum;
      if (dto.birthDate !== undefined) entity.birthDate = dto.birthDate || null;
      if (dto.nit !== undefined || dto.nitVerificationDigit !== undefined) {
        // S-13: el NIT de persona natural es su cédula; cambiarlo exige el permiso del documento.
        if (
          options.canWriteDocument === false &&
          (dto.personType ?? entity.personType) !== PersonType.JURIDICA
        ) {
          throw new ForbiddenException({
            code: 'SUBSCRIBER_DOCUMENT_WRITE_FORBIDDEN',
            message: 'No tienes autorización para registrar o cambiar el número de documento.',
          });
        }
        const parsedNit = dto.nit !== undefined ? parseExpedienteNit(dto.nit) : null;
        const nextNit = parsedNit?.nit ?? dto.nit ?? entity.nit;
        const nextDigit =
          parsedNit?.verificationDigit ?? dto.nitVerificationDigit ?? entity.nitVerificationDigit;
        const nitChanged = dto.nit !== undefined && nextNit !== entity.nit;
        if (
          nitChanged &&
          parsedNit?.verificationDigit == null &&
          dto.nitVerificationDigit === undefined
        ) {
          throw new BadRequestException(
            'El dígito de verificación del NIT es obligatorio al cambiarlo.',
          );
        }
        if (nitChanged && (!nextDigit || !/^\d$/u.test(nextDigit))) {
          throw new BadRequestException('El dígito de verificación del NIT no es válido.');
        }
        if (nextNit && nextDigit && calculateNitVerificationDigit(nextNit) !== nextDigit) {
          throw new BadRequestException('El dígito de verificación del NIT no coincide.');
        }
        entity.nit = nextNit ?? null;
        entity.nitVerificationDigit = nextDigit ?? null;
      }
      if (dto.businessName !== undefined) entity.businessName = dto.businessName;
      if (dto.commercialName !== undefined) entity.commercialName = dto.commercialName;
      if (dto.vatResponsibility !== undefined) entity.vatResponsibility = dto.vatResponsibility;
      if (dto.rutResponsibilities !== undefined)
        entity.rutResponsibilities = dto.rutResponsibilities;
      if (dto.email !== undefined) {
        entity.emailEncrypted = nextEmailEncrypted;
        entity.emailHash = dto.email ? hashEmail(dto.email, this.piiHashKey) : null;
      }
      if (dto.phone !== undefined) {
        entity.phoneEncrypted = nextPhoneEncrypted;
        entity.phoneHash = dto.phone ? this.hmacPhoneHash(dto.phone) : null;
      }
      if (dto.altContactName !== undefined)
        entity.altContactName = dto.altContactName ? dto.altContactName.trim() : null;
      if (dto.altContactPhone !== undefined)
        entity.altContactPhoneEncrypted = dto.altContactPhone
          ? this.encryptValue(dto.altContactPhone)
          : null;
      if (dto.whatsapp !== undefined) {
        entity.whatsapp = null;
        entity.whatsappEncrypted = dto.whatsapp ? this.encryptValue(dto.whatsapp) : null;
        entity.whatsappHmac = dto.whatsapp ? this.hmacPhoneHash(dto.whatsapp.trim()) : null;
      }
      if (dto.address !== undefined) entity.address = dto.address;
      if (dto.neighborhood !== undefined) entity.neighborhood = dto.neighborhood;
      if (dto.city !== undefined) entity.city = dto.city;
      if (dto.department !== undefined) entity.department = dto.department;
      if (dto.postalCode !== undefined) entity.postalCode = dto.postalCode;
      if (dto.latitude !== undefined) entity.latitude = dto.latitude;
      if (dto.longitude !== undefined) entity.longitude = dto.longitude;
      if (dto.coverageNodeId !== undefined) entity.coverageNodeId = dto.coverageNodeId;
      if (dto.externalId !== undefined) entity.externalId = dto.externalId;
      if (dto.expedienteId !== undefined) entity.expedienteId = dto.expedienteId;
      if (dto.manualOverrideReason !== undefined) {
        const normalizedReason = dto.manualOverrideReason?.trim() || null;
        if (normalizedReason && normalizedReason.length < 10) {
          throw new BadRequestException(
            'manualOverrideReason debe tener al menos 10 caracteres para el alta manual.',
          );
        }
        entity.manualOverrideReason = normalizedReason;
      }

      if (dto.legalRepresentative) {
        if (effectivePersonType !== PersonType.JURIDICA) {
          throw new BadRequestException('El representante legal solo aplica a persona jurídica.');
        }
        const representativeName = dto.legalRepresentative.fullName.trim();
        const representative = await this.partyWritePort.ensurePartyWithRole(
          {
            partyType: PartyType.NATURAL,
            documentType: this.toPartyDocumentType(
              dto.legalRepresentative.documentType,
              PersonType.NATURAL,
            ),
            documentNumber: dto.legalRepresentative.documentNumber,
            displayName: representativeName.slice(0, 160),
            legalName: representativeName,
          },
          PartyRoleType.LEGAL_REPRESENTATIVE,
          { manager: qr.manager, actorUserId: actorId },
        );
        entity.legalRepresentativePartyId = representative.partyId;
        entity.legalRepresentativeDisplayName = representative.identity.displayName;
      }
      await qr.manager.save(Subscriber, entity);
      if (dto.customerSegment && dto.customerSegment !== previousSegment) {
        await this.propagateSegmentToOpenContracts(
          qr.manager,
          tenantId,
          id,
          dto.customerSegment,
          actorId,
        );
      }
      if (entity.contractAutoCreationIssue && entity.expedienteId) {
        pendingAutoContractExpedienteId = entity.expedienteId;
      }
      if (entity.status === SubscriberStatus.PROSPECT && entity.expedienteId) {
        prospectExpedienteId = entity.expedienteId;
      }
    });

    this.logger.log(`Suscriptor actualizado: ${id} [actor: ${actorId}]`);

    // Registro de auditoría — diff de campos modificados, sin PII
    // Solo se conservan nombres de campos; el contenido previo/nuevo puede ser PII.
    const diff = { changedFields: Object.keys(dto).sort() };
    await this.auditService.log({
      action: AuditAction.UPDATE,
      entityType: 'Subscriber',
      entityId: id,
      userId: actorId,
      newValue: diff,
      isDiff: true,
    });

    if (pendingAutoContractExpedienteId) {
      await this.retryPendingAutoContract(id, pendingAutoContractExpedienteId, actorId);
    }
    if (prospectExpedienteId) {
      await this.retryPendingActivation(prospectExpedienteId, actorId);
    }

    return this.findById(id);
  }

  /** Sin `crm.contracts.manage`, rechaza si el cambio de segmento alcanzaría contratos abiertos (N-1). */
  private async assertCanSyncOpenContracts(
    manager: EntityManager,
    tenantId: string,
    subscriberId: string,
    segment: CustomerSegment,
    canManageContracts: boolean,
  ): Promise<void> {
    if (canManageContracts) return;
    // Mismo predicado que la propagación; FOR UPDATE las deja fijas hasta el cierre de la transacción.
    const open = (await manager.query(
      `SELECT id FROM contracts
        WHERE subscriber_id = $2 AND tenant_id = $3 AND deleted_at IS NULL
          AND status IN ('DRAFT', 'ACTIVE', 'SUSPENDED')
          AND customer_segment IS DISTINCT FROM $1
        ORDER BY id FOR UPDATE`,
      [segment, subscriberId, tenantId],
    )) as unknown[];
    if (open.length === 0) return;
    throw new ForbiddenException({
      code: 'SUBSCRIBER_SEGMENT_REQUIRES_CONTRACTS_MANAGE',
      message:
        'Cambiar el segmento también actualiza los contratos abiertos del titular y necesitas permiso para gestionar contratos.',
    });
  }

  /**
   * El segmento del contrato es siempre el del titular: al cambiarlo se alinean los contratos no
   * terminados en la misma transacción. No toca la copia del plan ni el precio (riesgo 285): el
   * precio cambia solo con el cambio de plan.
   */
  private async propagateSegmentToOpenContracts(
    manager: EntityManager,
    tenantId: string,
    subscriberId: string,
    segment: CustomerSegment,
    actorId: string,
  ): Promise<void> {
    // TypeORM devuelve `[filas, afectadas]` en un UPDATE ... RETURNING de PostgreSQL.
    const [rows] = (await manager.query(
      `WITH prev AS (
         SELECT id, customer_segment FROM contracts
          WHERE subscriber_id = $2 AND tenant_id = $3 AND deleted_at IS NULL
            AND status IN ('DRAFT', 'ACTIVE', 'SUSPENDED')
            AND customer_segment IS DISTINCT FROM $1
          ORDER BY id
          FOR UPDATE)
       UPDATE contracts c SET customer_segment = $1, updated_at = now()
         FROM prev WHERE c.id = prev.id
       RETURNING c.id::text AS id, prev.customer_segment AS previous`,
      [segment, subscriberId, tenantId],
    )) as [Array<{ id: string; previous: string | null }>, number];
    for (const row of rows) {
      await this.auditService.logWithin(
        {
          action: AuditAction.UPDATE,
          entityType: 'ContractSegmentSync',
          entityId: row.id,
          userId: actorId,
          oldValue: { customerSegment: row.previous },
          newValue: { customerSegment: segment, subscriberId },
        },
        manager,
      );
    }
  }

  /**
   * Cierre de venta fase 2: con aviso de contrato automático pendiente, completar datos del
   * suscriptor reintenta la creación (idempotente). El puerto se resuelve en ejecución porque
   * ContractsModule importa SubscribersModule. Un fallo no revierte la actualización ya guardada.
   */
  private async retryPendingAutoContract(
    subscriberId: string,
    expedienteId: string,
    actorId: string,
  ): Promise<void> {
    if (!this.moduleRef) return;
    try {
      const port = this.moduleRef.get(ContractAutoCreationPort, { strict: false });
      await port.retryPendingForSubscriber({ subscriberId, expedienteId, actorId });
    } catch (error) {
      this.logger.warn(
        `[contract-auto] Reintento del contrato automático fallido subscriber=${subscriberId} ${summarizeErrorForLog(error)}`,
      );
    }
  }

  /**
   * ADR-027 (enmienda 2026-12-21): con los datos o el estado del suscriptor al día, reintenta la
   * etapa 2 de su expediente. Mismo patrón que `retryPendingAutoContract`: el puerto se resuelve en
   * ejecución y un fallo no revierte lo ya guardado.
   */
  private async retryPendingActivation(expedienteId: string, actorId: string): Promise<void> {
    if (!this.moduleRef) return;
    try {
      const port = this.moduleRef.get(ExpedienteActivationRetryPort, { strict: false });
      await port.retryPendingActivation(expedienteId, actorId);
    } catch (error) {
      this.logger.warn(
        `[activation-retry] Reintento de la activación fallido expediente=${expedienteId} ${summarizeErrorForLog(error)}`,
      );
    }
  }

  /**
   * Soft delete de suscriptor.
   */
  async remove(id: string, actorId: string): Promise<void> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const auditContext = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = await qr.manager.findOne(Subscriber, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!entity) throw new NotFoundException(`Suscriptor ${id} no encontrado`);
      if (entity.anonymizedAt != null) throw titularAnonymizedConflict();
      await qr.manager.softDelete(Subscriber, { id, tenantId });
      return {
        personType: entity.personType,
        customerSegment: entity.customerSegment,
        status: entity.status,
      };
    });

    this.logger.log(`Suscriptor eliminado (soft): ${id} [actor: ${actorId}]`);

    // Registro de auditoría — sin PII
    await this.auditService.log({
      action: AuditAction.DELETE,
      entityType: 'Subscriber',
      entityId: id,
      userId: actorId,
      newValue: {
        personType: auditContext.personType,
        customerSegment: auditContext.customerSegment,
        status: auditContext.status,
      },
    });
  }

  /**
   * Transición de estado del suscriptor.
   */
  async transitionStatus(
    id: string,
    targetStatus: SubscriberStatus,
    reason: string | null,
    actorId: string,
  ): Promise<Subscriber> {
    const result = await this.statusTransitionService.transition(id, targetStatus, reason, actorId);
    const subscriber = await this.findById(id);
    // R2: activado desde su ficha, el expediente y el estado comercial se ponen al día.
    if (
      targetStatus === SubscriberStatus.ACTIVE &&
      result.fromStatus !== SubscriberStatus.ACTIVE &&
      subscriber.expedienteId
    ) {
      await this.retryPendingActivation(subscriber.expedienteId, actorId);
      return this.findById(id);
    }
    return subscriber;
  }

  /**
   * Búsqueda determinista por documento, NIT, email o teléfono.
   * Usa columnas HMAC-SHA-256 (`*_hmac`, SEC-P1 / migraciones 108–109).
   */
  async search(query: {
    documentNumber?: string | undefined;
    nit?: string | undefined;
    email?: string | undefined;
    phone?: string | undefined;
    excludeBlocked?: boolean | undefined;
    canSeeBlocked?: boolean | undefined;
  }): Promise<OperationalSubscriber[]> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const blockedPartyIds = query.excludeBlocked ? await this.getBlockedPartyIds() : [];

    const results: OperationalSubscriber[] = await runInTenantSchema(
      this.dataSource,
      schemaName,
      async (qr) => {
        const qb = qr.manager.createQueryBuilder(Subscriber, 's');
        addPrimaryServiceProjection(qb);

        const conditions: string[] = [];
        const params: Record<string, string> = {};

        // Búsqueda por HMAC (columnas *_hmac)
        if (query.documentNumber) {
          conditions.push('s.documentNumberHash = :docHash');
          params.docHash = hashDocumentNumber(query.documentNumber, this.piiHashKey);
        }

        if (query.nit) {
          conditions.push('s.nit = :nit');
          params.nit = query.nit;
        }

        if (query.email) {
          conditions.push('s.emailHash = :emailHash');
          params.emailHash = hashEmail(query.email, this.piiHashKey);
        }

        if (query.phone) {
          conditions.push('s.phoneHash = :phoneHash');
          params.phoneHash = this.hmacPhoneHash(query.phone);
        }

        if (conditions.length === 0) {
          return [];
        }

        qb.where(conditions.join(' AND '), params);
        qb.andWhere('s.tenantId = :tenantId', { tenantId });
        qb.andWhere(LISTED_SUBSCRIBER_SCOPE_SQL);
        qb.addSelect(
          `EXISTS (
          SELECT 1
            FROM contracts lifecycle_contract
           WHERE lifecycle_contract.subscriber_id = s.id
             AND lifecycle_contract.tenant_id = s.tenant_id
             AND lifecycle_contract.deleted_at IS NULL
             AND lifecycle_contract.status::text IN ('ACTIVE', 'SUSPENDED')
        )`,
          's_has_live_contracts',
        );
        if (blockedPartyIds.length > 0) {
          qb.andWhere('(s.partyId IS NULL OR s.partyId <> ALL(CAST(:blockedPartyIds AS uuid[])))', {
            blockedPartyIds,
          });
        }
        const result = await qb.take(100).getRawAndEntities();
        const rows = mapOperationalRows(result.entities, result.raw as OperationalServiceRaw[]);
        return rows.map((subscriber, index) => {
          const value = result.raw[index]?.s_has_live_contracts;
          subscriber.hasLiveContracts = value === true || value === 'true' || value === 't';
          return subscriber;
        });
      },
    );

    await this.hydratePrimaryServicePlanNames(results, tenantId, schemaName);
    const hydrated: OperationalSubscriber[] = results.map((subscriber) => {
      this.decryptSubscriberFields(subscriber);
      return subscriber;
    });
    await this.hydrateLegalRepresentativeDisplayNames(hydrated, query.canSeeBlocked);
    const marksByParty = await this.privacyMarksReadPort?.activeMarks(
      hydrated.flatMap((subscriber) => (subscriber.partyId ? [subscriber.partyId] : [])),
    );
    return hydrated.map((subscriber) =>
      Object.assign(subscriber, {
        privacyMarks: subscriber.partyId ? (marksByParty?.[subscriber.partyId] ?? []) : [],
      }),
    );
  }

  private async getBlockedPartyIds(): Promise<string[]> {
    if (!this.privacyMarksReadPort) {
      throw new ServiceUnavailableException({
        code: 'PRIVACY_MARKS_UNAVAILABLE',
        message: 'No se pudo aplicar la protección de privacidad a la búsqueda.',
      });
    }
    return this.privacyMarksReadPort.partyIdsWithActiveMark('DATOS_BLOQUEADOS');
  }

  private async hydrateLegalRepresentativeDisplayNames(
    subscribers: Subscriber[],
    canSeeBlocked = false,
  ): Promise<void> {
    const partyIds = [
      ...new Set(
        subscribers.flatMap((subscriber) =>
          subscriber.legalRepresentativePartyId ? [subscriber.legalRepresentativePartyId] : [],
        ),
      ),
    ];
    if (partyIds.length === 0) {
      subscribers.forEach((subscriber) => (subscriber.legalRepresentativeDisplayName = null));
      return;
    }

    const parties = this.partyReadPort ? await this.partyReadPort.getByIds(partyIds) : [];
    if (!this.privacyMarksReadPort) {
      throw new ServiceUnavailableException({
        code: 'PRIVACY_MARKS_UNAVAILABLE',
        message: 'No se pudo aplicar la protección de privacidad al representante legal.',
      });
    }
    const marksByParty = await this.privacyMarksReadPort.activeMarks(partyIds);
    const displayNames = new Map(
      parties.map((party) => {
        const anonymized = party.displayName === 'ANONIMIZADO';
        const blocked = (marksByParty[party.id] ?? []).includes('DATOS_BLOQUEADOS');
        const displayName = anonymized
          ? 'Anonimizado'
          : blocked && !canSeeBlocked
            ? 'Datos bloqueados'
            : party.displayName;
        return [party.id, displayName] as const;
      }),
    );
    for (const subscriber of subscribers) {
      subscriber.legalRepresentativeDisplayName = subscriber.legalRepresentativePartyId
        ? (displayNames.get(subscriber.legalRepresentativePartyId) ?? null)
        : null;
    }
  }

  /**
   * Crear suscriptor PROSPECT a partir de un expediente en LISTO_PARA_INSTALACION.
   * Invocado por SubscriberCreationService.
   *
   * Paso 5 — Guard: requiere partyId válido (ADR-030 F5).
   * Un Subscriber siempre debe tener un Party asociado al crearse.
   */
  async createFromExpediente(
    expedienteId: string,
    overrides: {
      personType: PersonType;
      customerSegment: CustomerSegment;
      documentType?: string | undefined;
      documentNumber?: string | undefined;
      firstName?: string | undefined;
      lastName?: string | undefined;
      stratum?: number | null | undefined;
      businessName?: string | undefined;
      nit?: string | undefined;
      nitVerificationDigit?: string | undefined;
      email?: string | null | undefined;
      phone?: string | null | undefined;
      altContactName?: string | undefined;
      altContactPhone?: string | undefined;
      address: string;
      city?: string | undefined;
      department?: string | undefined;
      neighborhood?: string | undefined;
      postalCode?: string | undefined;
      latitude?: number | undefined;
      longitude?: number | undefined;
      // Vínculo obligatorio a Party (MOD08 — ADR-030 F4/F5)
      partyId?: string | null;
      partyDocumentNumber?: string;
      partyDocumentType?: DocumentTypeParty;
    },
    actorId: string,
  ): Promise<Subscriber> {
    const subscriber = await this.create(
      {
        personType: overrides.personType,
        customerSegment: overrides.customerSegment,
        documentType: overrides.documentType,
        documentNumber: overrides.documentNumber,
        firstName: overrides.firstName,
        lastName: overrides.lastName,
        stratum: overrides.stratum,
        businessName: overrides.businessName,
        nit: overrides.nit,
        nitVerificationDigit: overrides.nitVerificationDigit,
        email: overrides.email ?? undefined,
        phone: overrides.phone ?? undefined,
        altContactName: overrides.altContactName,
        altContactPhone: overrides.altContactPhone,
        address: overrides.address,
        city: overrides.city,
        department: overrides.department,
        neighborhood: overrides.neighborhood,
        postalCode: overrides.postalCode,
        latitude: overrides.latitude,
        longitude: overrides.longitude,
        partyDocumentNumber: overrides.partyDocumentNumber,
        partyDocumentType: overrides.partyDocumentType,
        expedienteId,
        initialStatus: SubscriberStatus.PROSPECT,
        convertedAt: new Date(),
      },
      actorId,
    );
    return subscriber;
  }

  /** Dentro de la transacción del llamante: ¿la oportunidad ya tiene suscriptor? */
  existsByExpedienteId(expedienteId: string, manager: EntityManager): Promise<boolean> {
    return manager.exists(Subscriber, { where: { expedienteId } });
  }

  /**
   * Antes de que la oportunidad reactive a su suscriptor cancelado, y en la transacción que cambia
   * su etapa: sin autorización del titular no cambia nada.
   */
  async assertCanReactivateFromExpediente(
    expedienteId: string,
    manager: EntityManager,
  ): Promise<void> {
    // Sin bloquear la fila: el orden del sistema es suscriptor → oportunidad y aquí ya se tiene la
    // oportunidad. reactivateFromExpediente vuelve a comprobarlo con el suscriptor bloqueado.
    const subscriber = await manager.findOne(Subscriber, { where: { expedienteId } });
    if (subscriber?.status !== SubscriberStatus.CANCELLED) return;
    await assertTitularAuthorized(
      this.privacyAuthorizationReadPort,
      subscriber.partyId,
      manager,
      'REACTIVATION_AUTHORIZATION_MISSING',
    );
  }

  async findByExpedienteId(expedienteId: string): Promise<Subscriber | null> {
    const { schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      qr.manager.findOne(Subscriber, { where: { expedienteId } }),
    );
  }

  assertWritableReferences(references: TitularWriteReference[], qr: QueryRunner): Promise<void> {
    return assertTitularWritable(references, qr);
  }

  resolveTicketParties(
    references: CrmTicketPartyLookup[],
    qr: QueryRunner,
  ): Promise<CrmTicketPartySnapshot[]> {
    return resolveTicketParties(references, qr, this.privacyMarksReadPort);
  }

  findTicketRequesterIdsByName(term: string, qr: QueryRunner): Promise<string[]> {
    return findTicketRequesterIdsByName(term, qr, this.privacyMarksReadPort);
  }

  async findSummaryByExpedienteId(
    expedienteId: string,
  ): Promise<{ id: string; status: SubscriberStatus; fullName: string } | null> {
    const { schemaName } = TenantContext.getOrThrow();
    const subscriber = await runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      qr.manager.findOne(Subscriber, {
        where: { expedienteId },
        select: [
          'id',
          'status',
          'firstName',
          'lastName',
          'businessName',
          'commercialName',
          'expedienteId',
        ],
      }),
    );

    if (!subscriber) {
      return null;
    }

    const fullName =
      subscriber.commercialName ||
      subscriber.businessName ||
      [subscriber.firstName, subscriber.lastName].filter(Boolean).join(' ').trim() ||
      null;

    if (!fullName) {
      return null;
    }

    return {
      id: subscriber.id,
      status: subscriber.status,
      fullName,
    };
  }

  async findActivationRequirementsByExpedienteId(
    expedienteId: string,
  ): Promise<SubscriberActivationRequirements | null> {
    const subscriber = await this.findByExpedienteId(expedienteId);
    return subscriber ? evaluateActivationRequirements(subscriber) : null;
  }

  async listContractIds(
    tenantId: string,
    schemaName: string,
    subscriberId: string,
  ): Promise<string[]> {
    const rows = (await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.query(
        `SELECT id::text AS id
           FROM contracts
          WHERE tenant_id = $1
            AND subscriber_id = $2
            AND deleted_at IS NULL
          ORDER BY id`,
        [tenantId, subscriberId],
      ),
    )) as Array<{ id: string }>;

    return rows.map(({ id }) => id);
  }

  async findExpedienteId(
    tenantId: string,
    schemaName: string,
    subscriberId: string,
  ): Promise<string | null> {
    const rows = (await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.query(
        `SELECT expediente_id::text AS expediente_id
           FROM subscribers
          WHERE tenant_id = $1
            AND id = $2
            AND deleted_at IS NULL
          LIMIT 1`,
        [tenantId, subscriberId],
      ),
    )) as Array<{ expediente_id: string | null }>;

    return rows[0]?.expediente_id ?? null;
  }

  async findExistingSubscriberIds(
    tenantId: string,
    schemaName: string,
    subscriberIds: string[],
  ): Promise<string[]> {
    const normalizedIds = [...new Set(subscriberIds.map((id) => id.toLowerCase()))].filter((id) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(id),
    );
    if (normalizedIds.length === 0) return [];

    const rows = (await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.query(
        `SELECT id::text AS id
           FROM subscribers
          WHERE tenant_id = $1::uuid
            AND deleted_at IS NULL
            AND id = ANY($2::uuid[])
          ORDER BY id`,
        [tenantId, normalizedIds],
      ),
    )) as Array<{ id: string }>;

    return rows.map(({ id }) => id);
  }

  async activateFromExpediente(expedienteId: string, actorId: string): Promise<Subscriber | null> {
    let subscriber = await this.findByExpedienteId(expedienteId);
    if (!subscriber) {
      return null;
    }

    if (subscriber.status === SubscriberStatus.CANCELLED) {
      await this.statusTransitionService.reactivateFromExpediente(
        subscriber.id,
        expedienteId,
        actorId,
      );
      subscriber = { ...subscriber, status: SubscriberStatus.PROSPECT } as Subscriber;
    }

    if (!hasRealContact(subscriber)) {
      await this.auditService.log({
        action: AuditAction.UPDATE,
        entityType: 'Subscriber',
        entityId: subscriber.id,
        userId: actorId,
        newValue: {
          event: 'ACTIVATION_BLOCKED_CONTACT_PENDING',
          source: 'expediente',
          expedienteId,
          status: subscriber.status,
        },
      });
      return null;
    }

    if (subscriber.status === SubscriberStatus.ACTIVE) return this.findById(subscriber.id);

    if (subscriber.status !== SubscriberStatus.PROSPECT) {
      return null;
    }

    await this.statusTransitionService.transition(
      subscriber.id,
      SubscriberStatus.ACTIVE,
      `Activación automática desde expediente ${expedienteId}`,
      actorId,
    );

    return this.findById(subscriber.id);
  }

  async reactivateProspectFromExpediente(
    expedienteId: string,
    actorId: string,
  ): Promise<Subscriber | null> {
    const subscriber = await this.findByExpedienteId(expedienteId);
    if (!subscriber) return null;
    if (subscriber.status !== SubscriberStatus.CANCELLED) {
      return subscriber.status === SubscriberStatus.PROSPECT
        ? this.decryptSubscriberFields(subscriber)
        : null;
    }

    await this.statusTransitionService.reactivateFromExpediente(
      subscriber.id,
      expedienteId,
      actorId,
    );
    return this.findById(subscriber.id);
  }

  async cancelProspectFromExpediente(
    expedienteId: string,
    reason: string | null,
    actorId: string,
  ): Promise<Subscriber | null> {
    const subscriber = await this.findByExpedienteId(expedienteId);
    if (!subscriber || subscriber.status !== SubscriberStatus.PROSPECT) {
      return null;
    }

    await this.statusTransitionService.transition(
      subscriber.id,
      SubscriberStatus.CANCELLED,
      reason ?? `Cancelación automática por descarte de expediente ${expedienteId}`,
      actorId,
    );

    return this.findById(subscriber.id);
  }

  async get360View(id: string, canSeeBlocked = false): Promise<Subscriber360ServiceView> {
    const subscriber = await this.findById(id, canSeeBlocked);
    let expedienteSummary: Subscriber360ExpedienteSummary | null = null;
    let expedienteRecord: ExpedienteRecord | null = null;

    if (subscriber.expedienteId) {
      const expedienteId = subscriber.expedienteId;
      const { schemaName } = TenantContext.getOrThrow();
      const expediente = await runInTenantSchema(this.dataSource, schemaName, async (qr) =>
        qr.manager.findOne(ExpedienteRecord, {
          where: { id: expedienteId },
          relations: ['consents'],
        }),
      );

      if (expediente) {
        expedienteRecord = expediente;

        // Compatibilidad con subscribers creados antes de propagar postalCode
        // desde expediente en la conversión automática.
        if (!subscriber.postalCode && expediente.postalCode) {
          subscriber.postalCode = expediente.postalCode;
        }

        expedienteSummary = {
          id: expediente.id,
          fullName: expediente.fullName,
          status: expediente.status,
          source: expediente.source,
          createdAt: expediente.createdAt.toISOString(),
          statusChangedAt: expediente.statusChangedAt?.toISOString() ?? null,
          paymentMethod: expediente.paymentMethod,
          billingCycle: expediente.billingCycle,
          fiscalName: expediente.fiscalName,
          // Interés comercial capturado durante el proceso CRM
          interestedPlanId: expediente.interestedPlanId,
          additionalProductIds: expediente.additionalProductIds ?? [],
          additionalServiceIds: expediente.additionalServiceIds ?? [],
          commercialNotes: expediente.commercialNotes ?? null,
        };
      }
    }

    // Cargar contratos/servicios contratados del subscriber
    const { schemaName } = TenantContext.getOrThrow();
    const contracts = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows = await qr.manager.find(Contract, {
        where: { subscriberId: id },
        order: { createdAt: 'DESC' },
      });
      const projection = await projectContractsForRead(
        qr.manager,
        rows,
        canSeeBlocked,
        this.fiscalDocumentCrypto,
        this.privacyMarksReadPort,
      );
      return projection.data.map(
        (contract) =>
          ({
            ...contract,
            statusChangedAt: contract.statusChangedAt?.toISOString() ?? null,
            createdAt: contract.createdAt.toISOString(),
            updatedAt: contract.updatedAt.toISOString(),
            deletedAt: contract.deletedAt?.toISOString() ?? null,
          }) satisfies ContractResponse,
      );
    });
    let habeasData: DataAuthorizationView[] = [];
    let arcoRequests: RequestSummary[] = [];
    let marksByParty: Record<string, PrivacyMark[]> = {};
    if (subscriber.partyId) {
      if (!this.privacyMarksReadPort) {
        throw new ServiceUnavailableException({
          code: 'PRIVACY_MARKS_UNAVAILABLE',
          message: 'No se pudo aplicar la protección de privacidad a la ficha del titular.',
        });
      }
      [habeasData, arcoRequests, marksByParty] = await Promise.all([
        this.privacyAuthorizationReadPort?.listForParty(subscriber.partyId) ?? Promise.resolve([]),
        this.privacyRequestsReadPort?.listForParty(subscriber.partyId) ?? Promise.resolve([]),
        this.privacyMarksReadPort.activeMarks([subscriber.partyId]),
      ]);
    }
    const isBlockedWithoutAccess =
      subscriber.anonymizedAt == null &&
      Boolean(
        subscriber.partyId &&
        (marksByParty[subscriber.partyId] ?? []).includes('DATOS_BLOQUEADOS') &&
        !canSeeBlocked,
      );
    const quotes = isBlockedWithoutAccess
      ? []
      : await this.loadSubscriberQuotes(subscriber, schemaName);
    const timelineSeed: Subscriber360TimelineSeedItem[] = [];
    if (subscriber.convertedAt) {
      timelineSeed.push({
        type: 'SUBSCRIBER_CONVERTED',
        occurredAt: subscriber.convertedAt.toISOString(),
        expedienteId: subscriber.expedienteId,
      });
    }
    if (subscriber.activatedAt) {
      timelineSeed.push({
        type: 'SUBSCRIBER_ACTIVATED',
        occurredAt: subscriber.activatedAt.toISOString(),
        expedienteId: subscriber.expedienteId,
      });
    }

    return {
      subscriber,
      contacts: [],
      contracts,
      quotes,
      habeasData,
      arcoRequests,
      privacyMarks: subscriber.partyId ? (marksByParty[subscriber.partyId] ?? []) : [],
      expedienteSummary,
      timelineSeed,
      provisioningReadiness: this.buildProvisioningReadiness(subscriber, expedienteRecord),
    };
  }

  /**
   * Cotizaciones del suscriptor y de su expediente de origen (PRD Fase 04, RF-S404-25).
   * Solo resumen comercial: el snapshot del plan no sale de la 360°. Un titular anonimizado
   * no expone cotizaciones.
   */
  private async loadSubscriberQuotes(
    subscriber: Subscriber,
    schemaName: string,
  ): Promise<Subscriber360Quote[]> {
    if (subscriber.anonymizedAt != null) return [];
    const quoteReadPort = this.crmQuoteReadPort;
    if (!quoteReadPort) {
      throw new ServiceUnavailableException({
        code: 'CRM_QUOTE_READ_UNAVAILABLE',
        message: 'No se pudo cargar el resumen de cotizaciones.',
      });
    }
    return runInTenantSchema(this.dataSource, schemaName, (qr) =>
      quoteReadPort.findForSubscriber(
        qr.manager,
        subscriber.id,
        subscriber.expedienteId ?? undefined,
      ),
    );
  }

  private buildProvisioningReadiness(
    subscriber: Subscriber,
    expediente: ExpedienteRecord | null,
  ): ProvisioningReadinessSummary {
    const hasSubscriberLink = Boolean(subscriber.expedienteId);
    const hasPartyOrDocument = Boolean(
      subscriber.partyId || subscriber.documentNumberEncrypted || subscriber.nit,
    );

    const hasInstallationAddress = Boolean(
      expediente?.installationAddress?.trim() || subscriber.address?.trim(),
    );

    const hasSiteContact = Boolean(
      (expediente?.siteContactName?.trim() && expediente?.siteContactPhoneEncrypted) ||
      subscriber.phoneEncrypted,
    );

    const hasCommercialOffer = Boolean(
      expediente?.interestedPlanId ||
      (expediente?.additionalProductIds?.length ?? 0) > 0 ||
      (expediente?.additionalServiceIds?.length ?? 0) > 0,
    );

    const hasTechnologyDefinition = Boolean(
      expediente?.availableTechnology ||
      (expediente?.candidateTechnologies?.length ?? 0) > 0 ||
      expediente?.feasibility ||
      expediente?.coverageResult,
    );

    const hasTicketReference = Boolean(expediente?.ticketId);
    const hasWorkOrderReference = Boolean(expediente?.workOrderId);
    const hasAssignedTechnician = hasWorkOrderReference;

    const { hasMinimumConsent, isBlockedByLegalStatus } = evaluateLegalConsent(expediente);
    const isBlockedByConsent = Boolean(expediente?.dataConsentRevoked);

    const blockedReason = isBlockedByConsent
      ? 'El consentimiento de datos está revocado para este expediente.'
      : isBlockedByLegalStatus
        ? 'El estado legal del expediente bloquea la preparación para aprovisionamiento.'
        : null;

    const hasRetryableError = hasSubscriberLink && !expediente;
    const retryableErrorMessage = hasRetryableError
      ? 'El subscriber está vinculado a un expediente que no se pudo sincronizar. Reintenta la lectura.'
      : null;

    return evaluateProvisioningReadiness({
      expedienteStatus: (expediente?.status as ExpedienteStatus | null) ?? null,
      subscriberStatus: subscriber.status,
      hasPartyOrDocument,
      hasInstallationAddress,
      hasSiteContact,
      hasCommercialOffer,
      hasTechnologyDefinition,
      hasTicketReference,
      hasWorkOrderReference,
      hasAssignedTechnician,
      hasMinimumConsent,
      isBlocked: isBlockedByConsent || isBlockedByLegalStatus || !hasSubscriberLink,
      blockedReason:
        blockedReason ??
        (!hasSubscriberLink ? 'El subscriber no está vinculado a expediente.' : null),
      hasRetryableError,
      retryableErrorMessage,
    });
  }

  async updateSection(
    id: string,
    section: string,
    payload: Record<string, unknown>,
    actorId: string,
    options: { canWriteDocument?: boolean; canManageContracts?: boolean } = {},
  ): Promise<Subscriber> {
    const schema =
      SUBSCRIBER_SECTION_SCHEMAS[section as keyof typeof SUBSCRIBER_SECTION_SCHEMAS] ?? null;

    if (!schema) {
      throw new BadRequestException(`Sección de subscriber no válida: ${section}`);
    }

    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'INVALID_SUBSCRIBER_SECTION_PAYLOAD',
        section,
        errors: parsed.error.flatten(),
      });
    }

    const updated = await this.update(id, parsed.data, actorId, options);
    await this.auditService.log({
      action: AuditAction.UPDATE,
      entityType: 'Subscriber',
      entityId: id,
      userId: actorId,
      newValue: {
        section,
        changedFields: Object.keys(parsed.data),
      },
    });

    return updated;
  }

  // ── Cifrado PII (mismo patrón que ExpedienteService) ──

  private requireAuthorizationWriter(): IPrivacyAuthorizationWritePort {
    if (!this.privacyAuthorizationWritePort) {
      throw new ServiceUnavailableException('El registro de autorizaciones no está disponible.');
    }
    return this.privacyAuthorizationWritePort;
  }

  private async findConsentLegalText(version: string): Promise<{ id: string } | null> {
    if (!this.privacyLegalTextReadPort) {
      throw new ServiceUnavailableException('La consulta de textos legales no está disponible.');
    }
    return this.privacyLegalTextReadPort.findByVersion('AUTORIZACION', version);
  }

  private mapConsentPurpose(consentType: string): DataPurpose {
    switch (consentType) {
      case ConsentType.TRATAMIENTO_DATOS:
        return 'TRATAMIENTO_CONTRACTUAL';
      case ConsentType.CONTACTO_COMERCIAL:
        return 'CONTACTO_COMERCIAL';
      default:
        throw new UnprocessableEntityException({
          code: 'CONSENT_PURPOSE_UNRESOLVED',
          message: 'No fue posible clasificar una finalidad del expediente.',
        });
    }
  }

  private encryptValue(plaintext: string): string {
    return encryptAes256Gcm(plaintext, this.encryptionKey);
  }

  private decryptValue(encrypted: string): string {
    return decryptAes256Gcm(encrypted, this.encryptionKey, this.encryptionKeyPrevious);
  }

  /**
   * HMAC-SHA-256 de teléfono (sin normalización de casing; el caller decide formato).
   * Emails usan {@link hashEmail} (toLowerCase + trim).
   */
  private hmacPhoneHash(value: string): string {
    return hmacPii(value, this.piiHashKey);
  }

  private toPartyDocumentType(
    documentType: string | undefined,
    personType: PersonType,
  ): DocumentTypeParty {
    const mapping: Record<string, DocumentTypeParty> = {
      CC: DocumentTypeParty.CC,
      CE: DocumentTypeParty.CE,
      PASAPORTE: DocumentTypeParty.PASAPORTE,
      TI: DocumentTypeParty.TI,
      RUT: DocumentTypeParty.RUT,
      NIT: DocumentTypeParty.NIT,
      NIT_PERSONA: DocumentTypeParty.NIT,
      PEP: DocumentTypeParty.OTHER,
      PTP: DocumentTypeParty.OTHER,
    };
    return (
      (documentType ? mapping[documentType] : undefined) ??
      (personType === PersonType.NATURAL ? DocumentTypeParty.CC : DocumentTypeParty.NIT)
    );
  }

  private isExpedienteUniqueViolation(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const driverError = (error as { driverError?: { code?: string; constraint?: string } })
      .driverError;
    return driverError?.code === '23505' && driverError.constraint === 'uq_subscribers_expediente';
  }

  /**
   * Descifra campos PII del suscriptor para respuesta.
   */
  private decryptSubscriberFields(subscriber: Subscriber): Subscriber {
    // D-K2A-4: un titular suprimido no conserva documento; vacío se leería como «pendiente».
    if (subscriber.anonymizedAt != null) {
      (subscriber as Subscriber & { documentNumber?: string }).documentNumber = ANONYMIZED;
    } else if (subscriber.documentNumberEncrypted) {
      try {
        (subscriber as Subscriber & { documentNumber?: string }).documentNumber = this.decryptValue(
          subscriber.documentNumberEncrypted,
        );
      } catch {
        this.logger.warn(`No se pudo descifrar documentNumber para suscriptor ${subscriber.id}`);
      }
    }

    if (subscriber.emailEncrypted) {
      try {
        (subscriber as Subscriber & { email?: string }).email = this.decryptValue(
          subscriber.emailEncrypted,
        );
      } catch {
        this.logger.warn(`No se pudo descifrar email para suscriptor ${subscriber.id}`);
      }
    }

    if (subscriber.phoneEncrypted) {
      try {
        (subscriber as Subscriber & { phone?: string }).phone = this.decryptValue(
          subscriber.phoneEncrypted,
        );
      } catch {
        this.logger.warn(`No se pudo descifrar phone para suscriptor ${subscriber.id}`);
      }
    }

    if (subscriber.whatsappEncrypted) {
      try {
        subscriber.whatsapp = this.decryptValue(subscriber.whatsappEncrypted);
      } catch {
        subscriber.whatsapp = null;
        this.logger.warn(`No se pudo descifrar whatsapp para suscriptor ${subscriber.id}`);
      }
    } else {
      subscriber.whatsapp = null;
    }

    if (subscriber.altContactPhoneEncrypted) {
      try {
        (subscriber as Subscriber & { altContactPhone?: string }).altContactPhone =
          this.decryptValue(subscriber.altContactPhoneEncrypted);
      } catch {
        this.logger.warn(`No se pudo descifrar altContactPhone para suscriptor ${subscriber.id}`);
      }
    }

    return subscriber;
  }
}
