import { RequestMethod, type Type } from '@nestjs/common';
import {
  GUARDS_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { AccessPermissionKey, UserRole, isPlatformOnlyRole } from '@iwana/shared';
import { AppModule } from '../../../app.module';
import { AUDIENCE_KEY, type RouteAudience } from '../../auth/decorators/audience.decorator';
import { IS_PUBLIC_KEY } from '../../auth/decorators/public.decorator';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { ANY_OF_PERMISSIONS_KEY } from '../decorators/any-of-permissions.decorator';
import {
  READ_SCOPE_PERMISSIONS_KEY,
  readScopeKeys,
  type ReadScopePermissionsInput,
} from '../decorators/read-scope-permissions.decorator';
import {
  SITE_SCOPED_PERMISSIONS_KEY,
  type SiteScopeInput,
} from '../decorators/site-scoped-permissions.decorator';
import {
  SERVICE_AUTHORIZED_PERMISSIONS_KEY,
  type ServiceAuthorizedPermissionsInput,
} from '../../network/authorization/service-authorized-permissions.decorator';

/**
 * Inventario de rutas por metadatos de NestJS, sin levantar el sistema (ADR-120 D7.3).
 * Lo comparten la foto congelada y el gate de autoridad por permiso.
 */

export interface RouteRecord {
  /** `METHOD /ruta` sin el prefijo global `api/v1`. */
  id: string;
  controller: string;
  handler: string;
  /** `@Roles` efectivo (el del handler pisa al de la clase, como `getAllAndOverride`). */
  roles: string[] | null;
  /** `@Permissions` efectivo, con la misma regla. */
  permissions: string[] | null;
  /** `@ReadScopePermissions` efectivo: basta una de sus claves (SR-03, D-1 de la ola 4). */
  readScope: ReadScopePermissionsInput | null;
  /** `@AnyOfPermissions` efectivo: basta una de las claves de `permissions`, sin alcance. */
  anyOf: boolean;
  /** `@SiteScopedPermissions` efectivo (ADR-120 D4); la foto congelada no lo incluye. */
  siteScope: SiteScopeInput | null;
  /** Marcador D-1 de la ola 2: el servicio autoriza con la fachada de red. */
  serviceAuthorized: ServiceAuthorizedPermissionsInput | null;
  /** Guards de clase y de handler, por nombre y ordenados. */
  guards: string[];
  /** Guards de clase y de handler en su orden de ejecución (el gate exige el de audiencia). */
  guardOrder: string[];
  /** Interceptores de clase y de handler, por nombre (el alcance «asignados» va en uno, SR-03). */
  interceptors: string[];
  /** `@TenantAudience`/`@PlatformAudience` efectivo (el del handler pisa al de la clase). */
  audience: RouteAudience | null;
  isPublic: boolean;
}

type ModuleRef = Type<unknown> | { module?: Type<unknown>; forwardRef?: () => Type<unknown> };

const ROLES_GUARD = 'RolesGuard';
const PERMISSIONS_GUARD = 'PermissionsGuard';
export const AUDIENCE_GUARD = 'AudienceGuard';
export const NETWORK_TENANT_GUARD = 'NetworkTenantGuard';
export const SERVICE_AUTHORIZED_GUARD = 'ServiceAuthorizedPermissionsGuard';

function resolveModule(ref: unknown): Type<unknown> | undefined {
  if (typeof ref === 'function') return ref as Type<unknown>;
  if (ref && typeof ref === 'object') {
    const { module, forwardRef } = ref as {
      module?: Type<unknown>;
      forwardRef?: () => Type<unknown>;
    };
    return module ?? forwardRef?.();
  }
  return undefined;
}

/** Controladores registrados en el grafo de módulos de `AppModule`. */
function collectControllers(): Type<unknown>[] {
  const seen = new Set<Type<unknown>>();
  const controllers = new Set<Type<unknown>>();

  const visit = (ref: unknown): void => {
    const moduleClass = resolveModule(ref);
    if (!moduleClass || seen.has(moduleClass)) return;
    seen.add(moduleClass);
    const dynamic = ref as { controllers?: Type<unknown>[]; imports?: ModuleRef[] };
    const declared = [
      ...((Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, moduleClass) as Type<unknown>[]) ?? []),
      ...(dynamic.controllers ?? []),
    ];
    for (const controller of declared) controllers.add(controller);
    const imports = [
      ...((Reflect.getMetadata(MODULE_METADATA.IMPORTS, moduleClass) as ModuleRef[]) ?? []),
      ...(dynamic.imports ?? []),
    ];
    imports.forEach(visit);
  };

  visit(AppModule);
  return [...controllers];
}

