/**
 * Búsqueda de órdenes de ejecución nacidas de un evento de agenda directo (sin solicitud de visita
 * ni ticket): `ScheduleEventsService.create` las crea con origen MANUAL y el expediente o el
 * contrato solo viven en el evento (`schedule_events.expediente_id` / `contract_id`). El titular
 * bloqueado de ese expediente o contrato no debe ver servida su orden. PostgreSQL real, con el CRM
 * real (`resolveTicketParties`) y marcas de privacidad dobles; sin datos personales.
 */
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { AuditLog, dataSourceOptions, TenantContext } from '@iwana/db';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { AssuranceTicketTitularReadAdapter } from '../../assurance/ports/assurance-ticket-titular-read.adapter';
import { resolveTicketParties } from '../../crm/subscribers/ticket-party-resolution';
import { ExecutionOrdersPortalSearchProvider } from '../../tasks/execution-orders-portal-search.provider';
import { WfmScheduleEventTitularReadAdapter } from '../../wfm/ports/wfm-schedule-event-titular-read.adapter';
import { WfmVisitRequestTitularReadAdapter } from '../../wfm/ports/wfm-visit-request-titular-read.adapter';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
if (dbAvailable && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(process.env['DB_NAME'] ?? '')) {
  throw new Error('Búsqueda por evento directo: DB_NAME debe ser test o iwana_it_*.');
}
jest.setTimeout(900_000);

const tenantId = randomUUID();
const tenantSlug = `portal-search-evento-${tenantId.slice(0, 8)}`;
const schemaName = ephemeralSchemaName('tenant_portal_search_evento_');
const adminId = randomUUID();
const blockedPartyId = randomUUID();
const visiblePartyId = randomUUID();
const technicianId = randomUUID();
const subscribers = {
  blocked: randomUUID(),
  visible: randomUUID(),
  anonymized: randomUUID(),
  deleted: randomUUID(),
};
const expedientes = { blocked: randomUUID(), visible: randomUUID() };
const contracts = { blocked: randomUUID(), visible: randomUUID() };

// Eventos de agenda y la orden que `ScheduleEventsService.create` deriva de cada uno.
const n = (k: number) => `OTE-20261217-${String(k).padStart(3, '0')}`;
const directEvent = {
  expedienteBlocked: { id: randomUUID(), number: n(1) },
  contractBlocked: { id: randomUUID(), number: n(2) },
  expedienteVisible: { id: randomUUID(), number: n(3) },
  contractVisible: { id: randomUUID(), number: n(4) },
  withoutTitular: { id: randomUUID(), number: n(5) },
  // Casos que la orden no guarda: borrado lógico, evento inexistente, ticket y suscriptor del evento.
  deletedBlocked: { id: randomUUID(), number: n(6) },
  missingEvent: { id: randomUUID(), number: n(7) },
  ticketBlocked: { id: randomUUID(), number: n(8) },
  subscriberBlocked: { id: randomUUID(), number: n(9) },
  subscriberAnonymized: { id: randomUUID(), number: n(10) },
  subscriberDeleted: { id: randomUUID(), number: n(11) },
  deletedVisible: { id: randomUUID(), number: n(12) },
  noEvent: { id: randomUUID(), number: n(13) },
  visitScheduled: { id: randomUUID(), number: n(14) },
  assignedVisible: { id: randomUUID(), number: n(15) },
  assignedBlocked: { id: randomUUID(), number: n(16) },
  assignedNoEvent: { id: randomUUID(), number: n(17) },
  // El evento existe en la tabla, pero es de otra empresa.
  otherTenantEvent: { id: randomUUID(), number: n(18) },
};
const blockedTicketId = randomUUID();

let dataSource: DataSource;
let provider: ExecutionOrdersPortalSearchProvider;

const withTenant = <T>(callback: () => Promise<T>): Promise<T> =>
  TenantContext.run({ tenantId, schemaName, tenantSlug }, callback);

const everyOrder = [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ];
const assignedOnly = [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED];

async function served(
  number: string,
  permissions: AccessPermissionKey[] = everyOrder,
  userId = adminId,
): Promise<boolean> {
  const result = await withTenant(() =>
    provider.search({
      query: {
        normalized: number,
        text: null,
        identifiers: new Map([['order_number', number]]),
        kind: 'identifier',
        personal: false,
      } as never,
      actor: {
        userId,
        role: UserRole.SUPPORT,
        permissions: new Set(permissions),
      },
      limit: 5,
      budgetMs: 5_000,
    }),
  );
  return result.items.length === 1;
}

