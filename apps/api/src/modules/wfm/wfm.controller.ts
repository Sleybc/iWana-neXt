import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  InternalServerErrorException,
  Logger,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  AccessPermissionKey,
  COMPANY_ZONE_READ_PERMISSIONS,
  VisitRequestStatus,
  isValidTimeZone,
} from '@iwana/shared';
import { TenantContext } from '@iwana/db';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { documentRoutePermissions } from '../access-control/decorators/document-route-permissions';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import {
  RequestPermissions,
  RequestTenantPermissions,
} from '../access-control/decorators/request-permissions.decorator';
import { SiteScopedPermissions } from '../access-control/decorators/site-scoped-permissions.decorator';
import { AnyOfPermissions } from '../access-control/decorators/any-of-permissions.decorator';
import { ReadScopePermissions } from '../access-control/decorators/read-scope-permissions.decorator';
import { SkipAudit } from '../audit/decorators/skip-audit.decorator';
import { AuditOmitResponseFields } from '../audit/decorators/audit-omit-response-fields.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { NonRealizationCausesService } from './services/non-realization-causes.service';
import { NonRealizationSlaService } from './services/non-realization-sla.service';
import { ScheduleEventsService } from './services/schedule-events.service';
import { VisitRequestsService } from './services/visit-requests.service';
import {
  projectScheduleEventPage,
  projectScheduleEventSubscriberData,
  projectVisitRequestPage,
  projectVisitRequestSubscriberData,
} from './services/visit-request-subscriber-projection';
import { ScheduleRecommendationsService } from './services/schedule-recommendations.service';
import { WorkOrdersService } from './services/work-orders.service';
import { TechnicianAvailabilityService } from './services/technician-availability.service';
import { WfmDashboardService } from './services/wfm-dashboard.service';
import { WFM_DASHBOARD_SUMMARY_OPENAPI } from './wfm-dashboard-summary.openapi';
import { OperationalEventualitiesService } from './services/operational-eventualities.service';
import {
  WfmAgendaSettingsDto,
  WfmCalendarClosuresResponseDto,
  WfmEligibleAssigneeDto,
  WfmOrganizationSiteDto,
} from './dto';
import {
  CreateOperationalEventualityDto,
  UpdateOperationalEventualityStatusDto,
} from './dto/operational-eventuality.dto';
import { WfmOrganizationSitesReadPort } from './ports/wfm-organization-sites-read.port';
import { WfmTenantSettingsReadPort } from './ports/wfm-tenant-settings-read.port';
import { BusinessHoursClosuresReadPort } from '../organization/ports/business-hours-closures-read.port';
import { OperatingWindowResolverService } from './services/operating-window-resolver.service';
import {
  CancelVisitRequestDto,
  CreateScheduleEventDto,
  CreateVisitRequestDto,
  ListVisitRequestsQueryDto,
  RecommendVisitRequestDto,
  RejectVisitRequestDto,
  ScheduleRecommendationRequestDto,
  ScheduleVisitRequestDto,
  toCreateVisitRequestInput,
  toCreateScheduleEventInput,
  ListCalendarClosuresQueryDto,
  assertCalendarClosuresRange,
  ListScheduleEventsQueryDto,
  ListTechnicianAvailabilityQueryDto,
  MoveScheduleEventToPendingDto,
  CreateTechnicianAvailabilityDto,
  RescheduleEventDto,
  RescheduleHistoryItemDto,
  TransitionScheduleEventDto,
  TransitionWorkOrderDto,
  ResolveOperatingWindowDto,
  ReviewNonRealizationDto,
  UpdateScheduleEventDto,
  UpdateVisitRequestContextDto,
  VisitRequestFilterOptionsQueryDto,
  VisitRequestFilterOptionsResponseDto,
} from './dto';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';

const INSTALL_REJECTION =
  'INSTALLATION_REQUIREMENTS_NOT_MET: visita de instalación de una oportunidad que no está en una etapa que lo permita o a la que le faltan requisitos (`missingFields` y `message`).';

@ApiTags('wfm')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, PermissionsGuard)
// ADR-120 ola 8: el permiso de cada ruta es la única autoridad (403 por ruta al final del archivo).
// Sin wfm.dispatch.read, las lecturas dan solo lo asignado y las solicitudes solo de origen CRM;
// sin wfm.dispatch.manage, solo se cambia el estado de lo propio.
@Controller('wfm')
@TenantAudience()
export class WfmController {
  private readonly logger = new Logger(WfmController.name);

