import { ConflictException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ScheduleEvent, VisitRequest } from '@iwana/db';
import {
  AuditAction,
  RESCHEDULE_VISIT_ERROR_CODE,
  ScheduleEventStatus,
  VisitRequestStatus,
  WfmWorkType,
} from '@iwana/shared';
import { In, type EntityManager } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { UsersService } from '../../users/users.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import {
  WfmEventAssignmentPort,
  type CancelLinkedEventInput,
  type ReassignLinkedEventInput,
} from '../ports/wfm-event-assignment.port';
import { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import { findInstallationWindowViolation } from './installation-window-violation';
import { OperatingWindowResolverService } from './operating-window-resolver.service';
import { isParkedEvent, scheduleEventAuditSnapshot } from './parked-visit';
import { lockScheduleAssignee } from './schedule-assignee-lock';
import { assertSchedulableAssignee } from './schedulable-assignee';
import { ScheduleConflictService } from './schedule-conflict.service';
import { cancelOpenWorkOrder, reassignOpenWorkOrder } from './work-orders.service';

/** Visitas que ocupan al responsable: las que se mueven o se cancelan junto con su orden. */
const MOVABLE_STATUSES = new Set<ScheduleEventStatus>([
  ScheduleEventStatus.DRAFT,
  ScheduleEventStatus.SCHEDULED,
  ScheduleEventStatus.RESCHEDULED,
  ScheduleEventStatus.EN_ROUTE,
  ScheduleEventStatus.IN_PROGRESS,
]);

/** Solicitudes que siguen vivas: las cerradas o rechazadas no vuelven a «por programar». */
const OPEN_REQUEST_STATUSES = [
  VisitRequestStatus.PENDING,
  VisitRequestStatus.NEEDS_CONTEXT,
  VisitRequestStatus.READY_TO_SCHEDULE,
  VisitRequestStatus.SCHEDULED,
  VisitRequestStatus.IN_EXECUTION,
  VisitRequestStatus.REQUIRES_RESCHEDULE,
];

/**
 * Adaptador del puerto MOD11→MOD09 de asignación. Sin `WfmModule`: lo cablea un módulo fino para
 * que `tasks` no cierre un ciclo con `wfm`.
 */
@Injectable()
export class ScheduleEventAssignmentService extends WfmEventAssignmentPort {
  constructor(
    private readonly conflictService: ScheduleConflictService,
    private readonly operatingWindowResolver: OperatingWindowResolverService,
    @Inject(WfmTenantSettingsReadPort)
    private readonly tenantSettingsReadPort: WfmTenantSettingsReadPort,
    private readonly auditService: AuditService,
    private readonly usersService: UsersService,
  ) {
    super();
  }

  async resolveTimezone(tenantId: string): Promise<string | null> {
    return this.tenantSettingsReadPort.getTimezone(tenantId).catch(() => null);
  }

  async reassignLinkedEventWithManager(
    manager: EntityManager,
    tenantId: string,
    input: ReassignLinkedEventInput,
    actor: JwtPayload,
  ): Promise<void> {
    await lockScheduleAssignee(manager, tenantId, input.assigneeUserId);
    let eligible = false;
    const ensureEligible = async (): Promise<void> => {
      if (eligible) return;
      await assertSchedulableAssignee(this.usersService, manager, input.assigneeUserId);
      eligible = true;
    };
    // Cambiar el técnico de la orden exige una persona activa de la empresa, con o sin visita.
    if (input.technicianChanged) await ensureEligible();
    if (!input.scheduleEventId) return;
    const event = await this.lockOpenLinkedEvent(
      manager,
      tenantId,
      input.scheduleEventId,
      input.executionOrderId,
    );
    if (!event) return;
    const parked = isParkedEvent(event);
    // Misma persona: no hay cambio, así que un cruce previo no la rechaza.
    if (event.assignedUserId.toLowerCase() === input.assigneeUserId.toLowerCase()) return;

    await ensureEligible();

    // En pendientes no ocupa la agenda: el horario se comprueba al agendarla de nuevo.
    if (!parked) await this.assertSlotAvailable(manager, tenantId, event, input);

    const before = scheduleEventAuditSnapshot(event);
    await manager.update(
      ScheduleEvent,
      { id: event.id, tenantId },
      { assignedUserId: input.assigneeUserId, updatedBy: actor.sub },
    );
    await reassignOpenWorkOrder(manager, tenantId, event.workOrderId, input.assigneeUserId);
    await this.auditService.logWithin(
      {
        action: AuditAction.UPDATE,
        entityType: 'ScheduleEvent',
        entityId: event.id,
        userId: actor.sub,
        oldValue: before,
        newValue: { ...before, assignedUserId: input.assigneeUserId, fields: ['assignedUserId'] },
      },
      manager,
    );
  }

  async cancelLinkedEventWithManager(
    manager: EntityManager,
    tenantId: string,
    input: CancelLinkedEventInput,
    actor: Pick<JwtPayload, 'sub'>,
  ): Promise<void> {
    const event = await this.lockOpenLinkedEvent(
      manager,
      tenantId,
      input.scheduleEventId,
      input.executionOrderId,
    );
    if (!event) return;

    const parked = isParkedEvent(event);
    if (event.workOrderId) {
      await cancelOpenWorkOrder(manager, tenantId, event.workOrderId, actor.sub);
    }
    await manager.update(
      ScheduleEvent,
      { id: event.id, tenantId },
      { status: ScheduleEventStatus.CANCELLED, updatedBy: actor.sub },
    );
    if (!parked) await manager.softDelete(ScheduleEvent, { id: event.id, tenantId });

    const before = scheduleEventAuditSnapshot(event);
    await this.auditService.logWithin(
      {
        action: parked ? AuditAction.UPDATE : AuditAction.DELETE,
        entityType: 'ScheduleEvent',
        entityId: event.id,
        userId: actor.sub,
        oldValue: before,
        newValue: parked
          ? { ...before, status: ScheduleEventStatus.CANCELLED, fields: ['status'] }
          : null,
      },
      manager,
    );
    await manager.update(
      VisitRequest,
      { tenantId, scheduleEventId: event.id, status: In(OPEN_REQUEST_STATUSES) },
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

  async hasClosedVisitRequestWithManager(
    manager: EntityManager,
    tenantId: string,
    executionOrderId: string,
    options: { lock?: boolean } = {},
  ): Promise<boolean> {
    const request = await manager.findOne(VisitRequest, {
      select: { id: true },
      where: { tenantId, executionOrderId, status: VisitRequestStatus.CLOSED },
      ...(options.lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    return request !== null;
  }

  /**
   * Bloquea la visita de la orden y la devuelve si sigue abierta. `null` si no existe, si ya se
   * borró (salvo la que está en pendientes, ADR-076 D7), si se cerró o si venció: la vencida
   * espera su decisión (ADR-077 D7).
   */
  private async lockOpenLinkedEvent(
    manager: EntityManager,
    tenantId: string,
    scheduleEventId: string,
    executionOrderId: string,
  ): Promise<ScheduleEvent | null> {
    const event = await manager.findOne(ScheduleEvent, {
      where: { id: scheduleEventId, tenantId },
      withDeleted: true,
      lock: { mode: 'pessimistic_write' },
    });
    if (!event || (event.deletedAt && !isParkedEvent(event))) return null;
    if (event.executionOrderId !== executionOrderId) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_EVENT_MISMATCH',
        message: 'La orden de trabajo no pertenece al evento de agenda indicado.',
      });
    }
    return MOVABLE_STATUSES.has(event.status) ? event : null;
  }

  /** Horario operativo (instalaciones) y agenda de la nueva persona. */
  private async assertSlotAvailable(
    manager: EntityManager,
    tenantId: string,
    event: ScheduleEvent,
    input: ReassignLinkedEventInput,
  ): Promise<void> {
    if (event.type === WfmWorkType.INSTALLATION) {
      if (input.timezone === null) {
        throw new ServiceUnavailableException({
          code: RESCHEDULE_VISIT_ERROR_CODE.TENANT_SETTINGS_UNAVAILABLE,
          message: 'No se pudieron leer los ajustes de la empresa.',
        });
      }
      const violation = await findInstallationWindowViolation(
        this.operatingWindowResolver,
        manager,
        {
          tenantId,
          organizationSiteId: event.organizationSiteId ?? null,
          technicianId: input.assigneeUserId,
          startAt: event.scheduledStartAt,
          endAt: event.scheduledEndAt,
          timezone: input.timezone,
        },
      );
      if (violation) {
        throw new ConflictException({
          code: RESCHEDULE_VISIT_ERROR_CODE.INSTALLATION_OUTSIDE_WINDOW,
          message: 'La instalación debe quedar dentro del horario operativo configurado.',
          details: { window: violation.window },
        });
      }
    }

    const other = await this.conflictService.findConflictWithManager(manager, {
      tenantId,
      assignedUserId: input.assigneeUserId,
      scheduledStartAt: event.scheduledStartAt,
      scheduledEndAt: event.scheduledEndAt,
      excludeEventId: event.id,
    });
    if (other) {
      throw new ConflictException({
        code: RESCHEDULE_VISIT_ERROR_CODE.SCHEDULE_EVENT_CONFLICT,
        message: 'La persona asignada ya tiene un evento activo en ese rango horario',
      });
    }
  }
}
