import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { extname } from 'node:path';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiExtraModels,
  ApiParam,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import {
  AccessPermissionKey,
  AuditAction,
  PlatformRole,
  ExpedienteStatus,
  type PrivacyMark,
  type SubscriberLookupIdentifierKind,
  type SubscriberLookupSurface,
  EXPEDIENTE_LIST_SORT_FIELDS,
  EXPEDIENTE_LIST_SORT_ORDERS,
  type ExpedienteListSortField,
  type ExpedienteListSortOrder,
} from '@iwana/shared';
import { Request, Response } from 'express';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Permissions } from '../../access-control/decorators/permissions.decorator';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { RequestPermissions } from '../../access-control/decorators/request-permissions.decorator';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { SkipAudit } from '../../audit/decorators/skip-audit.decorator';
import { AuditService } from '../../audit/audit.service';
import { ZodBodyValidationPipe } from '../pipes/zod-body-validation.pipe';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { CrmListPaginationDto } from '../dto/crm-list-pagination.dto';
import { CrmListLimitPipe, CrmListPagePipe } from '../pipes/crm-list-pagination.pipe';
import {
  CLOSE_EXCEPTION_FORBIDDEN_MESSAGE,
  EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN,
  ExpedienteService,
} from './expediente.service';
import { StatusTransitionService } from './status-transition.service';
import { CompletenessCalculator } from './completeness-calculator.service';
import { PipelineRecommendationService } from './pipeline-recommendation.service';
import { ExpedienteDetailBootstrapService } from './expediente-detail-bootstrap.service';
import { ExpedienteActivationRetryService } from './expediente-activation-retry.service';
import { IDENTITY_DOCUMENT_SUPPORT_KEYS } from './document-support.types';
import {
  canReadSupportDocuments,
  projectDocumentSupportsForRead,
  reduceDocumentSupportsToStatus,
} from './document-support-projection';
import { ExpedienteDetailBootstrapResponseDto } from './dto/expediente-detail-bootstrap.dto';
import { parseExpedienteListView } from './expediente-list-view';
import { CreateExpedienteDto, CreateExpedienteSchema } from './dto/create-expediente.dto';
import {
  ExpedienteSection,
  UpdateSectionBodyDto,
  UpdateSectionBodySchema,
} from './dto/update-section.dto';
import { TransitionStatusDto, TransitionStatusSchema } from './dto/transition-status.dto';
import {
  CreateContactAttemptDto,
  CreateContactAttemptSchema,
  UpdateNextContactDto,
  UpdateNextContactSchema,
} from './dto/create-contact-attempt.dto';
import {
  CreateConsentDto,
  CreateConsentSchema,
  RevokeConsentDto,
  RevokeConsentSchema,
} from './dto/create-consent.dto';
import { CreateCoverageCheckDto, CreateCoverageCheckSchema } from './dto/create-coverage-check.dto';
import {
  UpdateDocumentSupportStatusBodyDto,
  UpdateDocumentSupportStatusSchema,
} from './dto/update-document-support-status.dto';
import {
  LinkInstallationOperationalRefsDto,
  LinkInstallationOperationalRefsSchema,
} from './dto/link-installation-operational-refs.dto';
import {
  ExpedienteTimelineQuerySchema,
  ExpedienteTimelineLegacyResponseSwaggerDto,
  ExpedienteTimelinePaginatedResponseSwaggerDto,
  ExpedienteContactTimelineEventSwaggerDto,
  ExpedienteResponsibilityTimelineEventSwaggerDto,
  ExpedienteAttributionTimelineEventSwaggerDto,
  ExpedientePipelineTimelineEventSwaggerDto,
  ExpedienteSystemTimelineEventSwaggerDto,
  ExpedienteAttributionRevokedTimelineEventSwaggerDto,
  ExpedienteConsentTimelineEventSwaggerDto,
  ExpedienteVisitTimelineEventSwaggerDto,
  type ExpedienteTimelineQueryDto,
} from './dto/expediente-timeline.dto';
import { GuardBlockedTitular } from './guards/guard-blocked-titular.decorator';
import { ExpedienteDocumentAccessInterceptor } from './expediente-document-access.interceptor';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { TenantAudience } from '../../auth/decorators/audience.decorator';
import {
  consumePersonalIdentifierLookup,
  PersonalIdentifierLookupLimiter,
} from '../../../common/personal-identifier-lookup-limiter';
import { SubscriberAccessMonitor } from '../subscribers/access/subscriber-access-monitor.service';
import { CrmListSurface, CrmPersonalDataInterceptor } from '../crm-personal-data.interceptor';
import { BlockedDataReadAlternative } from '../../access-control/decorators/blocked-data-read-alternative.decorator';
import { documentRoutePermissions } from '../../access-control/decorators/document-route-permissions';

interface UploadedDocumentFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

