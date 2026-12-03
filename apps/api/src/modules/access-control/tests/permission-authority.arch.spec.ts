// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga; se importa vía AppModule.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AccessPermissionKey, PlatformRole, UserRole } from '@iwana/shared';
import {
  AUDIENCE_GUARD,
  collectRoutes,
  hasAudienceGuard,
  hasPermissionsGuard,
  hasRolesGuard,
  isTenantRoute,
  type RouteRecord,
} from './access-route-inventory';

/**
 * Gate de autoridad por permiso (ADR-120 D1, PRD-MOD00 §4.3.5 RF-ACC-31). Las tres listas
 * del baseline son cerradas y solo pueden bajar: una ruta que sale de la lista obliga a
 * quitarla de aquí, y una ruta nueva que no cumple la regla falla.
 *
 * La regla 4 (audiencia, SR-3) la añadió B3: que cada declaración sea el conjunto exacto de
 * roles de plataforma de hoy lo prueba la foto congelada, que modela el guard en `allowed`.
 */
interface Baseline {
  /** Lista blanca cerrada de ADR-120 D1: autoservicio (auth, users/me y permisos efectivos propios). */
  selfService: string[];
  /** Línea base de ADR-120 D7.1: tenant sin `@Permissions` fuera de la lista blanca. Solo baja. */
  pending: string[];
  /** Excepción cerrada H-1: declaran `@Permissions` sin `PermissionsGuard`. Solo baja. */
  permissionsWithoutGuard: string[];
}

const baseline = JSON.parse(
  readFileSync(join(__dirname, 'permission-authority.baseline.json'), 'utf8'),
) as Baseline;

/** Claves que pasarán a `ADMIN_ONLY` (RF-ACC-24). */
const ADMIN_ONLY_KEYS: readonly string[] = [
  AccessPermissionKey.ACCESS_PROFILES_MANAGE,
  AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
  AccessPermissionKey.USERS_MANAGE,
  AccessPermissionKey.MIGRATION_IMPORT_MANAGE,
  AccessPermissionKey.ORGANIZATION_ASSIGNMENTS_MANAGE,
];
/** Único rol de tenant admitido, más el de plataforma que hoy declaran esos endpoints. */
const ADMIN_ONLY_ALLOWED_ROLES: readonly string[] = [UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN];

const allRoutes: RouteRecord[] = collectRoutes();
const tenantRoutes: RouteRecord[] = allRoutes.filter(isTenantRoute);
const declaresPermissions = (route: RouteRecord): boolean => (route.permissions?.length ?? 0) > 0;
const sorted = (ids: string[]): string[] => [...ids].sort();
const isSorted = (ids: string[]): boolean => JSON.stringify(ids) === JSON.stringify(sorted(ids));

