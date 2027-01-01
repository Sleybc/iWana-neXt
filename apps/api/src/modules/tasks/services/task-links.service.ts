import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type QueryRunner } from 'typeorm';
import {
  ExecutionOrder,
  OperationalTask,
  TenantContext,
  runInTenantSchema,
  summarizeErrorForLog,
} from '@iwana/db';
import {
  AccessPermissionKey,
  EXECUTION_ORDER_TERMINAL_STATUSES,
  ExecutionOrderStatus,
  TaskResponsibleType,
  type TaskExecutionOrderLink,
  type TaskLinks,
  type TaskSupportTicketLink,
  type TaskVisitLink,
} from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { AssuranceTicketReferenceReadPort } from '../../assurance/ports/assurance-ticket-reference-read.port';
import {
  WfmTaskVisitReadPort,
  type TaskVisit,
  type TaskVisitAppointment,
} from '../../wfm/ports/wfm-task-visit-read.port';

/** Lectura que falló: el bloque queda `UNAVAILABLE`, nunca `NONE` (C11-11). */
const FAILED = Symbol('failed');
type Read<T> = T | typeof FAILED;

type TaskOrder = Pick<
  ExecutionOrder,
  | 'id'
  | 'executionOrderNumber'
  | 'status'
  | 'scheduleEventId'
  | 'assignedTechnicianId'
  | 'assignedCrewId'
>;

const isOpenOrder = (order: TaskOrder): boolean =>
  !(EXECUTION_ORDER_TERMINAL_STATUSES as readonly ExecutionOrderStatus[]).includes(order.status);

/** La vigente: la no terminal; si no hay, la más reciente (las órdenes llegan de nueva a vieja). */
const currentOrder = (orders: TaskOrder[]): TaskOrder | undefined =>
  orders.find(isOpenOrder) ?? orders[0];

/**
 * Vínculos de una tarea (`GET /tasks/:id/links`, C11). El llamante ya comprobó el acceso a la
 * tarea. Cada bloque se resuelve desde su módulo dueño, en su propia transacción; las referencias
 * `scheduleEventId` y `workOrderId` de la tarea no se leen (admiten cualquier identificador).
 * `permissions` son los efectivos del request, sin sede: vacíos no abren nada.
 */
@Injectable()
export class TaskLinksService {
  private readonly logger = new Logger(TaskLinksService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly visits: WfmTaskVisitReadPort,
    private readonly tickets: AssuranceTicketReferenceReadPort,
  ) {}

  async resolve(
    task: OperationalTask,
    actor: JwtPayload,
    permissions: ReadonlySet<string>,
  ): Promise<TaskLinks> {
    const responsible =
      task.responsibleType === TaskResponsibleType.USER && task.responsibleRefId === actor.sub;
    const seesVisit = responsible || permissions.has(AccessPermissionKey.WFM_DISPATCH_READ);
    const seesOrder =
      responsible || permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ);
    // Sin lo anterior, solo la orden vigente que ya puede abrir desde su listado.
    const seesOwnOrder = permissions.has(
      AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
    );
    const orders =
      seesVisit || seesOrder || seesOwnOrder
        ? await this.read('orders', (qr) => this.findOrders(task, qr))
        : [];

