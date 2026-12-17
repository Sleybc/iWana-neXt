import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type QueryRunner } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  type ExecutionOrderStatus,
  type PortalSearchIdentifierKind,
  type PortalSearchItem,
  type WfmWorkType,
} from '@iwana/shared';
import { AssuranceTicketTitularReadPort } from '../assurance/ports/assurance-ticket-titular-read.port';
import {
  CrmSubscriberReadPort,
  type CrmTicketPartyLookup,
} from '../crm/ports/crm-subscriber-read.port';
import { withoutProtectedTitulars } from '../crm/ports/without-protected-titulars';
import {
  applyPortalSearchStatementTimeout,
  PortalSearchProviderMarker,
  type PortalSearchExecution,
  type PortalSearchProvider,
  type PortalSearchProviderResult,
} from '../search/ports/portal-search-provider.port';
import { WfmScheduleEventTitularReadPort } from '../wfm/ports/wfm-schedule-event-titular-read.port';
import { WfmVisitRequestTitularReadPort } from '../wfm/ports/wfm-visit-request-titular-read.port';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * Origen con referencia del que no se puede sacar un titular: aprovisionamiento y migración no
 * tienen puerto, y un origen CRM cuya referencia no es un expediente (UUID). Mesa de ayuda se
 * resuelve aparte, como ticket. Manual y tarea interna no declaran titular.
 */
function isUnresolvableOrigin(context: string, ref: string | null): boolean {
  if (!ref) return false;
  if (context === 'PROVISIONING' || context === 'MIGRATION') return true;
  return context === 'CRM' && !UUID_PATTERN.test(ref);
}

interface ExecutionOrderRow {
  id: string;
  execution_order_number: string;
  order_type: WfmWorkType;
  status: ExecutionOrderStatus;
  scheduled_at: Date | null;
  municipality: string | null;
  subscriber_id: string | null;
  ticket_id: string | null;
  visit_request_id: string | null;
  schedule_event_id: string | null;
  origin_context: string;
  origin_ref_id: string | null;
}

/**
 * Órdenes de ejecución por número exacto; sin dirección, técnico ni titular (ADR-119 §2.1).
 * Permisos copiados de `GET /tasks/execution-orders` (`ExecutionOrdersController.list`),
 * con su alcance por fila: las anuladas no salen y con `read_assigned` sin `read` solo ve las
 * suyas o las del pool reclamable.
 */
