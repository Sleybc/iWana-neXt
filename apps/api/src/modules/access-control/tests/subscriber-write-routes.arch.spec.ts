// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga; se importa vía AppModule.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import { AccessPermissionKey, PlatformRole, UserRole } from '@iwana/shared';
import { ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2 } from '../access-control.constants';
import { categoriesHoldingAny, categoryKeys } from './category-keys';
import {
  INTERNAL_TENANT_ROLES,
  PLATFORM_ROLES,
  collectRoutes,
  isAllowedToday,
  type RouteRecord,
} from './access-route-inventory';

/**
 * Claves de escritura de CRM Suscriptores sin techo de roles (ADR-120 ola 1, B3). Tabla rol × ruta
 * de escritura tal como la decidía `@Roles` antes del retiro: con la plantilla estándar de cada
 * categoría, cada una escribe lo que podía y nada más. La foto congelada prueba lo mismo ruta por
 * ruta; esta tabla lo deja legible por clave y fija que el techo ya no está.
 */
interface WriteRoute {
  id: string;
  key: AccessPermissionKey;
  /** Categorías de tenant que escribían con `@Roles`. */
  tenant: UserRole[];
  /** Roles de plataforma que escribían (conjunto exacto de su audiencia). */
  platform: PlatformRole[];
}

const { ADMIN, SALES, SUPPORT, ACCOUNTANT } = UserRole;
const BOTH_PLATFORM = [PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT];

const WRITE_ROUTES: WriteRoute[] = [
  // create
  {
    id: 'POST /crm/subscribers',
    key: AccessPermissionKey.CRM_SUBSCRIBERS_CREATE,
    tenant: [ADMIN, SALES],
    platform: BOTH_PLATFORM,
  },
  {
    id: 'PATCH /crm/subscribers/:id',
    key: AccessPermissionKey.CRM_SUBSCRIBERS_CREATE,
    tenant: [ADMIN, SALES],
    platform: [],
  },
  {
    id: 'PATCH /crm/subscribers/:id/section/:section',
    key: AccessPermissionKey.CRM_SUBSCRIBERS_CREATE,
    tenant: [ADMIN, SALES],
    platform: BOTH_PLATFORM,
  },
  // delete
  {
    id: 'DELETE /crm/subscribers/:id',
    key: AccessPermissionKey.CRM_SUBSCRIBERS_DELETE,
    tenant: [ADMIN],
    platform: [],
  },
  // status.manage
  {
    id: 'PATCH /crm/subscribers/:id/status',
    key: AccessPermissionKey.CRM_SUBSCRIBERS_STATUS_MANAGE,
    tenant: [ADMIN, SUPPORT],
    platform: [],
  },
  // tags.manage
  {
    id: 'POST /crm/subscriber-tags',
    key: AccessPermissionKey.CRM_SUBSCRIBERS_TAGS_MANAGE,
    tenant: [ADMIN],
    platform: [],
  },
  {
    id: 'PATCH /crm/subscriber-tags/:tagId',
    key: AccessPermissionKey.CRM_SUBSCRIBERS_TAGS_MANAGE,
    tenant: [ADMIN],
    platform: [],
  },
  {
    id: 'DELETE /crm/subscriber-tags/:tagId',
    key: AccessPermissionKey.CRM_SUBSCRIBERS_TAGS_MANAGE,
    tenant: [ADMIN],
    platform: [],
  },
  // annotate
  {
    id: 'POST /crm/subscribers/:subscriberId/notes',
    key: AccessPermissionKey.CRM_SUBSCRIBERS_ANNOTATE,
    tenant: [ADMIN, SALES, SUPPORT],
    platform: [],
  },
  {
    id: 'PUT /crm/subscribers/:subscriberId/tags/:tagId',
    key: AccessPermissionKey.CRM_SUBSCRIBERS_ANNOTATE,
    tenant: [ADMIN, SALES, SUPPORT],
    platform: [],
  },
  {
    id: 'DELETE /crm/subscribers/:subscriberId/tags/:tagId',
    key: AccessPermissionKey.CRM_SUBSCRIBERS_ANNOTATE,
    tenant: [ADMIN, SALES, SUPPORT],
    platform: [],
  },
  // tax.manage
  ...[
    'PUT /crm/subscribers/:subscriberId/tax-profile/assignments',
    'PATCH /crm/subscribers/:subscriberId/tax-profile/assignments/:assignmentId',
    'POST /crm/subscribers/:subscriberId/tax-profile/suggest-vat',
    'POST /crm/subscribers/:subscriberId/tax-profile/confirm',
  ].map(
    (id): WriteRoute => ({
      id,
      key: AccessPermissionKey.CRM_SUBSCRIBERS_TAX_MANAGE,
      tenant: [ADMIN, ACCOUNTANT],
      platform: [PlatformRole.SYSTEM_ADMIN],
    }),
  ),
];