@ApiTags('crm')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@UseInterceptors(ExpedienteDocumentAccessInterceptor, CrmPersonalDataInterceptor)
@Controller('crm/expedientes')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class ExpedientesController {
  constructor(
    private readonly expedienteService: ExpedienteService,
    private readonly statusTransitionService: StatusTransitionService,
    private readonly completenessCalculator: CompletenessCalculator,
    private readonly pipelineRecommendationService: PipelineRecommendationService,
    private readonly detailBootstrapService: ExpedienteDetailBootstrapService,
    private readonly auditService: AuditService,
    @InjectDataSource() private readonly dataSource: DataSource,
    // Opcionales: sin limitador la búsqueda por documento falla cerrado (503).
    @Optional() private readonly lookupLimiter?: PersonalIdentifierLookupLimiter,
    @Optional() private readonly accessMonitor?: SubscriberAccessMonitor,
    @Optional() private readonly activationRetry?: ExpedienteActivationRetryService,
  ) {}

  @Post()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE)
  // Audit manual limpio en ExpedienteService — evita PII descifrada en interceptor (SWEEP-01/03).
  @SkipAudit()
  @ApiOperation({ summary: 'Crear expediente con datos mínimos (nombre + canal de adquisición)' })
  async create(
    @Body(new ZodBodyValidationPipe(CreateExpedienteSchema)) dto: CreateExpedienteDto,
    @CurrentUser() user: JwtPayload,
  ) {
    const data = reduceDocumentSupportsToStatus(await this.expedienteService.create(dto, user.sub));
    return { data };
  }

  @Get()
  @CrmListSurface()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_LIST)
  @ApiOperation({
    summary: 'Listar expedientes con filtros',
    description:
      'El filtro `documentNumber` (coincidencia exacta) exige crm.subscribers.lookup además del permiso de lista: sin él responde 403, no ignora el filtro. Con lookup consume el contador por hora compartido con la búsqueda de suscriptores y del portal, y queda auditado también sin resultados.',
  })
  @ApiExtraModels(CrmListPaginationDto)
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20, maximum: 100 })
  @ApiQuery({
    name: 'sortBy',
    required: false,
    enum: EXPEDIENTE_LIST_SORT_FIELDS,
    description:
      'Campo de orden: `fullName` (nombre) o `createdAt` (fecha de creación, por defecto).',
  })
  @ApiQuery({
    name: 'sortOrder',
    required: false,
    enum: EXPEDIENTE_LIST_SORT_ORDERS,
    description: 'Sentido del orden. Por defecto `desc` para `createdAt` y `asc` para `fullName`.',
  })
  async findAll(
    @Query('status') status?: string,
    @Query('municipality') municipality?: string,
    @Query('search') search?: string,
    @Query('page', CrmListPagePipe) page?: number,
    @Query('limit', CrmListLimitPipe) limit?: number,
    @Query('assignedTo') assignedTo?: string,
    @Query('documentNumber') documentNumber?: string,
    @Query('includeCompleted') includeCompleted?: string,
    @Query('view') view?: string,
    @CurrentUser() user?: JwtPayload,
    @RequestPermissions() permissions?: readonly AccessPermissionKey[] | undefined,
    @Query('sortBy') sortBy?: string,
    @Query('sortOrder') sortOrder?: string,
  ) {
    const readAccess = this.resolveBlockedReadAccess(permissions);
    // Frontera: un valor de orden desconocido se rechaza, no se ignora.
    const sort = parseListSort(sortBy, sortOrder);
    // D-8bis (RF-ACC-33): comparar el documento exacto es una búsqueda por identificador. Sin
    // `lookup` se rechaza, como la búsqueda exacta de suscriptores: ignorar el filtro devolvería
    // la lista completa como si fuera el resultado.
    const lookupDocument = Boolean(documentNumber?.trim());
    if (lookupDocument) {
      if (!permissions?.includes(AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP) || !user) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'No tienes autorización para buscar por documento, teléfono o correo.',
        });
      }
      const { tenantId } = TenantContext.getOrThrow();
      await consumePersonalIdentifierLookup(this.lookupLimiter, tenantId, user.sub);
    }
    const result = await this.expedienteService.findAll({
      status: status as ExpedienteStatus | undefined,
      municipality: municipality ?? undefined,
      search: search ?? undefined,
      page,
      limit,
      assignedTo: assignedTo ?? undefined,
      documentNumber: documentNumber ?? undefined,
      excludeBlocked: Boolean(search || documentNumber) && !readAccess.canSeeBlocked,
      includeCompleted: includeCompleted === 'true',
      view: parseExpedienteListView(view),
      ...sort,
    });
    const blockedServed = readAccess.canSeeBlocked
      ? result.data.filter((record) => this.isBlocked(record.privacyMarks, record.anonymizedAt))
          .length
      : undefined;
    if (user) {
      const entry: Parameters<AuditService['log']>[0] = {
        action: AuditAction.LIST_ACCESS,
        entityType: 'ExpedienteList',
        entityId: 'N/A',
        userId: user.sub,
        newValue: {
          totalServed: result.data.length,
          totalAvailable: result.total,
          searchApplied: Boolean(search || documentNumber),
          ...(blockedServed !== undefined ? { blockedServed } : {}),
        },
      };
      if (blockedServed !== undefined && blockedServed > 0) {
        await this.logBlockedDataAccess(entry);
      } else {
        await this.auditService.log(entry);
      }
    }
    if (lookupDocument && user) {
      // SR-12: también sin resultados, sin el documento ni su hash; si no se escribe, 503.
      await this.logBlockedDataAccess({
        action: AuditAction.LIST_ACCESS,
        entityType: 'SubscriberLookup',
        entityId: 'N/A',
        userId: user.sub,
        newValue: {
          role: user.role,
          surface: 'crm.expedientes.search' satisfies SubscriberLookupSurface,
          identifierKinds: ['documentNumber'] satisfies SubscriberLookupIdentifierKind[],
          resultCount: result.data.length,
          expedienteIds: result.data.map((record) => record.id),
        },
      });
      await this.accessMonitor?.lookup(user.sub);
    }
    return {
      ...result,
      data: result.data.map((record) => this.projectExpediente(record, readAccess.canSeeBlocked)),
    };
  }

  @Get(':id/bootstrap')
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_READ)
  @ApiOperation({ summary: 'Obtener bootstrap seguro del detalle del expediente' })
  @ApiParam({ name: 'id', type: String, format: 'uuid', required: true })
  @ApiOkResponse({ type: ExpedienteDetailBootstrapResponseDto })
  async getBootstrap(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
  ) {
    const [data, privacyMarks] = await Promise.all([
      this.detailBootstrapService.getDetailBootstrap(id, user.sub),
      this.expedienteService.getPrivacyMarksForExpediente(id),
    ]);
    const readAccess = this.resolveBlockedReadAccess(permissions);
    const blocked = this.isBlocked(privacyMarks, data.expediente.anonymizedAt);
    const privacyRestricted = blocked && !readAccess.canSeeBlocked;
    data.expediente.privacyMarks = privacyMarks;
    data.expediente.privacyRestricted = privacyRestricted;
    data.canCloseByException =
      !!permissions?.includes(AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION) &&
      permissions.includes(AccessPermissionKey.CRM_EXPEDIENTES_CLOSE_EXCEPTION);
    await this.auditRecordAccess(id, user, blocked, readAccess.grantedBy);
    if (privacyRestricted) {
      data.expediente = this.projectExpediente(data.expediente, false);
      return {
        data: {
          ...data,
          completeness: null,
          pipelineRecommendation: null,
          operationalMetadata: null,
          contactSummary: null,
          currentAttribution: null,
          responsibility: null,
          subscriberSummary: null,
          conversionFailure: null,
          installationVisitNotice: null,
        },
      };
    }
    return { data };
  }

  @Get(':id')
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_READ)
  @ApiOperation({ summary: 'Obtener expediente por ID con relaciones' })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user?: JwtPayload,
    @RequestPermissions() permissions?: readonly AccessPermissionKey[] | undefined,
  ) {
    const data = await this.expedienteService.findById(id);
    const privacyMarks = await this.expedienteService.getPrivacyMarksForExpediente(id);
    const readAccess = this.resolveBlockedReadAccess(permissions);
    const blocked = this.isBlocked(privacyMarks, data.anonymizedAt);
    const privacyRestricted = blocked && !readAccess.canSeeBlocked;
    // El portal deja el documento en solo lectura y no lo reenvía al guardar (S-13).
    Object.assign(data, {
      privacyMarks,
      privacyRestricted,
      documentNumberRestricted: !readAccess.canReadDocument,
    });
    if (user) await this.auditRecordAccess(id, user, blocked, readAccess.grantedBy);
    const completeness = await this.completenessCalculator.calculate(id);
    const pipelineRecommendation = await this.pipelineRecommendationService.getRecommendation(id);
    if (privacyRestricted) {
      return {
        data: this.projectExpediente(data, false),
        completeness: null,
        sectionCompleteness: null,
        installationReadiness: null,
        provisioningReadiness: null,
        missingRequirements: null,
        pipelineRecommendation: null,
      };
    }
    return {
      data: this.projectExpediente(data, readAccess.canSeeBlocked),
      completeness,
      sectionCompleteness: completeness.sectionCompleteness,
      installationReadiness: completeness.installationReadiness,
      provisioningReadiness: (data as { provisioningReadiness?: unknown }).provisioningReadiness,
      missingRequirements: completeness.missingRequirements,
      pipelineRecommendation,
    };
  }

  @Patch(':id/sections/:section')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Actualizar una sección específica del expediente' })
  async updateSection(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('section') section: string,
    @Body(new ZodBodyValidationPipe(UpdateSectionBodySchema)) dto: UpdateSectionBodyDto,
    @CurrentUser() user: JwtPayload,
  ) {
    if (!Object.values(ExpedienteSection).includes(section as ExpedienteSection)) {
      throw new BadRequestException({
        code: 'INVALID_EXPEDIENTE_SECTION',
        message: 'La sección solicitada no pertenece al expediente único.',
      });
    }

    const data = reduceDocumentSupportsToStatus(
      await this.expedienteService.updateSection(
        id,
        {
          section: section as ExpedienteSection,
          data: dto.data,
        },
        user.sub,
      ),
    );
    return { data };
  }

  @Patch(':id/status')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION)
  @SkipAudit()
  @ApiOperation({ summary: 'Transición de estado del pipeline' })
  @ApiResponse({
    status: 409,
    description:
      'EXPEDIENTE_DISCARD_VISIT_ACTIVE: no se descarta con una visita de instalación vigente; primero se cancela en Programación. EXPEDIENTE_INSTALLATION_VISIT_REQUIRED: pasar a INSTALACION_AGENDADA exige una visita de instalación vigente en Programación. EXPEDIENTE_CHANGED: la oportunidad cambió mientras se procesaba. EXPEDIENTE_STAGE_CLOSED: descartada solo sale con la reactivación; cliente activo solo pasa a DESCARTADO.',
  })
  @ApiResponse({
    status: 403,
    description:
      'EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN: pasar a CLIENTE_ACTIVO exige además crm.expedientes.close_exception.',
  })
  @ApiResponse({
    status: 422,
    description:
      'EXPEDIENTE_DATA_AUTHORIZATION_REQUIRED (paso a LISTO_PARA_INSTALACION sin autorización vigente), EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED, SUBSCRIBER_FISCAL_DATA_INCOMPLETE o EXPEDIENTE_CLOSE_EXCEPTION_REASON_REQUIRED (cierre manual sin motivo).',
  })
  async transitionStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBodyValidationPipe(TransitionStatusSchema)) dto: TransitionStatusDto,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions?: readonly AccessPermissionKey[] | undefined,
  ) {
    // ADR-027 (enmienda 2026-12-21): el cierre manual es una excepción con permiso propio y motivo.
    const closeException = dto.targetStatus === ExpedienteStatus.CLIENTE_ACTIVO;
    if (
      closeException &&
      !permissions?.includes(AccessPermissionKey.CRM_EXPEDIENTES_CLOSE_EXCEPTION)
    ) {
      throw new ForbiddenException({
        code: EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN,
        message: CLOSE_EXCEPTION_FORBIDDEN_MESSAGE,
      });
    }
    const validation = await this.statusTransitionService.validateTransition(id, dto.targetStatus);

    if (!validation.valid) {
      // Sin autorización vigente manda su 422, aunque además falte avance.
      if (dto.targetStatus === ExpedienteStatus.LISTO_PARA_INSTALACION) {
        await this.expedienteService.assertDataAuthorization(id);
      }
      const missingFields = validation.missingFields ?? [];
      throw new BadRequestException({
        code: 'INVALID_STATUS_TRANSITION',
        message:
          missingFields.length > 0
            ? `La transición solicitada no está permitida para el expediente. Faltantes: ${missingFields.join(', ')}.`
            : 'La transición solicitada no está permitida para el expediente.',
        missingFields,
      });
    }

    const data = reduceDocumentSupportsToStatus(
      await this.expedienteService.transitionStatus(id, dto, user.sub, { closeException }),
    );
    const completeness = await this.completenessCalculator.calculate(id);
    const pipelineRecommendation = await this.pipelineRecommendationService.getRecommendation(id);
    return {
      data,
      completeness,
      sectionCompleteness: completeness.sectionCompleteness,
      installationReadiness: completeness.installationReadiness,
      provisioningReadiness: (data as { provisioningReadiness?: unknown }).provisioningReadiness,
      missingRequirements: completeness.missingRequirements,
      pipelineRecommendation,
      transitionWarning:
        validation.warningTitle && validation.warningMessage
          ? {
              title: validation.warningTitle,
              message: validation.warningMessage,
              missingRequirements: validation.missingRequirements ?? [],
            }
          : null,
    };
  }

  @Post(':id/reactivate')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION)
  @SkipAudit()
  @ApiOperation({
    summary: 'Reactivar expediente descartado',
    description:
      'Vuelve a la etapa previa al descarte. Si era INSTALACION_AGENDADA y ya no hay visita de instalación vigente, vuelve a LISTO_PARA_INSTALACION.',
  })
  @ApiResponse({
    status: 403,
    description:
      'EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN: volver a CLIENTE_ACTIVO exige además crm.expedientes.close_exception.',
  })
  @ApiResponse({
    status: 422,
    description:
      'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED o SUBSCRIBER_FISCAL_DATA_INCOMPLETE al volver a CLIENTE_ACTIVO.',
  })
  async reactivate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions?: readonly AccessPermissionKey[] | undefined,
  ) {
    const canCloseByException =
      permissions?.includes(AccessPermissionKey.CRM_EXPEDIENTES_CLOSE_EXCEPTION) === true;
    const data = reduceDocumentSupportsToStatus(
      await this.expedienteService.reactivate(id, user.sub, { canCloseByException }),
    );
    return { data };
  }

  @Post(':id/retry-conversion')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION)
  @SkipAudit()
  @ApiOperation({ summary: 'Reintentar evento de conversión pendiente del expediente' })
  @ApiResponse({
    status: 403,
    description: 'Sin crm.expedientes.retry_conversion (antes crm.subscribers.manage)..',
  })
  async retryConversion(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: JwtPayload) {
    const result = await this.expedienteService.retryConversionEvent(id, user.sub);
    // R2: también cierra la activación comercial pendiente (o el expediente) si los datos ya están.
    await this.activationRetry?.retryPendingActivation(id, user.sub);
    return { data: result };
  }

  @Get(':id/timeline')
  @BlockedDataReadAlternative()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_READ)
  @ApiOperation({ summary: 'Obtener timeline cronológico del expediente' })
  @ApiExtraModels(
    ExpedienteTimelineLegacyResponseSwaggerDto,
    ExpedienteTimelinePaginatedResponseSwaggerDto,
    ExpedienteContactTimelineEventSwaggerDto,
    ExpedienteResponsibilityTimelineEventSwaggerDto,
    ExpedienteAttributionTimelineEventSwaggerDto,
    ExpedientePipelineTimelineEventSwaggerDto,
    ExpedienteSystemTimelineEventSwaggerDto,
    ExpedienteAttributionRevokedTimelineEventSwaggerDto,
    ExpedienteConsentTimelineEventSwaggerDto,
    ExpedienteVisitTimelineEventSwaggerDto,
  )
  @ApiOkResponse({
    description: 'Envelope legacy sin query o envelope paginado con query de timeline.',
    schema: {
      oneOf: [
        { $ref: getSchemaPath(ExpedienteTimelineLegacyResponseSwaggerDto) },
        { $ref: getSchemaPath(ExpedienteTimelinePaginatedResponseSwaggerDto) },
      ],
    },
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    example: 1,
    minimum: 1,
    description: 'Página 1-based. La cota compuesta page × limit no puede superar 500.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    example: 5,
    minimum: 1,
    maximum: 50,
    description: 'Cantidad por página. La cota compuesta page × limit no puede superar 500.',
  })
  @ApiQuery({
    name: 'filter',
    required: false,
    enum: ['all', 'contact', 'asignaciones', 'pipeline', 'system'],
    example: 'all',
  })
  async getTimeline(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
    @Query(new ZodValidationPipe(ExpedienteTimelineQuerySchema))
    query: ExpedienteTimelineQueryDto = {},
  ) {
    const access = await this.assertSubresourceReadAccess(
      id,
      user,
      permissions,
      AccessPermissionKey.CRM_EXPEDIENTES_READ,
    );
    let result: unknown;
    if (Object.keys(query).length === 0) {
      const timeline = await this.expedienteService.getTimelineSummary(id);
      result = {
        data: {
          changes: timeline.changes,
          activities: timeline.activities,
          metadata: timeline.metadata,
        },
      };
    } else {
      result = await this.expedienteService.getTimelinePage(
        id,
        query.page,
        query.limit,
        query.filter ?? 'all',
      );
    }
    await this.auditBlockedListAccess(id, user, access, this.countSubresourceRows(result));
    return result;
  }

  @Get(':id/document-supports')
  @BlockedDataReadAlternative()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ)
  @ApiOperation({ summary: 'Listar soportes documentales del expediente' })
  async getDocumentSupports(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
    @Query('personType') personTypeOverride?: string,
  ) {
    const access = await this.assertSubresourceReadAccess(
      id,
      user,
      permissions,
      AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
    );
    const supports = await this.expedienteService.getDocumentSupports(id, personTypeOverride);
    await this.auditBlockedListAccess(id, user, access, this.countSubresourceRows(supports));
    return { data: projectDocumentSupportsForRead(supports, permissions) };
  }

  @Post(':id/document-supports/:documentKey/upload')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @SkipAudit()
  @ApiOperation({ summary: 'Subir o reemplazar un soporte documental del expediente' })
  async uploadDocumentSupport(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentKey') documentKey: string,
    @UploadedFile() file: UploadedDocumentFile,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
    @Query('personType') personTypeOverride?: string,
  ) {
    const data = await this.expedienteService.uploadDocumentSupport(
      id,
      documentKey,
      file,
      user.sub,
      personTypeOverride,
    );
    return { data: projectDocumentSupportsForRead(data, permissions) };
  }

  @Patch(':id/document-supports/:documentKey/:versionId/status')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Actualizar estado de revisión de un soporte documental' })
  async updateDocumentSupportStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentKey') documentKey: string,
    @Param('versionId') versionId: string,
    @Body(new ZodBodyValidationPipe(UpdateDocumentSupportStatusSchema))
    dto: UpdateDocumentSupportStatusBodyDto,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
    @Query('personType') personTypeOverride?: string,
  ) {
    this.assertIdentitySupportAccess(documentKey, permissions);
    const data = await this.expedienteService.updateDocumentSupportStatus(
      id,
      documentKey,
      versionId,
      dto.status,
      user.sub,
      dto.note,
      personTypeOverride,
    );
    return { data: projectDocumentSupportsForRead(data, permissions) };
  }

  @Delete(':id/document-supports/:documentKey/:versionId')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Eliminar una versión específica de soporte documental' })
  async deleteDocumentSupport(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentKey') documentKey: string,
    @Param('versionId') versionId: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
    @Query('personType') personTypeOverride?: string,
  ) {
    this.assertIdentitySupportAccess(documentKey, permissions);
    const data = await this.expedienteService.deleteDocumentSupport(
      id,
      documentKey,
      versionId,
      user.sub,
      personTypeOverride,
    );
    return { data: projectDocumentSupportsForRead(data, permissions) };
  }

  @Get(':id/document-supports/:documentKey/:versionId/file')
  @BlockedDataReadAlternative()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ)
  @ApiOperation({ summary: 'Descargar una versión específica de soporte documental' })
  async getDocumentSupportFile(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentKey') documentKey: string,
    @Param('versionId') versionId: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
    @Res() response: Response,
  ) {
    // SR5-07: el recibo de servicio público muestra la dirección del predio.
    if (
      documentKey === 'utility_bill' &&
      !permissions?.includes(AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ)
    ) {
      throw new ForbiddenException({
        code: 'CRM_ADDRESS_READ_REQUIRED',
        message: 'No tienes permiso para consultar este soporte.',
      });
    }
    this.assertIdentitySupportAccess(documentKey, permissions);
    const access = await this.assertSubresourceReadAccess(
      id,
      user,
      permissions,
      AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
    );
    const file = await this.expedienteService.getDocumentSupportFile(id, documentKey, versionId);
    if (access.blocked) await this.auditRecordAccess(id, user, true, access.grantedBy);
    response.setHeader('Content-Type', file.mimeType);
    // La ruta la arma el servicio (no el cliente); sin `allow`, Express responde 404 si un
    // directorio padre empieza por punto (p. ej. `.claude/worktrees/` o `~/.local/`).
    // B-17: sin la lectura del documento el nombre original no sale ni en el encabezado.
    const downloadName = canReadSupportDocuments(permissions)
      ? file.fileName
      : `${documentKey}${extname(file.fileName)}`;
    return response.download(file.filePath, downloadName, { dotfiles: 'allow' });
  }

  @Post(':id/contact-attempts')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Registrar intento de contacto del expediente' })
  async createContactAttempt(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBodyValidationPipe(CreateContactAttemptSchema)) dto: CreateContactAttemptDto,
    @CurrentUser() user: JwtPayload,
  ) {
    const data = await this.expedienteService.createContactAttempt(id, dto, user.sub);
    return { data };
  }

  @Patch(':id/next-contact')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Programar, cambiar o quitar el próximo contacto' })
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        data: {
          type: 'object',
          properties: { nextContactAt: { type: 'string', format: 'date-time', nullable: true } },
        },
      },
    },
  })
  @ApiResponse({ status: 400, description: 'NEXT_CONTACT_IN_PAST.' })
  @ApiResponse({ status: 409, description: 'EXPEDIENTE_STAGE_CLOSED.' })
  async updateNextContact(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBodyValidationPipe(UpdateNextContactSchema)) dto: UpdateNextContactDto,
    @CurrentUser() user: JwtPayload,
  ) {
    const data = await this.expedienteService.updateNextContact(id, dto.nextContactAt, user.sub);
    return { data };
  }

  @Get(':id/contact-attempts')
  @BlockedDataReadAlternative()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_READ)
  @ApiOperation({ summary: 'Listar intentos de contacto del expediente' })
  @ApiExtraModels(CrmListPaginationDto)
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20, maximum: 100 })
  async listContactAttempts(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
    @Query('page', CrmListPagePipe) page?: number,
    @Query('limit', CrmListLimitPipe) limit?: number,
  ) {
    const access = await this.assertSubresourceReadAccess(
      id,
      user,
      permissions,
      AccessPermissionKey.CRM_EXPEDIENTES_READ,
    );
    const result = await this.expedienteService.listContactAttempts(id, page, limit);
    await this.auditBlockedListAccess(id, user, access, this.countSubresourceRows(result));
    return result;
  }

  @Post(':id/consents')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_CONSENTS_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Registrar consentimiento del expediente' })
  async createConsent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBodyValidationPipe(CreateConsentSchema)) dto: CreateConsentDto,
    @CurrentUser() user: JwtPayload,
    @Req() request: Request,
  ) {
    const forwardedFor = request.headers['x-forwarded-for'];
    const ipAddress = Array.isArray(forwardedFor)
      ? (forwardedFor[0] ?? request.ip ?? null)
      : (forwardedFor?.split(',')[0]?.trim() ?? request.ip ?? null);

    const data = await this.expedienteService.createConsent(id, dto, user.sub, ipAddress);
    return { data };
  }

  @Get(':id/consents')
  @BlockedDataReadAlternative()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_READ)
  @ApiOperation({ summary: 'Listar consentimientos del expediente' })
  async listConsents(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
  ) {
    const access = await this.assertSubresourceReadAccess(
      id,
      user,
      permissions,
      AccessPermissionKey.CRM_EXPEDIENTES_READ,
    );
    const data = await this.expedienteService.listConsents(id);
    await this.auditBlockedListAccess(id, user, access, this.countSubresourceRows(data));
    // SR5-11: la IP la ve quien puede revocar (solo ADMIN) y la plataforma, como antes por rol.
    const canViewIpAddress =
      user.type === 'platform' ||
      permissions?.includes(AccessPermissionKey.CRM_EXPEDIENTES_CONSENTS_REVOKE) === true;
    return {
      data: data.map((consent) => ({
        ...consent,
        ipAddress: canViewIpAddress ? consent.ipAddress : null,
      })),
    };
  }

  @Patch(':id/consents/:consentId/revoke')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_CONSENTS_REVOKE)
  @SkipAudit()
  @ApiOperation({ summary: 'Revocar consentimiento del expediente' })
  async revokeConsent(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('consentId', ParseUUIDPipe) consentId: string,
    @Body(new ZodBodyValidationPipe(RevokeConsentSchema)) dto: RevokeConsentDto,
    @CurrentUser() user: JwtPayload,
  ) {
    const data = await this.expedienteService.revokeConsent(id, consentId, dto.reason, user.sub);
    return { data };
  }

  @Post(':id/coverage-checks')
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_COVERAGE_CHECK)
  @GuardBlockedTitular()
  @SkipAudit()
  @ApiOperation({ summary: 'Registrar verificación de cobertura del expediente' })
  async createCoverageCheck(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBodyValidationPipe(CreateCoverageCheckSchema)) dto: CreateCoverageCheckDto,
    @CurrentUser() user: JwtPayload,
  ) {
    const data = await this.expedienteService.createCoverageCheck(id, dto, user.sub);
    return { data };
  }

  @Get(':id/coverage-checks')
  @BlockedDataReadAlternative()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_COVERAGE_READ)
  @ApiOperation({ summary: 'Listar verificaciones de cobertura del expediente' })
  async listCoverageChecks(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
  ) {
    const access = await this.assertSubresourceReadAccess(
      id,
      user,
      permissions,
      AccessPermissionKey.CRM_EXPEDIENTES_COVERAGE_READ,
    );
    const data = await this.expedienteService.listCoverageChecks(id);
    await this.auditBlockedListAccess(id, user, access, this.countSubresourceRows(data));
    return { data };
  }

  @Patch(':id/installation-operational-refs')
  @GuardBlockedTitular()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Vincular referencias operativas de instalación al expediente' })
  async linkInstallationOperationalRefs(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBodyValidationPipe(LinkInstallationOperationalRefsSchema))
    dto: LinkInstallationOperationalRefsDto,
    @CurrentUser() user: JwtPayload,
  ) {
    const data = reduceDocumentSupportsToStatus(
      await this.expedienteService.linkInstallationOperationalRefs(id, dto, user.sub),
    );
    return { data };
  }

  /** B-17 y SECD3-01: los escaneos de identidad exigen la lectura del documento (P5-3), también para escribir. */
  private assertIdentitySupportAccess(
    documentKey: string,
    permissions: readonly AccessPermissionKey[] | undefined,
  ): void {
    if (
      IDENTITY_DOCUMENT_SUPPORT_KEYS.includes(documentKey) &&
      !canReadSupportDocuments(permissions)
    ) {
      throw new ForbiddenException({
        code: 'CRM_DOCUMENT_READ_REQUIRED',
        message: 'No tienes permiso para consultar este soporte.',
      });
    }
  }

  /** Los permisos son los del guard; sin ellos (plataforma) no se ve lo bloqueado (H-4, SR-09). */
  private resolveBlockedReadAccess(permissions: readonly AccessPermissionKey[] | undefined): {
    canSeeBlocked: boolean;
    canReadDocument: boolean;
    grantedBy?: 'PRIVACY_READ' | 'CRM_BLOCKED_DATA_READ';
  } {
    if (!permissions) return { canSeeBlocked: false, canReadDocument: false };
    return {
      ...this.blockedReadAccess(new Set(permissions)),
      canReadDocument: permissions.includes(AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ),
    };
  }

  private blockedReadAccess(permissions: ReadonlySet<AccessPermissionKey>): {
    canSeeBlocked: boolean;
    grantedBy?: 'PRIVACY_READ' | 'CRM_BLOCKED_DATA_READ';
  } {
    if (permissions.has(AccessPermissionKey.PRIVACY_READ)) {
      return { canSeeBlocked: true, grantedBy: 'PRIVACY_READ' };
    }
    if (permissions.has(AccessPermissionKey.CRM_BLOCKED_DATA_READ)) {
      return { canSeeBlocked: true, grantedBy: 'CRM_BLOCKED_DATA_READ' };
    }
    return { canSeeBlocked: false };
  }

  private async assertSubresourceReadAccess(
    id: string,
    user: JwtPayload,
    permissions: readonly AccessPermissionKey[] | undefined,
    routeKey: AccessPermissionKey,
  ): Promise<{ blocked: boolean; grantedBy?: 'PRIVACY_READ' | 'CRM_BLOCKED_DATA_READ' }> {
    const blockedAccess = this.blockedReadAccess(new Set(permissions ?? []));
    // Sin permisos (plataforma) no hay lectura. Sin la clave de la ruta solo pasa quien ve titulares
    // bloqueados y solo sobre uno bloqueado (`@BlockedDataReadAlternative`, H3).
    const hasExpedienteRead = permissions?.includes(routeKey) === true;
    const expediente = await this.expedienteService.findById(id);
    const marks = await this.expedienteService.getPrivacyMarksForExpediente(id);
    const blocked = this.isBlocked(marks, expediente?.anonymizedAt);
    if (blocked && !blockedAccess.canSeeBlocked) {
      throw new ForbiddenException({
        code: 'PRIVACY_DATA_BLOCKED',
        message: 'Los datos de este titular están bloqueados para lectura.',
      });
    }
    if (!hasExpedienteRead && (!blocked || !blockedAccess.canSeeBlocked)) {
      throw new ForbiddenException({
        code: 'CRM_EXPEDIENTES_READ_REQUIRED',
        message: 'No tienes permiso para consultar este expediente.',
      });
    }
    return { blocked, ...(blockedAccess.grantedBy ? { grantedBy: blockedAccess.grantedBy } : {}) };
  }

  private async auditBlockedListAccess(
    id: string,
    user: JwtPayload,
    access: { blocked: boolean; grantedBy?: 'PRIVACY_READ' | 'CRM_BLOCKED_DATA_READ' },
    blockedServed: number,
  ): Promise<void> {
    if (!access.blocked || !access.grantedBy) return;
    await this.logBlockedDataAccess({
      action: AuditAction.LIST_ACCESS,
      entityType: 'ExpedienteRecord',
      entityId: id,
      userId: user.sub,
      newValue: {
        role: user.role,
        privacyMark: 'DATOS_BLOQUEADOS',
        grantedBy: access.grantedBy,
        blockedServed,
      },
    });
  }

  private countSubresourceRows(value: unknown): number {
    if (Array.isArray(value)) return value.length;
    if (typeof value !== 'object' || value === null) return 0;
    const record = value as Record<string, unknown>;
    if (Array.isArray(record['data'])) return record['data'].length;
    if (Array.isArray(record['changes']) || Array.isArray(record['activities'])) {
      const changes = Array.isArray(record['changes']) ? record['changes'].length : 0;
      const activities = Array.isArray(record['activities']) ? record['activities'].length : 0;
      return changes + activities;
    }
    return typeof record['data'] === 'object' && record['data'] !== null
      ? this.countSubresourceRows(record['data'])
      : 0;
  }

  private isBlocked(
    marks: PrivacyMark[] | undefined,
    anonymizedAt: Date | string | null | undefined,
  ): boolean {
    return anonymizedAt == null && (marks ?? []).includes('DATOS_BLOQUEADOS');
  }

  private async auditRecordAccess(
    id: string,
    user: JwtPayload,
    blocked: boolean,
    grantedBy?: 'PRIVACY_READ' | 'CRM_BLOCKED_DATA_READ',
  ): Promise<void> {
    const entry: Parameters<AuditService['log']>[0] = {
      action: AuditAction.RECORD_ACCESS,
      entityType: 'ExpedienteRecord',
      entityId: id,
      userId: user.sub,
      newValue: {
        role: user.role,
        ...(blocked && grantedBy ? { privacyMark: 'DATOS_BLOQUEADOS', grantedBy } : {}),
      },
    };
    if (blocked && grantedBy) {
      await this.logBlockedDataAccess(entry);
      return;
    }
    await this.auditService.log(entry);
  }

  private async logBlockedDataAccess(entry: Parameters<AuditService['log']>[0]): Promise<void> {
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

  private projectExpediente<T extends object>(expediente: T, canSeeBlocked: boolean): T {
    const source = expediente as T & Record<string, unknown>;
    const anonymizedAt = source['anonymizedAt'] as Date | string | null | undefined;
    const privacyMarks = (source['privacyMarks'] as PrivacyMark[] | undefined) ?? [];
    const privacyRestricted = this.isBlocked(privacyMarks, anonymizedAt) && !canSeeBlocked;
    const result: Record<string, unknown> = {
      ...reduceDocumentSupportsToStatus(source),
      anonymizedAt: anonymizedAt ?? null,
      anonymizedRequestId: source['anonymizedRequestId'] ?? null,
      privacyMarks,
      privacyRestricted,
    };
    if (privacyRestricted) {
      const allowed = new Set([
        'id',
        'tenantId',
        'status',
        'previousStatus',
        'statusChangedAt',
        'createdAt',
        'updatedAt',
        'createdBy',
        'assignedTo',
        'currentResponsibleUserId',
        'currentResponsibleAssignedAt',
        'anonymizedAt',
        'anonymizedRequestId',
        'privacyMarks',
        'privacyRestricted',
      ]);
      for (const key of Object.keys(result)) {
        if (!allowed.has(key)) result[key] = null;
      }
    }
    return result as unknown as T;
  }
}

@ApiTags('crm')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('crm/pipeline')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class PipelineController {
  constructor(private readonly expedienteService: ExpedienteService) {}

  @Get('summary')
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_READ)
  @ApiOperation({ summary: 'Resumen del pipeline por estado' })
  async getSummary() {
    return this.expedienteService.getPipelineSummary();
  }
}

documentRoutePermissions(ExpedientesController);
documentRoutePermissions(PipelineController);

function parseListSort(
  sortBy?: string,
  sortOrder?: string,
): { sortBy?: ExpedienteListSortField; sortOrder?: ExpedienteListSortOrder } {
  const field = sortBy ? EXPEDIENTE_LIST_SORT_FIELDS.find((f) => f === sortBy) : undefined;
  const order = sortOrder ? EXPEDIENTE_LIST_SORT_ORDERS.find((o) => o === sortOrder) : undefined;
  if ((sortBy && !field) || (sortOrder && !order)) {
    throw new BadRequestException({
      code: 'INVALID_EXPEDIENTE_SORT',
      message:
        'El orden solicitado no es válido. Usa nombre o fecha de creación, ascendente o descendente.',
    });
  }
  return { ...(field ? { sortBy: field } : {}), ...(order ? { sortOrder: order } : {}) };
}
