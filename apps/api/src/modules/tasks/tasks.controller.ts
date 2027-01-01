import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AccessPermissionKey } from '@iwana/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuditEntity } from '../audit/decorators/audit-entity.decorator';
import { SkipAudit } from '../audit/decorators/skip-audit.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import {
  ReadScopePermissions,
  RequestAccessScope,
  type ReadAccessScope,
} from '../access-control/decorators/read-scope-permissions.decorator';
import { RequestPermissions } from '../access-control/decorators/request-permissions.decorator';
import { AuditOmitResponseFields } from '../audit/decorators/audit-omit-response-fields.decorator';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import {
  AssignTaskDto,
  AssignTaskSchema,
  CreateTaskDto,
  CreateTaskSchema,
  LinkScheduleEventDto,
  LinkScheduleEventSchema,
  LinkTaskWorkOrderDto,
  LinkTaskWorkOrderSchema,
  ListTaskQueryDto,
  ListTaskQuerySchema,
  SearchTasksDto,
  SearchTasksSchema,
  TransitionTaskDto,
  TransitionTaskSchema,
  UpdateTaskDto,
  UpdateTaskSchema,
} from './dto';
import { TaskAssignmentService } from './services/task-assignment.service';
import { TaskLinksService } from './services/task-links.service';
import { TasksService } from './services/tasks.service';
import { TenantAwareThrottlerGuard } from './guards/tenant-aware-throttler.guard';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';
import { documentRoutePermissions } from '../access-control/decorators/document-route-permissions';

@ApiTags('tasks')
@ApiBearerAuth('access-token')
@AuditEntity('OperationalTask')
// Los nombres de personas de las respuestas no se copian a `audit_logs` (C8-2).
@AuditOmitResponseFields(
  'responsibleLabel',
  'actorLabel',
  'previousResponsibleLabel',
  'newResponsibleLabel',
)
@UseGuards(JwtAuthGuard, AudienceGuard, TenantAwareThrottlerGuard, RolesGuard, PermissionsGuard)
@Controller('tasks')
@TenantAudience()
@ApiResponse({
  status: 503,
  description: 'RATE_LIMIT_STORE_UNAVAILABLE: no se pudo controlar el cupo de peticiones',
})
export class TasksController {
  constructor(
    private readonly tasksService: TasksService,
    private readonly taskAssignmentService: TaskAssignmentService,
    private readonly taskLinksService: TaskLinksService,
  ) {}

