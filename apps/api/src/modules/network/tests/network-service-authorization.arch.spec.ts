// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga; se importa vía AppModule.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));
jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    ...jest.requireActual('@iwana/db').TenantContext,
    getOrThrow: jest.fn(),
    get: jest.fn(),
  },
  runInTenantSchema: jest.fn(),
}));

import { ForbiddenException, HttpException } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import { AccessPermissionKey } from '@iwana/shared';
import type { DataSource } from 'typeorm';
import { collectRoutes, type RouteRecord } from '../../access-control/tests/access-route-inventory';
import type { EffectivePermissionScopePort } from '../../access-control/ports/effective-permission-scope.port';
import type { AuditService } from '../../audit/audit.service';
import { NetworkAuthorizationFacade } from '../authorization/network-authorization.facade';
import { IpamService } from '../ipam.service';
import { NetworkCatalogController } from '../network-catalog.controller';
import { NetworkCatalogService } from '../network-catalog.service';
import { NetworkInterfaceCatalogService } from '../network-interface-catalog.service';
import { NetworkProvisioningController } from '../network-provisioning.controller';
import { ServiceProvisioningService } from '../service-provisioning.service';

/**
 * SR2-04 (ADR-120 ola 2): por cada handler con el marcador D-1 se monta el controlador con sus
 * servicios reales, un doble del puerto de permisos que deniega y registra cada consulta, y un
 * espía del `QueryRunner`. Se exige que el puerto se consulte con la clave del marcador (todas con
 * `allOf`, alguna con `anyOf`), que ninguna escritura ni bloqueo ocurra antes de la primera
 * consulta que decide, y que con denegación responda 403 o 404 sin escribir.
 */

const TENANT = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  tenantSlug: 'sr2-04',
  schemaName: 'tenant_sr2_04',
};
const ACTOR = '22222222-2222-4222-8222-222222222222';
const SITE = '33333333-3333-4333-8333-333333333333';
const ROUTER = '44444444-4444-4444-8444-444444444444';
const NETWORK = '55555555-5555-4555-8555-555555555555';
const INTERFACE = '66666666-6666-4666-8666-666666666666';
const ADDRESS = '77777777-7777-4777-8777-777777777777';
const PROVISIONING = '88888888-8888-4888-8888-888888888888';
const ORDER = '99999999-9999-4999-8999-999999999999';
const SUBSCRIBER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PLAN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = new Date('2026-12-02T12:00:00.000Z');

type Event = { kind: 'port'; key: AccessPermissionKey } | { kind: 'write' | 'lock'; what: string };

/** Fila de prueba coherente: router con sede, red y servicio de ese router, todo activo. */
function stubRow(entity: unknown): Record<string, unknown> {
  const name = typeof entity === 'function' ? entity.name : String(entity);
  const base = {
    tenantId: TENANT.tenantId,
    status: 'ACTIVE',
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    createdBy: ACTOR,
    organizationSiteId: SITE,
    routerId: ROUTER,
    ipv4NetworkId: NETWORK,
    interfaceId: INTERFACE,
    executionOrderId: ORDER,
    subscriberId: SUBSCRIBER,
    supportedControlMethods: ['PCQ_ADDRESS_LIST'],
    controlParams: {},
  };
  const ids: Record<string, string> = {
    NetworkRouter: ROUTER,
    Ipv4Network: NETWORK,
    NetworkRouterInterface: INTERFACE,
    NetworkRouterInterfaceIpv4Address: ADDRESS,
    ServiceProvisioning: PROVISIONING,
    NetworkPlanProfile: PLAN,
  };
  return { ...base, id: ids[name] ?? PLAN };
}

