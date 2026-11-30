import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Not } from 'typeorm';
import { SupportTicket, runInTenantSchema } from '@iwana/db';
import { TicketTimelineEventType, TicketType } from '@iwana/shared';
import { PqrService } from './pqr.service';
import { type PqrBusinessCalendar, SlaService } from './sla.service';
import { TERMINAL_TICKET_STATUSES } from './ticket-list-sql';
import { TimelineService } from './timeline.service';

/** Cambios aplicados al acortar el plazo de una PQR. */
export type PqrDeadlineShortening = Pick<SupportTicket, 'slaResolveByAt' | 'slaBreachStatus'>;

/** Filtro de PQR en curso: fuera de él, el plazo ya no se mueve por el sábado. */
export const OPEN_PQR_WHERE = {
  type: TicketType.PQR,
  status: Not(In([...TERMINAL_TICKET_STATUSES])),
};

/**
 * Recalcula el plazo de una PQR abierta con el calendario de la empresa y se queda con el menor:
 * un plazo en curso nunca se alarga (spec 2026-11-29 §3.7, punto 4).
 */
@Injectable()
export class PqrDeadlineShortenService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly slaService: SlaService,
    private readonly pqrService: PqrService,
    private readonly timelineService: TimelineService,
  ) {}

  /** Con la fila ya bloqueada por quien llama. `null` si el plazo vigente no es mayor. */
  async shortenWithManager(
    manager: EntityManager,
    ticket: SupportTicket,
    calendar: PqrBusinessCalendar,
  ): Promise<PqrDeadlineShortening | null> {
    const previous = ticket.slaResolveByAt;
    const next = this.slaService.calculatePqrDeadline(
      ticket.pqrReceivedAt ?? ticket.createdAt,
      calendar,
    );
    if (previous && next.getTime() >= previous.getTime()) return null;

    const updates: PqrDeadlineShortening = {
      slaResolveByAt: next,
      slaBreachStatus: this.slaService.deriveBreachStatus(
        Object.assign(new SupportTicket(), ticket, { slaResolveByAt: next }),
      ),
    };
    await manager.update(SupportTicket, { id: ticket.id, tenantId: ticket.tenantId }, updates);
    await this.pqrService.moveInitialDeadline(manager, ticket.id, ticket.tenantId, next);
    await this.timelineService.recordWithManager(manager, {
      ticketId: ticket.id,
      tenantId: ticket.tenantId,
      eventType: TicketTimelineEventType.PQR_DEADLINE_SET,
      payload: {
        previousDeadlineAt: previous?.toISOString() ?? null,
        deadlineAt: next.toISOString(),
        reason: 'Cambio del horario de atención del sábado',
      },
      actorUserId: null,
    });
    return updates;
  }

  /** Una sola PQR, en su propia transacción tenant y con bloqueo de fila. */
  async shortenTicket(
    input: { tenantId: string; schemaName: string; ticketId: string },
    calendar: PqrBusinessCalendar,
  ): Promise<PqrDeadlineShortening | null> {
    return runInTenantSchema(this.dataSource, input.schemaName, async (qr) => {
      const ticket = await qr.manager.findOne(SupportTicket, {
        where: { ...OPEN_PQR_WHERE, id: input.ticketId, tenantId: input.tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      return ticket ? this.shortenWithManager(qr.manager, ticket, calendar) : null;
    });
  }
}