@PortalSearchProviderMarker()
@Injectable()
export class ExecutionOrdersPortalSearchProvider implements PortalSearchProvider {
  readonly group = 'execution_order' as const;
  readonly requiredPermission = [
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
  ] as const;
  readonly identifierKinds: PortalSearchIdentifierKind[] = ['order_number'];
  readonly searchesText = false;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly crm: CrmSubscriberReadPort,
    private readonly tickets: AssuranceTicketTitularReadPort,
    private readonly visits: WfmVisitRequestTitularReadPort,
    private readonly events: WfmScheduleEventTitularReadPort,
  ) {}

  async search({
    query,
    actor,
    limit,
    budgetMs,
  }: PortalSearchExecution): Promise<PortalSearchProviderResult> {
    const orderNumber = query.identifiers.get('order_number');
    if (!orderNumber) return { items: [], total: 0, blockedServed: 0 };
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    // D-2/D-9: el alcance sale de los permisos; sin `read` solo ve lo asignado y la bolsa.
    const restricted = !actor.permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ);

    const visible = await runInTenantSchema(this.dataSource, schemaName, async (queryRunner) => {
      await applyPortalSearchStatementTimeout(queryRunner, budgetMs);
      // Sin LIMIT: el número es único por tenant (a lo sumo 1 fila); el total sale después de D5.
      const rows = (await queryRunner.query(
        `SELECT o.id, o.execution_order_number, o.work_type::text AS order_type,
                o.status::text AS status, o.planned_window_start_at AS scheduled_at,
                o.municipality, o.subscriber_id, o.ticket_id, o.visit_request_id::text AS visit_request_id,
                o.schedule_event_id::text AS schedule_event_id,
                o.origin_context, o.origin_ref_id
           FROM execution_orders o
          WHERE o.tenant_id = $1
            AND o.execution_order_number = $2
            AND o.is_annulled = false
            AND (NOT $3::boolean OR o.assigned_technician_id = $4::uuid
                 OR (o.assigned_technician_id IS NULL AND o.assigned_crew_id IS NULL
                     AND o.status <> 'CREATED'))`,
        [tenantId, orderNumber, restricted, actor.userId],
      )) as ExecutionOrderRow[];
      const links = await this.titularLinks(rows, queryRunner);
      return withoutProtectedTitulars(
        rows.filter((row) => !links.get(row.id)!.unresolved),
        (row) => links.get(row.id)!.references,
        this.crm,
        queryRunner,
      );
    });

    const items = visible.slice(0, limit).map(
      (row): PortalSearchItem => ({
        type: 'execution_order' as const,
        id: row.id,
        title: row.execution_order_number,
        orderType: row.order_type,
        status: row.status,
        scheduledAt: row.scheduled_at ? row.scheduled_at.toISOString() : null,
        municipality: row.municipality?.trim() ? row.municipality.trim().slice(0, 200) : null,
        matchedBy: 'order_number' as const,
      }),
    );
    return { items, total: visible.length, blockedServed: 0 };
  }

  /**
   * Titulares de cada orden por todos sus enlaces, resueltos por puertos públicos: el suscriptor
   * propio, el ticket (campo y origen Mesa de ayuda), la solicitud de visita (y su ticket), el
   * evento de agenda (suscriptor, contrato, expediente y ticket, aunque esté borrado: la orden de
   * un evento directo no los guarda) y el expediente de origen CRM. Falla cerrado: un enlace que
   * no se puede resolver (ticket, visita o evento inexistente, referencia sin forma de UUID,
   * origen de aprovisionamiento o migración) marca la orden como `unresolved` y no se sirve. Un
   * origen manual o de tarea interna no aporta titular.
   */
  private async titularLinks(
    rows: readonly ExecutionOrderRow[],
    queryRunner: QueryRunner,
  ): Promise<Map<string, { references: CrmTicketPartyLookup[]; unresolved: boolean }>> {
    const visits = await this.visits.findLinks(
      rows.flatMap((row) => (row.visit_request_id ? [row.visit_request_id] : [])),
      queryRunner,
    );
    const events = await this.events.findLinks(
      rows.flatMap((row) => (row.schedule_event_id ? [row.schedule_event_id] : [])),
      queryRunner,
    );
    const eventOf = (row: ExecutionOrderRow) =>
      row.schedule_event_id ? events.get(row.schedule_event_id.toLowerCase()) : undefined;
    // Misma clave que la del puerto (uuid::text en minúsculas) en ambas lecturas: una discrepancia
    // perdería el ticket de la visita y la visita sí resolvería (fallo abierto).
    const visitOf = (row: ExecutionOrderRow) =>
      row.visit_request_id ? visits.get(row.visit_request_id.toLowerCase()) : undefined;
    // El puerto devuelve el ticket o expediente de origen solo cuando falta el propio; aquí se
    // consulta siempre, porque un origen divergente del propio también es un titular.
    const visitOrigin = (row: ExecutionOrderRow, context: string): string[] => {
      const visit = visitOf(row);
      const ref = visit?.originContext === context ? visit.originRef?.trim() : null;
      return ref ? [ref] : [];
    };
    const ticketIdsOf = (row: ExecutionOrderRow): string[] => {
      const visitTicket = visitOf(row)?.ticketId;
      const eventTicket = eventOf(row)?.ticketId;
      return [
        ...(row.ticket_id ? [row.ticket_id] : []),
        ...(row.origin_context === 'ASSURANCE' && row.origin_ref_id ? [row.origin_ref_id] : []),
        ...(visitTicket ? [visitTicket] : []),
        ...(eventTicket ? [eventTicket] : []),
        ...visitOrigin(row, 'ASSURANCE'),
      ];
    };
    const tickets = await this.tickets.findTitularReferences(
      rows.flatMap(ticketIdsOf),
      queryRunner,
    );

    return new Map(
      rows.map((row) => {
        const references: CrmTicketPartyLookup[] = row.subscriber_id
          ? [{ type: 'SUBSCRIBER', id: row.subscriber_id }]
          : [];
        let unresolved = false;
        for (const ticketId of ticketIdsOf(row)) {
          const own = tickets.get(ticketId.toLowerCase());
          if (own) references.push(...own);
          else unresolved = true;
        }
        if (row.schedule_event_id) {
          const event = eventOf(row);
          if (event) references.push(...event.references);
          else unresolved = true;
        }
        if (row.visit_request_id) {
          const visit = visitOf(row);
          if (visit) {
            references.push(...visit.references);
            for (const expediente of visitOrigin(row, 'CRM')) {
              if (UUID_PATTERN.test(expediente)) {
                references.push({ type: 'EXPEDIENTE', id: expediente.toLowerCase() });
              }
            }
            // N-1: un origen de la visita que no se sabe interpretar no es comprobable, tenga o
            // no otros enlaces: puede declarar un titular distinto del suscriptor o contrato.
            if (isUnresolvableOrigin(visit.originContext, visit.originRef)) unresolved = true;
          } else unresolved = true;
        }
        if (
          row.origin_context === 'CRM' &&
          row.origin_ref_id &&
          UUID_PATTERN.test(row.origin_ref_id)
        ) {
          references.push({ type: 'EXPEDIENTE', id: row.origin_ref_id });
        }
        if (isUnresolvableOrigin(row.origin_context, row.origin_ref_id)) unresolved = true;
        return [row.id, { references, unresolved }];
      }),
    );
  }
}