function harness() {
  const events: Event[] = [];
  const write = (what: string) => async () => {
    events.push({ kind: 'write', what });
    return {};
  };
  const lockIfAsked = (options: unknown) => {
    const lock = (options as { lock?: unknown } | undefined)?.lock;
    if (lock) events.push({ kind: 'lock', what: 'row lock' });
  };
  const queryBuilder: Record<string, unknown> = {};
  for (const method of [
    'where',
    'andWhere',
    'orWhere',
    'leftJoin',
    'leftJoinAndSelect',
    'innerJoin',
    'select',
    'addSelect',
    'orderBy',
    'addOrderBy',
    'skip',
    'take',
    'limit',
    'offset',
    'setParameters',
  ]) {
    queryBuilder[method] = () => queryBuilder;
  }
  queryBuilder['clone'] = () => queryBuilder;
  queryBuilder['setLock'] = () => {
    events.push({ kind: 'lock', what: 'setLock' });
    return queryBuilder;
  };
  queryBuilder['getCount'] = async () => 0;
  queryBuilder['getMany'] = async () => [];
  queryBuilder['getOne'] = async () => null;
  queryBuilder['getRawMany'] = async () => [];
  queryBuilder['getRawAndEntities'] = async () => ({ entities: [], raw: [] });
  const manager = {
    findOne: async (entity: unknown, options?: unknown) => {
      lockIfAsked(options);
      return stubRow(entity);
    },
    findOneBy: async (entity: unknown) => stubRow(entity),
    find: async (_entity: unknown, options?: unknown) => {
      lockIfAsked(options);
      return [];
    },
    findAndCount: async () => [[], 0],
    count: async () => 0,
    exists: async () => false,
    create: (_entity: unknown, values: Record<string, unknown>) => values,
    save: write('save'),
    insert: write('insert'),
    update: write('update'),
    delete: write('delete'),
    remove: write('remove'),
    upsert: write('upsert'),
    increment: write('increment'),
    createQueryBuilder: () => queryBuilder,
    query: async (sql: string) => {
      if (/advisory|for\s+(no\s+key\s+)?update|for\s+share|lock\s+table/i.test(sql)) {
        events.push({ kind: 'lock', what: sql.slice(0, 60) });
      } else if (/^\s*(insert|update|delete)\b/i.test(sql)) {
        events.push({ kind: 'write', what: sql.slice(0, 60) });
      }
      return [];
    },
  };
  const queryRunner = { manager, query: manager.query };
  (runInTenantSchema as jest.Mock).mockImplementation(
    async (_ds: unknown, _schema: string, work: (qr: unknown) => Promise<unknown>) =>
      work(queryRunner),
  );

  const record = (key: AccessPermissionKey) => events.push({ kind: 'port', key });
  const port = {
    authorizeTenantWide: jest.fn(
      async ({ permissionKey }: { permissionKey: AccessPermissionKey }) => {
        record(permissionKey);
        return false;
      },
    ),
    evaluateSite: jest.fn(async ({ permissionKey }: { permissionKey: AccessPermissionKey }) => {
      record(permissionKey);
      return 'OUT_OF_SCOPE' as const;
    }),
    listAuthorizedSiteScope: jest.fn(
      async ({ permissionKey }: { permissionKey: AccessPermissionKey }) => {
        record(permissionKey);
        throw new ForbiddenException({ code: 'FORBIDDEN' });
      },
    ),
  } as unknown as EffectivePermissionScopePort;

  const dataSource = { manager } as unknown as DataSource;
  const audit = { log: write('audit') } as unknown as AuditService;
  const ipam = new IpamService(dataSource);
  const facade = new NetworkAuthorizationFacade(port);
  const nothing = { findByIds: async () => [], findRouterSummaryById: async () => null };
  const catalog = new NetworkCatalogService(
    dataSource,
    audit,
    nothing as never,
    ipam,
    facade,
    {
      ...nothing,
      listRouterOptions: async () => ({ data: [], meta: {} }),
      findReferenceById: async () => ({ id: SITE, isActive: true }),
    } as never,
    { ...nothing, findActiveById: async () => null } as never,
  );
  const interfaces = new NetworkInterfaceCatalogService(dataSource, audit, ipam, facade);
  const executionOrders = {
    getExecutionReference: async () => ({
      id: ORDER,
      assignedTechnicianId: ACTOR,
      organizationSiteId: SITE,
    }),
    getExecutionSnapshot: async () => ({ id: ORDER, assignedTechnicianId: ACTOR }),
    getExecutionSnapshots: async () => [],
    listInstallationOrders: async () => ({ rows: [], total: 0 }),
    listProvisioningEvidence: async () => [],
  };
  const provisioning = new ServiceProvisioningService(
    dataSource,
    audit,
    ipam,
    executionOrders as never,
    { getForSubscriber: async () => null } as never,
    { getFirstInstalledAtCustomer: async () => null } as never,
    nothing as never,
    facade,
    { apply: async () => null } as never,
    { emit: () => true } as never,
  );
  return {
    events,
    controllers: {
      NetworkCatalogController: new NetworkCatalogController(catalog, interfaces),
      NetworkProvisioningController: new NetworkProvisioningController(provisioning),
    } as Record<string, object>,
  };
}

const PARAM_VALUES: Record<string, string> = {
  id: ROUTER,
  interfaceId: INTERFACE,
  addressId: ADDRESS,
  planId: PLAN,
  subscriberId: SUBSCRIBER,
  executionOrderId: ORDER,
};
const BODY = {
  executionOrderId: ORDER,
  routerId: ROUTER,
  ipv4NetworkId: NETWORK,
  organizationSiteId: SITE,
  version: 1,
  name: 'Fixture',
  managementHost: 'router.fixture.invalid',
  supportedControlMethods: ['PCQ_ADDRESS_LIST'],
  defaultControlMethod: 'PCQ_ADDRESS_LIST',
  cidr: '192.0.2.0/24',
  gateway: '192.0.2.1/24',
  pcqAddressList: 'fixture',
  reason: 'Motivo de prueba suficientemente largo',
  source: { mode: 'MANUAL_CIDR', cidr: '192.0.2.0/24', gateway: '192.0.2.1/24' },
};

