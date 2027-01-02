/**
 * E2E — Flujo cableado portal Assurance → OT → inventario cliente.
 *
 * Cobertura mínima viable del Task 8 con mocks HTTP stateful:
 * - SUPPORT crea ticket Assurance con trabajo de campo.
 * - Se crea solicitud de visita SUPPORT y queda disponible una OT vinculada.
 * - En Operaciones se registra un ítem INSTALLED_AT_CUSTOMER.
 * - El cierre de la OT exige firma del cliente antes de acreditar el saldo.
 */

import { expect, test } from '@playwright/test';
import { companyInstantAt } from './helpers/company-time';
import { seedPortalSession as seedPortalSessionByCookie } from './helpers/portal-session';

const MOCK_TENANT_SLUG = 'tenant-field-flow-demo';

/**
 * Aserción de cabecera de tenant, portada de
 * portal-settings-federated-shell.spec.ts:105-114: el cliente siempre
 * transporta el slug resuelto en X-Tenant-Slug.
 */
async function assertTenantHeader(route: import('@playwright/test').Route) {
  const headers = await route.request().allHeaders();
  expect(headers['x-tenant-slug']).toBe(MOCK_TENANT_SLUG);
}
const SUPPORT_USER_ID = '11111111-1111-4111-8111-111111111111';
const TICKET_ID = 'ticket-field-001';
const VISIT_REQUEST_ID = 'vr-field-001';
const SCHEDULE_EVENT_ID = 'se-field-001';
const EXECUTION_ORDER_ID = 'eo-field-001';
const SUBSCRIBER_ID = 'subscriber-001';
const ITEM_ID = 'ONT-HG8245';
const TECH_CUSTODY_ID = 'MOV-001';
const TECH_LOCATION_ID = 'loc-tech-001';
const CUSTOMER_SITE_LOCATION_ID = 'loc-customer-001';

function nowIso(offsetMinutes = 0): string {
  return new Date(Date.now() + offsetMinutes * 60_000).toISOString();
}

function buildToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: SUPPORT_USER_ID,
      email: 'support@field-flow.local',
      role: 'SUPPORT',
      tenantId: 'tenant-field-flow-001',
      schemaName: 'tenant_field_flow_001',
      jti: 'jti-field-flow-support',
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 900,
    }),
  ).toString('base64url');

  return `eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.${payload}.fakesig`;
}

type JsonRecord = Record<string, unknown>;

type FlowState = {
  /** Estado con el que Inventario deja el consumo recién registrado. */
  consumptionStatus?: 'PENDING';
  requestFieldServiceCalls: number;
  visitRequestCreateCalls: number;
  closeAttempts: number;
  templateVersionRequests: number;
  inventoryApplied: boolean;
  ticket: JsonRecord | null;
  visitRequest: JsonRecord | null;
  scheduleEvent: JsonRecord | null;
  executionOrder: JsonRecord;
  executionOrderActivities: JsonRecord[];
  executionOrderItemUsage: JsonRecord[];
  executionOrderEvidences: JsonRecord[];
  locations: JsonRecord[];
  balances: JsonRecord[];
  tasks: JsonRecord[];
};

