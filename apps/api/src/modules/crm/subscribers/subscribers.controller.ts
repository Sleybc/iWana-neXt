import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Headers,
  Inject,
  NotFoundException,
  Optional,
  Param,
  ParseBoolPipe,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ApiBearerAuth,
  ApiBody,
  ApiExcludeEndpoint,
  ApiExtraModels,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import {
  AccessPermissionKey,
  ACTIVATED_SUBSCRIBER_STATUSES,
  SearchSubscribersInput,
  MAX_SUBSCRIBER_SEARCH_LENGTH,
  SearchSubscribersSchema,
  PlatformRole,
  PersonType,
  CustomerSegment,
  DocumentType,
  RUT_RESPONSIBILITIES,
  SubscriberStatus,
  VatTreatment,
  VatResponsibility,
  type PrivacyMark,
  type Subscriber360Response,
  SUBSCRIBER_LOOKUP_IDENTIFIER_KINDS,
  type SubscriberListItem,
  type SubscriberLookupIdentifierKind,
  type SubscriberLookupItem,
  type SubscriberLookupSurface,
  type SubscriberRecord,
  type TransitionStatusPayload,
} from '@iwana/shared';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Permissions } from '../../access-control/decorators/permissions.decorator';
import { ReadScopePermissions } from '../../access-control/decorators/read-scope-permissions.decorator';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import {
  consumePersonalIdentifierLookup,
  PersonalIdentifierLookupLimiter,
} from '../../../common/personal-identifier-lookup-limiter';
import { SkipAudit } from '../../audit/decorators/skip-audit.decorator';
import { ZodBodyValidationPipe } from '../pipes/zod-body-validation.pipe';
import { SubscribersService } from './subscribers.service';
import { evaluateActivationRequirements } from './subscriber-activation-requirements';
import { hasRealContact } from './subscriber-contact.util';
import { evaluateSubscriberFiscalCompleteness } from './subscriber-fiscal-completeness.service';
import { CreateSubscriberDto, CreateSubscriberSchema } from './dto/create-subscriber.dto';
import { UpdateSubscriberDto, UpdateSubscriberSchema } from './dto/update-subscriber.dto';
import { Subscriber } from './entities/subscriber.entity';
import { TransitionSubscriberStatusSchema } from './dto/transition-subscriber-status.dto';
import { CrmListLimitPipe, CrmListPagePipe } from '../pipes/crm-list-pagination.pipe';
import { CrmListPaginationDto } from '../dto/crm-list-pagination.dto';
import { ListMetaDto } from '../../../common/pagination/list-meta.dto';
import { AuditService } from '../../audit/audit.service';
import { IPrivacyMarksReadPort } from '../../privacy/ports/privacy-marks-read.port';
import { AuditAction } from '@iwana/shared';
import {
  maskDocumentNumber,
  nullDeniedFields,
  projectSubscriberForList,
  projectSubscriberNit,
  recordGroupAccess,
  recordGroupAllowed,
  SUBSCRIBER_360_CONTRACT_FIELD_GROUPS,
  SUBSCRIBER_360_EXPEDIENTE_FIELD_GROUPS,
  SUBSCRIBER_RECORD_FIELD_GROUPS,
  subscriberDisplayName,
  type SubscriberProjectionAccess,
} from './subscriber-projection';
import { subscriberNotFound } from './subscribers.service';
import {
  AssignedSubscriberScope,
  SubscriberAccess,
} from './access/subscriber-assigned-scope.interceptor';
import { SubscriberAccessMonitor } from './access/subscriber-access-monitor.service';
import { maskContractFiscalDocument } from '../contracts/contract-read-projection';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { GuardBlockedTitular } from './guards/guard-blocked-titular.decorator';
import { SubscriberLifecycleService } from './subscriber-lifecycle.service';
import { ContractStatus } from '../enums/contract-status.enum';
import { ContractPendingSignatureService } from '../pending-signature/contract-pending-signature.service';
import { SubscriberTagsService } from './tags/subscriber-tags.service';
import type { SubscriberTagChip } from '@iwana/shared';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { TenantAudience } from '../../auth/decorators/audience.decorator';

/** Pocos resultados en la búsqueda por identificador (ADR-120 SR-12). */
export const SUBSCRIBER_LOOKUP_MAX_RESULTS = 5;

/** Criterios de una búsqueda por identificador; se auditan sus nombres, nunca su valor ni HMAC. */
type LookupCriteria = Partial<Record<SubscriberLookupIdentifierKind, string>>;

/**
 * La búsqueda libre parece un identificador personal: un correo o cinco o más dígitos (cédula,
 * NIT o teléfono). Con `lookup` va por el camino de la búsqueda por identificador (SEC-01).
 */
function looksLikePersonalIdentifier(term: string): boolean {
  return term.includes('@') || term.replace(/\D/gu, '').length >= 5;
}

/**
 * Criterios de la búsqueda por identificador que salen de un término libre: el correo, o el
 * documento, el NIT (sin puntos ni dígito de verificación) y el teléfono, cada uno por separado.
 */
function lookupCriteriaFromTerm(term: string): LookupCriteria[] {
  const value = term.trim();
  if (value.includes('@')) return [{ email: value }];
  const unformattedNit = value.replace(/\./gu, '');
  const nit = /^(\d{5,15})-(\d)$/u.exec(unformattedNit)?.[1] ?? unformattedNit;
  return [{ documentNumber: value }, { nit }, { phone: value }];
}

/** Lectura del número de documento: completo con el permiso, enmascarado sin él. */
type DocumentNumberAccess = 'FULL' | 'MASKED';

type SubscriberWithDecryptedFields = Subscriber & {
  documentNumber?: string | null;
  email?: string;
  phone?: string;
  altContactPhone?: string;
  privacyMarks?: PrivacyMark[];
};

