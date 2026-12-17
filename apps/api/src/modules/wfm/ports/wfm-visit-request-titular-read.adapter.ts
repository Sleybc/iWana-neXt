import { Injectable } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import { TenantContext } from '@iwana/db';
import type { TitularWriteReference } from '../../crm/ports/titular-write-reference';
import { normalizeReference } from '../../crm/privacy-adapters/titular-erasure/titular-erasure-sql';
import { originExpedienteId, originTicketId } from '../privacy/visit-request-titular-link';
import {
  WfmVisitRequestTitularReadPort,
  type VisitRequestTitularLinks,
} from './wfm-visit-request-titular-read.port';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

interface VisitRequestRow {
  id: string;
  subscriber_id: string | null;
  contract_id: string | null;
  expediente_id: string | null;
  ticket_id: string | null;
  origin_context: string;
  origin_ref: string | null;
}

@Injectable()
export class WfmVisitRequestTitularReadAdapter extends WfmVisitRequestTitularReadPort {
  async findLinks(
    visitRequestIds: string[],
    qr: QueryRunner,
  ): Promise<Map<string, VisitRequestTitularLinks>> {
    const { tenantId } = TenantContext.getOrThrow();
    const valid = [...new Set(visitRequestIds.filter((id) => UUID_PATTERN.test(id)))];
    if (valid.length === 0) return new Map();
    // Sin filtrar `deleted_at`: una visita borrada sigue ligando la orden a su titular.
    const rows = (await qr.query(
      `SELECT id::text AS id, subscriber_id::text AS subscriber_id, contract_id::text AS contract_id,
              expediente_id::text AS expediente_id, ticket_id, origin_context::text AS origin_context,
              origin_ref
         FROM visit_requests
        WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [tenantId, valid],
    )) as VisitRequestRow[];
    return new Map(
      rows.map((row) => {
        const origin = { originContext: row.origin_context, originRef: row.origin_ref };
        // El origen solo suple al expediente (CRM) o al ticket (Mesa de ayuda) que falte. Los demás
        // vínculos no lo impiden: aquí se protege, no se suprime.
        const expedienteId = row.expediente_id ?? originExpedienteId(origin);
        // Un ticket en blanco es un ticket ausente, igual que en la supresión.
        const ticketId =
          row.ticket_id && normalizeReference(row.ticket_id)
            ? row.ticket_id
            : originTicketId(origin);
        const references: TitularWriteReference[] = [
          ...(row.subscriber_id ? [{ type: 'SUBSCRIBER' as const, id: row.subscriber_id }] : []),
          ...(row.contract_id ? [{ type: 'CONTRACT' as const, id: row.contract_id }] : []),
          ...(expedienteId ? [{ type: 'EXPEDIENTE' as const, id: expedienteId }] : []),
        ];
        return [row.id, { references, ticketId, ...origin }];
      }),
    );
  }
}
