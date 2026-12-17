import { Injectable } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import { TenantContext } from '@iwana/db';
import type { TitularWriteReference } from '../../crm/ports/titular-write-reference';
import { ticketTitularReferences } from '../privacy/ticket-titular-references';
import { AssuranceTicketTitularReadPort } from './assurance-ticket-titular-read.port';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

interface TicketLinkRow {
  id: string;
  requester_type: string;
  requester_ref_id: string | null;
  subject_type: string | null;
  subject_ref_id: string | null;
}

@Injectable()
export class AssuranceTicketTitularReadAdapter extends AssuranceTicketTitularReadPort {
  async findTitularReferences(
    ticketIds: string[],
    qr: QueryRunner,
  ): Promise<Map<string, TitularWriteReference[]>> {
    const { tenantId } = TenantContext.getOrThrow();
    const valid = [...new Set(ticketIds.filter((id) => UUID_PATTERN.test(id)))];
    if (valid.length === 0) return new Map();
    const rows = (await qr.query(
      `SELECT id::text AS id, requester_type::text AS requester_type, requester_ref_id,
              subject_type::text AS subject_type, subject_ref_id
         FROM support_tickets
        WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [tenantId, valid],
    )) as TicketLinkRow[];
    return new Map(
      rows
        // Solicitante suscriptor sin referencia: no se sabe quién es el titular, no se devuelve.
        .filter((row) => row.requester_type !== 'SUBSCRIBER' || row.requester_ref_id?.trim())
        .map((row) => [
          row.id,
          ticketTitularReferences({
            requesterType: row.requester_type,
            requesterRefId: row.requester_ref_id,
            subjectType: row.subject_type,
            subjectRefId: row.subject_ref_id,
          }),
        ]),
    );
  }
}