function joinPath(...parts: Array<string | string[] | undefined>): string {
  const segments = parts.flatMap((part) => (Array.isArray(part) ? part : [part ?? '']));
  const joined = `/${segments.filter(Boolean).join('/')}`.replace(/\/{2,}/g, '/');
  return joined.length > 1 ? joined.replace(/\/$/, '') : joined;
}

function metadataNames(key: string, ...targets: object[]): string[] {
  return targets.flatMap((target) => {
    const entries = (Reflect.getMetadata(key, target) as unknown[] | undefined) ?? [];
    return entries.map((entry) =>
      typeof entry === 'function' ? entry.name : (entry as object).constructor.name,
    );
  });
}

function orderedGuardNames(...targets: object[]): string[] {
  return metadataNames(GUARDS_METADATA, ...targets);
}

function guardNames(...targets: object[]): string[] {
  return [...new Set(orderedGuardNames(...targets))].sort();
}

function overriding<T>(handler: object, controller: object, key: string): T | null {
  const own = Reflect.getMetadata(key, handler) as T | undefined;
  if (own !== undefined) return own;
  return (Reflect.getMetadata(key, controller) as T | undefined) ?? null;
}

function handlerNames(controller: Type<unknown>): string[] {
  const names = new Set<string>();
  for (
    let proto: object | null = controller.prototype as object;
    proto && proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto) as object | null
  ) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name !== 'constructor') names.add(name);
    }
  }
  return [...names];
}

export function collectRoutes(): RouteRecord[] {
  const routes: RouteRecord[] = [];
  for (const controller of collectControllers()) {
    const prefix = Reflect.getMetadata(PATH_METADATA, controller) as string | string[] | undefined;
    for (const name of handlerNames(controller)) {
      const handler = (controller.prototype as Record<string, unknown>)[name];
      if (typeof handler !== 'function') continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      if (method === undefined) continue;
      const suffix = Reflect.getMetadata(PATH_METADATA, handler) as string | string[] | undefined;
      const paths =
        Array.isArray(suffix) && suffix.length > 0 ? suffix : [suffix as string | undefined];
      for (const path of paths) {
        routes.push({
          id: `${RequestMethod[method]} ${joinPath(prefix, path)}`,
          controller: controller.name,
          handler: name,
          roles: overriding<string[]>(handler, controller, ROLES_KEY),
          permissions: overriding<string[]>(handler, controller, PERMISSIONS_KEY),
          readScope: overriding<ReadScopePermissionsInput>(
            handler,
            controller,
            READ_SCOPE_PERMISSIONS_KEY,
          ),
          anyOf: overriding<boolean>(handler, controller, ANY_OF_PERMISSIONS_KEY) === true,
          siteScope: overriding<SiteScopeInput>(handler, controller, SITE_SCOPED_PERMISSIONS_KEY),
          serviceAuthorized: overriding<ServiceAuthorizedPermissionsInput>(
            handler,
            controller,
            SERVICE_AUTHORIZED_PERMISSIONS_KEY,
          ),
          guards: guardNames(controller, handler),
          guardOrder: orderedGuardNames(controller, handler),
          interceptors: metadataNames(INTERCEPTORS_METADATA, controller, handler),
          audience: overriding<RouteAudience>(handler, controller, AUDIENCE_KEY),
          isPublic: overriding<boolean>(handler, controller, IS_PUBLIC_KEY) === true,
        });
      }
    }
  }
  return routes.sort((a, b) =>
    `${a.id}|${a.controller}|${a.handler}`.localeCompare(`${b.id}|${b.controller}|${b.handler}`),
  );
}

