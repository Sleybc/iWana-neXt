/**
 * E2E — Mesa de ayuda / Service Assurance en el portal empresarial.
 *
 * Cubre el flujo observable de Fase 01 con mocks estables del contrato HTTP:
 * - SUPPORT crea un ticket desde el portal.
 * - SUPPORT comenta el ticket.
 * - SUPPORT lo mueve a IN_PROGRESS, solicita una visita técnica, vincula una orden de trabajo
 *   buscándola por número (MOD10 D4) y luego lo resuelve.
 * - El timeline refleja los hitos funcionales visibles.
 */

import { expect, test, type Locator, type Page } from '@playwright/test';
import { crmSubscriberReadKeys } from './helpers/crm-subscriber-permissions';
import { mockEffectivePermissions } from './helpers/effective-permissions';
import { seedPortalSession as seedPortalSessionByCookie } from './helpers/portal-session';

const MOCK_TENANT_SLUG = 'tenant-assurance-demo';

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
const ASSIGNEE_ID = '22222222-2222-4222-8222-222222222222';
const SUBSCRIBER_ID = '44444444-4444-4444-8444-444444444444';
// MOD10 D4: el vínculo manual es de la orden de ejecución (OTE), buscada por su número.
const EXECUTION_ORDER_ID = '33333333-3333-4333-8333-333333333333';
const EXECUTION_ORDER_NUMBER = 'OTE-20260509-001';

function buildToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: SUPPORT_USER_ID,
      email: 'hash-support',
      role: 'SUPPORT',
      tenantId: 'tenant-assurance-001',
      schemaName: 'tenant_assurance_001',
      jti: 'jti-support',
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 900,
    }),
  ).toString('base64url');

  return `eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.${payload}.fakesig`;
}

function nowIso(offsetMinutes = 0): string {
  return new Date(Date.now() + offsetMinutes * 60_000).toISOString();
}

/** OTE sintética que devuelven la búsqueda por número y el vínculo (contrato `TicketExecutionOrder`). */
function buildExecutionOrder(): MockExecutionOrder {
  return {
    id: EXECUTION_ORDER_ID,
    number: EXECUTION_ORDER_NUMBER,
    status: 'ASSIGNED',
    result: null,
    closedAt: null,
  };
}

type MockTicket = {
  id: string;
  tenantId: string;
  ticketNumber: string;
  type: string;
  status: string;
  priority: string;
  source: string;
  subject: string;
  description: string | null;
  requesterType: string;
  requesterRefId: string | null;
  subjectType: string | null;
  subjectRefId: string | null;
  assignedUserId: string | null;
  queueName: string | null;
  slaPolicyId: string | null;
  slaFirstResponseAt: string | null;
  slaResolveByAt: string | null;
  firstRespondedAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  slaBreachStatus: string;
  fieldDecision: string;
  workOrderId: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
  // MOD10 paso 2 (§5 datos): orden de ejecución vinculada, que el riel muestra con su número.
  executionOrder?: MockExecutionOrder | null;
  executionOrderCount?: number | null;
};

type MockExecutionOrder = {
  id: string;
  number: string;
  status: string;
  result: string | null;
  closedAt: string | null;
};

type MockComment = {
  id: string;
  ticketId: string;
  tenantId: string;
  body: string;
  isInternal: boolean;
  authorUserId: string;
  createdAt: string;
};

type MockTimelineEvent = {
  id: string;
  ticketId: string;
  tenantId: string;
  eventType: string;
  payload: Record<string, unknown>;
  actorUserId: string | null;
  occurredAt: string;
};

async function seedPortalSession(page: import('@playwright/test').Page) {
  await seedPortalSessionByCookie(page, { token: buildToken(), tenantSlug: MOCK_TENANT_SLUG });
  await mockEffectivePermissions(page, {
    userId: SUPPORT_USER_ID,
    role: 'SUPPORT',
    effectivePermissions: [
      'assurance.tickets.read',
      'assurance.tickets.manage',
      'assurance.dashboard.read',
      'assurance.sla_policies.read',
      'assurance.tickets.internal_comments.read',
      ...crmSubscriberReadKeys('SUPPORT'),
      // MOD10 §3 L: el buscador de la orden exige ver órdenes de trabajo.
      'operations.execution_orders.read',
    ],
  });
}