function createFlowState(): FlowState {
  return {
    requestFieldServiceCalls: 0,
    visitRequestCreateCalls: 0,
    closeAttempts: 0,
    templateVersionRequests: 0,
    inventoryApplied: false,
    ticket: null,
    visitRequest: null,
    scheduleEvent: {
      id: SCHEDULE_EVENT_ID,
      tenantId: 'tenant-field-flow-001',
      visitRequestId: VISIT_REQUEST_ID,
      executionOrderId: EXECUTION_ORDER_ID,
      workOrderId: 'wo-field-001',
      status: 'SCHEDULED',
      title: 'Soporte en sitio - cableado',
      type: 'INSTALLATION',
      scheduledStartAt: nowIso(60),
      scheduledEndAt: nowIso(120),
      assignedUserId: SUPPORT_USER_ID,
      assignedTeamId: null,
      address: 'Cra 10 # 10-10',
      municipality: 'Bogotá',
      sector: 'Centro',
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: SUBSCRIBER_ID,
      organizationSiteId: null,
      ticketId: TICKET_ID,
      contractId: null,
      createdBy: SUPPORT_USER_ID,
      updatedBy: SUPPORT_USER_ID,
      createdAt: nowIso(-10),
      updatedAt: nowIso(-10),
    },
    executionOrder: {
      id: EXECUTION_ORDER_ID,
      number: 'OT-0001',
      version: 1,
      status: 'ASSIGNED',
      result: null,
      workType: 'SUPPORT',
      template: {
        id: 'template-field-001',
        key: 'SOPORTE_CABLEADO',
        version: 1,
        label: 'Soporte de cableado',
        requirements: [
          {
            key: 'installed-equipment',
            label: 'Equipos instalados en el sitio del cliente',
            required: true,
            kind: 'MATERIAL',
            itemCategory: 'CPE',
            finalDisposition: 'INSTALLED_AT_CUSTOMER',
          },
          {
            key: 'CUSTOMER_SIGNATURE',
            label: 'Firma del cliente',
            required: true,
            kind: 'EVIDENCE',
            evidenceType: 'SIGNATURE',
          },
        ],
      },
      schedule: {
        eventId: SCHEDULE_EVENT_ID,
        window: { startAt: nowIso(60), endAt: nowIso(120) },
        plannedResource: { type: 'TECHNICIAN', id: SUPPORT_USER_ID },
      },
      assignee: {
        type: 'TECHNICIAN',
        id: SUPPORT_USER_ID,
        displayLabel: 'Paula Mesa',
      },
      site: {
        id: CUSTOMER_SITE_LOCATION_ID,
        label: 'Sitio cliente subscriber-001',
        address: 'Cra 10 # 10-10',
      },
      completion: {
        progress: 0,
        completed: 0,
        total: 2,
        requirements: [
          {
            requirementId: 'installed-equipment',
            label: 'Equipos instalados en el sitio del cliente',
            kind: 'MATERIAL',
            satisfied: false,
            reason: 'No se ha registrado el material instalado en el sitio del cliente.',
          },
          {
            requirementId: 'CUSTOMER_SIGNATURE',
            label: 'Firma del cliente',
            kind: 'EVIDENCE',
            satisfied: false,
            reason: 'No se ha vinculado una firma del cliente.',
          },
        ],
      },
      syncState: 'IN_SYNC',
      inventoryReconciliation: 'NOT_REQUIRED',
      // PROMPT-MOD11 §4.1 (remediación): pre-inicio solo oferta START.
      allowedActions: ['START'],
      createdAt: nowIso(-10),
      updatedAt: nowIso(-10),
    },
    executionOrderActivities: [],
    executionOrderItemUsage: [],
    executionOrderEvidences: [
      {
        id: 'evidence-signature-001',
        executionOrderId: EXECUTION_ORDER_ID,
        mediaAssetId: 'media-signature-001',
        evidenceType: 'SIGNATURE',
        requirementKey: 'CUSTOMER_SIGNATURE',
        capturedAt: nowIso(-5),
        receivedAt: nowIso(-5),
        status: 'AVAILABLE',
        createdAt: nowIso(-5),
      },
    ],
    locations: [
      {
        id: TECH_LOCATION_ID,
        tenantId: 'tenant-field-flow-001',
        code: TECH_CUSTODY_ID,
        name: 'Custodia técnico soporte',
        type: 'MOBILE_TECHNICIAN',
        status: 'ACTIVE',
        responsibleRefId: SUPPORT_USER_ID,
        createdAt: nowIso(-20),
        updatedAt: nowIso(-20),
      },
      {
        id: CUSTOMER_SITE_LOCATION_ID,
        tenantId: 'tenant-field-flow-001',
        code: 'CLI-001',
        name: `Sitio cliente ${SUBSCRIBER_ID}`,
        type: 'CUSTOMER_SITE',
        status: 'ACTIVE',
        responsibleRefId: SUBSCRIBER_ID,
        createdAt: nowIso(-20),
        updatedAt: nowIso(-20),
      },
    ],
    balances: [
      {
        id: 'bal-tech-001',
        tenantId: 'tenant-field-flow-001',
        itemId: ITEM_ID,
        locationId: TECH_LOCATION_ID,
        condition: 'NEW',
        quantityOnHand: '1',
        quantityReserved: '0',
        createdAt: nowIso(-20),
        updatedAt: nowIso(-20),
      },
      {
        id: 'bal-customer-001',
        tenantId: 'tenant-field-flow-001',
        itemId: ITEM_ID,
        locationId: CUSTOMER_SITE_LOCATION_ID,
        condition: 'NEW',
        quantityOnHand: '0',
        quantityReserved: '0',
        createdAt: nowIso(-20),
        updatedAt: nowIso(-20),
      },
    ],
    tasks: [
      {
        id: 'task-field-001',
        tenantId: 'tenant-field-flow-001',
        taskNumber: 'TSK-0001',
        title: 'Atender ticket de soporte cableado',
        description: 'Tarea originada desde Assurance para trabajo en sitio.',
        type: 'FIELD_SERVICE',
        status: 'IN_PROGRESS',
        priority: 'HIGH',
        originContext: 'ASSURANCE',
        originRefId: TICKET_ID,
        ticketId: TICKET_ID,
        responsibleType: 'INTERNAL_USER',
        responsibleRefId: SUPPORT_USER_ID,
        recipientType: 'SUBSCRIBER',
        recipientRefId: SUBSCRIBER_ID,
        recipientLabel: 'Suscriptor demo',
        queueName: 'support-area',
        executionMode: 'FIELD_SERVICE',
        dueAt: null,
        scheduledRequired: true,
        scheduleEventId: SCHEDULE_EVENT_ID,
        workOrderId: 'wo-field-001',
        createdByUserId: SUPPORT_USER_ID,
        resolvedAt: null,
        closedAt: null,
        createdAt: nowIso(-10),
        updatedAt: nowIso(-10),
      },
    ],
  };
}

async function seedPortalSession(page: import('@playwright/test').Page) {
  await seedPortalSessionByCookie(page, { token: buildToken(), tenantSlug: MOCK_TENANT_SLUG });
}

async function selectComboboxOption(
  page: import('@playwright/test').Page,
  label: string,
  optionName: string | RegExp,
) {
  await page.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: optionName, exact: true }).click();
}