  @Get()
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_TASKS_READ,
    assigned: AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED,
    own: AccessPermissionKey.OPERATIONS_TASKS_READ_OWN,
  })
  @ApiOperation({ summary: 'Listar tareas operativas del tenant' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 25 })
  @ApiResponse({
    status: 200,
    description: 'Página de tareas; con `queue` incluye además `queueCounts` por cola',
  })
  @ApiResponse({ status: 400, description: 'Parámetro de consulta no válido' })
  @ApiResponse({
    status: 503,
    description:
      'TASK_TIMEZONE_UNAVAILABLE (solo con `queue` o `due` con fecha) o RATE_LIMIT_STORE_UNAVAILABLE',
  })
  list(
    @Query(new ZodValidationPipe(ListTaskQuerySchema)) query: ListTaskQueryDto,
    @CurrentUser() actor: JwtPayload,
    @RequestAccessScope() scope: ReadAccessScope,
  ) {
    return this.tasksService.list(query, actor, scope);
  }

  /** POST por el texto (puede nombrar a un cliente): es una lectura, sin asiento de auditoría. */
  @Post('search')
  @HttpCode(HttpStatus.OK)
  @SkipAudit()
  @Header('Cache-Control', 'no-store')
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_TASKS_READ,
    assigned: AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED,
    own: AccessPermissionKey.OPERATIONS_TASKS_READ_OWN,
  })
  @ApiOperation({
    summary: 'Buscar tareas operativas por número, título o destinatario',
    description:
      'Mismo alcance, filtros, colas, orden y respuesta que `GET /tasks`. No distingue mayúsculas ni tildes, y la eñe cuenta como ene («Nunez» encuentra «Núñez»). Una tarea cuyo titular (destinatario cliente o prospecto, o expediente de origen CRM) está bloqueado o anonimizado coincide solo por número. Máximo 60 por minuto.',
  })
  @ApiResponse({ status: 200, description: 'Página de tareas, con la forma de `GET /tasks`' })
  @ApiResponse({ status: 400, description: 'Cuerpo no válido' })
  @ApiResponse({
    status: 422,
    description: 'TASK_SEARCH_TOO_BROAD: hay demasiados clientes; precisa el texto',
  })
  @ApiResponse({ status: 429, description: 'RATE_LIMIT_EXCEEDED' })
  @ApiResponse({ status: 500, description: 'TASK_SEARCH_FAILED: fallo inesperado' })
  @ApiResponse({
    status: 503,
    description:
      'TASK_SEARCH_HOLDER_CHECK_UNAVAILABLE, TASK_SEARCH_TIMEOUT, TASK_TIMEZONE_UNAVAILABLE o RATE_LIMIT_STORE_UNAVAILABLE',
  })
  search(
    @Body(new ZodValidationPipe(SearchTasksSchema)) body: SearchTasksDto,
    @CurrentUser() actor: JwtPayload,
    @RequestAccessScope() scope: ReadAccessScope,
  ) {
    return this.tasksService.search(body, actor, scope);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_TASKS_CREATE,
    own: AccessPermissionKey.OPERATIONS_TASKS_CREATE_CRM_INSTALLATION,
  })
  @ApiOperation({ summary: 'Crear tarea operativa' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Llave de idempotencia (16 a 200 caracteres; se recomienda un UUID). Con la misma llave y el ' +
      'mismo cuerpo se devuelve la tarea ya creada (201, mismo id). Sin la cabecera cada petición crea una tarea.',
  })
  @ApiResponse({
    status: 201,
    description: 'Tarea creada, o la ya creada con la misma llave y cuerpo',
  })
  @ApiResponse({
    status: 409,
    description:
      'IDEMPOTENCY_CONFLICT: la llave ya se usó con otro cuerpo. IDEMPOTENCY_KEY_INVALID: la llave no tiene entre 16 y 200 caracteres.',
  })
  create(
    @Body(new ZodValidationPipe(CreateTaskSchema)) body: CreateTaskDto,
    @CurrentUser() actor: JwtPayload,
    @RequestAccessScope() scope: ReadAccessScope,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.tasksService.create(body, actor, scope, idempotencyKey);
  }

  @Get(':id')
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_TASKS_READ,
    assigned: AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED,
    own: AccessPermissionKey.OPERATIONS_TASKS_READ_OWN,
  })
  @ApiOperation({ summary: 'Obtener tarea por ID' })
  getById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: JwtPayload,
    @RequestAccessScope() scope: ReadAccessScope,
  ) {
    return this.tasksService.getById(id, actor, scope);
  }

  @Patch(':id')
  @Permissions(AccessPermissionKey.OPERATIONS_TASKS_MANAGE)
  @ApiOperation({ summary: 'Actualizar tarea operativa' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateTaskSchema)) body: UpdateTaskDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.tasksService.update(id, body, actor);
  }

  @Post(':id/assign')
  @Permissions(AccessPermissionKey.OPERATIONS_TASKS_MANAGE)
  @ApiOperation({ summary: 'Reasignar responsable de la tarea' })
  assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(AssignTaskSchema)) body: AssignTaskDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.taskAssignmentService.assign(id, body, actor);
  }

  @Post(':id/transition')
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_TASKS_TRANSITION,
    assigned: AccessPermissionKey.OPERATIONS_TASKS_TRANSITION_ASSIGNED,
  })
  @ApiOperation({ summary: 'Transicionar estado de la tarea' })
  transition(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(TransitionTaskSchema)) body: TransitionTaskDto,
    @CurrentUser() actor: JwtPayload,
    @RequestAccessScope() scope: ReadAccessScope,
  ) {
    return this.tasksService.transitionStatus(id, body, actor, scope);
  }

  @Post(':id/link-schedule-event')
  @Permissions(AccessPermissionKey.OPERATIONS_TASKS_MANAGE)
  @ApiOperation({ summary: 'Vincular evento de agenda como referencia logica' })
  linkScheduleEvent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(LinkScheduleEventSchema)) body: LinkScheduleEventDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.tasksService.linkScheduleEvent(id, body, actor);
  }

  @Post(':id/link-work-order')
  @Permissions(AccessPermissionKey.OPERATIONS_TASKS_MANAGE)
  @ApiOperation({ summary: 'Vincular orden de trabajo como referencia logica' })
  linkWorkOrder(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(LinkTaskWorkOrderSchema)) body: LinkTaskWorkOrderDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.tasksService.linkWorkOrder(id, body, actor);
  }

  @Get(':id/timeline')
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_TASKS_READ,
    assigned: AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED,
    own: AccessPermissionKey.OPERATIONS_TASKS_READ_OWN,
  })
  @ApiOperation({ summary: 'Listar timeline de la tarea' })
  listTimeline(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: JwtPayload,
    @RequestAccessScope() scope: ReadAccessScope,
  ) {
    return this.tasksService.listTimeline(id, actor, scope);
  }

  @Get(':id/assignment-history')
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_TASKS_READ,
    assigned: AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED,
    own: AccessPermissionKey.OPERATIONS_TASKS_READ_OWN,
  })
  @ApiOperation({ summary: 'Listar historial de reasignaciones' })
  listAssignmentHistory(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: JwtPayload,
    @RequestAccessScope() scope: ReadAccessScope,
  ) {
    return this.tasksService.listAssignmentHistory(id, actor, scope);
  }

  @Get(':id/links')
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_TASKS_READ,
    assigned: AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED,
    own: AccessPermissionKey.OPERATIONS_TASKS_READ_OWN,
  })
  @ApiOperation({
    summary: 'Visita, orden de trabajo y caso vinculados a la tarea',
    description:
      'Cada bloque (`visit`, `executionOrder`, `supportTicket`) trae `state`: `FOUND`, `NONE`, `HIDDEN` (el usuario no puede verlo) o `UNAVAILABLE` (no se pudo consultar). Visita y orden: para el responsable de la tarea o con `wfm.dispatch.read` / `operations.execution_orders.read`; los identificadores, solo con el permiso de cada módulo. Contrato: `TaskLinks` de `@iwana/shared`.',
  })
  @ApiResponse({ status: 200, description: 'Vínculos de la tarea' })
  @ApiResponse({ status: 403, description: 'La tarea está fuera del alcance del usuario' })
  @ApiResponse({ status: 404, description: 'Tarea no encontrada' })
  async getLinks(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: JwtPayload,
    @RequestAccessScope() scope: ReadAccessScope,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    const task = await this.tasksService.findReadableTask(id, actor, scope);
    return this.taskLinksService.resolve(task, actor, new Set(permissions ?? []));
  }
}

documentRoutePermissions(TasksController);