/** Argumentos del handler según sus decoradores de parámetro (`@Body`, `@Param`, `@CurrentUser`). */
function handlerArgs(controller: object, handler: string, routeId: string): unknown[] {
  const metadata = (Reflect.getMetadata(ROUTE_ARGS_METADATA, controller.constructor, handler) ??
    {}) as Record<string, { index: number; data?: string }>;
  const args: unknown[] = [];
  for (const [key, { index, data }] of Object.entries(metadata)) {
    if (key.includes('__customRouteArgs__')) {
      args[index] = { sub: ACTOR, type: 'tenant', ...TENANT };
      continue;
    }
    const type = Number(key.split(':')[0]);
    if (type === RouteParamtypes.BODY) args[index] = { ...BODY };
    else if (type === RouteParamtypes.QUERY)
      args[index] = data ? '1' : { page: 1, limit: 20, queue: 'FAILED' };
    else if (type === RouteParamtypes.PARAM) {
      const isNetwork = routeId.includes('/ipv4-networks/:id');
      const isProvisioning = /\/provisioning\/:id\//.test(routeId);
      args[index] =
        data === 'id' && isNetwork
          ? NETWORK
          : data === 'id' && isProvisioning
            ? PROVISIONING
            : (PARAM_VALUES[data ?? ''] ?? ROUTER);
    } else args[index] = undefined;
  }
  return args;
}

interface Outcome {
  events: Event[];
  status: number | null;
}

async function invoke(route: RouteRecord): Promise<Outcome> {
  const { events, controllers } = harness();
  const controller = controllers[route.controller];
  if (!controller) throw new Error(`Controlador sin montaje en la prueba: ${route.controller}`);
  const method = (controller as Record<string, (...args: unknown[]) => Promise<unknown>>)[
    route.handler
  ];
  let status: number | null = null;
  try {
    await method!.apply(controller, handlerArgs(controller, route.handler, route.id));
  } catch (error) {
    status = error instanceof HttpException ? error.getStatus() : -1;
  }
  return { events, status };
}

/**
 * Comprueba una corrida contra la regla SR2-04 y devuelve los incumplimientos. La usa también
 * la prueba que demuestra que el gate falla con un servicio que no consulta la fachada.
 */
function sr204Violations(route: RouteRecord, outcome: Outcome): string[] {
  const marker = route.serviceAuthorized;
  if (!marker) return [`${route.id}: sin marcador`];
  const problems: string[] = [];
  const firstPort = outcome.events.findIndex((event) => event.kind === 'port');
  const consulted = new Set(
    outcome.events.flatMap((event) => (event.kind === 'port' ? [event.key] : [])),
  );
  if (firstPort < 0) problems.push(`${route.id}: no consulta la fachada`);
  const keysOk =
    marker.mode === 'allOf'
      ? marker.keys.every((key) => consulted.has(key))
      : marker.keys.some((key) => consulted.has(key));
  if (firstPort >= 0 && !keysOk) {
    problems.push(
      `${route.id}: consulta ${[...consulted].join(',')} y no ${marker.keys.join(',')}`,
    );
  }
  const before = firstPort < 0 ? outcome.events : outcome.events.slice(0, firstPort);
  const early = before.flatMap((event) =>
    event.kind === 'port' ? [] : [`${event.kind} ${event.what}`],
  );
  if (early.length > 0) problems.push(`${route.id}: ${early.join('; ')} antes de decidir`);
  if (outcome.events.some((event) => event.kind === 'write')) {
    problems.push(`${route.id}: escribe con la denegación`);
  }
  if (outcome.status !== 403 && outcome.status !== 404) {
    problems.push(`${route.id}: responde ${outcome.status ?? 'sin error'} con la denegación`);
  }
  return problems;
}

const marked = collectRoutes().filter((route) => route.serviceAuthorized !== null);

describe('SR2-04: los handlers con el marcador D-1 autorizan en el servicio con la fachada', () => {
  beforeEach(() => {
    (TenantContext.getOrThrow as jest.Mock).mockReturnValue(TENANT);
    (TenantContext.get as jest.Mock).mockReturnValue(TENANT);
  });

  it('hay 35 handlers marcados, todos de red', () => {
    expect(marked).toHaveLength(35);
    expect(new Set(marked.map((route) => route.controller))).toEqual(
      new Set(['NetworkCatalogController', 'NetworkProvisioningController']),
    );
  });

  it.each(marked.map((route) => [route.id, route] as const))(
    '%s consulta su clave antes de escribir o bloquear y, denegado, responde 403 o 404 sin escribir',
    async (_id, route) => {
      expect(sr204Violations(route, await invoke(route))).toEqual([]);
    },
  );

  it('el gate falla con un handler marcado cuyo servicio no llama a la fachada', () => {
    const route = marked[0]!;
    const silent: Outcome = { events: [{ kind: 'write', what: 'save' }], status: 200 };
    expect(sr204Violations(route, silent)).toEqual([
      `${route.id}: no consulta la fachada`,
      `${route.id}: write save antes de decidir`,
      `${route.id}: escribe con la denegación`,
      `${route.id}: responde 200 con la denegación`,
    ]);
  });
});
