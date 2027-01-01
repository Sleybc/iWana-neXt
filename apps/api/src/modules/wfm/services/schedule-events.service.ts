import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  ForbiddenException,
} from '@nestjs/common';
import { ZodError } from 'zod';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  TenantContext,
  runInTenantSchema,
  NonRealizationCause,
  ScheduleEvent,
  ScheduleRescheduleLog,
  VisitRequest,
} from '@iwana/db';
import {
  AuditAction,
  RESCHEDULE_VISIT_ERROR_CODE,
  NonRealizationCauseCategory,
  RESCHEDULABLE_EVENT_STATUSES,
  type RescheduleVisitHistoryItem,
  ScheduleEventStatus,
  VisitRequestStatus,
  WfmWorkType,
  WorkOrderSourceContext,
  type ListResponse,
} from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import {
  EXECUTION_ORDER_SCHEDULING_PORT,
  ExecutionOrderSchedulingPort,
} from '../../tasks/ports/execution-order-scheduling.port';
import { buildPageMeta, clampLimit } from '../../../common/pagination';
import { clampPage } from '../../../common/pagination/clamp-page';
import {
  CreateScheduleEventInput,
  CreateScheduleEventSchema,
  MoveScheduleEventToPendingInput,
  MoveScheduleEventToPendingSchema,
  ReviewNonRealizationInput,
  ReviewNonRealizationSchema,
  UpdateScheduleEventInput,
  UpdateScheduleEventSchema,
  TransitionScheduleEventInput,
  TransitionScheduleEventSchema,
  RescheduleEventInput,
  RescheduleEventSchema,
  ListScheduleEventsQueryDto,
} from '../dto';
import { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import {
  getLocalDateString,
  isScheduleRangeWithinOperatingWindow,
} from './installation-schedule-window';
import { OperatingWindowResolverService } from './operating-window-resolver.service';
import { findInstallationWindowViolation } from './installation-window-violation';
import { nullableUuid } from './nullable-uuid';
import { assertExecutionOrderPort, scheduleEventAuditSnapshot } from './parked-visit';
import { lockScheduleAssignee } from './schedule-assignee-lock';
import { ScheduleConflictService } from './schedule-conflict.service';
import { assertSchedulableAssignee } from './schedulable-assignee';
import { andWhereOverdue } from './overdue-events';
import { assertScheduleStartNotInPast } from './schedule-past-guard';
import {
  cancelOpenWorkOrder,
  reassignOpenWorkOrder,
  WorkOrdersService,
} from './work-orders.service';
import {
  managesAllDispatch,
  seesAllDispatch,
  TICKET_LINK_FORBIDDEN_MESSAGE,
  type WfmActorPermissions,
} from './wfm-actor-permissions';
import { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import { AuditService } from '../../audit/audit.service';
import { UsersService } from '../../users/users.service';
import { CrmInstallationSchedulingReadPort } from '../../crm/ports/crm-installation-scheduling-read.port';
import {
  AssuranceTicketReferenceReadPort,
  requireTicketId,
} from '../../assurance/ports/assurance-ticket-reference-read.port';
import { originExpedienteId } from '../privacy/visit-request-titular-link';
import { assertInstallationExpedientes } from './assert-installation-expedientes';
import { assertTaskReference } from './assert-task-reference';

/** Estados terminales — no se puede editar ni transicionar desde aqui. */
const TERMINAL_STATUSES: ScheduleEventStatus[] = [
  ScheduleEventStatus.COMPLETED,
  ScheduleEventStatus.CANCELLED,
  ScheduleEventStatus.NO_SHOW,
];

/** Vencidas o cerradas como no realizadas: las únicas cuya causa revisa el coordinador (ADR-077). */
const UNPERFORMED_STATUSES = new Set<ScheduleEventStatus>([
  ScheduleEventStatus.EXPIRED,
  ScheduleEventStatus.CANCELLED,
  ScheduleEventStatus.NO_SHOW,
]);

/** Solicitudes cerradas: mover su visita a pendientes no las reabre. */
const CLOSED_VISIT_REQUEST_STATUSES = new Set<VisitRequestStatus>([
  VisitRequestStatus.CLOSED,
  VisitRequestStatus.CANCELLED,
  VisitRequestStatus.REJECTED,
  VisitRequestStatus.EXPIRED,
]);

const MOVE_TO_PENDING_ALLOWED_STATUSES = new Set<ScheduleEventStatus>([
  ScheduleEventStatus.DRAFT,
  ScheduleEventStatus.SCHEDULED,
  ScheduleEventStatus.RESCHEDULED,
]);

/** Tope del historial de reagendamientos de una visita. */
const RESCHEDULE_HISTORY_LIMIT = 200;

/** Duracion minima del evento: 15 minutos en milisegundos. */
const MIN_DURATION_MS = 15 * 60 * 1000;

/**
 * `executionOrderId` es la clave natural del acto E3: repetir el mismo vínculo
 * con el mismo contenido devuelve el evento dueño, sin crear otro.
 */
function isSameExecutionOrderSchedule(
  event: ScheduleEvent,
  input: CreateScheduleEventInput,
): boolean {
  const sameNullableCoordinate = (
    persisted: string | null,
    requested: number | null | undefined,
  ): boolean => {
    if (persisted === null || requested === null || requested === undefined) {
      return persisted === null && (requested === null || requested === undefined);
    }

    const persistedNumber = Number(persisted);
    return (
      Number.isFinite(persistedNumber) &&
      Number.isFinite(requested) &&
      persistedNumber.toFixed(7) === requested.toFixed(7)
    );
  };

  return (
    event.type === input.type &&
    event.title === input.title &&
    event.description === (input.description ?? null) &&
    event.scheduledStartAt.getTime() === new Date(input.scheduledStartAt).getTime() &&
    event.scheduledEndAt.getTime() === new Date(input.scheduledEndAt).getTime() &&
    event.assignedUserId === nullableUuid(input.assignedUserId) &&
    event.organizationSiteId === nullableUuid(input.organizationSiteId) &&
    event.address === (input.address ?? null) &&
    event.municipality === (input.municipality ?? null) &&
    event.sector === (input.sector ?? null) &&
    sameNullableCoordinate(event.latitude, input.latitude) &&
    sameNullableCoordinate(event.longitude, input.longitude) &&
    event.expedienteId === nullableUuid(input.expedienteId) &&
    event.subscriberId === nullableUuid(input.subscriberId) &&
    event.ticketId === (input.ticketId ?? null) &&
    event.contractId === nullableUuid(input.contractId)
  );
}

// Lo muestra el portal: sin la clave técnica del permiso.
const TASK_ORIGIN_FORBIDDEN_MESSAGE =
  'No tienes permiso para agendar trabajo originado en una tarea. Pídelo a quien coordina la agenda.';
const EXISTING_ORDER_FORBIDDEN_MESSAGE =
  'No tienes permiso para agendar una orden de trabajo que ya existe. Pídelo a quien coordina la agenda.';

@Injectable()
export class ScheduleEventsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(WfmTenantSettingsReadPort)
    private readonly tenantSettingsReadPort: WfmTenantSettingsReadPort,
    private readonly operatingWindowResolver: OperatingWindowResolverService,
    private readonly conflictService: ScheduleConflictService,
    private readonly workOrdersService: WorkOrdersService,
    @Inject(CrmSubscriberReadPort)
    private readonly crmSubscriberReadPort: CrmSubscriberReadPort,
    private readonly auditService: AuditService,
    @Optional()
    @Inject(EXECUTION_ORDER_SCHEDULING_PORT)
    private readonly executionOrdersService: ExecutionOrderSchedulingPort | undefined,
    // Persona elegible al crear, editar o reagendar con otro responsable (mismas reglas que al agendar).
    private readonly usersService: UsersService,
    @Inject(CrmInstallationSchedulingReadPort)
    private readonly installationSchedulingPort: CrmInstallationSchedulingReadPort,
    @Optional()
    private readonly ticketReferenceReadPort?: AssuranceTicketReferenceReadPort,
  ) {}

  /** Inyectado lazy para evitar dependencia circular — se setea desde WfmModule */
  nonRealizationSlaService?: {
    evaluateSlaAction(
      cause: {
        category: NonRealizationCauseCategory;
        label: string;
        requiresEvidence: boolean;
        pausesSla: boolean;
        closesWork: boolean;
      },
      retryCount: number,
      evidenceSubmitted: boolean,
    ): { action: 'PAUSE' | 'CONTINUE' | 'CLOSE'; reason: string };
    consumesRetry(category: NonRealizationCauseCategory): boolean;
    isCustomerCause(category: NonRealizationCauseCategory): boolean;
    computeReclassificationRetryDelta(
      previousCategory: NonRealizationCauseCategory | null,
      newCategory: NonRealizationCauseCategory,
    ): number;
  };
  nonRealizationCausesService?: {
    getById(id: string): Promise<{
      category: NonRealizationCauseCategory;
      label: string;
      requiresEvidence: boolean;
      pausesSla: boolean;
      closesWork: boolean;
    }>;
  };

  /** Lista eventos del tenant con filtros opcionales; sin `wfm.dispatch.read`, solo los asignados. */
  async list(
    query: ListScheduleEventsQueryDto,
    actor: JwtPayload,
    permissions: WfmActorPermissions,
  ): Promise<ListResponse<ScheduleEvent>> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const subscriberExpedienteId = query.subscriberId
      ? await this.crmSubscriberReadPort.findExpedienteId(tenantId, schemaName, query.subscriberId)
      : null;
    const cappedLimit = clampLimit(query.limit);
    const { page, limit } = clampPage(query.page ?? 1, cappedLimit);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(ScheduleEvent, 'se')
        .where('se.tenant_id = :tenantId', { tenantId })
        .andWhere('se.deleted_at IS NULL')
        .orderBy('se.scheduled_start_at', 'ASC')
        .addOrderBy('se.id', 'ASC')
        .skip((page - 1) * limit)
        .take(limit);

      // Sin `wfm.dispatch.read`, solo los eventos asignados al actor (ADR-120 D-1).
      if (!seesAllDispatch(permissions)) {
        qb.andWhere('se.assigned_user_id = :uid', { uid: actor.sub });
      }

      if (query.from && query.to) {
        qb.andWhere('se.scheduled_start_at < :to AND se.scheduled_end_at > :from', {
          from: query.from,
          to: query.to,
        });
      } else if (query.from) {
        qb.andWhere('se.scheduled_end_at > :from', { from: query.from });
      } else if (query.to) {
        qb.andWhere('se.scheduled_start_at < :to', { to: query.to });
      }
      if (query.assignedUserId) {
        qb.andWhere('se.assigned_user_id = :assignedUserId', {
          assignedUserId: query.assignedUserId,
        });
      }
      if (query.expedienteId) {
        qb.andWhere('se.expediente_id = :expedienteId', { expedienteId: query.expedienteId });
      }
      if (query.subscriberId) {
        if (subscriberExpedienteId) {
          qb.andWhere(
            '(se.subscriber_id = :subscriberId OR se.expediente_id = :subscriberExpedienteId)',
            {
              subscriberId: query.subscriberId,
              subscriberExpedienteId,
            },
          );
        } else {
          qb.andWhere('se.subscriber_id = :subscriberId', { subscriberId: query.subscriberId });
        }
        qb.andWhere('se.ticket_id IS NULL');
      }
      if (query.type) {
        qb.andWhere('se.type = :type', { type: query.type });
      }
      if (query.status) {
        qb.andWhere('se.status = :status', { status: query.status });
      }
      if (query.overdue) {
        andWhereOverdue(qb, new Date());
      }
      if (query.municipality) {
        qb.andWhere('se.municipality ILIKE :mun', { mun: `%${query.municipality}%` });
      }
      if (query.sector) {
        qb.andWhere('se.sector ILIKE :sector', { sector: `%${query.sector}%` });
      }

      const [data, total] = await qb.getManyAndCount();
      return {
        data,
        meta: buildPageMeta({
          total,
          page,
          limit,
          randomAccess: true,
          sortableFields: [],
        }),
      };
    });
  }

  /** Obtiene un evento por id; sin `wfm.dispatch.read`, solo si está asignado al actor. */
  async getById(
    id: string,
    actor: JwtPayload,
    permissions: WfmActorPermissions,
  ): Promise<ScheduleEvent> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const event = await qr.manager.findOne(ScheduleEvent, { where: { id, tenantId } });

      if (!event) {
        throw new NotFoundException(`Evento ${id} no encontrado`);
      }

      // Fuera del alcance de quien consulta responde igual que inexistente:
      // 404 sin revelar que el evento existe (spec agenda 2026-11-19 CA-9).
      if (!seesAllDispatch(permissions) && event.assignedUserId !== actor.sub) {
        throw new NotFoundException(`Evento ${id} no encontrado`);
      }

      return event;
    });
  }

  /**
   * Historial de reagendamientos, del más reciente al más antiguo (contrato `reschedule-visit.ts`).
   * Mismo alcance que `getById`: fuera de él responde igual que una visita inexistente. Las notas
   * no salen en la lectura.
   */
  async listReschedules(
    id: string,
    actor: JwtPayload,
    permissions: WfmActorPermissions,
  ): Promise<RescheduleVisitHistoryItem[]> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const event = await qr.manager.findOne(ScheduleEvent, { where: { id, tenantId } });
      if (!event || (!seesAllDispatch(permissions) && event.assignedUserId !== actor.sub)) {
        throw new NotFoundException(`Evento ${id} no encontrado`);
      }

      const logs = await qr.manager.find(ScheduleRescheduleLog, {
        where: { tenantId, scheduleEventId: id },
        order: { createdAt: 'DESC', id: 'DESC' },
        take: RESCHEDULE_HISTORY_LIMIT,
      });
      return logs.map((log) => ({
        id: log.id,
        changedAt: log.createdAt.toISOString(),
        changedBy: log.changedBy,
        fromStartAt: log.fromStartAt.toISOString(),
        fromEndAt: log.fromEndAt.toISOString(),
        toStartAt: log.toStartAt.toISOString(),
        toEndAt: log.toEndAt.toISOString(),
        reason: log.reason,
        fromAssignedUserId: log.fromAssignedUserId,
        toAssignedUserId: log.toAssignedUserId,
      }));
    });
  }

  /** Auditoría dentro de la transacción de la escritura: si falla, la escritura se revierte. */
  private auditWrite(
    manager: EntityManager,
    actor: JwtPayload,
    action: AuditAction,
    entityId: string,
    oldValue: Record<string, unknown> | null,
    newValue: Record<string, unknown> | null,
  ): Promise<void> {
    return this.auditService.logWithin(
      { action, entityType: 'ScheduleEvent', entityId, userId: actor.sub, oldValue, newValue },
      manager,
    );
  }

  /** Crea un evento de agenda con deteccion de conflictos y Work Order embebida opcional. */
  async create(
    input: CreateScheduleEventInput,
    actor: JwtPayload,
    permissions: WfmActorPermissions,
  ): Promise<ScheduleEvent> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = CreateScheduleEventSchema.parse(input);
    const startAt = new Date(validated.scheduledStartAt);
    const endAt = new Date(validated.scheduledEndAt);
    const organizationSiteId = validated.organizationSiteId ?? null;

    // Antes de buscar la tarea: sin permiso, la respuesta no revela si existe.
    if (
      validated.workOrder?.sourceContext === WorkOrderSourceContext.TASKS &&
      !seesAllDispatch(permissions)
    ) {
      throw new ForbiddenException(TASK_ORIGIN_FORBIDDEN_MESSAGE);
    }
    // Antes de leer la orden: el mismo 403 exista o no, también al repetir un alta guardada.
    if (validated.executionOrderId && !seesAllDispatch(permissions)) {
      throw new ForbiddenException(EXISTING_ORDER_FORBIDDEN_MESSAGE);
    }
    if (validated.ticketId?.trim() && !seesAllDispatch(permissions)) {
      throw new ForbiddenException(TICKET_LINK_FORBIDDEN_MESSAGE);
    }

    // Validar duracion minima
    const startMs = startAt.getTime();
    const endMs = endAt.getTime();
    if (endMs - startMs < MIN_DURATION_MS) {
      throw new BadRequestException('La duracion minima del evento es de 15 minutos');
    }

    assertScheduleStartNotInPast(startAt);

    if (validated.type === WfmWorkType.INSTALLATION) {
      await this.assertInstallationScheduleWindow(
        validated.type,
        tenantId,
        organizationSiteId,
        validated.assignedUserId,
        startAt,
        endAt,
        await this.tenantSettingsReadPort.getTimezone(tenantId),
      );
    }

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // Persona de destino antes del choque: dos altas a la misma persona se esperan entre sí.
      await lockScheduleAssignee(qr.manager, tenantId, validated.assignedUserId);
      const existingExecutionOrderEvent = validated.executionOrderId
        ? await qr.manager.findOne(ScheduleEvent, {
            where: { tenantId, executionOrderId: validated.executionOrderId },
          })
        : null;
      const exactExecutionOrderReplay =
        existingExecutionOrderEvent !== null &&
        isSameExecutionOrderSchedule(existingExecutionOrderEvent, validated);
      // Repetir un alta ya guardada no vuelve a juzgar a la persona (podría haber quedado inactiva).
      if (!exactExecutionOrderReplay) {
        await assertSchedulableAssignee(this.usersService, qr.manager, validated.assignedUserId);
      }

      const hasConflict = await this.conflictService.hasConflictWithManager(qr.manager, {
        tenantId,
        assignedUserId: validated.assignedUserId,
        scheduledStartAt: validated.scheduledStartAt,
        scheduledEndAt: validated.scheduledEndAt,
        ...(exactExecutionOrderReplay ? { excludeEventId: existingExecutionOrderEvent.id } : {}),
      });
      if (hasConflict) {
        throw new BadRequestException(
          'La persona asignada ya tiene un evento activo en ese rango horario',
        );
      }

      if (exactExecutionOrderReplay) {
        return existingExecutionOrderEvent;
      }

      // Antes de escribir; con `executionOrderId` la orden de trabajo enviada no se usa.
      if (
        !validated.executionOrderId &&
        validated.workOrder?.sourceContext === WorkOrderSourceContext.TASKS
      ) {
        await assertTaskReference(
          this.executionOrdersService,
          qr.manager,
          tenantId,
          validated.workOrder.sourceRef,
        );
      }

      // Con `executionOrderId` el ticket no llega a la orden: queda en el evento como se envió.
      let ticketId = validated.ticketId ?? null;
      if (!validated.executionOrderId) {
        ticketId = ticketId?.trim()
          ? await requireTicketId(this.ticketReferenceReadPort, ticketId, qr)
          : null;
      }

      // Vínculo directo y origen comercial de la orden, si nombran oportunidades distintas ambas.
      const installationExpedientes =
        validated.type === WfmWorkType.INSTALLATION
          ? await assertInstallationExpedientes(
              this.installationSchedulingPort,
              qr.manager,
              tenantId,
              [
                validated.expedienteId,
                validated.workOrder &&
                  originExpedienteId({
                    originContext: validated.workOrder.sourceContext,
                    originRef: validated.workOrder.sourceRef ?? null,
                  }),
              ],
            )
          : null;

      const event = qr.manager.create(ScheduleEvent, {
        tenantId,
        type: validated.type,
        status: ScheduleEventStatus.DRAFT,
        title: validated.title,
        description: validated.description ?? null,
        scheduledStartAt: startAt,
        scheduledEndAt: endAt,
        assignedUserId: validated.assignedUserId,
        organizationSiteId,
        address: validated.address ?? null,
        municipality: validated.municipality ?? null,
        sector: validated.sector ?? null,
        latitude: validated.latitude !== undefined ? String(validated.latitude) : null,
        longitude: validated.longitude !== undefined ? String(validated.longitude) : null,
        expedienteId: validated.expedienteId ?? null,
        subscriberId: validated.subscriberId ?? null,
        ticketId,
        contractId: validated.contractId ?? null,
        workOrderId: null,
        executionOrderId: null,
        createdBy: actor.sub,
        updatedBy: actor.sub,
      });

      const savedEvent = await qr.manager.save(ScheduleEvent, event);
      // Una sola entrada por evento creado, sea cual sea el camino de vínculo que cierre la creación.
      const audited = async (created: ScheduleEvent): Promise<ScheduleEvent> => {
        await this.auditWrite(
          qr.manager,
          actor,
          AuditAction.CREATE,
          created.id,
          null,
          scheduleEventAuditSnapshot(created),
        );
        return created;
      };

      if (validated.executionOrderId) {
        const executionOrder = await this.assertExecutionOrderPort().linkFromSchedulingWithManager(
          qr.manager,
          tenantId,
          {
            executionOrderId: validated.executionOrderId,
            scheduleEventId: savedEvent.id,
            organizationSiteId: savedEvent.organizationSiteId,
            assignedTechnicianId: validated.assignedUserId,
            workType: savedEvent.type,
            plannedWindowStartAt: validated.scheduledStartAt,
            plannedWindowEndAt: validated.scheduledEndAt,
          },
          actor,
        );

        // El origen de una orden existente solo se conoce al ligarla; el rechazo revierte todo.
        if (installationExpedientes) {
          await assertInstallationExpedientes(
            this.installationSchedulingPort,
            qr.manager,
            tenantId,
            [
              originExpedienteId({
                originContext: executionOrder.originContext,
                originRef: executionOrder.originRefId,
              }),
            ],
            installationExpedientes,
          );
        }

        savedEvent.executionOrderId = executionOrder.id;
        savedEvent.updatedBy = actor.sub;
        return audited(await qr.manager.save(ScheduleEvent, savedEvent));
      }

      if (!validated.workOrder) {
        if (!this.executionOrdersService) {
          return audited(savedEvent);
        }

        const executionOrder = await this.executionOrdersService.createFromSchedulingWithManager(
          qr.manager,
          tenantId,
          {
            visitRequestId: null,
            scheduleEventId: savedEvent.id,
            organizationSiteId: savedEvent.organizationSiteId,
            assignedTechnicianId: validated.assignedUserId,
            originContext: WorkOrderSourceContext.MANUAL,
            originRefId: ticketId ?? validated.expedienteId ?? null,
            taskId: null,
            ticketId: savedEvent.ticketId ?? null,
            subscriberId: savedEvent.subscriberId ?? null,
            customerDisplayLabel: validated.title,
            serviceAddress: validated.address ?? null,
            municipality: validated.municipality ?? null,
            sector: validated.sector ?? null,
            workType: validated.type,
            workSummary: validated.title,
            workInstructions: validated.description ?? null,
            plannedWindowStartAt: validated.scheduledStartAt,
            plannedWindowEndAt: validated.scheduledEndAt,
          },
          actor,
          seesAllDispatch(permissions),
        );

        if (executionOrder?.id) {
          savedEvent.executionOrderId = executionOrder.id;
          savedEvent.updatedBy = actor.sub;
        }
        return audited(await qr.manager.save(ScheduleEvent, savedEvent));
      }

      const workOrder = await this.workOrdersService.createWithinManager(
        qr.manager,
        tenantId,
        validated.workOrder,
        validated.assignedUserId,
        actor.sub,
        savedEvent.id,
      );

      savedEvent.workOrderId = workOrder.id;
      if (this.executionOrdersService) {
        const executionOrder = await this.executionOrdersService.createFromSchedulingWithManager(
          qr.manager,
          tenantId,
          {
            visitRequestId: null,
            scheduleEventId: savedEvent.id,
            organizationSiteId: savedEvent.organizationSiteId,
            assignedTechnicianId: validated.assignedUserId,
            originContext: validated.workOrder.sourceContext ?? WorkOrderSourceContext.MANUAL,
            originRefId: validated.workOrder.sourceRef ?? null,
            taskId:
              validated.workOrder.sourceContext === WorkOrderSourceContext.TASKS
                ? (validated.workOrder.sourceRef ?? null)
                : null,
            ticketId: savedEvent.ticketId ?? null,
            subscriberId: savedEvent.subscriberId ?? null,
            customerDisplayLabel: validated.title,
            serviceAddress: validated.address ?? null,
            municipality: validated.municipality ?? null,
            sector: validated.sector ?? null,
            workType: validated.type,
            workSummary: validated.workOrder.summary,
            workInstructions: validated.workOrder.notes ?? validated.description ?? null,
            plannedWindowStartAt: validated.scheduledStartAt,
            plannedWindowEndAt: validated.scheduledEndAt,
          },
          actor,
          seesAllDispatch(permissions),
        );

        if (executionOrder?.id) {
          savedEvent.executionOrderId = executionOrder.id;
        }
      }
      savedEvent.updatedBy = actor.sub;
      return audited(await qr.manager.save(ScheduleEvent, savedEvent));
    });
  }

  /** Actualiza campos editables de un evento que no este en estado terminal. */
  async update(
    id: string,
    input: UpdateScheduleEventInput,
    actor: JwtPayload,
  ): Promise<ScheduleEvent> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = UpdateScheduleEventSchema.parse(input);
    const changesTime = Boolean(validated.scheduledStartAt || validated.scheduledEndAt);
    // Puede abrir su propia conexión: se lee antes de la transacción, sin conocer aún el tipo.
    const timezone =
      changesTime || validated.assignedUserId || validated.organizationSiteId !== undefined
        ? await this.tenantSettingsReadPort.getTimezone(tenantId)
        : null;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      let event = await qr.manager.findOne(ScheduleEvent, { where: { id, tenantId } });

      if (!event) {
        throw new NotFoundException(`Evento ${id} no encontrado`);
      }

      if (TERMINAL_STATUSES.includes(event.status as ScheduleEventStatus)) {
        throw new BadRequestException(
          `El evento esta en estado terminal (${event.status}) y no puede editarse`,
        );
      }

      if (changesTime || validated.assignedUserId || validated.organizationSiteId !== undefined) {
        // Persona de destino → visita: dos cambios hacia la misma persona se esperan entre sí.
        const lockedAssignee = validated.assignedUserId ?? event.assignedUserId;
        await lockScheduleAssignee(qr.manager, tenantId, lockedAssignee);
        // Lo leído antes de bloquear se vuelve a leer después.
        const locked = await qr.manager.findOne(ScheduleEvent, {
          where: { id, tenantId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!locked) {
          throw new NotFoundException(`Evento ${id} no encontrado`);
        }
        if (
          nullableUuid(validated.assignedUserId ?? locked.assignedUserId) !==
          nullableUuid(lockedAssignee)
        ) {
          throw new ConflictException('El evento cambió mientras se editaba. Vuelve a intentarlo.');
        }
        if (TERMINAL_STATUSES.includes(locked.status as ScheduleEventStatus)) {
          throw new BadRequestException(
            `El evento esta en estado terminal (${locked.status}) y no puede editarse`,
          );
        }
        event = locked;
      }

      // `undefined` = sin cambio; `null` quita la sede (B-07).
      const organizationSiteId =
        validated.organizationSiteId !== undefined
          ? validated.organizationSiteId
          : (event.organizationSiteId ?? null);

      const assignedUid = validated.assignedUserId ?? event.assignedUserId;
      // Reenviar la misma persona o sede no es un cambio.
      const changesAssignment =
        nullableUuid(assignedUid) !== nullableUuid(event.assignedUserId) ||
        nullableUuid(organizationSiteId) !== nullableUuid(event.organizationSiteId);

      // La orden manda sobre la sede: la agenda no la mueve (ni la quita) en una visita vinculada.
      if (
        event.executionOrderId &&
        nullableUuid(organizationSiteId) !== nullableUuid(event.organizationSiteId)
      ) {
        throw new ConflictException({
          code: RESCHEDULE_VISIT_ERROR_CODE.EXECUTION_ORDER_SITE_MISMATCH,
          message: 'La sede de una visita con orden de trabajo no se puede cambiar.',
        });
      }
      if (nullableUuid(assignedUid) !== nullableUuid(event.assignedUserId)) {
        await assertSchedulableAssignee(this.usersService, qr.manager, assignedUid);
      }

      // Si cambia el horario, la persona o la sede, validar ventana y cruces sin contar este evento
      if (changesTime || changesAssignment) {
        const startAt = validated.scheduledStartAt ?? event.scheduledStartAt.toISOString();
        const endAt = validated.scheduledEndAt ?? event.scheduledEndAt.toISOString();

        const nextStartAt = new Date(startAt);
        const nextEndAt = new Date(endAt);
        // Reasignar no elige una hora nueva: vale también para un evento ya empezado.
        if (changesTime) {
          if (nextEndAt.getTime() - nextStartAt.getTime() < MIN_DURATION_MS) {
            throw new BadRequestException('La duracion minima del evento es de 15 minutos');
          }

          assertScheduleStartNotInPast(nextStartAt);
        }

        await this.assertInstallationScheduleWindow(
          event.type,
          tenantId,
          organizationSiteId,
          assignedUid,
          nextStartAt,
          nextEndAt,
          timezone,
          qr.manager,
        );

        const conflict = await this.conflictService.hasConflictWithManager(qr.manager, {
          tenantId,
          assignedUserId: assignedUid,
          scheduledStartAt: startAt,
          scheduledEndAt: endAt,
          excludeEventId: id,
        });
        if (conflict) {
          throw new BadRequestException(
            'La persona asignada ya tiene un evento activo en ese rango horario',
          );
        }
      }

      // Solo al ligar la instalación a otra oportunidad; mover hora o persona no la vuelve a juzgar.
      const nextExpedienteId = nullableUuid(validated.expedienteId);
      if (
        event.type === WfmWorkType.INSTALLATION &&
        nextExpedienteId &&
        nextExpedienteId.toLowerCase() !== event.expedienteId?.toLowerCase()
      ) {
        await this.installationSchedulingPort.assertCanScheduleInstallation(
          qr.manager,
          tenantId,
          nextExpedienteId,
        );
      }

      const updates: Partial<ScheduleEvent> = {
        updatedBy: actor.sub,
      };

      // Solo asignar campos definidos (exactOptionalPropertyTypes requiere no incluir undefined)
      if (validated.title !== undefined) updates.title = validated.title;
      if (validated.description !== undefined) updates.description = validated.description;
      if (validated.scheduledStartAt !== undefined)
        updates.scheduledStartAt = new Date(validated.scheduledStartAt);
      if (validated.scheduledEndAt !== undefined)
        updates.scheduledEndAt = new Date(validated.scheduledEndAt);
      if (validated.assignedUserId !== undefined) updates.assignedUserId = validated.assignedUserId;
      if (validated.organizationSiteId !== undefined)
        updates.organizationSiteId = organizationSiteId;
      if (validated.address !== undefined) updates.address = validated.address;
      if (validated.municipality !== undefined) updates.municipality = validated.municipality;
      if (validated.sector !== undefined) updates.sector = validated.sector;
      if (validated.expedienteId !== undefined) updates.expedienteId = validated.expedienteId;
      if (validated.subscriberId !== undefined) updates.subscriberId = validated.subscriberId;
      if (validated.ticketId !== undefined) updates.ticketId = validated.ticketId;
      if (validated.contractId !== undefined) updates.contractId = validated.contractId;

      // Normalizar lat/lon a string para TypeORM (tipo numeric almacenado como string)
      if (validated.latitude !== undefined) {
        updates.latitude = validated.latitude !== null ? String(validated.latitude) : null;
      }
      if (validated.longitude !== undefined) {
        updates.longitude = validated.longitude !== null ? String(validated.longitude) : null;
      }

      await qr.manager.update(ScheduleEvent, { id, tenantId }, updates);
      const updated = { ...event, ...updates } as ScheduleEvent;
      if (nullableUuid(assignedUid) !== nullableUuid(event.assignedUserId)) {
        await reassignOpenWorkOrder(qr.manager, tenantId, event.workOrderId, assignedUid);
      }
      // La orden vinculada cambia de ventana y persona junto con la visita, o ninguna.
      const movesOrder =
        event.executionOrderId !== null &&
        event.executionOrderId !== undefined &&
        (updated.scheduledStartAt.getTime() !== event.scheduledStartAt.getTime() ||
          updated.scheduledEndAt.getTime() !== event.scheduledEndAt.getTime() ||
          changesAssignment);
      if (movesOrder) {
        await this.assertExecutionOrderPort().rescheduleFromSchedulingWithManager(
          qr.manager,
          tenantId,
          {
            executionOrderId: event.executionOrderId!,
            scheduleEventId: id,
            plannedWindowStartAt: updated.scheduledStartAt.toISOString(),
            plannedWindowEndAt: updated.scheduledEndAt.toISOString(),
            // Solo si la persona cambia: editar la hora no devuelve la orden al técnico de la visita.
            ...(nullableUuid(updated.assignedUserId) !== nullableUuid(event.assignedUserId)
              ? { assignedTechnicianId: updated.assignedUserId }
              : {}),
          },
          actor,
        );
      }
      await this.auditWrite(
        qr.manager,
        actor,
        AuditAction.UPDATE,
        id,
        scheduleEventAuditSnapshot(event),
        {
          ...scheduleEventAuditSnapshot(updated),
          // Solo los nombres de los campos enviados: los valores pueden ser datos del suscriptor.
          fields: Object.keys(validated).filter(
            (field) => validated[field as keyof UpdateScheduleEventInput] !== undefined,
          ),
        },
      );
      return updated;
    });
  }

  /** Transiciona el estado operativo de un evento de agenda. */
  async transitionStatus(
    id: string,
    input: TransitionScheduleEventInput,
    actor: JwtPayload,
    permissions: WfmActorPermissions,
  ): Promise<ScheduleEvent> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = TransitionScheduleEventSchema.parse(input);
    // Reagendar tiene su acción (conserva el estado); `RESCHEDULED` queda solo como estado heredado.
    if (validated.status === ScheduleEventStatus.RESCHEDULED) {
      throw new BadRequestException('Para reagendar una visita usa la acción Reagendar.');
    }

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const event = await qr.manager.findOne(ScheduleEvent, { where: { id, tenantId } });

      if (!event) {
        throw new NotFoundException(`Evento ${id} no encontrado`);
      }

      // Sin `wfm.dispatch.manage`, solo los propios (SR8-09).
      if (!managesAllDispatch(permissions) && event.assignedUserId !== actor.sub) {
        // Mismo 404 que un id inexistente: no revela que el evento existe (CA-9).
        throw new NotFoundException(`Evento ${id} no encontrado`);
      }

      if (TERMINAL_STATUSES.includes(event.status as ScheduleEventStatus)) {
        throw new BadRequestException(`El evento esta en estado terminal (${event.status})`);
      }

      await qr.manager.update(
        ScheduleEvent,
        { id, tenantId },
        { status: validated.status, updatedBy: actor.sub },
      );

      return { ...event, status: validated.status, updatedBy: actor.sub } as ScheduleEvent;
    });
  }

  /**
   * Reagenda una visita (contrato `reschedule-visit.ts`). Conserva el estado (la heredada
   * `RESCHEDULED` pasa a `SCHEDULED`), puede cambiar de responsable y deja una entrada en
   * `schedule_reschedule_logs` (append-only). Visita y orden vinculada cambian juntas o ninguna.
   *
   * Orden de bloqueos: persona de destino → visita → orden (vía el puerto de MOD11). Orden de
   * comprobación: existe → repetición → cambiada por otra persona → estado → pasado → persona
   * elegible → ventana de instalación → choque → orden vinculada.
   */
  async reschedule(
    id: string,
    input: RescheduleEventInput,
    actor: JwtPayload,
  ): Promise<ScheduleEvent> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const parsed = RescheduleEventSchema.safeParse(input);
    if (!parsed.success) {
      // Mismo cuerpo de validación que el resto del repo: 400, nunca 500.
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Los datos enviados no cumplen con las reglas de validación.',
        details: new ZodError(parsed.error.issues.slice(0, 50)).flatten(),
      });
    }
    const validated = parsed.data;
    const startAt = new Date(validated.scheduledStartAt);
    const endAt = new Date(validated.scheduledEndAt);
    const expectedUpdatedMs = new Date(validated.expectedUpdatedAt).getTime();

    // Puede abrir su propia conexión: se lee antes de la transacción. Sin ajustes de la empresa no se
    // reagenda ninguna visita (spec §4, CA-RG-17).
    const timezone = await this.tenantSettingsReadPort.getTimezone(tenantId).catch(() => null);
    if (timezone === null) {
      throw new ServiceUnavailableException({
        code: RESCHEDULE_VISIT_ERROR_CODE.TENANT_SETTINGS_UNAVAILABLE,
        message: 'No se pudieron leer los ajustes de la empresa.',
      });
    }

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const manager = qr.manager;
      const found = await manager.findOne(ScheduleEvent, { where: { id, tenantId } });
      if (!found) {
        throw new NotFoundException(`Evento ${id} no encontrado`);
      }

      const destination = validated.assignedUserId ?? found.assignedUserId;
      await lockScheduleAssignee(manager, tenantId, destination);
      // Lo leído antes de bloquear se vuelve a leer después.
      const event = await manager.findOne(ScheduleEvent, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!event) {
        throw new NotFoundException(`Evento ${id} no encontrado`);
      }
      const changedByOther = (): ConflictException =>
        new ConflictException({
          code: RESCHEDULE_VISIT_ERROR_CODE.SCHEDULE_EVENT_CHANGED,
          message: 'Otra persona cambió esta visita.',
          details: {
            scheduledStartAt: event.scheduledStartAt.toISOString(),
            scheduledEndAt: event.scheduledEndAt.toISOString(),
            assignedUserId: event.assignedUserId,
            status: event.status,
            updatedAt: event.updatedAt.toISOString(),
          },
        });
      // Sin responsable en la petición, el bloqueo se tomó sobre el que se leyó antes.
      if (
        validated.assignedUserId === undefined &&
        nullableUuid(event.assignedUserId) !== nullableUuid(destination)
      ) {
        throw changedByOther();
      }
      const changesAssignee = nullableUuid(destination) !== nullableUuid(event.assignedUserId);

      // Repetición: la misma persona repite lo mismo tras perder la conexión.
      const last = await manager.findOne(ScheduleRescheduleLog, {
        where: { tenantId, scheduleEventId: id },
        order: { createdAt: 'DESC', id: 'DESC' },
      });
      if (
        last &&
        !changesAssignee &&
        event.scheduledStartAt.getTime() === startAt.getTime() &&
        event.scheduledEndAt.getTime() === endAt.getTime() &&
        last.changedBy === actor.sub &&
        last.toStartAt.getTime() === startAt.getTime() &&
        last.toEndAt.getTime() === endAt.getTime() &&
        last.reason === validated.reason &&
        (last.toAssignedUserId === null ||
          nullableUuid(last.toAssignedUserId) === nullableUuid(event.assignedUserId))
      ) {
        return event;
      }

      if (event.updatedAt.getTime() !== expectedUpdatedMs) {
        throw changedByOther();
      }

      if (!(RESCHEDULABLE_EVENT_STATUSES as readonly string[]).includes(event.status)) {
        throw new ConflictException({
          code: RESCHEDULE_VISIT_ERROR_CODE.SCHEDULE_EVENT_NOT_RESCHEDULABLE,
          message: 'La visita no se puede reagendar en su estado actual.',
          details: { status: event.status },
        });
      }

      if (startAt.getTime() < Date.now()) {
        throw new BadRequestException({
          code: RESCHEDULE_VISIT_ERROR_CODE.SCHEDULE_START_IN_PAST,
          message: 'La hora de llegada ya pasó.',
        });
      }

      // Siempre, también sin cambio de responsable: reagendar no deja la visita con una persona inactiva.
      await assertSchedulableAssignee(this.usersService, manager, destination);

      if (event.type === WfmWorkType.INSTALLATION) {
        const violation = await findInstallationWindowViolation(
          this.operatingWindowResolver,
          manager,
          {
            tenantId,
            organizationSiteId: event.organizationSiteId ?? null,
            technicianId: destination,
            startAt,
            endAt,
            timezone,
          },
        );
        if (violation) {
          throw new BadRequestException({
            code: RESCHEDULE_VISIT_ERROR_CODE.INSTALLATION_OUTSIDE_WINDOW,
            message: 'La instalación debe quedar dentro del horario operativo configurado.',
            details: { window: violation.window },
          });
        }
      }

      const other = await this.conflictService.findConflictWithManager(manager, {
        tenantId,
        assignedUserId: destination,
        scheduledStartAt: validated.scheduledStartAt,
        scheduledEndAt: validated.scheduledEndAt,
        excludeEventId: id,
      });
      if (other) {
        throw new ConflictException({
          code: RESCHEDULE_VISIT_ERROR_CODE.SCHEDULE_EVENT_CONFLICT,
          message: 'La persona asignada ya tiene otra visita en ese horario.',
          details: {
            scheduledStartAt: other.scheduledStartAt.toISOString(),
            scheduledEndAt: other.scheduledEndAt.toISOString(),
          },
        });
      }

      // Registro de reagendamiento (append-only); ni el motivo ni las notas van a la auditoría.
      await manager.save(
        ScheduleRescheduleLog,
        manager.create(ScheduleRescheduleLog, {
          tenantId,
          scheduleEventId: id,
          fromStartAt: event.scheduledStartAt,
          fromEndAt: event.scheduledEndAt,
          toStartAt: startAt,
          toEndAt: endAt,
          fromAssignedUserId: event.assignedUserId,
          toAssignedUserId: destination,
          reason: validated.reason,
          notes: validated.notes ?? null,
          changedBy: actor.sub,
        }),
      );

      const updates: Partial<ScheduleEvent> = {
        scheduledStartAt: startAt,
        scheduledEndAt: endAt,
        // Reagendar conserva el estado; la heredada Reagendada vuelve a Programada.
        status:
          event.status === ScheduleEventStatus.RESCHEDULED
            ? ScheduleEventStatus.SCHEDULED
            : event.status,
        updatedBy: actor.sub,
        ...(changesAssignee ? { assignedUserId: destination } : {}),
      };
      await manager.update(ScheduleEvent, { id, tenantId }, updates);
      if (changesAssignee) {
        await reassignOpenWorkOrder(manager, tenantId, event.workOrderId, destination);
      }

      if (event.executionOrderId) {
        await this.assertExecutionOrderPort().rescheduleFromSchedulingWithManager(
          manager,
          tenantId,
          {
            executionOrderId: event.executionOrderId,
            scheduleEventId: id,
            plannedWindowStartAt: validated.scheduledStartAt,
            plannedWindowEndAt: validated.scheduledEndAt,
            assignedTechnicianId: destination,
          },
          actor,
        );
      }

      // Con el `updatedAt` nuevo, que el cliente usa como `expectedUpdatedAt` de lo siguiente.
      return (
        (await manager.findOne(ScheduleEvent, { where: { id, tenantId } })) ??
        ({ ...event, ...updates } as ScheduleEvent)
      );
    });
  }

  /**
   * Devuelve un evento de agenda a la bandeja pendiente o lo cierra como intento fallido.
   *
   * Dos caminos distintos (ADR-076 D7, ADR-077 D6):
   * - REPROGRAM: cambio de cita sin desplazamiento. Retira el evento de la agenda (borrado lógico)
   *   y lo deja vinculado a la solicitud con su OT y su EO: agendarla otra vez lo reactiva.
   * - FAILED_ATTEMPT: hubo intento real. Cierra evento en terminal (NO_SHOW/CANCELLED),
   *   cierra OT/EO, incrementa retry_count si la causa es del cliente.
   */
  async moveToPending(
    id: string,
    input: MoveScheduleEventToPendingInput,
    actor: JwtPayload,
  ): Promise<VisitRequest> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = MoveScheduleEventToPendingSchema.parse(input);

    if (validated.intent === 'FAILED_ATTEMPT' && !validated.failureCause) {
      throw new BadRequestException(
        'Para un intento fallido es obligatorio indicar la causa (CUSTOMER, OPERATIONAL o FORCE_MAJEURE)',
      );
    }

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // Orden único de bloqueos: visita → orden.
      const event = await qr.manager.findOne(ScheduleEvent, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!event) {
        throw new NotFoundException(`Evento ${id} no encontrado`);
      }

      if (!MOVE_TO_PENDING_ALLOWED_STATUSES.has(event.status as ScheduleEventStatus)) {
        throw new BadRequestException(
          `El evento esta en estado ${event.status} y no puede devolverse a pendiente`,
        );
      }

      const visitRequest = await qr.manager.findOne(VisitRequest, {
        where: { tenantId, scheduleEventId: id },
      });

      if (!visitRequest) {
        throw new BadRequestException(
          'El evento no tiene una solicitud de visita vinculada para devolver a pendiente',
        );
      }

      if (CLOSED_VISIT_REQUEST_STATUSES.has(visitRequest.status)) {
        throw new ConflictException({
          code: 'VISIT_REQUEST_CLOSED',
          message: 'La solicitud de esta visita ya está cerrada y no puede volver a pendientes.',
        });
      }

      // ─── REPROGRAMACIÓN PLANIFICADA ────────────────────────────────────────
      if (validated.intent === 'REPROGRAM') {
        // Con la orden en curso, bloqueada o cerrada se rechaza y no cambia nada.
        const executionOrderId = event.executionOrderId ?? visitRequest.executionOrderId;
        if (executionOrderId) {
          await this.assertExecutionOrderPort().rescheduleFromSchedulingWithManager(
            qr.manager,
            tenantId,
            {
              executionOrderId,
              scheduleEventId: id,
              plannedWindowStartAt: event.scheduledStartAt.toISOString(),
              plannedWindowEndAt: event.scheduledEndAt.toISOString(),
              checkOnly: true,
            },
            actor,
          );
        }

        // Sale de la agenda sin perder el vínculo: `scheduleVisitRequest` reactiva este mismo evento.
        await qr.manager.update(
          ScheduleEvent,
          { id, tenantId },
          { status: ScheduleEventStatus.SCHEDULED, updatedBy: actor.sub },
        );
        await qr.manager.softDelete(ScheduleEvent, { id, tenantId });
        await this.auditWrite(
          qr.manager,
          actor,
          AuditAction.UPDATE,
          id,
          scheduleEventAuditSnapshot(event),
          {
            ...scheduleEventAuditSnapshot(event),
            status: ScheduleEventStatus.SCHEDULED,
            movedToPending: true,
          },
        );

        const visitRequestUpdates: Partial<VisitRequest> = {
          status: VisitRequestStatus.READY_TO_SCHEDULE,
          // Lo corregido en la agenda manda: de aquí se vuelve a agendar.
          description: event.description,
          address: event.address,
          municipality: event.municipality,
          sector: event.sector,
          latitude: event.latitude === null ? null : Number(event.latitude),
          longitude: event.longitude === null ? null : Number(event.longitude),
          workOrderId: visitRequest.workOrderId ?? event.workOrderId ?? null,
          executionOrderId: visitRequest.executionOrderId ?? event.executionOrderId ?? null,
          scheduledByUserId: null,
          scheduledAt: null,
        };

        await qr.manager.update(
          VisitRequest,
          { id: visitRequest.id, tenantId },
          visitRequestUpdates,
        );

        return { ...visitRequest, ...visitRequestUpdates } as VisitRequest;
      }

      // ─── INTENTO FALLIDO ──────────────────────────────────────────────────
      // Resolver la causa desde la taxonomía si se proveyó nonRealizationCauseId
      let nonRealizationCause: NonRealizationCause | null = null;
      if (validated.nonRealizationCauseId) {
        nonRealizationCause = await qr.manager.findOne(NonRealizationCause, {
          where: { id: validated.nonRealizationCauseId, tenantId },
        });
      }

      // Derivar failureCause desde la taxonomía si no vino explícita
      const effectiveFailureCause: NonRealizationCauseCategory =
        nonRealizationCause?.category ??
        (validated.failureCause as NonRealizationCauseCategory) ??
        NonRealizationCauseCategory.CUSTOMER;

      const isCustomerCause =
        this.nonRealizationSlaService?.isCustomerCause(effectiveFailureCause) ??
        effectiveFailureCause === 'CUSTOMER';

      const terminalEventStatus = isCustomerCause
        ? ScheduleEventStatus.NO_SHOW
        : ScheduleEventStatus.CANCELLED;

      // 1. Cerrar evento en estado terminal con campos de clasificación
      await qr.manager.update(
        ScheduleEvent,
        { id, tenantId },
        {
          status: terminalEventStatus,
          updatedBy: actor.sub,
          nonRealizationCauseId: validated.nonRealizationCauseId ?? null,
          failureReason: validated.failureReason ?? null,
          evidenceSubmitted: validated.evidenceSubmitted ?? false,
          causeReportedById: actor.sub,
          causeReportedAt: new Date(),
        },
      );
      await qr.manager.softDelete(ScheduleEvent, { id, tenantId });

      // 2. Cancelar WorkOrder asociada
      const woId = visitRequest.workOrderId ?? event.workOrderId;
      if (woId) {
        await cancelOpenWorkOrder(qr.manager, tenantId, woId, actor.sub);
      }

      // 3. Cancelar ExecutionOrder asociada
      const eoId = visitRequest.executionOrderId ?? event.executionOrderId;
      if (eoId) {
        const eoPort = this.assertExecutionOrderPort();
        // MOD11 T2 (CA-14): el motivo lleva la causa de la taxonomía cuando
        // existe —dato estructurado `[código] etiqueta`—, no solo el texto
        // libre ni el literal fijo. El copy visible es de AI-PROD-UX; aquí
        // viaja el dato que lo soporta.
        const cancelReason = nonRealizationCause
          ? `[${nonRealizationCause.code}] ${nonRealizationCause.label}`
          : (validated.failureReason ?? 'Intento fallido — evento cerrado desde agenda');
        await eoPort.cancelFromSchedulingWithManager(
          qr.manager,
          tenantId,
          eoId,
          id,
          cancelReason,
          actor,
        );
      }

      // 4. VisitRequest → REQUIRES_RESCHEDULE
      const retryIncrement = isCustomerCause ? 1 : 0;

      // Incrementar retry_count usando SQL nativo para evitar race condition
      if (retryIncrement > 0) {
        await qr.manager.query(
          `UPDATE visit_requests SET retry_count = retry_count + 1 WHERE id = $1 AND tenant_id = $2`,
          [visitRequest.id, tenantId],
        );
      }

      // Evaluar acción de SLA si tenemos causa de la taxonomía
      let slaPausedAt: Date | null = null;
      if (nonRealizationCause && this.nonRealizationSlaService) {
        const slaEvaluation = this.nonRealizationSlaService.evaluateSlaAction(
          nonRealizationCause,
          (visitRequest.retryCount ?? 0) + retryIncrement,
          validated.evidenceSubmitted ?? false,
        );

        if (slaEvaluation.action === 'PAUSE') {
          slaPausedAt = new Date();
        }
        // CLOSE y CONTINUE no modifican slaPausedAt aquí —
        // CLOSE lo maneja el coordinador explícitamente
      }

      // Actualizar los campos restantes
      const visitRequestUpdates: Partial<VisitRequest> & { retryCount?: number } = {
        status: VisitRequestStatus.REQUIRES_RESCHEDULE,
        scheduleEventId: null,
        workOrderId: null,
        executionOrderId: null,
        scheduledByUserId: null,
        scheduledAt: null,
        ...(slaPausedAt ? { slaPausedAt } : {}),
      };

      await qr.manager.update(VisitRequest, { id: visitRequest.id, tenantId }, visitRequestUpdates);

      return {
        ...visitRequest,
        ...visitRequestUpdates,
        retryCount: (visitRequest.retryCount ?? 0) + retryIncrement,
      } as VisitRequest;
    });
  }

  /**
   * Revisión del coordinador de la causa de no realización.
   *
   * Confirma la clasificación del técnico o la reclasifica. La del coordinador
   * es autoritativa para SLA, contador de intentos y métricas (ADR-077 D2).
   *
   * - La clasificación del técnico (nonRealizationCauseId) se conserva.
   * - La del coordinador (reviewedCauseId) es la que gobierna.
   * - Si el coordinador reclasifica de no-cliente a cliente, incrementa retry_count retroactivamente.
   * - Si reclasifica de cliente a no-cliente, NO decrementa el contador.
   * - Eventos EXPIRED (barrido D7) exigen decision: RESCHEDULE | CLOSE_CASE.
   */
  async reviewNonRealizationCause(
    eventId: string,
    input: ReviewNonRealizationInput,
    actor: JwtPayload,
  ): Promise<ScheduleEvent> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = ReviewNonRealizationSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const event = await qr.manager.findOne(ScheduleEvent, {
        where: { id: eventId, tenantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!event) {
        throw new NotFoundException(`Evento ${eventId} no encontrado`);
      }

      if (!UNPERFORMED_STATUSES.has(event.status)) {
        throw new ConflictException({
          code: 'SCHEDULE_EVENT_NOT_UNPERFORMED',
          message: 'Solo se puede revisar la causa de una visita vencida o que no se realizó.',
        });
      }

      const cause = await qr.manager.findOne(NonRealizationCause, {
        where: { id: validated.nonRealizationCauseId, tenantId },
      });

      if (!cause) {
        throw new BadRequestException(
          `Causa de no realización ${validated.nonRealizationCauseId} no encontrada`,
        );
      }

      // ADR-077 D7: el barrido solo marca EXPIRED; la decisión humana es obligatoria.
      if (event.status === ScheduleEventStatus.EXPIRED && !validated.decision) {
        throw new BadRequestException(
          "El evento está vencido y requiere decision: 'RESCHEDULE' para devolver a reagendar o 'CLOSE_CASE' para cerrar el caso.",
        );
      }

      const previousCauseId = event.reviewedCauseId ?? event.nonRealizationCauseId;
      let previousCategory: NonRealizationCauseCategory | null = null;

      if (previousCauseId) {
        const previousCause = await qr.manager.findOne(NonRealizationCause, {
          where: { id: previousCauseId, tenantId },
        });
        previousCategory = previousCause?.category ?? null;
      }

      const retryDelta = this.nonRealizationSlaService
        ? this.nonRealizationSlaService.computeReclassificationRetryDelta(
            previousCategory,
            cause.category,
          )
        : 0;

      const reviewNotes = validated.notes ?? null;

      await qr.manager.update(
        ScheduleEvent,
        { id: eventId, tenantId },
        {
          reviewedCauseId: cause.id,
          causeReviewedById: actor.sub,
          causeReviewedAt: new Date(),
          reviewNotes,
          updatedBy: actor.sub,
          // Si no había causa del técnico (sin reporte), dejar rastro de la asignada
          ...(event.nonRealizationCauseId ? {} : { nonRealizationCauseId: cause.id }),
        },
      );

      const visitRequest = await qr.manager.findOne(VisitRequest, {
        where: { tenantId, scheduleEventId: eventId },
      });

      if (retryDelta > 0 && visitRequest) {
        await qr.manager.query(
          `UPDATE visit_requests SET retry_count = retry_count + 1 WHERE id = $1 AND tenant_id = $2`,
          [visitRequest.id, tenantId],
        );
      }

      if (validated.decision && visitRequest) {
        await this.applyReviewDestinationDecision(
          qr.manager,
          tenantId,
          event,
          visitRequest,
          cause,
          retryDelta,
          validated.decision,
          actor,
        );
      } else if (this.nonRealizationSlaService && visitRequest) {
        const slaEvaluation = this.nonRealizationSlaService.evaluateSlaAction(
          cause,
          (visitRequest.retryCount ?? 0) + retryDelta,
          event.evidenceSubmitted,
        );

        if (slaEvaluation.action === 'PAUSE' && !visitRequest.slaPausedAt) {
          await qr.manager.update(
            VisitRequest,
            { id: visitRequest.id, tenantId },
            { slaPausedAt: new Date() },
          );
        }
      }

      return {
        ...event,
        reviewedCauseId: cause.id,
        reviewNotes,
        ...(event.nonRealizationCauseId ? {} : { nonRealizationCauseId: cause.id }),
      } as ScheduleEvent;
    });
  }

  /**
   * Aplica el destino decidido por el coordinador sobre la VisitRequest vinculada.
   * El evento permanece en su estado terminal (EXPIRED / NO_SHOW / etc.).
   */
  private async applyReviewDestinationDecision(
    manager: EntityManager,
    tenantId: string,
    event: ScheduleEvent,
    visitRequest: VisitRequest,
    cause: NonRealizationCause,
    retryDelta: number,
    decision: 'RESCHEDULE' | 'CLOSE_CASE',
    actor: JwtPayload,
  ): Promise<void> {
    // Cerrar OT / EO asociadas al intento vencido o no realizado
    const woId = visitRequest.workOrderId ?? event.workOrderId;
    if (woId) {
      await cancelOpenWorkOrder(manager, tenantId, woId, actor.sub);
    }

    const eoId = visitRequest.executionOrderId ?? event.executionOrderId;
    if (eoId) {
      const eoPort = this.assertExecutionOrderPort();
      // MOD11 T2 (CA-14): la vía dice lo que hace —el motivo registra la
      // causa reclasificada (`[código] etiqueta` de la taxonomía) y la
      // decisión, en vez del literal fijo que ocultaba la reclasificación.
      const decisionLabel =
        decision === 'CLOSE_CASE' ? 'Cierre por decisión del coordinador' : 'Reprogramación';
      await eoPort.cancelFromSchedulingWithManager(
        manager,
        tenantId,
        eoId,
        event.id,
        `${decisionLabel} tras visita no realizada / vencida — causa [${cause.code}] ${cause.label}`,
        actor,
        // El cierre en campo «No ejecutada» ya dejó la orden cerrada: solo falta decidir el destino.
        { acceptAlreadyUnperformed: true },
      );
    }

    if (decision === 'CLOSE_CASE') {
      await manager.update(
        VisitRequest,
        { id: visitRequest.id, tenantId },
        {
          status: VisitRequestStatus.CANCELLED,
          scheduleEventId: null,
          workOrderId: null,
          executionOrderId: null,
          scheduledByUserId: null,
          scheduledAt: null,
          cancelReason: 'Cierre por decisión del coordinador tras visita no realizada',
          cancelledAt: new Date(),
          cancelledByUserId: actor.sub,
        },
      );
      return;
    }

    // RESCHEDULE → REQUIRES_RESCHEDULE (agendable, sin degradar a READY)
    let slaPausedAt: Date | null = null;
    if (this.nonRealizationSlaService) {
      const slaEvaluation = this.nonRealizationSlaService.evaluateSlaAction(
        cause,
        (visitRequest.retryCount ?? 0) + retryDelta,
        event.evidenceSubmitted,
      );
      if (slaEvaluation.action === 'PAUSE') {
        slaPausedAt = new Date();
      }
    }

    await manager.update(
      VisitRequest,
      { id: visitRequest.id, tenantId },
      {
        status: VisitRequestStatus.REQUIRES_RESCHEDULE,
        scheduleEventId: null,
        workOrderId: null,
        executionOrderId: null,
        scheduledByUserId: null,
        scheduledAt: null,
        ...(slaPausedAt ? { slaPausedAt } : {}),
      },
    );
  }

  private async assertInstallationScheduleWindow(
    type: WfmWorkType,
    tenantId: string,
    organizationSiteId: string | null,
    technicianId: string,
    startAt: Date,
    endAt: Date,
    timezone: string | null,
    manager?: EntityManager,
  ): Promise<void> {
    if (type !== WfmWorkType.INSTALLATION) {
      return;
    }

    const dateLocal = timezone ? getLocalDateString(startAt, timezone) : null;

    if (!timezone || !dateLocal) {
      throw new BadRequestException(
        'No se pudo determinar el día de la instalación. Revisa la fecha y la zona horaria de la empresa.',
      );
    }

    const window = manager
      ? await this.operatingWindowResolver.resolveWithManager(manager, {
          tenantId,
          organizationSiteId,
          technicianId,
          dateLocal,
          timezone,
        })
      : await this.operatingWindowResolver.resolve({
          tenantId,
          organizationSiteId,
          technicianId,
          dateLocal,
          timezone,
        });

    if (
      window.status !== 'OPEN' ||
      !window.startTime ||
      !window.endTime ||
      !isScheduleRangeWithinOperatingWindow(startAt, endAt, timezone, {
        startTime: window.startTime,
        endTime: window.endTime,
      })
    ) {
      throw new BadRequestException(
        'La instalación debe quedar dentro del horario operativo configurado.',
      );
    }
  }

  /**
   * Cancela un evento de agenda cerrando el ciclo completo:
   * - Evento → CANCELLED + soft-delete
   * - WorkOrder asociada → CANCELLED
   * - ExecutionOrder asociada → cancelada via MOD11 port
   * - VisitRequest vinculada → READY_TO_SCHEDULE (reprogramable)
   *
   * Con la visita vencida, o ella o su orden en curso, se rechaza (409) y no cambia nada.
   */
  async cancel(id: string, actor: JwtPayload): Promise<void> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // Orden único de bloqueos: visita → orden (como reagendar, editar y asignar desde la orden).
      const event = await qr.manager.findOne(ScheduleEvent, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!event) {
        throw new NotFoundException('La visita no existe.');
      }

      if (TERMINAL_STATUSES.includes(event.status as ScheduleEventStatus)) {
        throw new BadRequestException('La visita ya está cerrada y no se puede cancelar.');
      }

      // ADR-077 D7: la vencida exige la decisión de una persona sobre su causa y su destino.
      if (event.status === ScheduleEventStatus.EXPIRED) {
        throw new ConflictException({
          code: 'SCHEDULE_EVENT_EXPIRED',
          message:
            'La visita está vencida y no se puede cancelar aquí. Decide qué hacer con ella en «Visitas sin realizar».',
        });
      }

      if (
        event.status === ScheduleEventStatus.EN_ROUTE ||
        event.status === ScheduleEventStatus.IN_PROGRESS
      ) {
        throw new ConflictException({
          code: RESCHEDULE_VISIT_ERROR_CODE.EXECUTION_ORDER_IN_EXECUTION,
          message: 'La visita ya está en progreso y no se puede cancelar.',
        });
      }

      // 1. Buscar VisitRequest asociada
      const visitRequest = await qr.manager.findOne(VisitRequest, {
        where: { tenantId, scheduleEventId: id },
      });

      // 2. Cancelar WorkOrder
      if (event.workOrderId) {
        await cancelOpenWorkOrder(qr.manager, tenantId, event.workOrderId, actor.sub);
      }

      // 3. Cancelar ExecutionOrder via port MOD11
      if (event.executionOrderId) {
        const eoPort = this.assertExecutionOrderPort();
        await eoPort.cancelFromSchedulingWithManager(
          qr.manager,
          tenantId,
          event.executionOrderId,
          id,
          'Cancelado desde agenda',
          actor,
          { rejectInExecution: true },
        );
      }

      // 4. Evento → CANCELLED + soft-delete
      await qr.manager.update(
        ScheduleEvent,
        { id, tenantId },
        { status: ScheduleEventStatus.CANCELLED, updatedBy: actor.sub },
      );
      await qr.manager.softDelete(ScheduleEvent, { id, tenantId });
      await this.auditWrite(
        qr.manager,
        actor,
        AuditAction.DELETE,
        id,
        scheduleEventAuditSnapshot(event),
        null,
      );

      // 5. VisitRequest → READY_TO_SCHEDULE (debe poder reagendarse)
      if (visitRequest) {
        await qr.manager.update(
          VisitRequest,
          { id: visitRequest.id, tenantId },
          {
            status: VisitRequestStatus.READY_TO_SCHEDULE,
            scheduleEventId: null,
            workOrderId: null,
            executionOrderId: null,
            scheduledByUserId: null,
            scheduledAt: null,
          },
        );
      }
    });
  }

  /**
   * Afirma que el puerto de ExecutionOrder está disponible.
   * Lanza error descriptivo si MOD11 no está importado.
   */
  private assertExecutionOrderPort(): ExecutionOrderSchedulingPort {
    return assertExecutionOrderPort(this.executionOrdersService);
  }
}