  constructor(
    private readonly nonRealizationCausesService: NonRealizationCausesService,
    private readonly nonRealizationSlaService: NonRealizationSlaService,
    private readonly scheduleEventsService: ScheduleEventsService,
    private readonly visitRequestsService: VisitRequestsService,
    private readonly scheduleRecommendationsService: ScheduleRecommendationsService,
    private readonly workOrdersService: WorkOrdersService,
    private readonly technicianAvailabilityService: TechnicianAvailabilityService,
    private readonly dashboardService: WfmDashboardService,
    private readonly operationalEventualitiesService: OperationalEventualitiesService,
    @Inject(WfmOrganizationSitesReadPort)
    private readonly organizationSitesReadPort: WfmOrganizationSitesReadPort,
    @Inject(WfmTenantSettingsReadPort)
    private readonly tenantSettingsReadPort: WfmTenantSettingsReadPort,
    private readonly operatingWindowResolver: OperatingWindowResolverService,
    @Inject(BusinessHoursClosuresReadPort)
    private readonly closuresReadPort: BusinessHoursClosuresReadPort,
  ) {}

  // ─── Operating Hours Admin ───────────────────────────────────────────────

  @Get('dispatch-sites')
  @Permissions(AccessPermissionKey.WFM_DISPATCH_READ)
  @ApiOperation({ summary: 'Listar sedes organizacionales activas para despacho operativo' })
  @ApiResponse({ status: 200, type: [WfmOrganizationSiteDto] })
  async listDispatchSites(@CurrentUser() actor: JwtPayload) {
    return this.organizationSitesReadPort.listDispatchSites(actor);
  }

  /**
   * Zona en que se pintan y guardan las horas (riesgo 39). `tenant.read` no la tienen técnico ni
   * contratista, así que basta UNA de las claves que abren una pantalla con horas; ver
   * `COMPANY_ZONE_READ_PERMISSIONS`. El tenant sale del JWT y solo responde la zona, única por empresa.
   */
  @Get('agenda-settings')
  @AnyOfPermissions(...COMPANY_ZONE_READ_PERMISSIONS)
  @ApiOperation({ summary: 'Obtener la zona horaria de la empresa para la Agenda' })
  @ApiResponse({ status: 200, type: WfmAgendaSettingsDto })
  @ApiResponse({ status: 500, description: 'La zona horaria de la empresa no es válida.' })
  async getAgendaSettings(@CurrentUser() actor: JwtPayload): Promise<WfmAgendaSettingsDto> {
    if (!actor.tenantId) {
      throw new BadRequestException('No fue posible resolver el tenant autenticado.');
    }

    const timezone = await this.tenantSettingsReadPort.getTimezone(actor.tenantId);
    if (!isValidTimeZone(timezone)) {
      this.logger.error(`La zona horaria guardada del tenant ${actor.tenantId} no es válida.`);
      throw new InternalServerErrorException({
        code: 'TENANT_TIMEZONE_INVALID',
        message: 'La zona horaria de la empresa no es válida. Contacta a un administrador.',
      });
    }

    return { timezone };
  }

  /**
   * Cierres y festivos que la empresa cargó, por rango, para marcar Día, Semana y Mes. Basta ver la
   * agenda (`wfm.schedule.read`): solo sale fecha y nombre. Tenant y esquema salen del JWT.
   */
  @Get('calendar-closures')
  @Permissions(AccessPermissionKey.WFM_SCHEDULE_READ)
  @ApiOperation({ summary: 'Listar los cierres y festivos de la empresa en un rango de fechas' })
  @ApiResponse({ status: 200, type: WfmCalendarClosuresResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Fechas inválidas, rango invertido o de más de 62 días.',
  })
  async listCalendarClosures(
    @Query() query: ListCalendarClosuresQueryDto,
    @CurrentUser() actor: JwtPayload,
  ): Promise<WfmCalendarClosuresResponseDto> {
    if (!actor.tenantId || !actor.schemaName) {
      throw new BadRequestException('No fue posible resolver el tenant autenticado.');
    }
    assertCalendarClosuresRange(query.from, query.to);

    const data = await this.closuresReadPort.listClosures({
      tenantId: actor.tenantId,
      schemaName: actor.schemaName,
      from: query.from,
      to: query.to,
      organizationSiteId: query.organizationSiteId ?? null,
    });
    return { data };
  }

