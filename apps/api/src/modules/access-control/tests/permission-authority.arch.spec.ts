// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga; se importa vía AppModule.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { AccessPermissionKey, PlatformRole, UserRole } from '@iwana/shared';
import {
  AUDIENCE_GUARD,
  collectRoutes,
  hasAudienceGuard,
  hasPermissionsGuard,
  hasRolesGuard,
  hasServiceAuthorizedGuard,
  isTenantRoute,
  NETWORK_TENANT_GUARD,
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
  /**
   * Lista cerrada del marcador D-1 (ADR-120 ola 2, cierra H-1): declaran sus claves con
   * `@ServiceAuthorizedPermissions` y el servicio decide por la sede del recurso. Solo baja.
   */
  serviceAuthorized: string[];
}

const baseline = JSON.parse(
  readFileSync(join(__dirname, 'permission-authority.baseline.json'), 'utf8'),
) as Baseline;

/**
 * Claves `ADMIN_ONLY` (RF-ACC-24). La ola 2 (D-3, SR2-08) cambia la importación por usuarios y
 * conexión de UISP; la de clientes pasa a ser asignable y sale de esta regla.
 */
const ADMIN_ONLY_KEYS: readonly string[] = [
  AccessPermissionKey.ACCESS_PROFILES_MANAGE,
  AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
  AccessPermissionKey.USERS_MANAGE,
  AccessPermissionKey.TENANT_SETTINGS_MANAGE,
  AccessPermissionKey.MIGRATION_USERS_IMPORT_MANAGE,
  AccessPermissionKey.MIGRATION_UISP_CONNECTION_MANAGE,
  AccessPermissionKey.ORGANIZATION_ASSIGNMENTS_MANAGE,
];
/** Único rol de tenant admitido, más el de plataforma que hoy declaran esos endpoints. */
const ADMIN_ONLY_ALLOWED_ROLES: readonly string[] = [UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN];