const SUBSCRIBER_LIST_ITEM_OPENAPI_SCHEMA: SchemaObject = {
  type: 'object',
  title: 'SubscriberListItem',
  required: [
    'id',
    'tenantId',
    'partyId',
    'userId',
    'privacyRestricted',
    'anonymizedAt',
    'anonymizedRequestId',
    'status',
    'personType',
    'customerSegment',
    'stratum',
    'vatTreatment',
    'taxRegime',
    'vatResponsibility',
    'rutResponsibilities',
    'legalRepresentative',
    'expedienteId',
    'convertedAt',
    'activatedAt',
    'documentType',
    'firstName',
    'lastName',
    'businessName',
    'commercialName',
    'createdAt',
    'updatedAt',
    'contactPending',
    'hasLiveContracts',
    'primaryService',
    'otherLiveServicesCount',
    'documentNumberRestricted',
  ],
  properties: {
    id: { type: 'string', format: 'uuid' },
    tenantId: { type: 'string', format: 'uuid' },
    partyId: { type: 'string', format: 'uuid', nullable: true },
    userId: { type: 'string', format: 'uuid', nullable: true },
    privacyRestricted: { type: 'boolean' },
    anonymizedAt: { type: 'string', format: 'date-time', nullable: true },
    anonymizedRequestId: { type: 'string', format: 'uuid', nullable: true },
    status: { type: 'string', enum: Object.values(SubscriberStatus) },
    personType: { type: 'string', enum: Object.values(PersonType) },
    customerSegment: { type: 'string', enum: Object.values(CustomerSegment) },
    stratum: { type: 'number', nullable: true },
    vatTreatment: {
      type: 'string',
      enum: Object.values(VatTreatment),
      deprecated: true,
    },
    taxRegime: { type: 'string', nullable: true, deprecated: true },
    vatResponsibility: {
      type: 'string',
      enum: Object.values(VatResponsibility),
      nullable: true,
    },
    rutResponsibilities: {
      type: 'array',
      description: 'Obligatorio para personas jurídicas o responsables de IVA.',
      items: { type: 'string', enum: [...RUT_RESPONSIBILITIES] },
    },
    legalRepresentative: {
      type: 'object',
      nullable: true,
      required: ['partyId', 'displayName'],
      properties: {
        partyId: { type: 'string', format: 'uuid' },
        displayName: { type: 'string' },
      },
    },
    expedienteId: { type: 'string', format: 'uuid', nullable: true },
    convertedAt: { type: 'string', format: 'date-time', nullable: true },
    activatedAt: { type: 'string', format: 'date-time', nullable: true },
    documentType: { type: 'string', enum: Object.values(DocumentType), nullable: true },
    firstName: { type: 'string', nullable: true },
    lastName: { type: 'string', nullable: true },
    businessName: { type: 'string', nullable: true },
    commercialName: { type: 'string', nullable: true },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
    contactPending: { type: 'boolean' },
    hasLiveContracts: { type: 'boolean' },
    primaryService: {
      nullable: true,
      type: 'object',
      required: ['contractId', 'planName', 'status', 'city', 'alias'],
      properties: {
        contractId: { type: 'string', format: 'uuid' },
        planName: { type: 'string', nullable: true },
        status: { type: 'string', enum: ['ACTIVE', 'SUSPENDED', 'DRAFT'] },
        city: { type: 'string', nullable: true },
        alias: { type: 'string', nullable: true },
      },
    },
    otherLiveServicesCount: { type: 'integer', minimum: 0 },
    tags: {
      type: 'array',
      description: 'Etiquetas manuales vigentes (ADR-110 D8), por nombre.',
      items: {
        type: 'object',
        required: ['id', 'name', 'color'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          color: { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' },
        },
      },
    },
    privacyMarks: {
      type: 'array',
      items: {
        type: 'string',
        enum: ['RECLAMO_EN_TRAMITE', 'VICTIMA_FALSEDAD_PERSONAL', 'DATOS_BLOQUEADOS'],
      },
    },
    documentNumber: {
      type: 'string',
      nullable: true,
      description:
        'Solo con crm.subscribers.document.list. Sin crm.subscribers.document.read llega enmascarado: últimos 4 visibles, resto «•».',
    },
    documentNumberRestricted: {
      type: 'boolean',
      description: 'true si el lector no tiene crm.subscribers.document.read.',
    },
    nit: {
      type: 'string',
      nullable: true,
      description:
        'Solo con crm.subscribers.document.list; el de persona natural, como el documento.',
    },
    nitVerificationDigit: { type: 'string', nullable: true },
    phone: {
      type: 'string',
      nullable: true,
      description: 'Solo con crm.subscribers.contact.list.',
    },
    altContactPhone: {
      type: 'string',
      nullable: true,
      description: 'Solo con crm.subscribers.contact.list.',
    },
    whatsapp: {
      type: 'string',
      nullable: true,
      description: 'Solo con crm.subscribers.contact.list.',
    },
    email: {
      type: 'string',
      format: 'email',
      nullable: true,
      description: 'Solo con crm.subscribers.contact.email.list.',
    },
    address: {
      type: 'string',
      nullable: true,
      description: 'Solo con crm.subscribers.address.list.',
    },
    neighborhood: {
      type: 'string',
      nullable: true,
      description: 'Solo con crm.subscribers.address.list.',
    },
    city: { type: 'string', nullable: true, description: 'Solo con crm.subscribers.address.list.' },
    department: {
      type: 'string',
      nullable: true,
      description: 'Solo con crm.subscribers.address.list.',
    },
    latitude: { type: 'number', nullable: true, description: 'No sale en el listado (SR-04).' },
    longitude: { type: 'number', nullable: true, description: 'No sale en el listado (SR-04).' },
  },
};

const SUBSCRIBER_LOOKUP_ITEM_OPENAPI_SCHEMA: SchemaObject = {
  type: 'object',
  title: 'SubscriberLookupItem',
  description:
    'Búsqueda por identificador (crm.subscribers.lookup): solo id y nombre visible. Un titular bloqueado o anonimizado no aparece, como uno inexistente.',
  required: ['id', 'displayName'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    displayName: { type: 'string', nullable: true },
  },
  additionalProperties: false,
};

/** 429 de la búsqueda por identificador: contador por hora compartido con el portal (SR-12). */
const SUBSCRIBER_LOOKUP_RATE_LIMITED_OPENAPI_SCHEMA: SchemaObject = {
  type: 'object',
  title: 'SubscriberLookupRateLimited',
  required: ['code', 'message', 'retryAfterSeconds'],
  properties: {
    code: { type: 'string', enum: ['SUBSCRIBER_LOOKUP_RATE_LIMITED'] },
    message: { type: 'string' },
    retryAfterSeconds: { type: 'integer', minimum: 1, maximum: 3600 },
  },
};

/** 503 de la búsqueda por identificador: contador o auditoría no disponibles (falla cerrado). */
const SUBSCRIBER_LOOKUP_UNAVAILABLE_OPENAPI_SCHEMA: SchemaObject = {
  type: 'object',
  title: 'SubscriberLookupUnavailable',
  required: ['code', 'message'],
  properties: {
    code: {
      type: 'string',
      enum: ['RATE_LIMIT_STORE_UNAVAILABLE', 'PRIVACY_AUDIT_UNAVAILABLE'],
    },
    message: { type: 'string' },
  },
};

@ApiTags('crm')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('crm/subscribers')
@TenantAudience()
export class SubscribersController {
  constructor(
    private readonly subscribersService: SubscribersService,
    private readonly auditService: AuditService,
    private readonly subscriberLifecycleService: SubscriberLifecycleService,
    @Inject(IPrivacyMarksReadPort) private readonly privacyMarksReadPort: IPrivacyMarksReadPort,
    @InjectDataSource() private readonly dataSource: DataSource,
    // Opcional: los armados de prueba existentes no lo proveen; en la app lo da
    // ContractPendingSignatureReadModule (ADR-109 D3).
    @Optional() private readonly pendingSignatureService?: ContractPendingSignatureService,
    // Opcional por la misma razón; en la app lo provee este módulo (ADR-110 D8).
    @Optional() private readonly subscriberTagsService?: SubscriberTagsService,
    // Contador compartido con la búsqueda del portal (ADR-120 SR-12); sin él, la búsqueda por
    // identificador falla cerrado.
    @Optional() private readonly lookupLimiter?: PersonalIdentifierLookupLimiter,
    // Aviso detectivo de lectura (SR-13); sin él no hay aviso, nunca bloqueo.
    @Optional() private readonly accessMonitor?: SubscriberAccessMonitor,
  ) {}

  private withTagsAndSignature<T extends { id: string; privacyRestricted?: boolean }>(
    tags: ReadonlyMap<string, SubscriberTagChip[]> | null,
    item: T,
    pending: ReadonlySet<string> | null,
  ): T & { pendingSignature?: boolean; tags?: SubscriberTagChip[] } {
    return this.withTags(this.withPendingSignature(item, pending), tags);
  }

  /** Etiquetas manuales por suscriptor; null si no hay lector o el lector no ve la superficie. */
  private async tagsFor(
    subscribers: ReadonlyArray<{ id: string }>,
    surface = true,
  ): Promise<ReadonlyMap<string, SubscriberTagChip[]> | null> {
    // SR-09: las etiquetas van con la superficie (SR-05); sin ella no se consultan.
    if (!this.subscriberTagsService || !surface) return null;
    return this.subscriberTagsService.tagsFor(subscribers.map((subscriber) => subscriber.id));
  }

  /**
   * Agrega `tags` (opcional en el contrato). Al titular con datos restringidos para el
   * lector no se le muestran: la ficha y la lista lo presentan sin detalle.
   */
  private withTags<T extends { id: string; privacyRestricted?: boolean }>(
    item: T,
    tags: ReadonlyMap<string, SubscriberTagChip[]> | null,
  ): T & { tags?: SubscriberTagChip[] } {
    if (tags === null) return item;
    return { ...item, tags: item.privacyRestricted ? [] : (tags.get(item.id) ?? []) };
  }

  /** Suscriptores con contrato sin firma y servicio activado; null si no hay lector. */
  private async pendingSignatureFor(
    subscribers: ReadonlyArray<{ id: string }>,
  ): Promise<ReadonlySet<string> | null> {
    if (!this.pendingSignatureService) return null;
    return this.pendingSignatureService.subscribersPendingSignature(
      subscribers.map((subscriber) => subscriber.id),
    );
  }

  /** Agrega `pendingSignature` (opcional en el contrato) sin alterar el resto de la proyección. */
  private withPendingSignature<T extends { id: string }>(
    item: T,
    pending: ReadonlySet<string> | null,
  ): T & { pendingSignature?: boolean } {
    if (pending === null) return item;
    return { ...item, pendingSignature: pending.has(item.id) };
  }

  /** Filas del listado proyectadas por permiso, con etiquetas y firma pendiente. */
  private async listItems(
    subscribers: Parameters<typeof projectSubscriberForList>[0][],
    access: SubscriberProjectionAccess,
    withActivationRequirements = false,
  ) {
    const pendingSignature = await this.pendingSignatureFor(subscribers);
    const tags = await this.tagsFor(
      subscribers,
      access.granted.has(AccessPermissionKey.CRM_SUBSCRIBERS_LIST),
    );
    return subscribers.map((subscriber) => {
      const item = this.withTagsAndSignature(
        tags,
        projectSubscriberForList(subscriber, access),
        pendingSignature,
      );
      // Se calcula con la fila ya cargada (sin consulta extra); el titular restringido no la lleva.
      return withActivationRequirements && !item.privacyRestricted && !item.anonymizedAt
        ? { ...item, activationRequirements: evaluateActivationRequirements(subscriber) }
        : item;
    });
  }

  /**
   * POST /crm/subscribers
   * Crear un nuevo suscriptor.
   * Permiso: crm.subscribers.create
   */
  @TenantAudience(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @Post()
  @Permissions(AccessPermissionKey.CRM_SUBSCRIBERS_CREATE)
  // Audit manual limpio en SubscribersService — evita PII en newValue del interceptor (SWEEP-01).
  @SkipAudit()
  @ApiOperation({ summary: 'Crear suscriptor' })
  @ApiResponse({
    status: 409,
    description:
      '`PRIVACY_DATA_BLOCKED`: el documento del titular o del representante legal es de un tercero con datos bloqueados; no se escribe nada.',
  })
  @ApiResponse({
    status: 403,
    description:
      'Sin crm.subscribers.create; `manualOverrideReason` sin crm.subscribers.override; o `SUBSCRIBER_DOCUMENT_WRITE_FORBIDDEN`: documento sin crm.subscribers.document.read.',
  })
  async create(
    @Body(new ZodBodyValidationPipe(CreateSubscriberSchema)) dto: CreateSubscriberDto,
    @CurrentUser() user: JwtPayload,
    @SubscriberAccess() access: SubscriberProjectionAccess,
    @Req() request: Request,
  ) {
    // SR-15 (ADR-120 D7.3): el alta fuera de flujo la decide la clave, no el rol. En plataforma
    // se conserva lo de hoy: solo SYSTEM_ADMIN.
    const isManualOverride = Boolean(dto.manualOverrideReason?.trim());
    const canOverride = access.platform
      ? user.role === PlatformRole.SYSTEM_ADMIN
      : access.granted.has(AccessPermissionKey.CRM_SUBSCRIBERS_OVERRIDE);
    if (isManualOverride && !canOverride) {
      throw new ForbiddenException(
        'La creación manual fuera de flujo automático requiere autorización expresa.',
      );
    }

    const canReadDocument = recordGroupAccess(access).documentFull;
    this.assertDocumentWriteAllowed(dto.documentNumber, canReadDocument);

    const subscriber = await this.subscribersService.create(dto, user.sub, {
      ip: request.ip ?? null,
      userAgent:
        typeof request.headers['user-agent'] === 'string'
          ? request.headers['user-agent'].slice(0, 512)
          : null,
    });
    return { data: this.sanitizeResponse(subscriber, access) };
  }

  /**
   * GET /crm/subscribers
   * Listar suscriptores con filtros y paginación.
   * Permiso: crm.subscribers.list
   */
  @Get()
  @Permissions(AccessPermissionKey.CRM_SUBSCRIBERS_LIST)
  @ApiOperation({
    summary: 'Listar suscriptores con primera activación y filtros',
    description:
      'Los datos personales salen por grupo de campos según los permisos del lector (ADR-120 D4): documento con crm.subscribers.document.list, teléfonos con crm.subscribers.contact.list, correo con crm.subscribers.contact.email.list y dirección con crm.subscribers.address.list.',
  })
  @ApiExtraModels(CrmListPaginationDto, ListMetaDto)
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      required: ['data', 'total', 'meta'],
      properties: {
        data: {
          type: 'array',
          items: SUBSCRIBER_LIST_ITEM_OPENAPI_SCHEMA,
        },
        total: { type: 'integer', minimum: 0 },
        meta: { $ref: getSchemaPath(ListMetaDto) },
      },
    },
  })
  @ApiResponse({ status: 403, description: 'Sin crm.subscribers.list.' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20, maximum: 100 })
  @ApiQuery({ name: 'status', required: false, enum: [...ACTIVATED_SUBSCRIBER_STATUSES] })
  @ApiQuery({ name: 'personType', required: false, enum: PersonType })
  @ApiQuery({ name: 'customerSegment', required: false, enum: CustomerSegment })
  @ApiQuery({ name: 'stratum', required: false, type: Number })
  @ApiQuery({ name: 'sortBy', required: false, type: String })
  @ApiQuery({ name: 'sortDir', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'contactPending', required: false, type: Boolean })
  @ApiQuery({ name: 'fiscalIncomplete', required: false, type: Boolean })
  @ApiQuery({ name: 'withoutLiveServices', required: false, type: Boolean })
  @ApiQuery({ name: 'pendingActivation', required: false, type: Boolean })
  @ApiQuery({ name: 'tagId', required: false, type: String, format: 'uuid' })
  async findAll(
    @CurrentUser() user: JwtPayload,
    @SubscriberAccess() access: SubscriberProjectionAccess,
    @Query('status', new ParseEnumPipe(SubscriberStatus, { optional: true }))
    status?: SubscriberStatus,
    @Query('personType') personType?: PersonType,
    @Query('customerSegment') customerSegment?: CustomerSegment,
    @Query('stratum') stratum?: number,
    @Query('page', CrmListPagePipe) page?: number,
    @Query('limit', CrmListLimitPipe) limit?: number,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: 'asc' | 'desc',
    @Query('contactPending', new ParseBoolPipe({ optional: true })) contactPending?: boolean,
    @Query('fiscalIncomplete', new ParseBoolPipe({ optional: true })) fiscalIncomplete?: boolean,
    @Query('withoutLiveServices', new ParseBoolPipe({ optional: true }))
    withoutLiveServices?: boolean,
    @Query('pendingActivation', new ParseBoolPipe({ optional: true }))
    pendingActivation?: boolean,
    @Query('tagId', new ParseUUIDPipe({ optional: true })) tagId?: string,
  ) {
    const filters = {
      status: status ?? undefined,
      personType: personType ?? undefined,
      customerSegment: customerSegment ?? undefined,
      stratum: stratum ? Number(stratum) : undefined,
      page,
      limit,
      sortBy: sortBy ?? undefined,
      sortDir: sortDir ?? undefined,
      contactPending,
      fiscalIncomplete,
      withoutLiveServices,
      pendingActivation,
      tagId: tagId ?? undefined,
    };

    const result = await this.subscribersService.findAll({
      ...filters,
      canSeeBlocked: access.canSeeBlocked,
    });
    const blockedServed = access.canSeeBlocked
      ? result.data.filter((subscriber) => this.isBlocked(subscriber)).length
      : undefined;

    // ADR-067 §5: registro de acceso masivo a PII — se registran filtros y
    // dimensiones, nunca los datos leídos.
    await this.logListAccess(
      user,
      filters,
      result.meta,
      result.data.length,
      blockedServed,
      this.documentAccess(access),
    );

    return {
      data: await this.listItems(result.data, access, pendingActivation === true),
      total: result.total,
      meta: result.meta,
    };
  }

  /** Conteos globales de las colas operativas, sin PII en la respuesta. */
  @Get('queue-counts')
  @Permissions(AccessPermissionKey.CRM_SUBSCRIBERS_LIST)
  @ApiOperation({ summary: 'Consultar conteos globales de suscriptores con primera activación' })
  @ApiResponse({ status: 403, description: 'Sin crm.subscribers.list.' })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      required: [
        'active',
        'suspended',
        'contactPending',
        'fiscalIncomplete',
        'withoutLiveServices',
        'pendingActivation',
      ],
      properties: {
        active: { type: 'integer', minimum: 0 },
        suspended: { type: 'integer', minimum: 0 },
        contactPending: { type: 'integer', minimum: 0 },
        fiscalIncomplete: { type: 'integer', minimum: 0 },
        withoutLiveServices: { type: 'integer', minimum: 0 },
        pendingActivation: { type: 'integer', minimum: 0 },
      },
    },
  })
  async getQueueCounts() {
    return this.subscribersService.getQueueCounts();
  }

  /**
   * Ruta retirada explícitamente para que `/search` no caiga en el ParseUUIDPipe de `:id`.
   */
  @Get('search')
  @Permissions(AccessPermissionKey.CRM_SUBSCRIBERS_LIST)
  @HttpCode(HttpStatus.NOT_FOUND)
  @ApiExcludeEndpoint()
  async retiredGetSearch(): Promise<never> {
    throw new NotFoundException();
  }

  /**
   * POST /crm/subscribers/search — búsqueda libre del listado o lookup exacto por PII.
   */
  @Post('search')
  @Permissions(AccessPermissionKey.CRM_SUBSCRIBERS_LIST)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Buscar suscriptores',
    description:
      'Con `search`: búsqueda libre del listado por nombre o razón social, con filtros y paginación, y la misma proyección por permisos del listado. Con crm.subscribers.lookup y un término con forma de identificador, las coincidencias por documento, NIT, teléfono o correo van aparte en `identifierMatches` (solo id y nombre visible, auditadas y con el contador por hora compartido con la búsqueda del portal); el listado solo compara el NIT de persona jurídica. Con criterios exactos (documentNumber, nit, email, phone): búsqueda por identificador, que exige crm.subscribers.list y crm.subscribers.lookup, responde solo id y nombre visible de hasta 5 titulares, queda auditada también sin resultados y no admite filtros ni paginación.',
  })
  @ApiExtraModels(ListMetaDto)
  @ApiBody({
    schema: {
      oneOf: [
        {
          type: 'object',
          required: ['search'],
          properties: {
            search: { type: 'string', minLength: 1, maxLength: MAX_SUBSCRIBER_SEARCH_LENGTH },
          },
          additionalProperties: false,
        },
        {
          type: 'object',
          minProperties: 1,
          properties: {
            documentNumber: { type: 'string' },
            nit: { type: 'string' },
            email: { type: 'string', format: 'email' },
            phone: { type: 'string' },
          },
          additionalProperties: false,
        },
      ],
    },
  })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      required: ['data'],
      properties: {
        data: {
          type: 'array',
          items: {
            oneOf: [SUBSCRIBER_LIST_ITEM_OPENAPI_SCHEMA, SUBSCRIBER_LOOKUP_ITEM_OPENAPI_SCHEMA],
          },
        },
        total: { type: 'integer', minimum: 0 },
        meta: { $ref: getSchemaPath(ListMetaDto) },
        identifierMatches: {
          type: 'array',
          maxItems: SUBSCRIBER_LOOKUP_MAX_RESULTS,
          items: SUBSCRIBER_LOOKUP_ITEM_OPENAPI_SCHEMA,
          description:
            'Solo en la búsqueda libre con crm.subscribers.lookup y un término con forma de identificador.',
        },
      },
    },
  })
  @ApiResponse({
    status: 403,
    description: 'Sin crm.subscribers.list, o criterios exactos sin crm.subscribers.lookup.',
  })
  @ApiResponse({
    status: 429,
    description:
      '`SUBSCRIBER_LOOKUP_RATE_LIMITED`: más de 120 búsquedas por identificador en la última hora, sumando las del portal.',
    schema: SUBSCRIBER_LOOKUP_RATE_LIMITED_OPENAPI_SCHEMA,
  })
  @ApiResponse({
    status: 503,
    description:
      '`RATE_LIMIT_STORE_UNAVAILABLE`: el contador por hora no responde; `PRIVACY_AUDIT_UNAVAILABLE`: no se pudo auditar la búsqueda. En ambos casos no se responde ningún resultado.',
    schema: SUBSCRIBER_LOOKUP_UNAVAILABLE_OPENAPI_SCHEMA,
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20, maximum: 100 })
  @ApiQuery({ name: 'status', required: false, enum: [...ACTIVATED_SUBSCRIBER_STATUSES] })
  @ApiQuery({ name: 'personType', required: false, enum: PersonType })
  @ApiQuery({ name: 'customerSegment', required: false, enum: CustomerSegment })
  @ApiQuery({ name: 'stratum', required: false, type: Number })
  @ApiQuery({ name: 'sortBy', required: false, type: String })
  @ApiQuery({ name: 'sortDir', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'contactPending', required: false, type: Boolean })
  @ApiQuery({ name: 'fiscalIncomplete', required: false, type: Boolean })
  @ApiQuery({ name: 'withoutLiveServices', required: false, type: Boolean })
  @ApiQuery({ name: 'pendingActivation', required: false, type: Boolean })
  @ApiQuery({ name: 'tagId', required: false, type: String, format: 'uuid' })
  async search(
    @Body(new ZodBodyValidationPipe(SearchSubscribersSchema)) body: SearchSubscribersInput,
    @CurrentUser() user: JwtPayload,
    @SubscriberAccess() access: SubscriberProjectionAccess,
    @Query('status', new ParseEnumPipe(SubscriberStatus, { optional: true }))
    status?: SubscriberStatus,
    @Query('personType') personType?: PersonType,
    @Query('customerSegment') customerSegment?: CustomerSegment,
    @Query('stratum') stratum?: number,
    @Query('page', CrmListPagePipe) page?: number,
    @Query('limit', CrmListLimitPipe) limit?: number,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: 'asc' | 'desc',
    @Query('contactPending', new ParseBoolPipe({ optional: true })) contactPending?: boolean,
    @Query('fiscalIncomplete', new ParseBoolPipe({ optional: true })) fiscalIncomplete?: boolean,
    @Query('withoutLiveServices', new ParseBoolPipe({ optional: true }))
    withoutLiveServices?: boolean,
    @Query('pendingActivation', new ParseBoolPipe({ optional: true }))
    pendingActivation?: boolean,
    @Query('tagId', new ParseUUIDPipe({ optional: true })) tagId?: string,
  ): Promise<{
    data: Array<SubscriberListItem | SubscriberLookupItem>;
    total?: number;
    meta?: unknown;
    identifierMatches?: SubscriberLookupItem[];
  }> {
    const filters = {
      status: status ?? undefined,
      personType: personType ?? undefined,
      customerSegment: customerSegment ?? undefined,
      stratum: stratum ? Number(stratum) : undefined,
      page,
      limit,
      sortBy: sortBy ?? undefined,
      sortDir: sortDir ?? undefined,
      contactPending,
      fiscalIncomplete,
      withoutLiveServices,
      pendingActivation,
      tagId: tagId ?? undefined,
    };
    const canLookup = access.granted.has(AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP);

    if (body.search !== undefined) {
      // SEC-01: la búsqueda libre nunca compara identificadores en el listado. Con `lookup` y un
      // término con forma de identificador, esas coincidencias van por el camino de la búsqueda
      // exacta: solo id y nombre, en `identifierMatches`.
      const identifierMatches =
        canLookup && looksLikePersonalIdentifier(body.search)
          ? await this.lookup(
              lookupCriteriaFromTerm(body.search),
              user,
              access,
              'crm.subscribers.search.text',
            )
          : undefined;
      const result = await this.subscribersService.findAll({
        ...filters,
        search: body.search,
        matchIdentifiers: false,
        excludeBlocked: !access.canSeeBlocked,
        canSeeBlocked: access.canSeeBlocked,
      });
      await this.logListAccess(
        user,
        { ...filters, searchApplied: true, exactCriteriaApplied: false },
        result.meta,
        result.data.length,
        access.canSeeBlocked
          ? result.data.filter((subscriber) => this.isBlocked(subscriber)).length
          : undefined,
        this.documentAccess(access),
      );
      return {
        data: await this.listItems(result.data, access, pendingActivation === true),
        total: result.total,
        meta: result.meta,
        ...(identifierMatches ? { identifierMatches } : {}),
      };
    }

    if (Object.values(filters).some((value) => value !== undefined)) {
      throw new BadRequestException(
        'Los filtros y la paginación solo se admiten con búsqueda libre de listado.',
      );
    }
    const criteria: LookupCriteria = {};
    for (const kind of SUBSCRIBER_LOOKUP_IDENTIFIER_KINDS) {
      const value = body[kind];
      if (value !== undefined) criteria[kind] = value;
    }
    return { data: await this.lookup([criteria], user, access, 'crm.subscribers.search') };
  }

  /**
   * Búsqueda por identificador (RF-ACC-33, SR-12), única para el modo exacto y para el término
   * libre con forma de identificador (SEC-01): exige `lookup`, consume el contador por hora
   * compartido con el portal, responde solo id y nombre visible de hasta 5 titulares y se audita
   * también sin resultados, sin el término ni su HMAC; si la auditoría no se escribe, 503
   * (SEC-03). Cada criterio se busca por separado y se unen. Un titular bloqueado o anonimizado no
   * aparece, para cualquier lector: responde igual que uno inexistente.
   */
  private async lookup(
    criteria: readonly LookupCriteria[],
    user: JwtPayload,
    access: SubscriberProjectionAccess,
    surface: SubscriberLookupSurface,
  ): Promise<SubscriberLookupItem[]> {
    if (!access.granted.has(AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'No tienes autorización para buscar por documento, teléfono o correo.',
      });
    }
    await this.consumeLookup(user);
    const found = new Map<string, Awaited<ReturnType<SubscribersService['search']>>[number]>();
    for (const criterion of criteria) {
      const results = await this.subscribersService.search({
        ...criterion,
        excludeBlocked: true,
        canSeeBlocked: false,
      });
      for (const subscriber of results) {
        if (!subscriber.anonymizedAt && !found.has(subscriber.id)) {
          found.set(subscriber.id, subscriber);
        }
      }
    }
    const visible = [...found.values()].slice(0, SUBSCRIBER_LOOKUP_MAX_RESULTS);
    const identifierKinds = SUBSCRIBER_LOOKUP_IDENTIFIER_KINDS.filter((kind) =>
      criteria.some((criterion) => criterion[kind] !== undefined),
    );
    await this.logProtectedAccess({
      action: AuditAction.LIST_ACCESS,
      entityType: 'SubscriberLookup',
      entityId: 'N/A',
      userId: user.sub,
      newValue: {
        role: user.role,
        surface,
        identifierKinds,
        resultCount: visible.length,
        subscriberIds: visible.map((subscriber) => subscriber.id),
      },
    });
    await this.accessMonitor?.lookup(user.sub);
    return visible.map((subscriber) => ({
      id: subscriber.id,
      displayName: subscriberDisplayName(subscriber),
    }));
  }

  /** Contador por hora de búsquedas por identificador, compartido con el portal (SR-12). */
  private async consumeLookup(user: JwtPayload): Promise<void> {
    const { tenantId } = TenantContext.getOrThrow();
    await consumePersonalIdentifierLookup(this.lookupLimiter, tenantId, user.sub);
  }

  /**
   * GET /crm/subscribers/:id
   * Obtener suscriptor por ID con PII descifrado.
   * Permiso: crm.subscribers.read o crm.subscribers.read_assigned
   */
  @Get(':id')
  @ReadScopePermissions({
    all: AccessPermissionKey.CRM_SUBSCRIBERS_READ,
    assigned: AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
  })
  @AssignedSubscriberScope({
    param: 'id',
    notFound: subscriberNotFound,
    projectsGroups: true,
    resource: 'Subscriber',
  })
  @ApiOperation({
    summary: 'Obtener suscriptor por ID',
    description:
      'Con crm.subscribers.read_assigned solo los suscriptores con OT o visita activa del usuario. Los grupos de contacto, dirección y datos complementarios salen con su permiso (ADR-120 D4).',
  })
  @ApiResponse({
    status: 403,
    description: 'Sin crm.subscribers.read ni crm.subscribers.read_assigned.',
  })
  @ApiResponse({
    status: 404,
    description:
      'Suscriptor inexistente, o sin asignación con crm.subscribers.read_assigned (misma respuesta).',
  })
  async findById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @SubscriberAccess() access: SubscriberProjectionAccess,
  ): Promise<{ data: SubscriberRecord }> {
    const subscriber = await this.subscribersService.findById(id, access.canSeeBlocked);
    const privacyMarks = await this.getPrivacyMarks(subscriber.partyId);
    const enrichedSubscriber = { ...subscriber, privacyMarks };
    await this.auditRecordAccess(
      id,
      user,
      this.isBlocked(enrichedSubscriber),
      this.blockedGrant(access),
      this.documentAccess(access),
    );
    const pendingSignature = await this.pendingSignatureFor([subscriber]);
    const tags = await this.tagsFor([subscriber], recordGroupAccess(access).surface);
    return {
      data: this.withTagsAndSignature(
        tags,
        this.sanitizeResponse(enrichedSubscriber, access, privacyMarks),
        pendingSignature,
      ),
    };
  }

  /**
   * PATCH /crm/subscribers/:id
   * Actualizar suscriptor. Recalcula IVA si cambia personType o stratum.
   * Permiso: crm.subscribers.create
   */
  @Patch(':id')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_SUBSCRIBERS_CREATE)
  @SkipAudit()
  @ApiOperation({ summary: 'Actualizar suscriptor' })
  @ApiResponse({
    status: 409,
    description:
      '`PRIVACY_DATA_BLOCKED`: el suscriptor, o el representante legal indicado, tiene datos bloqueados; no se escribe nada.',
  })
  @ApiResponse({
    status: 403,
    description:
      'Sin crm.subscribers.create; `documentNumber` sin crm.subscribers.document.read (`SUBSCRIBER_DOCUMENT_WRITE_FORBIDDEN`); o cambio de segmento con contratos abiertos sin crm.contracts.manage (`SUBSCRIBER_SEGMENT_REQUIRES_CONTRACTS_MANAGE`).',
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBodyValidationPipe(UpdateSubscriberSchema)) dto: UpdateSubscriberDto,
    @CurrentUser() user: JwtPayload,
    @SubscriberAccess() access: SubscriberProjectionAccess,
  ) {
    const canReadDocument = recordGroupAccess(access).documentFull;
    this.assertDocumentWriteAllowed(dto.documentNumber, canReadDocument);
    const subscriber = await this.subscribersService.update(id, dto, user.sub, {
      canWriteDocument: canReadDocument,
      canManageContracts: this.canManageContracts(user, access),
    });
    const privacyMarks = await this.getPrivacyMarks(subscriber.partyId);
    return { data: this.sanitizeResponse(subscriber, access, privacyMarks) };
  }

  /**
   * PATCH /crm/subscribers/:id/section/:section
   * Guardado parcial por sección para la vista 360°.
   */
  @TenantAudience(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @Patch(':id/section/:section')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_SUBSCRIBERS_CREATE)
  @SkipAudit()
  @ApiOperation({
    summary: 'Actualizar sección del subscriber',
    description:
      'Con token de plataforma (SYSTEM_ADMIN, IWANA_SUPPORT) el documento sale completo solo si `documentNumber` venía en el cuerpo de esta petición, y la lectura queda registrada como RECORD_ACCESS con `documentNumberAccess`.',
  })
  @ApiResponse({ status: 400, description: 'Cuerpo vacío (`VALIDATION_ERROR`).' })
  @ApiResponse({
    status: 403,
    description:
      'Sin crm.subscribers.create; `documentNumber` sin crm.subscribers.document.read (`SUBSCRIBER_DOCUMENT_WRITE_FORBIDDEN`); o cambio de segmento con contratos abiertos sin crm.contracts.manage (`SUBSCRIBER_SEGMENT_REQUIRES_CONTRACTS_MANAGE`).',
  })
  async updateSection(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('section') section: string,
    @Body() payload: Record<string, unknown>,
    @CurrentUser() user: JwtPayload,
    @SubscriberAccess() access: SubscriberProjectionAccess,
  ) {
    if (
      payload === null ||
      typeof payload !== 'object' ||
      Array.isArray(payload) ||
      Object.keys(payload).length === 0
    ) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'La sección no trae campos para guardar.',
      });
    }
    const writesDocument = 'documentNumber' in payload;
    const canReadDocument = recordGroupAccess(access).documentFull;
    if (writesDocument) {
      this.assertDocumentWriteAllowed(payload['documentNumber'], canReadDocument);
    }
    const updated = await this.subscribersService.updateSection(id, section, payload, user.sub, {
      canWriteDocument: canReadDocument,
      canManageContracts: this.canManageContracts(user, access),
    });
    const privacyMarks = await this.getPrivacyMarks(updated.partyId);
    // SEC-02: la plataforma ve el documento completo solo si lo escribió en esta petición, y la
    // lectura queda registrada con su nivel de documento.
    const responseAccess: SubscriberProjectionAccess =
      access.platform && !writesDocument ? { ...access, platformDocumentMasked: true } : access;
    if (access.platform) {
      await this.auditRecordAccess(id, user, false, undefined, this.documentAccess(responseAccess));
    }
    return { data: this.sanitizeResponse(updated, responseAccess, privacyMarks) };
  }

  /**
   * DELETE /crm/subscribers/:id
   * Soft delete de suscriptor.
   * Permiso: crm.subscribers.delete
   */
  @Delete(':id')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_SUBSCRIBERS_DELETE)
  @SkipAudit()
  @ApiOperation({ summary: 'Eliminar suscriptor (soft delete)' })
  @ApiResponse({ status: 403, description: 'Sin crm.subscribers.delete.' })
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: JwtPayload) {
    await this.subscribersService.remove(id, user.sub);
    return { data: { id, deleted: true } };
  }

  /**
   * PATCH /crm/subscribers/:id/status
   * Transición de estado del suscriptor.
   * Permiso: crm.subscribers.status.manage
   */
  @Patch(':id/status')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_SUBSCRIBERS_STATUS_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Transición de estado del suscriptor' })
  @ApiResponse({ status: 403, description: 'Sin crm.subscribers.status.manage.' })
  @ApiBody({
    schema: {
      oneOf: [
        {
          type: 'object',
          additionalProperties: false,
          required: ['targetStatus', 'reasonCode'],
          properties: {
            targetStatus: { type: 'string', enum: [SubscriberStatus.CANCELLED] },
            reasonCode: {
              type: 'string',
              enum: [
                'SOLICITUD_TITULAR',
                'MORA_PROLONGADA',
                'TRASLADO_SIN_COBERTURA',
                'USO_INDEBIDO',
                'DUPLICADO',
              ],
            },
            note: { type: 'string', maxLength: 500 },
          },
        },
        {
          type: 'object',
          additionalProperties: false,
          required: ['targetStatus'],
          properties: {
            targetStatus: {
              type: 'string',
              enum: [
                SubscriberStatus.LEAD,
                SubscriberStatus.PROSPECT,
                SubscriberStatus.ACTIVE,
                SubscriberStatus.SUSPENDED,
              ],
            },
            reason: { type: 'string', maxLength: 255 },
          },
        },
      ],
    },
  })
  async transitionStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBodyValidationPipe(TransitionSubscriberStatusSchema))
    dto: TransitionStatusPayload,
    @CurrentUser() user: JwtPayload,
    @SubscriberAccess() access: SubscriberProjectionAccess,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    let subscriber: Subscriber;
    if (
      dto.targetStatus === SubscriberStatus.ACTIVE ||
      dto.targetStatus === SubscriberStatus.SUSPENDED
    ) {
      throw new ConflictException({
        code: 'SUBSCRIBER_STATUS_DERIVED',
        message:
          'El estado se deriva de los servicios. Usa la acción de ciclo de vida correspondiente.',
      });
    }
    if (dto.targetStatus === SubscriberStatus.CANCELLED) {
      await this.subscriberLifecycleService.cancelSubscriber(id, dto, user.sub, idempotencyKey);
      subscriber = await this.subscribersService.findById(id, access.canSeeBlocked);
    } else {
      subscriber = await this.subscribersService.transitionStatus(
        id,
        dto.targetStatus,
        dto.reason ?? null,
        user.sub,
      );
    }
    const privacyMarks = await this.getPrivacyMarks(subscriber.partyId);
    const blocked = this.isBlocked({ ...subscriber, privacyMarks });
    if (blocked) {
      await this.auditRecordAccess(
        id,
        user,
        true,
        this.blockedGrant(access),
        this.documentAccess(access),
      );
    }
    return { data: this.sanitizeResponse(subscriber, access, privacyMarks) };
  }

  @Get(':id/lifecycle-changes')
  @Permissions(AccessPermissionKey.CRM_SUBSCRIBERS_LIFECYCLE_READ)
  @ApiOperation({ summary: 'Consultar el historial de cambios de ciclo de vida' })
  @ApiResponse({
    status: 403,
    description:
      'Sin crm.subscribers.lifecycle.read, o titular con datos bloqueados sin permiso para verlos (`BLOCKED_DATA_READ_FORBIDDEN`). La nota de cancelación sale solo con crm.subscribers.lifecycle.note.read.',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, minimum: 1, maximum: 100 })
  async lifecycleChanges(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @SubscriberAccess() access: SubscriberProjectionAccess,
    @Query('page', CrmListPagePipe) page?: number,
    @Query('limit', CrmListLimitPipe) limit?: number,
  ) {
    const subscriber = await this.subscribersService.findById(id, access.canSeeBlocked);
    const privacyMarks = await this.getPrivacyMarks(subscriber.partyId);
    const blocked = this.isBlocked({ ...subscriber, privacyMarks });
    await this.auditRecordAccess(id, user, blocked, this.blockedGrant(access));
    if (blocked && !access.canSeeBlocked) {
      throw new ForbiddenException({
        code: 'BLOCKED_DATA_READ_FORBIDDEN',
        message: 'No tiene permiso para consultar el historial de un titular con datos bloqueados.',
      });
    }
    const canReadNote =
      access.granted.has(AccessPermissionKey.CRM_SUBSCRIBERS_LIFECYCLE_NOTE_READ) &&
      (!blocked || access.canSeeBlocked);
    return {
      ...(await this.subscriberLifecycleService.listHistory(id, {
        ...(page !== undefined ? { page } : {}),
        ...(limit !== undefined ? { limit } : {}),
        canReadNote,
      })),
    };
  }

  /**
   * GET /crm/subscribers/:id/360
   * Ficha 360° del suscriptor (datos + contacts + contracts + habeas data).
   * Permiso: crm.subscribers.read o crm.subscribers.read_assigned
   */
  @Get(':id/360')
  @ReadScopePermissions({
    all: AccessPermissionKey.CRM_SUBSCRIBERS_READ,
    assigned: AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
  })
  @AssignedSubscriberScope({
    param: 'id',
    notFound: subscriberNotFound,
    projectsGroups: true,
    resource: 'Subscriber',
  })
  @ApiOperation({
    summary: 'Ficha 360° del suscriptor',
    description:
      'Mismo alcance y grupos que la ficha; también en los contratos y el resumen del expediente incrustados (dirección de instalación y fiscal con el grupo Dirección, notas comerciales con Datos complementarios).',
  })
  @ApiResponse({
    status: 403,
    description: 'Sin crm.subscribers.read ni crm.subscribers.read_assigned.',
  })
  @ApiResponse({
    status: 404,
    description:
      'Suscriptor inexistente, o sin asignación con crm.subscribers.read_assigned (misma respuesta).',
  })
  async get360View(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @SubscriberAccess() access: SubscriberProjectionAccess,
  ): Promise<{ data: Subscriber360Response }> {
    const view360 = await this.subscribersService.get360View(id, access.canSeeBlocked);
    const privacyMarks = view360.privacyMarks ?? [];
    const enrichedSubscriber = { ...view360.subscriber, privacyMarks };
    const blocked = this.isBlocked(enrichedSubscriber);
    await this.auditRecordAccess(
      id,
      user,
      blocked,
      this.blockedGrant(access),
      this.documentAccess(access),
    );
    const groups = recordGroupAccess(access);
    const allowed = recordGroupAllowed(groups);
    const privacyRestricted = blocked && !access.canSeeBlocked;
    const hasLiveContracts = view360.contracts.some(
      ({ status }) => status === ContractStatus.ACTIVE || status === ContractStatus.SUSPENDED,
    );
    const subscriberResponse = this.sanitizeResponse(enrichedSubscriber, access, privacyMarks);
    subscriberResponse.hasLiveContracts = hasLiveContracts;
    const canReadPrivacy = access.granted.has(AccessPermissionKey.PRIVACY_READ);
    const response: Subscriber360Response = {
      ...view360,
      privacyDetailsRestricted: !canReadPrivacy,
      habeasData: canReadPrivacy ? view360.habeasData : [],
      arcoRequests: canReadPrivacy ? view360.arcoRequests : [],
      // La ficha lee esta vista: sin el campo, la insignia «Pendiente de firma» no aparece (CA-5).
      subscriber: this.withTagsAndSignature(
        await this.tagsFor([view360.subscriber], groups.surface),
        subscriberResponse,
        await this.pendingSignatureFor([view360.subscriber]),
      ),
      // SR-08: contratos incrustados con los mismos grupos que la ficha.
      contracts: view360.contracts.map((contract) =>
        nullDeniedFields(
          { ...maskContractFiscalDocument(contract, groups.documentFull) },
          SUBSCRIBER_360_CONTRACT_FIELD_GROUPS,
          allowed,
        ),
      ),
      expedienteSummary: privacyRestricted
        ? this.redactExpedienteSummary(view360.expedienteSummary)
        : view360.expedienteSummary &&
          nullDeniedFields(
            { ...view360.expedienteSummary },
            SUBSCRIBER_360_EXPEDIENTE_FIELD_GROUPS,
            allowed,
          ),
    };
    return { data: response };
  }

  private async logListAccess(
    user: JwtPayload,
    filters: Record<string, unknown>,
    meta: { page?: number | null; limit?: number | null; total?: number | null } | null,
    totalServed: number,
    blockedServed?: number,
    documentNumberAccess?: DocumentNumberAccess,
  ): Promise<void> {
    const { searchApplied, exactCriteriaApplied, ...nonPersonalFilters } = filters;
    const entry: Parameters<AuditService['log']>[0] = {
      action: AuditAction.LIST_ACCESS,
      entityType: 'SubscriberList',
      entityId: 'N/A',
      userId: user.sub,
      newValue: {
        role: user.role,
        ...(documentNumberAccess ? { documentNumberAccess } : {}),
        filters: {
          ...nonPersonalFilters,
          search: searchApplied ? '(aplicado)' : null,
          exactCriteria: exactCriteriaApplied ? '(aplicado)' : null,
        },
        pagination: meta
          ? {
              page: meta.page ?? null,
              limit: meta.limit ?? null,
              totalServed,
              totalAvailable: meta.total ?? null,
              ...(blockedServed !== undefined ? { blockedServed } : {}),
            }
          : { totalServed, ...(blockedServed !== undefined ? { blockedServed } : {}) },
      },
    };
    // SR-13: segundo aviso, por filas servidas; nunca bloquea.
    await this.accessMonitor?.listRows(user.sub, totalServed);
    if (blockedServed !== undefined && blockedServed > 0) {
      await this.logProtectedAccess(entry);
      return;
    }
    await this.auditService.log(entry);
  }

  private async auditRecordAccess(
    id: string,
    user: JwtPayload,
    blocked: boolean,
    grantedBy?: 'PRIVACY_READ' | 'CRM_BLOCKED_DATA_READ',
    documentNumberAccess?: DocumentNumberAccess,
  ): Promise<void> {
    const entry: Parameters<AuditService['log']>[0] = {
      action: AuditAction.RECORD_ACCESS,
      entityType: 'Subscriber',
      entityId: id,
      userId: user.sub,
      newValue: {
        role: user.role,
        ...(documentNumberAccess ? { documentNumberAccess } : {}),
        ...(blocked && grantedBy ? { privacyMark: 'DATOS_BLOQUEADOS', grantedBy } : {}),
      },
    };
    // SR-13: umbral de suscriptores distintos por actor y hora; nunca bloquea.
    await this.accessMonitor?.recordAccess(user.sub, id);
    if (blocked && grantedBy) {
      await this.logProtectedAccess(entry);
      return;
    }
    await this.auditService.log(entry);
  }

  /**
   * Auditoría obligatoria en su propia transacción: si no se escribe, 503 y la lectura no sale
   * (titulares bloqueados y búsqueda por identificador, SEC-03).
   */
  private async logProtectedAccess(entry: Parameters<AuditService['log']>[0]): Promise<void> {
    try {
      const { schemaName } = TenantContext.getOrThrow();
      await runInTenantSchema(this.dataSource, schemaName, (queryRunner) =>
        this.auditService.logWithin(entry, queryRunner.manager),
      );
    } catch {
      throw new ServiceUnavailableException({
        code: 'PRIVACY_AUDIT_UNAVAILABLE',
        message: 'No se pudo registrar el acceso a los datos protegidos.',
      });
    }
  }

  /** Con qué permiso el lector ve titulares bloqueados (auditoría); el de privacidad primero. */
  private blockedGrant(
    access: SubscriberProjectionAccess,
  ): 'PRIVACY_READ' | 'CRM_BLOCKED_DATA_READ' | undefined {
    if (access.granted.has(AccessPermissionKey.PRIVACY_READ)) return 'PRIVACY_READ';
    if (access.granted.has(AccessPermissionKey.CRM_BLOCKED_DATA_READ)) {
      return 'CRM_BLOCKED_DATA_READ';
    }
    return undefined;
  }

  /**
   * Como las mutaciones de contrato (N-1b): en plataforma solo SYSTEM_ADMIN; en empresa, la clave
   * `crm.contracts.manage`.
   */
  private canManageContracts(user: JwtPayload, access: SubscriberProjectionAccess): boolean {
    return user.type === 'platform'
      ? user.role === PlatformRole.SYSTEM_ADMIN
      : access.granted.has(AccessPermissionKey.CRM_CONTRACTS_MANAGE);
  }

  /** Registrar o cambiar el número de documento exige `crm.subscribers.document.read`. */
  private assertDocumentWriteAllowed(value: unknown, canReadDocument: boolean): void {
    if (value === undefined || canReadDocument) return;
    throw new ForbiddenException({
      code: 'SUBSCRIBER_DOCUMENT_WRITE_FORBIDDEN',
      message: 'No tienes autorización para registrar o cambiar el número de documento.',
    });
  }

  private documentAccess(access: SubscriberProjectionAccess): DocumentNumberAccess {
    return recordGroupAccess(access).documentFull ? 'FULL' : 'MASKED';
  }

  private async getPrivacyMarks(partyId: string | null): Promise<PrivacyMark[]> {
    if (!partyId) return [];
    const marksByParty = await this.privacyMarksReadPort.activeMarks([partyId]);
    return marksByParty[partyId] ?? [];
  }

  private isBlocked(subscriber: SubscriberWithDecryptedFields): boolean {
    return !subscriber.anonymizedAt && (subscriber.privacyMarks ?? []).includes('DATOS_BLOQUEADOS');
  }

  private redactExpedienteSummary(
    summary: Subscriber360Response['expedienteSummary'],
  ): Subscriber360Response['expedienteSummary'] {
    if (!summary) return null;
    return {
      id: summary.id,
      fullName: null,
      status: summary.status,
      source: summary.source,
      createdAt: summary.createdAt,
      statusChangedAt: summary.statusChangedAt,
      paymentMethod: null,
      billingCycle: null,
      fiscalName: null,
      interestedPlanId: null,
      additionalProductIds: null,
      additionalServiceIds: null,
      commercialNotes: null,
    };
  }

  private toIsoOrNull(value: Date | string | null | undefined): string | null {
    if (value == null) return null;
    return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
  }

  private toDateOnlyOrNull(value: Date | string | null | undefined): string | null {
    if (value == null) return null;
    if (typeof value === 'string') return value;

    const year = value.getUTCFullYear().toString().padStart(4, '0');
    const month = (value.getUTCMonth() + 1).toString().padStart(2, '0');
    const day = value.getUTCDate().toString().padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /**
   * Proyección de la ficha por grupos de campos (ADR-120 D4, SR-08): elimina los campos cifrados
   * internos, expone los descifrados y deja en null los grupos sin permiso. El documento sale
   * enmascarado con la superficie y completo solo con `crm.subscribers.document.read`.
   */
  private sanitizeResponse(
    subscriber: SubscriberWithDecryptedFields,
    access: SubscriberProjectionAccess,
    privacyMarks: PrivacyMark[] = subscriber.privacyMarks ?? [],
  ): SubscriberRecord {
    const groups = recordGroupAccess(access);
    const canReadDocument = groups.documentFull;
    const anonymizedAt = this.toIsoOrNull(subscriber.anonymizedAt);
    const privacyRestricted =
      anonymizedAt === null && privacyMarks.includes('DATOS_BLOQUEADOS') && !access.canSeeBlocked;
    const result: SubscriberRecord = {
      id: subscriber.id,
      tenantId: subscriber.tenantId,
      partyId: subscriber.partyId,
      userId: subscriber.userId,
      personType: subscriber.personType,
      customerSegment: subscriber.customerSegment,
      documentType: subscriber.documentType,
      contactPending: !hasRealContact(subscriber),
      firstName: subscriber.firstName,
      lastName: subscriber.lastName,
      stratum: subscriber.stratum,
      birthDate: this.toDateOnlyOrNull(subscriber.birthDate),
      ...projectSubscriberNit(subscriber, canReadDocument),
      businessName: subscriber.businessName,
      commercialName: subscriber.commercialName,
      legalRepresentative:
        subscriber.legalRepresentativePartyId && subscriber.legalRepresentativeDisplayName
          ? {
              partyId: subscriber.legalRepresentativePartyId,
              displayName: subscriber.legalRepresentativeDisplayName,
            }
          : null,
      altContactName: subscriber.altContactName,
      whatsapp: subscriber.whatsapp,
      vatTreatment: subscriber.vatTreatment,
      vatResponsibility: subscriber.vatResponsibility,
      rutResponsibilities: subscriber.rutResponsibilities ?? [],
      fiscalCompleteness: evaluateSubscriberFiscalCompleteness(subscriber),
      taxRegime: subscriber.taxRegime,
      address: subscriber.address,
      neighborhood: subscriber.neighborhood,
      city: subscriber.city,
      department: subscriber.department,
      postalCode: subscriber.postalCode,
      latitude: subscriber.latitude,
      longitude: subscriber.longitude,
      coverageNodeId: subscriber.coverageNodeId,
      expedienteId: subscriber.expedienteId,
      convertedAt: this.toIsoOrNull(subscriber.convertedAt),
      activatedAt: this.toIsoOrNull(subscriber.activatedAt),
      manualOverrideReason: subscriber.manualOverrideReason,
      status: subscriber.status,
      externalId: subscriber.externalId,
      createdBy: subscriber.createdBy,
      createdAt: subscriber.createdAt.toISOString(),
      updatedAt: subscriber.updatedAt.toISOString(),
      deletedAt: this.toIsoOrNull(subscriber.deletedAt),
      privacyMarks,
      privacyRestricted,
      anonymizedAt,
      anonymizedRequestId: subscriber.anonymizedRequestId ?? null,
      documentNumberRestricted: !canReadDocument,
    };

    // Campos descifrados (si existen en el objeto)
    if ('documentNumber' in subscriber) {
      result.documentNumber = canReadDocument
        ? subscriber.documentNumber
        : maskDocumentNumber(subscriber.documentNumber);
    }
    if ('email' in subscriber) result.email = subscriber.email;
    if ('phone' in subscriber) result.phone = subscriber.phone;
    if ('altContactPhone' in subscriber) result.altContactPhone = subscriber.altContactPhone;
    // Fase 2, D-F2: aviso «No se pudo crear el contrato: falta X» (solo códigos).
    if ('contractAutoCreationIssue' in subscriber) {
      result.contractAutoCreationIssue = subscriber.contractAutoCreationIssue ?? null;
    }

    if (privacyRestricted || anonymizedAt !== null) {
      const allowed = new Set([
        'id',
        'tenantId',
        'partyId',
        'userId',
        'personType',
        'customerSegment',
        'documentType',
        'status',
        'vatTreatment',
        'taxRegime',
        'expedienteId',
        'convertedAt',
        'activatedAt',
        'createdAt',
        'updatedAt',
        'privacyMarks',
        'privacyRestricted',
        'anonymizedAt',
        'anonymizedRequestId',
        'contactPending',
        'vatResponsibility',
        'rutResponsibilities',
        'fiscalCompleteness',
        'documentNumberRestricted',
      ]);
      for (const key of Object.keys(result)) {
        if (!allowed.has(key)) Object.assign(result, { [key]: null });
      }
      result.contactPending = false;
      result.documentNumber = null;
      result.email = null;
      result.phone = null;
      result.altContactPhone = null;
      return result;
    }

    // SR-08/SR-09: cada grupo sin permiso queda en null; sin permisos en el request, la mínima.
    return nullDeniedFields(result, SUBSCRIBER_RECORD_FIELD_GROUPS, recordGroupAllowed(groups));
  }
}