  @Post('operating-window/resolve')
  @Permissions(AccessPermissionKey.WFM_PLANNING_READ)
  @AuditOmitResponseFields('reason')
  @ApiOperation({ summary: 'Resolver la ventana operativa efectiva para una fecha local' })
  async resolveOperatingWindow(
    @Body() dto: ResolveOperatingWindowDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    if (!actor.tenantId) {
      throw new BadRequestException('No fue posible resolver el tenant autenticado.');
    }

    const timezone = await this.tenantSettingsReadPort.getTimezone(actor.tenantId);

    return this.operatingWindowResolver.resolve({
      tenantId: actor.tenantId,
      organizationSiteId: dto.organizationSiteId ?? null,
      technicianId: dto.technicianId ?? null,
      dateLocal: dto.dateLocal,
      timezone,
    });
  }

  // ─── Visit Requests ───────────────────────────────────────────────────────

  @Get('visit-requests')
  // Ola 8 (SR8-06): la bandeja de todos los orígenes es de despacho. H-11: `visit_requests.read` es la
  // clave reducida y limita el listado al origen CRM (alcance por origen, no por usuario); el servicio
  // lo decide con `wfm.dispatch.read` y nunca devuelve más que con ella.
  @ReadScopePermissions({
    all: AccessPermissionKey.WFM_DISPATCH_READ,
    assigned: AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
  })
  @ApiOperation({
    summary: 'Listar solicitudes pendientes de visita del tenant',
    description:
      'Soporta subscriberId para filtrar por vínculo directo o expediente CRM (sin solicitudes de ticket), y originRef/expedienteId (ADR-076) para pre-buscar trabajo activo por unidad de origen antes de POST create. Con wfm.dispatch.read lista todos los orígenes; con solo wfm.visit_requests.read, únicamente los de origen CRM (otro originContext da 403). Nombre del cliente, subscriberId, dirección y coordenadas salen según los grupos crm.subscribers.* del actor (null sin ellos).',
  })
  async listVisitRequests(
    @Query() query: ListVisitRequestsQueryDto,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return projectVisitRequestPage(
      await this.visitRequestsService.listVisitRequests(query, permissions),
      permissions,
    );
  }

  @Get('eligible-assignees')
  @Permissions(AccessPermissionKey.WFM_PLANNING_READ)
  @ApiOperation({
    summary: 'Listar responsables operativos activos elegibles para recomendaciones y agenda',
  })
  @ApiResponse({ status: 200, type: [WfmEligibleAssigneeDto] })
  listEligibleOperationalAssignees(
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return this.visitRequestsService.listEligibleOperationalAssignees(permissions);
  }

  @Post('visit-requests')
  @Permissions(AccessPermissionKey.WFM_SCHEDULE_MANAGE)
  // D-3: un perfil de sede crea en su sede; origen y 409 deciden con los de empresa (SR8-02).
  @SiteScopedPermissions({ from: 'body', key: 'organizationSiteId' })
  @ApiOperation({
    summary: 'Crear una solicitud operativa de visita',
    description:
      'Exige wfm.schedule.manage de empresa o de la sede de organizationSiteId. Un origen distinto de CRM exige además wfm.dispatch.read de empresa. Sin wfm.schedule.manage de empresa, el 409 de duplicado no trae activeVisitRequestId ni activeScheduleEventId.',
  })
  @ApiResponse({
    status: 403,
    description:
      'Sin wfm.schedule.manage de empresa ni de la sede indicada, u origen distinto de CRM sin wfm.dispatch.read de empresa.',
  })
  @ApiResponse({ status: 409, description: 'Ya hay trabajo activo para el mismo origen.' })
  @ApiResponse({
    status: 422,
    description:
      'TASK_REFERENCE_NOT_FOUND: la referencia de origen Tareas no es una tarea de la empresa. TICKET_REFERENCE_NOT_FOUND: ticketId no es un ticket de la empresa.',
  })
  // La auditoría de la escritura la emite el servicio, sin datos del suscriptor.
  @SkipAudit()
  async createVisitRequest(
    @Body() dto: CreateVisitRequestDto,
    @CurrentUser() actor: JwtPayload,
    @RequestTenantPermissions() tenantPermissions: readonly string[] | undefined,
  ) {
    return projectVisitRequestSubscriberData(
      await this.visitRequestsService.createVisitRequest(
        toCreateVisitRequestInput(dto),
        actor,
        tenantPermissions,
      ),
      tenantPermissions,
      'record',
    );
  }

