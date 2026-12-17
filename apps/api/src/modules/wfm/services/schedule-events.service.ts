import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  TenantContext,
  runInTenantSchema,
  NonRealizationCause,
  ScheduleEvent,
  ScheduleRescheduleLog,
  VisitRequest,
  WorkOrder,
} from '@iwana/db';
import {
  AuditAction,
  NonRealizationCauseCategory,
  ScheduleEventStatus,
  VisitRequestStatus,
  WfmWorkType,
  WorkOrderSourceContext,
  WorkOrderStatus,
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
import { ScheduleConflictService } from './schedule-conflict.service';
import { assertScheduleStartNotInPast } from './schedule-past-guard';
import { WorkOrdersService } from './work-orders.service';
import {
  managesAllDispatch,
  seesAllDispatch,
  type WfmActorPermissions,
} from './wfm-actor-permissions';
import { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import { AuditService } from '../../audit/audit.service';

/** Estados terminales — no se puede editar ni transicionar desde aqui. */
const TERMINAL_STATUSES: ScheduleEventStatus[] = [
  ScheduleEventStatus.COMPLETED,
  ScheduleEventStatus.CANCELLED,
  ScheduleEventStatus.NO_SHOW,
];

const MOVE_TO_PENDING_ALLOWED_STATUSES = new Set<ScheduleEventStatus>([
  ScheduleEventStatus.DRAFT,
  ScheduleEventStatus.SCHEDULED,
  ScheduleEventStatus.RESCHEDULED,
]);

/** Duracion minima del evento: 15 minutos en milisegundos. */
const MIN_DURATION_MS = 15 * 60 * 1000;

const nullableUuid = (value: string | null | undefined): string | null =>
  value === undefined || value === null ? null : value.toLowerCase();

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
    private readonly executionOrdersService?: ExecutionOrderSchedulingPort,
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

  /** Estado del evento sin dirección, coordenadas ni referencias al suscriptor, para la auditoría. */
  private auditSnapshot(event: ScheduleEvent): Record<string, unknown> {
    return {
      type: event.type,
      status: event.status,
      assignedUserId: event.assignedUserId,
      organizationSiteId: event.organizationSiteId ?? null,
      scheduledStartAt: event.scheduledStartAt,
      scheduledEndAt: event.scheduledEndAt,
    };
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
  async create(input: CreateScheduleEventInput, actor: JwtPayload): Promise<ScheduleEvent> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = CreateScheduleEventSchema.parse(input);
    const startAt = new Date(validated.scheduledStartAt);
    const endAt = new Date(validated.scheduledEndAt);
    const organizationSiteId = validated.organizationSiteId ?? null;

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
      const existingExecutionOrderEvent = validated.executionOrderId
        ? await qr.manager.findOne(ScheduleEvent, {
            where: { tenantId, executionOrderId: validated.executionOrderId },
          })
        : null;
      const exactExecutionOrderReplay =
        existingExecutionOrderEvent !== null &&
        isSameExecutionOrderSchedule(existingExecutionOrderEvent, validated);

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
        ticketId: validated.ticketId ?? null,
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
          this.auditSnapshot(created),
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
            originRefId: validated.ticketId ?? validated.expedienteId ?? null,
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
      const event = await qr.manager.findOne(ScheduleEvent, { where: { id, tenantId } });

      if (!event) {
        throw new NotFoundException(`Evento ${id} no encontrado`);
      }

      if (TERMINAL_STATUSES.includes(event.status as ScheduleEventStatus)) {
        throw new BadRequestException(
          `El evento esta en estado terminal (${event.status}) y no puede editarse`,
        );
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
      await this.auditWrite(qr.manager, actor, AuditAction.UPDATE, id, this.auditSnapshot(event), {
        ...this.auditSnapshot(updated),
        // Solo los nombres de los campos enviados: los valores pueden ser datos del suscriptor.
        fields: Object.keys(validated).filter(
          (field) => validated[field as keyof UpdateScheduleEventInput] !== undefined,
        ),
      });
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
   * Reagenda un evento: actualiza horario, cambia estado a RESCHEDULED
   * y genera entrada de auditoria en schedule_reschedule_logs (append-only).
   */
  async reschedule(
    id: string,
    input: RescheduleEventInput,
    actor: JwtPayload,
  ): Promise<ScheduleEvent> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = RescheduleEventSchema.parse(input);

    const startMs = new Date(validated.scheduledStartAt).getTime();
    const endMs = new Date(validated.scheduledEndAt).getTime();
    if (endMs - startMs < MIN_DURATION_MS) {
      throw new BadRequestException('La duracion minima del evento es de 15 minutos');
    }

    assertScheduleStartNotInPast(validated.scheduledStartAt);

    // Puede abrir su propia conexión: se lee antes de la transacción, sin conocer aún el tipo.
    const timezone = await this.tenantSettingsReadPort.getTimezone(tenantId);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const event = await qr.manager.findOne(ScheduleEvent, { where: { id, tenantId } });

      if (!event) {
        throw new NotFoundException(`Evento ${id} no encontrado`);
      }

      if (TERMINAL_STATUSES.includes(event.status as ScheduleEventStatus)) {
        throw new BadRequestException(
          `El evento esta en estado terminal (${event.status}) y no puede reagendarse`,
        );
      }

      await this.assertInstallationScheduleWindow(
        event.type,
        tenantId,
        event.organizationSiteId ?? null,
        event.assignedUserId,
        new Date(validated.scheduledStartAt),
        new Date(validated.scheduledEndAt),
        timezone,
        qr.manager,
      );

      // Verificar conflicto real con el usuario asignado
      const hasConflict = await this.conflictService.hasConflictWithManager(qr.manager, {
        tenantId,
        assignedUserId: event.assignedUserId,
        scheduledStartAt: validated.scheduledStartAt,
        scheduledEndAt: validated.scheduledEndAt,
        excludeEventId: id,
      });
      if (hasConflict) {
        throw new BadRequestException(
          'La persona asignada ya tiene un evento activo en el nuevo rango horario',
        );
      }

      // Registrar log de reagendamiento (append-only)
      const log = qr.manager.create(ScheduleRescheduleLog, {
        tenantId,
        scheduleEventId: id,
        fromStartAt: event.scheduledStartAt,
        fromEndAt: event.scheduledEndAt,
        toStartAt: new Date(validated.scheduledStartAt),
        toEndAt: new Date(validated.scheduledEndAt),
        reason: validated.reason,
        notes: validated.notes ?? null,
        changedBy: actor.sub,
      });
      await qr.manager.save(ScheduleRescheduleLog, log);

      // Actualizar evento
      const updates: Partial<ScheduleEvent> = {
        scheduledStartAt: new Date(validated.scheduledStartAt),
        scheduledEndAt: new Date(validated.scheduledEndAt),
        status: ScheduleEventStatus.RESCHEDULED,
        updatedBy: actor.sub,
      };

      await qr.manager.update(ScheduleEvent, { id, tenantId }, updates);
      if (event.executionOrderId) {
        await this.assertExecutionOrderPort().rescheduleFromSchedulingWithManager(
          qr.manager,
          tenantId,
          {
            executionOrderId: event.executionOrderId,
            scheduleEventId: id,
            plannedWindowStartAt: validated.scheduledStartAt,
            plannedWindowEndAt: validated.scheduledEndAt,
          },
          actor,
        );
      }
      return { ...event, ...updates } as ScheduleEvent;
    });
  }

  /**
   * Devuelve un evento de agenda a la bandeja pendiente o lo cierra como intento fallido.
   *
   * Dos caminos distintos (ADR-076 D7, ADR-077 D6):
   * - REPROGRAM: cambio de cita sin desplazamiento. Conserva evento, OT y EO.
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
      const event = await qr.manager.findOne(ScheduleEvent, { where: { id, tenantId } });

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

      // ─── REPROGRAMACIÓN PLANIFICADA ────────────────────────────────────────
      if (validated.intent === 'REPROGRAM') {
        // Conservar el evento (no soft-delete), volver a SCHEDULED.
        // El evento se reagendará con su nuevo horario mediante reschedule().
        await qr.manager.update(
          ScheduleEvent,
          { id, tenantId },
          { status: ScheduleEventStatus.SCHEDULED, updatedBy: actor.sub },
        );

        const visitRequestUpdates: Partial<VisitRequest> = {
          status: VisitRequestStatus.READY_TO_SCHEDULE,
          scheduleEventId: null,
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
        await qr.manager.update(
          WorkOrder,
          { id: woId, tenantId },
          {
            scheduledEventId: null,
            status: WorkOrderStatus.CANCELLED,
            closedBy: actor.sub,
            closedAt: new Date(),
          },
        );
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
      });

      if (!event) {
        throw new NotFoundException(`Evento ${eventId} no encontrado`);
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
      await manager.update(
        WorkOrder,
        { id: woId, tenantId },
        {
          scheduledEventId: null,
          status: WorkOrderStatus.CANCELLED,
          closedBy: actor.sub,
          closedAt: new Date(),
        },
      );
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
        'La fecha de instalacion no pudo resolverse en el timezone del tenant.',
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
        'La instalacion debe quedar dentro del horario operativo configurado.',
      );
    }
  }

  /**
   * Cancela un evento de agenda cerrando el ciclo completo:
   * - Evento → CANCELLED + soft-delete
   * - WorkOrder asociada → CANCELLED
   * - ExecutionOrder asociada → cancelada via MOD11 port
   * - VisitRequest vinculada → READY_TO_SCHEDULE (reprogramable)
   */
  async cancel(id: string, actor: JwtPayload): Promise<void> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const event = await qr.manager.findOne(ScheduleEvent, { where: { id, tenantId } });

      if (!event) {
        throw new NotFoundException(`Evento ${id} no encontrado`);
      }

      if (TERMINAL_STATUSES.includes(event.status as ScheduleEventStatus)) {
        throw new BadRequestException(
          `El evento esta en estado terminal (${event.status}) y no puede cancelarse`,
        );
      }

      // 1. Buscar VisitRequest asociada
      const visitRequest = await qr.manager.findOne(VisitRequest, {
        where: { tenantId, scheduleEventId: id },
      });

      // 2. Cancelar WorkOrder
      if (event.workOrderId) {
        await qr.manager.update(
          WorkOrder,
          { id: event.workOrderId, tenantId },
          {
            scheduledEventId: null,
            status: WorkOrderStatus.CANCELLED,
            closedBy: actor.sub,
            closedAt: new Date(),
          },
        );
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
        this.auditSnapshot(event),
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
    if (!this.executionOrdersService) {
      throw new Error(
        'EXECUTION_ORDER_SCHEDULING_PORT no está disponible. ' +
          'Asegúrate de que el módulo Tasks (MOD11) esté importado en WfmModule.',
      );
    }
    return this.executionOrdersService;
  }
}
