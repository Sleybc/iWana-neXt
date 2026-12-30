import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import * as crypto from 'crypto';
import { access, mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { DataSource, EntityManager, In, IsNull, Like, QueryRunner } from 'typeorm';
import { AuditLog, runInTenantSchema, summarizeErrorForLog, TenantContext } from '@iwana/db';
import { ExpedienteListView, resolveExpedienteStatusesForView } from './expediente-list-view';
import {
  AcquisitionChannel,
  AuditAction,
  ConsentStatus,
  ConsentType,
  ConsentChannel,
  ContactResult,
  CustomerSegment,
  ExpedienteStatus,
  SUBSCRIBER_FISCAL_DATA_INCOMPLETE,
  SubscriberStatus,
  TechnicalViabilityResult,
  type ExpedienteListSortField,
  type ExpedienteListSortOrder,
} from '@iwana/shared';

const DOCUMENT_TYPE_OPTIONS = ['CC', 'CE', 'TI', 'NIT', 'PASAPORTE', 'PEP', 'PPT', 'OTRO'];
import { ExpedienteRecord } from './entities/expediente-record.entity';
import { StatusChange } from './entities/status-change.entity';
import { CrmConversionFailure } from './entities/crm-conversion-failure.entity';
import { ContactAttempt } from './entities/contact-attempt.entity';
import { ConsentRecord } from './entities/consent-record-v2.entity';
import { CoverageCheck } from './entities/coverage-check.entity';
import { AuditService } from '../../audit/audit.service';
import { clampPage } from '../../../common/pagination/clamp-page';
import { clampLimit } from '../../../common/pagination/clamp-limit';
import { buildPageMeta } from '../../../common/pagination/build-page-meta';
import {
  decryptAes256Gcm,
  encryptAes256Gcm,
  loadPiiAesGcmKeyPair,
  looksLikeEncryptedAesGcm,
} from '../../../common/crypto/aes-gcm.util';
import { hashDocumentNumber } from '../../../common/crypto/hash-document.util';
import { resolvePiiHashKey } from '../../../common/crypto/pii-hash-key.util';
import {
  createFiscalDocumentCryptoFromKeys,
  hydrateFiscalDocument,
  prepareFiscalDocumentForSave,
  setFiscalDocumentStorage,
  type FiscalDocumentCrypto,
} from '../../../common/crypto/fiscal-document.util';
import {
  assertManualStageChangeAllowed,
  isClosedExpedienteStage,
} from './assert-manual-stage-change';
import {
  ATTRIBUTION_DEFAULT_REASON,
  INITIAL_RESPONSIBILITY_NOTE,
} from '../crm-personal-projection';
import { lockExpedienteForMutation } from './lock-expediente-for-mutation';
import { getTenantLocalDate } from '../contracts/billing-cycle-date.util';
import { SettingsPriorityTenantReadPort } from '../../tenant/ports/settings-priority-tenant-read.port';
import { CompletenessCalculator } from './completeness-calculator.service';
import { titularAnonymizedConflict } from '../subscribers/guards/titular-anonymized-conflict';
import { CrmActorReadPort } from '../ports/crm-actor-read.port';
import { WfmInstallationVisitReadPort } from '../../wfm/ports/wfm-installation-visit-read.port';
import { CrmExpedienteDisplayNameReadPort } from '../ports/crm-expediente-display-name-read.port';
import {
  EXPEDIENTE_ACTIVATED_EVENT,
  ExpedienteActivatedEvent,
  ExpedienteDiscardedEvent,
  ExpedienteReadyForInstallationEvent,
} from './events/expediente-pipeline.events';

// TODO: mover a expediente-pipeline.events.ts cuando se estandarice tenantSlug en todos los eventos
class ExpedienteInstallationScheduledEvent {
  constructor(
    public readonly tenantId: string,
    public readonly schemaName: string,
    public readonly tenantSlug: string,
    public readonly expedienteId: string,
    public readonly actorUserId: string,
  ) {}
}
import { CreateExpedienteDto } from './dto/create-expediente.dto';
import { UpdateSectionDto, ExpedienteSection } from './dto/update-section.dto';
import { TransitionStatusDto } from './dto/transition-status.dto';
import { CreateContactAttemptDto } from './dto/create-contact-attempt.dto';
import { CreateConsentDto } from './dto/create-consent.dto';
import { IPrivacyLegalTextReadPort } from '../../privacy/ports/privacy-legal-text-read.port';
import { IPrivacyPurposeReadPort } from '../../privacy/ports/privacy-purpose-read.port';
import { IPrivacyMarksReadPort } from '../../privacy/ports/privacy-marks-read.port';
import type { PrivacyMark } from '@iwana/shared';
import { CreateCoverageCheckDto } from './dto/create-coverage-check.dto';
import {
  LinkInstallationOperationalRefsDto,
  LinkInstallationOperationalRefsSchema,
} from './dto/link-installation-operational-refs.dto';
import { CRM_SYSTEM_ACTOR_ID, CRM_SYSTEM_ACTOR_NAME, isCrmSystemActor } from './crm-system-actor';
import { OperationalResponsibilityHistory } from '../responsibilities/entities/operational-responsibility-history.entity';
import { SalesAttribution } from '../attributions/entities/sales-attribution.entity';
import {
  DOCUMENT_SUPPORT_STATUS,
  type DocumentSupportDefinition,
  type DocumentSupportStatus,
  type ExpedienteDocumentItemDto,
  type ExpedienteDocumentSupportResponseDto,
  getDocumentDefinitionsByPersonType,
  type StoredDocumentSupportMap,
  type StoredDocumentSupportVersion,
} from './document-support.types';
import { isValidStratum } from './stratum';
import { evaluateLegalConsent, evaluateProvisioningReadiness } from '../provisioning-readiness';
import {
  hasCurrentDataAuthorization,
  IDENTITY_VERIFICATION_VALUES,
  isActiveAcceptance,
} from './data-authorization';
import {
  evaluateInstallationRequirements,
  formatMissingFields,
  invalidStatusTransition,
} from './installation-requirements';
import { SubscribersService } from '../subscribers/subscribers.service';
import { evaluateSubscriberFiscalCompleteness } from '../subscribers/subscriber-fiscal-completeness.service';
import { hasRealContact } from '../subscribers/subscriber-contact.util';
import {
  type ExpedienteTimelineActorDto,
  type ExpedienteTimelineEventDto,
  type ExpedienteTimelineFilter,
  type ExpedienteTimelineMetadataDto,
  type ExpedienteTimelineResponseDto,
  type ExpedienteSystemTimelineEventDto,
  EXPEDIENTE_TIMELINE_MAX_EVENTS,
} from './dto/expediente-timeline.dto';

export interface ExpedienteTimelineActor {
  userId: string | null;
  name: string | null;
}

export interface ExpedienteActivityItem {
  id: string;
  type: 'CREATED' | 'SECTION_UPDATED' | 'STATUS_CHANGED' | 'CONTACT_ATTEMPT';
  occurredAt: Date;
  actor: ExpedienteTimelineActor;
  sectionLabel: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}

export interface ExpedienteOperationalMetadata {
  createdBy: ExpedienteTimelineActor;
  lastEditedBy: ExpedienteTimelineActor;
  lastActivityAt: Date | null;
}

interface UploadedDocumentFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

interface AuditTimelineRow {
  id: string;
  userId: string | null;
  action: AuditAction;
  section: string | null;
  actorName: string | null;
  createdAt: Date;
}

const SUBSCRIBER_REACTIVATING_STATUSES: readonly ExpedienteStatus[] = [
  ExpedienteStatus.LISTO_PARA_INSTALACION,
  ExpedienteStatus.INSTALACION_AGENDADA,
  ExpedienteStatus.CLIENTE_ACTIVO,
];

function expedienteChangedConflict(): ConflictException {
  return new ConflictException({
    code: 'EXPEDIENTE_CHANGED',
    message: 'El expediente cambió. Actualiza la ficha e inténtalo de nuevo.',
  });
}

function hasActorIdentity(actor: ExpedienteTimelineActor | null | undefined): boolean {
  return Boolean(actor?.name?.trim() || actor?.userId);
}

function hasActorName(actor: ExpedienteTimelineActor | null | undefined): boolean {
  return Boolean(actor?.name?.trim());
}

const SECTION_LABELS: Record<string, string> = {
  identification: 'Identificación',
  contact: 'Contacto',
  location: 'Ubicación',
  commercial_interest: 'Interés comercial',
  technical_feasibility: 'Viabilidad técnica',
  legal_consent: 'Consentimiento y validación',
  document_support: 'Soportes documentales',
  billing: 'Facturación',
  installation: 'Instalación',
};

/** El timeline paginado usa los mismos rótulos que Gestión; el resumen sin parámetros no cambia. */
const PAGED_SECTION_LABELS: Record<string, string> = {
  ...SECTION_LABELS,
  location: 'Dirección',
  commercial_interest: 'Interés del cliente',
};

const SECTION_FIELD_LABELS: Record<string, string> = {
  personType: 'Tipo de persona',
  documentType: 'Tipo de documento',
  documentNumberEncrypted: 'Documento',
  firstName: 'Nombres',
  lastName: 'Apellidos',
  companyName: 'Razón social',
  primaryContactName: 'Contacto principal',
  primaryContactRole: 'Cargo del contacto',
  fullName: 'Nombre completo',
  phonePrimaryEncrypted: 'Teléfono principal',
  phoneSecondaryEncrypted: 'Teléfono secundario',
  emailPrimaryEncrypted: 'Correo principal',
  emailSecondary: 'Correo secundario',
  altContactName: 'Nombre contacto alterno',
  altContactPhoneEncrypted: 'Teléfono alterno',
  contactPreference: 'Preferencia de contacto',
  bestContactTime: 'Mejor horario',
  address: 'Dirección',
  municipality: 'Municipio',
  department: 'Departamento',
  postalCode: 'Código postal',
  neighborhood: 'Barrio',
  stratum: 'Estrato',
  latitude: 'Latitud',
  longitude: 'Longitud',
  coordinatesSource: 'Fuente de coordenadas',
  coordinatesConfidence: 'Confianza coordenadas',
  accessReferences: 'Referencias de acceso',
  zoneType: 'Tipo de zona',
  acquisitionChannel: 'Canal de captación',
  source: 'Fuente',
  sourceDetail: 'Detalle de fuente',
  interestedPlanId: 'Plan de interés',
  additionalProductIds: 'Productos adicionales',
  campaign: 'Campaña',
  casePriority: 'Prioridad',
  customerSegment: 'Tipo de cliente',
  estimatedBudget: 'Presupuesto estimado',
  commercialNotes: 'Notas comerciales',
  coverageResult: 'Resultado de cobertura',
  availableTechnology: 'Tecnología recomendada',
  estimatedDistanceM: 'Distancia estimada',
  feasibility: 'Viabilidad técnica',
  candidateTechnologies: 'Tecnologías candidatas',
  technicalConfidence: 'Confianza técnica',
  evaluationSource: 'Fuente de evaluación',
  technicalObservations: 'Observaciones técnicas',
  estimatedEquipment: 'Equipamiento estimado',
  identityVerified: 'Verificación de identidad',
  legalComplianceStatus: 'Autorización Habeas Data',
  identity_document: 'Copia de documento de identidad',
  utility_bill: 'Recibo de servicio público',
  chamber_of_commerce: 'Cámara de comercio',
  rut: 'RUT',
  legal_representative_id: 'Documento del representante legal',
  documentSupportStatus: 'Estado del soporte',
  paymentMethod: 'Método de pago',
  billingCycle: 'Ciclo de facturación',
  fiscalName: 'Nombre fiscal',
  fiscalDocument: 'Documento fiscal',
  fiscalAddress: 'Dirección fiscal',
  rutReference: 'Referencia RUT',
  installationAddress: 'Dirección de instalación',
  availabilityWindow: 'Ventana de disponibilidad',
  siteContactName: 'Contacto en sitio',
  siteContactPhoneEncrypted: 'Teléfono en sitio',
  specialAccessNotes: 'Notas de acceso',
  requiredMaterials: 'Materiales requeridos',
};

// `resolved_by` es uuid: un actor de sistema ('network-worker') se guarda como NULL.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
export const EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN = 'EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN';
export const CLOSE_EXCEPTION_FORBIDDEN_MESSAGE =
  'No tienes permiso para marcar la oportunidad como cliente activo sin la instalación.';
const TIMELINE_DEFAULT_LIMIT = 5;
const TIMELINE_MAX_LIMIT = 50;
const TIMELINE_MAX_OFFSET = 500;
const TIMELINE_LEGACY_PHYSICAL_LIMIT = 50;

const DOCUMENT_SUPPORT_PERSON_TYPE_ALIASES: Readonly<
  Record<string, 'PERSONA_NATURAL' | 'PERSONA_JURIDICA'>
> = {
  PERSONA_NATURAL: 'PERSONA_NATURAL',
  NATURAL: 'PERSONA_NATURAL',
  PERSONANATURAL: 'PERSONA_NATURAL',
  TIPO_PERSONA_NATURAL: 'PERSONA_NATURAL',
  PERSONA_JURIDICA: 'PERSONA_JURIDICA',
  JURIDICA: 'PERSONA_JURIDICA',
  PERSONAJURIDICA: 'PERSONA_JURIDICA',
  TIPO_PERSONA_JURIDICA: 'PERSONA_JURIDICA',
};

/**
 * Servicio para gestionar el Expediente Único Progresivo
 * PRD v2.0 §4.1
 */
@Injectable()
export class ExpedienteService implements CrmExpedienteDisplayNameReadPort {
  private readonly encryptionKey: Buffer;
  private readonly encryptionKeyPrevious: Buffer[];
  private readonly piiHashKey: Buffer;
  private readonly fiscalDocumentCrypto: FiscalDocumentCrypto;
  private readonly documentSupportDir: string;
  private readonly logger = new Logger(ExpedienteService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
    private readonly auditService: AuditService,
    private readonly completenessCalculator: CompletenessCalculator,
    private readonly crmActorReadPort: CrmActorReadPort,
    private readonly eventEmitter: EventEmitter2,
    private readonly subscribersService: SubscribersService,
    @Optional()
    @Inject(IPrivacyLegalTextReadPort)
    private readonly privacyLegalTextReadPort?: IPrivacyLegalTextReadPort,
    @Optional()
    @Inject(IPrivacyMarksReadPort)
    private readonly privacyMarksReadPort?: IPrivacyMarksReadPort,
    @Optional()
    @Inject(IPrivacyPurposeReadPort)
    private readonly privacyPurposeReadPort?: IPrivacyPurposeReadPort,
    // Opcional para los specs que construyen el servicio a mano; descartar y reactivar fallan cerrado sin él.
    @Optional()
    private readonly installationVisits?: WfmInstallationVisitReadPort,
    // Sin él no se agrupan las ediciones: no hay día de la empresa con qué compararlas.
    @Optional()
    private readonly tenantSettings?: SettingsPriorityTenantReadPort,
  ) {
    const keys = loadPiiAesGcmKeyPair(this.configService);
    this.encryptionKey = keys.activeKey;
    this.encryptionKeyPrevious = keys.previousKey;
    this.piiHashKey = resolvePiiHashKey(this.configService);
    this.fiscalDocumentCrypto = createFiscalDocumentCryptoFromKeys({
      activeEncryptionKey: this.encryptionKey,
      previousEncryptionKeys: this.encryptionKeyPrevious,
      hashKey: this.piiHashKey,
    });
    const configuredDocumentSupportDir = (
      this.configService as ConfigService & { get?: (key: string) => string | undefined }
    ).get?.('EXPEDIENTE_DOCUMENTS_DIR');
    this.documentSupportDir =
      configuredDocumentSupportDir?.trim() ||
      resolve(process.cwd(), 'storage', 'expediente-document-supports');
  }

  async getDocumentSupports(
    id: string,
    personTypeOverride?: string | null,
  ): Promise<ExpedienteDocumentSupportResponseDto> {
    const expediente = await this.findById(id);
    return this.buildDocumentSupportResponse(
      id,
      this.resolveEffectiveDocumentPersonType(expediente.personType, personTypeOverride),
      expediente.documentSupports,
    );
  }

  async uploadDocumentSupport(
    id: string,
    documentKey: string,
    file: UploadedDocumentFile,
    actorUserId: string,
    personTypeOverride?: string | null,
  ): Promise<ExpedienteDocumentSupportResponseDto> {
    const { schemaName } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      this.lockExpedienteForMutation(qr, id),
    );
    const expediente = await this.findById(id);
    const effectivePersonType = this.resolveEffectiveDocumentPersonType(
      expediente.personType,
      personTypeOverride,
    );
    const definitions = this.getDocumentDefinitionsForOperation(
      expediente.personType,
      personTypeOverride,
    );
    const documentDefinition = this.requireDocumentDefinition(definitions, documentKey);
    this.validateDocumentUpload(file);

    const supports = this.getNormalizedDocumentSupports(expediente.documentSupports);
    const actorName = await this.resolveActorName(schemaName, actorUserId);
    const versionId = crypto.randomUUID();
    const safeExtension = this.resolveSafeFileExtension(file.originalname, file.mimetype);
    const storedFileName = `${versionId}${safeExtension}`;
    const targetDirectory = join(this.documentSupportDir, schemaName, id, documentKey);
    const targetPath = join(targetDirectory, storedFileName);

    await mkdir(targetDirectory, { recursive: true });
    await writeFile(targetPath, file.buffer);

    const nextVersion: StoredDocumentSupportVersion = {
      id: versionId,
      fileName: this.sanitizeStoredFileName(file.originalname),
      storedFileName,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      uploadedAt: new Date().toISOString(),
      uploadedByUserId: actorUserId,
      uploadedByName: actorName,
      status: DOCUMENT_SUPPORT_STATUS.UPLOADED,
      note: null,
    };

    supports[documentKey] = {
      versions: [nextVersion, ...(supports[documentKey]?.versions ?? [])],
    };

    await this.persistDocumentSupports(id, schemaName, supports);

    await this.auditService.log({
      action: AuditAction.UPDATE,
      entityType: 'ExpedienteRecord',
      entityId: id,
      userId: actorUserId,
      newValue: {
        section: 'document_support',
        actorName,
        changedFields: [documentDefinition.key],
      },
    });

    await this.syncCompleteness(id, schemaName);

    return this.buildDocumentSupportResponse(id, effectivePersonType, supports);
  }

  async updateDocumentSupportStatus(
    id: string,
    documentKey: string,
    versionId: string,
    status: DocumentSupportStatus,
    actorUserId: string,
    note?: string | null,
    personTypeOverride?: string | null,
  ): Promise<ExpedienteDocumentSupportResponseDto> {
    const { schemaName } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      this.lockExpedienteForMutation(qr, id),
    );
    const expediente = await this.findById(id);
    const effectivePersonType = this.resolveEffectiveDocumentPersonType(
      expediente.personType,
      personTypeOverride,
    );
    const definitions = this.getDocumentDefinitionsForOperation(
      expediente.personType,
      personTypeOverride,
    );
    const documentDefinition = this.requireDocumentDefinition(definitions, documentKey);
    const supports = this.getNormalizedDocumentSupports(expediente.documentSupports);
    const versions = supports[documentKey]?.versions ?? [];
    const versionIndex = versions.findIndex((version) => version.id === versionId);

    if (versionIndex === -1) {
      throw new NotFoundException('La versión documental solicitada no existe en este expediente.');
    }

    const actorName = await this.resolveActorName(schemaName, actorUserId);
    const targetVersion = versions[versionIndex];

    if (!targetVersion) {
      throw new NotFoundException('La versión documental solicitada no existe en este expediente.');
    }

    versions[versionIndex] = {
      ...targetVersion,
      status,
      note: this.normalizeOptionalText(note),
    };

    supports[documentKey] = { versions };

    await this.persistDocumentSupports(id, schemaName, supports);

    await this.auditService.log({
      action: AuditAction.UPDATE,
      entityType: 'ExpedienteRecord',
      entityId: id,
      userId: actorUserId,
      newValue: {
        section: 'document_support',
        actorName,
        changedFields: [documentDefinition.key, 'documentSupportStatus'],
      },
    });

    await this.syncCompleteness(id, schemaName);

    return this.buildDocumentSupportResponse(id, effectivePersonType, supports);
  }

  async deleteDocumentSupport(
    id: string,
    documentKey: string,
    versionId: string,
    actorUserId: string,
    personTypeOverride?: string | null,
  ): Promise<ExpedienteDocumentSupportResponseDto> {
    const { schemaName } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      this.lockExpedienteForMutation(qr, id),
    );
    const expediente = await this.findById(id);
    const effectivePersonType = this.resolveEffectiveDocumentPersonType(
      expediente.personType,
      personTypeOverride,
    );
    const definitions = this.getDocumentDefinitionsForOperation(
      expediente.personType,
      personTypeOverride,
    );
    const documentDefinition = this.requireDocumentDefinition(definitions, documentKey);
    const supports = this.getNormalizedDocumentSupports(expediente.documentSupports);
    const versions = supports[documentKey]?.versions ?? [];
    const targetVersion = versions.find((version) => version.id === versionId);

    if (!targetVersion) {
      throw new NotFoundException('La versión documental solicitada no existe en este expediente.');
    }

    const targetFilePath = join(
      this.documentSupportDir,
      schemaName,
      id,
      documentKey,
      targetVersion.storedFileName,
    );
    const pendingDeleteFilePath = `${targetFilePath}.pending-delete`;
    let movedToPendingDelete = false;

    try {
      await rename(targetFilePath, pendingDeleteFilePath);
      movedToPendingDelete = true;
    } catch (error) {
      const isMissingSourceFile =
        error instanceof Error &&
        'code' in error &&
        typeof error.code === 'string' &&
        error.code === 'ENOENT';

      if (!isMissingSourceFile) {
        throw error;
      }
    }

    const remainingVersions = versions.filter((version) => version.id !== versionId);

    if (remainingVersions.length > 0) {
      supports[documentKey] = { versions: remainingVersions };
    } else {
      delete supports[documentKey];
    }

    try {
      await this.persistDocumentSupports(id, schemaName, supports);
    } catch (error) {
      if (movedToPendingDelete) {
        try {
          await rename(pendingDeleteFilePath, targetFilePath);
        } catch (rollbackError) {
          this.logger.error(
            `No se pudo revertir la eliminación física ${pendingDeleteFilePath} tras fallar la persistencia del soporte documental: ${summarizeErrorForLog(rollbackError)}`,
          );
        }
      }
      throw error;
    }

    if (movedToPendingDelete) {
      try {
        // Una vez persistida la eliminación, la limpieza física pasa a ser best-effort.
        await unlink(pendingDeleteFilePath);
      } catch (error) {
        this.logger.warn(
          `No se pudo limpiar el soporte documental ${pendingDeleteFilePath} tras persistir su eliminación: ${summarizeErrorForLog(error)}`,
        );
      }
    }

    const actorName = await this.resolveActorName(schemaName, actorUserId);
    await this.auditService.log({
      action: AuditAction.UPDATE,
      entityType: 'ExpedienteRecord',
      entityId: id,
      userId: actorUserId,
      newValue: {
        section: 'document_support',
        actorName,
        changedFields: [documentDefinition.key],
      },
    });

    await this.syncCompleteness(id, schemaName);

    return this.buildDocumentSupportResponse(id, effectivePersonType, supports);
  }

  async getDocumentSupportFile(
    id: string,
    documentKey: string,
    versionId: string,
  ): Promise<{ filePath: string; fileName: string; mimeType: string }> {
    const expediente = await this.findById(id);
    const definitions = getDocumentDefinitionsByPersonType(expediente.personType);
    this.requireDocumentDefinition(definitions, documentKey);

    const supports = this.getNormalizedDocumentSupports(expediente.documentSupports);
    const version = (supports[documentKey]?.versions ?? []).find((item) => item.id === versionId);

    if (!version) {
      throw new NotFoundException('No se encontró el archivo solicitado para este expediente.');
    }

    const { schemaName } = TenantContext.getOrThrow();
    const filePath = join(
      this.documentSupportDir,
      schemaName,
      id,
      documentKey,
      version.storedFileName,
    );
    await access(filePath);

    return {
      filePath,
      fileName: version.fileName,
      mimeType: version.mimeType,
    };
  }

  /**
   * Crear expediente con datos mínimos (nombre + canal de adquisición)
   * CA-01
   */
  async create(dto: CreateExpedienteDto, actorUserId: string): Promise<ExpedienteRecord> {
    const { schemaName, tenantId, tenantSlug } = TenantContext.getOrThrow();
    const now = new Date();

    const created = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = qr.manager.create(ExpedienteRecord, {
        tenantId,
        fullName: dto.fullName.trim(),
        acquisitionChannel: dto.acquisitionChannel ?? AcquisitionChannel.OTRO,
        customerSegment: dto.customerSegment,
        sourceDetail: this.normalizeOptionalText(dto.sourceDetail),
        source:
          this.normalizeOptionalText(dto.sourceDetail) ??
          dto.source?.trim() ??
          dto.acquisitionChannel ??
          AcquisitionChannel.OTRO,
        status: ExpedienteStatus.NUEVO_POTENCIAL,
        previousStatus: null,
        assignedTo: null,
        dataConsentRevoked: false,
        statusChangedAt: now,
        // El creador es el primer responsable del expediente
        currentResponsibleUserId: actorUserId,
        currentResponsibleAssignedAt: now,
        completenessCommercial: 0,
        completenessLegal: 0,
        completenessTechnical: 0,
        completenessOperational: 0,
        checklistCompleted: false,
        createdBy: actorUserId,
      });
      const saved = await qr.manager.save(ExpedienteRecord, entity);

      // Registrar la asignación inicial en el historial de responsabilidad
      try {
        const historyEntry = qr.manager.create(OperationalResponsibilityHistory, {
          tenantId,
          expedienteId: saved.id,
          previousResponsibleUserId: null,
          newResponsibleUserId: actorUserId,
          changedBy: actorUserId,
          changedAt: now,
          notes: INITIAL_RESPONSIBILITY_NOTE,
        });
        await qr.manager.save(OperationalResponsibilityHistory, historyEntry);
      } catch {
        // Si la tabla aún no existe (schema compat), no bloquear la creación
      }

      return saved;
    });

    await this.syncCompleteness(created.id, schemaName);

    await this.auditService.log({
      action: AuditAction.CREATE,
      entityType: 'ExpedienteRecord',
      entityId: created.id,
      userId: actorUserId,
      // SEC-P1 / E7 + GSEC-04: sin fullName (PII) en audit manual
      newValue: {
        acquisitionChannel: created.acquisitionChannel,
        customerSegment: created.customerSegment,
        sourceDetail: created.sourceDetail,
        status: created.status,
      },
    });

    return this.findById(created.id);
  }

  /**
   * Listar expedientes con filtros opcionales
   */
  async findAll(filters: {
    status?: ExpedienteStatus | undefined;
    municipality?: string | undefined;
    search?: string | undefined;
    assignedTo?: string | undefined;
    documentNumber?: string | undefined;
    excludeBlocked?: boolean | undefined;
    includeCompleted?: boolean | undefined;
    view?: ExpedienteListView | undefined;
    sortBy?: ExpedienteListSortField | undefined;
    sortOrder?: ExpedienteListSortOrder | undefined;
    page?: number | undefined;
    limit?: number | undefined;
  }): Promise<{
    data: Array<ExpedienteRecord & { privacyMarks: PrivacyMark[] }>;
    total: number;
    meta: ReturnType<typeof buildPageMeta>;
  }> {
    const { schemaName } = TenantContext.getOrThrow();
    // H-1 / D-2: tope de limit 100 (Ley 1581). Control primario en service (dictamen SEC).
    const cappedLimit = clampLimit(filters.limit);
    const { page, limit } = clampPage(filters.page ?? 1, cappedLimit);
    const status = filters.status;
    const municipality = filters.municipality;
    const search = filters.search;
    const assignedTo = filters.assignedTo;
    const documentNumber = filters.documentNumber?.trim();
    const includeCompleted = filters.includeCompleted ?? false;
    const blockedPartyIds = filters.excludeBlocked ? await this.getBlockedPartyIds() : [];

    const {
      hydrated: hydratedData,
      count: total,
      partyByExpediente,
    } = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const query = qr.manager.createQueryBuilder(ExpedienteRecord, 'expediente');

      if (municipality) query.andWhere('expediente.municipality = :municipality', { municipality });
      if (search) query.andWhere('expediente.fullName ILIKE :search', { search: `%${search}%` });
      if (assignedTo) query.andWhere('expediente.assignedTo = :assignedTo', { assignedTo });

      // Semántica de vista: `view` es fuente de verdad; `includeCompleted` es compatibilidad temporal.
      const effectiveView = filters.view ?? (includeCompleted ? 'all' : 'open');
      const allowedStatuses = resolveExpedienteStatusesForView(effectiveView);

      if (status) {
        query.andWhere('expediente.status = :status', { status });
        // Solo aplicar restricción de vista si no es 'all' (allowedStatuses !== null)
        if (allowedStatuses !== null) {
          query.andWhere('expediente.status IN (:...allowedStatuses)', { allowedStatuses });
        }
      } else if (allowedStatuses !== null) {
        query.andWhere('expediente.status IN (:...allowedStatuses)', { allowedStatuses });
      }

      // D-4: filtro por hash determinista (sin decrypt + SCAN_CAP).
      if (documentNumber) {
        query.andWhere('expediente.documentNumberHash = :docHash', {
          docHash: hashDocumentNumber(documentNumber, this.piiHashKey),
        });
      }

      if (blockedPartyIds.length > 0) {
        query.andWhere(
          `NOT EXISTS (
            SELECT 1 FROM subscribers blocked_subscriber
             WHERE blocked_subscriber.expediente_id = expediente.id
               AND blocked_subscriber.party_id = ANY(CAST(:blockedPartyIds AS uuid[]))
          )`,
          { blockedPartyIds },
        );
      }

      // DEF-1: desempate por id (mismo sentido que el orden) para paginación offset estable.
      // Por defecto: createdAt DESC. Por nombre se compara sin distinguir mayúsculas.
      // atajo: sin índice por LOWER(full_name); subir si el listado por nombre se vuelve lento.
      const sortBy = filters.sortBy ?? 'createdAt';
      const direction =
        (filters.sortOrder ?? (sortBy === 'fullName' ? 'asc' : 'desc')) === 'asc' ? 'ASC' : 'DESC';
      if (sortBy === 'fullName') {
        query
          .orderBy('LOWER(expediente.fullName)', direction)
          .addOrderBy('expediente.id', direction);
      } else {
        query.orderBy('expediente.createdAt', direction).addOrderBy('expediente.id', direction);
      }
      query.skip((page - 1) * limit).take(limit);

      const [rows, count] = await query.getManyAndCount();
      const pageIds = rows.map((row) => row.id);
      const linkedParties =
        this.privacyMarksReadPort && pageIds.length
          ? ((await qr.query(
              `SELECT expediente_id, party_id
                 FROM subscribers
                WHERE expediente_id = ANY($1::uuid[])
                  AND party_id IS NOT NULL`,
              [pageIds],
            )) as Array<{ expediente_id: string; party_id: string }>)
          : [];
      const partyByExpediente = new Map(
        linkedParties.map((row) => [row.expediente_id, row.party_id]),
      );

      // Batch: una consulta por tabla en vez de 3 por fila (ADR-065 S-1)
      const ids = rows.map((r) => r.id);
      const completenessMap = await this.completenessCalculator.calculateBatch(
        qr.manager,
        schemaName,
        ids,
      );

      const hydrated = rows.map((item) => {
        const completeness = completenessMap.get(item.id);
        if (completeness) {
          const pipelineProgress = this.calculatePipelineProgress(completeness);
          Object.assign(item, {
            completenessCommercial: completeness.commercial,
            completenessLegal: completeness.legal,
            completenessTechnical: completeness.technical,
            completenessOperational: completeness.operational,
            completenessOverall: completeness.overall,
            pipelineProgress,
          });
        }
        item.documentNumberEncrypted = null;
        item.documentNumberHash = null;
        item.phonePrimaryEncrypted = null;
        item.phoneSecondaryEncrypted = null;
        item.emailPrimaryEncrypted = null;
        item.altContactPhoneEncrypted = null;
        item.siteContactPhoneEncrypted = null;
        return item;
      });

      return { hydrated, count, partyByExpediente };
    });

    const partyIds = [...new Set(partyByExpediente.values())];
    const marksByParty = await this.privacyMarksReadPort?.activeMarks(partyIds);
    const dataWithMarks = hydratedData.map((item) => {
      const partyId = partyByExpediente.get(item.id);
      return Object.assign(item, {
        privacyMarks: partyId ? (marksByParty?.[partyId] ?? []) : [],
      });
    });

    return {
      data: dataWithMarks,
      total,
      meta: buildPageMeta({ total, page, limit, randomAccess: true }),
    };
  }

  /**
   * Backfill de `document_number_hash` para filas legacy (ciphertext sin hash).
   * Invocable por tenant; no loguea PII. La migración 088 cubre el despliegue;
   * este método queda como reintento ops. La 087 solo añade columna/índice.
   */
  async backfillDocumentNumberHashes(batchSize = 100): Promise<{
    processed: number;
    updated: number;
    skipped: number;
  }> {
    const safeBatch = Math.min(Math.max(Math.floor(batchSize) || 100, 1), 500);
    const { schemaName } = TenantContext.getOrThrow();
    let processed = 0;
    let updated = 0;
    let skipped = 0;
    let afterId: string | null = null;

    // Keyset por id: avanza aunque un decrypt falle (evita bucle infinito).
    for (;;) {
      const batch = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
        const qb = qr.manager
          .createQueryBuilder(ExpedienteRecord, 'expediente')
          .where('expediente.documentNumberHash IS NULL')
          .andWhere('expediente.documentNumberEncrypted IS NOT NULL')
          .orderBy('expediente.id', 'ASC')
          .take(safeBatch);

        if (afterId) {
          qb.andWhere('expediente.id > :afterId', { afterId });
        }

        return qb.getMany();
      });

      if (batch.length === 0) {
        break;
      }

      afterId = batch[batch.length - 1]!.id;

      await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
        for (const row of batch) {
          processed += 1;
          const locked = await qr.manager.findOne(ExpedienteRecord, {
            where: { id: row.id },
            lock: { mode: 'pessimistic_write' },
          });
          if (!locked || locked.anonymizedAt != null || !locked.documentNumberEncrypted) {
            skipped += 1;
            continue;
          }
          try {
            const plaintext = this.decryptValue(locked.documentNumberEncrypted);
            locked.documentNumberHash = hashDocumentNumber(plaintext, this.piiHashKey);
            await qr.manager.save(ExpedienteRecord, locked);
            updated += 1;
          } catch {
            skipped += 1;
            this.logger.warn(
              `No se pudo backfillear document_number_hash para expediente ${row.id}`,
            );
          }
        }
      });

      if (batch.length < safeBatch) {
        break;
      }
    }

    return { processed, updated, skipped };
  }

  async getPipelineSummary(): Promise<{ data: Record<string, number>; total: number }> {
    const { schemaName } = TenantContext.getOrThrow();

    const rows = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const query = qr.manager.createQueryBuilder(ExpedienteRecord, 'expediente');

      return query
        .select('expediente.status', 'status')
        .addSelect('COUNT(*)', 'count')
        .groupBy('expediente.status')
        .getRawMany<{ status: string; count: string }>();
    });

    const summary: Record<string, number> = {};
    for (const status of Object.values(ExpedienteStatus) as string[]) {
      summary[status] = 0;
    }

    let total = 0;
    for (const row of rows) {
      const count = Number(row.count ?? 0);
      summary[row.status] = count;
      total += count;
    }

    return { data: summary, total };
  }

  /**
   * Obtener expediente por ID con relaciones
   */
  /**
   * Lectura mínima para los controles de privacidad: no descifra ni deja asiento de acceso a datos
   * personales, porque no entrega ninguno.
   */
  async findPrivacyState(id: string): Promise<Pick<ExpedienteRecord, 'id' | 'anonymizedAt'>> {
    const { schemaName } = TenantContext.getOrThrow();
    const found = await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.manager.findOne(ExpedienteRecord, {
        where: { id },
        select: { id: true, anonymizedAt: true },
      }),
    );
    if (!found) {
      throw new NotFoundException('Expediente no encontrado');
    }
    return found;
  }

  async findById(id: string): Promise<ExpedienteRecord> {
    const { schemaName } = TenantContext.getOrThrow();

    const entity = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const found = await qr.manager.findOne(ExpedienteRecord, {
        where: { id },
        relations: ['contactAttempts', 'consents', 'coverageChecks', 'statusChanges'],
      });
      if (found && typeof qr.manager.query === 'function') {
        const [fiscalRow] = (await qr.manager.query(
          `SELECT fiscal_document, fiscal_document_encrypted, fiscal_document_hmac
             FROM expediente_records WHERE id = $1::uuid`,
          [id],
        )) as Array<{
          fiscal_document: string | null;
          fiscal_document_encrypted: string | null;
          fiscal_document_hmac: string | null;
        }>;
        if (fiscalRow) {
          hydrateFiscalDocument(
            found,
            fiscalRow.fiscal_document_encrypted,
            fiscalRow.fiscal_document_hmac,
            fiscalRow.fiscal_document,
            this.fiscalDocumentCrypto,
          );
        }
      }
      return found;
    });

    if (!entity) {
      throw new NotFoundException('Expediente no encontrado');
    }

    if (entity.documentNumberEncrypted) {
      (entity as ExpedienteRecord & { documentNumber?: string }).documentNumber = this.decryptValue(
        entity.documentNumberEncrypted,
      );

      await this.auditService.log({
        action: AuditAction.UPDATE,
        entityType: 'ExpedienteRecord',
        entityId: id,
        userId: null,
        // Evento de lectura sensible: se audita, pero no debe tratarse como actualización de sección.
        newValue: { piiaAccess: 'documentNumber', source: 'findById' },
      });
    }

    if (entity.phonePrimaryEncrypted) {
      (entity as ExpedienteRecord & { phonePrimary?: string }).phonePrimary = this.decryptValue(
        entity.phonePrimaryEncrypted,
      );
    }

    if (entity.emailPrimaryEncrypted) {
      (entity as ExpedienteRecord & { emailPrimary?: string }).emailPrimary = this.decryptValue(
        entity.emailPrimaryEncrypted,
      );
    }

    if (entity.altContactPhoneEncrypted) {
      (entity as ExpedienteRecord & { altContactPhone?: string }).altContactPhone =
        this.decryptValue(entity.altContactPhoneEncrypted);
    }

    if (entity.siteContactPhoneEncrypted) {
      (entity as ExpedienteRecord & { siteContactPhone?: string }).siteContactPhone =
        this.decryptValue(entity.siteContactPhoneEncrypted);
    }

    const completeness = await this.completenessCalculator.calculate(id);
    Object.assign(entity, {
      completenessCommercial: completeness.commercial,
      completenessLegal: completeness.legal,
      completenessTechnical: completeness.technical,
      completenessOperational: completeness.operational,
      completenessOverall: completeness.overall,
      sectionCompleteness: completeness.sectionCompleteness,
      installationReadiness: completeness.installationReadiness,
      provisioningReadiness: this.buildProvisioningReadiness(entity),
      missingRequirements: completeness.missingRequirements,
      pipelineProgress: this.calculatePipelineProgress(completeness),
    });

    // Enriquecer con resumen del suscriptor vinculado si existe
    try {
      const subscriberSummary = await this.subscribersService.findSummaryByExpedienteId(id);
      if (subscriberSummary) {
        Object.assign(entity, { subscriberSummary });
      }
    } catch (err) {
      // El resumen del suscriptor es enriquecimiento opcional; no bloquear la lectura del expediente
      this.logger.warn(
        `No se pudo obtener subscriberSummary para expediente ${id}: ${summarizeErrorForLog(err)}`,
      );
    }

    return entity;
  }

  /** Lee las marcas del titular enlazado sin exponer su identificador en la respuesta. */
  async getPrivacyMarksForExpediente(expedienteId: string): Promise<PrivacyMark[]> {
    if (!this.privacyMarksReadPort) {
      throw new ServiceUnavailableException({
        code: 'PRIVACY_MARKS_UNAVAILABLE',
        message: 'No se pudo aplicar la protección de privacidad al expediente.',
      });
    }
    const { schemaName } = TenantContext.getOrThrow();
    const linked = (await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.query(
        `SELECT party_id FROM subscribers WHERE expediente_id = $1 AND party_id IS NOT NULL LIMIT 1`,
        [expedienteId],
      ),
    )) as Array<{ party_id: string }>;
    const partyId = linked[0]?.party_id;
    if (!partyId) return [];
    const marks = await this.privacyMarksReadPort.activeMarks([partyId]);
    return marks[partyId] ?? [];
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

  /**
   * Resolución batch de display names para evitar N+1 conexiones a la pool.
   * Usa un EntityManager ya existente (no abre nuevas conexiones) y resuelve
   * todos los IDs en una sola consulta con IN.
   */
  async findDisplayNamesByIds(
    manager: EntityManager,
    ids: string[],
  ): Promise<Map<string, string | null>> {
    if (ids.length === 0) return new Map();

    const uniqueIds = [...new Set(ids)];
    const entities = await manager.find(ExpedienteRecord, {
      where: { id: In(uniqueIds) },
      select: ['id', 'fullName', 'firstName', 'lastName', 'companyName'],
    });

    const map = new Map<string, string | null>();
    for (const id of uniqueIds) {
      map.set(id, null);
    }
    for (const entity of entities) {
      map.set(entity.id, this.resolveDisplayName(entity));
    }
    return map;
  }

  async findDisplayNameByShortCode(manager: EntityManager, code: string): Promise<string | null> {
    const normalizedCode = code.trim().slice(0, 8).toUpperCase();

    if (!/^[A-Z0-9]{8}$/.test(normalizedCode)) {
      return null;
    }

    const entity = await manager
      .createQueryBuilder(ExpedienteRecord, 'expediente')
      .select([
        'expediente.id',
        'expediente.fullName',
        'expediente.firstName',
        'expediente.lastName',
        'expediente.companyName',
      ])
      .where('UPPER(SUBSTRING(expediente.id::text, 1, 8)) = :code', { code: normalizedCode })
      .getOne();

    const displayName = entity ? this.resolveDisplayName(entity) : null;

    return displayName ?? null;
  }

  /**
   * Actualizar una sección específica del expediente
   * CA-02 - Solo esa sección se modifica, completitud se recalcula
   */
  async updateSection(
    id: string,
    dto: UpdateSectionDto,
    actorUserId: string,
  ): Promise<ExpedienteRecord> {
    const { schemaName } = TenantContext.getOrThrow();
    const result = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = await this.lockExpedienteForMutation(qr, id);
      const updateData = this.buildSectionUpdate(dto.section, dto.data, entity);
      const effectiveUpdateData = this.extractMeaningfulUpdateData(entity, updateData);
      if (Object.keys(effectiveUpdateData).length === 0) {
        return { updated: entity, changedFields: effectiveUpdateData, changed: false };
      }
      if (dto.section === ExpedienteSection.TECHNICAL_FEASIBILITY) {
        const projected = { ...entity, ...effectiveUpdateData } as ExpedienteRecord;
        this.validateTechnicalFeasibilityConsistency(projected);
      }
      const fiscalDocumentChanged = Object.hasOwn(effectiveUpdateData, 'fiscalDocument');
      Object.assign(entity, effectiveUpdateData);
      if (fiscalDocumentChanged) {
        setFiscalDocumentStorage(
          entity,
          typeof effectiveUpdateData['fiscalDocument'] === 'string'
            ? effectiveUpdateData['fiscalDocument']
            : null,
          this.fiscalDocumentCrypto,
        );
      } else {
        prepareFiscalDocumentForSave(entity);
      }
      return {
        updated: await qr.manager.save(ExpedienteRecord, entity),
        changedFields: effectiveUpdateData,
        changed: true,
      };
    });
    if (!result.changed) return this.findById(result.updated.id);
    const effectiveUpdateData = result.changedFields;
    const updated = result.updated;
    const actorName = await this.resolveActorName(schemaName, actorUserId);

    await this.auditService.log({
      action: AuditAction.UPDATE,
      entityType: 'ExpedienteRecord',
      entityId: id,
      userId: actorUserId,
      newValue: {
        section: dto.section,
        actorName,
        changedFields: this.sanitizeAuditChangedFields(dto.section, effectiveUpdateData),
      },
    });

    await this.syncCompleteness(id, schemaName);

    return this.findById(updated.id);
  }

  /** 422 si la oportunidad no tiene autorización de tratamiento vigente. */
  async assertDataAuthorization(
    expedienteId: string,
    manager?: EntityManager,
  ): Promise<ConsentRecord[]> {
    const find = (source: EntityManager) =>
      source.find(ConsentRecord, {
        where: { expedienteId },
        order: { obtainedAt: 'ASC', id: 'ASC' },
      });
    const consents = manager
      ? await find(manager)
      : await runInTenantSchema(this.dataSource, TenantContext.getOrThrow().schemaName, (qr) =>
          find(qr.manager),
        );

    if (!hasCurrentDataAuthorization(consents)) {
      throw new UnprocessableEntityException({
        code: 'EXPEDIENTE_DATA_AUTHORIZATION_REQUIRED',
        message:
          'Para pasar a Listo para instalación, registra la autorización de tratamiento de datos en Autorizaciones.',
      });
    }
    return consents;
  }

  /**
   * Transición de estado del pipeline
   */
  async transitionStatus(
    id: string,
    dto: TransitionStatusDto,
    actorUserId: string,
    options: {
      /** Cierre manual a CLIENTE_ACTIVO desde la ficha: excepción con motivo (ADR-027, enmienda 2026-12-21). */
      closeException?: boolean;
      /** Etapa sobre la que decidió el llamador; si ya es otra, `EXPEDIENTE_CHANGED`. */
      expectedStatus?: ExpedienteStatus;
    } = {},
  ): Promise<ExpedienteRecord> {
    const { schemaName, tenantId, tenantSlug } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      this.lockExpedienteForMutation(qr, id),
    );
    const entity = await this.findById(id);

    const fromStatus = entity.status;
    const toStatus = dto.targetStatus;
    const systemActor = isCrmSystemActor(actorUserId);
    const actorName = systemActor
      ? CRM_SYSTEM_ACTOR_NAME
      : await this.resolveActorName(schemaName, actorUserId);
    const statusChangeActorId = systemActor
      ? CRM_SYSTEM_ACTOR_ID
      : this.resolveStatusChangeActorId(actorUserId, entity.createdBy);

    if (fromStatus === toStatus) {
      return entity;
    }

    if (options.expectedStatus && fromStatus !== options.expectedStatus) {
      throw expedienteChangedConflict();
    }

    // Cubre lo que se cerró entre `validateTransition` y este guardado.
    if (!systemActor) assertManualStageChangeAllowed(fromStatus, toStatus);

    if (toStatus === ExpedienteStatus.CLIENTE_ACTIVO) {
      await this.assertSubscriberReadyForClose(id);
    }

    if (toStatus === ExpedienteStatus.DESCARTADO) {
      await this.assertNoActiveInstallationVisit(id);
    }

    const closeException =
      options.closeException === true && toStatus === ExpedienteStatus.CLIENTE_ACTIVO;
    const reason = closeException ? this.sanitizePlainText(dto.reason ?? '') : (dto.reason ?? null);
    if (closeException && !reason) {
      throw new UnprocessableEntityException({
        code: 'EXPEDIENTE_CLOSE_EXCEPTION_REASON_REQUIRED',
        message:
          'Para marcar la oportunidad como cliente activo sin la instalación, escribe el motivo.',
      });
    }

    const now = new Date();
    const statusChange = {
      tenantId,
      expedienteId: id,
      fromStatus,
      toStatus,
      changedAt: now,
      actorName,
      reason,
    };
    entity.previousStatus = fromStatus;
    entity.status = toStatus;
    entity.statusChangedAt = now;

    if (toStatus === ExpedienteStatus.CLIENTE_ACTIVO && !entity.checklistCompleted) {
      // Cierre automático de checklist cuando el expediente ya cumple la transición.
      entity.checklistCompleted = true;
    }

    if (toStatus === ExpedienteStatus.DESCARTADO && dto.reason) {
      entity.discardReason = dto.reason;
    }

    const alreadyMoved = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const current = await this.lockExpedienteForMutation(qr, id);
      // El portal y el aviso de la agenda llevan a la vez a «Instalación agendada»: el segundo la
      // encuentra hecha y no repite historial ni eventos.
      if (
        toStatus === ExpedienteStatus.INSTALACION_AGENDADA &&
        (current.status as ExpedienteStatus) === toStatus
      ) {
        return true;
      }
      const consents =
        toStatus === ExpedienteStatus.LISTO_PARA_INSTALACION
          ? await this.assertDataAuthorization(id, qr.manager)
          : null;
      if (current.status !== fromStatus) throw expedienteChangedConflict();
      // Un requisito pudo borrarse tras `validateTransition`: se repite sobre la fila bloqueada.
      // El retroceso automático por la visita no lo aplica (spec MOD05 2026-12-29, §6).
      if (consents && !systemActor) {
        const missing = evaluateInstallationRequirements(current, consents);
        if (missing.length > 0) throw invalidStatusTransition(formatMissingFields(missing));
      }
      current.previousStatus = fromStatus;
      current.status = toStatus;
      current.statusChangedAt = now;
      if (toStatus === ExpedienteStatus.CLIENTE_ACTIVO && !current.checklistCompleted) {
        current.checklistCompleted = true;
      }
      if (toStatus === ExpedienteStatus.DESCARTADO && dto.reason) {
        current.discardReason = dto.reason;
      }
      prepareFiscalDocumentForSave(current);
      await qr.manager.save(ExpedienteRecord, current);
      if (closeException) {
        // El motivo del cierre excepcional es su evidencia: sin historial no hay cierre (R3).
        if (!statusChangeActorId) throw new Error('Cierre excepcional sin actor persistible.');
        await this.saveStatusChange(qr, { ...statusChange, changedBy: statusChangeActorId });
      }
      return false;
    });
    if (alreadyMoved === true) return this.findById(id);

    if (!closeException) {
      await this.persistStatusChangeSafely({
        ...statusChange,
        schemaName,
        changedBy: statusChangeActorId,
        contextLabel: 'TRANSITION',
      });
    }

    await this.syncCompleteness(id, schemaName);

    await this.auditService.log({
      action: AuditAction.UPDATE,
      entityType: 'ExpedienteRecord',
      entityId: id,
      // Un proceso no es un usuario: la auditoría lo muestra como «Sistema» y guarda cuál fue.
      userId: systemActor ? null : actorUserId,
      newValue: {
        fromStatus,
        toStatus,
        reasonProvided: Boolean(reason?.trim()),
        ...(closeException ? { closeException: true } : {}),
        ...(systemActor ? { systemActor: actorUserId } : {}),
      },
    });

    if (toStatus === ExpedienteStatus.LISTO_PARA_INSTALACION) {
      await this.emitPipelineEventSafely(
        'crm.expediente.ready-for-installation',
        new ExpedienteReadyForInstallationEvent(tenantId, schemaName, id, actorUserId),
        id,
      );
    }

    if (toStatus === ExpedienteStatus.INSTALACION_AGENDADA) {
      await this.emitPipelineEventSafely(
        'crm.expediente.installation-scheduled',
        new ExpedienteInstallationScheduledEvent(tenantId, schemaName, tenantSlug, id, actorUserId),
        id,
      );
    }

    if (toStatus === ExpedienteStatus.CLIENTE_ACTIVO) {
      await this.emitPipelineEventSafely(
        EXPEDIENTE_ACTIVATED_EVENT,
        new ExpedienteActivatedEvent(tenantId, schemaName, id, actorUserId),
        id,
      );
    }

    if (toStatus === ExpedienteStatus.DESCARTADO) {
      await this.emitPipelineEventSafely(
        'crm.expediente.discarded',
        new ExpedienteDiscardedEvent(tenantId, schemaName, id, actorUserId, dto.reason ?? null),
        id,
      );
    }

    return this.findById(id);
  }

  /**
   * Reactivar expediente descartado
   * CA-11
   */
  async reactivate(
    id: string,
    actorUserId: string,
    // Volver a CLIENTE_ACTIVO es un cierre: exige el permiso del cierre excepcional (R3, SEC-01).
    options: { canCloseByException?: boolean } = {},
  ): Promise<ExpedienteRecord> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      this.lockExpedienteForMutation(qr, id),
    );
    const entity = await this.findById(id);

    if (entity.status !== ExpedienteStatus.DESCARTADO) {
      throw new BadRequestException('Solo expedientes descartados pueden reactivarse');
    }

    const previousStatus = entity.previousStatus || ExpedienteStatus.NUEVO_POTENCIAL;
    if (previousStatus === ExpedienteStatus.CLIENTE_ACTIVO) {
      if (options.canCloseByException !== true) {
        throw new ForbiddenException({
          code: EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN,
          message: CLOSE_EXCEPTION_FORBIDDEN_MESSAGE,
        });
      }
      await this.assertSubscriberReadyForClose(id);
    }
    // El descarte exige que no haya visita y anula el contrato: sin una visita nueva, «Instalación
    // agendada» sería una etapa falsa.
    const restoredStatus =
      previousStatus === ExpedienteStatus.INSTALACION_AGENDADA &&
      !(await this.hasActiveInstallationVisit(id))
        ? ExpedienteStatus.LISTO_PARA_INSTALACION
        : previousStatus;
    const actorName = await this.resolveActorName(schemaName, actorUserId);
    const statusChangeActorId = this.resolveStatusChangeActorId(actorUserId, entity.createdBy);
    const changedAt = new Date();
    entity.status = restoredStatus;
    entity.previousStatus = ExpedienteStatus.DESCARTADO;
    entity.statusChangedAt = changedAt;
    entity.discardReason = null;

    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const current = await this.lockExpedienteForMutation(qr, id);
      if (current.status !== ExpedienteStatus.DESCARTADO) throw expedienteChangedConflict();
      // Estas etapas reactivan al suscriptor después, en otra transacción y sin propagar el error.
      if (SUBSCRIBER_REACTIVATING_STATUSES.includes(restoredStatus)) {
        await this.subscribersService.assertCanReactivateFromExpediente(id, qr.manager);
      }
      current.status = restoredStatus;
      current.previousStatus = ExpedienteStatus.DESCARTADO;
      current.statusChangedAt = changedAt;
      current.discardReason = null;
      prepareFiscalDocumentForSave(current);
      await qr.manager.save(ExpedienteRecord, current);
    });

    await this.persistStatusChangeSafely({
      schemaName,
      tenantId,
      expedienteId: id,
      fromStatus: ExpedienteStatus.DESCARTADO,
      toStatus: restoredStatus,
      changedAt,
      changedBy: statusChangeActorId,
      actorName,
      reason: 'Reactivación de expediente',
      contextLabel: 'REACTIVATE',
    });

    await this.syncCompleteness(id, schemaName);

    await this.auditService.log({
      action: AuditAction.UPDATE,
      entityType: 'ExpedienteRecord',
      entityId: id,
      userId: actorUserId,
      newValue: { action: 'reactivate', previousStatus, restoredStatus },
    });

    // Con una visita agendada mientras estaba descartada, el prospecto y su contrato en borrador
    // también se recuperan, por el mismo evento idempotente de «Listo para instalación».
    const eventStatuses =
      restoredStatus === ExpedienteStatus.INSTALACION_AGENDADA
        ? [ExpedienteStatus.LISTO_PARA_INSTALACION, restoredStatus]
        : [restoredStatus];
    for (const status of eventStatuses) {
      const event = this.pipelineEventForStatus(
        status,
        tenantId,
        schemaName,
        TenantContext.getOrThrow().tenantSlug,
        id,
        actorUserId,
        entity.discardReason,
      );
      if (event) {
        await this.emitPipelineEventSafely(event.eventName, event.payload, id, actorUserId);
      }
    }

    return this.findById(id);
  }

  async retryConversionEvent(
    expedienteId: string,
    actorUserId: string,
  ): Promise<{ retried: boolean; resolved: boolean; eventName: string | null }> {
    const { schemaName, tenantId, tenantSlug } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      this.lockExpedienteForMutation(qr, expedienteId),
    );
    const logRetry = (eventName: string | null, resolved: boolean, errorCode: string | null) =>
      this.auditService.log({
        // audit_logs.action sigue siendo VARCHAR en el esquema tenant; no se amplía el contrato compartido.
        action: 'CONVERSION_RETRY' as AuditAction,
        entityType: 'Expediente',
        entityId: expedienteId,
        userId: actorUserId,
        newValue: { eventName, resolved, errorCode },
      });
    const expediente = await this.findById(expedienteId);
    // En «Instalación agendada» lo reintentable es la conversión: su propio evento no tiene
    // consumidores y nunca deja un fallo pendiente.
    const event = this.pipelineEventForStatus(
      expediente.status === ExpedienteStatus.INSTALACION_AGENDADA
        ? ExpedienteStatus.LISTO_PARA_INSTALACION
        : expediente.status,
      tenantId,
      schemaName,
      tenantSlug,
      expedienteId,
      actorUserId,
      expediente.discardReason,
    );
    if (!event) {
      await logRetry(null, false, null);
      return { retried: false, resolved: false, eventName: null };
    }

    const pending = await runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      qr.manager.findOne(CrmConversionFailure, {
        where: { expedienteId, eventName: event.eventName, resolvedAt: IsNull() },
      }),
    );
    if (!pending) {
      await logRetry(event.eventName, false, null);
      return { retried: false, resolved: false, eventName: event.eventName };
    }

    const resolved = await this.emitPipelineEventSafely(
      event.eventName,
      event.payload,
      expedienteId,
      actorUserId,
    );
    await logRetry(event.eventName, resolved, pending.errorCode ?? null);
    return { retried: true, resolved, eventName: event.eventName };
  }

  async createContactAttempt(
    expedienteId: string,
    dto: CreateContactAttemptDto,
    actorUserId: string,
  ): Promise<ContactAttempt> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const expediente = await this.findById(expedienteId);
    const actorName = await this.resolveActorName(schemaName, actorUserId);
    const persistenceActorId = this.resolvePersistenceActorId(actorUserId, expediente.createdBy);

    const nextContactAt =
      dto.nextContactAt === undefined || dto.nextContactAt === null
        ? dto.nextContactAt
        : new Date(dto.nextContactAt);

    let previousNextContactAt: Date | null = null;
    const created = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // El bloqueo cubre la lectura de la etapa y la escritura de la fecha.
      const current = await this.lockExpedienteForMutation(qr, expedienteId);
      this.assertNextContact(current.status, nextContactAt);
      if (
        !nextContactAt &&
        dto.result === ContactResult.REPROGRAMADO &&
        !isClosedExpedienteStage(current.status)
      ) {
        throw new BadRequestException({
          code: 'NEXT_CONTACT_REQUIRED',
          message: 'Indica cuándo se volverá a contactar al cliente.',
        });
      }
      if (nextContactAt !== undefined) {
        previousNextContactAt = await this.readNextContactAt(qr, expedienteId);
        await qr.manager.update(ExpedienteRecord, { id: expedienteId }, { nextContactAt });
      }
      const entity = qr.manager.create(ContactAttempt, {
        tenantId,
        expedienteId,
        attemptedAt: new Date(),
        channel: dto.channel,
        result: dto.result,
        durationMinutes: dto.durationMinutes ?? null,
        notes: dto.notes ? this.sanitizePlainText(dto.notes) : null,
        advisorId: persistenceActorId,
        actorName,
      });

      return qr.manager.save(ContactAttempt, entity);
    });

    await this.auditService.log({
      action: AuditAction.CREATE,
      entityType: 'ContactAttempt',
      entityId: created.id,
      userId: actorUserId,
      ...(nextContactAt !== undefined
        ? { oldValue: { nextContactAt: previousNextContactAt } }
        : {}),
      newValue: {
        expedienteId,
        channel: created.channel,
        result: created.result,
        ...(nextContactAt !== undefined ? { nextContactAt } : {}),
      },
    });

    return created;
  }

  async updateNextContact(
    expedienteId: string,
    value: string | null,
    actorUserId: string,
  ): Promise<{ nextContactAt: Date | null }> {
    const { schemaName } = TenantContext.getOrThrow();
    const nextContactAt = value === null ? null : new Date(value);

    const previous = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const current = await this.lockExpedienteForMutation(qr, expedienteId);
      this.assertNextContact(current.status, nextContactAt);
      const value = await this.readNextContactAt(qr, expedienteId);
      await qr.manager.update(ExpedienteRecord, { id: expedienteId }, { nextContactAt });
      return value;
    });

    await this.auditService.log({
      action: AuditAction.UPDATE,
      entityType: 'ExpedienteRecord',
      entityId: expedienteId,
      userId: actorUserId,
      oldValue: { nextContactAt: previous },
      newValue: { nextContactAt },
    });

    return { nextContactAt };
  }

  /** La columna es `select: false`: hay que pedirla, con la fila ya bloqueada. */
  private async readNextContactAt(qr: QueryRunner, expedienteId: string): Promise<Date | null> {
    const record = await qr.manager.findOne(ExpedienteRecord, {
      where: { id: expedienteId },
      select: ['id', 'nextContactAt'],
    });
    return record?.nextContactAt ?? null;
  }

  /** Solo restringe fijar una fecha: quitarla o no enviarla siempre se admite. */
  private assertNextContact(
    status: ExpedienteStatus,
    nextContactAt: Date | null | undefined,
  ): void {
    if (!nextContactAt) return;
    if (isClosedExpedienteStage(status)) {
      throw new ConflictException({
        code: 'EXPEDIENTE_STAGE_CLOSED',
        message: 'La oportunidad está cerrada y no admite un próximo contacto.',
      });
    }
    if (nextContactAt.getTime() < Date.now()) {
      throw new BadRequestException({
        code: 'NEXT_CONTACT_IN_PAST',
        message: 'La fecha del próximo contacto ya pasó.',
      });
    }
  }

  async listContactAttempts(
    expedienteId: string,
    rawPage = 1,
    rawLimit = 20,
  ): Promise<{
    data: ContactAttempt[];
    total: number;
    meta: ReturnType<typeof buildPageMeta>;
  }> {
    // H-1 / D-2: tope de limit 100 también en intentos de contacto.
    const cappedLimit = clampLimit(rawLimit);
    const { page, limit } = clampPage(rawPage ?? 1, cappedLimit);
    const { schemaName } = TenantContext.getOrThrow();
    await this.findById(expedienteId);

    const [data, total] = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const query = qr.manager.createQueryBuilder(ContactAttempt, 'attempt');

      query
        .where('attempt.expedienteId = :expedienteId', { expedienteId })
        // DEF-1: desempate por id.
        .orderBy('attempt.attemptedAt', 'DESC')
        .addOrderBy('attempt.id', 'DESC')
        .skip((page - 1) * limit)
        .take(limit);

      return query.getManyAndCount();
    });

    return {
      data,
      total,
      meta: buildPageMeta({ total, page, limit, randomAccess: true }),
    };
  }

  async createConsent(
    expedienteId: string,
    dto: CreateConsentDto,
    actorUserId: string,
    ipAddress: string | null,
  ): Promise<ConsentRecord> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      this.lockExpedienteForMutation(qr, expedienteId),
    );
    if (!this.privacyLegalTextReadPort) {
      throw new ServiceUnavailableException('La consulta de textos legales no está disponible.');
    }
    const currentLegalText = await this.privacyLegalTextReadPort.current('AUTORIZACION');
    if (!currentLegalText) {
      throw new UnprocessableEntityException({
        code: 'PRIVACY_LEGAL_TEXT_NOT_PUBLISHED',
        message: 'No hay un texto de autorización vigente publicado.',
      });
    }
    const normalizedConsentType = this.normalizeConsentType(dto.consentType);
    const normalizedConsentStatus = this.normalizeConsentStatus(dto.status);

    if (normalizedConsentStatus === ConsentStatus.ACEPTADO) {
      if (!this.privacyPurposeReadPort)
        throw new ServiceUnavailableException('La consulta de finalidades no está disponible.');
      const purpose =
        normalizedConsentType === ConsentType.CONTACTO_COMERCIAL
          ? 'CONTACTO_COMERCIAL'
          : 'TRATAMIENTO_CONTRACTUAL';
      if (!(await this.privacyPurposeReadPort.enabledPurposes()).includes(purpose)) {
        throw new UnprocessableEntityException({
          code: 'PRIVACY_PURPOSE_DISABLED',
          message: 'Esta finalidad no está habilitada para la empresa.',
        });
      }
    }

    const created = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.lockExpedienteForMutation(qr, expedienteId);
      if (normalizedConsentStatus === ConsentStatus.ACEPTADO) {
        const latest = await this.findLatestConsent(qr, expedienteId, normalizedConsentType);
        if (latest && isActiveAcceptance(latest)) {
          throw new BadRequestException({
            code: 'CONSENT_ALREADY_ACCEPTED',
            message: 'Ya existe un consentimiento aceptado para este tipo.',
          });
        }
      } else {
        await this.assertNotManagedBySubscriber(qr, expedienteId, normalizedConsentType);
      }

      const entity = qr.manager.create(ConsentRecord, {
        tenantId,
        expedienteId,
        legacyProspectId: expedienteId,
        consentType: normalizedConsentType,
        status: normalizedConsentStatus,
        legacyAccepted: normalizedConsentStatus === ConsentStatus.ACEPTADO,
        channel: dto.channel,
        obtainedAt: new Date(),
        ipAddress,
        legalTextVersion: currentLegalText.version,
        evidenceRef: dto.evidenceRef?.trim() ?? null,
        revokedAt: null,
        revokedReason: null,
        revokedBy: null,
      });

      // Volver a autorizar el tratamiento deshace la marca que puso la revocación.
      if (
        normalizedConsentType === ConsentType.TRATAMIENTO_DATOS &&
        normalizedConsentStatus === ConsentStatus.ACEPTADO
      ) {
        await qr.manager.update(
          ExpedienteRecord,
          { id: expedienteId },
          { dataConsentRevoked: false },
        );
      }

      return qr.manager.save(ConsentRecord, entity);
    });

    await this.syncCompleteness(expedienteId, schemaName);

    await this.auditService.log({
      action: AuditAction.CREATE,
      entityType: 'ConsentRecord',
      entityId: created.id,
      userId: actorUserId,
      newValue: {
        expedienteId,
        consentType: created.consentType,
        status: created.status,
      },
    });

    return created;
  }

  private findLatestConsent(
    qr: QueryRunner,
    expedienteId: string,
    consentType: string,
  ): Promise<ConsentRecord | null> {
    return qr.manager.findOne(ConsentRecord, {
      where: { expedienteId, consentType },
      order: { obtainedAt: 'DESC', id: 'DESC' },
    });
  }

  /** Con suscriptor, el retiro es una solicitud del titular (ADR-094 §D2, regla 2). */
  private async assertNotManagedBySubscriber(
    qr: QueryRunner,
    expedienteId: string,
    consentType: string,
  ): Promise<void> {
    if (consentType === ConsentType.CONTACTO_OPERATIVO) return;
    if (await this.subscribersService.existsByExpedienteId(expedienteId, qr.manager)) {
      throw new ConflictException({
        code: 'CONSENT_MANAGED_BY_SUBSCRIBER',
        message:
          'La oportunidad ya tiene un suscriptor. Registra el retiro como solicitud del titular en Cumplimiento.',
      });
    }
  }

  async listConsents(expedienteId: string): Promise<ConsentRecord[]> {
    const { schemaName } = TenantContext.getOrThrow();
    await this.findById(expedienteId);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      qr.manager.find(ConsentRecord, {
        where: { expedienteId },
        order: { obtainedAt: 'DESC' },
      }),
    );
  }

  async revokeConsent(
    expedienteId: string,
    consentId: string,
    reason: string,
    actorUserId: string,
  ): Promise<ConsentRecord> {
    const { schemaName } = TenantContext.getOrThrow();
    const updated = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.lockExpedienteForMutation(qr, expedienteId);
      const entity = await qr.manager.findOne(ConsentRecord, {
        where: { id: consentId, expedienteId },
      });

      if (!entity) {
        throw new NotFoundException(`Consentimiento ${consentId} no encontrado`);
      }

      await this.assertNotManagedBySubscriber(qr, expedienteId, entity.consentType);
      // Solo la última respuesta de la finalidad: una anterior ya no está vigente.
      const latest = await this.findLatestConsent(qr, expedienteId, entity.consentType);
      if (!isActiveAcceptance(entity) || latest?.id !== entity.id) {
        throw new ConflictException({
          code: 'CONSENT_NOT_REVOCABLE',
          message: 'No hay una aceptación vigente que revocar.',
        });
      }

      entity.status = ConsentStatus.RECHAZADO;
      entity.legacyAccepted = false;
      entity.revokedAt = new Date();
      entity.revokedReason = this.sanitizePlainText(reason);
      entity.revokedBy = actorUserId;

      if (entity.consentType === ConsentType.TRATAMIENTO_DATOS) {
        await qr.manager.update(
          ExpedienteRecord,
          { id: expedienteId },
          { dataConsentRevoked: true },
        );
      }

      return qr.manager.save(ConsentRecord, entity);
    });

    await this.syncCompleteness(expedienteId, schemaName);

    await this.auditService.log({
      action: AuditAction.UPDATE,
      entityType: 'ConsentRecord',
      entityId: consentId,
      userId: actorUserId,
      newValue: {
        expedienteId,
        status: ConsentStatus.RECHAZADO,
        reasonProvided: reason.trim().length > 0,
      },
    });

    return updated;
  }

  async createCoverageCheck(
    expedienteId: string,
    dto: CreateCoverageCheckDto,
    actorUserId: string,
  ): Promise<CoverageCheck> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const expediente = await this.findById(expedienteId);
    const persistenceActorId = this.resolvePersistenceActorId(actorUserId, expediente.createdBy);

    const created = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const lockedExpediente = await this.lockExpedienteForMutation(qr, expedienteId);
      const entity = qr.manager.create(CoverageCheck, {
        tenantId,
        expedienteId,
        checkedAt: new Date(),
        latitude: dto.latitude ?? null,
        longitude: dto.longitude ?? null,
        addressUsed: dto.addressUsed.trim(),
        result: dto.result,
        technologyAvailable: dto.technologyAvailable?.trim() ?? null,
        distanceM: dto.distanceM ?? null,
        snapshotJson: dto.snapshotJson ?? {},
        checkedBy: persistenceActorId,
      });

      const saved = await qr.manager.save(CoverageCheck, entity);

      await qr.manager.update(
        ExpedienteRecord,
        { id: expedienteId },
        {
          coverageResult: dto.result,
          availableTechnology:
            dto.technologyAvailable?.trim() ?? lockedExpediente.availableTechnology,
          estimatedDistanceM: dto.distanceM ?? lockedExpediente.estimatedDistanceM,
          feasibility: dto.result,
        },
      );

      return saved;
    });

    await this.syncCompleteness(expedienteId, schemaName);

    await this.auditService.log({
      action: AuditAction.CREATE,
      entityType: 'CoverageCheck',
      entityId: created.id,
      userId: actorUserId,
      newValue: {
        expedienteId,
        result: created.result,
        technologyAvailable: created.technologyAvailable,
      },
    });

    return created;
  }

  async listCoverageChecks(expedienteId: string): Promise<CoverageCheck[]> {
    const { schemaName } = TenantContext.getOrThrow();
    await this.findById(expedienteId);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      qr.manager.find(CoverageCheck, {
        where: { expedienteId },
        order: { checkedAt: 'DESC' },
      }),
    );
  }

  /**
   * Vincular ticket y orden de trabajo operativos al expediente de instalación
   */
  async linkInstallationOperationalRefs(
    expedienteId: string,
    dto: LinkInstallationOperationalRefsDto,
    actorUserId: string,
  ): Promise<ExpedienteRecord> {
    // Valida estructura del DTO en la frontera del servicio
    LinkInstallationOperationalRefsSchema.parse(dto);

    const { schemaName } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      this.lockExpedienteForMutation(qr, expedienteId),
    );
    const entity = await this.findById(expedienteId);

    const prevTicketId = entity.ticketId;
    const prevWorkOrderId = entity.workOrderId;

    entity.ticketId = dto.ticketId;
    entity.workOrderId = dto.workOrderId;

    if (dto.lastRescheduleReason !== undefined) {
      entity.lastRescheduleReason = dto.lastRescheduleReason ?? null;
    }
    if (dto.lastRescheduleNotes !== undefined) {
      entity.lastRescheduleNotes = dto.lastRescheduleNotes ?? null;
    }

    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const current = await this.lockExpedienteForMutation(qr, expedienteId);
      current.ticketId = dto.ticketId;
      current.workOrderId = dto.workOrderId;
      if (dto.lastRescheduleReason !== undefined) {
        current.lastRescheduleReason = dto.lastRescheduleReason ?? null;
      }
      if (dto.lastRescheduleNotes !== undefined) {
        current.lastRescheduleNotes = dto.lastRescheduleNotes ?? null;
      }
      prepareFiscalDocumentForSave(current);
      await qr.manager.save(ExpedienteRecord, current);
    });

    await this.auditService.log({
      action: AuditAction.UPDATE,
      entityType: 'ExpedienteRecord',
      entityId: expedienteId,
      userId: actorUserId,
      newValue: {
        ticketId: { from: prevTicketId, to: dto.ticketId },
        workOrderId: { from: prevWorkOrderId, to: dto.workOrderId },
      },
    });

    return this.findById(expedienteId);
  }

  /**
   * Lee el timeline paginado sin hidratar el grafo de ExpedienteRecord.
   *
   * Se agrupa antes de paginar, así que cada fuente se lee hasta el tope y la fusión se recorta a
   * ese mismo tope: más allá podrían faltar eventos intermedios de una fuente truncada.
   */
  async getTimelinePage(
    id: string,
    rawPage = 1,
    rawLimit = TIMELINE_DEFAULT_LIMIT,
    filter: ExpedienteTimelineFilter = 'all',
  ): Promise<ExpedienteTimelineResponseDto> {
    const { tenantId } = TenantContext.getOrThrow();
    const safeLimit = clampLimit(rawLimit, TIMELINE_MAX_LIMIT, TIMELINE_DEFAULT_LIMIT);
    const { page, limit } = clampPage(rawPage, safeLimit, TIMELINE_MAX_OFFSET);
    const timeline = await this.loadTimeline(id, filter, EXPEDIENTE_TIMELINE_MAX_EVENTS, true);
    const timezone = this.tenantSettings
      ? (await this.tenantSettings.getSnapshot({ tenantId })).timezone
      : null;

    const lines = this.groupSectionUpdates(
      timeline.events.slice(0, EXPEDIENTE_TIMELINE_MAX_EVENTS),
      timezone,
    );
    const maxReachableLines = Math.floor(EXPEDIENTE_TIMELINE_MAX_EVENTS / limit) * limit;
    const total = Math.min(lines.length, maxReachableLines);
    const totalPages = Math.ceil(total / limit);
    const start = (page - 1) * limit;

    return {
      data: {
        events: lines.slice(start, Math.min(start + limit, total)),
        metadata: timeline.metadata,
      },
      meta: {
        page,
        limit,
        total,
        totalPages,
        truncated: timeline.totalSource > EXPEDIENTE_TIMELINE_MAX_EVENTS || lines.length > total,
        hasMore: page < totalPages,
      },
    };
  }

  /** Une en una línea las ediciones de sección consecutivas de una persona en un mismo día. */
  private groupSectionUpdates(
    events: ExpedienteTimelineEventDto[],
    timezone: string | null,
  ): ExpedienteTimelineEventDto[] {
    const lines: ExpedienteTimelineEventDto[] = [];
    let openKey: string | null = null;
    let openLine: ExpedienteSystemTimelineEventDto | null = null;

    for (const event of events) {
      if (event.kind !== 'system' || event.type !== 'SECTION_UPDATED') {
        openKey = null;
        lines.push(event);
        continue;
      }
      const person = event.actor.userId ?? event.actor.name;
      const key =
        person && timezone ? `${person}|${getTenantLocalDate(event.occurredAt, timezone)}` : null;
      if (key && key === openKey && openLine) {
        openLine.sectionLabels = [
          ...new Set([...(openLine.sectionLabels ?? []), ...(event.sectionLabels ?? [])]),
        ];
        continue;
      }
      openKey = key;
      openLine = { ...event };
      lines.push(openLine);
    }
    return lines;
  }

  /**
   * Fusiona las fuentes del filtro, la más reciente primero. Con `extended` suma autorizaciones,
   * visitas y revocaciones de atribución, que el resumen sin parámetros no muestra.
   */
  private async loadTimeline(
    id: string,
    filter: ExpedienteTimelineFilter,
    take: number,
    extended: boolean,
  ): Promise<{
    events: ExpedienteTimelineEventDto[];
    totalSource: number;
    metadata: ExpedienteTimelineMetadataDto;
  }> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const sectionLabels = extended ? PAGED_SECTION_LABELS : SECTION_LABELS;

    const source = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const expediente = await qr.manager.findOne(ExpedienteRecord, {
        where: { id, tenantId },
        select: ['id', 'createdBy', 'updatedAt'],
      });

      if (!expediente) {
        throw new NotFoundException('Expediente no encontrado');
      }

      const [statusChanges, statusTotal] =
        filter === 'all' || filter === 'pipeline'
          ? await qr.manager.findAndCount(StatusChange, {
              where: { tenantId, expedienteId: id },
              select: [
                'id',
                'expedienteId',
                'fromStatus',
                'toStatus',
                'changedAt',
                'changedBy',
                'actorName',
                'reason',
              ],
              order: { changedAt: 'DESC', id: 'DESC' },
              take,
            })
          : ([[], 0] as const);

      const [contactAttempts, contactTotal] =
        filter === 'all' || filter === 'contact'
          ? await qr.manager.findAndCount(ContactAttempt, {
              where: { tenantId, expedienteId: id },
              select: [
                'id',
                'expedienteId',
                'attemptedAt',
                'channel',
                'result',
                'durationMinutes',
                'notes',
                'advisorId',
                'actorName',
              ],
              order: { attemptedAt: 'DESC', id: 'DESC' },
              take,
            })
          : ([[], 0] as const);

      const [responsibilities, responsibilityTotal] =
        filter === 'all' || filter === 'asignaciones'
          ? await qr.manager.findAndCount(OperationalResponsibilityHistory, {
              where: { tenantId, expedienteId: id },
              select: [
                'id',
                'expedienteId',
                'previousResponsibleUserId',
                'newResponsibleUserId',
                'changedBy',
                'changedAt',
                'notes',
              ],
              order: { changedAt: 'DESC', id: 'DESC' },
              take,
            })
          : ([[], 0] as const);

      const [attributions, attributionTotal] =
        filter === 'all' || filter === 'asignaciones'
          ? await qr.manager.findAndCount(SalesAttribution, {
              where: { tenantId, expedienteId: id },
              select: [
                'id',
                'expedienteId',
                'actorId',
                'actorRole',
                'actorName',
                'acquisitionChannel',
                'attributedAt',
                'attributedBy',
                'revokedAt',
                'revokedBy',
                'revokedReason',
              ],
              order: { attributedAt: 'DESC', id: 'DESC' },
              take,
            })
          : ([[], 0] as const);

      const { rows: auditLogs, total: auditTotal } =
        filter === 'all' || filter === 'system'
          ? await this.findAuditTimelineRows(qr.manager, tenantId, id, take)
          : { rows: [], total: 0 };

      const [consents, consentTotal] =
        extended && (filter === 'all' || filter === 'system')
          ? await qr.manager.findAndCount(ConsentRecord, {
              where: { tenantId, expedienteId: id },
              select: ['id', 'consentType', 'status', 'obtainedAt', 'revokedAt', 'revokedBy'],
              order: { obtainedAt: 'DESC', id: 'DESC' },
              take,
            })
          : ([[], 0] as const);
      // El registro no guarda autor ni estado inicial: están en su asiento de auditoría.
      const consentAudits =
        consents.length > 0
          ? await qr.manager.find(AuditLog, {
              where: {
                tenantId,
                entityType: 'ConsentRecord',
                action: AuditAction.CREATE,
                entityId: In(consents.map((consent) => consent.id)),
              },
              select: ['entityId', 'userId', 'newValue'],
            })
          : [];

      return {
        expediente,
        consents,
        consentTotal,
        consentAudits,
        statusChanges,
        statusTotal,
        contactAttempts,
        contactTotal,
        responsibilities,
        responsibilityTotal,
        attributions,
        attributionTotal,
        auditLogs,
        auditTotal,
      };
    });

    // Fuera de la transacción: WFM abre la suya.
    const visits =
      extended && (filter === 'all' || filter === 'pipeline') && this.installationVisits
        ? await this.installationVisits.listInstallationVisitHistory(id)
        : [];

    const actorIds = new Set<string>();
    if (source.expediente.createdBy) actorIds.add(source.expediente.createdBy);
    for (const change of source.statusChanges) actorIds.add(change.changedBy);
    for (const attempt of source.contactAttempts) actorIds.add(attempt.advisorId);
    for (const history of source.responsibilities) {
      if (history.previousResponsibleUserId) actorIds.add(history.previousResponsibleUserId);
      actorIds.add(history.newResponsibleUserId);
      actorIds.add(history.changedBy);
    }
    for (const attribution of source.attributions) {
      actorIds.add(attribution.attributedBy);
      if (attribution.revokedBy) actorIds.add(attribution.revokedBy);
    }
    for (const log of source.auditLogs) {
      if (log.userId) actorIds.add(log.userId);
    }
    const consentAudits = new Map(source.consentAudits.map((audit) => [audit.entityId, audit]));
    for (const audit of source.consentAudits) {
      if (audit.userId) actorIds.add(audit.userId);
    }
    for (const consent of source.consents) {
      if (consent.revokedBy) actorIds.add(consent.revokedBy);
    }
    for (const visit of visits) {
      if (visit.actorUserId) actorIds.add(visit.actorUserId);
    }

    const actors =
      actorIds.size > 0
        ? await this.crmActorReadPort.findByIds(schemaName, Array.from(actorIds))
        : [];
    const actorMap = new Map(actors.map((actor) => [actor.id, actor]));
    const getActor = (userId: string | null | undefined): ExpedienteTimelineActorDto => {
      if (!userId) return { userId: null, name: null, role: null };
      const actor = actorMap.get(userId);
      return {
        userId,
        name: actor?.name ?? null,
        role: actor?.role ?? null,
      };
    };

    const events: ExpedienteTimelineEventDto[] = [
      ...source.contactAttempts.map(
        (attempt): ExpedienteTimelineEventDto => ({
          kind: 'contact',
          id: attempt.id,
          attemptedAt: attempt.attemptedAt,
          channel: attempt.channel,
          result: attempt.result,
          durationMinutes: attempt.durationMinutes,
          notes: attempt.notes,
          actor: attempt.actorName
            ? {
                userId: attempt.advisorId,
                name: attempt.actorName,
                role: getActor(attempt.advisorId).role,
              }
            : getActor(attempt.advisorId),
        }),
      ),
      ...source.responsibilities.map(
        (history): ExpedienteTimelineEventDto => ({
          kind: 'responsibility',
          id: history.id,
          changedAt: history.changedAt,
          previousResponsible: history.previousResponsibleUserId
            ? getActor(history.previousResponsibleUserId)
            : null,
          newResponsible: getActor(history.newResponsibleUserId),
          actor: getActor(history.changedBy),
          notes: history.notes,
        }),
      ),
      ...source.attributions.map(
        (attribution): ExpedienteTimelineEventDto => ({
          kind: 'attribution',
          id: attribution.id,
          attributedAt: attribution.attributedAt,
          revokedAt: attribution.revokedAt,
          revokedReason: attribution.revokedReason,
          actorName: attribution.actorName,
          actorRole: attribution.actorRole,
          acquisitionChannel: attribution.acquisitionChannel,
          attributedBy: getActor(attribution.attributedBy),
        }),
      ),
      ...source.statusChanges.map(
        (change): ExpedienteTimelineEventDto => ({
          kind: 'pipeline',
          id: change.id,
          changedAt: change.changedAt,
          fromStatus: change.fromStatus,
          toStatus: change.toStatus,
          reason: change.reason,
          actor: change.actorName
            ? {
                userId: change.changedBy,
                name: change.actorName,
                role: getActor(change.changedBy).role,
              }
            : getActor(change.changedBy),
        }),
      ),
      ...source.auditLogs.flatMap((log): ExpedienteTimelineEventDto[] => {
        const section = log.section;
        if (log.action === AuditAction.CREATE) {
          return [
            {
              kind: 'system',
              id: log.id,
              occurredAt: log.createdAt,
              type: 'CREATED',
              sectionLabel: null,
              reason: null,
              actor: log.actorName
                ? { userId: log.userId, name: log.actorName, role: getActor(log.userId).role }
                : getActor(log.userId),
            },
          ];
        }

        if (log.action !== AuditAction.UPDATE || !section) return [];
        return [
          {
            kind: 'system',
            id: log.id,
            occurredAt: log.createdAt,
            type: 'SECTION_UPDATED',
            sectionLabel: sectionLabels[section] ?? section,
            ...(extended ? { sectionLabels: [sectionLabels[section] ?? section] } : {}),
            reason: 'Sección actualizada',
            actor: log.actorName
              ? { userId: log.userId, name: log.actorName, role: getActor(log.userId).role }
              : getActor(log.userId),
          },
        ];
      }),
    ];

    // La actividad y el último editor se calculan como antes: sin los eventos añadidos.
    const createdBy = getActor(source.expediente.createdBy);
    this.sortTimelineEvents(events);
    const lastEvent = events[0];
    const metadata: ExpedienteTimelineMetadataDto = {
      createdBy,
      lastEditedBy: lastEvent ? this.getTimelineEventActor(lastEvent) : createdBy,
      lastActivityAt: lastEvent
        ? this.getTimelineEventDate(lastEvent)
        : source.expediente.updatedAt,
    };

    if (extended) {
      for (const attribution of source.attributions) {
        if (!attribution.revokedAt) continue;
        events.push({
          kind: 'attribution_revoked',
          id: attribution.id,
          revokedAt: attribution.revokedAt,
          reason: attribution.revokedReason,
          actorName: attribution.actorName,
          acquisitionChannel: attribution.acquisitionChannel,
          revokedBy: getActor(attribution.revokedBy),
        });
      }
      for (const consent of source.consents) {
        const audit = consentAudits.get(consent.id);
        const initialStatus = audit?.newValue?.['status'];
        events.push({
          kind: 'consent',
          id: `${consent.id}:REGISTERED`,
          occurredAt: consent.obtainedAt,
          type: 'REGISTERED',
          consentType: consent.consentType,
          // Sin asiento de creación, revocar borra el estado de registro y no se puede deducir.
          status:
            typeof initialStatus === 'string'
              ? initialStatus
              : consent.revokedAt
                ? null
                : consent.status,
          actor: getActor(audit?.userId),
        });
        if (consent.revokedAt) {
          events.push({
            kind: 'consent',
            id: `${consent.id}:REVOKED`,
            occurredAt: consent.revokedAt,
            type: 'REVOKED',
            consentType: consent.consentType,
            status: consent.status,
            actor: getActor(consent.revokedBy),
          });
        }
      }
      for (const visit of visits) {
        events.push({
          kind: 'visit',
          id: `${visit.id}:${visit.type}`,
          occurredAt: visit.occurredAt,
          type: visit.type,
          scheduledStartAt: visit.scheduledStartAt,
          causeLabel: visit.causeLabel,
          actor: getActor(visit.actorUserId),
        });
      }
      this.sortTimelineEvents(events);
    }

    // Eventos, no líneas: los contadores de cada fuente más los derivados de lo leído.
    const totalSource =
      source.statusTotal +
      source.contactTotal +
      source.responsibilityTotal +
      source.attributionTotal +
      source.auditTotal +
      source.consentTotal +
      (extended
        ? source.attributions.filter((attribution) => attribution.revokedAt).length +
          source.consents.filter((consent) => consent.revokedAt).length +
          visits.length
        : 0);

    return { events, totalSource, metadata };
  }

  private sortTimelineEvents(events: ExpedienteTimelineEventDto[]): void {
    events.sort(
      (left, right) =>
        this.getTimelineEventDate(right).getTime() - this.getTimelineEventDate(left).getTime() ||
        right.id.localeCompare(left.id) ||
        right.kind.localeCompare(left.kind),
    );
  }

  private async findAuditTimelineRows(
    manager: EntityManager,
    tenantId: string,
    expedienteId: string,
    physicalLimit: number,
  ): Promise<{ rows: AuditTimelineRow[]; total: number }> {
    const buildQuery = () =>
      manager
        .createQueryBuilder(AuditLog, 'audit')
        .where('audit.tenant_id = :tenantId', { tenantId })
        .andWhere('audit.entity_type = :entityType', { entityType: 'ExpedienteRecord' })
        .andWhere('audit.entity_id = :expedienteId', { expedienteId })
        .andWhere("NOT (COALESCE(audit.new_value, '{}'::jsonb) ? 'piiaAccess')")
        .andWhere(
          "(audit.action = :createAction OR (audit.action = :updateAction AND COALESCE(audit.new_value, '{}'::jsonb) ? 'section'))",
          { createAction: AuditAction.CREATE, updateAction: AuditAction.UPDATE },
        );

    const rows = await buildQuery()
      .select('audit.id', 'id')
      .addSelect('audit.user_id', 'userId')
      .addSelect('audit.action', 'action')
      .addSelect("audit.new_value ->> 'section'", 'section')
      .addSelect("audit.new_value ->> 'actorName'", 'actorName')
      .addSelect('audit.created_at', 'createdAt')
      .orderBy('audit.created_at', 'DESC')
      .addOrderBy('audit.id', 'DESC')
      .take(physicalLimit)
      .getRawMany<AuditTimelineRow>();

    const countRow = await buildQuery()
      .select('COUNT(audit.id)', 'count')
      .getRawOne<{ count: string }>();

    return { rows, total: Number(countRow?.count ?? 0) };
  }

  async getTimelineSummary(id: string): Promise<{
    changes: Array<{
      id: string;
      fromStatus: string;
      toStatus: string;
      changedAt: Date;
      reason: string | null;
      actor: ExpedienteTimelineActor;
    }>;
    activities: ExpedienteActivityItem[];
    metadata: ExpedienteOperationalMetadata;
  }> {
    const timeline = await this.loadTimeline(id, 'all', TIMELINE_LEGACY_PHYSICAL_LIMIT, false);
    const changes: Array<{
      id: string;
      fromStatus: string;
      toStatus: string;
      changedAt: Date;
      reason: string | null;
      actor: ExpedienteTimelineActor;
    }> = [];
    const activities: ExpedienteActivityItem[] = [];

    for (const event of timeline.events.slice(0, TIMELINE_LEGACY_PHYSICAL_LIMIT)) {
      if (event.kind === 'pipeline') {
        const actor = this.toLegacyTimelineActor(event.actor);
        changes.push({
          id: event.id,
          fromStatus: event.fromStatus,
          toStatus: event.toStatus,
          changedAt: event.changedAt,
          reason: event.reason,
          actor,
        });
        activities.push({
          id: `status:${event.id}`,
          type: 'STATUS_CHANGED',
          occurredAt: event.changedAt,
          actor,
          sectionLabel: null,
          fromStatus: event.fromStatus,
          toStatus: event.toStatus,
          reason: event.reason,
        });
        continue;
      }

      if (event.kind === 'contact') {
        activities.push({
          id: `contact:${event.id}`,
          type: 'CONTACT_ATTEMPT',
          occurredAt: event.attemptedAt,
          actor: this.toLegacyTimelineActor(event.actor),
          sectionLabel: 'Intento de contacto',
          fromStatus: null,
          toStatus: null,
          reason: event.notes,
        });
        continue;
      }

      if (event.kind === 'system') {
        activities.push({
          id: `audit:${event.id}`,
          type: event.type,
          occurredAt: event.occurredAt,
          actor: this.toLegacyTimelineActor(event.actor),
          sectionLabel: event.sectionLabel,
          fromStatus: null,
          toStatus: null,
          reason: event.reason,
        });
        continue;
      }

      if (event.kind === 'responsibility') {
        activities.push({
          id: `responsibility:${event.id}`,
          type: 'SECTION_UPDATED',
          occurredAt: event.changedAt,
          actor: this.toLegacyTimelineActor(event.actor),
          sectionLabel: 'Responsable operativo',
          fromStatus: null,
          toStatus: null,
          reason: event.notes,
        });
        continue;
      }

      if (event.kind !== 'attribution') continue;
      activities.push({
        id: `attribution:${event.id}`,
        type: 'SECTION_UPDATED',
        occurredAt: event.attributedAt,
        actor: this.toLegacyTimelineActor(event.attributedBy),
        sectionLabel: 'Atribución comercial',
        fromStatus: null,
        toStatus: null,
        reason: event.revokedReason ?? ATTRIBUTION_DEFAULT_REASON,
      });
    }

    activities.sort((left, right) => {
      const dateDifference = right.occurredAt.getTime() - left.occurredAt.getTime();
      return dateDifference !== 0 ? dateDifference : right.id.localeCompare(left.id);
    });

    return {
      changes,
      activities,
      metadata: {
        createdBy: this.toLegacyTimelineActor(timeline.metadata.createdBy),
        lastEditedBy: this.toLegacyTimelineActor(timeline.metadata.lastEditedBy),
        lastActivityAt: timeline.metadata.lastActivityAt,
      },
    };
  }

  private getTimelineEventDate(event: ExpedienteTimelineEventDto): Date {
    switch (event.kind) {
      case 'contact':
        return event.attemptedAt;
      case 'responsibility':
        return event.changedAt;
      case 'attribution':
        return event.attributedAt;
      case 'pipeline':
        return event.changedAt;
      case 'system':
      case 'consent':
      case 'visit':
        return event.occurredAt;
      case 'attribution_revoked':
        return event.revokedAt;
    }
  }

  private getTimelineEventActor(event: ExpedienteTimelineEventDto): ExpedienteTimelineActorDto {
    switch (event.kind) {
      case 'contact':
      case 'pipeline':
      case 'system':
      case 'responsibility':
      case 'consent':
      case 'visit':
        return event.actor;
      case 'attribution':
        return event.attributedBy;
      case 'attribution_revoked':
        return event.revokedBy;
    }
  }

  private toLegacyTimelineActor(actor: ExpedienteTimelineActorDto): ExpedienteTimelineActor {
    return { userId: actor.userId, name: actor.name };
  }

  /**
   * Construir actualización según sección
   */
  private buildSectionUpdate(
    section: string,
    data: Record<string, unknown>,
    stored: ExpedienteRecord,
  ): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    switch (section) {
      case ExpedienteSection.IDENTIFICATION:
        return this.buildIdentificationSectionUpdate(data, stored);

      case ExpedienteSection.CONTACT:
        if (data.phonePrimary)
          result.phonePrimaryEncrypted = this.encryptValue(String(data.phonePrimary));
        if (data.phoneSecondary)
          result.phoneSecondaryEncrypted = this.encryptValue(String(data.phoneSecondary));
        if (data.emailPrimary)
          result.emailPrimaryEncrypted = this.encryptValue(String(data.emailPrimary));
        if (data.emailSecondary) result.emailSecondary = String(data.emailSecondary);
        if ('altContactName' in data) {
          const altContactName = String(data.altContactName ?? '').trim();
          result.altContactName = altContactName ? altContactName : null;
        }
        if ('altContactPhone' in data) {
          const altContactPhone = String(data.altContactPhone ?? '').trim();
          result.altContactPhoneEncrypted = altContactPhone
            ? this.encryptValue(altContactPhone)
            : null;
        }
        if (data.contactPreference) result.contactPreference = String(data.contactPreference);
        if (data.bestContactTime) result.bestContactTime = String(data.bestContactTime);
        break;

      case ExpedienteSection.LOCATION:
        if (data.address) result.address = String(data.address);
        if (data.municipality) result.municipality = String(data.municipality);
        if (data.department) result.department = String(data.department);
        if ('postalCode' in data) {
          result.postalCode = this.normalizeOptionalText(data.postalCode);
        }
        if ('stratum' in data) {
          result.stratum = this.parseStratum(data.stratum);
        }
        if (data.neighborhood) result.neighborhood = String(data.neighborhood);
        if ('latitude' in data) {
          const parsedLatitude = this.parseOptionalNumber(data.latitude, 'latitude', {
            normalizeDecimalComma: true,
          });
          result.latitude = parsedLatitude;
        }
        if ('longitude' in data) {
          const parsedLongitude = this.parseOptionalNumber(data.longitude, 'longitude', {
            normalizeDecimalComma: true,
          });
          result.longitude = parsedLongitude;
        }
        if (data.coordinatesSource) result.coordinatesSource = String(data.coordinatesSource);
        if (data.coordinatesConfidence)
          result.coordinatesConfidence = String(data.coordinatesConfidence);
        if (data.accessReferences) result.accessReferences = String(data.accessReferences);
        if (data.zoneType) result.zoneType = String(data.zoneType);
        break;

      case ExpedienteSection.COMMERCIAL_INTEREST:
        if ('acquisitionChannel' in data && data.acquisitionChannel) {
          const acquisitionChannel = String(data.acquisitionChannel);
          result.acquisitionChannel = acquisitionChannel;
          result.source = acquisitionChannel;
        }
        if ('sourceDetail' in data) {
          const sourceDetail = this.normalizeOptionalText(data.sourceDetail);
          result.sourceDetail = sourceDetail;
          if (sourceDetail) {
            result.source = sourceDetail;
          }
        }
        if (data.source) {
          const source = String(data.source);
          result.source = source;
          if (!('sourceDetail' in data)) {
            result.sourceDetail = source;
          }
        }
        if ('interestedPlanId' in data) {
          result.interestedPlanId = this.normalizeOptionalText(data.interestedPlanId);
        }
        if ('additionalProductIds' in data) {
          const parsedAdditionalProducts = this.parseStringArray(data.additionalProductIds);
          result.additionalProductIds = parsedAdditionalProducts ?? [];
        }
        if ('additionalServiceIds' in data) {
          const parsedAdditionalServices = this.parseStringArray(data.additionalServiceIds);
          result.additionalServiceIds = parsedAdditionalServices ?? [];
        }
        if (data.campaign) result.campaign = String(data.campaign);
        if (data.casePriority) result.casePriority = String(data.casePriority);
        if ('customerSegment' in data) {
          const rawSegment = data.customerSegment;
          if (rawSegment === null || rawSegment === undefined || rawSegment === '') {
            result.customerSegment = null;
          } else {
            if (typeof rawSegment !== 'string') {
              throw new BadRequestException('Tipo de cliente no es un valor permitido');
            }
            const allowedSegment = this.requireAllowedValue(
              rawSegment,
              Object.values(CustomerSegment),
              'Tipo de cliente',
            );
            result.customerSegment = allowedSegment as CustomerSegment;
          }
        }
        if (data.estimatedBudget) result.estimatedBudget = Number(data.estimatedBudget);
        if (data.commercialNotes) result.commercialNotes = String(data.commercialNotes);
        break;

      case ExpedienteSection.TECHNICAL_FEASIBILITY:
        if ('coverageResult' in data)
          result.coverageResult = this.normalizeOptionalEnum(data.coverageResult);
        if ('availableTechnology' in data)
          result.availableTechnology = this.normalizeOptionalEnum(data.availableTechnology);
        if ('estimatedDistanceM' in data)
          result.estimatedDistanceM = this.parseOptionalNumber(
            data.estimatedDistanceM,
            'estimatedDistanceM',
          );
        if ('feasibility' in data)
          result.feasibility = this.normalizeOptionalEnum(data.feasibility);
        if ('candidateTechnologies' in data)
          result.candidateTechnologies = this.parseStringArray(data.candidateTechnologies);
        if ('technicalConfidence' in data)
          result.technicalConfidence = this.normalizeOptionalEnum(data.technicalConfidence);
        if ('evaluationSource' in data)
          result.evaluationSource = this.normalizeOptionalEnum(data.evaluationSource);
        if ('technicalObservations' in data)
          result.technicalObservations = this.normalizeOptionalText(data.technicalObservations);
        if ('estimatedEquipment' in data)
          result.estimatedEquipment = this.normalizeOptionalText(data.estimatedEquipment);
        break;

      case ExpedienteSection.LEGAL_CONSENT:
        if (data.identityVerified)
          result.identityVerified = this.requireIdentityVerification(data.identityVerified);
        if (data.legalComplianceStatus)
          result.legalComplianceStatus = String(data.legalComplianceStatus);
        break;

      case ExpedienteSection.BILLING:
        if (data.paymentMethod) result.paymentMethod = String(data.paymentMethod);
        if (data.billingCycle) result.billingCycle = String(data.billingCycle);
        if (data.fiscalName) result.fiscalName = String(data.fiscalName);
        if (data.fiscalDocument) result.fiscalDocument = String(data.fiscalDocument);
        if (data.fiscalAddress) result.fiscalAddress = String(data.fiscalAddress);
        if (data.rutReference) result.rutReference = String(data.rutReference);
        break;

      case ExpedienteSection.INSTALLATION:
        if (data.installationAddress) result.installationAddress = String(data.installationAddress);
        if (data.availabilityWindow) result.availabilityWindow = String(data.availabilityWindow);
        if (data.siteContactName) result.siteContactName = String(data.siteContactName);
        if (data.siteContactPhone)
          result.siteContactPhoneEncrypted = this.encryptValue(String(data.siteContactPhone));
        if (data.specialAccessNotes) result.specialAccessNotes = String(data.specialAccessNotes);
        if (data.requiredMaterials) result.requiredMaterials = String(data.requiredMaterials);
        break;
    }

    return result;
  }

  private extractMeaningfulUpdateData(
    entity: ExpedienteRecord,
    updateData: Record<string, unknown>,
  ): Record<string, unknown> {
    return Object.entries(updateData).reduce<Record<string, unknown>>((acc, [field, nextValue]) => {
      const currentValue = (entity as unknown as Record<string, unknown>)[field];

      if (!this.isSamePersistedValue(field, currentValue, nextValue)) {
        acc[field] = nextValue;
      }

      return acc;
    }, {});
  }

  private isSamePersistedValue(field: string, currentValue: unknown, nextValue: unknown): boolean {
    if (currentValue === null || currentValue === undefined) {
      return nextValue === null || nextValue === undefined;
    }

    if (nextValue === null || nextValue === undefined) {
      return currentValue === null || currentValue === undefined;
    }

    if (field.endsWith('Encrypted')) {
      if (typeof currentValue !== 'string' || typeof nextValue !== 'string') {
        return currentValue === nextValue;
      }

      return (
        this.getComparableEncryptedValue(currentValue) ===
        this.getComparableEncryptedValue(nextValue)
      );
    }

    if (Array.isArray(currentValue) && Array.isArray(nextValue)) {
      if (currentValue.length !== nextValue.length) {
        return false;
      }

      return currentValue.every((value, index) => value === nextValue[index]);
    }

    // Las columnas `numeric` llegan de PostgreSQL como texto.
    if (typeof nextValue === 'number') {
      return Number(currentValue) === nextValue;
    }

    if (currentValue instanceof Date && nextValue instanceof Date) {
      return currentValue.getTime() === nextValue.getTime();
    }

    return currentValue === nextValue;
  }

  private getComparableEncryptedValue(value: string): string {
    if (!looksLikeEncryptedAesGcm(value)) {
      return value;
    }

    try {
      return this.decryptValue(value);
    } catch {
      return value;
    }
  }

  /** Estrato entero 1–6 o vacío (sin estrato); cualquier otro valor se rechaza. */
  private parseStratum(value: unknown): number | null {
    const isBlank =
      value === null || value === undefined || (typeof value === 'string' && !value.trim());
    if (isBlank) return null;
    const parsed =
      typeof value === 'number' || typeof value === 'string' ? Number(value) : Number.NaN;
    if (!isValidStratum(parsed)) {
      throw new BadRequestException({
        code: 'INVALID_STRATUM',
        message: 'El estrato debe ser un número entre 1 y 6.',
        field: 'stratum',
      });
    }
    return parsed;
  }

  private parseOptionalNumber(
    value: unknown,
    fieldName: string,
    options?: { normalizeDecimalComma?: boolean },
  ): number | null {
    if (value === null || value === undefined) {
      return null;
    }

    if (typeof value === 'string') {
      const trimmedValue = value.trim();
      if (!trimmedValue) {
        return null;
      }

      const normalizedValue = options?.normalizeDecimalComma
        ? trimmedValue.replace(',', '.')
        : trimmedValue;
      const parsed = Number(normalizedValue);
      if (!Number.isFinite(parsed)) {
        throw new BadRequestException({
          code: 'INVALID_NUMERIC_VALUE',
          message: `El campo ${fieldName} debe ser numérico válido.`,
          field: fieldName,
        });
      }
      return parsed;
    }

    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        throw new BadRequestException({
          code: 'INVALID_NUMERIC_VALUE',
          message: `El campo ${fieldName} debe ser numérico válido.`,
          field: fieldName,
        });
      }
      return value;
    }

    throw new BadRequestException({
      code: 'INVALID_NUMERIC_VALUE',
      message: `El campo ${fieldName} debe ser numérico válido.`,
      field: fieldName,
    });
  }

  /**
   * Guardado parcial: solo se exigen el tipo de persona y el nombre. Un dato ausente o vacío
   * conserva lo guardado (incluido el documento restringido que el portal no reenvía, S-13).
   */
  private buildIdentificationSectionUpdate(
    data: Record<string, unknown>,
    stored: ExpedienteRecord,
  ): Record<string, unknown> {
    const personType = this.requireAllowedValue(
      data.personType,
      ['PERSONA_NATURAL', 'PERSONA_JURIDICA'],
      'Tipo de persona',
    );
    const sent = (value: unknown): string => this.sanitizePlainText(String(value ?? ''));
    const result: Record<string, unknown> = { personType };

    if (sent(data.documentType)) {
      result.documentType = this.requireAllowedValue(
        data.documentType,
        DOCUMENT_TYPE_OPTIONS,
        'Tipo de documento',
      );
    }
    if (sent(data.documentNumber)) {
      Object.assign(result, this.buildDocumentNumberFields(sent(data.documentNumber)));
    }
    if (data.identityVerified) {
      result.identityVerified = this.requireIdentityVerification(data.identityVerified);
    }

    if (personType === 'PERSONA_NATURAL') {
      const firstName = sent(data.firstName) || (stored.firstName ?? '');
      const lastName = sent(data.lastName) || (stored.lastName ?? '');
      if (!firstName && !lastName) {
        throw new BadRequestException('Nombres o apellidos son requeridos');
      }
      if (sent(data.firstName)) result.firstName = firstName;
      if (sent(data.lastName)) result.lastName = lastName;
      return {
        ...result,
        companyName: null,
        primaryContactName: null,
        primaryContactRole: null,
        fullName: [firstName, lastName].filter(Boolean).join(' '),
      };
    }

    const companyName = this.requireNonEmptyText(
      sent(data.companyName) || stored.companyName,
      'Razon social',
    );
    if (sent(data.companyName)) result.companyName = companyName;
    if (sent(data.primaryContactName)) result.primaryContactName = sent(data.primaryContactName);
    if (sent(data.primaryContactRole)) result.primaryContactRole = sent(data.primaryContactRole);
    return { ...result, firstName: null, lastName: null, fullName: companyName };
  }

  private requireIdentityVerification(value: unknown): string {
    return this.requireAllowedValue(
      value,
      [...IDENTITY_VERIFICATION_VALUES],
      'Verificación de identidad',
    );
  }

  private buildDocumentNumberFields(documentNumber: string): Record<string, unknown> {
    return {
      documentNumberEncrypted: this.encryptValue(documentNumber),
      documentNumberHash: hashDocumentNumber(documentNumber, this.piiHashKey),
    };
  }

  private requireAllowedValue(value: unknown, allowedValues: string[], fieldName: string): string {
    const stringValue = String(value ?? '');
    if (!allowedValues.includes(stringValue)) {
      throw new BadRequestException(`${fieldName} no es un valor permitido`);
    }
    return stringValue;
  }

  private requireNonEmptyText(value: unknown, fieldName: string): string {
    const stringValue = String(value ?? '').trim();
    if (!stringValue) {
      throw new BadRequestException(`${fieldName} es requerido`);
    }
    return this.sanitizePlainText(stringValue);
  }

  private sanitizeAuditChangedFields(section: string, data: Record<string, unknown>): string[] {
    const changedFields = Object.keys(data);

    if (section === ExpedienteSection.IDENTIFICATION) {
      return changedFields.filter(
        (field) => field !== 'documentNumberEncrypted' && field !== 'documentNumberHash',
      );
    }

    return changedFields;
  }

  private extractChangedFieldsFromAuditLog(newValue: unknown, section: string | null): string[] {
    if (!newValue || typeof newValue !== 'object') {
      return [];
    }

    const record = newValue as Record<string, unknown>;

    if (Array.isArray(record.changedFields)) {
      return record.changedFields.filter((value): value is string => typeof value === 'string');
    }

    if (record.data && typeof record.data === 'object') {
      const rawData = record.data as Record<string, unknown>;
      if (section) {
        return this.sanitizeAuditChangedFields(section, rawData);
      }
      return Object.keys(rawData);
    }

    return [];
  }

  private buildAuditChangeSummary(changedFields: string[]): string | null {
    if (changedFields.length === 0) {
      return null;
    }

    const labels = changedFields.map((field) => SECTION_FIELD_LABELS[field] ?? field);
    return `Campos actualizados: ${labels.join(', ')}`;
  }

  private sanitizePlainText(value: string): string {
    return value.replace(/<[^>]*>/g, '').trim();
  }

  private normalizeConsentType(value: CreateConsentDto['consentType']): ConsentType {
    if (value === 'DATA_TREATMENT') {
      return ConsentType.TRATAMIENTO_DATOS;
    }

    if (value === 'COMMERCIAL_CONTACT') {
      return ConsentType.CONTACTO_COMERCIAL;
    }

    if (value === 'OPERATIONAL_CONTACT') {
      return ConsentType.CONTACTO_OPERATIVO;
    }

    return value;
  }

  private parseStringArray(value: unknown): string[] | null {
    if (!Array.isArray(value)) {
      return null;
    }

    const parsed = value.map((item) => String(item ?? '').trim()).filter(Boolean);

    return parsed.length > 0 ? parsed : null;
  }

  private normalizeOptionalEnum(value: unknown): string | null {
    const normalized = String(value ?? '').trim();
    return normalized ? normalized : null;
  }

  private normalizeOptionalText(value: unknown): string | null {
    const normalized = String(value ?? '').trim();
    return normalized ? this.sanitizePlainText(normalized) : null;
  }

  private validateTechnicalFeasibilityConsistency(expediente: ExpedienteRecord): void {
    const feasibility = expediente.feasibility;
    if (!feasibility) {
      return;
    }

    const hasCandidateTechnologies = (expediente.candidateTechnologies?.length ?? 0) > 0;
    const hasRecommendedTechnology = Boolean(expediente.availableTechnology);
    const hasConfidence = Boolean(expediente.technicalConfidence);
    const hasEvaluationSource = Boolean(expediente.evaluationSource);
    const hasObservations = Boolean(expediente.technicalObservations?.trim());

    if (feasibility === TechnicalViabilityResult.VIABLE) {
      if (!hasCandidateTechnologies) {
        throw new BadRequestException({
          code: 'CANDIDATE_TECHNOLOGIES_REQUIRED',
          message:
            'Debes registrar al menos una tecnologia candidata cuando la viabilidad es viable.',
        });
      }

      if (!hasRecommendedTechnology) {
        throw new BadRequestException({
          code: 'TECHNOLOGY_RECOMMENDATION_REQUIRED',
          message: 'La tecnologia recomendada es obligatoria cuando la viabilidad es viable.',
        });
      }

      if (!hasConfidence || !hasEvaluationSource) {
        throw new BadRequestException({
          code: 'TECHNICAL_CONFIDENCE_AND_SOURCE_REQUIRED',
          message:
            'Nivel de certeza y fuente de evaluacion son obligatorios cuando la viabilidad es viable.',
        });
      }

      return;
    }

    if (feasibility === TechnicalViabilityResult.VALIDATION_REQUIRED) {
      if (!hasCandidateTechnologies || !hasConfidence || !hasEvaluationSource || !hasObservations) {
        throw new BadRequestException({
          code: 'VALIDATION_REQUIRED_FIELDS_MISSING',
          message:
            'Para validacion tecnica requerida debes registrar tecnologias candidatas, certeza, fuente y observacion tecnica.',
        });
      }

      return;
    }

    if (feasibility === TechnicalViabilityResult.NOT_VIABLE) {
      if (!hasEvaluationSource || !hasObservations) {
        throw new BadRequestException({
          code: 'NOT_VIABLE_FIELDS_MISSING',
          message: 'Para no viable debes registrar fuente de evaluacion y observacion tecnica.',
        });
      }
    }
  }

  private normalizeConsentStatus(value: CreateConsentDto['status']): ConsentStatus {
    if (value === 'PENDING') {
      return ConsentStatus.PENDIENTE;
    }

    if (value === 'ACCEPTED') {
      return ConsentStatus.ACEPTADO;
    }

    if (value === 'REJECTED') {
      return ConsentStatus.RECHAZADO;
    }

    return value;
  }

  private getNormalizedDocumentSupports(value: unknown): StoredDocumentSupportMap {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }

    return value as StoredDocumentSupportMap;
  }

  private resolveEffectiveDocumentPersonType(
    persistedPersonType: string | null | undefined,
    personTypeOverride?: string | null,
  ): string | null {
    return (
      this.resolveDocumentSupportPersonTypeOverride(personTypeOverride) ??
      this.resolveSupportedDocumentSupportPersonType(persistedPersonType) ??
      persistedPersonType ??
      null
    );
  }

  private resolveDocumentSupportPersonTypeOverride(
    personTypeOverride?: string | null,
  ): string | null {
    const normalizedOverride = this.normalizeOptionalText(personTypeOverride);

    if (normalizedOverride === null) {
      return null;
    }

    const resolvedOverride = this.resolveSupportedDocumentSupportPersonType(normalizedOverride);

    if (!resolvedOverride) {
      throw new BadRequestException({
        code: 'INVALID_DOCUMENT_SUPPORT_PERSON_TYPE',
        message: 'El personType indicado no es válido para soportes documentales.',
        field: 'personType',
      });
    }

    return resolvedOverride;
  }

  private resolveSupportedDocumentSupportPersonType(
    value: string | null | undefined,
  ): 'PERSONA_NATURAL' | 'PERSONA_JURIDICA' | null {
    const normalized = String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '_');

    if (!normalized) {
      return null;
    }

    return DOCUMENT_SUPPORT_PERSON_TYPE_ALIASES[normalized] ?? null;
  }

  private getDocumentDefinitionsForOperation(
    persistedPersonType: string | null | undefined,
    personTypeOverride?: string | null,
  ): DocumentSupportDefinition[] {
    return getDocumentDefinitionsByPersonType(
      this.resolveEffectiveDocumentPersonType(persistedPersonType, personTypeOverride),
    );
  }

  private requireDocumentDefinition(
    definitions: DocumentSupportDefinition[],
    documentKey: string,
  ): DocumentSupportDefinition {
    const definition = definitions.find((item) => item.key === documentKey);

    if (!definition) {
      throw new BadRequestException({
        code: 'INVALID_DOCUMENT_SUPPORT_KEY',
        message: 'El soporte solicitado no aplica para el tipo de persona del expediente.',
      });
    }

    return definition;
  }

  private validateDocumentUpload(
    file: UploadedDocumentFile | undefined,
  ): asserts file is UploadedDocumentFile {
    if (!file) {
      throw new BadRequestException('Debes adjuntar un archivo para continuar.');
    }

    const allowedMimeTypes = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);

    if (!allowedMimeTypes.has(file.mimetype)) {
      throw new BadRequestException('Solo se permiten archivos PDF, PNG, JPG o WEBP.');
    }

    if (file.size > 10 * 1024 * 1024) {
      throw new BadRequestException('El archivo supera el límite de 10 MB permitido.');
    }
  }

  private resolveSafeFileExtension(fileName: string, mimeType: string): string {
    const normalized = extname(fileName).toLowerCase();
    if (
      normalized === '.pdf' ||
      normalized === '.png' ||
      normalized === '.jpg' ||
      normalized === '.jpeg' ||
      normalized === '.webp'
    ) {
      return normalized;
    }

    if (mimeType === 'application/pdf') return '.pdf';
    if (mimeType === 'image/png') return '.png';
    if (mimeType === 'image/webp') return '.webp';
    return '.jpg';
  }

  private sanitizeStoredFileName(fileName: string): string {
    const normalized = fileName.trim().replace(/[^a-zA-Z0-9._-]/g, '_');
    return normalized || 'soporte_documental';
  }

  private async persistDocumentSupports(
    expedienteId: string,
    schemaName: string,
    supports: StoredDocumentSupportMap,
  ): Promise<void> {
    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.lockExpedienteForMutation(qr, expedienteId);
      await qr.manager.update(
        ExpedienteRecord,
        { id: expedienteId },
        { documentSupports: supports },
      );
    });
  }

  private lockExpedienteForMutation(
    qr: QueryRunner,
    expedienteId: string,
  ): Promise<ExpedienteRecord> {
    return lockExpedienteForMutation(qr, expedienteId, TenantContext.getOrThrow().tenantId);
  }

  private buildDocumentSupportResponse(
    expedienteId: string,
    personType: string | null | undefined,
    storedValue: unknown,
  ): ExpedienteDocumentSupportResponseDto {
    const supports = this.getNormalizedDocumentSupports(storedValue);
    const definitions = getDocumentDefinitionsByPersonType(personType);
    const items: ExpedienteDocumentItemDto[] = definitions.map((definition) => {
      const versions = supports[definition.key]?.versions ?? [];

      return {
        key: definition.key,
        label: definition.label,
        hint: definition.hint,
        versions: versions.map((version) => ({
          id: version.id,
          fileName: version.fileName,
          mimeType: version.mimeType,
          sizeBytes: version.sizeBytes,
          uploadedAt: version.uploadedAt,
          uploadedBy: version.uploadedByName ?? 'Equipo interno',
          status: version.status,
          note: version.note,
          downloadUrl: `/api/v1/crm/expedientes/${expedienteId}/document-supports/${definition.key}/${version.id}/file`,
        })),
      };
    });

    const currentStatuses = items.map(
      (item) => item.versions[0]?.status ?? DOCUMENT_SUPPORT_STATUS.PENDING,
    );
    const uploadedCount = items.filter((item) => item.versions.length > 0).length;
    const approvedCount = items.filter(
      (item) => item.versions[0]?.status === DOCUMENT_SUPPORT_STATUS.APPROVED,
    ).length;

    const blockStatus =
      approvedCount === items.length && items.length > 0
        ? 'COMPLETO'
        : currentStatuses.some(
              (status) =>
                status === DOCUMENT_SUPPORT_STATUS.OBSERVED ||
                status === DOCUMENT_SUPPORT_STATUS.REJECTED,
            )
          ? 'OBSERVADO'
          : currentStatuses.some(
                (status) =>
                  status === DOCUMENT_SUPPORT_STATUS.UPLOADED ||
                  status === DOCUMENT_SUPPORT_STATUS.APPROVED,
              )
            ? 'EN_REVISION'
            : 'PENDIENTE';

    return {
      personType: personType ?? null,
      items,
      summary: {
        requiredCount: items.length,
        uploadedCount,
        approvedCount,
        blockStatus,
      },
    };
  }

  /**
   * Algunos usuarios de plataforma pueden autenticarse con `sub` no UUID.
   * Las tablas tenant exigen UUID en columnas operativas (`advisor_id`, `checked_by`).
   * Si el actor actual no cumple, degradamos a `createdBy` del expediente para evitar 500.
   */
  private resolvePersistenceActorId(actorUserId: string, fallbackUserId: string): string {
    if (this.isUuid(actorUserId)) {
      return actorUserId;
    }

    if (this.isUuid(fallbackUserId)) {
      return fallbackUserId;
    }

    throw new BadRequestException({
      code: 'INVALID_ACTOR_ID',
      message:
        'No fue posible resolver un identificador válido del actor para persistir la operación.',
    });
  }

  /**
   * `status_changes.changed_by` es UUID obligatorio, pero en flujos híbridos
   * el `sub` del actor puede llegar no UUID. Para no romper guardados de
   * sección, degradamos a `createdBy` del expediente cuando es válido.
   */
  private resolveStatusChangeActorId(actorUserId: string, fallbackUserId: string): string | null {
    if (this.isUuid(actorUserId)) {
      return actorUserId;
    }

    if (this.isUuid(fallbackUserId)) {
      return fallbackUserId;
    }

    return null;
  }

  private isUuid(value: string | null | undefined): boolean {
    if (!value) {
      return false;
    }

    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
  }

  private resolveDisplayName(
    expediente: Pick<ExpedienteRecord, 'fullName' | 'firstName' | 'lastName' | 'companyName'>,
  ): string | null {
    const fullName = expediente.fullName?.trim();
    if (fullName) {
      return fullName;
    }

    const personName = [expediente.firstName, expediente.lastName]
      .map((value) => value?.trim())
      .filter((value): value is string => Boolean(value))
      .join(' ');

    if (personName) {
      return personName;
    }

    return expediente.companyName?.trim() || null;
  }

  private async resolveActorName(schemaName: string, userId: string): Promise<string | null> {
    if (!this.isUuid(userId)) {
      this.logger.warn(
        `No se pudo resolver actor por id no UUID al registrar actividad de expediente: ${userId}`,
      );
      return null;
    }

    const actor = await this.crmActorReadPort.findById(schemaName, userId);
    return actor?.name ?? null;
  }

  private encryptValue(plaintext: string): string {
    return encryptAes256Gcm(plaintext, this.encryptionKey);
  }

  private decryptValue(encrypted: string): string {
    return decryptAes256Gcm(encrypted, this.encryptionKey, this.encryptionKeyPrevious);
  }

  private async syncCompleteness(expedienteId: string, schemaName: string): Promise<void> {
    const completeness = await this.completenessCalculator.calculate(expedienteId);

    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.lockExpedienteForMutation(qr, expedienteId);
      await qr.manager.update(
        ExpedienteRecord,
        { id: expedienteId },
        {
          completenessCommercial: completeness.commercial,
          completenessLegal: completeness.legal,
          completenessTechnical: completeness.technical,
          completenessOperational: completeness.operational,
        },
      );
    });
  }

  private buildProvisioningReadiness(entity: ExpedienteRecord) {
    const hasOperationalStage =
      entity.status === ExpedienteStatus.INSTALACION_AGENDADA ||
      entity.status === ExpedienteStatus.CLIENTE_ACTIVO;

    const isBlockedByConsent = Boolean(entity.dataConsentRevoked);
    const { hasMinimumConsent, isBlockedByLegalStatus } = evaluateLegalConsent(entity);

    return evaluateProvisioningReadiness({
      expedienteStatus: entity.status,
      subscriberStatus:
        entity.status === ExpedienteStatus.CLIENTE_ACTIVO
          ? SubscriberStatus.ACTIVE
          : hasOperationalStage
            ? SubscriberStatus.PROSPECT
            : null,
      hasPartyOrDocument: Boolean(entity.documentNumberEncrypted || entity.fiscalDocument),
      hasInstallationAddress: Boolean(entity.installationAddress || entity.address),
      hasSiteContact: Boolean(entity.siteContactName && entity.siteContactPhoneEncrypted),
      hasCommercialOffer: Boolean(
        entity.interestedPlanId ||
        (entity.additionalProductIds?.length ?? 0) > 0 ||
        (entity.additionalServiceIds?.length ?? 0) > 0,
      ),
      hasTechnologyDefinition: Boolean(
        entity.availableTechnology ||
        (entity.candidateTechnologies?.length ?? 0) > 0 ||
        entity.feasibility ||
        entity.coverageResult,
      ),
      hasTicketReference: Boolean(entity.ticketId),
      hasWorkOrderReference: Boolean(entity.workOrderId),
      hasAssignedTechnician: Boolean(entity.workOrderId),
      hasMinimumConsent,
      isBlocked: isBlockedByConsent || isBlockedByLegalStatus || !hasOperationalStage,
      blockedReason: isBlockedByConsent
        ? 'El consentimiento de datos está revocado para este expediente.'
        : isBlockedByLegalStatus
          ? 'El estado legal del expediente bloquea la preparación para aprovisionamiento.'
          : !hasOperationalStage
            ? 'El expediente aún no está en instalación agendada.'
            : null,
      hasRetryableError: false,
      retryableErrorMessage: null,
    });
  }

  private async emitPipelineEventSafely(
    eventName: string,
    payload:
      | ExpedienteReadyForInstallationEvent
      | ExpedienteInstallationScheduledEvent
      | ExpedienteActivatedEvent
      | ExpedienteDiscardedEvent,
    expedienteId: string,
    resolvedBy?: string,
  ): Promise<boolean> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    let errorCode: string | null = null;
    // El código persistido es genérico; la causa (sin PII) solo va al log para poder diagnosticar.
    let cause = 'el evento no tuvo efecto';
    try {
      await this.eventEmitter.emitAsync(eventName, payload);
      if (!(await this.pipelineEventHasEffect(eventName, expedienteId))) {
        errorCode = 'CONVERSION_FAILED';
      }
    } catch (error) {
      errorCode = this.pipelineErrorCode(error);
      cause = summarizeErrorForLog(error);
    }

    if (errorCode) {
      try {
        await runInTenantSchema(this.dataSource, schemaName, async (qr) =>
          qr.query(
            `INSERT INTO crm_conversion_failures
               (tenant_id, expediente_id, event_name, error_code, attempts, first_failed_at, last_failed_at)
             VALUES ($1, $2, $3, $4, 1, now(), now())
             ON CONFLICT (expediente_id, event_name)
             DO UPDATE SET error_code = $4, attempts = crm_conversion_failures.attempts + 1,
                           last_failed_at = now(), resolved_at = NULL, resolved_by = NULL`,
            [tenantId, expedienteId, eventName, errorCode],
          ),
        );
      } catch {
        this.logger.warn(
          `[PIPELINE_EVENT] Falló emisión ${eventName} para expediente ${expedienteId}; no se pudo persistir el fallo de conversión`,
        );
        return false;
      }
      this.logger.warn(
        `[PIPELINE_EVENT] Falló emisión ${eventName} para expediente ${expedienteId}: ${errorCode} (${cause})`,
      );
      return false;
    }

    try {
      await runInTenantSchema(this.dataSource, schemaName, async (qr) =>
        qr.manager.update(
          CrmConversionFailure,
          { expedienteId, eventName, resolvedAt: IsNull() },
          {
            resolvedAt: new Date(),
            resolvedBy:
              [resolvedBy, payload.actorUserId].find((id) => id && UUID_PATTERN.test(id)) ?? null,
          },
        ),
      );
    } catch {
      this.logger.warn(
        `[PIPELINE_EVENT] Emisión ${eventName} correcta para expediente ${expedienteId}; EVENT_FAILURE_RESOLUTION_FAILED`,
      );
    }
    return true;
  }

  private async pipelineEventHasEffect(eventName: string, expedienteId: string): Promise<boolean> {
    if (eventName === 'crm.expediente.ready-for-installation') {
      return Boolean(await this.subscribersService.findByExpedienteId(expedienteId));
    }

    if (eventName === EXPEDIENTE_ACTIVATED_EVENT) {
      const subscriber = await this.subscribersService.findByExpedienteId(expedienteId);
      return subscriber?.status === SubscriberStatus.ACTIVE;
    }

    return true;
  }

  private pipelineErrorCode(error: unknown): string {
    if (error instanceof HttpException) {
      const response = error.getResponse();
      if (typeof response === 'object' && response !== null && 'code' in response) {
        const code = response.code;
        if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{2,63}$/u.test(code)) {
          return code;
        }
      }
    }

    return 'CONVERSION_FAILED';
  }

  private pipelineEventForStatus(
    status: ExpedienteStatus,
    tenantId: string,
    schemaName: string,
    tenantSlug: string,
    expedienteId: string,
    actorUserId: string,
    reason: string | null,
  ): {
    eventName: string;
    payload:
      | ExpedienteReadyForInstallationEvent
      | ExpedienteInstallationScheduledEvent
      | ExpedienteActivatedEvent
      | ExpedienteDiscardedEvent;
  } | null {
    switch (status) {
      case ExpedienteStatus.LISTO_PARA_INSTALACION:
        return {
          eventName: 'crm.expediente.ready-for-installation',
          payload: new ExpedienteReadyForInstallationEvent(
            tenantId,
            schemaName,
            expedienteId,
            actorUserId,
          ),
        };
      case ExpedienteStatus.INSTALACION_AGENDADA:
        return {
          eventName: 'crm.expediente.installation-scheduled',
          payload: new ExpedienteInstallationScheduledEvent(
            tenantId,
            schemaName,
            tenantSlug,
            expedienteId,
            actorUserId,
          ),
        };
      case ExpedienteStatus.CLIENTE_ACTIVO:
        return {
          eventName: EXPEDIENTE_ACTIVATED_EVENT,
          payload: new ExpedienteActivatedEvent(tenantId, schemaName, expedienteId, actorUserId),
        };
      case ExpedienteStatus.DESCARTADO:
        return {
          eventName: 'crm.expediente.discarded',
          payload: new ExpedienteDiscardedEvent(
            tenantId,
            schemaName,
            expedienteId,
            actorUserId,
            reason,
          ),
        };
      default:
        return null;
    }
  }

  private async persistStatusChangeSafely(params: {
    schemaName: string;
    tenantId: string;
    expedienteId: string;
    fromStatus: ExpedienteStatus;
    toStatus: ExpedienteStatus;
    changedAt: Date;
    changedBy: string | null;
    actorName: string | null;
    reason: string | null;
    contextLabel: 'TRANSITION' | 'REACTIVATE';
  }): Promise<void> {
    if (!params.changedBy) {
      this.logger.warn(
        `[${params.contextLabel}] Se omite status_change para expediente ${params.expedienteId} porque no hay actor UUID persistible.`,
      );
      return;
    }

    const changedBy = params.changedBy;

    try {
      await runInTenantSchema(this.dataSource, params.schemaName, (qr) =>
        this.saveStatusChange(qr, { ...params, changedBy }),
      );
    } catch (error) {
      // No bloquear la operación de negocio por fallos en trazabilidad histórica.
      this.logger.warn(
        `[${params.contextLabel}] Falló persistencia de status_change para expediente ${params.expedienteId}: ${summarizeErrorForLog(error)}`,
      );
    }
  }

  private async saveStatusChange(
    qr: QueryRunner,
    params: {
      tenantId: string;
      expedienteId: string;
      fromStatus: ExpedienteStatus;
      toStatus: ExpedienteStatus;
      changedAt: Date;
      changedBy: string;
      actorName: string | null;
      reason: string | null;
    },
  ): Promise<void> {
    const payload = {
      tenantId: params.tenantId,
      expedienteId: params.expedienteId,
      fromStatus: params.fromStatus,
      toStatus: params.toStatus,
      changedAt: params.changedAt,
      changedBy: params.changedBy,
      actorName: params.actorName,
      reason: params.reason,
    };
    const entity =
      typeof qr.manager.create === 'function' ? qr.manager.create(StatusChange, payload) : payload;
    await qr.manager.save(StatusChange, entity as StatusChange);
  }

  /**
   * Guardas del cierre a CLIENTE_ACTIVO (ADR-027): contacto siempre; datos fiscales solo si el
   * suscriptor aún no está activo, porque protegen su activación (enmienda 2026-12-21, F1).
   */
  private async assertSubscriberReadyForClose(expedienteId: string): Promise<void> {
    const subscriber = await this.subscribersService.findByExpedienteId(expedienteId);
    if (!subscriber || !hasRealContact(subscriber)) {
      throw new UnprocessableEntityException({
        code: 'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED',
        message:
          'No se puede marcar como cliente activo: el suscriptor no tiene teléfono ni correo registrados.',
      });
    }
    if (subscriber.status === SubscriberStatus.ACTIVE) return;
    const { missing } = evaluateSubscriberFiscalCompleteness(subscriber);
    if (missing.length > 0) {
      throw new UnprocessableEntityException({
        code: SUBSCRIBER_FISCAL_DATA_INCOMPLETE,
        message:
          'No se puede marcar como cliente activo: faltan datos fiscales del suscriptor. Complétalos en su ficha.',
        missing,
      });
    }
  }

  /** R6: la visita se cancela en su módulo antes de descartar; CRM no la cancela por su cuenta. */
  private async assertNoActiveInstallationVisit(expedienteId: string): Promise<void> {
    if (await this.hasActiveInstallationVisit(expedienteId)) {
      throw new ConflictException({
        code: 'EXPEDIENTE_DISCARD_VISIT_ACTIVE',
        message:
          'No se puede descartar la oportunidad: tiene una visita de instalación vigente. Cancélala primero en Programación; si la orden de trabajo aún no tiene cita, anúlala en Operaciones.',
      });
    }
  }

  private async hasActiveInstallationVisit(expedienteId: string): Promise<boolean> {
    if (!this.installationVisits) {
      throw new ServiceUnavailableException('La consulta de visitas no está disponible.');
    }
    const { state } = await this.installationVisits.getInstallationVisitState(expedienteId);
    return state === 'ACTIVE';
  }

  private calculatePipelineProgress(completeness: { overall: number }): number {
    return completeness.overall;
  }
}