  @Get('visit-requests/filter-options')
  @Permissions(AccessPermissionKey.WFM_DISPATCH_READ)
  @ApiOperation({ summary: 'Listar opciones territoriales disponibles para solicitudes de visita' })
  @ApiResponse({ status: 200, type: VisitRequestFilterOptionsResponseDto })
  getVisitRequestFilterOptions(@Query() query: VisitRequestFilterOptionsQueryDto) {
    return this.visitRequestsService.getFilterOptions(query);
  }

  @Get('visit-requests/:id')
  @Permissions(AccessPermissionKey.WFM_VISIT_REQUESTS_READ)
  @ApiOperation({ summary: 'Obtener solicitud operativa de visita por id' })
  async getVisitRequest(
    @Param('id', ParseUUIDPipe) id: string,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return projectVisitRequestSubscriberData(
      await this.visitRequestsService.getVisitRequestById(id, permissions),
      permissions,
      'record',
    );
  }

  @Patch('visit-requests/:id/context')
  @Permissions(AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE)
  // B-06: la sede nueva la comprueba el guard con el perfil de sede; el servicio exige además la actual.
  @SiteScopedPermissions({ from: 'body', key: 'organizationSiteId' })
  @ApiOperation({
    summary: 'Completar o corregir contexto de una solicitud de visita',
    description:
      'Exige wfm.visit_requests.manage de empresa, o de la sede actual de la solicitud y de la nueva (organizationSiteId del cuerpo; una solicitud o un destino sin sede exige empresa). La sede nueva debe existir y estar activa.',
  })
  @ApiResponse({
    status: 403,
    description:
      'Sin wfm.visit_requests.manage de empresa ni de la sede actual y la nueva, u origen distinto de CRM sin wfm.dispatch.read de empresa, o cambiar o quitar ticketId sin wfm.dispatch.read de empresa.',
  })
  @ApiResponse({
    status: 409,
    description:
      'VISIT_REQUEST_REFERENCES_LOCKED (la visita en pendientes ya tiene orden de trabajo y no cambia de cliente, oportunidad, ticket ni contrato), o la sede cambió entre la lectura y la escritura.',
  })
  @ApiResponse({
    status: 422,
    description: 'TICKET_REFERENCE_NOT_FOUND: el ticketId nuevo no es un ticket de la empresa.',
  })
  // La auditoría de la escritura la emite el servicio, sin datos del suscriptor.
  @SkipAudit()
  async updateVisitRequestContext(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVisitRequestContextDto,
    @CurrentUser() actor: JwtPayload,
    @RequestTenantPermissions() tenantPermissions: readonly string[] | undefined,
  ) {
    return projectVisitRequestSubscriberData(
      await this.visitRequestsService.updateVisitRequestContext(id, dto, actor, tenantPermissions),
      tenantPermissions,
      'record',
    );
  }

  @Post('visit-requests/:id/schedule-recommendations')
  @Permissions(AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE)
  @ApiOperation({ summary: 'Obtener recomendaciones territoriales para una solicitud lista' })
  @ApiResponse({
    status: 400,
    description: 'Contexto incompleto, candidatos invalidos u horario operativo sin configurar',
  })
  async recommendVisitRequest(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecommendVisitRequestDto,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    const payload = await this.visitRequestsService.prepareVisitRequestRecommendation(
      id,
      dto,
      actor,
      permissions,
    );

    return this.scheduleRecommendationsService.recommend(payload);
  }

  @Post('visit-requests/:id/schedule')
  @Permissions(AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE)
  @ApiOperation({
    summary: 'Agendar una solicitud de visita lista para programar',
    description:
      'Acepta READY_TO_SCHEDULE y REQUIRES_RESCHEDULE. Con retryCount >= 3 exige attemptDecision FORCE_RESCHEDULE|CLOSE_CASE (ADR-077 D4).',
  })
  @ApiResponse({ status: 201, description: 'Solicitud agendada' })
  @ApiResponse({ status: 400, description: 'Datos inválidos o ' + INSTALL_REJECTION })
  @ApiResponse({ status: 404, description: 'La solicitud o la oportunidad no existe.' })
  @ApiResponse({
    status: 409,
    description:
      'Conflicto con la orden de trabajo. En DUPLICATE_ACTIVE_WORK, activeExecutionOrderId y executionOrderNumber solo salen con wfm.dispatch.read.',
  })
  async scheduleVisitRequest(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ScheduleVisitRequestDto,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return projectVisitRequestSubscriberData(
      await this.visitRequestsService.scheduleVisitRequest(id, dto, actor, permissions),
      permissions,
      'record',
    );
  }