async function setupAssuranceMocks(page: import('@playwright/test').Page) {
  const users = [
    {
      id: SUPPORT_USER_ID,
      email: 'support@assurance.local',
      role: 'SUPPORT',
      status: 'ACTIVE',
      tenantId: 'tenant-assurance-001',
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
      documentType: null,
      documentNumber: null,
      avatarUrl: null,
    },
    {
      id: ASSIGNEE_ID,
      email: 'noc@assurance.local',
      role: 'NOC',
      status: 'ACTIVE',
      tenantId: 'tenant-assurance-001',
      mfaEnabled: true,
      mfaRequired: false,
      emailVerified: true,
      passwordResetRequired: false,
      lastLoginAt: null,
      createdAt: nowIso(-900),
      updatedAt: nowIso(-900),
      deletedAt: null,
      firstName: 'Luis',
      lastName: 'Montero',
      phone: null,
      jobTitle: 'NOC',
      documentType: null,
      documentNumber: null,
      avatarUrl: null,
    },
  ];

  const slaPolicies = [
    {
      id: 'sla-001',
      tenantId: 'tenant-assurance-001',
      name: 'SLA soporte general',
      appliesToType: 'CUSTOMER_INCIDENT',
      appliesToPriority: 'NORMAL',
      firstResponseMinutes: 60,
      resolutionMinutes: 240,
      isActive: true,
      createdAt: nowIso(-500),
      updatedAt: nowIso(-500),
    },
  ];

  const tickets: MockTicket[] = [];
  const commentsByTicket = new Map<string, MockComment[]>();
  const timelineByTicket = new Map<string, MockTimelineEvent[]>();

  const buildSummary = () => ({
    openCount: tickets.filter((ticket) => ticket.status === 'OPEN').length,
    assignedCount: tickets.filter((ticket) => ticket.status === 'ASSIGNED').length,
    inProgressCount: tickets.filter((ticket) => ticket.status === 'IN_PROGRESS').length,
    atRiskCount: 0,
    breachedCount: 0,
    resolvedTodayCount: tickets.filter((ticket) => ticket.status === 'RESOLVED').length,
    fieldServicePendingCount: tickets.filter(
      (ticket) => ticket.status === 'FIELD_SERVICE_REQUESTED',
    ).length,
    byPriority: tickets.reduce<Record<string, number>>((acc, ticket) => {
      acc[ticket.priority] = (acc[ticket.priority] ?? 0) + 1;
      return acc;
    }, {}),
    byType: tickets.reduce<Record<string, number>>((acc, ticket) => {
      acc[ticket.type] = (acc[ticket.type] ?? 0) + 1;
      return acc;
    }, {}),
  });

  const appendTimeline = (
    ticketId: string,
    eventType: string,
    payload: Record<string, unknown>,
  ) => {
    const current = timelineByTicket.get(ticketId) ?? [];
    current.push({
      id: `timeline-${ticketId}-${current.length + 1}`,
      ticketId,
      tenantId: 'tenant-assurance-001',
      eventType,
      payload,
      actorUserId: SUPPORT_USER_ID,
      occurredAt: nowIso(current.length + 1),
    });
    timelineByTicket.set(ticketId, current);
  };

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();

    if (pathname.endsWith('/tenants/public-branding') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            displayName: 'Tenant Assurance Demo',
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
        }),
      });
      return;
    }

    if (pathname.endsWith('/auth/me') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            sub: SUPPORT_USER_ID,
            email: 'hash-support',
            role: 'SUPPORT',
            tenantId: 'tenant-assurance-001',
            schemaName: 'tenant_assurance_001',
            jti: 'jti-support',
            type: 'tenant',
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/tenants/me') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'tenant-assurance-001',
            name: 'Tenant Assurance Demo',
            slug: MOCK_TENANT_SLUG,
            status: 'ACTIVE',
            contactEmail: 'tenant@assurance.local',
            legalName: 'Tenant Assurance Demo SAS',
            city: 'Bogota',
            department: 'Cundinamarca',
            countryCode: 'CO',
            phone: null,
            website: null,
            createdAt: nowIso(-10000),
            logoLightUrl: null,
            logoLightAssetId: null,
            logoDarkUrl: null,
            logoDarkAssetId: null,
            sealLightUrl: null,
            sealLightAssetId: null,
            sealDarkUrl: null,
            sealDarkAssetId: null,
            faviconLightUrl: null,
            faviconLightAssetId: null,
            faviconDarkUrl: null,
            faviconDarkAssetId: null,
            loginBackgroundLightUrl: null,
            loginBackgroundLightAssetId: null,
            loginBackgroundDarkUrl: null,
            loginBackgroundDarkAssetId: null,
            showTenantName: true,
            brandingProductName: 'iWana Empresa',
            brandingSurfaceName: 'Portal empresarial',
            brandingMetadataTitle: 'iWana Empresa',
            brandingMetadataDescription: 'Portal empresarial tenant-aware',
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/users') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: users,
          meta: { nextCursor: null },
        }),
      });
      return;
    }

    if (pathname.endsWith('/crm/subscribers/search') && method === 'POST') {
      await assertTenantHeader(route);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: SUBSCRIBER_ID,
              personType: 'NATURAL',
              commercialName: null,
              businessName: null,
              firstName: 'Ada',
              lastName: 'Sintética',
              city: 'Bogotá',
              email: null,
              documentNumber: null,
            },
          ],
          total: 1,
          meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
        }),
      });
      return;
    }

    if (pathname.endsWith(`/users/${SUPPORT_USER_ID}`) && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: SUPPORT_USER_ID,
            email: 'support@assurance.local',
            role: 'SUPPORT',
            status: 'ACTIVE',
            firstName: 'Paula',
            lastName: 'Mesa',
            phone: null,
            jobTitle: 'Agente de soporte',
            avatarUrl: null,
            mfaEnabled: true,
            emailVerified: true,
            createdAt: nowIso(-1000),
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/assurance/sla-policies') && method === 'GET') {
      await assertTenantHeader(route);
      expect(method).toBe('GET');
      expect(route.request().url()).toContain('/assurance/sla-policies');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(slaPolicies),
      });
      return;
    }

    if (pathname.endsWith('/assurance/dashboard/summary') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildSummary()),
      });
      return;
    }

    if (pathname.endsWith('/assurance/tickets') && method === 'GET') {
      // Bandeja 2026-11-18 §3 J (paso 2, QA2): la cola va al servidor como `workQueue`; el mock
      // la respeta como el API (`ticket-list-sql.ts`): «Míos» = activos asignados a quien consulta
      // (sub del JWT), «Todos» = solo activos (D1). Así la cola por defecto no se aprueba sola.
      const params = new URL(request.url()).searchParams;
      const workQueue = params.get('workQueue');
      const assignedUserId = params.get('assignedUserId');
      const status = params.get('status');
      const isActive = (entry: MockTicket) =>
        !['RESOLVED', 'CLOSED', 'CANCELLED'].includes(entry.status);
      const listed = tickets.filter(
        (entry) =>
          (!assignedUserId || entry.assignedUserId === assignedUserId) &&
          (!status || entry.status === status) &&
          (workQueue !== 'mine' || (isActive(entry) && entry.assignedUserId === SUPPORT_USER_ID)) &&
          (workQueue !== 'all' || isActive(entry)),
      );
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: listed,
          total: listed.length,
          page: 1,
          limit: 20,
        }),
      });
      return;
    }

    if (pathname.endsWith('/assurance/tickets') && method === 'POST') {
      await assertTenantHeader(route);
      expect(method).toBe('POST');
      expect(route.request().url()).toContain('/assurance/tickets');
      const payload = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      expect(payload).toHaveProperty('type');
      expect(payload).toHaveProperty('subject');
      expect(payload.requesterType).toBe('SUBSCRIBER');
      expect(payload.requesterRefId).toBe(SUBSCRIBER_ID);
      const ticketId = `ticket-${tickets.length + 1}`;
      const ticket: MockTicket = {
        id: ticketId,
        tenantId: 'tenant-assurance-001',
        ticketNumber: `TK-20260509-00${tickets.length + 1}`,
        type: String(payload.type),
        status: payload.assignedUserId ? 'ASSIGNED' : 'OPEN',
        priority: String(payload.priority ?? 'NORMAL'),
        source: String(payload.source ?? 'PORTAL'),
        subject: String(payload.subject),
        description: typeof payload.description === 'string' ? payload.description : null,
        requesterType: String(payload.requesterType),
        requesterRefId: typeof payload.requesterRefId === 'string' ? payload.requesterRefId : null,
        subjectType: typeof payload.subjectType === 'string' ? payload.subjectType : null,
        subjectRefId: typeof payload.subjectRefId === 'string' ? payload.subjectRefId : null,
        assignedUserId: typeof payload.assignedUserId === 'string' ? payload.assignedUserId : null,
        queueName: typeof payload.queueName === 'string' ? payload.queueName : null,
        slaPolicyId: typeof payload.slaPolicyId === 'string' ? payload.slaPolicyId : null,
        slaFirstResponseAt: nowIso(60),
        slaResolveByAt: nowIso(240),
        firstRespondedAt: null,
        resolvedAt: null,
        closedAt: null,
        slaBreachStatus: 'OK',
        fieldDecision: String(payload.fieldDecision ?? 'NOT_REQUIRED'),
        workOrderId: null,
        createdByUserId: SUPPORT_USER_ID,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      tickets.unshift(ticket);
      commentsByTicket.set(ticketId, []);
      timelineByTicket.set(ticketId, [
        {
          id: `timeline-${ticketId}-1`,
          ticketId,
          tenantId: 'tenant-assurance-001',
          eventType: 'CREATED',
          payload: { ticketNumber: ticket.ticketNumber, type: ticket.type },
          actorUserId: SUPPORT_USER_ID,
          occurredAt: nowIso(),
        },
      ]);

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(ticket),
      });
      return;
    }

    // MOD10 D4: búsqueda exacta de la orden de ejecución por número.
    if (pathname.endsWith('/assurance/execution-orders/lookup') && method === 'GET') {
      await assertTenantHeader(route);
      const params = new URL(request.url()).searchParams;
      if (params.get('number') !== EXECUTION_ORDER_NUMBER) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Orden no encontrada' }),
        });
        return;
      }
      const linkedTicket = tickets.find((item) => item.executionOrder?.id === EXECUTION_ORDER_ID);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...buildExecutionOrder(),
          linkedTicket: !linkedTicket
            ? 'NONE'
            : linkedTicket.id === params.get('ticketId')
              ? 'THIS'
              : 'OTHER',
        }),
      });
      return;
    }

    const ticketMatch = pathname.match(
      /\/assurance\/tickets\/([^/]+)(?:\/(comments|timeline|status|request-field-service|link-execution-order))?$/,
    );
    if (ticketMatch) {
      const [, ticketId, action] = ticketMatch;
      const ticket = tickets.find((item) => item.id === ticketId);

      if (!ticket) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Ticket no encontrado' }),
        });
        return;
      }

      if (!action && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(ticket),
        });
        return;
      }

      if (action === 'comments' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(commentsByTicket.get(ticketId) ?? []),
        });
        return;
      }

      if (action === 'timeline' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(timelineByTicket.get(ticketId) ?? []),
        });
        return;
      }

      if (action === 'comments' && method === 'POST') {
        const payload = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
        // Como el servidor: isInternal es obligatorio.
        if (typeof payload.isInternal !== 'boolean') {
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({ code: 'VALIDATION_ERROR', message: 'isInternal requerido' }),
          });
          return;
        }
        const nextComment: MockComment = {
          id: `comment-${(commentsByTicket.get(ticketId) ?? []).length + 1}`,
          ticketId,
          tenantId: 'tenant-assurance-001',
          body: String(payload.body),
          isInternal: payload.isInternal,
          authorUserId: SUPPORT_USER_ID,
          createdAt: nowIso(2),
        };
        commentsByTicket.set(ticketId, [...(commentsByTicket.get(ticketId) ?? []), nextComment]);
        appendTimeline(ticketId, 'COMMENT_ADDED', {
          commentId: nextComment.id,
          isInternal: nextComment.isInternal,
        });
        ticket.updatedAt = nowIso(2);

        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(nextComment),
        });
        return;
      }

      if (action === 'status' && method === 'PATCH') {
        const payload = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
        const previousStatus = ticket.status;
        ticket.status = String(payload.status);
        if (ticket.status === 'IN_PROGRESS' && !ticket.firstRespondedAt) {
          ticket.firstRespondedAt = nowIso(3);
        }
        if (ticket.status === 'RESOLVED') {
          ticket.resolvedAt = nowIso(4);
        }
        ticket.updatedAt = nowIso(4);
        appendTimeline(ticketId, 'STATUS_CHANGED', {
          from: previousStatus,
          to: ticket.status,
          notes: typeof payload.notes === 'string' ? payload.notes : null,
        });

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(ticket),
        });
        return;
      }

      if (action === 'request-field-service' && method === 'POST') {
        ticket.status = 'FIELD_SERVICE_REQUESTED';
        ticket.fieldDecision = 'FIELD_SERVICE_REQUIRED';
        ticket.updatedAt = nowIso(5);
        appendTimeline(ticketId, 'FIELD_SERVICE_REQUESTED', {
          notes: JSON.parse(request.postData() ?? '{}').notes ?? null,
        });

        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(ticket),
        });
        return;
      }

      // MOD10 D4: el vínculo envía el identificador de la OTE encontrada; `workOrderId` no cambia.
      if (action === 'link-execution-order' && method === 'POST') {
        await assertTenantHeader(route);
        const payload = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
        expect(payload.executionOrderId).toBe(EXECUTION_ORDER_ID);
        expect(payload).not.toHaveProperty('workOrderId');
        const order = buildExecutionOrder();
        ticket.executionOrder = order;
        ticket.executionOrderCount = 1;
        ticket.updatedAt = nowIso(6);
        appendTimeline(ticketId, 'WORK_ORDER_LINKED', {
          executionOrderId: order.id,
          executionOrderNumber: order.number,
          notes: typeof payload.notes === 'string' ? payload.notes : null,
        });

        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ ...order, outcome: 'LINKED' }),
        });
        return;
      }
    }

    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E2E_UNMOCKED', message: route.request().url() }),
    });
  });
}