async function fulfillJson(route: import('@playwright/test').Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

function isExecutorCustodyRequest(request: import('@playwright/test').Request) {
  const { pathname } = new URL(request.url());
  return request.method() === 'GET' && pathname.endsWith('/inventory/custody');
}

async function setupTask8Mocks(page: import('@playwright/test').Page, state: FlowState) {
  const users = [
    {
      id: SUPPORT_USER_ID,
      email: 'support@field-flow.local',
      role: 'SUPPORT',
      status: 'ACTIVE',
      tenantId: 'tenant-field-flow-001',
      mfaEnabled: true,
      mfaRequired: false,
      emailVerified: true,
      passwordResetRequired: false,
      lastLoginAt: null,
      createdAt: nowIso(-1000),
      updatedAt: nowIso(-1000),
      deletedAt: null,
      firstName: 'Paula',
      lastName: 'Mesa',
      phone: null,
      jobTitle: 'Agente de soporte',
      isOperationalResource: true,
      documentType: null,
      documentNumber: null,
      avatarUrl: null,
    },
  ];

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();

    // BZ2 (riesgo 39): la Agenda y los datos de visitas leen la zona de la empresa.
    if (pathname.endsWith('/wfm/agenda-settings') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ timezone: 'America/Bogota' }),
      });
      return;
    }

    if (pathname.endsWith('/tenants/public-branding') && method === 'GET') {
      await fulfillJson(route, {
        data: {
          displayName: 'Portal Flow Demo',
          showTenantName: true,
          logoLightUrl: null,
          logoDarkUrl: null,
          sealLightUrl: null,
          sealDarkUrl: null,
          faviconLightUrl: null,
          faviconDarkUrl: null,
          loginBackgroundLightUrl: null,
          loginBackgroundDarkUrl: null,
        },
      });
      return;
    }

    if (pathname.endsWith('/auth/refresh') && method === 'POST') {
      await fulfillJson(route, { data: { accessToken: buildToken() } });
      return;
    }

    if (pathname.endsWith('/auth/me') && method === 'GET') {
      await fulfillJson(route, {
        data: {
          sub: SUPPORT_USER_ID,
          email: 'support@field-flow.local',
          role: 'SUPPORT',
          tenantId: 'tenant-field-flow-001',
          schemaName: 'tenant_field_flow_001',
          jti: 'jti-field-flow-support',
          type: 'tenant',
        },
      });
      return;
    }

    if (pathname.endsWith('/tenants/me') && method === 'GET') {
      await fulfillJson(route, {
        data: {
          id: 'tenant-field-flow-001',
          name: 'Portal Flow Demo',
          slug: MOCK_TENANT_SLUG,
          status: 'ACTIVE',
          contactEmail: 'tenant@field-flow.local',
          legalName: 'Portal Flow Demo SAS',
          city: 'Bogotá',
          department: 'Cundinamarca',
          countryCode: 'CO',
          brandingProductName: 'iWana Empresa',
          brandingSurfaceName: 'Portal empresarial',
          brandingMetadataTitle: 'iWana Empresa',
          brandingMetadataDescription: 'Portal empresarial tenant-aware',
          showTenantName: true,
        },
      });
      return;
    }

    if (pathname.endsWith('/users') && method === 'GET') {
      await fulfillJson(route, {
        data: {
          data: users,
          meta: { nextCursor: null, total: users.length },
        },
      });
      return;
    }

    if (pathname.endsWith(`/users/${SUPPORT_USER_ID}`) && method === 'GET') {
      await fulfillJson(route, {
        data: users[0],
      });
      return;
    }

    if (pathname.endsWith('/assurance/sla-policies') && method === 'GET') {
      await fulfillJson(route, [
        {
          id: 'sla-001',
          tenantId: 'tenant-field-flow-001',
          name: 'SLA soporte general',
          appliesToType: 'CUSTOMER_INCIDENT',
          appliesToPriority: 'NORMAL',
          firstResponseMinutes: 60,
          resolutionMinutes: 240,
          isActive: true,
          createdAt: nowIso(-200),
          updatedAt: nowIso(-200),
        },
      ]);
      return;
    }

    if (pathname.endsWith('/assurance/dashboard/summary') && method === 'GET') {
      await fulfillJson(route, {
        openCount: state.ticket ? 0 : 0,
        assignedCount: state.ticket ? 0 : 0,
        inProgressCount: 0,
        atRiskCount: 0,
        breachedCount: 0,
        resolvedTodayCount: 0,
        fieldServicePendingCount: state.ticket ? 1 : 0,
        byPriority: state.ticket ? { NORMAL: 1 } : {},
        byType: state.ticket ? { CUSTOMER_INCIDENT: 1 } : {},
      });
      return;
    }

    if (pathname.endsWith('/assurance/tickets') && method === 'GET') {
      await assertTenantHeader(route);
      expect(method).toBe('GET');
      const tickets = state.ticket ? [state.ticket] : [];
      await fulfillJson(route, {
        data: tickets,
        total: tickets.length,
        page: 1,
        limit: 20,
      });
      return;
    }

    if (pathname.endsWith('/assurance/tickets') && method === 'POST') {
      await assertTenantHeader(route);
      expect(method).toBe('POST');
      expect(route.request().url()).toContain('/assurance/tickets');
      const payload = JSON.parse(request.postData() ?? '{}') as JsonRecord;
      expect(payload).toHaveProperty('type');
      expect(payload).toHaveProperty('subject');
      state.ticket = {
        id: TICKET_ID,
        tenantId: 'tenant-field-flow-001',
        ticketNumber: 'TK-0001',
        type: payload.type ?? 'CUSTOMER_INCIDENT',
        status: 'FIELD_SERVICE_REQUESTED',
        priority: payload.priority ?? 'NORMAL',
        source: payload.source ?? 'PORTAL',
        subject: payload.subject ?? 'Soporte cableado',
        description: payload.description ?? null,
        requesterType: payload.requesterType ?? 'SUBSCRIBER',
        requesterRefId: payload.requesterRefId ?? SUBSCRIBER_ID,
        subjectType: payload.subjectType ?? 'SERVICE',
        subjectRefId: payload.subjectRefId ?? 'service-001',
        assignedUserId: null,
        queueName: null,
        slaPolicyId: null,
        slaFirstResponseAt: nowIso(60),
        slaResolveByAt: nowIso(240),
        firstRespondedAt: null,
        resolvedAt: null,
        closedAt: null,
        slaBreachStatus: 'OK',
        fieldDecision: payload.fieldDecision ?? 'FIELD_SERVICE_REQUIRED',
        workOrderId: 'wo-field-001',
        createdByUserId: SUPPORT_USER_ID,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      await fulfillJson(route, state.ticket, 201);
      return;
    }

    const ticketActionMatch = pathname.match(/\/assurance\/tickets\/([^/]+)\/([^/]+)$/);
    if (ticketActionMatch && method === 'POST') {
      const [, ticketId, action] = ticketActionMatch;
      if (ticketId === TICKET_ID && action === 'request-field-service' && state.ticket) {
        state.requestFieldServiceCalls += 1;
        state.ticket.status = 'FIELD_SERVICE_REQUESTED';
        state.ticket.fieldDecision = 'FIELD_SERVICE_REQUIRED';
        state.ticket.updatedAt = nowIso();
        await fulfillJson(route, state.ticket, 201);
        return;
      }
    }

    if (pathname.endsWith('/wfm/eligible-assignees') && method === 'GET') {
      await fulfillJson(route, users);
      return;
    }

    if (pathname.endsWith('/wfm/visit-requests') && method === 'POST') {
      const payload = JSON.parse(request.postData() ?? '{}') as JsonRecord;
      state.visitRequestCreateCalls += 1;
      state.visitRequest = {
        id: VISIT_REQUEST_ID,
        tenantId: 'tenant-field-flow-001',
        originContext: payload.originContext ?? 'ASSURANCE',
        originRef: payload.originRef ?? TICKET_ID,
        originLabel: payload.originLabel ?? `Ticket ${TICKET_ID}`,
        workType: payload.workType ?? 'SUPPORT',
        priority: payload.priority ?? 'NORMAL',
        title: payload.title ?? 'Soporte técnico por falla de cableado',
        description: payload.description ?? null,
        status: 'PENDING_SCHEDULING',
        ticketId: payload.ticketId ?? TICKET_ID,
        subscriberId: SUBSCRIBER_ID,
        municipality: 'Bogotá',
        sector: 'Centro',
        address: 'Cra 10 # 10-10',
        executionOrderId: EXECUTION_ORDER_ID,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      await fulfillJson(route, state.visitRequest, 201);
      return;
    }

    if (pathname.endsWith('/wfm/visit-requests') && method === 'GET') {
      await fulfillJson(route, {
        items: state.visitRequest ? [state.visitRequest] : [],
        meta: { total: state.visitRequest ? 1 : 0, page: 1, limit: 20, totalPages: 1 },
      });
      return;
    }

    if (pathname.endsWith('/wfm/visit-requests/filter-options') && method === 'GET') {
      await fulfillJson(route, {
        municipalities: ['Bogotá'],
        sectors: ['Centro'],
      });
      return;
    }

    const visitRequestMatch = pathname.match(/\/wfm\/visit-requests\/([^/]+)$/);
    if (visitRequestMatch && method === 'GET') {
      await fulfillJson(route, state.visitRequest ?? {});
      return;
    }

    if (pathname.endsWith('/wfm/events') && method === 'GET') {
      await fulfillJson(route, {
        data: state.scheduleEvent ? [state.scheduleEvent] : [],
        meta: {
          page: 1,
          limit: 100,
          total: state.scheduleEvent ? 1 : 0,
          totalPages: 1,
          hasMore: false,
        },
      });
      return;
    }

    if (pathname.endsWith('/wfm/work-orders') && method === 'GET') {
      await fulfillJson(route, {
        data: [],
        meta: { page: 1, limit: 100, total: 0, totalPages: 1, hasMore: false },
      });
      return;
    }

    if (pathname.endsWith(`/wfm/events/${SCHEDULE_EVENT_ID}`) && method === 'GET') {
      await fulfillJson(route, state.scheduleEvent);
      return;
    }

    if (pathname.endsWith('/tasks') && method === 'GET') {
      await fulfillJson(route, {
        data: state.tasks,
        total: state.tasks.length,
        page: 1,
        limit: 20,
      });
      return;
    }

    if (pathname.endsWith('/tasks/execution-orders') && method === 'GET') {
      // Bandeja de OT (F5): la página canónica pide el listado al montar.
      // Proyección mínima del contrato `execution-orders-list.ts` v1.
      const order = state.executionOrder;
      const schedule = order.schedule as { eventId?: string; window?: unknown } | undefined;
      await fulfillJson(route, {
        data: [
          {
            id: order.id,
            number: order.number,
            status: order.status,
            result: order.result ?? null,
            workType: order.workType,
            schedule: {
              eventId: schedule?.eventId ?? SCHEDULE_EVENT_ID,
              window: schedule?.window,
            },
            assignee: order.assignee,
            customerDisplayLabel: 'Cliente campo 001',
            municipality: 'Bogotá',
            ticketId: null,
            taskId: null,
            visitRequestId: null,
            createdAt: order.createdAt,
            updatedAt: order.updatedAt,
          },
        ],
        total: 1,
        page: 1,
        limit: 20,
        meta: {
          nextCursor: null,
          total: 1,
          totalIsEstimate: false,
          page: 1,
          limit: 20,
          totalPages: 1,
          hasMore: false,
          mode: 'page',
          capabilities: { randomAccess: true, sortableFields: [] },
          sort: null,
        },
      });
      return;
    }

    if (pathname.endsWith(`/tasks/execution-orders/${EXECUTION_ORDER_ID}`) && method === 'GET') {
      await fulfillJson(route, state.executionOrder);
      return;
    }

    if (
      pathname.endsWith(`/tasks/execution-orders/${EXECUTION_ORDER_ID}/activities`) &&
      method === 'GET'
    ) {
      await fulfillJson(route, {
        data: state.executionOrderActivities,
        meta: {
          page: 1,
          limit: 25,
          total: state.executionOrderActivities.length,
          totalPages: 1,
          hasMore: false,
        },
      });
      return;
    }

    if (
      pathname.endsWith(`/tasks/execution-orders/${EXECUTION_ORDER_ID}/item-usage`) &&
      method === 'GET'
    ) {
      await fulfillJson(route, {
        data: state.executionOrderItemUsage,
        meta: {
          page: 1,
          limit: 25,
          total: state.executionOrderItemUsage.length,
          totalPages: 1,
          hasMore: false,
        },
      });
      return;
    }

    if (
      pathname.endsWith(`/tasks/execution-orders/${EXECUTION_ORDER_ID}/evidences`) &&
      method === 'GET'
    ) {
      await fulfillJson(route, {
        data: state.executionOrderEvidences,
        meta: {
          page: 1,
          limit: 25,
          total: state.executionOrderEvidences.length,
          totalPages: 1,
          hasMore: false,
        },
      });
      return;
    }

    if (
      pathname.endsWith('/tasks/execution-order-templates/template-field-001/versions') &&
      method === 'GET'
    ) {
      // El portal opera la OT con el snapshot del detalle; este catálogo queda
      // reservado a la gestión. Se cuenta para asertar que no se consume.
      state.templateVersionRequests += 1;
      await fulfillJson(route, {
        data: [
          {
            id: 'template-version-field-001',
            templateId: 'template-field-001',
            key: 'SOPORTE_CABLEADO',
            version: 1,
            label: 'Soporte de cableado',
            workType: 'SUPPORT',
            status: 'PUBLISHED',
            requirements: [],
            reasonCatalogs: [],
          },
        ],
        meta: { page: 1, limit: 25, total: 1, totalPages: 1, hasMore: false },
      });
      return;
    }

    if (pathname.endsWith('/inventory/categories') && method === 'GET') {
      await fulfillJson(route, {
        data: [{ id: 'category-cpe-001', code: 'CPE', name: 'Equipos de cliente' }],
        meta: {
          nextCursor: null,
          total: 1,
          totalIsEstimate: false,
          page: 1,
          limit: 100,
          totalPages: 1,
          hasMore: false,
          mode: 'cursor',
          capabilities: { randomAccess: false, sortableFields: [] },
          sort: null,
        },
      });
      return;
    }

    if (pathname.endsWith(`/inventory/items/${ITEM_ID}`) && method === 'GET') {
      await fulfillJson(route, { id: ITEM_ID, sku: 'CPE-ONT-01', name: 'ONT Huawei HG8245' });
      return;
    }

    if (pathname.endsWith('/inventory/items') && method === 'GET') {
      await fulfillJson(route, {
        data: [
          {
            id: ITEM_ID,
            sku: 'CPE-ONT-01',
            name: 'ONT Huawei HG8245',
            status: 'ACTIVE',
            categoryId: 'category-cpe-001',
            categoryCode: 'CPE',
            trackingMode: 'SERIALIZED',
            unitOfMeasure: 'UNIT',
            brand: 'Huawei',
            model: 'HG8245',
          },
        ],
        meta: { page: 1, limit: 100, total: 1, totalPages: 1, hasMore: false },
      });
      return;
    }

    if (
      pathname.endsWith(`/tasks/execution-orders/${EXECUTION_ORDER_ID}/start`) &&
      method === 'POST'
    ) {
      state.executionOrder.status = 'IN_PROGRESS';
      state.executionOrder.startedAt = nowIso();
      state.executionOrder.updatedAt = nowIso();
      // PROMPT-MOD11 §4.1 (remediación): distribución IN_PROGRESS del técnico.
      state.executionOrder.allowedActions = [
        'REGISTER_ACTIVITY',
        'REGISTER_ITEM_USAGE',
        'REGISTER_EVIDENCE',
        'BLOCK',
        'CLOSE',
      ];
      await fulfillJson(route, state.executionOrder, 201);
      return;
    }

    if (
      pathname.endsWith(`/tasks/execution-orders/${EXECUTION_ORDER_ID}/item-usage`) &&
      method === 'POST'
    ) {
      const payload = JSON.parse(request.postData() ?? '{}') as JsonRecord;
      const usage = {
        id: `usage-${state.executionOrderItemUsage.length + 1}`,
        executionOrderId: EXECUTION_ORDER_ID,
        itemId: payload.itemId ?? ITEM_ID,
        requirementKey: payload.requirementKey ?? 'installed-equipment',
        quantity: Number(payload.quantity ?? 1),
        serial: payload.serialNumber ?? null,
        action: payload.action ?? 'INSTALL',
        finalDisposition: payload.finalDisposition ?? 'INSTALLED_AT_CUSTOMER',
        inventoryRequestId: 'inventory-request-001',
        movementStatus: state.consumptionStatus ?? 'CONFIRMED',
        createdAt: nowIso(),
      };
      state.executionOrderItemUsage.push(usage);
      const completion = state.executionOrder.completion as JsonRecord;
      const requirements = completion.requirements as JsonRecord[];
      const materialRequirement = requirements.find(
        (requirement) => requirement.requirementId === 'installed-equipment',
      );
      if (materialRequirement) {
        materialRequirement.satisfied = true;
        delete materialRequirement.reason;
      }
      completion.completed = requirements.filter((requirement) => requirement.satisfied).length;
      completion.progress = Math.round((Number(completion.completed) / requirements.length) * 100);
      await fulfillJson(route, usage, 201);
      return;
    }

    if (
      pathname.endsWith(`/tasks/execution-orders/${EXECUTION_ORDER_ID}/close`) &&
      method === 'POST'
    ) {
      state.closeAttempts += 1;
      const payload = JSON.parse(request.postData() ?? '{}') as JsonRecord;
      const requiresSignature = state.executionOrderItemUsage.some(
        (usage) => usage.finalDisposition === 'INSTALLED_AT_CUSTOMER',
      );
      const customerAcceptance =
        payload.customerAcceptance && typeof payload.customerAcceptance === 'object'
          ? (payload.customerAcceptance as JsonRecord)
          : null;
      const customerSignatureRef =
        typeof customerAcceptance?.artifactId === 'string'
          ? customerAcceptance.artifactId.trim()
          : '';

      if (requiresSignature && customerSignatureRef.length === 0) {
        await fulfillJson(
          route,
          {
            code: 'CUSTOMER_SIGNATURE_REQUIRED',
            message:
              'La OT requiere evidencia de firma del cliente cuando hay instalación en sitio.',
          },
          400,
        );
        return;
      }

      state.executionOrder.status = 'COMPLETED';
      state.executionOrder.result = payload.result ?? 'EXECUTED';
      const completion = state.executionOrder.completion as JsonRecord;
      completion.progress = 100;
      completion.completed = completion.total;
      completion.closedAt = nowIso();
      state.executionOrder.customerAcceptance = customerSignatureRef || null;
      state.executionOrder.updatedAt = nowIso();
      state.executionOrder.allowedActions = ['OPEN', 'CREATE_FOLLOW_UP'];

      if (requiresSignature && !state.inventoryApplied) {
        const techBalance = state.balances.find(
          (entry) => entry.locationId === TECH_LOCATION_ID && entry.itemId === ITEM_ID,
        );
        const customerBalance = state.balances.find(
          (entry) => entry.locationId === CUSTOMER_SITE_LOCATION_ID && entry.itemId === ITEM_ID,
        );

        if (techBalance) {
          techBalance.quantityOnHand = '0';
          techBalance.updatedAt = nowIso();
        }
        if (customerBalance) {
          customerBalance.quantityOnHand = '1';
          customerBalance.updatedAt = nowIso();
        }
        state.inventoryApplied = true;
      }

      await fulfillJson(route, state.executionOrder, 201);
      return;
    }

    // Custodia del ejecutor (MOD12): contrato congelado v1 de
    // GET /inventory/custody (PROMPT-MOD12-MOD11-CUSTODIA-EJECUTOR §1).
    if (pathname.endsWith('/inventory/custody') && method === 'GET') {
      await fulfillJson(route, {
        location: {
          id: TECH_LOCATION_ID,
          name: 'Custodia técnico soporte',
          type: 'MOBILE_TECHNICIAN',
          responsibleType: 'TECHNICIAN',
          responsibleRefId: SUPPORT_USER_ID,
        },
        assets: {
          items: [
            {
              id: 'asset-field-001',
              tenantId: 'tenant-field-flow-001',
              inventoryItemId: ITEM_ID,
              serialNumber: 'ONT-FIELD-001',
              normalizedSerialNumber: 'ont-field-001',
              macAddress: null,
              normalizedMacAddress: null,
              assetTag: null,
              currentStatus: 'ASSIGNED_TO_TECHNICIAN',
              currentLocationId: TECH_LOCATION_ID,
              currentResponsibleType: 'TECHNICIAN',
              currentResponsibleRefId: SUPPORT_USER_ID,
              subscriberRefId: null,
              contractRefId: null,
              purchaseOrderRef: null,
              purchaseDate: null,
              usefulLifeMonths: null,
              warrantyUntil: null,
              createdAt: nowIso(-20),
              updatedAt: nowIso(-20),
            },
          ],
          meta: { page: 1, limit: 25, total: 1, totalPages: 1, hasMore: false },
        },
        balances: {
          items: [
            {
              id: 'bal-custody-001',
              tenantId: 'tenant-field-flow-001',
              itemId: ITEM_ID,
              locationId: TECH_LOCATION_ID,
              lotId: null,
              condition: 'NEW',
              quantityOnHand: '1',
              quantityReserved: '0',
              createdAt: nowIso(-20),
              updatedAt: nowIso(-20),
            },
          ],
          meta: { page: 1, limit: 25, total: 1, totalPages: 1, hasMore: false },
        },
      });
      return;
    }

    if (pathname.endsWith('/inventory/locations') && method === 'GET') {
      const custody = new URL(route.request().url()).searchParams.get('custody');
      const rows =
        custody === 'mobile'
          ? state.locations.filter((location) =>
              ['MOBILE_TECHNICIAN', 'MOBILE_CREW'].includes(String(location.type)),
            )
          : state.locations;
      await fulfillJson(route, {
        data: rows,
        meta: { page: 1, limit: 100, total: rows.length, totalPages: 1, hasMore: false },
      });
      return;
    }

    if (pathname.endsWith('/inventory/balances') && method === 'GET') {
      await fulfillJson(route, state.balances);
      return;
    }

    // Permisos efectivos del usuario de campo: los gates por sub-ruta de F2
    // (`operations/execution-orders` y `scheduling`) los exigen. El usuario es
    // SUPPORT: lectura de OT, tareas y agenda — sin permisos de gestión.
    if (pathname.endsWith('/access-control/me/effective-permissions') && method === 'GET') {
      await fulfillJson(route, {
        data: {
          userId: SUPPORT_USER_ID,
          role: 'SUPPORT',
          effectivePermissions: [
            'operations.tasks.read',
            'operations.execution_orders.read',
            'wfm.schedule.read',
            // ADR-120 ola 8: sin `wfm.dispatch.read` la agenda solo muestra lo asignado al propio usuario y
            // sin `wfm.planning.read` no lista responsables. La plantilla de SUPPORT trae ambas (y también
            // las de gestión, que aquí se omiten a propósito).
            'wfm.dispatch.read',
            'wfm.planning.read',
            'inventory.stock.read',
          ],
          recoveryPermissions: [],
          profileSources: [],
        },
      });
      return;
    }

    // Catálogo de sedes de la toolbar de OT (contrato `{ data, meta }`).
    if (pathname.endsWith('/organization/sites') && method === 'GET') {
      await fulfillJson(route, { data: [], meta: { page: 1, limit: 100, total: 0 } });
      return;
    }

    await fulfillJson(route, { data: null });
  });
}