  @Post('visit-requests/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @Permissions(AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE)
  @ApiOperation({ summary: 'Cancelar una solicitud de visita' })
  @ApiResponse({
    status: 409,
    description:
      'VISIT_REQUEST_NOT_PENDING (ya agendada, en curso o cerrada), EXECUTION_ORDER_IN_EXECUTION o TERMINAL_EXECUTION_ORDER.',
  })
  // La auditoría de la escritura la emite el servicio, sin datos del suscriptor.
  @SkipAudit()
  async cancelVisitRequest(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelVisitRequestDto,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return projectVisitRequestSubscriberData(
      await this.visitRequestsService.cancelVisitRequest(id, dto, actor, permissions),
      permissions,
      'record',
    );
  }

  @Post('visit-requests/:id/reject')
  @HttpCode(HttpStatus.OK)
  @Permissions(AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE)
  @ApiOperation({ summary: 'Rechazar una solicitud de visita' })
  @ApiResponse({
    status: 409,
    description:
      'VISIT_REQUEST_NOT_PENDING (ya agendada, en curso o cerrada), EXECUTION_ORDER_IN_EXECUTION o TERMINAL_EXECUTION_ORDER.',
  })
  // La auditoría de la escritura la emite el servicio, sin el motivo.
  @SkipAudit()
  async rejectVisitRequest(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectVisitRequestDto,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return projectVisitRequestSubscriberData(
      await this.visitRequestsService.rejectVisitRequest(id, dto, actor, permissions),
      permissions,
      'record',
    );
  }

  // ─── Schedule Events ──────────────────────────────────────────────────────

  @Post('schedule-recommendations')
  @Permissions(AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE)
  @ApiOperation({ summary: 'Obtener recomendaciones territoriales de agenda' })
  @ApiResponse({
    status: 400,
    description: 'Ventana invalida u horario operativo sin configurar',
  })
  recommendSchedule(@Body() dto: ScheduleRecommendationRequestDto) {
    return this.scheduleRecommendationsService.recommend(dto);
  }

  @Get('events')
  @Permissions(AccessPermissionKey.WFM_SCHEDULE_READ)
  @ApiOperation({
    summary: 'Listar eventos de agenda del tenant',
    description:
      'subscriberId filtra por vínculo directo o expediente CRM del suscriptor y excluye eventos originados en tickets.',
  })
  @ApiResponse({ status: 200, description: 'Lista de eventos de agenda' })
  async listEvents(
    @Query() query: ListScheduleEventsQueryDto,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return projectScheduleEventPage(
      await this.scheduleEventsService.list(query, actor, permissions),
      permissions,
      actor.sub,
    );
  }

  @Post('events')
  @Permissions(AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE)
  @ApiOperation({ summary: 'Crear evento de agenda con Work Order embebida opcional' })
  @ApiResponse({ status: 201, description: 'Evento creado' })
  @ApiResponse({
    status: 400,
    description: 'Conflicto de agenda, datos invalidos o ' + INSTALL_REJECTION,
  })
  @ApiResponse({
    status: 403,
    description:
      'Sin wfm.visit_requests.manage; o sin wfm.dispatch.read al enlazar una orden existente (executionOrderId), al enviar una Work Order embebida de origen Tareas o al enviar ticketId.',
  })
  @ApiResponse({
    status: 409,
    description:
      'Conflicto con la orden de trabajo. En DUPLICATE_ACTIVE_WORK, activeExecutionOrderId y executionOrderNumber solo salen con wfm.dispatch.read.',
  })
  @ApiResponse({ status: 404, description: 'La oportunidad no existe.' })
  @ApiResponse({
    status: 422,
    description:
      'TASK_REFERENCE_NOT_FOUND: la referencia de origen Tareas no es una tarea de la empresa. TICKET_REFERENCE_NOT_FOUND: ticketId no es un ticket de la empresa.',
  })
  // La auditoría de la escritura la emite el servicio, sin datos del suscriptor.
  @SkipAudit()
  async createEvent(
    @Body() dto: CreateScheduleEventDto,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return projectScheduleEventSubscriberData(
      await this.scheduleEventsService.create(toCreateScheduleEventInput(dto), actor, permissions),
      permissions,
      'record',
      actor.sub,
    );
  }

  // IMPORTANTE: las sub-rutas especificas deben declararse ANTES de /:id
  @Patch('events/:id/status')
  @Permissions(AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE)
  @ApiOperation({ summary: 'Transicionar estado de un evento de agenda' })
  @ApiParam({ name: 'id', format: 'uuid' })
  async transitionEventStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TransitionScheduleEventDto,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return projectScheduleEventSubscriberData(
      await this.scheduleEventsService.transitionStatus(id, dto, actor, permissions),
      permissions,
      'record',
      actor.sub,
    );
  }

