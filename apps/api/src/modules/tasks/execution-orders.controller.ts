import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Redirect,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  AccessPermissionKey,
  EXECUTION_ORDER_HISTORY_RETENTION_FILTERS,
  EXECUTION_ORDER_QUEUES,
  ExecutionOrderResult,
  ExecutionOrderStatus,
  WfmWorkType,
  type ExecutionOrderBlockActor,
  type ExecutionOrderLastBlock,
} from '@iwana/shared';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import {
  ReadScopePermissions,
  RequestAccessScope,
  type ReadAccessScope,
} from '../access-control/decorators/read-scope-permissions.decorator';
import { RequestPermissions } from '../access-control/decorators/request-permissions.decorator';
import { SiteScopedPermissions } from '../access-control/decorators/site-scoped-permissions.decorator';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import {
  AnnulExecutionOrderDto,
  AnnulExecutionOrderInput,
  AnnulExecutionOrderSchema,
  CloseExecutionOrderDto,
  DispatchExecutionOrderDto,
  DispatchExecutionOrderInput,
  DispatchExecutionOrderReceiptDto,
  DispatchExecutionOrderSchema,
  ExecutionOrderCommandReceiptDto,
  ExecutionOrderDetailResponseDto,
  RegisterExecutionOrderItemUsageDto,
  ReverseExecutionOrderItemUsageDto,
  ReverseExecutionOrderItemUsageInput,
  ReverseExecutionOrderItemUsageSchema,
  RegisterFieldWorkDto,
  UpdateFieldWorkDto,
  StartExecutionOrderDto,
  AssignExecutionOrderDto,
  AssignExecutionOrderSchema,
  BlockExecutionOrderDto,
  BlockExecutionOrderSchema,
  UnblockExecutionOrderDto,
  UnblockExecutionOrderSchema,
  UnblockSupervisedExecutionOrderDto,
  UnblockSupervisedExecutionOrderSchema,
  ExtendExecutionOrderRetentionDto,
  ExtendExecutionOrderRetentionSchema,
  RegisterEvidenceDto,
  RegisterEvidenceSchema,
  ListExecutionOrderEvidencesQueryDto,
  ListExecutionOrderEvidencesSchema,
  ExecutionOrderEvidencePageDto,
  ListExecutionOrderEntriesQueryDto,
  ListExecutionOrderEntriesSchema,
  ExecutionOrderActivityPageDto,
  ExecutionOrderItemUsagePageDto,
  FollowUpDto,
  RedriveExecutionOrderEventDto,
  RedriveExecutionOrderEventSchema,
  FollowUpSchema,
  StartExecutionOrderSchema,
  RegisterFieldWorkSchema,
  UpdateFieldWorkSchema,
  RegisterExecutionOrderItemUsageSchema,
  CloseExecutionOrderSchema,
  ListExecutionOrdersQueryDto,
  ListExecutionOrdersQuerySchema,
  ExecutionOrderListPageDto,
} from './dto/execution-orders.dto';
import type { ExecutionOrderCommandContext } from './services/execution-order-reliability.service';
import {
  ExecutionOrdersService,
  readTemplateRequirementsSnapshot,
} from './services/execution-orders.service';
import { ExecutionOrderInventoryReconciliationService } from './services/execution-order-inventory-reconciliation.service';
import { ExecutionOrderProjectionConvergenceService } from './services/execution-order-projection-convergence.service';
import { ExecutionOrderConsoleLinksService } from './services/execution-order-console-links.service';
import { ExecutionOrderAccessGuard } from './guards/execution-order-access.guard';
import { ExecutionOrderTenantScoped } from './guards/execution-order-tenant-scoped.decorator';
import { UsersService } from '../users/users.service';
import { SkipThrottle } from '@nestjs/throttler';
import { TenantAwareThrottlerGuard } from './guards/tenant-aware-throttler.guard';
import { ExecutionOrderResponseHeadersInterceptor } from './interceptors/execution-order-response-headers.interceptor';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';
import { documentRoutePermissions } from '../access-control/decorators/document-route-permissions';

const BLOCK_CONFLICT_DESCRIPTION =
  'EXECUTION_ORDER_STATUS_NOT_ALLOWED: bloquear exige la orden en progreso y desbloquear, bloqueada. ' +
  'TERMINAL_EXECUTION_ORDER: ya está cerrada. VERSION_CONFLICT: otro actor la modificó.';

/** La auditoría guarda la respuesta: sin recortarla quedarían la dirección y las notas del cliente. */
const toCommandReceipt = (order: {
  id: string;
  status: ExecutionOrderStatus;
  version: number;
}): ExecutionOrderCommandReceiptDto => ({
  id: order.id,
  status: order.status,
  version: order.version,
});

