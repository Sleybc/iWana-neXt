import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { Brackets, DataSource, EntityManager, QueryFailedError } from 'typeorm';
import { OperationalTask, TenantContext, runInTenantSchema } from '@iwana/db';
import {
  TaskExecutionMode,
  TaskOriginContext,
  TaskRecipientType,
  TaskResponsibleType,
  TaskStatus,
  TaskTimelineEventType,
  TaskType,
  UserRole,
  UserStatus,
} from '@iwana/shared';
import {
  CreateTaskInput,
  CreateTaskSchema,
  LinkScheduleEventInput,
  LinkScheduleEventSchema,
  LinkTaskWorkOrderInput,
  LinkTaskWorkOrderSchema,
  ListTaskQueryInput,
  ListTaskQuerySchema,
  ListTasksResponseDto,
  TransitionTaskInput,
  TransitionTaskSchema,
  UpdateTaskInput,
  UpdateTaskSchema,
} from '../dto';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import {
  scopeIncludesAssigned,
  scopeIncludesOwn,
  type ReadAccessScope,
} from '../../access-control/decorators/read-scope-permissions.decorator';
import { UsersService } from '../../users/users.service';
import { TaskTimelineService } from './task-timeline.service';
import { beginTaskIdempotency, recordTaskIdempotency } from './task-create-idempotency';
import { clampPage } from '../../../common/pagination/clamp-page';
import { applySort } from '../../../common/pagination/apply-sort';
import { buildPageMeta } from '../../../common/pagination/build-page-meta';

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 25;
const MAX_TASK_NUMBER_RETRIES = 3;

/**
 * Campos ordenables del recurso OperationalTask.
 * Vacío hasta Ola 2 (creación de índices compuestos).
 * ADR-065 Ola 1.
 */
const SORTABLE_FIELDS: string[] = [];

const ALLOWED_RESPONSIBLE_ROLES = new Set<UserRole>([
  UserRole.ADMIN,
  UserRole.NOC,
  UserRole.SUPPORT,
  UserRole.SALES,
  UserRole.TECHNICIAN,
  UserRole.CONTRACTOR,
]);

const SALES_ALLOWED_RECIPIENT_TYPES = new Set<TaskRecipientType>([
  TaskRecipientType.SUBSCRIBER,
  TaskRecipientType.PROSPECT,
]);

const TERMINAL_STATUSES = new Set<TaskStatus>([TaskStatus.RESOLVED, TaskStatus.CANCELLED]);

const STATUS_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  [TaskStatus.OPEN]: [
    TaskStatus.READY,
    TaskStatus.IN_PROGRESS,
    TaskStatus.PENDING_INTERNAL,
    TaskStatus.PENDING_EXTERNAL,
    TaskStatus.BLOCKED,
    TaskStatus.CANCELLED,
  ],
  [TaskStatus.READY]: [
    TaskStatus.SCHEDULED,
    TaskStatus.IN_PROGRESS,
    TaskStatus.BLOCKED,
    TaskStatus.CANCELLED,
  ],
  [TaskStatus.SCHEDULED]: [TaskStatus.IN_PROGRESS, TaskStatus.BLOCKED, TaskStatus.CANCELLED],
  [TaskStatus.IN_PROGRESS]: [
    TaskStatus.PENDING_INTERNAL,
    TaskStatus.PENDING_EXTERNAL,
    TaskStatus.BLOCKED,
    TaskStatus.RESOLVED,
    TaskStatus.CANCELLED,
  ],
  [TaskStatus.PENDING_INTERNAL]: [
    TaskStatus.READY,
    TaskStatus.IN_PROGRESS,
    TaskStatus.BLOCKED,
    TaskStatus.CANCELLED,
  ],
  [TaskStatus.PENDING_EXTERNAL]: [
    TaskStatus.READY,
    TaskStatus.IN_PROGRESS,
    TaskStatus.BLOCKED,
    TaskStatus.CANCELLED,
  ],
  [TaskStatus.BLOCKED]: [TaskStatus.READY, TaskStatus.IN_PROGRESS, TaskStatus.CANCELLED],
  [TaskStatus.RESOLVED]: [],
  [TaskStatus.CANCELLED]: [],
};

