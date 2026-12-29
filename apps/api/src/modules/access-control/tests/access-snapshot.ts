import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { TicketsPortalSearchProvider } from '../../assurance/tickets-portal-search.provider';
import { BillingDocumentsPortalSearchProvider } from '../../billing/billing-documents-portal-search.provider';
import { ContractsPortalSearchProvider } from '../../crm/portal-search/contracts-portal-search.provider';
import { OpportunitiesPortalSearchProvider } from '../../crm/portal-search/opportunities-portal-search.provider';
import { SubscribersPortalSearchProvider } from '../../crm/portal-search/subscribers-portal-search.provider';
import { subscriberListFieldsFor } from '../../crm/subscribers/subscriber-projection';
import { SerializedAssetsPortalSearchProvider } from '../../inventory/portal-search/serialized-assets-portal-search.provider';
import {
  portalSearchPermissionKeys,
  type PortalSearchProvider,
} from '../../search/ports/portal-search-provider.port';
import { ExecutionOrdersPortalSearchProvider } from '../../tasks/execution-orders-portal-search.provider';
import { UsersPortalSearchProvider } from '../../users/users-portal-search.provider';
import {
  ADMIN_FULL_ACCESS_PERMISSIONS,
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES,
} from '../access-control.constants';
import {
  resolveReadAccessScope,
  type ReadAccessScope,
} from '../decorators/read-scope-permissions.decorator';
import {
  AUDIENCE_GUARD,
  INTERNAL_TENANT_ROLES,
  PLATFORM_ROLES,
  collectRoutes,
  isAllowedToday,
  isTenantRoute,
  type RouteRecord,
} from './access-route-inventory';
import {
  CRM_SURFACE_NAMES,
  CRM_SURFACE_ROUTES,
  buildCrmSurface,
  type CrmSurfaceName,
  type CrmSurfaceSnapshot,
} from './crm-surface-snapshot';
import {
  SUBSCRIBER_SURFACE_ROUTES,
  buildSubscriberSurface,
  type SubscriberSurfaceSnapshot,
} from './subscriber-surface-snapshot';

/**
 * Foto congelada de acceso (ADR-120 D7.3): ruta × categoría, campos del listado de
 * suscriptores y grupos de la búsqueda del portal, calculados desde el código actual.
 * El fixture versionado la compara contra esta misma función.
 */

/**
 * Categorías de la foto. `WAREHOUSE` es posterior (migración 253) y no tiene «antes» con qué
 * compararse: lo que abre lo fija `warehouse-route-access.spec.ts`.
 */
export const SNAPSHOT_TENANT_ROLES: readonly UserRole[] = INTERNAL_TENANT_ROLES.filter(
  (role) => role !== UserRole.WAREHOUSE,
);

export const SNAPSHOT_ROLES: readonly string[] = [...SNAPSHOT_TENANT_ROLES, ...PLATFORM_ROLES];

export interface RouteSnapshot {
  /** Informativo: no entra en la comparación. */
  source: string;
  roles: string[] | null;
  permissions: string[] | null;
  guards: string[];
  /** Categorías que hoy pasan los guards aplicados. */
  allowed: string[];
  /**
   * Ola 4 (D-1): alcance con que cada categoría permitida pasa la ruta (`ALL`, `ASSIGNED`, `OWN`
   * o la unión), derivado de las claves de su plantilla. Solo en las rutas cuyo servicio filtra
   * por recurso; las de CRM Suscriptores lo resuelven con el puerto de asignación.
   */
  scope?: Record<string, ReadAccessScope>;
}

export interface AccessSnapshot {
  /** Claves de diferencia de la foto que el plan de la ola admite (salida de `diffSnapshots`). */
  admittedDifferences: string[];
  /**
   * Diferencias de acceso admitidas por el plan de la ola, con el motivo por el que se ven o no
   * en la foto. Las de la ola 0 no cambian ninguna ruta × categoría: actúan sobre plantillas,
   * asignaciones o categorías, no sobre metadatos de rutas.
   */
  planDifferences: string[];
  roles: string[];
  subscriberListFields: Record<string, string[] | null>;
  portalSearchGroups: Record<string, string[]>;
  /** Ola 1 B1: campos por superficie y modos de búsqueda del suscriptor, por categoría. */
  subscriberSurfaces: Record<string, SubscriberSurfaceSnapshot>;
  /** Ola 5 B1: campos por superficie y modos de búsqueda de contratos y expedientes, por categoría. */
  crmSurfaces: Record<string, CrmSurfaceSnapshot>;
  routes: Record<string, RouteSnapshot>;
}