const allRoutes: RouteRecord[] = collectRoutes();
const tenantRoutes: RouteRecord[] = allRoutes.filter(isTenantRoute);
const declaresPermissions = (route: RouteRecord): boolean => (route.permissions?.length ?? 0) > 0;
const sorted = (ids: string[]): string[] => [...ids].sort();
const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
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

    // Línea base fijada en B2 de la ola 1 (106); la ola 2 sacó el contexto de aprovisionamiento de
    // una orden (marcador D-1, SR2-01) y los textos legales y finalidades vigentes, que ahora exigen
    // `privacy.reference.read`. La ola 5 saca las 14 rutas de atribución, responsabilidad, cobertura,
    // soportes, consentimientos, intentos de contacto y línea de tiempo del expediente (103 a 89). La
    // ola 6 deja el baseline en 70 y la ola 7 saca 39 rutas de gobierno y transversales (31).
    it('la lista de pendientes no crece sobre su línea base (31)', () => {
      expect(baseline.pending.length).toBeLessThanOrEqual(31);
    });

    // Ola 7 (B4): auditoría, configuración, media, terceros y `tenants/me` ya declaran `@Permissions`.
    // Solo queda `POST /portal/search`, que conserva su techo hasta la ola 8; el resto es de la ola 8 (WFM).
    it('pendientes de la ola 7 en 0 salvo POST /portal/search', () => {
      const ola7 =
        /^[A-Z]+ \/(audit-logs|configuration\/|media\/|parties|tenants\/me|portal\/search)/u;
      expect(baseline.pending.filter((id) => ola7.test(id))).toEqual(['POST /portal/search']);
      expect(
        baseline.pending.filter((id) => !ola7.test(id)).every((id) => /\/wfm\//u.test(id)),
      ).toBe(true);
    });

    it('la lista blanca es solo autoservicio: auth, users/me y permisos efectivos propios', () => {
      // `PATCH /users/:id/login-email` equivale a users/me: el servicio rechaza si el actor no es `:id`.
      expect(baseline.selfService).toHaveLength(14);
    });
  });

  describe('regla 2: todo handler con @Permissions tiene PermissionsGuard, o el marcador D-1', () => {
    const marked = tenantRoutes.filter(hasServiceAuthorizedGuard);
    const missingGuard = tenantRoutes
      .filter(
        (route) =>
          declaresPermissions(route) &&
          !hasPermissionsGuard(route) &&
          !hasServiceAuthorizedGuard(route),
      )
      .map((route) => route.id);

    it('ningún handler declara @Permissions sin PermissionsGuard ni marcador (H-1 cerrada)', () => {
      expect(missingGuard).toEqual([]);
    });

    // SR7-12: estos controladores no entran en la excepción H-1; todos reciben `PermissionsGuard`.
    it('auditoría, configuración, media, terceros y tenants/me llevan PermissionsGuard', () => {
      const ola7Controllers = [
        'AuditController',
        'ConfigurationController',
        'MediaController',
        'PartiesController',
        'TenantController',
      ];
      const offenders = tenantRoutes
        .filter((route) => ola7Controllers.includes(route.controller))
        .filter((route) => !hasPermissionsGuard(route))
        .map((route) => route.id);
      expect(offenders).toEqual([]);
    });

    it('los handlers marcados son exactamente los 35 de la lista cerrada', () => {
      expect(sorted(marked.map((route) => route.id))).toEqual(baseline.serviceAuthorized);
      expect(baseline.serviceAuthorized).toHaveLength(35);
    });

    it('el marcador solo vive en los controladores de red, tras AudienceGuard y NetworkTenantGuard', () => {
      expect([...new Set(marked.map((route) => route.controller))].sort()).toEqual([
        'NetworkCatalogController',
        'NetworkProvisioningController',
      ]);
      for (const route of marked) {
        expect({ id: route.id, audience: hasAudienceGuard(route) }).toEqual({
          id: route.id,
          audience: true,
        });
        expect({ id: route.id, tenant: route.guards.includes(NETWORK_TENANT_GUARD) }).toEqual({
          id: route.id,
          tenant: true,
        });
        expect({ id: route.id, permissionsGuard: hasPermissionsGuard(route) }).toEqual({
          id: route.id,
          permissionsGuard: false,
        });
        expect(route.serviceAuthorized?.reason.trim().length ?? 0).toBeGreaterThan(0);
        expect(route.permissions).toEqual([...(route.serviceAuthorized?.keys ?? [])]);
      }
    });

    it('ningún archivo fuera de modules/network usa el marcador', () => {
      const offenders = sourceFiles(join(__dirname, '..', '..'))
        .filter((file) => !file.includes(`${sep}modules${sep}network${sep}`))
        .filter((file) => /@ServiceAuthorizedPermissions\(/.test(readFileSync(file, 'utf8')));
      expect(offenders).toEqual([]);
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

  describe('exclusiones expresas de la ola 7 (D-4 y D-8): reglas por rol que se quedan', () => {
    /**
     * ADR-120 D7.3: las decisiones por rol dentro de servicios se convierten en permisos o se
     * excluyen de forma expresa. Estas se excluyen porque son `ADMIN_ONLY`, acceso completo de
     * ADMIN o frontera de audiencia (ADR-061). Si una desaparece, el plan de la ola debe decir por qué.
     */
    const EXCLUDED: ReadonlyArray<{ file: string; rule: RegExp; reason: string }> = [
      {
        file: 'services/effective-permissions.service.ts',
        rule: /user\.role !== UserRole\.ADMIN && isAdminOnlyPermissionKey/u,
        reason: 'las claves ADMIN_ONLY se descartan para quien no es ADMIN antes de la caché',
      },
      {
        file: 'services/effective-permissions.service.ts',
        rule: /role === UserRole\.ADMIN/u,
        reason: 'el acceso completo de ADMIN es ASSIGNABLE más ADMIN_ONLY',
      },
      {
        file: 'access-control.service.ts',
        rule: /userRole !== UserRole\.ADMIN && isAdminOnlyPermissionKey/u,
        reason: 'un perfil propio no asigna claves ADMIN_ONLY a quien no es ADMIN',
      },
      {
        file: 'access-control.service.ts',
        rule: /isPlatformOnlyRole\(user\.role\)/u,
        reason: 'frontera de audiencia: la plataforma no tiene permisos efectivos de tenant',
      },
      {
        file: 'services/access-escalation.service.ts',
        rule: /user\.role === UserRole\.ADMIN\) return null/u,
        reason: 'ADMIN tiene el acceso completo: la anti escalada no lo limita',
      },
      {
        file: '../search/portal/portal-search.service.ts',
        rule: /!TENANT_ROLES\.has\(user\.role\)/u,
        reason: 'frontera de audiencia: la búsqueda del portal solo sirve a roles de tenant',
      },
    ];

    it.each(EXCLUDED.map((entry) => [`${entry.file}: ${entry.reason}`, entry] as const))(
      '%s',
      (_label, entry) => {
        expect(entry.reason.trim().length).toBeGreaterThan(0);
        const source = readFileSync(join(__dirname, '..', entry.file), 'utf8');
        expect(source).toMatch(entry.rule);
      },
    );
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
