import { Injectable, Logger } from '@nestjs/common';
import {
  PLATFORM_SEARCH_RATE_SCOPE,
  tenantSearchRateScope,
} from '../../../common/personal-identifier-lookup-limiter';
import { DiscoveryModule, type DiscoveryService } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  UserRole,
  type PortalSearchGroup,
  type PortalSearchGroupType,
  type PortalSearchItem,
} from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import {
  PortalSearchProviderMarker,
  type PortalSearchExecution,
  type PortalSearchProvider,
} from '../ports/portal-search-provider.port';
import { PortalSearchProviderRegistry } from './portal-search-provider.registry';
import { PortalSearchRateLimiter } from './portal-search-rate-limiter.service';
import {
  PORTAL_SEARCH_GROUP_BUDGET_MS,
  PortalSearchService,
  resolvePortalSearchExactMatch,
} from './portal-search.service';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  runInTenantSchema: jest.fn(async (_ds: unknown, _schema: string, fn: (qr: unknown) => unknown) =>
    fn({ manager: {} }),
  ),
}));

const tenant = { tenantId: 'tenant-1', schemaName: 'tenant_one', tenantSlug: 'one' };
const support: JwtPayload = {
  sub: '00000000-0000-4000-8000-0000000000a1',
  email: 'hash',
  role: UserRole.SUPPORT,
  tenantId: tenant.tenantId,
  schemaName: tenant.schemaName,
  jti: 'jti',
  type: 'tenant',
};

const subscriberItem = (id: string, matchedBy: 'document' | 'phone' | null): PortalSearchItem => ({
  type: 'subscriber',
  id,
  title: 'Titular Sintético',
  privacy: 'none',
  status: 'ACTIVE' as never,
  personType: 'NATURAL' as never,
  municipality: null,
  maskedDocument: '••••0001',
  matchedBy,
});
const opportunityItem = (id: string, matchedBy: 'document' | null): PortalSearchItem => ({
  type: 'opportunity',
  id,
  title: 'Prospecto Sintético',
  privacy: 'none',
  status: 'NUEVO_POTENCIAL' as never,
  channel: 'OTRO' as never,
  municipality: null,
  createdAt: '2026-11-30T15:00:00.000Z',
  matchedBy,
});
const ID_A = '00000000-0000-4000-8000-00000000000a';
const ID_B = '00000000-0000-4000-8000-00000000000b';

function provider(overrides: Partial<PortalSearchProvider>): PortalSearchProvider {
  return {
    group: 'subscriber',
    requiredRoles: [UserRole.SUPPORT],
    requiredPermission: AccessPermissionKey.CRM_SUBSCRIBERS_READ,
    identifierKinds: ['document'],
    searchesText: true,
    search: jest.fn(async () => ({ items: [], total: 0, blockedServed: 0 })),
    ...overrides,
  };
}

/** Proveedor gobernado solo por permiso: sin la propiedad `requiredRoles` (ADR-120 ola 1). */
function providerWithoutRoles(): PortalSearchProvider {
  const { requiredRoles: _roles, ...rest } = provider({});
  return rest;
}

function build(providers: PortalSearchProvider[], permissions: AccessPermissionKey[]) {
  const audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
  const service = new PortalSearchService(
    { providers: () => providers } as unknown as PortalSearchProviderRegistry,
    { consume: jest.fn().mockResolvedValue({ allowed: true }) } as never,
    { getEffectivePermissionsForUser: jest.fn().mockResolvedValue(permissions) } as never,
    audit as never,
    {} as never,
  );
  return { service, audit };
}