async function gotoAuthedDashboard(page: import('@playwright/test').Page, path: string) {
  let lastError: unknown;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      return;
    } catch (error) {
      lastError = error;
      await page.waitForTimeout(1_500);
    }
  }

  throw lastError;
}

async function runOperationsCloseFlow(page: import('@playwright/test').Page, state: FlowState) {
  const custodyRequests: string[] = [];
  page.on('request', (request) => {
    if (isExecutorCustodyRequest(request)) custodyRequests.push(request.url());
  });

  await gotoAuthedDashboard(page, `/dashboard/operations?executionOrderId=${EXECUTION_ORDER_ID}`);
  await expect(page.getByRole('heading', { name: 'Operaciones' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'OT-0001' })).toBeVisible();
  expect(custodyRequests).toHaveLength(0);

  await page.getByRole('button', { name: 'Iniciar ejecución' }).click();
  await expect(
    page
      .getByRole('region', { name: 'Resumen de la orden de trabajo' })
      .getByText('En progreso', { exact: true }),
  ).toBeVisible();
  expect(custodyRequests).toHaveLength(0);

  const materialAction = page.getByRole('button', {
    name: /^Registrar equipos instalados en el sitio del cliente para /,
  });
  await expect(materialAction).toBeVisible();
  const custodyRequest = page.waitForRequest(isExecutorCustodyRequest);
  await materialAction.click();
  const request = await custodyRequest;
  expect(request.method()).toBe('GET');
  expect(new URL(request.url()).pathname).toMatch(/\/inventory\/custody$/);
  expect(custodyRequests).toHaveLength(1);
  const materialRegion = page.getByRole('region', {
    name: 'Registrar equipos instalados en el sitio del cliente',
  });
  await expect(
    materialRegion.getByText(
      /Desde Custodia técnico soporte · Se registrará como instalado en el sitio del cliente/,
    ),
  ).toBeVisible();
  await expect(
    materialRegion.getByRole('combobox', { name: /custodia|destino|acción/i }),
  ).toHaveCount(0);
  await expect(materialRegion.getByText('ONT-FIELD-001')).toBeVisible();
  await materialRegion.getByRole('radio', { name: /Serial ONT-FIELD-001/ }).click();
  await materialRegion.getByRole('button', { name: 'Registrar equipo' }).click();

  await expect(page.getByText('ONT-FIELD-001', { exact: true })).toBeVisible();
  await expect(page.getByText(/Cantidad: 1/)).toBeVisible();
  await expect(page.getByLabel('Referencia de evidencia')).toBeVisible();
  // La × de la capa de la OT y el botón que finaliza la orden (irreversible) tienen nombres
  // distintos: «Cerrar detalle de OT-…» frente a «Cerrar orden».
  await expect(page.getByRole('button', { name: /^Cerrar detalle de OT-/u })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Cerrar orden', exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Cerrar orden', exact: true })).toBeDisabled();

  await selectComboboxOption(page, 'Referencia de evidencia', /Firma del cliente/);
  await selectComboboxOption(page, 'Forma de aceptación', 'Firma');
  await page
    .getByLabel('Resumen de cierre')
    .fill('Instalación finalizada con validación del cliente.');
  await page.getByRole('button', { name: 'Cerrar orden', exact: true }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Cerrar orden', exact: true })
    .click();

  await expect(
    page
      .getByRole('region', { name: 'Cierre' })
      .getByText('La orden está cerrada y solo puede consultarse.', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: 'Cierre' }).getByText(/Cerrada el/)).toBeVisible();
  expect(state.executionOrder.result).toBe('EXECUTED');
  expect(state.closeAttempts).toBe(1);
  // El checklist y el cierre se sirven desde el snapshot del detalle; el
  // catálogo vivo de versiones de plantilla no debe consumirse.
  expect(state.templateVersionRequests).toBe(0);
  expect(state.executionOrder.customerAcceptance).toBe('media-signature-001');
  expect(
    state.balances.find(
      (entry) => entry.locationId === TECH_LOCATION_ID && entry.itemId === ITEM_ID,
    )?.quantityOnHand,
  ).toBe('0');
  expect(
    state.balances.find(
      (entry) => entry.locationId === CUSTOMER_SITE_LOCATION_ID && entry.itemId === ITEM_ID,
    )?.quantityOnHand,
  ).toBe('1');
}

