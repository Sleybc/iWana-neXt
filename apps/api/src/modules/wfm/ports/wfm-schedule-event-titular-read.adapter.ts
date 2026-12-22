import { Injectable } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import { TenantContext } from '@iwana/db';
import type { TitularWriteReference } from '../../crm/ports/titular-write-reference';
import { normalizeReference } from '../../crm/privacy-adapters/titular-erasure/titular-erasure-sql';
import {
  WfmScheduleEventTitularReadPort,
  type ScheduleEventTitularLinks,
} from './wfm-schedule-event-titular-read.port';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

interface ScheduleEventRow {
  id: string;
  subscriber_id: string | null;
  contract_id: string | null;
  expediente_id: string | null;
  ticket_id: string | null;
  removed: boolean;
}

@Injectable()
export class WfmScheduleEventTitularReadAdapter extends WfmScheduleEventTitularReadPort {
  async findLinks(
    eventIds: string[],
    qr: QueryRunner,
  ): Promise<Map<string, ScheduleEventTitularLinks>> {
    const { tenantId } = TenantContext.getOrThrow();
    const valid = [...new Set(eventIds.filter((id) => UUID_PATTERN.test(id)))];
    if (valid.length === 0) return new Map();
    // Sin filtrar `deleted_at`: un evento borrado sigue ligando la orden a su titular.
    const rows = (await qr.query(
      `SELECT id::text AS id, subscriber_id::text AS subscriber_id, contract_id::text AS contract_id,
              expediente_id::text AS expediente_id, ticket_id,
              deleted_at IS NOT NULL AS removed
         FROM schedule_events
        WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [tenantId, valid],
    )) as ScheduleEventRow[];
    return new Map(
      rows.map((row) => {
        const references: TitularWriteReference[] = [
          ...(row.subscriber_id ? [{ type: 'SUBSCRIBER' as const, id: row.subscriber_id }] : []),
          ...(row.contract_id ? [{ type: 'CONTRACT' as const, id: row.contract_id }] : []),
          ...(row.expediente_id ? [{ type: 'EXPEDIENTE' as const, id: row.expediente_id }] : []),
        ];
        // Un ticket en blanco es un ticket ausente, igual que en las solicitudes de visita.
        const ticketId = row.ticket_id && normalizeReference(row.ticket_id) ? row.ticket_id : null;
        return [row.id, { references, ticketId, removed: row.removed }];
      }),
    );
  }
}