@ApiTags('tasks-execution-orders')
/**
 * Las rutas operativas quedan fuera del `ThrottlerGuard` global (100 req/min) y
 * su autoridad de cuota es `TenantAwareThrottlerGuard`.
 *
 * Los guards globales corren ANTES que los de controlador, así que el techo de
 * 100 cortaba en la petición 101 y volvía inalcanzable el contrato de 120
 * req/min de `eo-lightweight-read`: un cliente con cuota de 120 recibía 429 a
 * partir de la 101, y ese 429 llegaba sin las cabeceras `X-RateLimit-*` porque
 * las emite el guard específico, que ya no se ejecutaba.
 *
 * Saltarse el global aquí NO deja hueco: `resolveBucket` clasifica toda
 * petición de estos controladores en uno de los tres buckets —evidencia (10),
 * comando sensible (20) o lectura ligera (120)—, los tres con límite definido,
 * y el guard falla cerrado si Redis no responde. La protección resultante es
 * más estricta y más fina que la global, no menos.
 */
// El nombre importa: `ThrottlerModule.forRoot` declara el throttler como
// `global`, y el guard busca el metadato `THROTTLER:SKIP` + ese nombre. Un
// `@SkipThrottle()` sin argumentos marca `default` y NO surtiría efecto.
@SkipThrottle({ global: true })
@ApiBearerAuth('access-token')
@UseGuards(
  JwtAuthGuard,
  AudienceGuard,
  // JWT debe ejecutarse primero para poblar actor y tenant; este guard queda
  // antes de los guards de permisos/ABAC que pueden consultar la base de datos.
  TenantAwareThrottlerGuard,
  RolesGuard,
  PermissionsGuard,
  ExecutionOrderAccessGuard,
)
@UseInterceptors(ExecutionOrderResponseHeadersInterceptor)
@Controller('tasks/execution-orders')
@TenantAudience()
export class ExecutionOrdersController {
  private readonly logger = new Logger(ExecutionOrdersController.name);

  constructor(
    private readonly executionOrdersService: ExecutionOrdersService,
    private readonly projectionConvergenceService: ExecutionOrderProjectionConvergenceService,
    @Optional()
    private readonly inventoryReconciliationService?: ExecutionOrderInventoryReconciliationService,
    // SEC-D4 (C1): el detalle resuelve `displayLabel` con el mismo lookup del
    // listado. Opcional para no romper los specs que construyen el controlador
    // sin el módulo de usuarios; sin él, el assignee se emite con su id.
    @Optional()
    private readonly usersService?: UsersService,
    // Contrato v1.8 (spec 2026-11-18 §4): enlaces y cliente de la consola.
    // Opcional para los specs que construyen el controlador sin él: sin el
    // servicio los tres campos salen `null` (fail-closed).
    @Optional()
    private readonly consoleLinksService?: ExecutionOrderConsoleLinksService,
  ) {}

