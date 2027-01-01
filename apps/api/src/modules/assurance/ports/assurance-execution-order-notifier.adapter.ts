import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { runInTenantSchema, SupportTicket } from '@iwana/db';
import {
  ExecutionOrderResult,
  TicketStatus,
  TicketSubjectType,
  TicketTimelineEventType,
  TicketType,
  WfmWorkType,
} from '@iwana/shared';
import type {
  AssuranceExecutionOrderNotifierPort,
  ClosedExecutionOrderNotice,
} from '../../tasks/ports/assurance-execution-order-notifier.port';
import { SlaService } from '../services/sla.service';
import { TimelineService } from '../services/timeline.service';
import { UUID_PATTERN } from './assurance-ticket-reference-read.adapter';

/** Estados desde los que el cierre de la orden ya no mueve el ticket. */
const SETTLED_TICKET_STATUSES: readonly TicketStatus[] = [
  TicketStatus.RESOLVED,
  TicketStatus.CLOSED,
  TicketStatus.CANCELLED,
];

@Injectable()
export class AssuranceExecutionOrderNotifierAdapter implements AssuranceExecutionOrderNotifierPort {
  private readonly logger = new Logger(AssuranceExecutionOrderNotifierAdapter.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly timelineService: TimelineService,
    private readonly slaService: SlaService,
  ) {}

  async notifyClosedWithManager(
    manager: EntityManager,
    input: ClosedExecutionOrderNotice,
  ): Promise<void> {
    // La referencia de la orden es texto libre: un valor ajeno no puede abortar el cierre. El
    // formato se mira antes de consultar (un 22P02 deja la transacción de MOD11 abortada).
    const ticket = UUID_PATTERN.test(input.ticketId)
      ? await manager.findOne(SupportTicket, {
          where: { id: input.ticketId, tenantId: input.tenantId },
        })
      : null;
    if (!ticket) {
      this.logger.warn(
        `OT ${input.executionOrderId}: cierre sin historial, la referencia no es un ticket de la empresa.`,
      );
      return;
    }

    await this.timelineService.recordWithManager(manager, {
      ticketId: input.ticketId,
      tenantId: input.tenantId,
      eventType: TicketTimelineEventType.EXECUTION_ORDER_CLOSED,
      payload: {
        executionOrderId: input.executionOrderId,
        result: input.result,
      },
      actorUserId: input.actorUserId,
    });
    await this.resolveInstallationTicket(manager, ticket, input);
  }

  /**
   * El ticket de instalación automático (tarea operativa sobre un expediente) no lo atiende
   * nadie a mano: se resuelve cuando su orden de instalación cierra como ejecutada. Cualquier
   * otro resultado (con observaciones, requiere seguimiento, no ejecutada, cancelada) lo deja
   * abierto: es la forma de decir que algo queda pendiente. Es una transición del sistema, por eso no pasa por
   * `VALID_TRANSITIONS`; «Resuelto» sigue pudiendo reabrirse o cerrarse a mano.
   */
  private async resolveInstallationTicket(
    manager: EntityManager,
    ticket: SupportTicket,
    input: ClosedExecutionOrderNotice,
  ): Promise<void> {
    if (
      input.result !== ExecutionOrderResult.EXECUTED ||
      input.workType !== WfmWorkType.INSTALLATION
    ) {
      return;
    }
    // Solo cuenta como discrepancia si la orden nombra una oportunidad (su origen es texto libre).
    const opportunity = input.expedienteId?.trim().toLowerCase();
    if (
      opportunity &&
      UUID_PATTERN.test(opportunity) &&
      opportunity !== ticket.subjectRefId?.toLowerCase()
    ) {
      return;
    }

    if (
      ticket.type !== TicketType.OPERATIONAL_TASK ||
      ticket.subjectType !== TicketSubjectType.EXPEDIENTE ||
      SETTLED_TICKET_STATUSES.includes(ticket.status)
    ) {
      return;
    }

    const now = new Date();
    const updates: Partial<SupportTicket> = { status: TicketStatus.RESOLVED, resolvedAt: now };
    if (!ticket.firstRespondedAt) updates.firstRespondedAt = now;
    updates.slaBreachStatus = this.slaService.deriveBreachStatus(
      Object.assign(new SupportTicket(), ticket, updates),
    );
    await manager.update(SupportTicket, { id: ticket.id, tenantId: input.tenantId }, updates);

    await this.timelineService.recordWithManager(manager, {
      ticketId: ticket.id,
      tenantId: input.tenantId,
      eventType: TicketTimelineEventType.STATUS_CHANGED,
      payload: {
        from: ticket.status,
        to: TicketStatus.RESOLVED,
        notes: 'Resuelto automáticamente: la orden de instalación cerró como ejecutada.',
        automatic: true,
        executionOrderId: input.executionOrderId,
      },
      actorUserId: input.actorUserId,
    });
  }

  async notifyClosed(input: ClosedExecutionOrderNotice & { schemaName: string }): Promise<void> {
    await runInTenantSchema(this.dataSource, input.schemaName, async (qr) => {
      await this.notifyClosedWithManager(qr.manager, input);
    });
  }
}