  @Post('events/:id/reschedule')
  @Permissions(AccessPermissionKey.WFM_DISPATCH_MANAGE)
  @ApiOperation({
    summary:
      'Reagendar una visita conservando su estado, con motivo y, si se pide, otra persona responsable',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 201, description: 'La visita con su nuevo `updatedAt`.' })
  @ApiResponse({
    status: 400,
    description:
      'VALIDATION_ERROR (cuerpo inválido), SCHEDULE_START_IN_PAST, INSTALLATION_OUTSIDE_WINDOW o SCHEDULE_ASSIGNEE_NOT_ELIGIBLE.',
  })
  @ApiResponse({ status: 404, description: 'La visita no existe.' })
  @ApiResponse({
    status: 409,
    description:
      'SCHEDULE_EVENT_CONFLICT, SCHEDULE_EVENT_CHANGED, SCHEDULE_EVENT_NOT_RESCHEDULABLE, EXECUTION_ORDER_IN_EXECUTION, TERMINAL_EXECUTION_ORDER o EXECUTION_ORDER_ANNULLED.',
  })
  @ApiResponse({ status: 503, description: 'TENANT_SETTINGS_UNAVAILABLE.' })
  async rescheduleEvent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RescheduleEventDto,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return projectScheduleEventSubscriberData(
      await this.scheduleEventsService.reschedule(id, dto, actor),
      permissions,
      'record',
      actor.sub,
    );
  }

  @Post('events/:id/move-to-pending')
  @HttpCode(HttpStatus.OK)
  @Permissions(AccessPermissionKey.WFM_DISPATCH_MANAGE)
  @ApiOperation({
    summary: 'Retirar un evento de agenda y devolver su solicitud vinculada a pendiente',
  })
  @ApiResponse({
    status: 409,
    description:
      'VISIT_REQUEST_CLOSED (la solicitud ya está cancelada, rechazada, vencida o cerrada), EXECUTION_ORDER_IN_EXECUTION, TERMINAL_EXECUTION_ORDER o EXECUTION_ORDER_ANNULLED.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  async moveEventToPending(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MoveScheduleEventToPendingDto,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return projectVisitRequestSubscriberData(
      await this.scheduleEventsService.moveToPending(id, dto, actor),
      permissions,
      'record',
    );
  }

  @Get('events/:id')
  @Permissions(AccessPermissionKey.WFM_SCHEDULE_READ)
  @ApiOperation({ summary: 'Obtener evento de agenda por id' })
  @ApiParam({ name: 'id', format: 'uuid' })
  async getEvent(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return projectScheduleEventSubscriberData(
      await this.scheduleEventsService.getById(id, actor, permissions),
      permissions,
      'record',
      actor.sub,
    );
  }

  @Get('events/:id/reschedules')
  @Permissions(AccessPermissionKey.WFM_SCHEDULE_READ)
  @ApiOperation({
    summary: 'Historial de reagendamientos de una visita, del más reciente al más antiguo',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 200, type: [RescheduleHistoryItemDto] })
  @ApiResponse({ status: 404, description: 'La visita no existe o está fuera de tu alcance.' })
  async listEventReschedules(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return this.scheduleEventsService.listReschedules(id, actor, permissions);
  }

  @Patch('events/:id')
  @Permissions(AccessPermissionKey.WFM_DISPATCH_MANAGE)
  @ApiOperation({ summary: 'Actualizar campos editables del evento' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({
    status: 400,
    description:
      'Datos inválidos, SCHEDULE_ASSIGNEE_NOT_ELIGIBLE, ventana de instalación o, al ligar otra oportunidad, ' +
      INSTALL_REJECTION,
  })
  @ApiResponse({ status: 404, description: 'La visita o la oportunidad no existe.' })
  @ApiResponse({
    status: 409,
    description:
      'Choque de horario, EXECUTION_ORDER_SITE_MISMATCH (la sede de una visita con orden no se puede cambiar) o un rechazo de la orden vinculada.',
  })
  // La auditoría de la escritura la emite el servicio, sin datos del suscriptor.
  @SkipAudit()
  async updateEvent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateScheduleEventDto,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return projectScheduleEventSubscriberData(
      await this.scheduleEventsService.update(id, dto, actor),
      permissions,
      'record',
      actor.sub,
    );
  }

  @Delete('events/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Permissions(AccessPermissionKey.WFM_DISPATCH_MANAGE)
  @ApiOperation({
    summary: 'Cancelar una visita: la quita de la agenda y cancela su orden de trabajo',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 204, description: 'Visita cancelada.' })
  @ApiResponse({ status: 400, description: 'La visita ya está cerrada.' })
  @ApiResponse({ status: 404, description: 'La visita no existe.' })
  @ApiResponse({
    status: 409,
    description:
      'SCHEDULE_EVENT_EXPIRED (visita vencida: se decide en «Visitas sin realizar»), EXECUTION_ORDER_IN_EXECUTION (visita en camino o en progreso, u orden en curso o bloqueada), TERMINAL_EXECUTION_ORDER o EXECUTION_ORDER_EVENT_MISMATCH.',
  })
  // La auditoría de la escritura la emite el servicio, sin datos del suscriptor.
  @SkipAudit()
  async deleteEvent(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: JwtPayload) {
    await this.scheduleEventsService.cancel(id, actor);
  }

  // ─── Work Orders ──────────────────────────────────────────────────────────

  @Get('work-orders')
  @Permissions(AccessPermissionKey.WFM_SCHEDULE_READ)
  @ApiOperation({ summary: 'Listar Work Orders del tenant' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20, maximum: 100 })
  listWorkOrders(
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.workOrdersService.list(actor, permissions, {
      ...(page !== undefined ? { page: Number(page) } : {}),
      ...(limit !== undefined ? { limit: Number(limit) } : {}),
    });
  }

  // Sub-ruta especifica antes de /:id
  @Patch('work-orders/:id/status')
  @Permissions(AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE)
  @AuditOmitResponseFields('summary', 'notes')
  @ApiOperation({ summary: 'Transicionar estado de Work Order' })
  @ApiParam({ name: 'id', format: 'uuid' })
  transitionWorkOrderStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TransitionWorkOrderDto,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return this.workOrdersService.transitionStatus(id, dto, actor, permissions);
  }

  @Get('work-orders/:id')
  @Permissions(AccessPermissionKey.WFM_SCHEDULE_READ)
  @ApiOperation({ summary: 'Obtener Work Order por id' })
  @ApiParam({ name: 'id', format: 'uuid' })
  getWorkOrder(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return this.workOrdersService.getById(id, actor, permissions);
  }

  // ─── Dashboard ────────────────────────────────────────────────────────────

  @Get('dashboard/summary')
  @Permissions(AccessPermissionKey.WFM_DISPATCH_READ)
  @ApiOperation({ summary: 'Resumen del dashboard WFM para el tenant' })
  @ApiResponse({ status: 200, schema: WFM_DASHBOARD_SUMMARY_OPENAPI })
  getDashboardSummary() {
    return this.dashboardService.getSummary();
  }

  // ─── Technician Availability ──────────────────────────────────────────────

  @Get('technicians/availability')
  @Permissions(AccessPermissionKey.WFM_DISPATCH_READ)
  @ApiOperation({ summary: 'Listar disponibilidad y bloqueos de responsables operativos' })
  listAvailability(@Query() query: ListTechnicianAvailabilityQueryDto) {
    return this.technicianAvailabilityService.list(query);
  }

  @Post('technicians/availability')
  @Permissions(AccessPermissionKey.WFM_DISPATCH_MANAGE)
  @AuditOmitResponseFields('reason')
  @ApiOperation({ summary: 'Registrar disponibilidad o bloqueo de responsable operativo' })
  @ApiResponse({ status: 201, description: 'Registro creado' })
  createAvailability(
    @Body() dto: CreateTechnicianAvailabilityDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.technicianAvailabilityService.create(dto, actor);
  }

  // ─── Operational Eventualities ────────────────────────────────────────────

  @Post('operational-eventualities')
  @Permissions(AccessPermissionKey.WFM_EVENTUALITIES_MANAGE)
  @AuditOmitResponseFields('reason', 'origin')
  @ApiOperation({ summary: 'Crear eventualidad operativa puntual' })
  @ApiResponse({ status: 201, description: 'Eventualidad creada' })
  createOperationalEventuality(
    @Body() dto: CreateOperationalEventualityDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.operationalEventualitiesService.create(actor.sub, dto);
  }

  @Get('operational-eventualities')
  @Permissions(AccessPermissionKey.WFM_DISPATCH_READ)
  @ApiOperation({ summary: 'Listar eventualidades operativas del tenant' })
  @ApiQuery({ name: 'userId', required: false, type: String })
  @ApiQuery({ name: 'organizationSiteId', required: false, type: String })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20, maximum: 100 })
  listOperationalEventualities(
    @Query('userId') userId?: string,
    @Query('organizationSiteId') organizationSiteId?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.operationalEventualitiesService.findAllByTenant({
      ...(userId ? { userId } : {}),
      ...(organizationSiteId ? { organizationSiteId } : {}),
      ...(page !== undefined ? { page: Number(page) } : {}),
      ...(limit !== undefined ? { limit: Number(limit) } : {}),
    });
  }

  @Patch('operational-eventualities/:id/status')
  @Permissions(AccessPermissionKey.WFM_EVENTUALITIES_MANAGE)
  @AuditOmitResponseFields('reason', 'origin')
  @ApiOperation({ summary: 'Actualizar estado de eventualidad operativa' })
  @ApiParam({ name: 'id', format: 'uuid' })
  updateOperationalEventualityStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOperationalEventualityStatusDto,
  ) {
    return this.operationalEventualitiesService.updateStatus(id, dto);
  }

  @Delete('operational-eventualities/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Permissions(AccessPermissionKey.WFM_EVENTUALITIES_MANAGE)
  @ApiOperation({ summary: 'Eliminar (soft-delete) eventualidad operativa' })
  @ApiParam({ name: 'id', format: 'uuid' })
  async deleteOperationalEventuality(@Param('id', ParseUUIDPipe) id: string) {
    await this.operationalEventualitiesService.softDelete(id);
  }

  // ─── Non-Realization Causes (Taxonomía) ─────────────────────────────────

  @Get('non-realization-causes')
  @AnyOfPermissions(
    AccessPermissionKey.WFM_SCHEDULE_READ,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
  )
  @ApiOperation({
    summary: 'Listar causas activas de no realización de visita',
    description:
      'Catálogo de la empresa, sin datos personales. Basta leer la agenda o las órdenes de trabajo (todas o las asignadas). Si la empresa aún no tiene causas, se crean las causas base.',
  })
  async listNonRealizationCauses() {
    return this.nonRealizationCausesService.listActive();
  }

  @Post('events/:id/review-cause')
  @HttpCode(HttpStatus.OK)
  @Permissions(AccessPermissionKey.WFM_DISPATCH_MANAGE)
  @ApiOperation({
    summary: 'Revisar/reclasificar la causa de no realización de un evento (coordinador)',
    description:
      'Persiste la causa autoritativa y notes del coordinador. Para eventos EXPIRED exige decision RESCHEDULE|CLOSE_CASE (ADR-077 D7).',
  })
  @ApiResponse({
    status: 409,
    description:
      'SCHEDULE_EVENT_NOT_UNPERFORMED: la visita no está vencida ni cerrada como no realizada.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  async reviewNonRealizationCause(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewNonRealizationDto,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return projectScheduleEventSubscriberData(
      await this.reviewCause(id, dto, actor),
      permissions,
      'record',
      actor.sub,
    );
  }

  /**
   * Revisión del coordinador: confirma la causa del técnico o la reclasifica.
   * La clasificación del coordinador es autoritativa para SLA, intentos y métricas.
   * ADR-077 D2.
   */
  private async reviewCause(eventId: string, dto: ReviewNonRealizationDto, actor: JwtPayload) {
    return this.scheduleEventsService.reviewNonRealizationCause(eventId, dto, actor);
  }
}

documentRoutePermissions(WfmController);