describe('resolvePortalSearchExactMatch (D4, M1)', () => {
  const group = (items: PortalSearchItem[], total: number): PortalSearchGroup => ({
    type: 'subscriber',
    status: 'ok',
    total,
    items,
  });

  it('marca el único ítem servido que coincide por identificador', () => {
    expect(resolvePortalSearchExactMatch([group([subscriberItem(ID_A, 'document')], 1)])).toEqual({
      type: 'subscriber',
      id: ID_A,
      matchedBy: 'document',
    });
  });

  it('dos coincidencias por identificador → sin salto (CA-22)', () => {
    expect(
      resolvePortalSearchExactMatch([
        group([subscriberItem(ID_A, 'phone'), subscriberItem(ID_B, 'phone')], 2),
      ]),
    ).toBeNull();
  });

  it('si el grupo pudo dejar otra coincidencia sin servir, no hay salto', () => {
    expect(resolvePortalSearchExactMatch([group([subscriberItem(ID_A, 'phone')], 2)])).toBeNull();
    // Con una coincidencia de texto servida después, las de identificador están todas.
    expect(
      resolvePortalSearchExactMatch([
        group([subscriberItem(ID_A, 'phone'), subscriberItem(ID_B, null)], 5),
      ]),
    ).toMatchObject({ id: ID_A });
  });

  it('una coincidencia de texto no es exactMatch', () => {
    expect(resolvePortalSearchExactMatch([group([subscriberItem(ID_A, null)], 1)])).toBeNull();
  });
});

describe('resolvePortalSearchExactMatch con contexto (D4 enmendado, B7 H4)', () => {
  const subscribers = (
    items: PortalSearchItem[],
    status: 'ok' | 'error' = 'ok',
  ): PortalSearchGroup =>
    status === 'ok'
      ? { type: 'subscriber', status, total: items.length, items }
      : { type: 'subscriber', status, total: null, items: [] };
  const opportunities = (
    items: PortalSearchItem[],
    status: 'ok' | 'timeout' = 'ok',
  ): PortalSearchGroup =>
    status === 'ok'
      ? { type: 'opportunity', status, total: items.length, items }
      : { type: 'opportunity', status, total: null, items: [] };
  const personal = {
    personal: true,
    recognizing: new Set<PortalSearchGroupType>(['subscriber', 'opportunity']),
  };

  it('con documento, un suscriptor y su oportunidad no se anulan: salta al suscriptor', () => {
    expect(
      resolvePortalSearchExactMatch(
        [
          subscribers([subscriberItem(ID_A, 'document')]),
          opportunities([opportunityItem(ID_B, 'document')]),
        ],
        personal,
      ),
    ).toEqual({ type: 'subscriber', id: ID_A, matchedBy: 'document' });
  });

  it('con coincidencias de suscriptor decide solo ese grupo; sin ellas, la regla general', () => {
    // Un prospecto que aún no es suscriptor: su oportunidad es la única coincidencia.
    expect(
      resolvePortalSearchExactMatch(
        [subscribers([]), opportunities([opportunityItem(ID_B, 'document')])],
        personal,
      ),
    ).toEqual({ type: 'opportunity', id: ID_B, matchedBy: 'document' });
    // Dos suscriptores con el mismo documento siguen siendo ambiguos aunque haya oportunidad.
    expect(
      resolvePortalSearchExactMatch(
        [
          subscribers([subscriberItem(ID_A, 'document'), subscriberItem(ID_B, 'document')]),
          opportunities([opportunityItem(ID_B, 'document')]),
        ],
        personal,
      ),
    ).toBeNull();
  });

  it('si un grupo que reconoce el identificador quedó en error o timeout, no hay salto', () => {
    const ok = subscribers([subscriberItem(ID_A, 'document')]);
    expect(resolvePortalSearchExactMatch([ok, opportunities([], 'timeout')], personal)).toBeNull();
    expect(
      resolvePortalSearchExactMatch([subscribers([], 'error'), opportunities([])], personal),
    ).toBeNull();
    // Un grupo caído que no reconoce el identificador no bloquea el salto.
    expect(
      resolvePortalSearchExactMatch(
        [ok, { type: 'user', status: 'error', total: null, items: [] }],
        {
          personal: true,
          recognizing: new Set<PortalSearchGroupType>(['subscriber']),
        },
      ),
    ).toMatchObject({ id: ID_A });
  });
});