export const hasRolesGuard = (route: RouteRecord): boolean => route.guards.includes(ROLES_GUARD);
export const hasAudienceGuard = (route: RouteRecord): boolean =>
  route.guards.includes(AUDIENCE_GUARD);
export const hasPermissionsGuard = (route: RouteRecord): boolean =>
  route.guards.includes(PERMISSIONS_GUARD);
export const hasServiceAuthorizedGuard = (route: RouteRecord): boolean =>
  route.serviceAuthorized !== null && route.guards.includes(SERVICE_AUTHORIZED_GUARD);

/** Ruta de tenant: pública no, y no exclusiva de roles de plataforma. */
export function isTenantRoute(route: RouteRecord): boolean {
  if (route.isPublic) return false;
  if (route.roles && route.roles.length > 0 && route.roles.every(isPlatformOnlyRole)) return false;
  return true;
}

/** Categorías internas del tenant (las externas no reciben permisos de acceso, ADR-120 D2). */
export const INTERNAL_TENANT_ROLES: readonly UserRole[] = [
  UserRole.ADMIN,
  UserRole.NOC,
  UserRole.SUPPORT,
  UserRole.SALES,
  UserRole.TECHNICIAN,
  UserRole.ACCOUNTANT,
  UserRole.HR,
  UserRole.CONTRACTOR,
  UserRole.AUDITOR,
  UserRole.WAREHOUSE,
];
export const PLATFORM_ROLES: readonly string[] = ['SYSTEM_ADMIN', 'IWANA_SUPPORT'];

/**
 * ¿Hoy está permitido? Solo cuenta lo que los guards aplicados realmente deciden:
 * `@Roles` si hay `RolesGuard`, permisos si hay `PermissionsGuard` (que deja pasar al
 * token de plataforma), `NetworkTenantGuard` y el marcador D-1 de red (ola 2). `templateKeys`
 * es null para quien no tiene plantilla.
 */
export function isAllowedToday(
  route: RouteRecord,
  role: string,
  templateKeys: ReadonlySet<AccessPermissionKey> | null,
): boolean {
  // Guard de audiencia (B3): sin declaración niega; el tenant pasa si la ruta lo admite y la
  // plataforma solo con un rol del conjunto declarado.
  if (hasAudienceGuard(route)) {
    if (!route.audience) return false;
    const admitted = isPlatformOnlyRole(role)
      ? (route.audience.platformRoles as readonly string[]).includes(role)
      : route.audience.tenant;
    if (!admitted) return false;
  }
  // Ola 2: `NetworkTenantGuard` solo admite tokens de tenant (la plataforma recibe 401).
  if (route.guards.includes(NETWORK_TENANT_GUARD) && isPlatformOnlyRole(role)) return false;
  if (
    hasRolesGuard(route) &&
    route.roles &&
    route.roles.length > 0 &&
    !route.roles.includes(role)
  ) {
    return false;
  }
  // Marcador D-1: decide el servicio con la fachada; con la plantilla (de empresa) basta tener
  // la clave, como en el guard del marcador y en la fachada.
  if (hasServiceAuthorizedGuard(route) && route.serviceAuthorized) {
    const has = (key: AccessPermissionKey) => templateKeys?.has(key) === true;
    return route.serviceAuthorized.mode === 'anyOf'
      ? route.serviceAuthorized.keys.some(has)
      : route.serviceAuthorized.keys.every(has);
  }
  if (!hasPermissionsGuard(route) || !route.permissions || route.permissions.length === 0) {
    return true;
  }
  if (isPlatformOnlyRole(role)) return true;
  if (route.readScope) {
    return readScopeKeys(route.readScope).some((key) => templateKeys?.has(key) === true);
  }
  const has = (key: string) => templateKeys?.has(key as AccessPermissionKey) === true;
  return route.anyOf ? route.permissions.some(has) : route.permissions.every(has);
}