async function insertSubscriber(
  id: string,
  partyId: string | null,
  expedienteId?: string,
  state: 'anonymized' | 'deleted' | null = null,
) {
  await dataSource.query(
    `INSERT INTO "${schemaName}".subscribers (
       id, tenant_id, party_id, person_type, customer_segment, document_type,
       document_number_encrypted, first_name, last_name, stratum, vat_treatment, tax_regime, address,
       created_by, status, vat_responsibility, rut_responsibilities, activated_at, expediente_id,
       anonymized_at, anonymized_request_id, deleted_at
     ) VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', $6, 'Titular',
       'Sintético', 2, 'EXCLUDED', 'SIMPLIFIED', 'Dirección sintética', $4, 'ACTIVE',
       'RESPONSABLE', ARRAY['O-13']::text[], now(), $5,
       $7::timestamptz, CASE WHEN $7::timestamptz IS NULL THEN NULL ELSE gen_random_uuid() END, $8::timestamptz)`,
    [
      id,
      tenantId,
      partyId,
      adminId,
      expedienteId ?? null,
      state === 'anonymized' ? null : 'cifrado-sintetico',
      state === 'anonymized' ? new Date() : null,
      state === 'deleted' ? new Date() : null,
    ],
  );
}

interface EventLinks {
  expedienteId?: string;
  contractId?: string;
  subscriberId?: string;
  ticketId?: string;
  deleted?: boolean;
  tenant?: string;
}

async function insertEvent(links: EventLinks): Promise<string> {
  const eventId = randomUUID();
  await dataSource.query(
    `INSERT INTO "${schemaName}".schedule_events (
       id, tenant_id, type, status, title, scheduled_start_at, scheduled_end_at,
       assigned_user_id, expediente_id, contract_id, subscriber_id, ticket_id, created_by, deleted_at
     ) VALUES ($1, $2, 'INSTALLATION', 'SCHEDULED', 'Evento sintético',
       '2026-12-20T14:00:00Z', '2026-12-20T16:00:00Z', $3, $4, $5, $6, $7, $3,
       CASE WHEN $8::boolean THEN now() ELSE NULL END)`,
    [
      eventId,
      links.tenant ?? tenantId,
      adminId,
      links.expedienteId ?? null,
      links.contractId ?? null,
      links.subscriberId ?? null,
      links.ticketId ?? null,
      links.deleted ?? false,
    ],
  );
  return eventId;
}

/** Orden tal como la deja `create`: MANUAL, sin ticket, y `origin_ref_id` solo con el expediente. */
async function insertOrder(
  row: { id: string; number: string },
  order: {
    scheduleEventId: string | null;
    subscriberId?: string;
    originRefId?: string;
    visitRequestId?: string;
    technician?: string;
    workType?: string;
  },
): Promise<void> {
  await dataSource.query(
    `INSERT INTO "${schemaName}".execution_orders (
       id, tenant_id, execution_order_number, schedule_event_id, origin_context,
       customer_display_label, service_address, municipality, work_type, work_summary,
       planned_window_start_at, planned_window_end_at, status, is_annulled, origin_ref_id,
       subscriber_id, visit_request_id, assigned_technician_id
     ) VALUES ($1, $2, $3, $4, 'MANUAL', 'Evento directo sintético', 'Dirección sintética',
       'Municipio Uno', $9, 'Resumen sintético', '2026-12-20T14:00:00Z',
       '2026-12-20T16:00:00Z', 'ASSIGNED', false, $5, $6, $7, $8)`,
    [
      row.id,
      tenantId,
      row.number,
      order.scheduleEventId,
      order.originRefId ?? null,
      order.subscriberId ?? null,
      order.visitRequestId ?? null,
      order.technician ?? null,
      order.workType ?? 'INSTALLATION',
    ],
  );
}

// El índice de origen activo es único por (origen, referencia, tipo): cada orden del mismo
// expediente lleva otro tipo de trabajo.
const WORK_TYPES = ['INSTALLATION', 'SUPPORT', 'TECHNICAL_VISIT', 'RETIREMENT', 'MAINTENANCE'];
const usedByExpediente = new Map<string, number>();

