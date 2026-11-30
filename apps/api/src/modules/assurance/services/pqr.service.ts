import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { TenantContext, runInTenantSchema, TicketPqrRecord } from '@iwana/db';
import { PqrDeadlineType } from '@iwana/shared';

@Injectable()
export class PqrService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Crea el registro PQR de respuesta inicial para un ticket de tipo PQR.
   * Se invoca dentro de la misma transaccion que crea el ticket.
   */
  async createInitialPqrRecord(
    manager: EntityManager,
    ticketId: string,
    tenantId: string,
    deadlineAt: Date,
  ): Promise<TicketPqrRecord> {
    const record = manager.create(TicketPqrRecord, {
      ticketId,
      tenantId,
      pqrNumber: null,
      deadlineType: PqrDeadlineType.INITIAL_RESPONSE,
      deadlineAt,
      notifiedAt: null,
      resolvedAt: null,
      notes: null,
    });

    return manager.save(TicketPqrRecord, record);
  }

  /** Lista los registros PQR de un ticket. */
  async listPqrRecords(ticketId: string): Promise<TicketPqrRecord[]> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      return qr.manager
        .createQueryBuilder(TicketPqrRecord, 'pqr')
        .where('pqr.ticket_id = :ticketId', { ticketId })
        .andWhere('pqr.tenant_id = :tenantId', { tenantId })
        .orderBy('pqr.created_at', 'ASC')
        .getMany();
    });
  }

  /**
   * Completa el registro PQR `INITIAL_RESPONSE` abierto del ticket al resolverlo: `resolvedAt`
   * y la nota de resolución. Los plazos de recurso (D-3) se completan por su propia acción. `notifiedAt` queda nulo: el sistema no notifica al usuario (spec 2026-11-29, D-1).
   * Corre con el manager de la transacción tenant. Devuelve cuántos registros completó (0 o 1).
   */
  async completeOpenRecord(
    manager: EntityManager,
    ticketId: string,
    tenantId: string,
    completion: { resolvedAt: Date; notes: string },
  ): Promise<number> {
    const result = await manager
      .createQueryBuilder()
      .update(TicketPqrRecord)
      .set({ resolvedAt: completion.resolvedAt, notes: completion.notes })
      .where('ticket_id = :ticketId', { ticketId })
      .andWhere('tenant_id = :tenantId', { tenantId })
      .andWhere('deadline_type = :deadlineType', {
        deadlineType: PqrDeadlineType.INITIAL_RESPONSE,
      })
      .andWhere('resolved_at IS NULL')
      .execute();

    return result.affected ?? 0;
  }

  /**
   * Mueve el plazo del registro `INITIAL_RESPONSE` al corregir la fecha de presentación, aunque la
   * PQR ya esté resuelta: el plazo se deriva de esa fecha (spec 2026-11-29 §3.2.2).
   */
  async moveInitialDeadline(
    manager: EntityManager,
    ticketId: string,
    tenantId: string,
    deadlineAt: Date,
  ): Promise<void> {
    await manager
      .createQueryBuilder()
      .update(TicketPqrRecord)
      .set({ deadlineAt })
      .where('ticket_id = :ticketId', { ticketId })
      .andWhere('tenant_id = :tenantId', { tenantId })
      .andWhere('deadline_type = :deadlineType', {
        deadlineType: PqrDeadlineType.INITIAL_RESPONSE,
      })
      .execute();
  }

  /**
   * Verifica si el registro regulatorio PQR está completo.
   * Completo = existe al menos un registro PQR con `resolvedAt` no nulo.
   */
  async isPqrRecordComplete(
    manager: EntityManager,
    ticketId: string,
    tenantId: string,
  ): Promise<boolean> {
    const records = await manager
      .createQueryBuilder(TicketPqrRecord, 'pqr')
      .where('pqr.ticket_id = :ticketId', { ticketId })
      .andWhere('pqr.tenant_id = :tenantId', { tenantId })
      .getMany();

    return records.length > 0 && records.some((rec) => rec.resolvedAt !== null);
  }
}