test('escenario operaciones — cierre OT con firma e inventario en sitio cliente', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const state = createFlowState();
  await setupTask8Mocks(page, state);
  await seedPortalSession(page);

  await runOperationsCloseFlow(page, state);

  // Intake Assurance → visita SUPPORT queda cubierto por unit tests (portal + worker).
  expect(state.executionOrder.site).toEqual(
    expect.objectContaining({ id: CUSTOMER_SITE_LOCATION_ID }),
  );
});

test('avisa del material sin confirmar antes de cerrar, sin bloquear ni desbordar', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const state = createFlowState();
  state.consumptionStatus = 'PENDING';
  await setupTask8Mocks(page, state);
  await seedPortalSession(page);
  await gotoAuthedDashboard(page, `/dashboard/operations?executionOrderId=${EXECUTION_ORDER_ID}`);
  await page.getByRole('button', { name: 'Iniciar ejecución' }).click();
  await page
    .getByRole('button', { name: /^Registrar equipos instalados en el sitio del cliente para / })
    .click();
  await page.getByRole('radio', { name: /Serial ONT-FIELD-001/ }).click();
  await page.getByRole('button', { name: 'Registrar equipo', exact: true }).click();

  const section = page.getByRole('region', { name: 'Cierre' });
  const warning = section.getByText('Inventario aún no confirma este material');
  await expect(warning).toBeVisible();
  await selectComboboxOption(page, 'Referencia de evidencia', /Firma del cliente/);
  await selectComboboxOption(page, 'Forma de aceptación', 'Firma');
  await page.getByLabel('Resumen de cierre').fill('Instalación finalizada.');
  await expect(section.getByText('ONT Huawei HG8245 · serial ONT-FIELD-001')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Cerrar orden' })).toBeEnabled();

  const captures = process.env.IWANA_CAPTURES;
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1500 });
    const bounds = (await section.boundingBox())!;
    for (const block of [
      section.locator('fieldset'),
      section.getByRole('status').filter({ hasText: 'Inventario aún no confirma' }),
    ]) {
      const box = (await block.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(bounds.x);
      expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width);
    }
    if (captures) await section.screenshot({ path: `${captures}/cierre-${width}.png` });
  }

  state.executionOrderItemUsage[0]!.movementStatus = 'CONFIRMED';
  await section.getByRole('button', { name: 'Actualizar estado' }).click();
  await expect(section.getByText('Aceptación del cliente', { exact: false })).toBeVisible();
  await expect(warning).toHaveCount(0);
  await expect(page.getByLabel('Resumen de cierre')).toHaveValue('Instalación finalizada.');
});