export const SNAPSHOT_FIXTURE_PATH = join(__dirname, 'access-route-snapshot.fixture.json');

/**
 * Permisos de la plantilla estándar de cada categoría: la fuente que siembra y resincroniza
 * `listProfiles`. ADMIN usa el acceso completo de `effective-permissions.service.ts`,
 * `ASSIGNABLE ∪ ADMIN_ONLY` desde B2.
 */
function templateKeys(role: string): ReadonlySet<AccessPermissionKey> | null {
  if (role === UserRole.ADMIN) {
    return new Set(ADMIN_FULL_ACCESS_PERMISSIONS);
  }
  const template = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find(
    (candidate) => candidate.baseRoleConstraint === role,
  );
  return template ? new Set(template.permissionKeys) : null;
}

// Mismo montaje que `portal-search-providers.canonical-access.spec.ts`: solo se leen sus
// campos declarativos (`group`, `requiredRoles`, `requiredPermission`).
const config = { getOrThrow: () => 'ab'.repeat(32), get: () => undefined };
function portalSearchProviders(): PortalSearchProvider[] {
  return [
    new SubscribersPortalSearchProvider({} as never, config as never, {} as never),
    new ContractsPortalSearchProvider({} as never, {} as never),
    new OpportunitiesPortalSearchProvider({} as never, config as never, {} as never),
    new TicketsPortalSearchProvider({} as never, {} as never),
    new ExecutionOrdersPortalSearchProvider(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    ),
    new BillingDocumentsPortalSearchProvider({} as never, {} as never, {} as never),
    new SerializedAssetsPortalSearchProvider({} as never, {} as never),
    new UsersPortalSearchProvider({} as never, config as never),
  ];
}

/** Alcance de cada categoría permitida en una ruta cuyo servicio filtra por recurso (ola 4). */
function scopeOf(
  route: RouteRecord,
  allowed: readonly string[],
  templates: ReadonlyMap<string, ReadonlySet<AccessPermissionKey> | null>,
): Record<string, ReadAccessScope> | undefined {
  if (!route.readScope || route.interceptors.includes('SubscriberAssignedScopeInterceptor')) {
    return undefined;
  }
  const readScope = route.readScope;
  return Object.fromEntries(
    allowed.flatMap((role) => {
      const scope = resolveReadAccessScope(templates.get(role) ?? new Set(), readScope);
      return scope ? [[role, scope] as const] : [];
    }),
  );
}

