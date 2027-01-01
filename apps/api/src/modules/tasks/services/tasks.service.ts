import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { Brackets, DataSource, EntityManager, QueryFailedError, SelectQueryBuilder } from 'typeorm';
import { OperationalTask, TenantContext, runInTenantSchema, summarizeErrorForLog } from '@iwana/db';
import {
  isValidTimeZone,
  TASK_ASSIGNEE_TARGET_STATUSES,
  TASK_QUEUES,
  TASK_LIST_ERROR_CODES,
  TASK_SEARCH_ERROR_CODES,
  TASK_STATUS_TRANSITIONS,
  TASK_TERMINAL_STATUSES,
  TaskExecutionMode,
  TaskOriginContext,
  TaskRecipientType,
  TaskResponsibleType,
  TaskStatus,
  TaskTimelineEventType,
  TaskType,
  UserRole,
  UserStatus,
  type TaskAssignmentHistoryEntry,
  type TaskQueueCounts,
  type TaskTimelineEntry,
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
  SearchTasksInput,
  SearchTasksSchema,
  TransitionTaskInput,
  TransitionTaskSchema,
  UpdateTaskInput,
  TaskRecipientSchema,
  UpdateTaskSchema,
} from '../dto';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import {
  scopeIncludesAssigned,
  scopeIncludesOwn,
  type ReadAccessScope,
} from '../../access-control/decorators/read-scope-permissions.decorator';
import { UsersService } from '../../users/users.service';
import { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import { applyPortalSearchStatementTimeout } from '../../search/ports/portal-search-provider.port';
import { SettingsPriorityTenantReadPort } from '../../tenant/ports/settings-priority-tenant-read.port';
import {
  buildTaskDuePredicate,
  buildTaskQueuePredicate,
  type TaskQueueContext,
} from './task-queues';
import { applyTaskSearch, sqlStateOf, TASK_SEARCH_STATEMENT_TIMEOUT_MS } from './task-search';
import { TaskTimelineService } from './task-timeline.service';
import {
  withResponsibleLabel,
  withResponsibleLabels,
  type LabeledTask,
} from './task-responsible-labels';
import { beginTaskIdempotency, recordTaskIdempotency } from './task-create-idempotency';
import { clampPage } from '../../../common/pagination/clamp-page';
import { applySort } from '../../../common/pagination/apply-sort';
import { buildPageMeta } from '../../../common/pagination/build-page-meta';

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 25;
const MAX_TASK_NUMBER_RETRIES = 3;

/**
 * Lista blanca de orden (ADR-065). Solo se publica en `meta` si la petición trae `queue`.
 */
const SORTABLE_FIELDS: string[] = ['dueAt'];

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
  private readonly logger = new Logger(TasksService.name);
  private readonly idempotencySecret: string;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly timelineService: TaskTimelineService,
    private readonly usersService: UsersService,
    config: ConfigService,
    private readonly tenantSettingsReadPort?: SettingsPriorityTenantReadPort,
    @Optional() private readonly crm?: CrmSubscriberReadPort,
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
    return this.listPage(ListTaskQuerySchema.parse(query), actor, scope);
  }

  /**
   * `POST /tasks/search`: el listado con texto. Ningún error ni log lleva el texto buscado; por
   * eso un fallo de la base no sale tal cual (arrastra los parámetros de la consulta).
   */
  async search(
    input: SearchTasksInput,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<ListTasksResponseDto> {
    const { search, ...query } = SearchTasksSchema.parse(input);
    try {
      return await this.listPage(query, actor, scope, search);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (sqlStateOf(error) === '57014') {
        throw new ServiceUnavailableException({
          code: TASK_SEARCH_ERROR_CODES.TIMEOUT,
          message: 'La búsqueda tardó demasiado. Escribe un texto más preciso.',
        });
      }
      this.logger.error(`Falló la búsqueda de tareas: ${summarizeErrorForLog(error)}`);
      throw new InternalServerErrorException({
        code: TASK_SEARCH_ERROR_CODES.FAILED,
        message: 'No fue posible completar la búsqueda.',
      });
    }
  }

  private async listPage(
    validated: ReturnType<typeof ListTaskQuerySchema.parse>,
    actor: JwtPayload,
    scope: ReadAccessScope,
    search?: string,
  ): Promise<ListTasksResponseDto> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    // La zona de la empresa solo se lee si algún predicado corta por día.
    const needsTimezone = Boolean(validated.queue) || (validated.due ?? 'NONE') !== 'NONE';
    const queueContext: TaskQueueContext = {
      actorSub: actor.sub,
      timezone: needsTimezone ? await this.resolveTenantTimezone(tenantId) : undefined,
      now: this.currentInstant(),
    };

    const result = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      if (search !== undefined) {
        await applyPortalSearchStatementTimeout(qr, TASK_SEARCH_STATEMENT_TIMEOUT_MS);
      }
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
      if (validated.priority) {
        qb.andWhere('task.priority = :priority', { priority: validated.priority });
      }
      if (validated.due) {
        const predicate = buildTaskDuePredicate(validated.due, queueContext);
        qb.andWhere(predicate.sql, predicate.params);
      }

      if (search !== undefined) {
        await applyTaskSearch(qb, search, this.crm, qr);
      }

      // CA-12: los conteos salen de un clon con todo el WHERE anterior (tenant, alcance, filtros y
      // búsqueda); cualquier filtro nuevo va antes de este punto.
      let queueCounts: TaskQueueCounts | undefined;
      if (validated.queue) {
        queueCounts = await this.countQueues(qb, queueContext);
        if (validated.queue !== 'ALL') {
          const predicate = buildTaskQueuePredicate(validated.queue, queueContext);
          qb.andWhere(predicate.sql, predicate.params);
        }
      }

      const { page, limit } = clampPage(
        validated.page ?? DEFAULT_PAGE,
        validated.limit ?? DEFAULT_LIMIT,
      );
      qb.skip((page - 1) * limit).take(limit);

      // Orden dinámico tras el default (patrón O-7(b); applySort puede reemplazar).
      const sortResult = applySort(qb, SORTABLE_FIELDS, validated.sortBy, validated.sortDir);
      // `applySort` no fija los nulos: las tareas sin fecha van al final en ambos sentidos.
      if (sortResult.appliedSortDir) {
        const dir = sortResult.appliedSortDir === 'asc' ? 'ASC' : 'DESC';
        qb.orderBy('task.due_at', dir, 'NULLS LAST').addOrderBy('task.id', dir);
      }

      const [data, total] = await qb.getManyAndCount();
      return { data, total, page, limit, sortResult, queueCounts };
    });

    const data = await withResponsibleLabels(this.usersService, result.data);

    return {
      data,
      total: result.total,
      page: result.page,
      limit: result.limit,
      meta: buildPageMeta({
        total: result.total,
        page: result.page,
        limit: result.limit,
        randomAccess: true,
        sortableFields: validated.queue ? SORTABLE_FIELDS : [],
        sortBy: result.sortResult.appliedSortBy ?? undefined,
        sortDir: result.sortResult.appliedSortDir ?? undefined,
      }),
      ...(result.queueCounts ? { queueCounts: result.queueCounts } : {}),
    };
  }

  /** Una sola consulta agregada sobre un clon de la consulta del listado. */
  private async countQueues(
    qb: SelectQueryBuilder<OperationalTask>,
    context: TaskQueueContext,
  ): Promise<TaskQueueCounts> {
    const countsQb = qb.clone().orderBy().select('COUNT(*)::int', 'ALL');
    for (const queue of TASK_QUEUES) {
      if (queue === 'ALL') continue;
      const predicate = buildTaskQueuePredicate(queue, context);
      countsQb
        .addSelect(`COUNT(*) FILTER (WHERE ${predicate.sql})::int`, queue)
        .setParameters(predicate.params);
    }
    const raw = (await countsQb.getRawOne<Record<string, unknown>>()) ?? {};
    return Object.fromEntries(
      TASK_QUEUES.map((queue) => [queue, Number(raw[queue] ?? 0)]),
    ) as TaskQueueCounts;
  }

  /** Instante de referencia de «hoy»; aislado para las pruebas. */
  protected currentInstant(): Date {
    return new Date();
  }

  /** Zona de la empresa. Sin puerto, sin zona o con zona inválida: 503, nunca la del servidor. */
  private async resolveTenantTimezone(tenantId: string): Promise<string> {
    const timezone = (await this.tenantSettingsReadPort?.getSnapshot({ tenantId }))?.timezone;
    if (typeof timezone !== 'string' || !isValidTimeZone(timezone)) {
      throw new ServiceUnavailableException({
        code: TASK_LIST_ERROR_CODES.TIMEZONE_UNAVAILABLE,
        message: 'Zona horaria del tenant no disponible',
      });
    }
    return timezone;
  }

  async getById(id: string, actor: JwtPayload, scope: ReadAccessScope): Promise<LabeledTask> {
    return withResponsibleLabel(this.usersService, await this.findReadableTask(id, actor, scope));
  }

  /** La tarea si existe y está en el alcance (404 o 403), sin consultar nada más. */
  async findReadableTask(
    id: string,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<OperationalTask> {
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

  /** Historial de cambios con el nombre del autor, resuelto al leer y fuera de `payload`. */
  async listTimeline(
    id: string,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<Array<Omit<TaskTimelineEntry, 'occurredAt'> & { occurredAt: Date }>> {
    await this.findReadableTask(id, actor, scope);
    const events = await this.timelineService.listTimeline(id);
    const names = await this.findNames(events.map((event) => event.actorUserId));
    return events.map((event) => ({
      ...event,
      actorLabel: names.get(event.actorUserId ?? '') ?? null,
    }));
  }

  /** Historial de responsables con los nombres del autor, el anterior y el nuevo. */
  async listAssignmentHistory(
    id: string,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<Array<Omit<TaskAssignmentHistoryEntry, 'createdAt'> & { createdAt: Date }>> {
    await this.findReadableTask(id, actor, scope);
    const rows = await this.timelineService.listAssignmentHistory(id);
    const userRef = (type: TaskResponsibleType, refId: string) =>
      type === TaskResponsibleType.USER ? refId : null;
    const names = await this.findNames(
      rows.flatMap((row) => [
        row.actorUserId,
        userRef(row.previousResponsibleType, row.previousResponsibleRefId),
        userRef(row.newResponsibleType, row.newResponsibleRefId),
      ]),
    );
    const nameOf = (refId: string | null) => names.get(refId ?? '') ?? null;
    return rows.map((row) => ({
      ...row,
      actorLabel: nameOf(row.actorUserId),
      previousResponsibleLabel: nameOf(
        userRef(row.previousResponsibleType, row.previousResponsibleRefId),
      ),
      newResponsibleLabel: nameOf(userRef(row.newResponsibleType, row.newResponsibleRefId)),
    }));
  }

  /** Nombres de una respuesta entera en una sola consulta. */
  private async findNames(ids: Array<string | null>): Promise<ReadonlyMap<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    return wanted.length ? this.usersService.findDisplayNamesByIds(wanted) : new Map();
  }

  async update(id: string, input: UpdateTaskInput, actor: JwtPayload): Promise<LabeledTask> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = UpdateTaskSchema.parse(input);

    const saved = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const task = await qr.manager.findOne(OperationalTask, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!task) {
        throw new NotFoundException('Tarea no encontrada');
      }
      if (TASK_TERMINAL_STATUSES.includes(task.status)) {
        throw new BadRequestException('No puedes editar una tarea cerrada o cancelada.');
      }

      // Con otro tipo de destinatario, la referencia y la etiqueta anteriores no valen.
      const typeChanged =
        validated.recipientType !== undefined && validated.recipientType !== task.recipientType;
      const recipientRefId =
        validated.recipientRefId !== undefined
          ? validated.recipientRefId
          : typeChanged
            ? null
            : task.recipientRefId;
      const recipientLabel =
        validated.recipientLabel !== undefined
          ? validated.recipientLabel
          : typeChanged
            ? null
            : task.recipientLabel;

      const recipientType = validated.recipientType ?? task.recipientType;
      // La regla de la creación, solo si se toca el destinatario: uno viejo incompleto no impide
      // editar otros campos.
      if (
        typeChanged ||
        validated.recipientRefId !== undefined ||
        validated.recipientLabel !== undefined
      ) {
        new ZodValidationPipe(TaskRecipientSchema).transform({
          recipientType,
          recipientRefId,
          recipientLabel,
        });
      }

      await this.assertRecipientIsAllowed(recipientType, recipientRefId, qr.manager);

      Object.assign(task, {
        ...validated,
        recipientRefId,
        recipientLabel,
        dueAt:
          validated.dueAt !== undefined
            ? validated.dueAt
              ? new Date(validated.dueAt)
              : null
            : task.dueAt,
      });

      return qr.manager.save(OperationalTask, task);
    });
    return withResponsibleLabel(this.usersService, saved);
  }

  async transitionStatus(
    id: string,
    input: TransitionTaskInput,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<LabeledTask> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = TransitionTaskSchema.parse(input);

    const saved = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      return this.transitionStatusWithManager(qr.manager, tenantId, id, validated, actor, scope);
    });
    return withResponsibleLabel(this.usersService, saved);
  }

  private async transitionStatusWithManager(
    manager: EntityManager,
    tenantId: string,
    id: string,
    input: TransitionTaskInput,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<OperationalTask> {
    // Bloquea la fila: dos cambios a la vez no parten del mismo estado (no reabre una resuelta).
    const task = await manager.findOne(OperationalTask, {
      where: { id, tenantId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!task) {
      throw new NotFoundException('Tarea no encontrada');
    }
    this.assertTaskAccess(task, actor, scope);
    this.assertTransitionAllowed(task, input.status, scope !== 'ALL');
    // Repetir «Bloqueada» no crea otro evento ni otro motivo (C10-6).
    if (task.status === TaskStatus.BLOCKED && input.status === TaskStatus.BLOCKED) return task;

    // El motivo vive solo en el evento `BLOCKED` (C10-1); con otro destino no se guarda.
    const notes = input.status === TaskStatus.BLOCKED ? input.notes?.trim() : undefined;
    return this.persistStatusWithManager(
      manager,
      task,
      input.status,
      actor,
      notes ? { notes } : {},
    );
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
    // El llamante ya retiene la orden: el orden de bloqueo es siempre orden y después tarea.
    const task = await manager.findOne(OperationalTask, {
      where: { id: taskId, tenantId },
      lock: { mode: 'pessimistic_write' },
    });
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
    detail: { executionOrderId?: string; notes?: string } = {},
  ): Promise<OperationalTask> {
    task.status = status;
    task.resolvedAt = status === TaskStatus.RESOLVED ? new Date() : null;
    task.closedAt = status === TaskStatus.CANCELLED ? new Date() : null;

    const saved = await manager.save(OperationalTask, task);

    await this.timelineService.recordWithManager(manager, {
      taskId: task.id,
      tenantId: task.tenantId,
      eventType: this.mapTransitionEventType(status),
      payload: { to: status, ...detail },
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
      const task = await qr.manager.findOne(OperationalTask, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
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
      const task = await qr.manager.findOne(OperationalTask, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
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

  /** Dentro de una transacción se pasa su `manager`: así no se abre otra conexión. */
  private async assertRecipientIsAllowed(
    recipientType: TaskRecipientType,
    recipientRefId: string | null,
    manager?: EntityManager,
  ): Promise<void> {
    if (recipientType !== TaskRecipientType.INTERNAL_USER || !recipientRefId) {
      return;
    }

    const user = manager
      ? await this.usersService.findAccountStateWithManager(manager, recipientRefId)
      : await this.usersService.findOne(recipientRefId);
    if (!user) {
      throw new NotFoundException(`Usuario ${recipientRefId} no encontrado.`);
    }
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

    if (!TASK_STATUS_TRANSITIONS[task.status].includes(nextStatus)) {
      throw new BadRequestException(
        `La transición ${task.status} -> ${nextStatus} no está permitida para esta tarea.`,
      );
    }

    if (restrictTargets && !TASK_ASSIGNEE_TARGET_STATUSES.includes(nextStatus)) {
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