describe('Gate de autoridad por permiso en las rutas de tenant', () => {
  it('las listas del baseline están ordenadas, sin repetidos y sin solaparse', () => {
    for (const list of Object.values(baseline)) {
      expect(isSorted(list)).toBe(true);
      expect(new Set(list).size).toBe(list.length);
    }
    expect(baseline.pending.filter((id) => baseline.selfService.includes(id))).toEqual([]);
  });

  describe('regla 1: todo handler declara @Permissions, o está en la lista blanca o en pendientes', () => {
    const withoutPermissions = tenantRoutes.filter((route) => !declaresPermissions(route));
    const unclassified = withoutPermissions
      .map((route) => route.id)
      .filter((id) => !baseline.selfService.includes(id) && !baseline.pending.includes(id));

    it('ninguna ruta de tenant sin @Permissions queda fuera de la lista blanca y de pendientes', () => {
      expect(unclassified).toEqual([]);
    });

    it('la lista blanca y la de pendientes no contienen rutas que ya declaran @Permissions o no existen', () => {
      const without = new Set(withoutPermissions.map((route) => route.id));
      expect(baseline.selfService.filter((id) => !without.has(id))).toEqual([]);
      expect(baseline.pending.filter((id) => !without.has(id))).toEqual([]);
    });

    // Línea base fijada en B2: 103 de B1 más tres lecturas que no exigen que el actor sea el
    // propio usuario (`privacy/legal-texts/current`, `privacy/purposes` y el contexto de
    // aprovisionamiento de una orden), así que no son autoservicio.
    it('la lista de pendientes no crece sobre su línea base (106)', () => {
      expect(baseline.pending.length).toBeLessThanOrEqual(106);
    });

    it('la lista blanca es solo autoservicio: auth, users/me y permisos efectivos propios', () => {
      // `PATCH /users/:id/login-email` equivale a users/me: el servicio rechaza si el actor no es `:id`.
      expect(baseline.selfService).toHaveLength(14);
    });
  });

  describe('regla 2: todo handler con @Permissions tiene PermissionsGuard, salvo H-1', () => {
    const missingGuard = tenantRoutes
      .filter((route) => declaresPermissions(route) && !hasPermissionsGuard(route))
      .map((route) => route.id);

    it('solo las 34 rutas de H-1 declaran @Permissions sin PermissionsGuard', () => {
      expect(sorted(missingGuard)).toEqual(baseline.permissionsWithoutGuard);
    });

    it('H-1 está en los dos controladores de red', () => {
      const controllers = new Set(
        tenantRoutes
          .filter((route) => baseline.permissionsWithoutGuard.includes(route.id))
          .map((route) => route.controller),
      );
      expect([...controllers].sort()).toEqual([
        'NetworkCatalogController',
        'NetworkProvisioningController',
      ]);
      expect(baseline.permissionsWithoutGuard).toHaveLength(34);
    });
  });

  describe('regla 3: las claves ADMIN_ONLY solo las atiende ADMIN', () => {
    const governed = tenantRoutes.filter((route) =>
      route.permissions?.some((key) => ADMIN_ONLY_KEYS.includes(key)),
    );

    it('hay endpoints de gobierno y cada clave tiene al menos uno', () => {
      expect(governed.length).toBeGreaterThan(0);
      for (const key of ADMIN_ONLY_KEYS) {
        expect(governed.some((route) => route.permissions?.includes(key))).toBe(true);
      }
    });

    it('todos tienen RolesGuard y @Roles con UserRole.ADMIN como único rol de tenant', () => {
      const offenders = governed
        .filter(
          (route) =>
            !hasRolesGuard(route) ||
            !route.roles?.includes(UserRole.ADMIN) ||
            route.roles.some((role) => !ADMIN_ONLY_ALLOWED_ROLES.includes(role)),
        )
        .map((route) => `${route.id} roles=${route.roles?.join(',') ?? '-'}`);
      expect(offenders).toEqual([]);
    });
  });

  describe('regla 4: toda ruta de tenant declara su audiencia y la aplica AudienceGuard', () => {
    it('toda ruta de tenant tiene AudienceGuard inmediatamente después de JwtAuthGuard', () => {
      const offenders = tenantRoutes
        .filter((route) => {
          const jwt = route.guardOrder.indexOf('JwtAuthGuard');
          return jwt < 0 || route.guardOrder[jwt + 1] !== AUDIENCE_GUARD;
        })
        .map((route) => `${route.id} guards=${route.guardOrder.join(',')}`);
      expect(offenders).toEqual([]);
    });

    it('toda ruta de tenant declara una audiencia que admite al tenant', () => {
      const offenders = tenantRoutes
        .filter((route) => route.audience?.tenant !== true)
        .map((route) => route.id);
      expect(offenders).toEqual([]);
    });

    it('toda ruta no pública bajo AudienceGuard tiene declaración (sin ella, 403)', () => {
      const offenders = allRoutes
        .filter((route) => hasAudienceGuard(route) && !route.isPublic && !route.audience)
        .map((route) => route.id);
      expect(offenders).toEqual([]);
    });

    it('AudienceGuard no se registra como APP_GUARD: correría antes de autenticar', () => {
      const appModule = readFileSync(join(__dirname, '../../../app.module.ts'), 'utf8');
      expect(appModule).not.toMatch(/APP_GUARD[^}]*AudienceGuard/u);
    });
  });

  describe('regla 5: el alcance por sede solo vale en handlers cuyo servicio filtra por esa sede', () => {
    /**
     * Lista cerrada (ADR-120 D4, S-10): `ruta → campo de la sede → porqué filtra`. Añadir un
     * handler exige que su servicio filtre por esa misma sede y escribir aquí la evidencia.
     */
    const SITE_SCOPED_HANDLERS: Record<string, { input: string; reason: string }> = {
      'DELETE /organization/sites/:siteId': {
        input: 'params.siteId',
        reason: 'remove(siteId) da de baja solo esa sede',
      },
      'DELETE /organization/sites/:siteId/business-hours': {
        input: 'params.siteId',
        reason: 'clearSiteOverride(siteId) borra solo el horario de esa sede',
      },
      'GET /organization/business-hours/exceptions': {
        input: 'query.siteId',
        reason: 'getExceptions(siteId) lee las de esa sede y las de empresa (sede nula)',
      },
      'GET /organization/sites/:siteId': {
        input: 'params.siteId',
        reason: 'findOne(siteId) lee solo esa sede',
      },
      'GET /tasks/execution-orders': {
        input: 'query.organizationSiteId',
        reason: 'list() filtra order.organization_site_id = organizationSiteId, conteos incluidos',
      },
      'PATCH /organization/sites/:siteId': {
        input: 'params.siteId',
        reason: 'update(siteId) escribe solo esa sede',
      },
      'POST /organization/business-hours/exceptions': {
        input: 'body.organizationSiteId',
        reason: 'createException() crea la excepción en esa sede',
      },
      'PUT /organization/sites/:siteId/assignments': {
        input: 'params.siteId',
        reason: 'replaceAssignments(siteId) reemplaza solo las asignaciones de esa sede',
      },
      'PUT /organization/sites/:siteId/business-hours': {
        input: 'params.siteId',
        reason: 'replaceBusinessHours(siteId) reemplaza solo el horario de esa sede',
      },
      'PUT /organization/sites/:siteId/responsibilities': {
        input: 'params.siteId',
        reason: 'replaceResponsibilities(siteId) reemplaza solo los responsables de esa sede',
      },
    };
    /**
     * ADR-120 D-5(c): `ORGANIZATION_HOURS_MANAGE` es la clave de la sede, pero estos handlers no
     * reciben la sede en la petición: el alcance por sede los dejaría pasar sin comprobarla.
     * Sin marca el guard pide la clave a nivel de empresa y un perfil de sede recibe 403.
     */
    const UNMARKED_WITH_REASON: Record<string, string> = {
      'DELETE /organization/business-hours/exceptions/:exceptionId':
        'la sede sale de la excepción guardada, no de la petición; solo el alcance de empresa',
      'PATCH /organization/business-hours/exceptions/:exceptionId':
        'la sede sale de la excepción guardada, no de la petición; solo el alcance de empresa',
    };
    const marked = allRoutes.filter((route) => route.siteScope !== null);

    it('los handlers marcados son exactamente los de la lista cerrada', () => {
      expect(sorted(marked.map((route) => route.id))).toEqual(
        sorted(Object.keys(SITE_SCOPED_HANDLERS)),
      );
    });

    it('PATCH y DELETE de excepciones de horario existen, declaran la clave y no se marcan de sede', () => {
      for (const id of Object.keys(UNMARKED_WITH_REASON)) {
        const route = allRoutes.find((candidate) => candidate.id === id);
        expect(route?.permissions).toEqual([AccessPermissionKey.ORGANIZATION_HOURS_MANAGE]);
        expect(route?.siteScope).toBeNull();
        expect(UNMARKED_WITH_REASON[id]?.trim().length).toBeGreaterThan(0);
      }
    });

    it('cada uno lee la sede del campo declarado y documenta su filtro en una línea', () => {
      for (const route of marked) {
        const entry = SITE_SCOPED_HANDLERS[route.id];
        expect(`${route.id} ${route.siteScope?.from}.${route.siteScope?.key}`).toBe(
          `${route.id} ${entry?.input}`,
        );
        expect(entry?.reason.trim().length).toBeGreaterThan(0);
        expect(entry?.reason).not.toContain('\n');
      }
    });

    it('cada uno declara @Permissions, tiene PermissionsGuard y, con params, la ruta trae ese parámetro', () => {
      const offenders = marked
        .filter(
          (route) =>
            !declaresPermissions(route) ||
            !hasPermissionsGuard(route) ||
            (route.siteScope?.from === 'params' && !route.id.includes(`:${route.siteScope.key}`)),
        )
        .map((route) => route.id);
      expect(offenders).toEqual([]);
    });
  });
});
