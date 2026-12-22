/**
 * Mocks y datos sintéticos de las pruebas de Red como página (ola 4 de adopción de flujos). HTTP simulado;
 * direcciones RFC 5737, sin PII.
 */
import type { Page, Route } from '@playwright/test';
import type {
  CatalogMetaDto,
  ExecutionOrderDetail,
  Ipv4NetworkExtendedDto,
  Page as ContractPage,
  ProvisioningInboxRowDto,
  ProvisioningMetaDto,
  ProvisioningOrderContextDto,
  RouterDetailDto,
  RouterListDto,
  ServiceProvisioningDto,
} from '@iwana/shared';
import { seedPortalSession } from './portal-session';

export const TENANT_SLUG = 'tenant-red-paginas-e2e';
export const USER_ID = 'user-red-paginas-e2e';
export const ROUTER_ID = 'router-red-paginas-e2e';
export const NETWORK_ID = 'network-red-paginas-e2e';
export const ORDER_ID = 'order-red-paginas-e2e';
export const SERVICE_ID = 'service-red-paginas-e2e';
export const NOW = '2026-12-16T12:00:00.000Z';
export const NEW_NETWORK_NAME = '192.0.2.0/24';
export const QUEUE_URL = '/dashboard/network/provisioning?queue=CLOSED_UNPROVISIONED&page=1';

export const ADMIN_PERMISSIONS = [
  'portal.search.use',
  'network.catalog.read',
  'network.catalog.manage',
  'network.provisioning.read',
  'network.provisioning.execute',
  'network.provisioning.certify',
  'network.provisioning.regularize',
  'operations.execution_orders.read',
];

export const syntheticToken = () => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ exp: 4_102_444_800 })).toString('base64url');
  return `${header}.${payload}.synthetic-signature`;
};

export const router: RouterListDto = {
  id: ROUTER_ID,
  name: 'Router de pruebas de red',
  managementHost: '198.51.100.12',
  lanInterface: 'bridge-clientes',
  supportedControlMethods: ['SIMPLE_QUEUE_STATIC_IP'],
  organizationSiteId: null,
  commercialNodeId: null,
  status: 'ACTIVE',
  notes: null,
  networkCount: 1,
  interfaceCount: 0,
  legacyLanInterfaceId: null,
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
};
const routerDetail: RouterDetailDto = { ...router, organizationSite: null, commercialNode: null };

export const baseNetwork: Ipv4NetworkExtendedDto = {
  id: NETWORK_ID,
  routerId: ROUTER_ID,
  routerName: router.name,
  name: 'Red de clientes de prueba',
  cidr: '198.51.100.0/24',
  gateway: '198.51.100.1',
  assignableFrom: '198.51.100.2',
  assignableTo: '198.51.100.253',
  excludedIps: [],
  interfaceId: null,
  interface: null,
  reservationAvailability: { available: true, reason: null },
  defaultControlMethod: 'SIMPLE_QUEUE_STATIC_IP',
  status: 'ACTIVE',
  occupancy: { total: 252, reserved: 0, active: 0, free: 252 },
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
};

export const closedRow: ProvisioningInboxRowDto = {
  queue: 'CLOSED_UNPROVISIONED',
  executionOrderId: ORDER_ID,
  executionOrderNumber: 'OT-RED-PAGINAS',
  executionOrderStatus: 'COMPLETED',
  subscriberId: 'subscriber-red-paginas-e2e',
  subscriberDisplayLabel: 'Cuenta sintética de red',
  assignedTechnician: { id: 'technician-red-paginas-e2e', name: 'Técnica de prueba' },
  serviceProvisioningId: null,
  provisioningStatus: null,
  ip: null,
  failureReason: 'CLOSED_WITHOUT_CERTIFICATION',
  commercialActivation: null,
  closedAt: NOW,
  updatedAt: NOW,
};

export const orderContext: ProvisioningOrderContextDto = {
  executionOrder: {
    id: ORDER_ID,
    executionOrderNumber: 'OT-RED-PAGINAS',
    status: 'COMPLETED',
    workType: 'INSTALLATION',
    assignedTechnician: { id: 'technician-red-paginas-e2e', name: 'Técnica de prueba' },
    canCertify: false,
  },
  subscriber: { id: 'subscriber-red-paginas-e2e', displayLabel: 'Cuenta sintética de red' },
  plan: null,
  contracts: [],
  cpe: null,
  evidences: [],
  provisioning: null,
  suggestedQueueName: 'cola-red-paginas',
};