    return {
      visit: seesVisit
        ? await this.resolveVisit(task.id, orders, actor, permissions)
        : { state: 'HIDDEN' },
      executionOrder:
        seesOrder || seesOwnOrder
          ? this.toOrderLink(orders, actor, permissions, seesOrder)
          : { state: 'HIDDEN' },
      supportTicket: await this.resolveTicket(task.ticketId, actor, permissions),
    };
  }

  private findOrders(task: OperationalTask, qr: QueryRunner): Promise<TaskOrder[]> {
    // La anulada no sale ni cuenta (C11-10).
    return qr.manager.find(ExecutionOrder, {
      where: { tenantId: task.tenantId, taskId: task.id, isAnnulled: false },
      select: {
        id: true,
        executionOrderNumber: true,
        status: true,
        scheduleEventId: true,
        assignedTechnicianId: true,
        assignedCrewId: true,
        createdAt: true,
      },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
  }

  private async resolveVisit(
    taskId: string,
    orders: Read<TaskOrder[]>,
    actor: JwtPayload,
    permissions: ReadonlySet<string>,
  ): Promise<TaskVisitLink> {
    const visit = await this.read<TaskVisit | null>('visit', (qr) =>
      this.visits.findCurrentVisit(taskId, qr),
    );
    if (visit === FAILED) return { state: 'UNAVAILABLE' };

    let appointment: TaskVisitAppointment | null = visit?.appointment ?? null;
    if (!visit) {
      // Cita creada sin solicitud: la de la orden vigente.
      if (orders === FAILED) return { state: 'UNAVAILABLE' };
      const eventId = currentOrder(orders)?.scheduleEventId;
      if (!eventId) return { state: 'NONE' };
      const direct = await this.read('appointment', (qr) =>
        this.visits.findAppointment(eventId, qr),
      );
      if (direct === FAILED) return { state: 'UNAVAILABLE' };
      appointment = direct;
    }
    const live = appointment && !appointment.removed ? appointment : null;
    // Sin solicitud ni cita vigente no hay visita.
    if (!visit && !live) return { state: 'NONE' };

    const dispatch = permissions.has(AccessPermissionKey.WFM_DISPATCH_READ);
    const opensEvent =
      permissions.has(AccessPermissionKey.WFM_SCHEDULE_READ) &&
      (dispatch || live?.assignedUserId === actor.sub);
    const opensRequest = dispatch && permissions.has(AccessPermissionKey.WFM_VISIT_REQUESTS_READ);
    return {
      state: 'FOUND',
      requestStatus: visit?.status ?? null,
      appointmentStatus: live?.status ?? null,
      scheduledStartAt: live ? live.scheduledStartAt.toISOString() : null,
      visitRequestId: opensRequest ? (visit?.visitRequestId ?? null) : null,
      scheduleEventId: opensEvent ? (live?.scheduleEventId ?? null) : null,
    };
  }

  private toOrderLink(
    orders: Read<TaskOrder[]>,
    actor: JwtPayload,
    permissions: ReadonlySet<string>,
    seesOrder: boolean,
  ): TaskExecutionOrderLink {
    if (orders === FAILED) return { state: 'UNAVAILABLE' };
    const order = currentOrder(orders);
    // Sin derecho al resumen, «no hay» y «no puede abrirla» responden igual.
    if (!order) return { state: seesOrder ? 'NONE' : 'HIDDEN' };

    const readsAll = permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ);
    // Misma regla de lectura «asignadas» de la orden: la suya, o sin asignar y ya fuera de `CREATED`.
    const readsOne =
      permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED) &&
      (order.assignedTechnicianId === actor.sub ||
        (!order.assignedTechnicianId &&
          !order.assignedCrewId &&
          order.status !== ExecutionOrderStatus.CREATED));
    if (!seesOrder && !readsOne) return { state: 'HIDDEN' };
    return {
      state: 'FOUND',
      number: order.executionOrderNumber,
      status: order.status,
      id: readsAll || readsOne ? order.id : null,
      total: readsAll ? orders.length : null,
    };
  }

  private async resolveTicket(
    ticketId: string | null,
    actor: JwtPayload,
    permissions: ReadonlySet<string>,
  ): Promise<TaskSupportTicketLink> {
    const reference = ticketId?.trim();
    if (!reference) return { state: 'NONE' };
    const readsAll = permissions.has(AccessPermissionKey.ASSURANCE_TICKETS_READ);
    if (!readsAll && !permissions.has(AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED)) {
      return { state: 'HIDDEN' };
    }
    const ticket = await this.read('ticket', (qr) =>
      readsAll
        ? this.tickets.findTicketReference(reference, qr)
        : this.tickets.findAssignedTicketReference(reference, actor.sub, qr),
    );
    if (ticket === FAILED) return { state: 'UNAVAILABLE' };
    // Ajeno, inexistente o referencia que no es un id: la misma respuesta (C11-7).
    return ticket ? { state: 'FOUND', id: ticket.id, number: ticket.number } : { state: 'HIDDEN' };
  }

  private async read<T>(block: string, work: (qr: QueryRunner) => Promise<T>): Promise<Read<T>> {
    try {
      const { schemaName } = TenantContext.getOrThrow();
      return await runInTenantSchema(this.dataSource, schemaName, work);
    } catch (error) {
      this.logger.warn(
        `Vínculo ${block} de la tarea no disponible: ${summarizeErrorForLog(error)}`,
      );
      return FAILED;
    }
  }
}