export async function buildAccessSnapshot(
  admittedDifferences: string[] = [],
  planDifferences: string[] = [],
): Promise<AccessSnapshot> {
  const templates = new Map(SNAPSHOT_ROLES.map((role) => [role, templateKeys(role)] as const));

  const routes: Record<string, RouteSnapshot> = {};
  for (const route of collectRoutes().filter(isTenantRoute)) {
    const allowed = SNAPSHOT_ROLES.filter((role) =>
      isAllowedToday(route, role, templates.get(role) ?? null),
    );
    const scope = scopeOf(route, allowed, templates);
    routes[route.id] = {
      source: `${route.controller}.${route.handler}`,
      roles: route.roles ? [...route.roles].sort() : null,
      permissions: route.permissions ? [...route.permissions].sort() : null,
      // El guard de audiencia no entra en la lista: su efecto está en `allowed`, y que `allowed`
      // no cambie prueba que cada declaración es el conjunto exacto de hoy. El gate lo exige.
      guards: route.guards.filter((guard) => guard !== AUDIENCE_GUARD),
      allowed,
      ...(scope ? { scope } : {}),
    };
  }

  const providers = portalSearchProviders();
  const subscriberListFields: AccessSnapshot['subscriberListFields'] = {};
  const portalSearchGroups: AccessSnapshot['portalSearchGroups'] = {};
  for (const role of SNAPSHOT_TENANT_ROLES) {
    // Ola 1 B2: campos del listado por las claves `.list` de la plantilla, no por rol.
    const fields = subscriberListFieldsFor(templates.get(role) ?? new Set());
    subscriberListFields[role] = fields ? [...fields].sort() : null;
    // Un grupo aparece si el rol está en `requiredRoles` (si el proveedor lo declara; suscriptores
    // ya no, ola 1) y su plantilla tiene `requiredPermission`.
    portalSearchGroups[role] = providers
      .filter(
        (provider) =>
          (provider.requiredRoles?.includes(role) ?? true) &&
          portalSearchPermissionKeys(provider).some((key) => templates.get(role)?.has(key)),
      )
      .map((provider) => provider.group)
      .sort();
  }

  const subscriberSurfaces: AccessSnapshot['subscriberSurfaces'] = {};
  const allows = (id: string, role: string) => routes[id]?.allowed.includes(role) === true;
  for (const role of SNAPSHOT_TENANT_ROLES) {
    subscriberSurfaces[role] = await buildSubscriberSurface(
      role,
      [...(templates.get(role) ?? [])],
      {
        list: allows(SUBSCRIBER_SURFACE_ROUTES.list, role),
        search: allows(SUBSCRIBER_SURFACE_ROUTES.search, role),
        record: allows(SUBSCRIBER_SURFACE_ROUTES.record, role),
        record360: allows(SUBSCRIBER_SURFACE_ROUTES.record360, role),
        portalSearch: portalSearchGroups[role]?.includes('subscriber') === true,
      },
    );
  }

  const crmSurfaces: AccessSnapshot['crmSurfaces'] = {};
  for (const role of SNAPSHOT_TENANT_ROLES) {
    crmSurfaces[role] = await buildCrmSurface(role, [...(templates.get(role) ?? [])], {
      routes: new Set(
        (Object.keys(CRM_SURFACE_ROUTES) as Array<keyof typeof CRM_SURFACE_ROUTES>).filter((name) =>
          allows(CRM_SURFACE_ROUTES[name], role),
        ),
      ),
      contractSearch: portalSearchGroups[role]?.includes('contract') === true,
      opportunitySearch: portalSearchGroups[role]?.includes('opportunity') === true,
    });
  }

  return {
    admittedDifferences,
    planDifferences,
    roles: [...SNAPSHOT_ROLES],
    subscriberListFields,
    portalSearchGroups,
    subscriberSurfaces,
    crmSurfaces,
    routes,
  };
}

/** Una línea por ruta: el diff del fixture se lee ruta a ruta. */
export function serializeSnapshot(snapshot: AccessSnapshot): string {
  // Una línea por categoría y superficie.
  const surfaceLines = Object.entries(snapshot.subscriberSurfaces).map(
    ([role, surface]) =>
      `    ${JSON.stringify(role)}: {\n${Object.entries(surface)
        .map(([name, fields]) => `      ${JSON.stringify(name)}: ${JSON.stringify(fields)}`)
        .join(',\n')}\n    }`,
  );
  const crmSurfaceLines = Object.entries(snapshot.crmSurfaces ?? {}).map(
    ([role, surface]) =>
      `    ${JSON.stringify(role)}: {\n${Object.entries(surface)
        .map(([name, fields]) => `      ${JSON.stringify(name)}: ${JSON.stringify(fields)}`)
        .join(',\n')}\n    }`,
  );
  const routeLines = Object.entries(snapshot.routes).map(
    ([id, value]) => `    ${JSON.stringify(id)}: ${JSON.stringify(value)}`,
  );
  return [
    '{',
    `  "admittedDifferences": ${JSON.stringify(snapshot.admittedDifferences, null, 2).replace(/\n/g, '\n  ')},`,
    `  "planDifferences": ${JSON.stringify(snapshot.planDifferences, null, 2).replace(/\n/g, '\n  ')},`,
    `  "roles": ${JSON.stringify(snapshot.roles)},`,
    `  "subscriberListFields": ${JSON.stringify(snapshot.subscriberListFields, null, 2).replace(/\n/g, '\n  ')},`,
    `  "portalSearchGroups": ${JSON.stringify(snapshot.portalSearchGroups, null, 2).replace(/\n/g, '\n  ')},`,
    '  "subscriberSurfaces": {',
    surfaceLines.join(',\n'),
    '  },',
    '  "crmSurfaces": {',
    crmSurfaceLines.join(',\n'),
    '  },',
    '  "routes": {',
    routeLines.join(',\n'),
    '  }',
    '}',
    '',
  ].join('\n');
}

export function readSnapshotFixture(): AccessSnapshot {
  return JSON.parse(readFileSync(SNAPSHOT_FIXTURE_PATH, 'utf8')) as AccessSnapshot;
}