export const regularizedService: ServiceProvisioningDto = {
  id: SERVICE_ID,
  status: 'ACTIVE',
  origin: 'REGULARIZED',
  executionOrderId: ORDER_ID,
  executionOrderNumber: 'OT-RED-PAGINAS',
  subscriberId: 'subscriber-red-paginas-e2e',
  contractId: null,
  router: { id: ROUTER_ID, name: router.name },
  network: { id: NETWORK_ID, name: baseNetwork.name, cidr: baseNetwork.cidr },
  ip: '198.51.100.10',
  controlMethod: 'SIMPLE_QUEUE_STATIC_IP',
  controlParams: { method: 'SIMPLE_QUEUE_STATIC_IP', queueName: 'cola-red-paginas' },
  plan: null,
  cpe: null,
  reservedBy: { id: USER_ID, name: 'Operadora de pruebas' },
  reservedAt: NOW,
  certifiedBy: null,
  certifiedAt: null,
  certificationEvidenceId: null,
  regularizedBy: { id: USER_ID, name: 'Operadora de pruebas' },
  regularizedAt: NOW,
  regularizationReason: 'Instalación cerrada sin aprovisionar.',
  activatedAt: NOW,
  releasedBy: null,
  releasedAt: null,
  releaseReason: null,
  failureReason: null,
  commercialActivation: { status: 'NOT_APPLICABLE', detail: null },
  routerInstruction: {
    mode: 'MANUAL',
    steps: ['Agrega la cola cola-red-paginas en el router.', 'Asigna la dirección 198.51.100.10.'],
  },
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
};

export const executionOrderDetail: ExecutionOrderDetail = {
  id: ORDER_ID,
  number: 'OT-RED-PAGINAS',
  version: 1,
  status: 'IN_PROGRESS',
  annulled: false,
  workType: 'INSTALLATION',
  template: null,
  schedule: { eventId: null, window: null },
  assignee: {
    type: 'TECHNICIAN',
    id: 'technician-red-paginas-e2e',
    displayLabel: 'Técnica de prueba',
  },
  site: { id: 'site-red-paginas-e2e', label: 'Sede de pruebas' },
  completion: { progress: 0, completed: 0, total: 0 },
  syncState: 'IN_SYNC',
  inventoryReconciliation: 'NOT_REQUIRED',
  allowedActions: [],
  createdAt: NOW,
  updatedAt: NOW,
};

export const pageOf = <T>(data: T[]): ContractPage<T> => ({
  data,
  meta: {
    nextCursor: null,
    total: data.length,
    totalIsEstimate: false,
    page: 1,
    limit: 100,
    totalPages: data.length > 0 ? 1 : 0,
    hasMore: false,
    mode: 'page',
    capabilities: { randomAccess: true, sortableFields: [] },
    sort: null,
  },
});

export interface MockOptions {
  permissions?: string[];
  /** Retiene la respuesta de «regularizar» hasta `state.releaseRegularize()`. */
  holdRegularize?: boolean;
  /** Servicio técnico de la orden en la consola de la OT (null: sin reserva). */
  provisioning?: ServiceProvisioningDto | null;
}

export interface MockState {
  created: Record<string, unknown>[];
  patched: Record<string, unknown>[];
  regularized: Record<string, unknown>[];
  logouts: number;
  searches: number;
  unhandled: string[];
  releaseRegularize: () => void;
}