test('agenda abre el resumen de la OT y conserva una sola CTA hacia ejecución', async ({
  page,
}) => {
  const state = createFlowState();
  // 12:00 de la empresa (Bogotá) de hoy, no del equipo que corre la prueba.
  const agendaStartAt = companyInstantAt(0, 12);
  const agendaEndAt = companyInstantAt(0, 13);
  if (!state.scheduleEvent) {
    throw new Error('La prueba requiere un evento para abrir el resumen de la OT.');
  }
  state.scheduleEvent = {
    ...state.scheduleEvent,
    scheduledStartAt: agendaStartAt,
    scheduledEndAt: agendaEndAt,
  };
  await setupTask8Mocks(page, state);
  await seedPortalSession(page);

  await gotoAuthedDashboard(page, '/dashboard/scheduling/agenda');
  await expect(page.getByRole('heading', { name: 'Agenda', exact: true })).toBeVisible();
  const scheduleEvent = page.getByRole('button', { name: 'Soporte en sitio - cableado' });
  await expect(scheduleEvent).toBeVisible();
  await scheduleEvent.click();

  const eventDialog = page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: 'Soporte en sitio - cableado' }),
  });
  await expect(eventDialog).toBeVisible();
  await expect(eventDialog.getByText('Orden vinculada — qué aporta')).toBeVisible();
  await expect(eventDialog.getByLabel('Resumen de la orden de trabajo')).toBeVisible();
  await expect(eventDialog.getByRole('button', { name: 'Abrir orden de trabajo' })).toHaveCount(1);

  await eventDialog.getByRole('button', { name: 'Abrir orden de trabajo' }).click();
  // F2 actualizó el emisor a la URL canónica: el enlace nuevo no paga el
  // despachador de la raíz (sin doble salto visible). El legado sigue vivo y
  // se verifica en las líneas 876/975, intactas.
  await expect(page).toHaveURL(
    /\/dashboard\/operations\/execution-orders\?executionOrderId=eo-field-001/,
  );
  await expect(page.getByRole('heading', { name: 'OT-0001' })).toBeVisible();
});

