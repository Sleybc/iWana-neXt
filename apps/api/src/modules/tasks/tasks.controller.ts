import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AccessPermissionKey } from '@iwana/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuditEntity } from '../audit/decorators/audit-entity.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import {
  ReadScopePermissions,
  RequestAccessScope,
  type ReadAccessScope,
} from '../access-control/decorators/read-scope-permissions.decorator';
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
  TransitionTaskDto,
  TransitionTaskSchema,
  UpdateTaskDto,
  UpdateTaskSchema,
} from './dto';
import { TaskAssignmentService } from './services/task-assignment.service';
import { TaskTimelineService } from './services/task-timeline.service';
import { TasksService } from './services/tasks.service';
import { TenantAwareThrottlerGuard } from './guards/tenant-aware-throttler.guard';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';
import { documentRoutePermissions } from '../access-control/decorators/document-route-permissions';

@ApiTags('tasks')
@ApiBearerAuth('access-token')
@AuditEntity('OperationalTask')
@UseGuards(JwtAuthGuard, AudienceGuard, TenantAwareThrottlerGuard, RolesGuard, PermissionsGuard)
@Controller('tasks')
@TenantAudience()
export class TasksController {
  constructor(
    private readonly tasksService: TasksService,
    private readonly taskAssignmentService: TaskAssignmentService,
    private readonly timelineService: TaskTimelineService,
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
  list(
    @Query(new ZodValidationPipe(ListTaskQuerySchema)) query: ListTaskQueryDto,
    @CurrentUser() actor: JwtPayload,
    @RequestAccessScope() scope: ReadAccessScope,
  ) {
    return this.tasksService.list(query, actor, scope);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_TASKS_CREATE,
    own: AccessPermissionKey.OPERATIONS_TASKS_CREATE_CRM_INSTALLATION,
  })
  @ApiOperation({ summary: 'Crear tarea operativa' })
  @ApiResponse({ status: 201, description: 'Tarea creada' })
  create(
    @Body(new ZodValidationPipe(CreateTaskSchema)) body: CreateTaskDto,
    @CurrentUser() actor: JwtPayload,
    @RequestAccessScope() scope: ReadAccessScope,
  ) {
    return this.tasksService.create(body, actor, scope);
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
  async listTimeline(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: JwtPayload,
    @RequestAccessScope() scope: ReadAccessScope,
  ) {
    await this.tasksService.getById(id, actor, scope);
    return this.timelineService.listTimeline(id);
  }

  @Get(':id/assignment-history')
  @ReadScopePermissions({
    all: AccessPermissionKey.OPERATIONS_TASKS_READ,
    assigned: AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED,
    own: AccessPermissionKey.OPERATIONS_TASKS_READ_OWN,
  })
  @ApiOperation({ summary: 'Listar historial de reasignaciones' })
  async listAssignmentHistory(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: JwtPayload,
    @RequestAccessScope() scope: ReadAccessScope,
  ) {
    await this.tasksService.getById(id, actor, scope);
    return this.timelineService.listAssignmentHistory(id);
  }
}

documentRoutePermissions(TasksController);