export async function installMocks(page: Page, options: MockOptions = {}): Promise<MockState> {
  const permissions = options.permissions ?? ADMIN_PERMISSIONS;
  const networks: Ipv4NetworkExtendedDto[] = [baseNetwork];
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const state: MockState = {
    created: [],
    patched: [],
    regularized: [],
    logouts: 0,
    searches: 0,
    unhandled: [],
    releaseRegularize: () => release(),
  };
  if (!options.holdRegularize) release();

  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const method = request.method();
    const url = new URL(request.url());
    const pathname = url.pathname.replace(/\/$/u, '');
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (pathname.endsWith('/tenants/public-branding')) {
      return json({
        data: {
          displayName: 'Empresa de pruebas',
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
    }
    if (pathname.endsWith('/tenants/me/summary')) {
      return json({ data: { id: 'tenant-red-paginas', slug: TENANT_SLUG, status: 'ACTIVE' } });
    }
    if (pathname.endsWith('/tenants/me')) {
      return json({
        data: { id: 'tenant-red-paginas', name: 'Empresa de pruebas', slug: TENANT_SLUG },
      });
    }
    if (pathname.endsWith('/auth/me')) {
      return json({
        data: {
          sub: USER_ID,
          email: 'hash-user-red-paginas',
          role: 'ADMIN',
          tenantId: 'tenant-red-paginas',
          schemaName: 'tenant_red_paginas',
          jti: 'jti-red-paginas',
          type: 'tenant',
          passwordResetRequired: false,
        },
      });
    }
    if (/\/users\/[^/]+$/u.test(pathname) && method === 'GET') {
      return json({
        data: {
          id: USER_ID,
          email: 'hash-user-red-paginas',
          role: 'ADMIN',
          status: 'ACTIVE',
          firstName: 'Operadora',
          lastName: 'Prueba',
          phone: null,
          mfaEnabled: false,
          emailVerified: true,
          createdAt: NOW,
        },
      });
    }
    if (pathname.endsWith('/access-control/me/effective-permissions')) {
      return json({
        data: {
          userId: USER_ID,
          role: 'ADMIN',
          effectivePermissions: permissions,
          recoveryPermissions: [],
          profileSources: [],
        },
      });
    }
    if (pathname.endsWith('/notifications')) {
      return json({ data: [], meta: { nextCursor: null, total: 0 } });
    }
    if (pathname.endsWith('/dashboard/summary')) {
      return json({ data: { activeSubscribers: 0, pendingInstallations: 0, alerts: [] } });
    }
    if (pathname.endsWith('/configuration/settings-sections')) return json({ data: [] });
    if (pathname.endsWith('/auth/refresh') && method === 'POST') {
      return json({ data: { accessToken: syntheticToken() } });
    }
    if (pathname.endsWith('/auth/logout') && method === 'POST') {
      state.logouts += 1;
      return json({});
    }
    if (pathname.endsWith('/portal/search') && method === 'POST') {
      state.searches += 1;
      const body = request.postDataJSON() as { q?: string };
      return json({
        data: { q: body.q ?? '', queryKind: 'text', exactMatch: null, groups: [] },
      });
    }

    if (pathname === '/api/v1/network/routers' && method === 'GET') {
      return json(pageOf([router]));
    }
    if (pathname === `/api/v1/network/routers/${ROUTER_ID}` && method === 'GET') {
      return json(routerDetail);
    }
    if (pathname === `/api/v1/network/routers/${ROUTER_ID}/interfaces` && method === 'GET') {
      return json(pageOf([]));
    }
    if (pathname === `/api/v1/network/routers/${ROUTER_ID}/ipv4-networks` && method === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      state.created.push(body);
      const source = body['source'] as { cidr?: string; gateway?: string } | undefined;
      networks.push({
        ...baseNetwork,
        id: `${NETWORK_ID}-nueva`,
        name: (body['name'] as string | undefined) ?? source?.cidr ?? NEW_NETWORK_NAME,
        cidr: source?.cidr ?? NEW_NETWORK_NAME,
        gateway: source?.gateway ?? '192.0.2.1',
      });
      return json(networks[networks.length - 1], 201);
    }
    if (pathname === `/api/v1/network/ipv4-networks/${NETWORK_ID}` && method === 'PATCH') {
      const body = request.postDataJSON() as Record<string, unknown>;
      state.patched.push(body);
      return json({ ...baseNetwork, ...body, version: baseNetwork.version + 1 });
    }
    if (pathname === '/api/v1/network/ipv4-networks' && method === 'GET') {
      const routerFilter = url.searchParams.get('routerId');
      return json(
        pageOf(networks.filter((item) => !routerFilter || item.routerId === routerFilter)),
      );
    }
    if (pathname === '/api/v1/network/catalog-meta' && method === 'GET') {
      const meta: CatalogMetaDto = { ipProtection: 'PENDING' };
      return json(meta);
    }
    if (pathname === '/api/v1/network/provisioning/meta' && method === 'GET') {
      const meta: ProvisioningMetaDto = { reservationsPaused: false };
      return json(meta);
    }
    if (pathname === '/api/v1/network/settings' && method === 'GET') {
      return json({ enforceProvisioningOnInstallClose: true, updatedAt: NOW, updatedBy: null });
    }
    if (pathname === '/api/v1/network/provisioning/inbox' && method === 'GET') {
      const closed = url.searchParams.get('queue') === 'CLOSED_UNPROVISIONED';
      return json(pageOf(closed && state.regularized.length === 0 ? [closedRow] : []));
    }
    if (
      pathname === `/api/v1/network/provisioning/orders/${ORDER_ID}/context` &&
      method === 'GET'
    ) {
      // La consola de la orden pinta «Servicio técnico» con la orden en curso; la regularización, con la cerrada.
      return json({
        ...orderContext,
        executionOrder: {
          ...orderContext.executionOrder,
          status: options.provisioning ? 'IN_PROGRESS' : 'COMPLETED',
        },
        provisioning: options.provisioning ?? null,
      });
    }
    if (pathname === '/api/v1/network/provisioning/regularize' && method === 'POST') {
      state.regularized.push(request.postDataJSON() as Record<string, unknown>);
      await gate;
      return json(regularizedService, 201);
    }
    if (pathname === `/api/v1/tasks/execution-orders/${ORDER_ID}` && method === 'GET') {
      return json(executionOrderDetail);
    }
    if (pathname.startsWith('/api/v1/tasks/execution-orders') && method === 'GET') {
      return json(pageOf([]));
    }
    if (pathname === '/api/v1/organization/sites' && method === 'GET') return json(pageOf([]));
    if (
      ['/api/v1/inventory/items', '/api/v1/inventory/locations'].includes(pathname) &&
      method === 'GET'
    ) {
      return json(pageOf([]));
    }
    if (pathname === '/api/v1/inventory/custody' && method === 'GET') {
      return json({ location: null, assets: pageOf([]), balances: pageOf([]) });
    }

    if (pathname.startsWith('/api/v1/network/')) state.unhandled.push(`${method} ${pathname}`);
    return json({ code: 'E2E_UNMOCKED', message: pathname }, 404);
  });

  await seedPortalSession(page, { token: syntheticToken(), tenantSlug: TENANT_SLUG });
  return state;
}
