import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  UserRole,
  type PortalSearchIdentifierKind,
  type PortalSearchItem,
  type TicketStatus,
  type TicketType,
} from '@iwana/shared';
import { CrmSubscriberReadPort } from '../crm/ports/crm-subscriber-read.port';
import { withoutProtectedTitulars } from '../crm/ports/without-protected-titulars';
import {
  applyPortalSearchStatementTimeout,
  PortalSearchProviderMarker,
  type PortalSearchExecution,
  type PortalSearchProvider,
  type PortalSearchProviderResult,
} from '../search/ports/portal-search-provider.port';
import { ticketTitularReferences } from './privacy/ticket-titular-references';
import { TICKET_OWNERSHIP_RESTRICTED_ROLES } from './services/ticket-transitions';

interface TicketRow {
  id: string;
  ticket_number: string;
  pqr_cun: string | null;
  category: TicketType;
  status: TicketStatus;
  filed_at: Date;
  requester_type: string;
  requester_ref_id: string | null;
  subject_type: string | null;
  subject_ref_id: string | null;
  matched_by: PortalSearchIdentifierKind;
}

/**
 * Tickets y PQR por número o CUN exactos; sin asunto ni titular (ADR-119 §2.1). Roles y permiso
 * copiados de `GET /assurance/tickets` (`AssuranceController.listTickets`), con su alcance por
 * fila: técnico y contratista solo ven los tickets que tienen asignados.
 */
@PortalSearchProviderMarker()
@Injectable()
export class TicketsPortalSearchProvider implements PortalSearchProvider {
  readonly group = 'ticket' as const;
  readonly requiredRoles = [
    UserRole.ADMIN,
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.TECHNICIAN,
    UserRole.CONTRACTOR,
    UserRole.AUDITOR,
  ];
  readonly requiredPermission = AccessPermissionKey.ASSURANCE_TICKETS_READ;
  readonly identifierKinds: PortalSearchIdentifierKind[] = ['ticket_number', 'cun'];
  readonly searchesText = false;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly crm: CrmSubscriberReadPort,
  ) {}

  async search({
    query,
    actor,
    limit,
    budgetMs,
  }: PortalSearchExecution): Promise<PortalSearchProviderResult> {
    const ticketNumber = query.identifiers.get('ticket_number') ?? null;
    const cun = query.identifiers.get('cun') ?? null;
    if (!ticketNumber && !cun) return { items: [], total: 0, blockedServed: 0 };
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const restricted = TICKET_OWNERSHIP_RESTRICTED_ROLES.includes(actor.role);

    const visible = await runInTenantSchema(this.dataSource, schemaName, async (queryRunner) => {
      await applyPortalSearchStatementTimeout(queryRunner, budgetMs);
      // Sin LIMIT: número y CUN son únicos por tenant, así que a lo sumo 2 filas, y el total
      // se calcula después de excluir a los titulares protegidos (D4).
      const rows = (await queryRunner.query(
        `SELECT st.id, st.ticket_number, st.pqr_cun, st.type::text AS category,
                st.status::text AS status, COALESCE(st.pqr_received_at, st.created_at) AS filed_at,
                st.requester_type::text AS requester_type, st.requester_ref_id,
                st.subject_type::text AS subject_type, st.subject_ref_id,
                CASE WHEN st.ticket_number = $2 THEN 'ticket_number' ELSE 'cun' END AS matched_by
           FROM support_tickets st
          WHERE st.tenant_id = $1
            AND (st.ticket_number = $2 OR st.pqr_cun = $3)
            AND ($4::uuid IS NULL OR st.assigned_user_id = $4::uuid)
          ORDER BY (st.ticket_number = $2) DESC NULLS LAST, st.id`,
        [tenantId, ticketNumber, cun, restricted ? actor.userId : null],
      )) as TicketRow[];
      return withoutProtectedTitulars(
        rows,
        (row) =>
          ticketTitularReferences({
            requesterType: row.requester_type,
            requesterRefId: row.requester_ref_id,
            subjectType: row.subject_type,
            subjectRefId: row.subject_ref_id,
          }),
        this.crm,
        queryRunner,
      );
    });

    const items = visible.slice(0, limit).map(
      (row): PortalSearchItem => ({
        type: 'ticket' as const,
        id: row.id,
        title: row.matched_by === 'cun' && row.pqr_cun ? row.pqr_cun : row.ticket_number,
        category: row.category,
        status: row.status,
        filedAt: row.filed_at.toISOString(),
        matchedBy: row.matched_by,
      }),
    );
    return { items, total: visible.length, blockedServed: 0 };
  }
}