test('support can create, comment, escalate to field service and resolve a ticket', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await setupAssuranceMocks(page);
  await seedPortalSession(page);

  // Bandeja §3 B/D2 + H: soporte entra en «Míos», con su id y orden de urgencia en el listado.
  const firstList = page.waitForRequest(
    (request) =>
      request.method() === 'GET' && new URL(request.url()).pathname.endsWith('/assurance/tickets'),
  );
  await page.goto('/dashboard/assurance', { waitUntil: 'domcontentloaded' });
  const firstListParams = new URL((await firstList).url()).searchParams;
  // P2 (§3 J): «Míos» ya no manda `assignedUserId`; pide la cola y el API usa el sub del JWT.
  expect(firstListParams.get('workQueue')).toBe('mine');
  expect(firstListParams.get('assignedUserId')).toBeNull();
  expect(firstListParams.get('order')).toBe('urgency');

  await expect(page.getByRole('heading', { name: 'Mesa de ayuda' })).toBeVisible();
  const queues = page.getByRole('group', { name: 'Colas de trabajo' });
  await expect(queues.getByRole('button', { name: /^Míos/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Nuevo ticket' }).first().click();

  await expect(page.getByRole('heading', { name: 'Crear ticket' })).toBeVisible();
  const subscriberPicker = page.getByRole('combobox', { name: 'Suscriptor' });
  await subscriberPicker.fill('Ada');
  await page.getByRole('option', { name: 'Ada Sintética — Bogotá' }).click();
  await page
    .getByLabel('Asunto', { exact: true })
    .fill('Intermitencia de acceso en sede principal');
  await page.getByLabel('Referencia', { exact: true }).fill('SRV-001');
  await page.getByRole('button', { name: 'Crear ticket' }).click();

  await expect(page.getByText('El ticket TK-20260509-001 fue creado.')).toBeVisible();
  // D2: el ticket nuevo no queda asignado a quien lo crea, así que no está en «Míos»;
  // se pasa a «Todos» (`?queue=all`), que es donde el API real lo devuelve.
  await queues.getByRole('button', { name: /^Todos/ }).click();
  await expect(page).toHaveURL(/[?&]queue=all/);
  await expect(page.getByRole('button', { name: 'TK-20260509-001', exact: true })).toBeVisible();

  // §3 D: la fila entera abre el ticket (clic en el asunto, no en el número).
  await page
    .getByRole('row')
    .filter({ hasText: 'TK-20260509-001' })
    .getByText('Intermitencia de acceso en sede principal', { exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'TK-20260509-001' })).toBeVisible();

  await page.getByRole('tab', { name: 'Comentarios' }).click();
  await page
    .getByLabel('Nuevo comentario')
    .fill('Se valida degradación y se requiere seguimiento.');
  await page.getByRole('button', { name: 'Agregar comentario' }).click();
  await expect(page.getByText('Comentario registrado.')).toBeVisible();
  await expect(page.getByText('Se valida degradación y se requiere seguimiento.')).toBeVisible();

  // MOD10 paso 1 (spec §3 B): Estado vive en la cabecera del panel, sin pestaña «Acciones».
  await page.getByRole('combobox', { name: 'Nuevo estado' }).click();
  await page.getByRole('option', { name: 'En progreso', exact: true }).click();
  await page.getByRole('button', { name: 'Guardar estado' }).click();
  await expect(page.getByText('Estado actualizado.')).toBeVisible();

  // MOD10 lateral en un panel (spec 2026-11-20 §3 A–B): Estado entra al riel «Datos del caso», en su
  // sección «Estado y asignación»; visita y orden siguen en su sección «Visita y orden de trabajo».
  const caseData = page.getByRole('region', { name: 'Datos del caso' });
  await expect(caseData.getByRole('combobox', { name: 'Nuevo estado' })).toHaveCount(1);
  const fieldCard = caseData.getByRole('region', { name: 'Visita y orden de trabajo' });

  // §3 E: «Solicitar visita» despliega su formulario en línea; §4: nota para el equipo de campo.
  await fieldCard.getByRole('button', { name: 'Solicitar visita' }).click();
  await fieldCard
    .getByRole('textbox', { name: 'Nota para el equipo de campo' })
    .fill('Validar potencia en sitio y estado de CPE.');
  await fieldCard.getByRole('button', { name: 'Confirmar solicitud' }).click();
  await expect(page.getByText('Solicitud de visita técnica registrada.')).toBeVisible();

  // §3 L + D4: la orden se busca por número; «Confirmar vínculo» solo aparece con una OTE
  // encontrada y libre, y envía su identificador (ya no se escribe un identificador a mano).
  await fieldCard.getByRole('button', { name: 'Vincular orden de trabajo' }).click();
  await expect(fieldCard.getByRole('button', { name: 'Confirmar vínculo' })).toHaveCount(0);
  await fieldCard
    .getByRole('textbox', { name: 'Orden de trabajo', exact: true })
    .fill(EXECUTION_ORDER_NUMBER);
  await fieldCard.getByRole('button', { name: 'Buscar orden' }).click();
  const foundOrder = fieldCard.getByRole('status', { name: 'Orden encontrada' });
  await expect(foundOrder).toContainText(EXECUTION_ORDER_NUMBER);
  await expect(foundOrder).toContainText('Asignada');
  await fieldCard.getByRole('textbox', { name: 'Nota de vínculo' }).fill('Orden de la visita.');
  await fieldCard.getByRole('button', { name: 'Confirmar vínculo' }).click();
  await expect(page.getByText('Orden de trabajo vinculada al caso.')).toBeVisible();
  // §3 L: tras recargar el detalle, el riel muestra la OTE con su número.
  await expect(fieldCard).toContainText(EXECUTION_ORDER_NUMBER);

  await page.getByRole('combobox', { name: 'Nuevo estado' }).click();
  await page.getByRole('option', { name: 'Resuelto', exact: true }).click();
  // §4: «Nota operativa» → «Nota»; exact para no tomar «Nota de vínculo» ni la del equipo de campo.
  await page
    .getByRole('textbox', { name: 'Nota', exact: true })
    .fill('El caso queda resuelto tras coordinar visita.');
  await page.getByRole('button', { name: 'Guardar estado' }).click();
  await expect(page.getByText('Estado actualizado.')).toBeVisible();

  // §3 F + §4: filtro «Historial» (antes pestaña «Timeline») con su lista nombrada.
  await page.getByRole('tab', { name: 'Historial' }).click();
  const timeline = page.getByRole('list', { name: 'Historial del caso' });
  await expect(timeline.getByText('Ticket creado', { exact: true })).toBeVisible();
  await expect(timeline.getByText('Comentario agregado', { exact: true })).toBeVisible();
  await expect(timeline.getByText('Visita técnica solicitada', { exact: true })).toBeVisible();
  await expect(timeline.getByText('Orden de trabajo vinculada', { exact: true })).toBeVisible();
  // D4: el evento del vínculo nombra la OTE por su número, no por un identificador.
  await expect(
    timeline.getByText(`Orden de trabajo ${EXECUTION_ORDER_NUMBER} vinculada al caso.`, {
      exact: true,
    }),
  ).toBeVisible();

  await page.getByRole('button', { name: /^Cerrar TK-/u }).click();
  // §3 H: con `order=urgency` la primera fila no es necesariamente la del ticket; se busca la
  // fila por su número. Cerrar conserva `?queue=all`. P2 (§3 J, D1): «Todos» es solo activos, así
  // que el resuelto sale de esa cola; sin cola (`?status=RESOLVED`, CA-4) se lista como Resuelto.
  await expect(page).toHaveURL(/[?&]queue=all/);
  await expect(page.getByRole('row').filter({ hasText: 'TK-20260509-001' })).toHaveCount(0);
  await page.goto('/dashboard/assurance?status=RESOLVED', { waitUntil: 'domcontentloaded' });
  const ticketRow = page.getByRole('row').filter({ hasText: 'TK-20260509-001' });
  await expect(ticketRow.getByText('TK-20260509-001', { exact: true })).toBeVisible();
  await expect(ticketRow.getByText('Resuelto', { exact: true })).toBeVisible();
});

test('Soporte CA-11: Anterior/Siguiente recorre la lista de la cola sin cerrar el panel y conserva las columnas', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await setupAssuranceMocks(page);
  await seedPortalSession(page);
  await page.goto('/dashboard/assurance', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Mesa de ayuda' })).toBeVisible();

  for (const subject of ['Recorrido sintético uno', 'Recorrido sintético dos']) {
    await page.getByRole('button', { name: 'Nuevo ticket' }).first().click();
    await expect(page.getByRole('heading', { name: 'Crear ticket' })).toBeVisible();
    await page.getByRole('combobox', { name: 'Suscriptor' }).fill('Ada');
    await page.getByRole('option', { name: 'Ada Sintética — Bogotá' }).click();
    await page.getByLabel('Asunto', { exact: true }).fill(subject);
    await page.getByRole('button', { name: 'Crear ticket' }).click();
    await expect(page.getByText(/El ticket TK-20260509-00\d fue creado\./)).toBeVisible();
  }

  const queues = page.getByRole('group', { name: 'Colas de trabajo' });
  await queues.getByRole('button', { name: /^Todos/ }).click();
  await expect(page).toHaveURL(/[?&]queue=all/);
  const headers = page.getByRole('columnheader');
  const columnsBefore = await headers.allInnerTexts();
  expect(columnsBefore.length).toBeGreaterThan(0);

  const rows = page.getByRole('row').filter({ hasText: /TK-20260509-00\d/ });
  await expect(rows).toHaveCount(2);
  const order = (await rows.allInnerTexts()).map((text) => text.match(/TK-20260509-00\d/)?.[0]);
  await page.getByRole('button', { name: order[0]!, exact: true }).click();

  const dialog = page.getByRole('dialog');
  const nav = dialog.getByRole('navigation', { name: 'Recorrer tickets de la lista' });
  await expect(nav).toContainText('1 de 2');
  await expect(dialog.getByRole('heading', { name: order[0]! })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Anterior' })).toBeDisabled();

  await nav.getByRole('button', { name: 'Siguiente' }).click();
  await expect(nav).toContainText('2 de 2');
  await expect(dialog.getByRole('heading', { name: order[1]! })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
  await expect(page).toHaveURL(/[?&]queue=all/);

  await nav.getByRole('button', { name: 'Anterior' }).click();
  await expect(nav).toContainText('1 de 2');
  await expect(dialog).toBeVisible();
  expect(await headers.allInnerTexts()).toEqual(columnsBefore);
});

test('Soporte §3.16: con el panel del ticket abierto el menú y la cabecera quedan inertes y al cerrarlo el foco vuelve a la fila', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await setupAssuranceMocks(page);
  await seedPortalSession(page);
  await page.goto('/dashboard/assurance', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Mesa de ayuda' })).toBeVisible();

  await page.getByRole('button', { name: 'Nuevo ticket' }).first().click();
  await page.getByRole('combobox', { name: 'Suscriptor' }).fill('Ada');
  await page.getByRole('option', { name: 'Ada Sintética — Bogotá' }).click();
  await page.getByLabel('Asunto', { exact: true }).fill('Inercia del marco');
  await page.getByRole('button', { name: 'Crear ticket' }).click();
  await expect(page.getByText(/El ticket TK-20260509-00\d fue creado\./)).toBeVisible();
  await page
    .getByRole('group', { name: 'Colas de trabajo' })
    .getByRole('button', { name: /^Todos/ })
    .click();

  const rowButton = page.getByRole('button', { name: /^TK-20260509-00\d$/ });
  const sidebar = page.locator('aside#sidebar');
  const header = page.locator('header').first();
  const inertState = () =>
    page.evaluate(() => ({
      sidebar: document.querySelector('aside#sidebar')?.closest('[inert]') !== null,
      header: document.querySelector('header')?.closest('[inert]') !== null,
    }));

  expect(await inertState()).toEqual({ sidebar: false, header: false });
  await rowButton.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  // Inertes: ni enfocables ni accionables (Playwright rechaza el clic en un nodo bajo `inert`).
  await expect(sidebar).toHaveAttribute('inert', '');
  expect(await inertState()).toEqual({ sidebar: true, header: true });
  await expect(
    sidebar.getByRole('link', { name: 'Inicio' }).click({ trial: true, timeout: 1_000 }),
  ).rejects.toThrow();
  await expect(
    header.getByRole('button').first().click({ trial: true, timeout: 1_000 }),
  ).rejects.toThrow();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(await inertState()).toEqual({ sidebar: false, header: false });
  await expect(rowButton).toBeFocused();
});

// Contrato DS v2.42 §3.41.12 (dueño, 2026-12-15: «Respetar la regla»): el panel del ticket (`OperationalSidePeek
// size="xl"`) mide 48 rem (768 px) desde `md` y 56 rem (896 px) desde `lg` (1024 px), para cumplir el CA 4 de
// la spec MOD05 de la ficha (`2026-11-10-mod05-ficha…ux.md:220`). Antes medía 56 rem ya desde `md`.
test('Soporte §3.41.12: el panel del ticket mide 768 px a 1023 px de ventana y 896 px a 1024 px', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1023, height: 900 });
  await setupAssuranceMocks(page);
  await seedPortalSession(page);
  await page.goto('/dashboard/assurance', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Mesa de ayuda' })).toBeVisible();

  await page.getByRole('button', { name: 'Nuevo ticket' }).first().click();
  await page.getByRole('combobox', { name: 'Suscriptor' }).fill('Ada');
  await page.getByRole('option', { name: 'Ada Sintética — Bogotá' }).click();
  await page.getByLabel('Asunto', { exact: true }).fill('Ancho del panel');
  await page.getByRole('button', { name: 'Crear ticket' }).click();
  await expect(page.getByText(/El ticket TK-20260509-00\d fue creado\./)).toBeVisible();
  await page
    .getByRole('group', { name: 'Colas de trabajo' })
    .getByRole('button', { name: /^Todos/ })
    .click();
  await page.getByRole('button', { name: /^TK-20260509-00\d$/ }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const panelWidth = async () => {
    await page.waitForFunction(() => document.getAnimations().length === 0);
    return Math.round((await dialog.boundingBox())!.width);
  };

  expect(await panelWidth(), 'a 1023 px').toBe(768);
  await page.setViewportSize({ width: 1024, height: 900 });
  expect(await panelWidth(), 'a 1024 px').toBe(896);
});

test('Soporte: el número de orden se ve completo al vincular y el comentario conserva su ayuda', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await setupAssuranceMocks(page);
  await seedPortalSession(page);
  await page.goto('/dashboard/assurance', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Nuevo ticket' }).first().click();
  await page.getByRole('combobox', { name: 'Suscriptor' }).fill('Ada');
  await page.getByRole('option', { name: 'Ada Sintética — Bogotá' }).click();
  await page.getByLabel('Asunto', { exact: true }).fill('Vínculo de orden');
  await page.getByRole('button', { name: 'Crear ticket' }).click();
  await expect(page.getByText(/El ticket TK-20260509-00\d fue creado\./)).toBeVisible();
  await page
    .getByRole('group', { name: 'Colas de trabajo' })
    .getByRole('button', { name: /^Todos/ })
    .click();
  await page.getByRole('button', { name: /^TK-20260509-00\d$/ }).click();
  await page.getByRole('combobox', { name: 'Nuevo estado' }).click();
  await page.getByRole('option', { name: 'En progreso', exact: true }).click();
  await page.getByRole('button', { name: 'Guardar estado' }).click();
  await expect(page.getByText('Estado actualizado.')).toBeVisible();

  const expectReadable = async (root: Locator, where: string) => {
    for (const width of [320, 375, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const input = root.getByRole('textbox', { name: 'Orden de trabajo', exact: true });
      if (!(await input.isVisible())) {
        await root.getByRole('button', { name: 'Vincular orden de trabajo' }).click();
      }
      await input.fill(EXECUTION_ORDER_NUMBER);
      await expect
        .poll(() => input.evaluate((el) => el.scrollWidth - el.clientWidth), {
          message: `${where} ${width}: número de orden completo`,
        })
        .toBeLessThanOrEqual(0);

      const spare = await page
        .getByRole('textbox', { name: 'Nuevo comentario' })
        .evaluate((el: HTMLTextAreaElement) => {
          const style = getComputedStyle(el);
          const context = document.createElement('canvas').getContext('2d')!;
          context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          return (
            el.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight) -
            context.measureText(el.placeholder).width
          );
        });
      expect(spare, `${where} ${width}: ayuda del comentario`).toBeGreaterThanOrEqual(0);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };

  await expectReadable(page.getByRole('dialog'), 'cajón');
  await page.getByRole('link', { name: 'Abrir en página' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectReadable(page.getByRole('main'), 'detalle');
});

// El foco de retorno (`layer-stack.ts`, reintento en microtask) vale para cualquier forma de cerrar el
// panel: Escape, la × y «Atrás» del historial (que cierra el panel por la URL, CA-11).
const PEEK_CLOSE_MODES: ReadonlyArray<{
  via: string;
  close: (page: Page, closePeek: Locator) => Promise<void>;
}> = [
  { via: 'Escape', close: (page) => page.keyboard.press('Escape') },
  { via: 'la ×', close: (_page, closePeek) => closePeek.click() },
  { via: '«Atrás» del historial', close: (page) => page.goBack().then(() => undefined) },
];

for (const { via, close } of PEEK_CLOSE_MODES) {
  test(`Soporte §3.16 a 390 px: un panel sobre el cajón del menú abierto toma el foco, deja inerte el cajón y al cerrarlo con ${via} lo devuelve`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await setupAssuranceMocks(page);
    await seedPortalSession(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dashboard/assurance', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Mesa de ayuda' })).toBeVisible();

    await page.getByRole('button', { name: 'Nuevo ticket' }).first().click();
    await page.getByRole('combobox', { name: 'Suscriptor' }).fill('Ada');
    await page.getByRole('option', { name: 'Ada Sintética — Bogotá' }).click();
    await page.getByLabel('Asunto', { exact: true }).fill('Cajón y panel a 390 px');
    await page.getByRole('button', { name: 'Crear ticket' }).click();
    await expect(page.getByText(/El ticket TK-20260509-00\d fue creado\./)).toBeVisible();
    await page
      .getByRole('group', { name: 'Colas de trabajo' })
      .getByRole('button', { name: /^Todos/ })
      .click();

    // Con el cajón abierto lo de atrás es inerte: el único camino a un panel es la URL (la deep link
    // `?ticketId=` reabre el panel con «Adelante»; «Atrás» lo cierra, CA-11).
    await page
      .getByRole('button', { name: /^TK-20260509-00\d$/ })
      .first()
      .click();
    const closePeek = page.getByRole('button', { name: /^Cerrar TK-/u });
    await expect(closePeek).toBeVisible();
    // La URL se escribe tras abrir el panel: sin esperarla, «Atrás» saldría de la pantalla.
    await expect(page).toHaveURL(/[?&]ticketId=/);
    await page.goBack();
    await expect(page).not.toHaveURL(/[?&]ticketId=/);
    await expect(closePeek).toBeHidden();

    const menuButton = page.getByRole('button', { name: 'Abrir menú de navegación' });
    await menuButton.click();
    const drawer = page.getByRole('dialog', { name: 'Navegación principal' });
    await expect(drawer).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(/[?&]ticketId=/);

    // El panel entra encima: toma el foco, el cajón queda abierto debajo pero inerte y oculto al lector.
    await expect(closePeek).toBeFocused();
    const aside = page.locator('aside#sidebar');
    await expect(aside).toHaveAttribute('inert', '');
    await expect(aside).toHaveAttribute('aria-hidden', 'true');
    const insidePeek = () =>
      page.evaluate(() => {
        const active = document.activeElement;
        return !!active?.closest('[role="dialog"]') && !active.closest('#sidebar');
      });
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press('Tab');
      expect(await insidePeek(), `Tab ${i + 1}`).toBe(true);
    }

    // Cierra solo el panel; el cajón vuelve a ser interactivo y conserva el foco dentro.
    await close(page, closePeek);
    await expect(closePeek).toBeHidden();
    await expect(page).not.toHaveURL(/[?&]ticketId=/);
    await expect(aside).not.toHaveAttribute('inert', '');
    await expect(aside).not.toHaveAttribute('aria-hidden', 'true');
    expect(await page.evaluate(() => !!document.activeElement?.closest('#sidebar'))).toBe(true);

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(menuButton).toBeFocused();
  });
}

test('R3: a 390 px la tabla de casos conserva los roles table, row, columnheader y cell', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await setupAssuranceMocks(page);
  await seedPortalSession(page);
  await page.goto('/dashboard/assurance', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Mesa de ayuda' })).toBeVisible();

  await page.getByRole('button', { name: 'Nuevo ticket' }).first().click();
  await expect(page.getByRole('heading', { name: 'Crear ticket' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Suscriptor' }).fill('Ada');
  await page.getByRole('option', { name: 'Ada Sintética — Bogotá' }).click();
  await page.getByLabel('Asunto', { exact: true }).fill('Caso para la tabla móvil');
  await page.getByRole('button', { name: 'Crear ticket' }).click();
  await expect(page.getByText(/El ticket TK-20260509-00\d fue creado\./)).toBeVisible();

  await page
    .getByRole('group', { name: 'Colas de trabajo' })
    .getByRole('button', { name: /^Todos/ })
    .click();
  await expect(page).toHaveURL(/[?&]queue=all/);

  // Bajo `md` la tabla se pinta con `display: block` (CA-8). Chromium y Safari pueden perder la
  // semántica de tabla con ese display: los roles deben estar declarados en los elementos.
  await page.setViewportSize({ width: 390, height: 844 });
  const table = page.getByRole('table', { name: 'Bandeja' });
  await expect(table).toBeAttached();
  await expect(table.getByRole('columnheader').first()).toBeAttached();
  await expect(table.getByRole('row').filter({ hasText: /TK-20260509-00\d/ })).toHaveCount(1);
  await expect(table.getByRole('cell').first()).toBeAttached();

  // `getByRole` lee los roles implícitos del DOM; lo que se pierde con `display: block` es la
  // semántica del árbol de accesibilidad del navegador, así que se consulta ese árbol (CDP).
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const tableNode = nodes.find(
    (node) => node.role?.value === 'table' && node.name?.value === 'Bandeja',
  );
  expect(
    tableNode,
    'la tabla «Bandeja» sigue como `table` en el árbol de accesibilidad',
  ).toBeDefined();
  const roles = new Set<string>();
  const visit = (id: string) => {
    const node = byId.get(id);
    if (!node) return;
    roles.add(String(node.role?.value));
    node.childIds?.forEach(visit);
  };
  tableNode?.childIds?.forEach(visit);
  for (const role of ['row', 'columnheader', 'cell']) {
    expect(roles.has(role), `la tabla de casos conserva el rol ${role} a 390 px`).toBe(true);
  }
});

// ── Tablero de Mesa de ayuda (contrato DS §3.33 y §3.36, v2.61) ──────────────────────────────────
// Cifras coherentes: «Todos» (47) = Abierto 14 + Asignado 11 + En progreso 13 + En espera 9;
// Vencidos 6 = 4 sin resolver + 2 finalizados; Por vencer 9 = 3 de 1.ª respuesta + 6 de solución;
// el último día de `resolvedByDay` es «Resueltos hoy».
const DASHBOARD_QUEUE_TOTALS = {
  mine: 2,
  dueSoon: 9,
  waitingCustomer: 4,
  fieldService: 3,
  unassigned: 5,
  breached: 6,
  all: 47,
} as const;

const DASHBOARD_SUMMARY = {
  openCount: 14,
  assignedCount: 11,
  inProgressCount: 13,
  atRiskCount: 9,
  breachedCount: 6,
  resolvedTodayCount: 17,
  breachedBreakdown: { active: 4, finished: 2 },
  dueSoonBreakdown: { firstResponse: 3, resolution: 6 },
  resolvedByDay: [12, 15, 9, 14, 4, 11, 17].map((count, index) => ({
    date: `2026-12-${18 + index}`,
    count,
  })),
  fieldServicePendingCount: 3,
  byPriority: { CRITICAL: 3, URGENT: 6, HIGH: 10, NORMAL: 23, LOW: 5 },
  byType: {},
  byQueue: {},
  byWorkQueue: DASHBOARD_QUEUE_TOTALS,
};

/**
 * Encima de `setupAssuranceMocks` (la ruta registrada después manda): el resumen del tablero y una
 * bandeja que entrega, por `workQueue`, tantos casos sintéticos como dice su conteo.
 */
async function setupDashboardMocks(
  page: Page,
  summaryFails: { current: boolean },
  summary: object = DASHBOARD_SUMMARY,
) {
  await setupAssuranceMocks(page);
  await seedPortalSession(page);
  const requestedQueues: (string | null)[] = [];

  await page.route(/\/api\/v1\/assurance\/dashboard\/summary$/, async (route) => {
    await assertTenantHeader(route);
    await route.fulfill(
      summaryFails.current
        ? { status: 500, json: { code: 'INTERNAL_ERROR', message: 'Fallo sintético' } }
        : { status: 200, json: summary },
    );
  });

  await page.route(/\/api\/v1\/assurance\/tickets(\?.*)?$/, async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const workQueue = params.get('workQueue') as keyof typeof DASHBOARD_QUEUE_TOTALS | null;
    requestedQueues.push(workQueue);
    const total = workQueue ? DASHBOARD_QUEUE_TOTALS[workQueue] : 0;
    const limit = Number(params.get('limit') ?? 20);
    const data: MockTicket[] = Array.from({ length: Math.min(total, limit) }, (_, index) => ({
      id: `ticket-${workQueue}-${index + 1}`,
      tenantId: 'tenant-assurance-001',
      ticketNumber: `TK-20261224-${String(index + 1).padStart(3, '0')}`,
      type: 'CUSTOMER_INCIDENT',
      status: 'OPEN',
      priority: 'NORMAL',
      source: 'PORTAL',
      subject: `Caso sintético ${index + 1}`,
      description: null,
      requesterType: 'SYSTEM',
      requesterRefId: null,
      subjectType: null,
      subjectRefId: null,
      assignedUserId: null,
      queueName: null,
      slaPolicyId: null,
      slaFirstResponseAt: nowIso(60),
      slaResolveByAt: nowIso(240),
      firstRespondedAt: null,
      resolvedAt: null,
      closedAt: null,
      slaBreachStatus: 'OK',
      fieldDecision: 'NOT_REQUIRED',
      workOrderId: null,
      createdByUserId: SUPPORT_USER_ID,
      createdAt: nowIso(-60),
      updatedAt: nowIso(-30),
    }));
    await route.fulfill({ status: 200, json: { data, total, page: 1, limit } });
  });

  return { requestedQueues };
}

const dashboardCards = (page: Page) =>
  page.getByRole('group', { name: 'Indicadores de Mesa de ayuda' });

const LINKED_CARDS = [
  { sr: 'Ver en la cola Todos:', queue: 'all', chip: 'Todos', total: 47 },
  { sr: 'Ver en la cola Vencidos:', queue: 'breached', chip: 'Vencidos', total: 6 },
  { sr: 'Ver en la cola Por vencer:', queue: 'dueSoon', chip: 'Por vencer', total: 9 },
] as const;

async function expectInboxQueue(page: Page, card: (typeof LINKED_CARDS)[number]) {
  await expect(page).toHaveURL(new RegExp(`/dashboard/assurance\\?queue=${card.queue}$`));
  // El total de la cabecera (la paginación lo repite debajo del listado).
  const header = page
    .locator('header')
    .filter({ has: page.getByRole('heading', { name: 'Mesa de ayuda' }) });
  await expect(header.getByText(`${card.total} tickets`, { exact: true })).toBeVisible();
  const chip = page
    .getByRole('group', { name: 'Colas de trabajo' })
    .getByRole('button', { name: new RegExp(`^${card.chip}\\s*${card.total}$`) });
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
}

test('Tablero: cada tarjeta que enlaza abre la bandeja en su cola con el mismo total', async ({
  page,
}) => {
  const { requestedQueues } = await setupDashboardMocks(page, { current: false });

  for (const card of LINKED_CARDS) {
    await page.goto('/dashboard/assurance/tablero', { waitUntil: 'domcontentloaded' });
    const link = dashboardCards(page).getByRole('link', { name: new RegExp(`^${card.sr}`) });
    await expect(link).toContainText(String(card.total));
    await link.click();
    await expectInboxQueue(page, card);
    expect(requestedQueues.at(-1)).toBe(card.queue);
  }
});

/** Panel «Abiertos»: la tarjeta (tercer `div` por encima de su título de nivel 2). */
const openPanel = (page: Page) =>
  page
    .getByRole('heading', { level: 2, name: 'Abiertos', exact: true })
    .locator('xpath=ancestor::div[3]');

test('Tablero: cada tarjeta dice su línea y su reparto sin leyenda dentro; «Resueltos hoy» no enlaza', async ({
  page,
}) => {
  await setupDashboardMocks(page, { current: false });
  await page.goto('/dashboard/assurance/tablero', { waitUntil: 'domcontentloaded' });
  const cards = dashboardCards(page);

  await expect(cards.getByRole('link')).toHaveCount(3);
  for (const line of [
    '13 en progreso',
    '4 sin resolver',
    '3 de 1.ª respuesta',
    'Desde las 00:00',
  ]) {
    await expect(cards.getByText(line, { exact: true })).toBeVisible();
  }
  for (const name of [
    'Abiertos por estado: Abierto 14, Asignado 11, En progreso 13, En espera 9',
    'Vencidos por situación: Sin resolver 4, Finalizados 2',
    'Por vencer según el plazo: 1.ª respuesta 3, Solución 6',
    'Resueltos en los últimos 7 días: vie 18 12, sáb 19 15, dom 20 9, lun 21 14, mar 22 4, mié 23 11, hoy 17',
  ]) {
    await expect(cards.getByRole('img', { name, exact: true })).toBeVisible();
  }
  // Sin leyenda ni lista de partes dentro de las tarjetas.
  await expect(cards.locator('dl, dt, dd, table')).toHaveCount(0);
  for (const part of ['Asignado', 'En espera', 'Finalizados', 'Solución', 'Hoy']) {
    await expect(cards.getByText(part, { exact: true })).toHaveCount(0);
  }

  const resolved = cards.getByRole('article').filter({ hasText: 'Resueltos hoy' });
  await expect(resolved).toContainText('17');
  await expect(resolved.locator('a, button, [tabindex]')).toHaveCount(0);
});

test('Tablero: el panel «Abiertos» reparte por estado y por prioridad, con la misma suma que la tarjeta', async ({
  page,
}) => {
  await setupDashboardMocks(page, { current: false });
  await page.goto('/dashboard/assurance/tablero', { waitUntil: 'domcontentloaded' });
  const panel = openPanel(page);

  for (const [title, name, rows] of [
    [
      'Por estado',
      'Casos abiertos por estado: Abierto 14, Asignado 11, En progreso 13, En espera 9',
      ['Abierto14', 'Asignado11', 'En progreso13', 'En espera9'],
    ],
    [
      'Por prioridad',
      'Casos abiertos por prioridad: Crítica 3, Urgente 6, Alta 10, Normal 23, Baja 5',
      ['Crítica3', 'Urgente6', 'Alta10', 'Normal23', 'Baja5'],
    ],
  ] as const) {
    await expect(panel.getByRole('heading', { level: 3, name: title })).toBeVisible();
    const bar = panel.getByRole('img', { name, exact: true });
    await expect(bar).toBeVisible();
    // La leyenda es la que va junto a su barra.
    await expect(bar.locator('xpath=following-sibling::dl/div')).toHaveText([...rows]);
  }
});

test('Tablero: en el panel, los estados y las prioridades en cero conservan su fila', async ({
  page,
}) => {
  await setupDashboardMocks(
    page,
    { current: false },
    {
      ...DASHBOARD_SUMMARY,
      openCount: 0,
      assignedCount: 0,
      inProgressCount: 47,
      byPriority: { CRITICAL: 0, URGENT: 0, HIGH: 10, NORMAL: 37, LOW: 0 },
    },
  );
  await page.goto('/dashboard/assurance/tablero', { waitUntil: 'domcontentloaded' });
  const panel = openPanel(page);

  await expect(panel.locator('dl > div')).toHaveText([
    'Abierto0',
    'Asignado0',
    'En progreso47',
    'En espera0',
    'Crítica0',
    'Urgente0',
    'Alta10',
    'Normal37',
    'Baja0',
  ]);
});

test('Tablero: sin casos abiertos el panel lo dice y las tarjetas muestran 0', async ({ page }) => {
  await setupDashboardMocks(
    page,
    { current: false },
    {
      ...DASHBOARD_SUMMARY,
      openCount: 0,
      assignedCount: 0,
      inProgressCount: 0,
      byPriority: { CRITICAL: 0, URGENT: 0, HIGH: 0, NORMAL: 0, LOW: 0 },
      byWorkQueue: { ...DASHBOARD_QUEUE_TOTALS, all: 0 },
    },
  );
  await page.goto('/dashboard/assurance/tablero', { waitUntil: 'domcontentloaded' });

  const panel = openPanel(page);
  await expect(panel.getByText('No hay casos abiertos', { exact: true })).toBeVisible();
  await expect(
    panel.getByText('Cuando los haya, los verás aquí por estado y prioridad.', { exact: true }),
  ).toBeVisible();
  await expect(panel.getByRole('img')).toHaveCount(0);
  await expect(
    dashboardCards(page).getByRole('img', { name: /^Abiertos por estado:/ }),
  ).toHaveAccessibleName('Abiertos por estado: Abierto 0, Asignado 0, En progreso 0, En espera 0');
});

test('Tablero: sin assurance.tickets.read ninguna tarjeta enlaza y las cifras se ven', async ({
  page,
}) => {
  await setupDashboardMocks(page, { current: false });
  await mockEffectivePermissions(page, {
    userId: SUPPORT_USER_ID,
    role: 'SUPPORT',
    effectivePermissions: ['assurance.dashboard.read', 'assurance.tickets.read_assigned'],
  });
  await page.goto('/dashboard/assurance/tablero', { waitUntil: 'domcontentloaded' });
  const cards = dashboardCards(page);

  await expect(cards.getByRole('img')).toHaveCount(4);
  await expect(cards.getByRole('article')).toHaveCount(4);
  await expect(cards.locator('a, button, [tabindex]')).toHaveCount(0);
});

test('Tablero: con teclado las tres tarjetas muestran el foco y Enter abre la cola', async ({
  page,
}) => {
  await setupDashboardMocks(page, { current: false });
  await page.goto('/dashboard/assurance/tablero', { waitUntil: 'domcontentloaded' });
  const links = LINKED_CARDS.map((card) =>
    dashboardCards(page).getByRole('link', { name: new RegExp(`^${card.sr}`) }),
  );
  await expect(links[2]!).toBeVisible();
  const ring = (link: Locator) => link.evaluate((el) => getComputedStyle(el).boxShadow);
  const resting = await ring(links[0]!);

  await page.getByRole('link', { name: 'Ver todos los casos' }).focus();
  for (const link of links) {
    await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
    expect(await link.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
    // El anillo (`ring-2`) es una sombra añadida a la de reposo, con la transición ya terminada.
    await expect.poll(() => ring(link)).not.toBe(resting);
    expect(await ring(link)).toContain('0px 0px 0px 4px');
  }
  // La cuarta tarjeta no es parada: el siguiente Tab sale de la rejilla.
  await page.keyboard.press('Tab');
  expect(
    await dashboardCards(page).evaluate((group) => group.contains(document.activeElement)),
  ).toBe(false);

  await page.keyboard.press('Shift+Tab');
  await expect(links[2]!).toBeFocused();
  await page.keyboard.press('Enter');
  await expectInboxQueue(page, LINKED_CARDS[2]);
});

test('Tablero: con el resumen en error «Volver a cargar» recupera y devuelve el foco a la tarjeta', async ({
  page,
}) => {
  const summaryFails = { current: true };
  await setupDashboardMocks(page, summaryFails);
  await page.goto('/dashboard/assurance/tablero', { waitUntil: 'domcontentloaded' });
  const cards = dashboardCards(page);

  await expect(cards.getByText('Sin dato', { exact: true })).toHaveCount(4);
  await expect(cards.getByRole('link')).toHaveCount(0);
  await expect(cards.getByRole('img')).toHaveCount(0);
  const panel = openPanel(page);
  await expect(panel.getByText('No se pudo cargar la lista', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Volver a cargar', exact: true })).toBeVisible();

  summaryFails.current = false;
  await cards.getByRole('button', { name: 'Volver a cargar Abiertos' }).focus();
  await page.keyboard.press('Enter');
  const open = cards.getByRole('link', { name: /^Ver en la cola Todos:/ });
  await expect(open).toBeFocused();
  await expect(open).toContainText('47');

  // La que no enlaza recibe el foco sin entrar en la tabulación.
  summaryFails.current = true;
  await page.goto('/dashboard/assurance/tablero', { waitUntil: 'domcontentloaded' });
  await expect(cards.getByText('Sin dato', { exact: true })).toHaveCount(4);
  summaryFails.current = false;
  await cards.getByRole('button', { name: 'Volver a cargar Resueltos hoy' }).focus();
  await page.keyboard.press('Enter');
  const resolved = cards.getByRole('article').filter({ hasText: 'Resueltos hoy' });
  await expect(resolved).toContainText('17');
  await expect(resolved).toBeFocused();
  expect(await resolved.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
  await expect
    .poll(() => resolved.evaluate((el) => getComputedStyle(el).boxShadow))
    .toContain('0px 0px 0px 4px');
});

test('Tablero: el «Volver a cargar» del panel recupera tarjetas y panel', async ({ page }) => {
  const summaryFails = { current: true };
  await setupDashboardMocks(page, summaryFails);
  await page.goto('/dashboard/assurance/tablero', { waitUntil: 'domcontentloaded' });
  const panel = openPanel(page);
  await expect(panel.getByText('No se pudo cargar la lista', { exact: true })).toBeVisible();

  summaryFails.current = false;
  await panel.getByRole('button', { name: 'Volver a cargar', exact: true }).click();
  await expect(panel.getByRole('img', { name: /^Casos abiertos por estado:/ })).toBeVisible();
  await expect(dashboardCards(page).getByRole('img')).toHaveCount(4);
  await expect(page.getByText('No se pudo cargar la lista', { exact: true })).toHaveCount(0);
});

test('Tablero: con 1.000 o más, cifras, líneas, nombres y panel llevan separador de miles, como la lista', async ({
  page,
}) => {
  await setupDashboardMocks(
    page,
    { current: false },
    {
      ...DASHBOARD_SUMMARY,
      openCount: 3240,
      assignedCount: 2130,
      inProgressCount: 3350,
      atRiskCount: 1530,
      breachedCount: 2000,
      resolvedTodayCount: 1700,
      resolvedByDay: DASHBOARD_SUMMARY.resolvedByDay.map((day) => ({ ...day, count: 1700 })),
      breachedBreakdown: { active: 1500, finished: 500 },
      dueSoonBreakdown: { firstResponse: 1000, resolution: 530 },
      byPriority: { CRITICAL: 1000, URGENT: 2000, HIGH: 3000, NORMAL: 3348, LOW: 1000 },
      byWorkQueue: { ...DASHBOARD_QUEUE_TOTALS, all: 10348, breached: 2000, dueSoon: 1530 },
    },
  );
  await page.goto('/dashboard/assurance/tablero', { waitUntil: 'domcontentloaded' });
  // La bandeja responde con el total de «Todos» de este resumen.
  await page.route(/\/api\/v1\/assurance\/tickets(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, json: { data: [], total: 10348, page: 1, limit: 20 } }),
  );
  const cards = dashboardCards(page);
  for (const text of [
    '10.348',
    '2.000',
    '1.530',
    '1.700',
    '3.350 en progreso',
    '1.500 sin resolver',
    '1.000 de 1.ª respuesta',
  ]) {
    await expect(cards.getByText(text, { exact: true })).toBeVisible();
  }
  await expect(cards.getByRole('link', { name: /^Ver en la cola Todos:/ })).toHaveAccessibleName(
    /10\.348.*3\.350 en progreso.*Abierto 3\.240, Asignado 2\.130, En progreso 3\.350, En espera 1\.628/,
  );
  await expect(openPanel(page).locator('dl > div')).toHaveText([
    'Abierto3.240',
    'Asignado2.130',
    'En progreso3.350',
    'En espera1.628',
    'Crítica1.000',
    'Urgente2.000',
    'Alta3.000',
    'Normal3.348',
    'Baja1.000',
  ]);
  // El título de la fila lleva su severidad delante, solo para el lector: sin `exact`.
  await expect(page.getByText('2.000 casos con el plazo vencido')).toBeVisible();
  await expect(
    cards.getByRole('img', { name: /^Resueltos en los últimos 7 días/ }),
  ).toHaveAccessibleName(/vie 18 1\.700, .*hoy 1\.700$/);

  // La cabecera de la bandeja dice el mismo total, con el mismo formato.
  await cards.getByRole('link', { name: /^Ver en la cola Todos:/ }).click();
  await expect(page.getByText('10.348 tickets', { exact: true }).first()).toBeVisible();
});

test.describe('Tablero en táctil', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test('con el resumen en error las tarjetas siguen en 122 px y la zona de «Volver a cargar» mide 44 px', async ({
    page,
  }) => {
    await setupDashboardMocks(page, { current: true });
    await page.goto('/dashboard/assurance/tablero', { waitUntil: 'domcontentloaded' });
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    const cards = dashboardCards(page);
    await expect(cards.getByText('Sin dato', { exact: true })).toHaveCount(4);
    expect(
      await cards
        .getByRole('article')
        .evaluateAll((list) => list.map((el) => el.getBoundingClientRect().height)),
    ).toEqual([122, 122, 122, 122]);
    for (const button of await cards.getByRole('button').all()) {
      const hit = await button.evaluate((el) => {
        el.scrollIntoView({ block: 'center' });
        const box = el.getBoundingClientRect();
        const x = box.left + box.width / 2;
        // 9 px por encima y por debajo de la caja visible de 24 px.
        return [box.top - 9, box.bottom + 9].map((y) => document.elementFromPoint(x, y) === el);
      });
      expect(hit, 'zona táctil arriba y abajo').toEqual([true, true]);
    }
  });
});

test('Tablero: a 320 px el panel conserva el nombre completo de cada estado en su título', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await setupDashboardMocks(page, { current: false });
  await page.goto('/dashboard/assurance/tablero', { waitUntil: 'domcontentloaded' });
  const names = openPanel(page).locator('dl dt');
  await expect(names).toHaveCount(9);
  for (const name of await names.all()) {
    await expect(name).toHaveAttribute('title', (await name.textContent()) ?? '');
  }
});
