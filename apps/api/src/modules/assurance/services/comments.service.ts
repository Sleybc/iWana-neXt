import { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import { ticketTitularReferences } from '../privacy/ticket-titular-references';
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { SupportTicket, TenantContext, TicketComment, runInTenantSchema } from '@iwana/db';
import { AddCommentInput, AddCommentSchema } from '../dto';
import { TicketTimelineEventType } from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { TimelineService } from './timeline.service';
import { canSeeInternal } from './comment-visibility';
import type { ReadAccessScope } from '../../access-control/decorators/read-scope-permissions.decorator';
import { assertTicketScope, assertTicketWritable } from './ticket-transitions';

@Injectable()
export class CommentsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly timelineService: TimelineService,
    private readonly crmSubscriberReadPort: CrmSubscriberReadPort,
  ) {}

  async addComment(
    ticketId: string,
    input: AddCommentInput,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<TicketComment> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = AddCommentSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // Bloqueo de fila: un cierre concurrente espera o se ve aquí ya confirmado.
      const ticket = await qr.manager.findOne(SupportTicket, {
        where: { id: ticketId, tenantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!ticket) {
        throw new NotFoundException(`Ticket ${ticketId} no encontrado`);
      }

      assertTicketScope(ticket, actor, scope);

      assertTicketWritable(ticket);

      await this.crmSubscriberReadPort.assertWritableReferences(
        ticketTitularReferences(ticket),
        qr,
      );

      const comment = qr.manager.create(TicketComment, {
        ticketId,
        tenantId,
        body: validated.body,
        isInternal: validated.isInternal ?? false,
        authorUserId: actor.sub,
      });

      const saved = await qr.manager.save(TicketComment, comment);

      await this.timelineService.recordWithManager(qr.manager, {
        ticketId,
        tenantId,
        eventType: TicketTimelineEventType.COMMENT_ADDED,
        payload: { commentId: saved.id, isInternal: saved.isInternal },
        actorUserId: actor.sub,
      });

      return saved;
    });
  }

  async listComments(
    ticketId: string,
    actor: JwtPayload,
    scope: ReadAccessScope,
    permissions: ReadonlySet<string>,
  ): Promise<TicketComment[]> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const ticket = await qr.manager.findOne(SupportTicket, { where: { id: ticketId, tenantId } });

      if (!ticket) {
        throw new NotFoundException(`Ticket ${ticketId} no encontrado`);
      }

      assertTicketScope(ticket, actor, scope);

      const qb = qr.manager
        .createQueryBuilder(TicketComment, 'c')
        .where('c.ticket_id = :ticketId', { ticketId })
        .andWhere('c.tenant_id = :tenantId', { tenantId })
        .orderBy('c.created_at', 'ASC');

      if (!canSeeInternal(permissions)) {
        qb.andWhere('c.is_internal = FALSE');
      }

      return qb.getMany();
    });
  }
}
