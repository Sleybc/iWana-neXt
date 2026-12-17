/**
 * ADR-119 §B5 — proveedores de tickets, órdenes de ejecución, facturas y equipos contra
 * PostgreSQL real, a través del orquestador. El titular se resuelve con el SQL real del CRM
 * (`resolveTicketParties`) y, para facturas, con una lectura de `subscribers` del mismo tenant;
 * las marcas de privacidad y los permisos efectivos son dobles.
 */
import { randomUUID } from 'node:crypto';
import type { DiscoveryService } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AuditLog, dataSourceOptions, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  findPortalSearchForbiddenKeys,
  PortalSearchResponseSchema,
  UserRole,
  type PortalSearchResult,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { AssuranceTicketTitularReadAdapter } from '../../assurance/ports/assurance-ticket-titular-read.adapter';
import { TicketsPortalSearchProvider } from '../../assurance/tickets-portal-search.provider';
import { AuditService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { BillingDocumentsPortalSearchProvider } from '../../billing/billing-documents-portal-search.provider';
import { resolveTicketParties } from '../../crm/subscribers/ticket-party-resolution';
import { SerializedAssetsPortalSearchProvider } from '../../inventory/portal-search/serialized-assets-portal-search.provider';
import { WfmScheduleEventTitularReadAdapter } from '../../wfm/ports/wfm-schedule-event-titular-read.adapter';
import { WfmVisitRequestTitularReadAdapter } from '../../wfm/ports/wfm-visit-request-titular-read.adapter';
import { ExecutionOrdersPortalSearchProvider } from '../../tasks/execution-orders-portal-search.provider';
import type { PortalSearchProvider } from '../ports/portal-search-provider.port';
import { PortalSearchProviderRegistry } from './portal-search-provider.registry';
import { PortalSearchService } from './portal-search.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
if (dbAvailable && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(process.env['DB_NAME'] ?? '')) {
  throw new Error('Búsqueda del portal: DB_NAME debe ser test o iwana_it_*.');
}
jest.setTimeout(900_000);

const tenantId = randomUUID();
const tenantSlug = `portal-search-b5-${tenantId.slice(0, 8)}`;
const schemaName = ephemeralSchemaName('tenant_portal_search_b5_');

// Datos sintéticos: ningún documento, teléfono ni correo real.
const blockedPartyId = randomUUID();
// El titular visible tiene parte: solo así el CRM consulta marcas (y puede fallar al hacerlo).
const visiblePartyId = randomUUID();
const subscribers = {
  deleted: randomUUID(),
  visible: randomUUID(),
  blocked: randomUUID(),
  anonymized: randomUUID(),
};
const contracts = {
  visible: randomUUID(),
  blocked: randomUUID(),
  anonymized: randomUUID(),
  unresolved: randomUUID(),
};
const ids = {
  support: randomUUID(),
  supportPrivacy: randomUUID(),
  technician: randomUUID(),
  otherTechnician: randomUUID(),
  auditor: randomUUID(),
  accountant: randomUUID(),
  admin: randomUUID(),
};
const everyReadPermission = [
  AccessPermissionKey.ASSURANCE_TICKETS_READ,
  AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
  AccessPermissionKey.BILLING_INVOICES_READ,
  AccessPermissionKey.INVENTORY_STOCK_READ,
];
// El perfil de cada rol incluye lecturas que el rol del listado canónico deja fuera.
const permissionsByUser = new Map<string, AccessPermissionKey[]>([
  [ids.support, everyReadPermission],
  [ids.supportPrivacy, [...everyReadPermission, AccessPermissionKey.PRIVACY_READ]],
  // ADR-120 ola 4: el técnico lee tickets y OT con alcance «asignados», sin la lectura «todas».
  [
    ids.technician,
    [
      ...everyReadPermission.filter(
        (key) =>
          key !== AccessPermissionKey.ASSURANCE_TICKETS_READ &&
          key !== AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
      ),
      AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED,
      AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
    ],
  ],
  // Sin ceiling de rol, el grupo lo gobierna el permiso: contabilidad no lee tickets ni OT y
  // auditoría lee tickets pero no OT (como sus plantillas).
  [
    ids.auditor,
    everyReadPermission.filter(
      (key) => key !== AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    ),
  ],
  [
    ids.accountant,
    everyReadPermission.filter(
      (key) =>
        key !== AccessPermissionKey.ASSURANCE_TICKETS_READ &&
        key !== AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    ),
  ],
]);

const ticket = {
  visible: { id: randomUUID(), number: 'TK-20261130-001' },
  pqr: { id: randomUUID(), number: 'TK-20261130-002', cun: '1234260000000007' },
  blocked: { id: randomUUID(), number: 'TK-20261130-003', cun: '1234260000000008' },
  anonymized: { id: randomUUID(), number: 'TK-20261130-004' },
  other: { id: randomUUID(), number: 'TK-20261130-005' },
  contractBlocked: { id: randomUUID(), number: 'TK-20261130-006' },
  deletedRequester: { id: randomUUID(), number: 'TK-20261130-007' },
  visibleRequesterBlockedSubject: { id: randomUUID(), number: 'TK-20261130-008' },
  otherTenant: { id: randomUUID(), number: 'TK-20261130-009' },
  // Huecos de titulares: referencias sin normalizar y solicitante suscriptor sin referencia.
  subscriberNoRef: { id: randomUUID(), number: 'TK-20261130-010' },
  subscriberBlankRef: { id: randomUUID(), number: 'TK-20261130-011' },
  anonymousNoRef: { id: randomUUID(), number: 'TK-20261130-012' },
  paddedDeleted: { id: randomUUID(), number: 'TK-20261130-013' },
  dashlessBlocked: { id: randomUUID(), number: 'TK-20261130-014' },
  externalRef: { id: randomUUID(), number: 'TK-20261130-015' },
  upperVisible: { id: randomUUID(), number: 'TK-20261130-016' },
  dashlessVisible: { id: randomUUID(), number: 'TK-20261130-017' },
  dashlessAnonymized: { id: randomUUID(), number: 'TK-20261130-018' },
  dashlessDeleted: { id: randomUUID(), number: 'TK-20261130-019' },
};
const order = {
  visible: { id: randomUUID(), number: 'OTE-20261130-001' },
  blocked: { id: randomUUID(), number: 'OTE-20261130-002' },
  annulled: { id: randomUUID(), number: 'OTE-20261130-003' },
  pool: { id: randomUUID(), number: 'OTE-20261130-004' },
  other: { id: randomUUID(), number: 'OTE-20261130-005' },
  anonymized: { id: randomUUID(), number: 'OTE-20261130-006' },
  // Sin `subscriber_id`: el titular solo se alcanza por el ticket, la visita o el expediente.
  viaTicketBlocked: { id: randomUUID(), number: 'OTE-20261130-010' },
  viaTicketVisible: { id: randomUUID(), number: 'OTE-20261130-011' },
  viaTicketUnknown: { id: randomUUID(), number: 'OTE-20261130-012' },
  viaAssuranceOriginBlocked: { id: randomUUID(), number: 'OTE-20261130-013' },
  viaVisitBlocked: { id: randomUUID(), number: 'OTE-20261130-014' },
  viaVisitVisible: { id: randomUUID(), number: 'OTE-20261130-015' },
  viaVisitExpedienteBlocked: { id: randomUUID(), number: 'OTE-20261130-016' },
  viaExpedienteBlocked: { id: randomUUID(), number: 'OTE-20261130-017' },
  viaExpedienteOpen: { id: randomUUID(), number: 'OTE-20261130-018' },
  viaProvisioning: { id: randomUUID(), number: 'OTE-20261130-019' },
  viaMigration: { id: randomUUID(), number: 'OTE-20261130-020' },
  viaAssuranceOriginNotUuid: { id: randomUUID(), number: 'OTE-20261130-021' },
  viaCrmOriginNotUuid: { id: randomUUID(), number: 'OTE-20261130-022' },
  viaVisitTicketBlocked: { id: randomUUID(), number: 'OTE-20261130-023' },
  viaVisitProvisioningOrigin: { id: randomUUID(), number: 'OTE-20261130-024' },
  viaVisitMigrationOrigin: { id: randomUUID(), number: 'OTE-20261130-025' },
  viaVisitCrmOriginNotUuid: { id: randomUUID(), number: 'OTE-20261130-026' },
  // Visita con ticket: sin el ticket de la visita la orden no resolvía (cadena partida en letras).
  viaVisitTicketVisible: { id: randomUUID(), number: 'OTE-20261130-027' },
  viaVisitTicketUpperVisible: { id: randomUUID(), number: 'OTE-20261130-028' },
  viaVisitOriginTicketVisible: { id: randomUUID(), number: 'OTE-20261130-029' },
  viaVisitTicketNoTitular: { id: randomUUID(), number: 'OTE-20261130-030' },
  viaTicketNoTitular: { id: randomUUID(), number: 'OTE-20261130-031' },
  viaVisitTicketAnonymized: { id: randomUUID(), number: 'OTE-20261130-032' },
  viaVisitTicketUnknown: { id: randomUUID(), number: 'OTE-20261130-033' },
  viaVisitTicketNotUuid: { id: randomUUID(), number: 'OTE-20261130-034' },
  viaVisitTicketOriginTicketBlocked: { id: randomUUID(), number: 'OTE-20261130-035' },
  viaVisitExpedienteOriginExpedienteBlocked: { id: randomUUID(), number: 'OTE-20261130-036' },
  viaVisitTicketSubjectBlocked: { id: randomUUID(), number: 'OTE-20261130-037' },
  viaVisitTicketDeletedRequester: { id: randomUUID(), number: 'OTE-20261130-038' },
  viaVisitTicketProvisioningOrigin: { id: randomUUID(), number: 'OTE-20261130-039' },
  viaVisitTicketOtherTenant: { id: randomUUID(), number: 'OTE-20261130-040' },
  // E: solicitante suscriptor sin referencia (nula o en blanco), directo y por la visita.
  viaTicketSubscriberNoRef: { id: randomUUID(), number: 'OTE-20261130-041' },
  viaTicketSubscriberBlankRef: { id: randomUUID(), number: 'OTE-20261130-042' },
  viaVisitTicketSubscriberNoRef: { id: randomUUID(), number: 'OTE-20261130-043' },
  viaTicketAnonymousNoRef: { id: randomUUID(), number: 'OTE-20261130-044' },
  // C: la referencia del ticket no se reconoce por su forma.
  viaTicketPaddedDeleted: { id: randomUUID(), number: 'OTE-20261130-045' },
  viaTicketDashlessBlocked: { id: randomUUID(), number: 'OTE-20261130-046' },
  viaTicketExternalRef: { id: randomUUID(), number: 'OTE-20261130-047' },
  viaTicketUpperVisible: { id: randomUUID(), number: 'OTE-20261130-048' },
  // D: la visita tiene titular visible y un origen que no se sabe interpretar.
  viaVisitSubscriberProvisioningOrigin: { id: randomUUID(), number: 'OTE-20261130-049' },
  viaVisitSubscriberMigrationOrigin: { id: randomUUID(), number: 'OTE-20261130-050' },
  viaVisitExpedienteCrmOriginNotUuid: { id: randomUUID(), number: 'OTE-20261130-051' },
  viaVisitSubscriberCrmOriginExpediente: { id: randomUUID(), number: 'OTE-20261130-052' },
  // B-1: la referencia del ticket sin guiones se resuelve por su titular real.
  viaTicketDashlessVisible: { id: randomUUID(), number: 'OTE-20261130-053' },
  viaTicketDashlessAnonymized: { id: randomUUID(), number: 'OTE-20261130-054' },
  viaTicketDashlessDeleted: { id: randomUUID(), number: 'OTE-20261130-055' },
};
const expedientes = { linkedToBlocked: randomUUID(), open: randomUUID() };
const visits = {
  blocked: randomUUID(),
  visible: randomUUID(),
  expedienteBlocked: randomUUID(),
  ticketBlocked: randomUUID(),
  // Sin suscriptor, contrato ni expediente: solo el origen declarado (N-1).
  provisioningOrigin: randomUUID(),
  migrationOrigin: randomUUID(),
  crmOriginNotUuid: randomUUID(),
  ticketVisible: randomUUID(),
  ticketUpperVisible: randomUUID(),
  originTicketVisible: randomUUID(),
  ticketNoTitular: randomUUID(),
  ticketAnonymized: randomUUID(),
  ticketUnknown: randomUUID(),
  ticketNotUuid: randomUUID(),
  // Divergencias: `ticket_id`/`expediente_id` de un titular visible y origen de uno bloqueado.
  ticketVisibleOriginTicketBlocked: randomUUID(),
  expedienteOpenOriginExpedienteBlocked: randomUUID(),
  ticketSubjectBlocked: randomUUID(),
  ticketDeletedRequester: randomUUID(),
  ticketProvisioningOrigin: randomUUID(),
  ticketOtherTenant: randomUUID(),
  ticketSubscriberNoRef: randomUUID(),
  subscriberProvisioningOrigin: randomUUID(),
  subscriberMigrationOrigin: randomUUID(),
  expedienteCrmOriginNotUuid: randomUUID(),
  subscriberCrmOriginExpediente: randomUUID(),
};
const invoice = {
  visible: { id: randomUUID(), number: 'FE-000001' },
  blocked: { id: randomUUID(), number: 'FE-000002' },
  anonymized: { id: randomUUID(), number: 'FE-000003' },
  unresolved: { id: randomUUID(), number: 'FE-000004' },
};
const asset = {
  serial: { id: randomUUID(), serial: 'SNSINT000001' },
  mac: { id: randomUUID(), serial: 'SNSINT000002', storedMac: 'aa-bb-cc-dd-ee-01' },
  blocked: { id: randomUUID(), serial: 'SNSINT000003' },
  anonymized: { id: randomUUID(), serial: 'SNSINT000004' },
  contractBlocked: { id: randomUUID(), serial: 'SNSINT000005' },
  unresolved: { id: randomUUID(), serial: 'SNSINT000006' },
  withTitular: { id: randomUUID(), serial: 'SNSINT000007' },
};

// Texto que el contrato no puede devolver (§2.1): asunto, dirección, nombre del titular, monto.
const confidential = [
  'Asunto sintético confidencial',
  'Dirección sintética confidencial',
  'Titular Sintético',
  '123456.78',
];

let dataSource: DataSource;
let service: PortalSearchService;
// Simula que el puerto de privacidad no responde (falla cerrado, B-F).
let privacyDown = false;

const withTenant = <T>(callback: () => Promise<T>): Promise<T> =>
  TenantContext.run({ tenantId, schemaName, tenantSlug }, callback);

function tenantActor(id: string, role: UserRole): JwtPayload {
  return { sub: id, email: 'hash', role, tenantId, schemaName, jti: randomUUID(), type: 'tenant' };
}

const support = () => tenantActor(ids.support, UserRole.SUPPORT);

async function search(actor: JwtPayload, q: string, limit = 5): Promise<PortalSearchResult> {
  const result = await withTenant(() => service.search(actor, { q, limit }));
  // Toda respuesta cumple el contrato v2 y la lista cerrada de D6.
  expect(PortalSearchResponseSchema.parse({ data: result })).toEqual({ data: result });
  expect(findPortalSearchForbiddenKeys(result)).toEqual([]);
  const served = JSON.stringify(result);
  for (const text of confidential) expect(served).not.toContain(text);
  return result;
}

const group = (result: PortalSearchResult, type: string) =>
  result.groups.find((entry) => entry.type === type);

async function insertSubscriber(
  id: string,
  partyId: string | null,
  anonymized = false,
  expedienteId: string | null = null,
) {
  await dataSource.query(
    `INSERT INTO "${schemaName}".subscribers (
       id, tenant_id, party_id, person_type, customer_segment, document_type,
       document_number_encrypted, first_name, last_name, stratum, vat_treatment, tax_regime, address, created_by, status,
       vat_responsibility, rut_responsibilities, activated_at, anonymized_at, anonymized_request_id,
       expediente_id
     ) VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', $7, 'Titular', 'Sintético', 2,
       'EXCLUDED', 'SIMPLIFIED', 'Dirección sintética', $4, 'ACTIVE', 'RESPONSABLE',
       ARRAY['O-13']::text[], now(), $5, $6, $8)`,
    [
      id,
      tenantId,
      partyId,
      ids.admin,
      anonymized ? new Date() : null,
      anonymized ? randomUUID() : null,
      // Valor opaco: estos proveedores nunca leen ni descifran el documento.
      anonymized ? null : 'cifrado-sintetico',
      expedienteId,
    ],
  );
}

async function insertContract(id: string, subscriberId: string): Promise<void> {
  await dataSource.query(
    `INSERT INTO "${schemaName}".contracts (
       id, tenant_id, subscriber_id, plan_id, plan_snapshot_json, status, alias,
       installation_address, installation_city, start_date, created_at
     ) VALUES ($1, $2, $3, $4, '{"name":"Plan sintético 50"}'::jsonb, 'ACTIVE', 'Sede sintética',
       'Calle sintética 1', 'Municipio Uno', CURRENT_DATE, now())`,
    [id, tenantId, subscriberId, randomUUID()],
  );
}

async function insertTicket(row: {
  id: string;
  number: string;
  type?: string;
  cun?: string;
  requester?: { type: string; id: string | null };
  subject?: { type: string; id: string };
  assignedTo?: string;
  tenant?: string;
}): Promise<void> {
  await dataSource.query(
    `INSERT INTO "${schemaName}".support_tickets (
       id, tenant_id, ticket_number, type, subject, requester_type, requester_ref_id,
       subject_type, subject_ref_id, assigned_user_id, created_by_user_id, pqr_cun
     ) VALUES ($1, $2, $3, $4, 'Asunto sintético confidencial', $5, $6, $7, $8, $9, $10, $11)`,
    [
      row.id,
      row.tenant ?? tenantId,
      row.number,
      row.type ?? 'CUSTOMER_INCIDENT',
      row.requester?.type ?? 'EXTERNAL',
      row.requester?.id ?? null,
      row.subject?.type ?? null,
      row.subject?.id ?? null,
      row.assignedTo ?? null,
      ids.admin,
      row.cun ?? null,
    ],
  );
}

async function insertOrder(row: {
  id: string;
  number: string;
  status?: string;
  subscriberId?: string;
  technicianId?: string;
  annulled?: boolean;
  ticketId?: string;
  visitRequestId?: string;
  originContext?: string;
  originRefId?: string;
}): Promise<void> {
  await dataSource.query(
    `INSERT INTO "${schemaName}".execution_orders (
       id, tenant_id, execution_order_number, schedule_event_id, origin_context,
       customer_display_label, service_address, municipality, work_type, work_summary,
       planned_window_start_at, planned_window_end_at, status, is_annulled, subscriber_id,
       assigned_technician_id, ticket_id, visit_request_id, origin_ref_id
     ) VALUES ($1, $2, $3, $4, $9, 'Titular Sintético', 'Dirección sintética confidencial',
       'Municipio Uno', 'INSTALLATION', 'Resumen sintético', '2026-12-05T14:00:00Z',
       '2026-12-05T16:00:00Z', $5, $6, $7, $8, $10, $11, $12)`,
    [
      row.id,
      tenantId,
      row.number,
      // Sin evento de agenda: el buscador comprueba los enlaces del evento cuando la orden tiene uno.
      null,
      row.status ?? 'ASSIGNED',
      row.annulled ?? false,
      row.subscriberId ?? null,
      row.technicianId ?? null,
      row.originContext ?? 'TICKET',
      row.ticketId ?? null,
      row.visitRequestId ?? null,
      row.originRefId ?? null,
    ],
  );
}

async function insertVisitRequest(row: {
  id: string;
  subscriberId?: string;
  expedienteId?: string;
  ticketId?: string;
  originContext?: string;
  originRef?: string;
}): Promise<void> {
  await dataSource.query(
    `INSERT INTO "${schemaName}".visit_requests (
       id, tenant_id, status, origin_context, work_type, priority, title, requested_by_user_id,
       subscriber_id, expediente_id, ticket_id, origin_ref
     ) VALUES ($1, $2, 'PENDING', $6, 'INSTALLATION', 'NORMAL', 'Visita sintética', $3, $4, $5,
       $7, $8)`,
    [
      row.id,
      tenantId,
      ids.admin,
      row.subscriberId ?? null,
      row.expedienteId ?? null,
      row.originContext ?? 'MANUAL',
      row.ticketId ?? null,
      row.originRef ?? null,
    ],
  );
}

async function insertInvoice(row: {
  id: string;
  number: string;
  subscriberId: string;
  contractId: string;
}) {
  const periodId = randomUUID();
  const { contractId } = row;
  await dataSource.query(
    `INSERT INTO "${schemaName}".billing_periods (
       id, tenant_id, contract_id, subscriber_id, period_start, period_end, covered_start,
       generation_date, due_date, effective_policy
     ) VALUES ($1, $2, $3, $4, '2026-11-01', '2026-11-30', '2026-11-01', '2026-11-25',
       '2026-12-10', '{}'::jsonb)`,
    [periodId, tenantId, contractId, row.subscriberId],
  );
  await dataSource.query(
    `INSERT INTO "${schemaName}".billing_documents (
       id, tenant_id, period_id, contract_id, subscriber_id, status, number, issue_date,
       due_date, subtotal, tax_total, total
     ) VALUES ($1, $2, $3, $4, $5, 'EMITIDO', $6, '2026-11-25', '2026-12-10', 100000.00,
       23456.78, 123456.78)`,
    [row.id, tenantId, periodId, contractId, row.subscriberId, row.number],
  );
}

async function insertAsset(row: {
  id: string;
  serial: string;
  itemId: string;
  locationId: string;
  mac?: string;
  subscriberId?: string;
  contractId?: string;
}): Promise<void> {
  await dataSource.query(
    `INSERT INTO "${schemaName}".serialized_assets (
       id, tenant_id, inventory_item_id, serial_number, normalized_serial_number, mac_address,
       normalized_mac_address, current_status, current_location_id, subscriber_ref_id,
       contract_ref_id
     ) VALUES ($1, $2, $3, $4, $4, $5, $6, 'AVAILABLE', $7, $8, $9)`,
    [
      row.id,
      tenantId,
      row.itemId,
      row.serial,
      row.mac ?? null,
      row.mac ? row.mac.toUpperCase() : null,
      row.locationId,
      row.subscriberId ?? null,
      row.contractId ?? null,
    ],
  );
}

describeWithDb('Búsqueda global del portal — proveedores de B5 (ADR-119)', () => {
  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [AuditLog],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 8, min: 1 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Búsqueda B5 sintética', $2, $3, 'ACTIVE', 'busqueda-b5@example.invalid')`,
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

    await insertSubscriber(subscribers.visible, visiblePartyId);
    await insertSubscriber(subscribers.blocked, blockedPartyId);
    await insertSubscriber(subscribers.anonymized, null, true);
    await dataSource.query(
      `INSERT INTO "${schemaName}".expediente_records (id, tenant_id, full_name, created_by)
       VALUES ($1, $3, 'Prospecto Sintético Enlazado', $4), ($2, $3, 'Prospecto Sintético Libre', $4)`,
      [expedientes.linkedToBlocked, expedientes.open, tenantId, ids.admin],
    );
    await insertSubscriber(randomUUID(), blockedPartyId, false, expedientes.linkedToBlocked);
    await insertSubscriber(subscribers.deleted, null);
    await dataSource.query(
      `UPDATE "${schemaName}".subscribers SET deleted_at = now() WHERE id = $1`,
      [subscribers.deleted],
    );
    await insertContract(contracts.visible, subscribers.visible);
    await insertContract(contracts.blocked, subscribers.blocked);
    await insertContract(contracts.anonymized, subscribers.anonymized);
    await insertContract(contracts.unresolved, subscribers.visible);

    const subscriberRef = (id: string) => ({ type: 'SUBSCRIBER', id });
    await insertTicket({
      ...ticket.visible,
      requester: subscriberRef(subscribers.visible),
      assignedTo: ids.technician,
    });
    await insertTicket({
      ...ticket.pqr,
      type: 'PQR',
      requester: subscriberRef(subscribers.visible),
    });
    await insertTicket({
      ...ticket.blocked,
      type: 'PQR',
      requester: subscriberRef(subscribers.blocked),
      assignedTo: ids.technician,
    });
    await insertTicket({ ...ticket.anonymized, requester: subscriberRef(subscribers.anonymized) });
    await insertTicket({ ...ticket.other, assignedTo: ids.otherTechnician });
    await insertTicket({
      ...ticket.contractBlocked,
      subject: { type: 'CONTRACT', id: contracts.blocked },
    });

    await insertTicket({
      ...ticket.deletedRequester,
      requester: subscriberRef(subscribers.deleted),
    });

    await insertOrder({
      ...order.visible,
      subscriberId: subscribers.visible,
      technicianId: ids.technician,
    });
    await insertOrder({ ...order.blocked, subscriberId: subscribers.blocked });
    await insertOrder({ ...order.annulled, status: 'CANCELLED', annulled: true });
    await insertOrder({ ...order.pool, status: 'CREATED' });
    await insertOrder({ ...order.other, technicianId: ids.otherTechnician });
    await insertOrder({ ...order.anonymized, subscriberId: subscribers.anonymized });

    await insertVisitRequest({ id: visits.blocked, subscriberId: subscribers.blocked });
    await insertVisitRequest({ id: visits.visible, subscriberId: subscribers.visible });
    await insertVisitRequest({
      id: visits.expedienteBlocked,
      expedienteId: expedientes.linkedToBlocked,
    });
    await insertVisitRequest({ id: visits.ticketBlocked, ticketId: ticket.blocked.id });
    await insertVisitRequest({
      id: visits.provisioningOrigin,
      originContext: 'PROVISIONING',
      originRef: 'aprovisionamiento-sintetico',
    });
    await insertVisitRequest({
      id: visits.migrationOrigin,
      originContext: 'MIGRATION',
      originRef: 'migracion-sintetica',
    });
    await insertVisitRequest({
      id: visits.crmOriginNotUuid,
      originContext: 'CRM',
      originRef: 'crm-sintetico-no-uuid',
    });
    await insertVisitRequest({ id: visits.ticketVisible, ticketId: ticket.visible.id });
    await insertVisitRequest({
      id: visits.ticketUpperVisible,
      ticketId: ticket.visible.id.toUpperCase(),
    });
    await insertVisitRequest({
      id: visits.originTicketVisible,
      originContext: 'ASSURANCE',
      originRef: ticket.visible.id,
    });
    await insertVisitRequest({ id: visits.ticketNoTitular, ticketId: ticket.other.id });
    await insertVisitRequest({ id: visits.ticketAnonymized, ticketId: ticket.anonymized.id });
    await insertVisitRequest({ id: visits.ticketUnknown, ticketId: randomUUID() });
    await insertVisitRequest({ id: visits.ticketNotUuid, ticketId: 'ticket-sintetico-no-uuid' });
    await insertVisitRequest({
      id: visits.ticketVisibleOriginTicketBlocked,
      ticketId: ticket.visible.id,
      originContext: 'ASSURANCE',
      originRef: ticket.blocked.id.toUpperCase(),
    });
    await insertVisitRequest({
      id: visits.expedienteOpenOriginExpedienteBlocked,
      expedienteId: expedientes.open,
      originContext: 'CRM',
      originRef: expedientes.linkedToBlocked,
    });
    await insertOrder({ ...order.viaTicketBlocked, ticketId: ticket.blocked.id });
    await insertOrder({ ...order.viaTicketNoTitular, ticketId: ticket.other.id });
    await insertOrder({ ...order.viaVisitTicketVisible, visitRequestId: visits.ticketVisible });
    await insertOrder({
      ...order.viaVisitTicketUpperVisible,
      visitRequestId: visits.ticketUpperVisible,
    });
    await insertOrder({
      ...order.viaVisitOriginTicketVisible,
      visitRequestId: visits.originTicketVisible,
    });
    await insertOrder({ ...order.viaVisitTicketNoTitular, visitRequestId: visits.ticketNoTitular });
    await insertOrder({
      ...order.viaVisitTicketAnonymized,
      visitRequestId: visits.ticketAnonymized,
    });
    await insertOrder({ ...order.viaVisitTicketUnknown, visitRequestId: visits.ticketUnknown });
    await insertOrder({ ...order.viaVisitTicketNotUuid, visitRequestId: visits.ticketNotUuid });
    await insertTicket({
      ...ticket.visibleRequesterBlockedSubject,
      requester: subscriberRef(subscribers.visible),
      subject: { type: 'CONTRACT', id: contracts.blocked },
    });
    // Ticket de otra empresa: existe en la tabla pero no en el tenant de la consulta.
    await insertTicket({ ...ticket.otherTenant, tenant: randomUUID() });
    await insertVisitRequest({
      id: visits.ticketSubjectBlocked,
      ticketId: ticket.visibleRequesterBlockedSubject.id,
    });
    await insertVisitRequest({
      id: visits.ticketDeletedRequester,
      ticketId: ticket.deletedRequester.id,
    });
    await insertVisitRequest({
      id: visits.ticketProvisioningOrigin,
      ticketId: ticket.visible.id,
      originContext: 'PROVISIONING',
      originRef: 'aprovisionamiento-con-ticket-sintetico',
    });
    await insertVisitRequest({ id: visits.ticketOtherTenant, ticketId: ticket.otherTenant.id });
    await insertOrder({
      ...order.viaVisitTicketSubjectBlocked,
      visitRequestId: visits.ticketSubjectBlocked,
    });
    await insertOrder({
      ...order.viaVisitTicketDeletedRequester,
      visitRequestId: visits.ticketDeletedRequester,
    });
    await insertOrder({
      ...order.viaVisitTicketProvisioningOrigin,
      visitRequestId: visits.ticketProvisioningOrigin,
    });
    await insertOrder({
      ...order.viaVisitTicketOtherTenant,
      visitRequestId: visits.ticketOtherTenant,
    });
    await insertOrder({
      ...order.viaVisitTicketOriginTicketBlocked,
      visitRequestId: visits.ticketVisibleOriginTicketBlocked,
    });
    await insertOrder({
      ...order.viaVisitExpedienteOriginExpedienteBlocked,
      visitRequestId: visits.expedienteOpenOriginExpedienteBlocked,
    });
    await insertOrder({ ...order.viaVisitTicketBlocked, visitRequestId: visits.ticketBlocked });
    await insertOrder({
      ...order.viaVisitProvisioningOrigin,
      visitRequestId: visits.provisioningOrigin,
    });
    await insertOrder({ ...order.viaVisitMigrationOrigin, visitRequestId: visits.migrationOrigin });
    await insertOrder({
      ...order.viaVisitCrmOriginNotUuid,
      visitRequestId: visits.crmOriginNotUuid,
    });
    await insertOrder({
      ...order.viaMigration,
      originContext: 'MIGRATION',
      originRefId: 'migracion-sintetica',
    });
    await insertOrder({
      ...order.viaAssuranceOriginNotUuid,
      originContext: 'ASSURANCE',
      originRefId: 'mesa-de-ayuda-no-uuid',
    });
    await insertOrder({
      ...order.viaCrmOriginNotUuid,
      originContext: 'CRM',
      originRefId: 'crm-sintetico-no-uuid',
    });
    await insertOrder({ ...order.viaTicketVisible, ticketId: ticket.visible.id });
    await insertOrder({ ...order.viaTicketUnknown, ticketId: randomUUID() });
    await insertOrder({
      ...order.viaAssuranceOriginBlocked,
      originContext: 'ASSURANCE',
      originRefId: ticket.blocked.id,
    });
    await insertOrder({ ...order.viaVisitBlocked, visitRequestId: visits.blocked });
    await insertOrder({ ...order.viaVisitVisible, visitRequestId: visits.visible });
    await insertOrder({
      ...order.viaVisitExpedienteBlocked,
      visitRequestId: visits.expedienteBlocked,
    });
    await insertOrder({
      ...order.viaExpedienteBlocked,
      originContext: 'CRM',
      originRefId: expedientes.linkedToBlocked,
    });
    await insertOrder({
      ...order.viaExpedienteOpen,
      originContext: 'CRM',
      originRefId: expedientes.open,
    });
    await insertOrder({
      ...order.viaProvisioning,
      originContext: 'PROVISIONING',
      originRefId: 'aprovisionamiento-sintetico',
    });

    // Huecos de titulares (C, D, E).
    await insertTicket({
      ...ticket.subscriberNoRef,
      type: 'PQR',
      requester: { type: 'SUBSCRIBER', id: null },
    });
    await insertTicket({
      ...ticket.subscriberBlankRef,
      requester: { type: 'SUBSCRIBER', id: '   ' },
    });
    await insertTicket({ ...ticket.anonymousNoRef, requester: { type: 'ANONYMOUS', id: null } });
    await insertTicket({
      ...ticket.paddedDeleted,
      requester: subscriberRef(` ${subscribers.deleted} `),
    });
    await insertTicket({
      ...ticket.dashlessBlocked,
      requester: subscriberRef(subscribers.blocked.replaceAll('-', '')),
    });
    await insertTicket({ ...ticket.externalRef, requester: subscriberRef('CRM-EXTERNO-1') });
    await insertTicket({
      ...ticket.upperVisible,
      requester: subscriberRef(subscribers.visible.toUpperCase()),
    });
    for (const [row, subscriberId] of [
      [ticket.dashlessVisible, subscribers.visible],
      [ticket.dashlessAnonymized, subscribers.anonymized],
      [ticket.dashlessDeleted, subscribers.deleted],
    ] as const) {
      await insertTicket({ ...row, requester: subscriberRef(subscriberId.replaceAll('-', '')) });
    }
    await insertVisitRequest({
      id: visits.ticketSubscriberNoRef,
      ticketId: ticket.subscriberNoRef.id,
    });
    await insertVisitRequest({
      id: visits.subscriberProvisioningOrigin,
      subscriberId: subscribers.visible,
      originContext: 'PROVISIONING',
      originRef: 'aprovisionamiento-con-titular-sintetico',
    });
    await insertVisitRequest({
      id: visits.subscriberMigrationOrigin,
      subscriberId: subscribers.visible,
      originContext: 'MIGRATION',
      originRef: 'migracion-con-titular-sintetica',
    });
    await insertVisitRequest({
      id: visits.expedienteCrmOriginNotUuid,
      expedienteId: expedientes.open,
      originContext: 'CRM',
      originRef: 'crm-con-expediente-no-uuid',
    });
    await insertVisitRequest({
      id: visits.subscriberCrmOriginExpediente,
      subscriberId: subscribers.visible,
      originContext: 'CRM',
      originRef: expedientes.open,
    });
    await insertOrder({ ...order.viaTicketSubscriberNoRef, ticketId: ticket.subscriberNoRef.id });
    await insertOrder({
      ...order.viaTicketSubscriberBlankRef,
      ticketId: ticket.subscriberBlankRef.id,
    });
    await insertOrder({
      ...order.viaVisitTicketSubscriberNoRef,
      visitRequestId: visits.ticketSubscriberNoRef,
    });
    await insertOrder({ ...order.viaTicketAnonymousNoRef, ticketId: ticket.anonymousNoRef.id });
    await insertOrder({ ...order.viaTicketPaddedDeleted, ticketId: ticket.paddedDeleted.id });
    await insertOrder({ ...order.viaTicketDashlessBlocked, ticketId: ticket.dashlessBlocked.id });
    await insertOrder({ ...order.viaTicketDashlessVisible, ticketId: ticket.dashlessVisible.id });
    await insertOrder({
      ...order.viaTicketDashlessAnonymized,
      ticketId: ticket.dashlessAnonymized.id,
    });
    await insertOrder({ ...order.viaTicketDashlessDeleted, ticketId: ticket.dashlessDeleted.id });
    await insertOrder({ ...order.viaTicketExternalRef, ticketId: ticket.externalRef.id });
    await insertOrder({ ...order.viaTicketUpperVisible, ticketId: ticket.upperVisible.id });
    await insertOrder({
      ...order.viaVisitSubscriberProvisioningOrigin,
      visitRequestId: visits.subscriberProvisioningOrigin,
    });
    await insertOrder({
      ...order.viaVisitSubscriberMigrationOrigin,
      visitRequestId: visits.subscriberMigrationOrigin,
    });
    await insertOrder({
      ...order.viaVisitExpedienteCrmOriginNotUuid,
      visitRequestId: visits.expedienteCrmOriginNotUuid,
    });
    await insertOrder({
      ...order.viaVisitSubscriberCrmOriginExpediente,
      visitRequestId: visits.subscriberCrmOriginExpediente,
    });

    await insertInvoice({
      ...invoice.visible,
      subscriberId: subscribers.visible,
      contractId: contracts.visible,
    });
    await insertInvoice({
      ...invoice.blocked,
      subscriberId: subscribers.blocked,
      contractId: contracts.blocked,
    });
    await insertInvoice({
      ...invoice.anonymized,
      subscriberId: subscribers.anonymized,
      contractId: contracts.anonymized,
    });

    // Factura cuyo titular no existe en el CRM: no se puede verificar, no se sirve.
    await insertInvoice({
      ...invoice.unresolved,
      subscriberId: randomUUID(),
      contractId: contracts.unresolved,
    });

    const categoryId = randomUUID();
    const itemId = randomUUID();
    const locationId = randomUUID();
    await dataSource.query(
      `INSERT INTO "${schemaName}".inventory_categories (id, tenant_id, code, name, code_prefix)
       VALUES ($1, $2, 'CPE-SINT', 'Categoría sintética', 'CPE')`,
      [categoryId, tenantId],
    );
    await dataSource.query(
      `INSERT INTO "${schemaName}".inventory_items (
         id, tenant_id, sku, name, category, tracking_mode, unit_of_measure, category_id, brand,
         model
       ) VALUES ($1, $2, 'CPE-SINT-001', 'Equipo sintético', 'CPE', 'SERIALIZED', 'UN', $3,
         'Marca Sintética', 'Modelo Sintético')`,
      [itemId, tenantId, categoryId],
    );
    await dataSource.query(
      `INSERT INTO "${schemaName}".stock_locations (id, tenant_id, code, name, type)
       VALUES ($1, $2, 'BOD-SINT', 'Bodega Sintética', 'MAIN_WAREHOUSE')`,
      [locationId, tenantId],
    );
    const base = { itemId, locationId };
    await insertAsset({ ...base, ...asset.serial });
    await insertAsset({
      ...base,
      id: asset.mac.id,
      serial: asset.mac.serial,
      mac: asset.mac.storedMac,
    });
    await insertAsset({ ...base, ...asset.blocked, subscriberId: subscribers.blocked });
    await insertAsset({ ...base, ...asset.anonymized, subscriberId: subscribers.anonymized });
    await insertAsset({ ...base, ...asset.contractBlocked, contractId: contracts.blocked });
    await insertAsset({ ...base, ...asset.unresolved, subscriberId: randomUUID() });
    await insertAsset({ ...base, ...asset.withTitular, subscriberId: subscribers.visible });

    const privacyMarks = {
      activeMarks: jest.fn(async (partyIds: string[]) => {
        if (privacyDown) throw new Error('Privacidad no disponible');
        return Object.fromEntries(
          partyIds.map((partyId) => [
            partyId,
            partyId === blockedPartyId ? ['DATOS_BLOQUEADOS'] : [],
          ]),
        );
      }),
    };
    // Resolución real del CRM sobre las tablas del tenant de prueba.
    const crm = {
      resolveTicketParties: (references: never, qr: never) =>
        resolveTicketParties(references, qr, privacyMarks as never),
    };
    const billingContracts = {
      findTitularRefs: async (subscriberIds: string[]) =>
        (await dataSource.query(
          `SELECT id::text AS "subscriberId", party_id::text AS "partyId",
                  anonymized_at IS NOT NULL AS anonymized
             FROM "${schemaName}".subscribers WHERE id = ANY($1::uuid[])`,
          [subscriberIds],
        )) as Array<{ subscriberId: string; partyId: string | null; anonymized: boolean }>,
    };
    const providers: PortalSearchProvider[] = [
      new TicketsPortalSearchProvider(dataSource, crm as never),
      new ExecutionOrdersPortalSearchProvider(
        dataSource,
        crm as never,
        new AssuranceTicketTitularReadAdapter(),
        new WfmVisitRequestTitularReadAdapter(),
        new WfmScheduleEventTitularReadAdapter(),
      ),
      new BillingDocumentsPortalSearchProvider(
        dataSource,
        billingContracts as never,
        privacyMarks as never,
      ),
      new SerializedAssetsPortalSearchProvider(dataSource, crm as never),
    ];
    const registry = {
      providers: () => new PortalSearchProviderRegistry({} as DiscoveryService).register(providers),
    };
    service = new PortalSearchService(
      registry as unknown as PortalSearchProviderRegistry,
      { consume: jest.fn(async () => ({ allowed: true })) } as never,
      {
        getEffectivePermissionsForUser: jest.fn(
          async (userId: string) => permissionsByUser.get(userId) ?? [],
        ),
      } as never,
      new AuditService(dataSource, {} as never),
      dataSource,
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      await dataSource.destroy();
    }
  });

  describe('tickets (assurance)', () => {
    it('número exacto único → exactMatch y lista cerrada', async () => {
      const result = await search(support(), ticket.visible.number);

      expect(result.queryKind).toBe('ticket_number');
      expect(result.exactMatch).toEqual({
        type: 'ticket',
        id: ticket.visible.id,
        matchedBy: 'ticket_number',
      });
      expect(group(result, 'ticket')).toMatchObject({
        status: 'ok',
        total: 1,
        items: [
          {
            title: ticket.visible.number,
            category: 'CUSTOMER_INCIDENT',
            status: 'OPEN',
            matchedBy: 'ticket_number',
          },
        ],
      });
    });

    it('CUN exacto único → exactMatch y el título es el CUN', async () => {
      const result = await search(support(), ticket.pqr.cun);

      expect(result.queryKind).toBe('cun');
      expect(result.exactMatch).toEqual({ type: 'ticket', id: ticket.pqr.id, matchedBy: 'cun' });
      expect(group(result, 'ticket')?.items).toMatchObject([
        { title: ticket.pqr.cun, category: 'PQR', matchedBy: 'cun' },
      ]);
    });

    it('un carácter distinto en el número o en el CUN no coincide con nada', async () => {
      for (const q of ['TK-20261130-009', '1234260000000009']) {
        const result = await search(support(), q);
        expect(result.exactMatch).toBeNull();
        expect(group(result, 'ticket')).toMatchObject({ status: 'ok', total: 0, items: [] });
      }
    });

    it('titular bloqueado o anonimizado ausente, también con permiso de datos bloqueados', async () => {
      const privacy = tenantActor(ids.supportPrivacy, UserRole.SUPPORT);
      for (const actor of [support(), privacy]) {
        for (const q of [
          ticket.blocked.number,
          ticket.blocked.cun,
          ticket.anonymized.number,
          ticket.contractBlocked.number,
        ]) {
          const result = await search(actor, q);
          expect(result.exactMatch).toBeNull();
          expect(group(result, 'ticket')).toMatchObject({ total: 0, items: [] });
        }
      }
    });

    it('técnico solo ve sus tickets; contabilidad no recibe el grupo', async () => {
      const technician = tenantActor(ids.technician, UserRole.TECHNICIAN);
      expect(group(await search(technician, ticket.visible.number), 'ticket')?.total).toBe(1);
      expect(group(await search(technician, ticket.other.number), 'ticket')?.total).toBe(0);
      // Ni el total ni exactMatch revelan el ticket de otro técnico.
      expect((await search(technician, ticket.other.number)).exactMatch).toBeNull();

      const auditor = tenantActor(ids.auditor, UserRole.AUDITOR);
      expect(group(await search(auditor, ticket.other.number), 'ticket')?.total).toBe(1);

      const accountant = tenantActor(ids.accountant, UserRole.ACCOUNTANT);
      expect(group(await search(accountant, ticket.visible.number), 'ticket')).toBeUndefined();
    });
  });

  describe('órdenes de ejecución (tasks)', () => {
    it('número exacto único → exactMatch y lista cerrada', async () => {
      const result = await search(support(), order.visible.number);

      expect(result.queryKind).toBe('order_number');
      expect(result.exactMatch).toEqual({
        type: 'execution_order',
        id: order.visible.id,
        matchedBy: 'order_number',
      });
      expect(group(result, 'execution_order')?.items).toMatchObject([
        {
          title: order.visible.number,
          orderType: 'INSTALLATION',
          status: 'ASSIGNED',
          scheduledAt: '2026-12-05T14:00:00.000Z',
          municipality: 'Municipio Uno',
        },
      ]);
    });

    it('un carácter distinto no coincide con nada', async () => {
      const result = await search(support(), 'OTE-20261130-009');
      expect(result.exactMatch).toBeNull();
      expect(group(result, 'execution_order')).toMatchObject({ status: 'ok', total: 0 });
    });

    it('titular bloqueado o anonimizado y orden anulada ausentes', async () => {
      for (const number of [order.blocked.number, order.anonymized.number, order.annulled.number]) {
        const result = await search(tenantActor(ids.supportPrivacy, UserRole.SUPPORT), number);
        expect(result.exactMatch).toBeNull();
        expect(group(result, 'execution_order')).toMatchObject({ total: 0, items: [] });
      }
    });

    it('técnico ve las suyas y el pool reclamable, no las de otro ni las recién creadas', async () => {
      const technician = tenantActor(ids.technician, UserRole.TECHNICIAN);
      const total = async (number: string) =>
        group(await search(technician, number), 'execution_order')?.total;
      expect(await total(order.visible.number)).toBe(1);
      expect(await total(order.other.number)).toBe(0);
      expect(await total(order.pool.number)).toBe(0);
      expect(group(await search(support(), order.pool.number), 'execution_order')?.total).toBe(1);

      const auditor = tenantActor(ids.auditor, UserRole.AUDITOR);
      expect(group(await search(auditor, order.visible.number), 'execution_order')).toBeUndefined();
    });
  });

  describe('órdenes sin suscriptor propio: el titular se alcanza por sus enlaces (M-A)', () => {
    const orderGroup = async (number: string) =>
      group(
        await search(tenantActor(ids.supportPrivacy, UserRole.SUPPORT), number),
        'execution_order',
      );

    it('ligada a un ticket, una visita o un expediente protegido no se sirve', async () => {
      for (const protectedOrder of [
        order.viaTicketBlocked,
        order.viaAssuranceOriginBlocked,
        order.viaVisitBlocked,
        order.viaVisitExpedienteBlocked,
        order.viaExpedienteBlocked,
      ]) {
        const result = await search(support(), protectedOrder.number);
        expect(result.exactMatch).toBeNull();
        expect(group(result, 'execution_order')).toMatchObject({ total: 0, items: [] });
        // Tampoco con el permiso de datos bloqueados: los puertos no distinguen la excepción.
        expect(await orderGroup(protectedOrder.number)).toMatchObject({ total: 0, items: [] });
      }
    });

    it('con un titular visible sí se sirve, por las mismas rutas', async () => {
      for (const visibleOrder of [
        order.viaTicketVisible,
        order.viaVisitVisible,
        order.viaExpedienteOpen,
        // Ticket de la visita: por el campo, en mayúsculas, por el origen Mesa de ayuda, y un
        // ticket sin referencia de titular se trata como el ticket directo de la orden.
        order.viaVisitTicketVisible,
        order.viaVisitTicketUpperVisible,
        order.viaVisitOriginTicketVisible,
        order.viaVisitTicketNoTitular,
        order.viaTicketNoTitular,
      ]) {
        const result = await search(support(), visibleOrder.number);
        expect(result.exactMatch).toMatchObject({ type: 'execution_order', id: visibleOrder.id });
      }
    });

    it('un enlace que no se puede resolver falla cerrado', async () => {
      for (const unresolved of [
        order.viaTicketUnknown,
        order.viaProvisioning,
        // I-1: un camino por cada rama que puede dejar la orden sin titular comprobable.
        order.viaMigration,
        order.viaAssuranceOriginNotUuid,
        order.viaCrmOriginNotUuid,
        order.viaVisitTicketBlocked,
        // El ticket de la visita no se anula por existir: anonimizado, inexistente o sin forma de UUID.
        order.viaVisitTicketAnonymized,
        order.viaVisitTicketUnknown,
        order.viaVisitTicketNotUuid,
        // El origen de la visita declara otro titular que su ticket o su expediente.
        order.viaVisitTicketOriginTicketBlocked,
        order.viaVisitExpedienteOriginExpedienteBlocked,
        // Ticket de la visita con solicitante visible y asunto bloqueado, con solicitante borrado,
        // con origen sin titular comprobable y de otra empresa.
        order.viaVisitTicketSubjectBlocked,
        order.viaVisitTicketDeletedRequester,
        order.viaVisitTicketProvisioningOrigin,
        order.viaVisitTicketOtherTenant,
        // N-1: la visita no trae suscriptor, contrato ni expediente, solo su origen.
        order.viaVisitProvisioningOrigin,
        order.viaVisitMigrationOrigin,
        order.viaVisitCrmOriginNotUuid,
      ]) {
        const result = await search(support(), unresolved.number);
        expect(result.exactMatch).toBeNull();
        expect(group(result, 'execution_order')).toMatchObject({ total: 0, items: [] });
      }
    });
  });

  describe('huecos de titulares: referencias sin normalizar, origen de la visita y solicitante sin referencia', () => {
    const hidden = async (number: string) => {
      const result = await search(support(), number);
      expect(result.exactMatch).toBeNull();
      expect(group(result, 'execution_order')).toMatchObject({ total: 0, items: [] });
    };
    const served = async (item: { id: string; number: string }) => {
      const result = await search(support(), item.number);
      expect(result.exactMatch).toMatchObject({ type: 'execution_order', id: item.id });
    };

    it('C: la referencia del ticket con espacios, o sin guiones, no se sirve como identificador externo', async () => {
      await hidden(order.viaTicketPaddedDeleted.number);
      await hidden(order.viaTicketDashlessBlocked.number);
    });

    it('C: un identificador externo y un titular visible con su id en mayúsculas se siguen sirviendo', async () => {
      await served(order.viaTicketExternalRef);
      await served(order.viaTicketUpperVisible);
    });

    it('B-1: referencia sin guiones de un titular visible: se sirven el ticket y la orden', async () => {
      await served(order.viaTicketDashlessVisible);
      const result = await search(support(), ticket.dashlessVisible.number);
      expect(result.exactMatch).toMatchObject({ type: 'ticket', id: ticket.dashlessVisible.id });
    });

    it('B-1: referencia sin guiones de un titular bloqueado, anonimizado o borrado: no se sirve ninguno', async () => {
      for (const [orderRow, ticketRow] of [
        [order.viaTicketDashlessBlocked, ticket.dashlessBlocked],
        [order.viaTicketDashlessAnonymized, ticket.dashlessAnonymized],
        [order.viaTicketDashlessDeleted, ticket.dashlessDeleted],
      ] as const) {
        await hidden(orderRow.number);
        const result = await search(support(), ticketRow.number);
        expect(result.exactMatch).toBeNull();
        expect(group(result, 'ticket')).toMatchObject({ total: 0, items: [] });
      }
    });

    it('D: una visita con titular visible y origen que no se sabe interpretar oculta la orden', async () => {
      await hidden(order.viaVisitSubscriberProvisioningOrigin.number);
      await hidden(order.viaVisitSubscriberMigrationOrigin.number);
      await hidden(order.viaVisitExpedienteCrmOriginNotUuid.number);
    });

    it('D: el origen CRM con el expediente por referencia y los orígenes sin referencia se siguen sirviendo', async () => {
      await served(order.viaVisitSubscriberCrmOriginExpediente);
      await served(order.viaVisitVisible);
    });

    it('E: un ticket con solicitante suscriptor sin referencia (nula o en blanco) oculta la orden', async () => {
      await hidden(order.viaTicketSubscriberNoRef.number);
      await hidden(order.viaTicketSubscriberBlankRef.number);
      await hidden(order.viaVisitTicketSubscriberNoRef.number);
    });

    it('E: la búsqueda de tickets sigue encontrando esa PQR', async () => {
      for (const found of [ticket.subscriberNoRef, ticket.subscriberBlankRef]) {
        const result = await search(support(), found.number);
        expect(result.exactMatch).toMatchObject({ type: 'ticket', id: found.id });
      }
    });

    it('E: un ticket de solicitante anónimo o externo sin referencia se sigue sirviendo', async () => {
      await served(order.viaTicketAnonymousNoRef);
      await served(order.viaTicketNoTitular);
    });
  });

  describe('facturas (billing)', () => {
    it('número exacto único → exactMatch y sin monto', async () => {
      const result = await search(support(), invoice.visible.number);

      expect(result.queryKind).toBe('invoice_number');
      expect(result.exactMatch).toEqual({
        type: 'invoice',
        id: invoice.visible.id,
        matchedBy: 'invoice_number',
      });
      expect(group(result, 'invoice')?.items).toEqual([
        {
          type: 'invoice',
          id: invoice.visible.id,
          title: invoice.visible.number,
          status: 'EMITIDO',
          periodStart: '2026-11-01',
          periodEnd: '2026-11-30',
          dueDate: '2026-12-10',
          matchedBy: 'invoice_number',
        },
      ]);
    });

    it('un carácter distinto no coincide con nada', async () => {
      const result = await search(support(), 'FE-000009');
      expect(result.exactMatch).toBeNull();
      expect(group(result, 'invoice')).toMatchObject({ status: 'ok', total: 0 });
    });

    it('titular bloqueado o anonimizado ausente', async () => {
      for (const number of [invoice.blocked.number, invoice.anonymized.number]) {
        const result = await search(tenantActor(ids.supportPrivacy, UserRole.SUPPORT), number);
        expect(result.exactMatch).toBeNull();
        expect(group(result, 'invoice')).toMatchObject({ total: 0, items: [] });
      }
    });

    // ADR-120 ola 3 (D-7): el grupo lo gobierna `billing.invoices.read`, sin techo de categoría.
    it('el técnico recibe el grupo de facturas solo con billing.invoices.read', async () => {
      const technician = tenantActor(ids.technician, UserRole.TECHNICIAN);
      const original = permissionsByUser.get(ids.technician)!;
      permissionsByUser.set(
        ids.technician,
        original.filter((key) => key !== AccessPermissionKey.BILLING_INVOICES_READ),
      );
      try {
        expect(group(await search(technician, invoice.visible.number), 'invoice')).toBeUndefined();
      } finally {
        permissionsByUser.set(ids.technician, original);
      }
      expect(group(await search(technician, invoice.visible.number), 'invoice')).toBeDefined();
    });
  });

  describe('equipos (inventory)', () => {
    it('serial exacto único → exactMatch con marca, modelo y bodega', async () => {
      const result = await search(support(), asset.serial.serial);

      expect(result.queryKind).toBe('serial');
      expect(result.exactMatch).toEqual({
        type: 'equipment',
        id: asset.serial.id,
        matchedBy: 'serial',
      });
      expect(group(result, 'equipment')?.items).toEqual([
        {
          type: 'equipment',
          id: asset.serial.id,
          title: asset.serial.serial,
          brand: 'Marca Sintética',
          model: 'Modelo Sintético',
          status: 'AVAILABLE',
          warehouse: 'Bodega Sintética',
          matchedBy: 'serial',
        },
      ]);
    });

    it('MAC exacta única, aunque se guardara con otro separador → exactMatch', async () => {
      // Guardada con guiones y en minúsculas (se muestra tal como se registró); se busca con otra grafía.
      for (const q of ['AA:BB:CC:DD:EE:01', 'aabb.ccdd.ee01']) {
        const result = await search(support(), q);
        expect(result.queryKind).toBe('mac');
        expect(result.exactMatch).toEqual({
          type: 'equipment',
          id: asset.mac.id,
          matchedBy: 'mac',
        });
        expect(group(result, 'equipment')?.items[0]).toMatchObject({
          title: asset.mac.storedMac,
          matchedBy: 'mac',
        });
      }
    });

    it('un carácter distinto en el serial o en la MAC no coincide con nada', async () => {
      for (const q of ['SNSINT000009', 'AA:BB:CC:DD:EE:02']) {
        const result = await search(support(), q);
        expect(result.exactMatch).toBeNull();
        expect(group(result, 'equipment')).toMatchObject({ status: 'ok', total: 0, items: [] });
      }
    });

    it('titular bloqueado o anonimizado (suscriptor o contrato) ausente', async () => {
      const privacy = tenantActor(ids.supportPrivacy, UserRole.SUPPORT);
      for (const serial of [
        asset.blocked.serial,
        asset.anonymized.serial,
        asset.contractBlocked.serial,
      ]) {
        const result = await search(privacy, serial);
        expect(result.exactMatch).toBeNull();
        expect(group(result, 'equipment')).toMatchObject({ total: 0, items: [] });
      }
    });

    // ADR-120 ola 3 (D-7): el grupo lo gobierna `inventory.stock.read`, sin techo de categoría.
    it('la contabilidad recibe el grupo de equipos solo con inventory.stock.read', async () => {
      const accountant = tenantActor(ids.accountant, UserRole.ACCOUNTANT);
      const original = permissionsByUser.get(ids.accountant)!;
      permissionsByUser.set(
        ids.accountant,
        original.filter((key) => key !== AccessPermissionKey.INVENTORY_STOCK_READ),
      );
      try {
        expect(group(await search(accountant, asset.serial.serial), 'equipment')).toBeUndefined();
      } finally {
        permissionsByUser.set(ids.accountant, original);
      }
      expect(group(await search(accountant, asset.serial.serial), 'equipment')).toBeDefined();
    });
  });

  describe('falla cerrado (B6 y B8)', () => {
    afterEach(() => {
      privacyDown = false;
    });

    it('una factura cuyo titular no se resuelve no se sirve', async () => {
      const result = await search(support(), invoice.unresolved.number);
      expect(result.exactMatch).toBeNull();
      expect(group(result, 'invoice')).toMatchObject({ total: 0, items: [] });
    });

    it('un titular borrado lógicamente o inexistente (UUID válido) cuenta como protegido', async () => {
      const deleted = await search(support(), ticket.deletedRequester.number);
      expect(group(deleted, 'ticket')).toMatchObject({ total: 0, items: [] });
      const equipment = await search(support(), asset.unresolved.serial);
      expect(group(equipment, 'equipment')).toMatchObject({ total: 0, items: [] });
    });

    it('si el puerto de privacidad no responde, el grupo queda en error sin ítems ni ids', async () => {
      privacyDown = true;
      const cases: Array<[string, string, string]> = [
        ['ticket', ticket.visible.number, ticket.visible.id],
        ['execution_order', order.visible.number, order.visible.id],
        ['invoice', invoice.visible.number, invoice.visible.id],
        ['equipment', asset.withTitular.serial, asset.withTitular.id],
      ];
      for (const [type, q, id] of cases) {
        const result = await search(support(), q);
        expect(group(result, type)).toEqual({ type, status: 'error', total: null, items: [] });
        expect(result.exactMatch).toBeNull();
        expect(JSON.stringify(result)).not.toContain(id);
      }
    });
  });

  it('cada identificador tiene índice único por tenant: B5 no necesita migración', async () => {
    const indexed = async (table: string, columns: string): Promise<boolean> => {
      const rows = (await dataSource.query(
        `SELECT 1 FROM pg_indexes
          WHERE schemaname = $1 AND tablename = $2 AND indexdef ILIKE '%UNIQUE%'
            AND indexdef ILIKE $3`,
        [schemaName, table, `%(${columns})%`],
      )) as unknown[];
      return rows.length > 0;
    };
    expect(await indexed('support_tickets', 'tenant_id, ticket_number')).toBe(true);
    expect(await indexed('support_tickets', 'tenant_id, pqr_cun')).toBe(true);
    expect(await indexed('execution_orders', 'tenant_id, execution_order_number')).toBe(true);
    expect(await indexed('billing_documents', 'tenant_id, number')).toBe(true);
    expect(await indexed('serialized_assets', 'tenant_id, normalized_serial_number')).toBe(true);
    expect(await indexed('serialized_assets', 'tenant_id, normalized_mac_address')).toBe(true);
  });

  it('los identificadores van por igualdad: `_` y `%` no actúan como comodín', async () => {
    // Con LIKE, `SNSINT_00001` coincidiría con `SNSINT000001`.
    const underscore = await search(support(), 'SNSINT_00001');
    expect(underscore.exactMatch).toBeNull();
    expect(group(underscore, 'equipment')).toMatchObject({ total: 0, items: [] });

    for (const q of ['TK-2026113%-001', 'OTE-%', 'FE-0000%1', 'SNSINT%']) {
      const result = await search(support(), q);
      expect(result.exactMatch).toBeNull();
      expect(result.groups.flatMap((entry) => entry.items)).toEqual([]);
    }
  });
});