test('operaciones — la URL canónica abre la OT por deep link sin rebotar al legado', async ({
  page,
}) => {
  const state = createFlowState();
  await setupTask8Mocks(page, state);
  await seedPortalSession(page);

  // Caso añadido en F6: entrada directa por la URL canónica (los enlaces
  // nuevos de Programación y Mesa de ayuda ya la emiten). El caso legado
  // `?executionOrderId=` sobre la raíz se conserva intacto en las líneas
  // 876/975 de este archivo.
  await gotoAuthedDashboard(
    page,
    `/dashboard/operations/execution-orders?executionOrderId=${EXECUTION_ORDER_ID}`,
  );

  await expect(page.getByRole('heading', { name: 'Operaciones' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'OT-0001' })).toBeVisible();
  await expect(page).toHaveURL(
    /\/dashboard\/operations\/execution-orders\?executionOrderId=eo-field-001/,
  );
});

test('operaciones pre-inicio — bloques 3/4/5 en solo lectura con hints y única CTA de inicio', async ({
  page,
}) => {
  const state = createFlowState();
  const template = state.executionOrder.template as JsonRecord;
  const completion = state.executionOrder.completion as JsonRecord;
  const activityRequirement: JsonRecord = {
    key: 'installation-activity',
    label: 'Trabajo realizado',
    required: true,
    kind: 'ACTIVITY',
    activityType: 'INSTALLATION',
  };
  state.executionOrder.template = {
    ...template,
    requirements: [activityRequirement, ...(template.requirements as JsonRecord[])],
  };
  state.executionOrder.completion = {
    ...completion,
    total: 3,
    requirements: [
      {
        requirementId: 'installation-activity',
        label: 'Trabajo realizado',
        kind: 'ACTIVITY',
        satisfied: false,
        reason: 'No se ha registrado una actividad de instalación.',
      },
      ...(completion.requirements as JsonRecord[]),
    ],
  };
  await setupTask8Mocks(page, state);
  await seedPortalSession(page);
  const custodyRequests: string[] = [];
  page.on('request', (request) => {
    if (isExecutorCustodyRequest(request)) custodyRequests.push(request.url());
  });

  // Caso original de la remediación MOD11 (PROMPT §7.2): OT ASSIGNED abierta
  // por query param → nada registrable hasta "Iniciar ejecución".
  await gotoAuthedDashboard(page, `/dashboard/operations?executionOrderId=${EXECUTION_ORDER_ID}`);
  await expect(page.getByRole('heading', { name: 'OT-0001' })).toBeVisible();
  expect(custodyRequests).toHaveLength(0);

  // MOD11 §6: la custodia solo se consulta al abrir el acto de consumo.
  await expect(page.getByText('En custodia del ejecutor')).toHaveCount(0);

  // Hint informativo por bloque (patrón del checklist).
  await expect(
    page.getByText('Inicia la ejecución para registrar el trabajo realizado'),
  ).toBeVisible();
  await expect(
    page.getByText('Inicia la ejecución para registrar equipos y materiales'),
  ).toBeVisible();
  await expect(page.getByText('Inicia la ejecución para registrar evidencia')).toBeVisible();

  // Checklist atenuado con hint en estado ASSIGNED.
  await expect(page.getByText('Inicia la ejecución para habilitar el checklist')).toBeVisible();

  // Sin controles de registro ni de envío en bloques 3/4/5.
  await expect(page.getByRole('button', { name: 'Registrar actividad' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Registrar material' })).toHaveCount(0);
  await expect(page.getByText('Adjuntar evidencia')).toHaveCount(0);

  // Única CTA hacia la ejecución.
  await expect(page.getByRole('button', { name: 'Iniciar ejecución' })).toHaveCount(1);
});