const routes: RouteRecord[] = collectRoutes();
const find = (id: string): RouteRecord => {
  const route = routes.find((candidate) => candidate.id === id);
  if (!route) throw new Error(`Ruta no encontrada: ${id}`);
  return route;
};

describe('Escrituras de CRM Suscriptores sin techo de roles (ADR-120 ola 1, B3)', () => {
  it.each(WRITE_ROUTES.map((entry) => [entry.id, entry] as const))(
    '%s: sin @Roles, con su clave y solo escriben las categorías de antes',
    (_id, entry) => {
      const route = find(entry.id);

      expect(route.roles).toBeNull();
      expect(route.permissions).toEqual([entry.key]);

      for (const role of INTERNAL_TENANT_ROLES) {
        expect({
          role,
          allowed: isAllowedToday(route, role, categoryKeys(role)),
        }).toEqual({ role, allowed: entry.tenant.includes(role) });
      }
      for (const role of PLATFORM_ROLES) {
        expect({
          role,
          allowed: isAllowedToday(route, role, null),
        }).toEqual({ role, allowed: entry.platform.includes(role as PlatformRole) });
      }
    },
  );

  it('cada clave de escritura la traen las plantillas de las mismas categorías que antes pasaban @Roles', () => {
    const expected: Partial<Record<AccessPermissionKey, UserRole[]>> = {
      [AccessPermissionKey.CRM_SUBSCRIBERS_CREATE]: [ADMIN, SALES],
      [AccessPermissionKey.CRM_SUBSCRIBERS_DELETE]: [ADMIN],
      [AccessPermissionKey.CRM_SUBSCRIBERS_TAGS_MANAGE]: [ADMIN],
      [AccessPermissionKey.CRM_SUBSCRIBERS_STATUS_MANAGE]: [ADMIN, SUPPORT],
      [AccessPermissionKey.CRM_SUBSCRIBERS_ANNOTATE]: [ADMIN, SALES, SUPPORT],
      [AccessPermissionKey.CRM_SUBSCRIBERS_TAX_MANAGE]: [ADMIN, ACCOUNTANT],
      // SR-15: la creación manual fuera de flujo la decidía el rol ADMIN; ahora la clave `override`.
      [AccessPermissionKey.CRM_SUBSCRIBERS_OVERRIDE]: [ADMIN],
    };
    for (const [key, roles] of Object.entries(expected) as Array<
      [AccessPermissionKey, UserRole[]]
    >) {
      expect({ key, holders: categoriesHoldingAny(key) }).toEqual({
        key,
        holders: [...roles].sort(),
      });
    }
  });

  it('las escrituras que cubre la tabla son todas las de las rutas del módulo en alcance', () => {
    const writeKeys = new Set<string>([
      AccessPermissionKey.CRM_SUBSCRIBERS_CREATE,
      AccessPermissionKey.CRM_SUBSCRIBERS_DELETE,
      AccessPermissionKey.CRM_SUBSCRIBERS_TAGS_MANAGE,
      AccessPermissionKey.CRM_SUBSCRIBERS_STATUS_MANAGE,
      AccessPermissionKey.CRM_SUBSCRIBERS_ANNOTATE,
      AccessPermissionKey.CRM_SUBSCRIBERS_TAX_MANAGE,
    ]);
    // `status.manage` también cuelga de `contracts.controller`, que conserva su techo hasta la ola 5.
    // Revertir una importación exige además `delete` (ola 2, SR2-08): lo prueba su spec HTTP.
    const outOfScope = new Set(['ContractsController', 'MigrationBatchesController']);
    const inScope = routes
      .filter(
        (route) =>
          !outOfScope.has(route.controller) &&
          route.permissions?.some((permission) => writeKeys.has(permission)),
      )
      .map((route) => route.id)
      .sort();
    expect(inScope).toEqual(WRITE_ROUTES.map((entry) => entry.id).sort());
  });

  it('`override` solo lo decide la clave: ADMIN la trae y ninguna otra plantilla', () => {
    for (const role of INTERNAL_TENANT_ROLES) {
      expect({
        role,
        override: categoryKeys(role).has(AccessPermissionKey.CRM_SUBSCRIBERS_OVERRIDE),
      }).toEqual({ role, override: role === ADMIN });
    }
  });

  it('las categorías externas no reciben ninguna clave de CRM Suscriptores: sin techo, sigue sin acceso', () => {
    for (const role of [UserRole.SUBSCRIBER, UserRole.PARTNER, UserRole.INVESTOR]) {
      expect(categoryKeys(role).size).toBe(0);
      expect(
        ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[role].filter((key) =>
          key.startsWith('crm.subscribers.'),
        ),
      ).toEqual([]);
    }
  });
});