describe('PortalSearchService', () => {
  const run = <T>(fn: () => Promise<T>) => TenantContext.run(tenant, fn);

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  it('no consulta un grupo sin el rol o sin el permiso del listado canónico', async () => {
    const withoutRole = provider({ requiredRoles: [UserRole.ADMIN] });
    const withoutPermission = provider({
      group: 'user',
      requiredPermission: AccessPermissionKey.USERS_READ,
    });
    const { service } = build(
      [withoutRole, withoutPermission],
      [AccessPermissionKey.CRM_SUBSCRIBERS_READ],
    );

    const result = await run(() => service.search(support, { q: 'Titular', limit: 5 }));

    expect(result.groups).toEqual([]);
    expect(withoutRole.search).not.toHaveBeenCalled();
    expect(withoutPermission.search).not.toHaveBeenCalled();
  });

  // ADR-120 ola 1: un proveedor sin `requiredRoles` lo gobierna solo el permiso, para cualquier categoría.
  it('un proveedor sin roles declarados se consulta con el permiso, sea cual sea la categoría', async () => {
    const byPermission = providerWithoutRoles();
    const { service } = build([byPermission], [AccessPermissionKey.CRM_SUBSCRIBERS_READ]);

    const result = await run(() => service.search(support, { q: 'Titular', limit: 5 }));

    expect(result.groups).toHaveLength(1);
    expect(byPermission.search).toHaveBeenCalledTimes(1);
  });

  it('un proveedor sin roles declarados no se consulta si falta el permiso', async () => {
    const byPermission = providerWithoutRoles();
    const { service } = build([byPermission], []);

    const result = await run(() => service.search(support, { q: 'Titular', limit: 5 }));

    expect(result.groups).toEqual([]);
    expect(byPermission.search).not.toHaveBeenCalled();
  });

  // ADR-120 ola 8 (D-8, H-05): HR con un rol de empresa con `portal.search.use` y los listados de
  // dos grupos recibe esos dos grupos y no el tercero, aunque su categoría no traiga ninguno.
  it('HR con los permisos de dos grupos recibe solo esos grupos', async () => {
    const hr: JwtPayload = { ...support, role: UserRole.HR };
    const byPermission = (
      group: PortalSearchGroupType,
      requiredPermission: AccessPermissionKey,
    ): PortalSearchProvider => {
      const { requiredRoles: _roles, ...rest } = provider({ group, requiredPermission });
      return rest;
    };
    const subscribers = byPermission('subscriber', AccessPermissionKey.CRM_SUBSCRIBERS_READ);
    const opportunities = byPermission('opportunity', AccessPermissionKey.CRM_QUOTES_READ);
    const users = byPermission('user', AccessPermissionKey.USERS_READ);
    const { service } = build(
      [subscribers, opportunities, users],
      [
        AccessPermissionKey.PORTAL_SEARCH_USE,
        AccessPermissionKey.CRM_SUBSCRIBERS_READ,
        AccessPermissionKey.USERS_READ,
      ],
    );

    const result = await run(() => service.search(hr, { q: 'Titular', limit: 5 }));

    expect(result.groups.map((group) => group.type).sort()).toEqual(['subscriber', 'user']);
    expect(opportunities.search).not.toHaveBeenCalled();
  });

  it('no consulta un proveedor que no reconoce la clase de la consulta', async () => {
    const textOnly = provider({ identifierKinds: [], searchesText: true });
    const { service } = build([textOnly], [AccessPermissionKey.CRM_SUBSCRIBERS_READ]);

    const result = await run(() => service.search(support, { q: '10000001', limit: 5 }));

    expect(result).toMatchObject({ queryKind: 'document', groups: [] });
    expect(textOnly.search).not.toHaveBeenCalled();
  });

  it('pasa el presupuesto y el límite al proveedor', async () => {
    const subscribers = provider({});
    const { service } = build([subscribers], [AccessPermissionKey.CRM_SUBSCRIBERS_READ]);

    await run(() => service.search(support, { q: 'Titular', limit: 3 }));

    const [execution] = (subscribers.search as jest.Mock).mock.calls[0] as [PortalSearchExecution];
    expect(execution).toMatchObject({ limit: 3, budgetMs: PORTAL_SEARCH_GROUP_BUDGET_MS });
    expect(execution.actor.permissions.has(AccessPermissionKey.CRM_SUBSCRIBERS_READ)).toBe(true);
  });

  it('un proveedor que no responde en el presupuesto queda en timeout; los demás llegan', async () => {
    jest.useFakeTimers();
    try {
      const hanging = provider({ search: () => new Promise<never>(() => undefined) });
      const users = provider({
        group: 'user',
        requiredRoles: [UserRole.SUPPORT],
        search: jest.fn(async () => ({ items: [], total: 0, blockedServed: 0 })),
      });
      const { service } = build([hanging, users], [AccessPermissionKey.CRM_SUBSCRIBERS_READ]);

      const pending = run(() => service.search(support, { q: 'Titular', limit: 5 }));
      await jest.advanceTimersByTimeAsync(PORTAL_SEARCH_GROUP_BUDGET_MS + 600);
      const result = await pending;

      expect(result.groups).toEqual([
        { type: 'subscriber', status: 'timeout', total: null, items: [] },
        { type: 'user', status: 'ok', total: 0, items: [] },
      ]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('un error o un ítem fuera de contrato dejan el grupo en error, sin datos', async () => {
    const failing = provider({ search: jest.fn().mockRejectedValue(new Error('caída')) });
    const leaking = provider({
      group: 'user',
      search: jest.fn(async () => ({
        items: [{ ...subscriberItem(ID_A, null), type: 'user', email: 'x@example.invalid' }],
        total: 1,
        blockedServed: 0,
      })) as never,
    });
    const { service } = build([failing, leaking], [AccessPermissionKey.CRM_SUBSCRIBERS_READ]);

    const result = await run(() => service.search(support, { q: 'Titular', limit: 5 }));

    expect(result.groups).toEqual([
      { type: 'subscriber', status: 'error', total: null, items: [] },
      { type: 'user', status: 'error', total: null, items: [] },
    ]);
    expect(JSON.stringify(result)).not.toContain('example.invalid');
  });

  it('audita una entrada LIST_ACCESS sin el término', async () => {
    const subscribers = provider({
      search: jest.fn(async () => ({
        items: [subscriberItem(ID_A, 'document')],
        total: 1,
        blockedServed: 0,
      })),
    });
    const { service, audit } = build([subscribers], [AccessPermissionKey.CRM_SUBSCRIBERS_READ]);

    const result = await run(() => service.search(support, { q: '10.000.001', limit: 5 }));

    expect(result.exactMatch).toEqual({ type: 'subscriber', id: ID_A, matchedBy: 'document' });
    const [entry] = audit.logWithin.mock.calls[0] as [Record<string, unknown>];
    expect(entry).toMatchObject({
      action: 'LIST_ACCESS',
      entityType: 'PortalGlobalSearch',
      newValue: {
        identifierKind: 'document',
        exactMatch: true,
        groups: [{ type: 'subscriber', status: 'ok', served: 1 }],
      },
    });
    expect(JSON.stringify(entry)).not.toMatch(/10\.?000\.?001/u);
  });

  it('groups acota la búsqueda a la intersección con lo elegible, sin ampliar el acceso', async () => {
    const subscribers = provider({});
    const users = provider({
      group: 'user',
      requiredPermission: AccessPermissionKey.USERS_READ,
      search: jest.fn(async () => ({ items: [], total: 0, blockedServed: 0 })),
    });
    const { service } = build([subscribers, users], [AccessPermissionKey.CRM_SUBSCRIBERS_READ]);

    // `user` se pide pero el actor no tiene su permiso: no se consulta ni aparece.
    const result = await run(() =>
      service.search(support, { q: 'Titular', limit: 5, groups: ['user'] }),
    );
    expect(result.groups).toEqual([]);
    expect(users.search).not.toHaveBeenCalled();
    expect(subscribers.search).not.toHaveBeenCalled();

    const both = await run(() =>
      service.search(support, { q: 'Titular', limit: 5, groups: ['subscriber', 'user'] }),
    );
    expect(both.groups.map((group) => group.type)).toEqual(['subscriber']);
    expect(subscribers.search).toHaveBeenCalledTimes(1);
  });

  it('consume el límite de uso igual con groups', async () => {
    const consume = jest.fn().mockResolvedValue({ allowed: true });
    const service = new PortalSearchService(
      { providers: () => [provider({})] } as unknown as PortalSearchProviderRegistry,
      { consume } as never,
      { getEffectivePermissionsForUser: jest.fn().mockResolvedValue([]) } as never,
      { logWithin: jest.fn() } as never,
      {} as never,
    );
    await run(() => service.search(support, { q: '10.000.001', limit: 5, groups: ['ticket'] }));
    expect(consume).toHaveBeenCalledWith(
      { kind: 'tenant', tenantId: tenant.tenantId },
      support.sub,
      true,
    );
  });

  it('con documento, si el grupo de oportunidades falla no hay exactMatch', async () => {
    const subscribers = provider({
      identifierKinds: ['document'],
      search: jest.fn(async () => ({
        items: [subscriberItem(ID_A, 'document')],
        total: 1,
        blockedServed: 0,
      })),
    });
    const opportunities = provider({
      group: 'opportunity',
      requiredPermission: AccessPermissionKey.CRM_EXPEDIENTES_READ,
      identifierKinds: ['document'],
      search: jest.fn().mockRejectedValue(new Error('caída')),
    });
    const { service } = build(
      [subscribers, opportunities],
      [AccessPermissionKey.CRM_SUBSCRIBERS_READ, AccessPermissionKey.CRM_EXPEDIENTES_READ],
    );

    const result = await run(() => service.search(support, { q: '10.000.001', limit: 5 }));

    expect(result.groups.map((group) => [group.type, group.status])).toEqual([
      ['subscriber', 'ok'],
      ['opportunity', 'error'],
    ]);
    expect(result.exactMatch).toBeNull();
  });

  it('con documento, un suscriptor y su oportunidad devuelven exactMatch del suscriptor', async () => {
    const subscribers = provider({
      search: jest.fn(async () => ({
        items: [subscriberItem(ID_A, 'document')],
        total: 1,
        blockedServed: 0,
      })),
    });
    const opportunities = provider({
      group: 'opportunity',
      requiredPermission: AccessPermissionKey.CRM_EXPEDIENTES_READ,
      search: jest.fn(async () => ({
        items: [opportunityItem(ID_B, 'document')],
        total: 1,
        blockedServed: 0,
      })),
    });
    const { service } = build(
      [subscribers, opportunities],
      [AccessPermissionKey.CRM_SUBSCRIBERS_READ, AccessPermissionKey.CRM_EXPEDIENTES_READ],
    );

    const result = await run(() => service.search(support, { q: '10.000.001', limit: 5 }));

    expect(result.exactMatch).toEqual({ type: 'subscriber', id: ID_A, matchedBy: 'document' });
  });

  it('con titulares bloqueados servidos, la auditoría anota la marca y el permiso que la habilitó', async () => {
    const served = provider({
      search: jest.fn(async () => ({ items: [], total: 0, blockedServed: 2 })),
    });
    const withPrivacy = build(
      [served],
      [AccessPermissionKey.CRM_SUBSCRIBERS_READ, AccessPermissionKey.PRIVACY_READ],
    );
    await run(() => withPrivacy.service.search(support, { q: 'Titular', limit: 5 }));
    const viaCrm = build(
      [served],
      [AccessPermissionKey.CRM_SUBSCRIBERS_READ, AccessPermissionKey.CRM_BLOCKED_DATA_READ],
    );
    await run(() => viaCrm.service.search(support, { q: 'Titular', limit: 5 }));
    const none = build([provider({})], []);
    await run(() => none.service.search(support, { q: 'Titular', limit: 5 }));

    const newValue = (audit: { logWithin: jest.Mock }) =>
      (audit.logWithin.mock.calls[0] as [{ newValue: Record<string, unknown> }])[0].newValue;
    expect(newValue(withPrivacy.audit)).toMatchObject({
      blockedServed: 2,
      privacyMark: 'DATOS_BLOQUEADOS',
      grantedBy: 'PRIVACY_READ',
    });
    expect(newValue(viaCrm.audit)).toMatchObject({ grantedBy: 'CRM_BLOCKED_DATA_READ' });
    expect(newValue(none.audit)).not.toHaveProperty('privacyMark');
    expect(newValue(none.audit)).not.toHaveProperty('grantedBy');
  });

  it('el aviso del 429 lleva el actor y no el término', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn');
    const service = new PortalSearchService(
      { providers: () => [] } as unknown as PortalSearchProviderRegistry,
      {
        consume: jest
          .fn()
          .mockResolvedValue({ allowed: false, window: 'minute', retryAfterSeconds: 10 }),
      } as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      run(() => service.search(support, { q: '10.000.001', limit: 5 })),
    ).rejects.toMatchObject({ status: 429 });

    const message = String(warn.mock.calls.at(-1)?.[0]);
    expect(message).toContain(`actor=${support.sub}`);
    expect(message).toContain(`tenant=${tenant.tenantId}`);
    expect(message).not.toMatch(/10\.?000\.?001/u);
  });

  it('rechaza un token de plataforma o un contexto de otro tenant', async () => {
    const { service } = build([], []);
    await expect(
      run(() => service.search({ ...support, type: 'platform' }, { q: 'Titular', limit: 5 })),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      run(() => service.search({ ...support, tenantId: 'tenant-2' }, { q: 'Titular', limit: 5 })),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('PortalSearchProviderRegistry (D3, falla cerrado)', () => {
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  it('descarta proveedores sin roles, sin permiso, con rol de plataforma o duplicados', () => {
    const registry = new PortalSearchProviderRegistry({} as DiscoveryService);
    const valid = provider({});
    const registered = registry.register([
      provider({ group: 'user', requiredRoles: [] }),
      provider({ group: 'contract', requiredPermission: undefined as never }),
      provider({ group: 'opportunity', requiredRoles: ['SYSTEM_ADMIN' as UserRole] }),
      provider({ group: 'invoice', requiredPermission: 'no.existe' as AccessPermissionKey }),
      valid,
      provider({}),
      null,
    ]);
    expect(registered).toEqual([valid]);
  });

  it('registra un proveedor sin roles (solo permiso) y descarta el que los declara vacíos', () => {
    const registry = new PortalSearchProviderRegistry({} as DiscoveryService);
    const byPermission = providerWithoutRoles();
    expect(
      registry.register([byPermission, provider({ group: 'user', requiredRoles: [] })]),
    ).toEqual([byPermission]);
  });

  it('descubre los proveedores marcados en cualquier módulo', async () => {
    @PortalSearchProviderMarker()
    @Injectable()
    class MarkedProvider {
      readonly group = 'user';
      readonly requiredRoles = [UserRole.ADMIN];
      readonly requiredPermission = AccessPermissionKey.USERS_READ;
      readonly identifierKinds = [];
      readonly searchesText = true;
      search = jest.fn();
    }
    @Injectable()
    class UnmarkedProvider {}

    const moduleRef = await Test.createTestingModule({
      imports: [DiscoveryModule],
      providers: [MarkedProvider, UnmarkedProvider, PortalSearchProviderRegistry],
    }).compile();
    await moduleRef.init();

    const registry = moduleRef.get(PortalSearchProviderRegistry);
    expect(registry.providers()).toEqual([moduleRef.get(MarkedProvider)]);
    await moduleRef.close();
  });
});

describe('PortalSearchRateLimiter (D1)', () => {
  it.each([
    [[0, 0], { allowed: true }],
    [[1, 12_400], { allowed: false, window: 'minute', retryAfterSeconds: 13 }],
    [[2, 1_800_000], { allowed: false, window: 'hour', retryAfterSeconds: 1800 }],
  ])('traduce la respuesta de Redis %j', async (reply, decision) => {
    const redis = { eval: jest.fn().mockResolvedValue(reply) };
    const limiter = new PortalSearchRateLimiter(redis as never);

    await expect(
      limiter.consume(tenantSearchRateScope('tenant-1'), 'actor-1', true),
    ).resolves.toEqual(decision);
    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String),
      2,
      'portal-search:tenant-1:actor-1:minute',
      'portal-search:tenant-1:actor-1:hour-personal',
      '60000',
      '3600000',
      '30',
      '120',
      '1',
    );
  });

  it('falla cerrado sin Redis', async () => {
    await expect(
      new PortalSearchRateLimiter(undefined).consume(tenantSearchRateScope('t'), 'a', false),
    ).rejects.toMatchObject({ status: 503 });
    const broken = new PortalSearchRateLimiter({
      eval: jest.fn().mockRejectedValue(new Error('caída')),
    } as never);
    await expect(broken.consume(tenantSearchRateScope('t'), 'a', false)).rejects.toMatchObject({
      status: 503,
    });
  });

  it('la consola usa su propio ámbito, aparte de toda empresa (riesgo 259)', async () => {
    const redis = { eval: jest.fn().mockResolvedValue([0, 0]) };

    await new PortalSearchRateLimiter(redis as never).consume(
      PLATFORM_SEARCH_RATE_SCOPE,
      'actor-1',
      true,
    );

    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String),
      2,
      'portal-search:platform:actor-1:minute',
      'portal-search:platform:actor-1:hour-personal',
      '60000',
      '3600000',
      '30',
      '120',
      '1',
    );
  });
});