/** Evento directo con su orden, tal como los deja `ScheduleEventsService.create`. */
async function insertDirectEvent(
  row: { id: string; number: string },
  links: EventLinks,
  order: { subscriberId?: string; technician?: string } = {},
): Promise<void> {
  const used = usedByExpediente.get(links.expedienteId ?? '') ?? 0;
  if (links.expedienteId) usedByExpediente.set(links.expedienteId, used + 1);
  await insertOrder(row, {
    ...order,
    scheduleEventId: await insertEvent(links),
    workType: WORK_TYPES[used]!,
    ...(links.expedienteId ? { originRefId: links.expedienteId } : {}),
  });
}

describeWithDb('Búsqueda de órdenes — evento de agenda directo con expediente o contrato', () => {
  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [AuditLog],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 4, min: 1 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Evento directo sintético', $2, $3, 'ACTIVE', 'evento-directo@example.invalid')`,
      [tenantId, tenantSlug, schemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    await dataSource.query(
      `INSERT INTO "${schemaName}".expediente_records (id, tenant_id, full_name, created_by)
       VALUES ($1, $3, 'Prospecto Sintético Bloqueado', $4), ($2, $3, 'Prospecto Sintético Visible', $4)`,
      [expedientes.blocked, expedientes.visible, tenantId, adminId],
    );
    await insertSubscriber(subscribers.blocked, blockedPartyId, expedientes.blocked);
    await insertSubscriber(subscribers.visible, visiblePartyId, expedientes.visible);
    for (const [key, subscriberId] of [
      ['blocked', subscribers.blocked],
      ['visible', subscribers.visible],
    ] as const) {
      await dataSource.query(
        `INSERT INTO "${schemaName}".contracts (
           id, tenant_id, subscriber_id, plan_id, plan_snapshot_json, status, alias,
           installation_address, installation_city, start_date, created_at
         ) VALUES ($1, $2, $3, $4, '{"name":"Plan sintético 50"}'::jsonb, 'ACTIVE', 'Sede sintética',
           'Calle sintética 1', 'Municipio Uno', CURRENT_DATE, now())`,
        [contracts[key], tenantId, subscriberId, randomUUID()],
      );
    }

    await insertDirectEvent(directEvent.expedienteBlocked, { expedienteId: expedientes.blocked });
    await insertDirectEvent(directEvent.contractBlocked, { contractId: contracts.blocked });
    await insertDirectEvent(directEvent.expedienteVisible, { expedienteId: expedientes.visible });
    await insertDirectEvent(directEvent.contractVisible, { contractId: contracts.visible });
    await insertDirectEvent(directEvent.withoutTitular, {});

    await insertSubscriber(subscribers.anonymized, null, undefined, 'anonymized');
    await insertSubscriber(subscribers.deleted, null, undefined, 'deleted');
    await dataSource.query(
      `INSERT INTO "${schemaName}".support_tickets (
         id, tenant_id, ticket_number, type, subject, requester_type, requester_ref_id,
         created_by_user_id
       ) VALUES ($1, $2, 'TK-20261217-001', 'CUSTOMER_INCIDENT', 'Asunto sintético', 'SUBSCRIBER', $3, $4)`,
      [blockedTicketId, tenantId, subscribers.blocked, adminId],
    );
    const visitId = randomUUID();
    await dataSource.query(
      `INSERT INTO "${schemaName}".visit_requests (
         id, tenant_id, status, origin_context, work_type, priority, title, requested_by_user_id,
         subscriber_id
       ) VALUES ($1, $2, 'SCHEDULED', 'MANUAL', 'INSTALLATION', 'NORMAL', 'Visita sintética', $3, $4)`,
      [visitId, tenantId, adminId, subscribers.visible],
    );

    // Lo que la orden no guarda: el evento borrado, ausente, su ticket y su suscriptor.
    await insertDirectEvent(directEvent.deletedBlocked, {
      expedienteId: expedientes.blocked,
      deleted: true,
    });
    await insertOrder(directEvent.missingEvent, { scheduleEventId: randomUUID() });
    await insertDirectEvent(directEvent.ticketBlocked, { ticketId: blockedTicketId });
    await insertDirectEvent(
      directEvent.subscriberBlocked,
      { subscriberId: subscribers.blocked },
      { subscriberId: subscribers.visible },
    );
    await insertDirectEvent(directEvent.subscriberAnonymized, {
      subscriberId: subscribers.anonymized,
    });
    await insertDirectEvent(directEvent.subscriberDeleted, { subscriberId: subscribers.deleted });
    // Se siguen sirviendo: borrado con titular visible, sin evento y visita agendada.
    await insertDirectEvent(directEvent.deletedVisible, {
      expedienteId: expedientes.visible,
      deleted: true,
    });
    await insertOrder(directEvent.noEvent, {
      scheduleEventId: null,
      subscriberId: subscribers.visible,
    });
    await insertOrder(directEvent.visitScheduled, {
      scheduleEventId: await insertEvent({ subscriberId: subscribers.visible }),
      subscriberId: subscribers.visible,
      visitRequestId: visitId,
    });
    await insertOrder(directEvent.otherTenantEvent, {
      scheduleEventId: await insertEvent({
        expedienteId: expedientes.visible,
        tenant: randomUUID(),
      }),
    });
    // Con `read_assigned` solo ve las suyas: el evento se comprueba igual.
    await insertDirectEvent(
      directEvent.assignedVisible,
      { expedienteId: expedientes.visible },
      { technician: technicianId },
    );
    await insertDirectEvent(
      directEvent.assignedBlocked,
      { expedienteId: expedientes.blocked },
      { technician: technicianId },
    );
    await insertOrder(directEvent.assignedNoEvent, {
      scheduleEventId: null,
      technician: technicianId,
    });

    const privacyMarks = {
      activeMarks: jest.fn(async (partyIds: string[]) =>
        Object.fromEntries(
          partyIds.map((partyId) => [
            partyId,
            partyId === blockedPartyId ? ['DATOS_BLOQUEADOS'] : [],
          ]),
        ),
      ),
    };
    const crm = {
      resolveTicketParties: (references: never, qr: never) =>
        resolveTicketParties(references, qr, privacyMarks as never),
    };
    provider = new ExecutionOrdersPortalSearchProvider(
      dataSource,
      crm as never,
      new AssuranceTicketTitularReadAdapter(),
      new WfmVisitRequestTitularReadAdapter(),
      new WfmScheduleEventTitularReadAdapter(),
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      await dataSource.destroy();
    }
  });

  it('un evento con el expediente de un titular bloqueado: la orden no se sirve', async () => {
    expect(await served(directEvent.expedienteBlocked.number)).toBe(false);
  });

  it('un evento con el contrato de un titular bloqueado: la orden no se sirve', async () => {
    expect(await served(directEvent.contractBlocked.number)).toBe(false);
  });

  it('un evento con el expediente de un titular visible: la orden se sirve', async () => {
    expect(await served(directEvent.expedienteVisible.number)).toBe(true);
  });

  it('un evento con el contrato de un titular visible: la orden se sirve', async () => {
    expect(await served(directEvent.contractVisible.number)).toBe(true);
  });

  it('un evento directo sin ningún titular: la orden se sigue sirviendo', async () => {
    expect(await served(directEvent.withoutTitular.number)).toBe(true);
  });

  describe('lo que la orden no guarda del evento', () => {
    it.each([
      ['un evento borrado lógicamente con titular bloqueado', directEvent.deletedBlocked],
      ['un evento inexistente (no se puede comprobar)', directEvent.missingEvent],
      ['un evento con el ticket de un titular bloqueado', directEvent.ticketBlocked],
      [
        'un suscriptor del evento bloqueado, distinto del de la orden',
        directEvent.subscriberBlocked,
      ],
      ['un suscriptor del evento anonimizado', directEvent.subscriberAnonymized],
      ['un suscriptor del evento borrado', directEvent.subscriberDeleted],
      [
        'un evento de otra empresa (titular visible), que no se puede comprobar',
        directEvent.otherTenantEvent,
      ],
    ])('%s: la orden no se sirve', async (_name, item) => {
      expect(await served(item.number)).toBe(false);
    });

    it.each([
      ['un evento borrado con titular visible', directEvent.deletedVisible],
      ['una orden sin evento', directEvent.noEvent],
      ['una orden de visita agendada con titular visible', directEvent.visitScheduled],
    ])('%s: la orden se sirve', async (_name, item) => {
      expect(await served(item.number)).toBe(true);
    });
  });

  describe('con alcance read_assigned', () => {
    const asTechnician = (number: string) => served(number, assignedOnly, technicianId);

    it('la orden asignada con el evento de un titular bloqueado no se sirve', async () => {
      expect(await asTechnician(directEvent.assignedBlocked.number)).toBe(false);
    });

    it('las asignadas con el evento visible o sin evento se sirven', async () => {
      expect(await asTechnician(directEvent.assignedVisible.number)).toBe(true);
      expect(await asTechnician(directEvent.assignedNoEvent.number)).toBe(true);
    });
  });
});