const TECHNICIAN_ALLOWED_TARGET_STATUSES = new Set<TaskStatus>([
  TaskStatus.IN_PROGRESS,
  TaskStatus.PENDING_INTERNAL,
  TaskStatus.PENDING_EXTERNAL,
  TaskStatus.BLOCKED,
  TaskStatus.RESOLVED,
]);

/** Tarea con el usuario como responsable (alcance `ASSIGNED`). */
const isAssignedTo = (task: OperationalTask, actor: JwtPayload): boolean =>
  task.responsibleType === TaskResponsibleType.USER && task.responsibleRefId === actor.sub;

/** Instalación de origen CRM creada por el usuario (alcance `OWN`). */
const isOwnCrmInstallation = (task: OperationalTask, actor: JwtPayload): boolean =>
  task.originContext === TaskOriginContext.CRM &&
  task.type === TaskType.INSTALLATION &&
  task.createdByUserId === actor.sub;

@Injectable()
export class TasksService {
  private readonly idempotencySecret: string;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly timelineService: TaskTimelineService,
    private readonly usersService: UsersService,
    config: ConfigService,
  ) {
    // Como en OT, falla al arrancar si falta el secreto, no en la primera petición.
    this.idempotencySecret = config.getOrThrow<string>('TASK_IDEMPOTENCY_SECRET');
  }

  async generateTaskNumber(
    manager: Pick<EntityManager, 'createQueryBuilder'>,
    tenantId: string,
  ): Promise<string> {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const prefix = `TSK-${datePart}-`;

    const latestTask = await manager
      .createQueryBuilder(OperationalTask, 'task')
      .where('task.tenant_id = :tenantId', { tenantId })
      .andWhere('task.task_number LIKE :prefix', { prefix: `${prefix}%` })
      .orderBy('task.task_number', 'DESC')
      .getOne();

    const latestSequence = latestTask?.taskNumber.split('-').at(-1) ?? '000';
    const seq = (Number.parseInt(latestSequence, 10) + 1).toString().padStart(3, '0');
    return `${prefix}${seq}`;
  }

  async create(
    input: CreateTaskInput,
    actor: JwtPayload,
    scope: ReadAccessScope,
    idempotencyKey?: string,
  ): Promise<OperationalTask> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = CreateTaskSchema.parse(input);
    this.assertCreatePolicy(validated, scope);
    await this.assertResponsibleIsAllowed(validated.responsibleType, validated.responsibleRefId);
    await this.assertRecipientIsAllowed(validated.recipientType, validated.recipientRefId ?? null);

    for (let attempt = 0; attempt < MAX_TASK_NUMBER_RETRIES; attempt += 1) {
      try {
        return await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
          // La llave se reserva y se graba en la misma transacción que crea la tarea.
          const reservation = idempotencyKey
            ? await beginTaskIdempotency(qr.manager, {
                secret: this.idempotencySecret,
                tenantId,
                actorId: actor.sub,
                key: idempotencyKey,
                payload: validated,
              })
            : null;
          if (reservation?.replay) return reservation.replay;
          const taskNumber = await this.generateTaskNumber(qr.manager, tenantId);
          const {
            dueAt,
            description,
            originRefId,
            ticketId,
            recipientRefId,
            recipientLabel,
            queueName,
            ...rest
          } = validated;

          const entity = qr.manager.create(OperationalTask, {
            ...rest,
            tenantId,
            taskNumber,
            status: TaskStatus.OPEN,
            createdByUserId: actor.sub,
            description: description ?? null,
            originRefId: originRefId ?? null,
            ticketId: ticketId ?? null,
            recipientRefId: recipientRefId ?? null,
            recipientLabel: recipientLabel ?? null,
            queueName: queueName ?? null,
            dueAt: dueAt ? new Date(dueAt) : null,
          });
          const saved = await qr.manager.save(OperationalTask, entity);
          if (reservation) {
            await recordTaskIdempotency(qr.manager, {
              tenantId,
              keyHmac: reservation.keyHmac,
              payloadHmac: reservation.payloadHmac,
              taskId: saved.id,
            });
          }

          await this.timelineService.recordWithManager(qr.manager, {
            taskId: saved.id,
            tenantId,
            eventType: TaskTimelineEventType.CREATED,
            payload: {
              status: saved.status,
              responsibleRefId: saved.responsibleRefId,
              recipientType: saved.recipientType,
            },
            actorUserId: actor.sub,
          });

          if (validated.ticketId) {
            await this.timelineService.recordWithManager(qr.manager, {
              taskId: saved.id,
              tenantId,
              eventType: TaskTimelineEventType.TASK_CREATED_FROM_TICKET,
              payload: {
                ticketId: validated.ticketId,
              },
              actorUserId: actor.sub,
            });
          }

          return saved;
        });
      } catch (error) {
        if (!this.isTaskNumberUniqueViolation(error) || attempt === MAX_TASK_NUMBER_RETRIES - 1) {
          throw error;
        }
      }
    }

    throw new ConflictException('No fue posible generar un consecutivo único para la tarea.');
  }

  async list(
    query: ListTaskQueryInput,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<ListTasksResponseDto> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = ListTaskQuerySchema.parse(query);

    const result = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(OperationalTask, 'task')
        .where('task.tenant_id = :tenantId', { tenantId })
        // DEF-1: desempate por id para paginación offset estable.
        .orderBy('task.created_at', 'DESC')
        .addOrderBy('task.id', 'DESC');

      // D-2: el alcance sale del permiso; con ambas claves reducidas es la unión.
      if (scope !== 'ALL') {
        qb.andWhere(
          new Brackets((scoped) => {
            if (scopeIncludesAssigned(scope)) {
              scoped.orWhere(
                '(task.responsible_type = :responsibleType AND task.responsible_ref_id = :responsibleRefId)',
                { responsibleType: TaskResponsibleType.USER, responsibleRefId: actor.sub },
              );
            }
            if (scopeIncludesOwn(scope)) {
              scoped.orWhere(
                '(task.origin_context = :originContext AND task.type = :ownType AND task.created_by_user_id = :createdByUserId)',
                {
                  originContext: TaskOriginContext.CRM,
                  ownType: TaskType.INSTALLATION,
                  createdByUserId: actor.sub,
                },
              );
            }
          }),
        );
      }

      if (validated.status) {
        qb.andWhere('task.status = :status', { status: validated.status });
      }
      if (validated.type) {
        qb.andWhere('task.type = :type', { type: validated.type });
      }
      if (validated.responsibleRefId) {
        qb.andWhere('task.responsible_ref_id = :filterResponsible', {
          filterResponsible: validated.responsibleRefId,
        });
      }
      if (validated.ticketId) {
        qb.andWhere('task.ticket_id = :ticketId', { ticketId: validated.ticketId });
      }

      const { page, limit } = clampPage(
        validated.page ?? DEFAULT_PAGE,
        validated.limit ?? DEFAULT_LIMIT,
      );
      qb.skip((page - 1) * limit).take(limit);

      // Orden dinámico tras el default (patrón O-7(b); applySort puede reemplazar).
      const sortResult = applySort(qb, SORTABLE_FIELDS, validated.sortBy, validated.sortDir);

      const [data, total] = await qb.getManyAndCount();
      return { data, total, page, limit, sortResult };
    });

    // F1 (spec §4.7.4): etiqueta de responsable aditiva y opcional, resuelta
    // con un lookup batch por página (una query, no por fila). Los IDs no
    // resolubles proyectan null; la forma base no cambia.
    const responsibleLabels = await this.resolveResponsibleLabels(result.data);

    return {
      data: result.data.map((task) => ({
        ...task,
        responsibleLabel:
          task.responsibleType === TaskResponsibleType.USER
            ? (responsibleLabels.get(task.responsibleRefId) ?? null)
            : null,
      })),
      total: result.total,
      page: result.page,
      limit: result.limit,
      meta: buildPageMeta({
        total: result.total,
        page: result.page,
        limit: result.limit,
        randomAccess: true,
        sortableFields: SORTABLE_FIELDS,
        sortBy: result.sortResult.appliedSortBy ?? undefined,
        sortDir: result.sortResult.appliedSortDir ?? undefined,
      }),
    };
  }

  /**
   * Lookup batch de etiquetas de responsable (una query por página).
   * Solo se consultan responsables de tipo USER con IDs distintos; el resto
   * proyecta null en el caller. Nunca lanza por IDs legacy no-UUID
   * (`findDisplayLabelsByIds` los filtra).
   */
  private async resolveResponsibleLabels(tasks: OperationalTask[]): Promise<Map<string, string>> {
    const ids = [
      ...new Set(
        tasks
          .filter((task) => task.responsibleType === TaskResponsibleType.USER)
          .map((task) => task.responsibleRefId),
      ),
    ];
    if (ids.length === 0) {
      return new Map();
    }
    return this.usersService.findDisplayLabelsByIds(ids);
  }

  async getById(id: string, actor: JwtPayload, scope: ReadAccessScope): Promise<OperationalTask> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const task = await qr.manager.findOne(OperationalTask, { where: { id, tenantId } });
      if (!task) {
        throw new NotFoundException('Tarea no encontrada');
      }
      this.assertTaskAccess(task, actor, scope);
      return task;
    });
  }

  async update(id: string, input: UpdateTaskInput, actor: JwtPayload): Promise<OperationalTask> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = UpdateTaskSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const task = await qr.manager.findOne(OperationalTask, { where: { id, tenantId } });
      if (!task) {
        throw new NotFoundException('Tarea no encontrada');
      }
      if (TERMINAL_STATUSES.has(task.status)) {
        throw new BadRequestException('No puedes editar una tarea cerrada o cancelada.');
      }

      await this.assertRecipientIsAllowed(
        validated.recipientType ?? task.recipientType,
        validated.recipientRefId !== undefined
          ? (validated.recipientRefId ?? null)
          : task.recipientRefId,
      );

      Object.assign(task, {
        ...validated,
        dueAt:
          validated.dueAt !== undefined
            ? validated.dueAt
              ? new Date(validated.dueAt)
              : null
            : task.dueAt,
      });

      return qr.manager.save(OperationalTask, task);
    });
  }

  async transitionStatus(
    id: string,
    input: TransitionTaskInput,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<OperationalTask> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = TransitionTaskSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      return this.transitionStatusWithManager(qr.manager, tenantId, id, validated, actor, scope);
    });
  }

  private async transitionStatusWithManager(
    manager: EntityManager,
    tenantId: string,
    id: string,
    input: TransitionTaskInput,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<OperationalTask> {
    const task = await manager.findOne(OperationalTask, { where: { id, tenantId } });
    if (!task) {
      throw new NotFoundException('Tarea no encontrada');
    }
    this.assertTaskAccess(task, actor, scope);
    this.assertTransitionAllowed(task, input.status, scope !== 'ALL');

    return this.persistStatusWithManager(manager, task, input.status, actor);
  }

  /**
   * ADR-068 §2: el cierre de una OT proyecta su resultado sobre la tarea. No es una orden del actor
   * (ya autorizado sobre la OT), así que no aplica alcance ni la tabla de transiciones. Sin tarea en
   * la empresa devuelve `null`: la referencia no puede impedir el cierre.
   */
  async applyExecutionOrderClosureWithManager(
    manager: EntityManager,
    tenantId: string,
    taskId: string,
    closure: { status: TaskStatus; executionOrderId: string },
    actor: JwtPayload,
  ): Promise<OperationalTask | null> {
    const task = await manager.findOne(OperationalTask, { where: { id: taskId, tenantId } });
    if (!task || task.status === closure.status) return task;

    return this.persistStatusWithManager(manager, task, closure.status, actor, {
      executionOrderId: closure.executionOrderId,
    });
  }

  private async persistStatusWithManager(
    manager: EntityManager,
    task: OperationalTask,
    status: TaskStatus,
    actor: JwtPayload,
    origin: { executionOrderId?: string } = {},
  ): Promise<OperationalTask> {
    task.status = status;
    task.resolvedAt = status === TaskStatus.RESOLVED ? new Date() : null;
    task.closedAt = status === TaskStatus.CANCELLED ? new Date() : null;

    const saved = await manager.save(OperationalTask, task);

    await this.timelineService.recordWithManager(manager, {
      taskId: task.id,
      tenantId: task.tenantId,
      eventType: this.mapTransitionEventType(status),
      payload: { to: status, ...origin },
      actorUserId: actor.sub,
    });

    return saved;
  }

  async linkScheduleEvent(
    id: string,
    input: LinkScheduleEventInput,
    actor: JwtPayload,
  ): Promise<OperationalTask> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = LinkScheduleEventSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const task = await qr.manager.findOne(OperationalTask, { where: { id, tenantId } });
      if (!task) {
        throw new NotFoundException('Tarea no encontrada');
      }
      if (
        ![TaskExecutionMode.SCHEDULED, TaskExecutionMode.FIELD_SERVICE].includes(
          task.executionMode,
        ) &&
        !task.scheduledRequired
      ) {
        throw new BadRequestException('La tarea no requiere agenda para vincular un evento.');
      }
      // CA-13: `scheduleEventId === null` es el estado esperado antes de la
      // primera agenda; se permite establecer el vínculo. Un evento distinto
      // ya asociado se rechaza para no reemplazarlo en silencio.
      if (task.scheduleEventId != null && task.scheduleEventId !== validated.scheduleEventId) {
        throw new ConflictException('La tarea ya tiene un evento de agenda vinculado.');
      }

      task.scheduleEventId = validated.scheduleEventId;
      const saved = await qr.manager.save(OperationalTask, task);

      await this.timelineService.recordWithManager(qr.manager, {
        taskId: id,
        tenantId,
        eventType: TaskTimelineEventType.SCHEDULE_LINKED,
        payload: { scheduleEventId: validated.scheduleEventId },
        actorUserId: actor.sub,
      });

      return saved;
    });
  }

  async linkWorkOrder(
    id: string,
    input: LinkTaskWorkOrderInput,
    actor: JwtPayload,
  ): Promise<OperationalTask> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = LinkTaskWorkOrderSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const task = await qr.manager.findOne(OperationalTask, { where: { id, tenantId } });
      if (!task) {
        throw new NotFoundException('Tarea no encontrada');
      }
      if (task.executionMode !== TaskExecutionMode.FIELD_SERVICE) {
        throw new BadRequestException(
          'Solo las tareas de trabajo de campo admiten orden de trabajo.',
        );
      }
      if (task.workOrderId && task.workOrderId !== validated.workOrderId) {
        throw new ConflictException('La tarea ya tiene una orden de trabajo vinculada.');
      }

      task.workOrderId = validated.workOrderId;
      const saved = await qr.manager.save(OperationalTask, task);

      await this.timelineService.recordWithManager(qr.manager, {
        taskId: id,
        tenantId,
        eventType: TaskTimelineEventType.WORK_ORDER_LINKED,
        payload: { workOrderId: validated.workOrderId },
        actorUserId: actor.sub,
      });

      return saved;
    });
  }

  /** Fuera de alcance responde lo mismo que antes: 403 (D-2). */
  private assertTaskAccess(task: OperationalTask, actor: JwtPayload, scope: ReadAccessScope): void {
    if (scope === 'ALL') return;
    const inScope =
      (scopeIncludesAssigned(scope) && isAssignedTo(task, actor)) ||
      (scopeIncludesOwn(scope) && isOwnCrmInstallation(task, actor));
    if (!inScope) {
      throw new ForbiddenException('No tienes acceso a esta tarea');
    }
  }

  /** Con `create_crm_installation` (alcance `OWN`) rige la política comercial (D-1). */
  private assertCreatePolicy(input: CreateTaskInput, scope: ReadAccessScope): void {
    if (scope === 'ALL') {
      return;
    }

    if (input.originContext !== TaskOriginContext.CRM || input.type !== TaskType.INSTALLATION) {
      throw new ForbiddenException(
        'Con este permiso solo puedes crear tareas de instalación originadas desde CRM.',
      );
    }

    if (!input.originRefId) {
      throw new BadRequestException('Las tareas creadas desde CRM deben incluir originRefId.');
    }

    if (!SALES_ALLOWED_RECIPIENT_TYPES.has(input.recipientType)) {
      throw new ForbiddenException(
        'Con este permiso solo puedes crear tareas dirigidas a prospectos o suscriptores.',
      );
    }
  }

  private async assertResponsibleIsAllowed(
    responsibleType: TaskResponsibleType,
    responsibleRefId: string,
  ): Promise<void> {
    if (responsibleType !== TaskResponsibleType.USER) {
      throw new BadRequestException(
        'En esta fase solo se soportan responsables individuales de tipo usuario.',
      );
    }

    const user = await this.usersService.findOne(responsibleRefId);
    if (user.status !== UserStatus.ACTIVE) {
      throw new BadRequestException('El responsable seleccionado no está activo.');
    }
    if (!ALLOWED_RESPONSIBLE_ROLES.has(user.role)) {
      throw new BadRequestException(
        'El responsable seleccionado no es elegible para tareas operativas.',
      );
    }
    if (
      [UserRole.TECHNICIAN, UserRole.CONTRACTOR].includes(user.role) &&
      !user.isOperationalResource
    ) {
      throw new BadRequestException(
        'Los recursos técnicos o contratistas deben estar habilitados como recurso operativo.',
      );
    }
  }

  private async assertRecipientIsAllowed(
    recipientType: TaskRecipientType,
    recipientRefId: string | null,
  ): Promise<void> {
    if (recipientType !== TaskRecipientType.INTERNAL_USER || !recipientRefId) {
      return;
    }

    const user = await this.usersService.findOne(recipientRefId);
    if (user.status !== UserStatus.ACTIVE) {
      throw new BadRequestException('El destinatario interno seleccionado no está activo.');
    }
  }

  private assertTransitionAllowed(
    task: OperationalTask,
    nextStatus: TaskStatus,
    restrictTargets: boolean,
  ): void {
    if (task.status === nextStatus) {
      return;
    }

    if (!STATUS_TRANSITIONS[task.status].includes(nextStatus)) {
      throw new BadRequestException(
        `La transición ${task.status} -> ${nextStatus} no está permitida para esta tarea.`,
      );
    }

    if (restrictTargets && !TECHNICIAN_ALLOWED_TARGET_STATUSES.has(nextStatus)) {
      throw new ForbiddenException('Con este permiso no puedes ejecutar esta transición.');
    }
  }

  private mapTransitionEventType(status: TaskStatus): TaskTimelineEventType {
    switch (status) {
      case TaskStatus.BLOCKED:
        return TaskTimelineEventType.BLOCKED;
      case TaskStatus.RESOLVED:
        return TaskTimelineEventType.RESOLVED;
      case TaskStatus.CANCELLED:
        return TaskTimelineEventType.CANCELLED;
      default:
        return TaskTimelineEventType.STATUS_CHANGED;
    }
  }

  private isTaskNumberUniqueViolation(error: unknown): boolean {
    return (
      error instanceof QueryFailedError &&
      'code' in error &&
      (error as QueryFailedError & { code?: string }).code === '23505'
    );
  }
}