  /**
   * Bandeja de OT de ejecución (MOD11 F1, spec §4.7.1).
   *
   * Declarado ANTES de las rutas `:id/*` por convención del archivo. Exige
   * `@ExecutionOrderTenantScoped()`: sin él, `ExecutionOrderAccessGuard` es
   * deny-by-default en rutas sin `:id` (403). Con él, el guard no hace ABAC y
   * el scoping por actor vive en el `WHERE` de `ExecutionOrdersService.list()`
   * (directriz D1, réplica de la lectura del detalle).
   *
   * Bucket de throttling (directriz D3): GET sin `/evidence` →
   * `eo-lightweight-read` (120 req/min) en `TenantAwareThrottlerGuard`.
   *
   * Con `sortableFields: []`, OpenAPI NO anuncia `sortBy`/`sortDir`
   * (ADR-065 §22-bis punto 3): el schema Zod los acepta, el servicio los
   * ignora y aquí no se declaran como `@ApiQuery`.
   */
  @Get()
  @ExecutionOrderTenantScoped()
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    assigned: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
  })
  @SiteScopedPermissions({ from: 'query', key: 'organizationSiteId' })
  @ApiOperation({ summary: 'Listar OT de ejecución del tenant (bandeja)' })
  @ApiQuery({ name: 'status', required: false, enum: ExecutionOrderStatus })
  @ApiQuery({ name: 'result', required: false, enum: ExecutionOrderResult })
  @ApiQuery({ name: 'workType', required: false, enum: WfmWorkType })
  @ApiQuery({
    name: 'assigneeId',
    required: false,
    type: String,
    description: 'Técnico o cuadrilla.',
  })
  @ApiQuery({ name: 'organizationSiteId', required: false, type: String })
  @ApiQuery({ name: 'ticketId', required: false, type: String })
  @ApiQuery({ name: 'taskId', required: false, type: String })
  @ApiQuery({ name: 'visitRequestId', required: false, type: String })
  @ApiQuery({
    name: 'windowFrom',
    required: false,
    type: String,
    description: 'ISO 8601, sobre la ventana planificada.',
  })
  @ApiQuery({
    name: 'windowTo',
    required: false,
    type: String,
    description: 'ISO 8601, sobre la ventana planificada.',
  })
  @ApiQuery({
    name: 'queue',
    required: false,
    enum: EXECUTION_ORDER_QUEUES,
    description:
      'Cola de la bandeja (v1.1), combinable con los demás filtros. Con cola la respuesta incluye `queueCounts`; sin ella la respuesta no cambia. v1.2: `OVERDUE` (activa con la ventana ya terminada) y orden por cola, con desempate por id: `OVERDUE` por fin de ventana ascendente; `ACTIVE`, `MINE`, `UNASSIGNED` y `TODAY` por inicio ascendente, sin ventana al final; `TO_SCHEDULE` por creación ascendente; `ALL` y sin cola, inicio descendente, sin ventana primero.',
  })
  @ApiQuery({
    name: 'number',
    required: false,
    type: String,
    description: 'Búsqueda parcial por número de OT (v1.1). Solo el número, nunca el cliente.',
  })
  @ApiQuery({
    name: 'historyRetention',
    required: false,
    enum: EXECUTION_ORDER_HISTORY_RETENTION_FILTERS,
    description:
      'Historial por vencer (v1.3): órdenes terminadas cuyo historial vence después de ahora y dentro de 30 días, contando las ampliaciones. Incluye las anuladas solo para quien ve todas las órdenes y ordena por vencimiento ascendente, también con `queue`.',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, minimum: 1, maximum: 100, example: 20 })
  @ApiOkResponse({ type: ExecutionOrderListPageDto })
  async list(
    @Query(new ZodValidationPipe(ListExecutionOrdersQuerySchema))
    query: ListExecutionOrdersQueryDto,
    @CurrentUser() actor: JwtPayload,
    @RequestAccessScope() scope: ReadAccessScope,
  ) {
    return this.executionOrdersService.list(query, actor, scope);
  }

  /**
   * MOD11 E2/H1 — puerta de despacho (ADR-091 §D1, spec §3.1/§3.6.1/§3.8).
   *
   * Solo coordinación (supervisión): el técnico/contratista no despacha —una
   * OT en `CREATED` es invisible para él por dictamen sec-eng y crearía
   * trabajo que no puede ver—. `@ExecutionOrderTenantScoped()` porque la ruta
   * no lleva `:id`: sin él el guard es deny-by-default (403); con él, el
   * guard retorna sin ABAC y el alcance lo valida el servicio con
   * `assertSupervisionScope` sobre la sede declarada, ANTES de insertar
   * (fail-closed 404; un rechazo nunca quema el origen). El input es
   * estricto y sin ventana/evento/responsable: el despacho no es agenda por
   * otra puerta (riesgo R1 del plan).
   */
  @Post('dispatch')
  @ExecutionOrderTenantScoped()
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Despachar OT de ejecución sin cita (origen + sitio)' })
  @ApiOkResponse({ type: DispatchExecutionOrderReceiptDto })
  @ApiUnprocessableEntityResponse({
    description:
      'TASK_REFERENCE_NOT_FOUND: la referencia de la tarea (originRefId con origen Tareas, o taskId) no es una tarea de la empresa. TICKET_REFERENCE_NOT_FOUND: ticketId no es un ticket de la empresa.',
  })
  async dispatch(
    @Body(new ZodValidationPipe(DispatchExecutionOrderSchema))
    dto: DispatchExecutionOrderDto & DispatchExecutionOrderInput,
    @CurrentUser() actor: JwtPayload,
  ): Promise<DispatchExecutionOrderReceiptDto> {
    return this.executionOrdersService.dispatchFromCoordination(dto, actor);
  }

  @Get(':id/evidences')
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    assigned: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
  })
  @ApiOperation({ summary: 'Listar evidencias autorizadas de la OT' })
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, minimum: 1, maximum: 100, example: 25 })
  @ApiOkResponse({ type: ExecutionOrderEvidencePageDto })
  async listEvidences(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(ListExecutionOrderEvidencesSchema))
    query: ListExecutionOrderEvidencesQueryDto,
  ) {
    return this.executionOrdersService.listEvidences(id, query);
  }

  @Get(':id')
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    assigned: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
  })
  @ApiOperation({ summary: 'Obtener OT de ejecución por id' })
  @ApiOkResponse({ type: ExecutionOrderDetailResponseDto })
  async getById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() requestPermissions: readonly string[] | undefined,
  ): Promise<ExecutionOrderDetailResponseDto> {
    // D-7: se decide con los permisos del request; sin ellos, ninguno.
    const permissions = new Set(requestPermissions ?? []);
    const order = await this.executionOrdersService.getById(id);
    const snapshotRequirements = readTemplateRequirementsSnapshot(
      order.templateRequirementsSnapshot,
    );
    const template =
      order.templateId !== null &&
      order.templateKey !== null &&
      order.templateVersionNumber !== null &&
      order.templateLabel !== null
        ? {
            id: order.templateId,
            key: order.templateKey,
            version: order.templateVersionNumber,
            label: order.templateLabel,
            // Snapshot inmutable (DATA-P1-3): el checklist de la OT se sirve
            // congelado, sin depender del catálogo vivo de plantillas.
            ...(snapshotRequirements !== null ? { requirements: snapshotRequirements } : {}),
          }
        : null;
    const completion = await this.executionOrdersService.getCompletion(order.id);
    const hasReversibleUsage =
      permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE) &&
      typeof this.executionOrdersService.hasReversibleItemUsage === 'function'
        ? await this.executionOrdersService.hasReversibleItemUsage(order.id)
        : false;
    const supervision = permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE)
      ? await this.executionOrdersService.getSupervisionContext(order, actor)
      : undefined;
    const historyRetention = await this.executionOrdersService.getHistoryRetention(order);
    const lastBlock = await this.executionOrdersService.getLastBlock(order.id);
    const labels = await this.resolveDisplayLabels([order.assignedTechnicianId]);
    const names = await this.resolveDisplayLabels(
      [lastBlock?.blockedBy?.id, lastBlock?.resolution?.resolvedBy?.id],
      'findDisplayNamesByIds',
    );
    const startedAt = this.dateOrString(order.startedAt);
    const closedAt = this.dateOrString(order.closedAt);
    // MOD11 E2 (contrato shared v1.3): el detalle tolera la OT sin cita y
    // responde 200 con `eventId: null` y `window: null`. La presentación «sin
    // ventana» es de E4; aquí solo se garantiza no romper la pantalla.
    const windowStartAt = this.dateOrString(order.plannedWindowStartAt);
    const windowEndAt = this.dateOrString(order.plannedWindowEndAt);
    return {
      id: order.id,
      number: order.executionOrderNumber,
      version: order.version,
      status: order.status,
      // MOD11 T2 (CA-09): la anulada se distingue aquí de la cancelada.
      annulled: order.isAnnulled ?? false,
      ...(order.result ? { result: order.result } : {}),
      workType: order.workType,
      template,
      schedule: {
        eventId: order.scheduleEventId ?? null,
        window:
          windowStartAt && windowEndAt ? { startAt: windowStartAt, endAt: windowEndAt } : null,
      },
      ...this.buildAssigneeView(order, labels),
      // H-1 (contrato v1.8): solo el municipio; sin caer al nombre del cliente
      // guardado en la OT, que puede ser de un titular bloqueado o suprimido.
      site: { id: order.id, label: order.municipality ?? null },
      completion: {
        progress: completion.progress,
        completed: completion.completed ?? 0,
        total: completion.total ?? 0,
        ...(completion.requirements ? { requirements: completion.requirements } : {}),
        ...(startedAt ? { startedAt } : {}),
        ...(closedAt ? { closedAt } : {}),
      },
      syncState: await this.executionOrdersService.getSyncState(order.id),
      inventoryReconciliation:
        (await this.inventoryReconciliationService?.getInventoryReconciliation(order.id)) ??
        'NOT_REQUIRED',
      allowedActions: this.executionOrdersService.computeAllowedActions(
        order,
        actor,
        permissions,
        hasReversibleUsage,
        supervision,
        historyRetention,
      ),
      lastBlock: this.labelLastBlock(lastBlock, names),
      ...(historyRetention ? { historyRetention } : {}),
      createdAt: this.dateOrString(order.createdAt) ?? '',
      updatedAt: this.dateOrString(order.updatedAt) ?? '',
      ...(this.consoleLinksService
        ? await this.consoleLinksService.resolve(order, permissions)
        : { subscriber: null, sourceTicket: null, visit: null }),
    };
  }

  @Get(':id/activities')
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    assigned: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
  })
  @ApiOperation({ summary: 'Listar actividades registradas en la OT' })
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, minimum: 1, maximum: 100, example: 25 })
  @ApiOkResponse({ type: ExecutionOrderActivityPageDto })
  async listActivities(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(ListExecutionOrderEntriesSchema))
    query: ListExecutionOrderEntriesQueryDto,
  ) {
    return this.executionOrdersService.listActivities(id, query);
  }

  @Get(':id/item-usage')
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    assigned: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
  })
  @ApiOperation({ summary: 'Listar consumos e instalaciones registradas en la OT' })
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, minimum: 1, maximum: 100, example: 25 })
  @ApiOkResponse({ type: ExecutionOrderItemUsagePageDto })
  async listItemUsage(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(ListExecutionOrderEntriesSchema))
    query: ListExecutionOrderEntriesQueryDto,
  ) {
    return this.executionOrdersService.listItemUsage(id, query);
  }

  @Post(':id/start')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Iniciar OT de ejecución' })
  @ApiConflictResponse({
    description:
      'EXECUTION_ORDER_STATUS_NOT_ALLOWED: solo desde creada, asignada o en ruta. ' +
      'TERMINAL_EXECUTION_ORDER: ya está cerrada. VERSION_CONFLICT: otro actor la modificó.',
  })
  start(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(StartExecutionOrderSchema)) dto: StartExecutionOrderDto,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') idempotencyKey?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.executionOrdersService.start(
      id,
      dto,
      actor,
      this.commandContext(ifMatch, idempotencyKey, correlationId),
    );
  }

  @Patch(':id/activities/:activityId')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE)
  @ApiOperation({ summary: 'Modificar trabajo realizado registrado' })
  async updateFieldWork(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('activityId', ParseUUIDPipe) activityId: string,
    @Body(new ZodValidationPipe(UpdateFieldWorkSchema)) dto: UpdateFieldWorkDto,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
  ) {
    return this.executionOrdersService.updateFieldWorkActivity(
      id,
      activityId,
      dto,
      actor,
      this.commandContext(ifMatch, undefined, undefined),
    );
  }

  @Delete(':id/activities/:activityId')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar trabajo realizado registrado' })
  async deleteFieldWork(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('activityId', ParseUUIDPipe) activityId: string,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
  ) {
    await this.executionOrdersService.deleteFieldWorkActivity(
      id,
      activityId,
      actor,
      this.commandContext(ifMatch, undefined, undefined),
    );
  }

  @Post(':id/field-work')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE)
  @ApiOperation({ summary: 'Registrar trabajo realizado en campo' })
  registerFieldWork(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(RegisterFieldWorkSchema)) dto: RegisterFieldWorkDto,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') idempotencyKey?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.executionOrdersService.registerFieldWork(
      id,
      dto,
      actor,
      this.commandContext(ifMatch, idempotencyKey, correlationId),
    );
  }

  @Post(':id/item-usage')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE)
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Registrar consumo o instalación desde custodia técnica' })
  registerItemUsage(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(RegisterExecutionOrderItemUsageSchema))
    dto: RegisterExecutionOrderItemUsageDto,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') idempotencyKey?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.executionOrdersService.registerItemUsage(
      id,
      {
        ...dto,
        quantity: dto.quantity,
        technicianCustodyId: dto.technicianCustodyId,
        serialNumber: dto.serialNumber ?? null,
      },
      actor,
      this.commandContext(ifMatch, idempotencyKey, correlationId),
    );
  }

  @Post(':id/item-usage/:usageId/reversal')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE)
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Solicitar el reverso supervisado de un consumo de inventario' })
  reverseItemUsage(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('usageId', ParseUUIDPipe) usageId: string,
    @Body(new ZodValidationPipe(ReverseExecutionOrderItemUsageSchema))
    dto: ReverseExecutionOrderItemUsageDto & ReverseExecutionOrderItemUsageInput,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') idempotencyKey?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.executionOrdersService.reverseItemUsage(
      id,
      usageId,
      dto,
      actor,
      this.commandContext(ifMatch, idempotencyKey, correlationId),
    );
  }

  @Post(':id/close')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cerrar OT de ejecución' })
  @ApiConflictResponse({
    description:
      'EXECUTION_ORDER_NOT_IN_PROGRESS: la orden no está en progreso. ' +
      'TERMINAL_EXECUTION_ORDER: ya está cerrada. VERSION_CONFLICT: otro actor la modificó.',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'CLOSURE_GATE_INCOMPLETE: faltan requisitos. Con result NOT_EXECUTED: ' +
      'CLOSE_NOT_EXECUTED_REASON_REQUIRED (sin causa), CLOSE_NOT_EXECUTED_REASON_INVALID (causa ' +
      'inexistente, inactiva o ajena), CLOSE_NOT_EXECUTED_EVIDENCE_REQUIRED (la causa exige una ' +
      'evidencia PHOTO con requirementKey NON_REALIZATION_EVIDENCE) y ' +
      'CLOSE_NOT_EXECUTED_HAS_INSTALLED_EQUIPMENT.',
  })
  close(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(CloseExecutionOrderSchema)) dto: CloseExecutionOrderDto,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') idempotencyKey?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.executionOrdersService.close(
      id,
      dto,
      actor,
      this.commandContext(ifMatch, idempotencyKey, correlationId),
    );
  }

  /**
   * MOD11 T2 — anulación por error (ADR-090 §D3, CA-09/CA-10).
   *
   * Solo supervisión con motivo obligatorio. Alcanza a la OT despachada sin
   * cita (no exige evento ni asignación) y a cualquier OT no terminal. La
   * anulada queda en `CANCELLED` + `annulled: true`: libera su origen, sale
   * de la bandeja y permanece consultable. El guard impone el alcance sobre
   * la sede vía `SUPERVISE` (mismo camino que `assign`); el servicio lo
   * revalida como en `createFollowUp`.
   */
  @Post(':id/annul')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Anular OT por error de creación (supervisión + motivo)',
    description:
      'Cancela la visita abierta y devuelve su solicitud a «por programar» en la misma transacción. Una visita vencida no cambia. La tarea vinculada tampoco.',
  })
  @ApiOkResponse({ type: ExecutionOrderCommandReceiptDto })
  @ApiBadRequestResponse({
    description: 'Motivo de menos de 10 o más de 500 caracteres, o con datos personales.',
  })
  @ApiNotFoundResponse({ description: 'La orden no existe o el actor no supervisa su sede.' })
  @ApiConflictResponse({
    description:
      'TERMINAL_EXECUTION_ORDER: ya está cerrada o anulada. VERSION_CONFLICT: otro actor la modificó. ' +
      'EXECUTION_ORDER_EVENT_MISMATCH: la visita ya no apunta a esta orden.',
  })
  async annul(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(AnnulExecutionOrderSchema))
    dto: AnnulExecutionOrderDto & AnnulExecutionOrderInput,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') key?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ): Promise<ExecutionOrderCommandReceiptDto> {
    return toCommandReceipt(
      await this.executionOrdersService.annul(
        id,
        dto,
        actor,
        this.commandContext(ifMatch, key, correlationId),
      ),
    );
  }

  @Post(':id/assign')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Asignar o reasignar OT de ejecución (supervisión)',
    description:
      'Solo creada, asignada, en ruta o bloqueada. La bloqueada sigue bloqueada, conserva su hora de inicio y exige motivo.',
  })
  @ApiOkResponse({ type: ExecutionOrderCommandReceiptDto })
  @ApiBadRequestResponse({
    description: 'REASSIGN_REASON_REQUIRED: falta el motivo al reasignar una orden bloqueada.',
  })
  @ApiNotFoundResponse({ description: 'La orden no existe o el actor no supervisa su sede.' })
  @ApiConflictResponse({
    description:
      'EXECUTION_ORDER_STATUS_NOT_ALLOWED: el estado no lo admite. TERMINAL_EXECUTION_ORDER: ya está ' +
      'cerrada. VERSION_CONFLICT: otro actor la modificó. SCHEDULE_EVENT_CONFLICT: la persona ya ' +
      'tiene una visita en ese horario. EXECUTION_ORDER_EVENT_MISMATCH: la visita no es de esta orden.',
  })
  async assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(AssignExecutionOrderSchema)) dto: AssignExecutionOrderDto,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') key?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ): Promise<ExecutionOrderCommandReceiptDto> {
    return toCommandReceipt(
      await this.executionOrdersService.assign(
        id,
        dto,
        actor,
        this.commandContext(ifMatch, key, correlationId),
      ),
    );
  }

  @Post(':id/evidence-assets')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE)
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 25 * 1024 * 1024 }, // 25 MB max
    }),
  )
  @ApiOperation({ summary: 'Subir asset de evidencia con cuarentena' })
  async createEvidenceAsset(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') idempotencyKey?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    if (!file) {
      throw new BadRequestException({
        code: 'EVIDENCE_FILE_REQUIRED',
        message: 'Se requiere un archivo en el campo multipart "file".',
      });
    }
    // El multipart parser de NestJS ya valida MIME declarado por el cliente,
    // pero la validación real por magic bytes ocurre en el puerto de Media.
    return this.executionOrdersService.createEvidenceAssetReceipt(
      id,
      file,
      actor,
      this.commandContext(ifMatch, idempotencyKey, correlationId),
    );
  }

  @Get(':id/evidence-assets/:mediaAssetId')
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    assigned: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
  })
  @ApiOperation({ summary: 'Consultar estado del recibo de asset de evidencia' })
  getEvidenceAsset(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('mediaAssetId', ParseUUIDPipe) mediaAssetId: string,
  ) {
    return this.executionOrdersService.getEvidenceAssetReceipt(id, mediaAssetId);
  }

  @Get(':id/evidence-assets/:mediaAssetId/content')
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    assigned: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
  })
  @Redirect()
  @ApiOperation({ summary: 'Descargar contenido de asset de evidencia (302 signed URL)' })
  async getEvidenceContent(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('mediaAssetId', ParseUUIDPipe) mediaAssetId: string,
  ) {
    const signedUrl = await this.executionOrdersService.getEvidenceContentRedirect(
      id,
      mediaAssetId,
    );
    return { url: signedUrl, statusCode: 302 };
  }

  @Post(':id/evidence')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE)
  @ApiOperation({ summary: 'Registrar evidencia vinculando un asset AVAILABLE' })
  registerEvidence(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(RegisterEvidenceSchema)) dto: RegisterEvidenceDto,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') key?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.executionOrdersService.registerEvidence(
      id,
      dto,
      actor,
      this.commandContext(ifMatch, key, correlationId),
    );
  }

  @Post(':id/block')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bloquear OT en progreso (quien la ejecuta)' })
  @ApiOkResponse({ type: ExecutionOrderCommandReceiptDto })
  @ApiBadRequestResponse({
    description: 'Motivo fuera de la lista, nota ausente con OTHER o nota con datos personales.',
  })
  @ApiConflictResponse({ description: BLOCK_CONFLICT_DESCRIPTION })
  async block(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(BlockExecutionOrderSchema)) dto: BlockExecutionOrderDto,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') key?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ): Promise<ExecutionOrderCommandReceiptDto> {
    return toCommandReceipt(
      await this.executionOrdersService.block(
        id,
        dto,
        actor,
        this.commandContext(ifMatch, key, correlationId),
      ),
    );
  }

  @Post(':id/unblock')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Desbloquear OT (quien la ejecuta)' })
  @ApiOkResponse({ type: ExecutionOrderCommandReceiptDto })
  @ApiBadRequestResponse({
    description: 'Solución fuera de la lista, nota ausente con OTHER o nota con datos personales.',
  })
  @ApiConflictResponse({ description: BLOCK_CONFLICT_DESCRIPTION })
  async unblock(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UnblockExecutionOrderSchema)) dto: UnblockExecutionOrderDto,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') key?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ): Promise<ExecutionOrderCommandReceiptDto> {
    return toCommandReceipt(
      await this.executionOrdersService.unblock(
        id,
        dto,
        actor,
        this.commandContext(ifMatch, key, correlationId),
      ),
    );
  }

  @Post(':id/unblock-supervised')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Desbloquear OT por supervisión de la sede (nota obligatoria)' })
  @ApiOkResponse({ type: ExecutionOrderCommandReceiptDto })
  @ApiBadRequestResponse({
    description: 'Solución fuera de la lista, nota ausente o nota con datos personales.',
  })
  @ApiNotFoundResponse({ description: 'La orden no existe o el actor no supervisa su sede.' })
  @ApiConflictResponse({ description: BLOCK_CONFLICT_DESCRIPTION })
  async unblockSupervised(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UnblockSupervisedExecutionOrderSchema))
    dto: UnblockSupervisedExecutionOrderDto,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') key?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ): Promise<ExecutionOrderCommandReceiptDto> {
    return toCommandReceipt(
      await this.executionOrdersService.unblockSupervised(
        id,
        dto,
        actor,
        this.commandContext(ifMatch, key, correlationId),
      ),
    );
  }

  @Post(':id/extend-retention')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Ampliar el plazo del historial de una orden terminada (supervisión)',
    description:
      'Suma 6 o 12 meses al plazo tras el que se borran motivos, autores y notas, hasta 24 por orden.',
  })
  @ApiOkResponse({ type: ExecutionOrderCommandReceiptDto })
  @ApiBadRequestResponse({ description: 'Meses distintos de 6 o 12, o motivo fuera de la lista.' })
  @ApiNotFoundResponse({ description: 'La orden no existe o el actor no supervisa su sede.' })
  @ApiConflictResponse({
    description:
      'EXECUTION_ORDER_STATUS_NOT_ALLOWED: la orden no está terminada. ' +
      'EXECUTION_ORDER_HISTORY_PURGED: el historial ya se borró o su plazo venció. ' +
      'EXECUTION_ORDER_RETENTION_LIMIT_REACHED: supera los 24 meses ampliados. ' +
      'VERSION_CONFLICT: otro actor la modificó.',
  })
  async extendRetention(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ExtendExecutionOrderRetentionSchema))
    dto: ExtendExecutionOrderRetentionDto,
    @CurrentUser() actor: JwtPayload,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') key?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ): Promise<ExecutionOrderCommandReceiptDto> {
    return toCommandReceipt(
      await this.executionOrdersService.extendRetention(
        id,
        dto,
        actor,
        this.commandContext(ifMatch, key, correlationId),
      ),
    );
  }

  @Post(':id/follow-ups')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Devolver la visita a programación (supervisión)',
    description:
      'Solo desde una orden completada con observaciones cuya solicitud de visita siga cerrada y apunte a ella. Al agendar de nuevo nace otra orden.',
  })
  @ApiCreatedResponse({ description: 'Devolución aceptada; se proyecta en segundo plano.' })
  @ApiNotFoundResponse({ description: 'La orden no existe o el actor no supervisa su sede.' })
  @ApiConflictResponse({
    description:
      'FOLLOW_UP_NOT_ALLOWED: la orden o su solicitud de visita no lo admiten, o ya hay una devolución en curso.',
  })
  createFollowUp(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(FollowUpSchema)) dto: FollowUpDto,
    @CurrentUser() actor: JwtPayload,
    @Headers('idempotency-key') key?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.executionOrdersService.createFollowUp(
      id,
      dto,
      actor,
      this.commandContext(undefined, key, correlationId, false),
    );
  }

  @Post('events/:eventId/redrive')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_EVENTS_REDRIVE)
  @HttpCode(HttpStatus.ACCEPTED)
  redrive(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body(new ZodValidationPipe(RedriveExecutionOrderEventSchema))
    dto: RedriveExecutionOrderEventDto,
    @CurrentUser() actor: JwtPayload,
    @Headers('idempotency-key') key?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    if (!key) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Idempotency-Key es obligatorio para redrive.',
      });
    }
    return this.executionOrdersService.redriveEvent(
      eventId,
      dto,
      actor,
      this.commandContext(undefined, key, correlationId, false),
    );
  }

  /** PLAT-P1-04: Health del relay de eventos outbox. */
  @Get('health/relay')
  @ExecutionOrderTenantScoped()
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_RELAY_HEALTH_READ)
  @ApiOperation({ summary: 'Estado del relay de eventos outbox' })
  async getRelayHealth() {
    return this.projectionConvergenceService.getRelayHealth();
  }

  /** Reconcilia las proyecciones de una OT. Solo supervisores. */
  @Get(':id/reconciliation')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_RECONCILE)
  @ApiOperation({ summary: 'Verificar convergencia de proyecciones de la OT' })
  async reconcileOrder(@Param('id', ParseUUIDPipe) id: string) {
    return this.projectionConvergenceService.reconcileOrder(id);
  }

  /**
   * C1 (spec §2.1 A1/A2): el detalle resuelve `displayLabel` con el mismo
   * lookup batch del listado (`UsersService.findDisplayLabelsByIds`, una sola
   * resolución por petición de detalle) y emite la rama CREW que hoy falta.
   * Si la etiqueta no se puede resolver, el assignee se emite igualmente con
   * su id: degradar a "sin responsable" es el defecto que esta fase corrige.
   */
  private buildAssigneeView(
    order: { assignedTechnicianId: string | null; assignedCrewId: string | null },
    labels: ReadonlyMap<string, string>,
  ): Pick<ExecutionOrderDetailResponseDto, 'assignee'> {
    const technicianId = order.assignedTechnicianId;
    if (technicianId) {
      return { assignee: { type: 'TECHNICIAN', ...this.withLabel(technicianId, labels) } };
    }
    if (order.assignedCrewId) {
      return { assignee: { type: 'CREW', id: order.assignedCrewId } };
    }
    return {};
  }

  private labelLastBlock(
    lastBlock: ExecutionOrderLastBlock | null,
    labels: ReadonlyMap<string, string>,
  ): ExecutionOrderLastBlock | null {
    if (!lastBlock) return null;
    const { blockedBy, resolution } = lastBlock;
    return {
      ...lastBlock,
      blockedBy: blockedBy && this.withLabel(blockedBy.id, labels),
      resolution: resolution && {
        ...resolution,
        resolvedBy: resolution.resolvedBy && this.withLabel(resolution.resolvedBy.id, labels),
      },
    };
  }

  private withLabel(id: string, labels: ReadonlyMap<string, string>): ExecutionOrderBlockActor {
    const displayLabel = labels.get(id);
    return { id, ...(displayLabel ? { displayLabel } : {}) };
  }

  private async resolveDisplayLabels(
    candidates: ReadonlyArray<string | null | undefined>,
    // `findDisplayNamesByIds` nunca da el correo: quien no tiene nombre queda solo con su id.
    lookup: 'findDisplayLabelsByIds' | 'findDisplayNamesByIds' = 'findDisplayLabelsByIds',
  ): Promise<ReadonlyMap<string, string>> {
    const ids = [...new Set(candidates.filter((id): id is string => Boolean(id)))];
    if (ids.length === 0) return new Map();
    if (!this.usersService) {
      // P2: el directorio de usuarios no está disponible en el módulo. La
      // etiqueta es enriquecimiento, no núcleo: se degrada al id sin romper
      // el detalle, pero con señal para no reintroducir A1 en silencio.
      this.logger.warn(
        'Directorio de usuarios no disponible en el módulo: el detalle emite a las personas sin displayLabel.',
      );
      return new Map();
    }
    try {
      return await this.usersService[lookup](ids);
    } catch {
      // La etiqueta es enriquecimiento, no núcleo: un fallo del directorio no
      // puede convertir el detalle en 500 ni en "sin responsable".
      this.logger.warn('No se pudo resolver la etiqueta de una persona del detalle.');
      return new Map();
    }
  }

  private commandContext(
    ifMatch?: string,
    idempotencyKey?: string,
    correlationId?: string,
    requireIfMatch = true,
  ): ExecutionOrderCommandContext {
    const candidate = correlationId?.trim();
    const validCorrelation =
      candidate &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(candidate)
        ? candidate
        : randomUUID();
    return {
      ...(ifMatch ? { ifMatch } : {}),
      ...(idempotencyKey ? { idempotencyKey } : {}),
      requireIdempotency: true,
      requireIfMatch,
      correlationId: validCorrelation,
    };
  }

  private dateOrString(value: Date | string | null | undefined): string | undefined {
    if (value == null) return undefined;
    if (value instanceof Date) return value.toISOString();
    return String(value);
  }
}

documentRoutePermissions(ExecutionOrdersController);