export function writeSnapshotFixture(snapshot: AccessSnapshot): void {
  writeFileSync(SNAPSHOT_FIXTURE_PATH, serializeSnapshot(snapshot));
}

const SUBSCRIBER_SURFACE_NAMES: ReadonlyArray<keyof SubscriberSurfaceSnapshot> = [
  'list',
  'searchText',
  'searchExact',
  'record',
  'record360',
  'portalSearch',
  'searchModes',
];

const sameList = (a: readonly string[] | null, b: readonly string[] | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Diferencias de una superficie campo a campo (`:: -campo`, `:: +campo`), o `:: opened` /
 * `:: closed` si la ruta pasa a admitir o deja de admitir la categoría. Así una diferencia
 * admitida no tapa otro campo de la misma superficie.
 */
function surfaceFieldDiffs(
  prefix: string,
  was: readonly string[] | null,
  now: readonly string[] | null,
): string[] {
  if (sameList(was, now)) return [];
  if (was === null || now === null) return [`${prefix} :: ${now === null ? 'closed' : 'opened'}`];
  return [
    ...was.filter((field) => !now.includes(field)).map((field) => `${prefix} :: -${field}`),
    ...now.filter((field) => !was.includes(field)).map((field) => `${prefix} :: +${field}`),
  ];
}

/** Claves de cada diferencia entre dos fotos, ordenadas. */
export function diffSnapshots(before: AccessSnapshot, after: AccessSnapshot): string[] {
  const diffs: string[] = [];

  for (const id of new Set([...Object.keys(before.routes), ...Object.keys(after.routes)])) {
    const was = before.routes[id];
    const now = after.routes[id];
    if (!was || !now) {
      diffs.push(`route ${id} :: ${was ? 'removed' : 'added'}`);
      continue;
    }
    for (const role of before.roles) {
      if (was.allowed.includes(role) !== now.allowed.includes(role)) {
        diffs.push(
          `route ${id} :: allowed[${role}] ${now.allowed.includes(role) ? 'gained' : 'lost'}`,
        );
      }
    }
    if (!sameList(was.roles, now.roles)) diffs.push(`route ${id} :: @Roles`);
    if (!sameList(was.permissions, now.permissions)) diffs.push(`route ${id} :: @Permissions`);
    if (!sameList(was.guards, now.guards)) diffs.push(`route ${id} :: guards`);
    // Ola 4: alcance por categoría; sin él en ambas fotos no hay diferencia.
    if (JSON.stringify(was.scope ?? null) !== JSON.stringify(now.scope ?? null)) {
      diffs.push(`route ${id} :: scope`);
    }
  }

  for (const role of SNAPSHOT_TENANT_ROLES) {
    if (
      !sameList(before.subscriberListFields[role] ?? null, after.subscriberListFields[role] ?? null)
    ) {
      diffs.push(`subscriberListFields[${role}]`);
    }
    if (!sameList(before.portalSearchGroups[role] ?? [], after.portalSearchGroups[role] ?? [])) {
      diffs.push(`portalSearchGroups[${role}]`);
    }
    const wasSurface = before.subscriberSurfaces?.[role];
    const nowSurface = after.subscriberSurfaces?.[role];
    for (const name of SUBSCRIBER_SURFACE_NAMES) {
      diffs.push(
        ...surfaceFieldDiffs(
          `subscriberSurfaces[${role}].${name}`,
          wasSurface?.[name] ?? null,
          nowSurface?.[name] ?? null,
        ),
      );
    }
  }

  for (const role of SNAPSHOT_TENANT_ROLES) {
    const wasCrm = before.crmSurfaces?.[role];
    const nowCrm = after.crmSurfaces?.[role];
    for (const name of CRM_SURFACE_NAMES) {
      diffs.push(
        ...surfaceFieldDiffs(
          `crmSurfaces[${role}].${name}`,
          wasCrm?.[name as CrmSurfaceName] ?? null,
          nowCrm?.[name as CrmSurfaceName] ?? null,
        ),
      );
    }
    diffs.push(
      ...surfaceFieldDiffs(
        `crmSurfaces[${role}].searchModes`,
        wasCrm?.searchModes ?? [],
        nowCrm?.searchModes ?? [],
      ),
    );
  }

  if (!sameList(before.roles, after.roles)) diffs.push('roles');
  return diffs.sort();
}
