// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga; se importa vía AppModule.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import {
  ACCESS_OLA3_231_CATALOG,
  ACCESS_OLA3_231_TEMPLATE_ADDED,
  ACCESS_OLA3_231_TEMPLATE_REMOVED,
  OLA3_231_CEILINGS,
} from '../../../../../../packages/database/src/migrations/tenant/231_access_inventory_billing_org_keys';
import {
  MOD00_ACCESS_V2_CATALOG,
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES,
  PERSONAL_DATA_PERMISSION_PURPOSES,
} from '../access-control.constants';
import { readSnapshotFixture } from './access-snapshot';
import { categoryKeys } from './category-keys';

interface CeilingEntry {
  id: string;
  permissions: AccessPermissionKey[];
  ceiling: string[];
}

const { routes: CEILINGS } = JSON.parse(
  readFileSync(join(__dirname, '../../../../../../scripts/db/adr120-ola3-ceilings.json'), 'utf8'),
) as { routes: CeilingEntry[] };

const TENANT_ROLES: string[] = Object.values(UserRole);
const ROUTES = CEILINGS.filter((entry) => !entry.id.startsWith('search:'));

/**
 * Techos congelados de la ola 3 (ADR-120, SR3-01): el script `db:adr120:ola3-pending` compara
 * contra ellos. Aquí se fija que siguen diciendo lo mismo que la foto y las plantillas.
 */
describe('Techos congelados de la ola 3 (`adr120-ola3-ceilings.json`)', () => {
  const fixture = readSnapshotFixture();

  it('cubre las 137 rutas de la ola y los dos grupos de búsqueda de D-7', () => {
    expect(ROUTES).toHaveLength(137);
    expect(CEILINGS.filter((entry) => entry.id.startsWith('search:')).map((e) => e.id)).toEqual([
      'search:invoice',
      'search:equipment',
    ]);
    // Las dos de asignaciones conservan `@Roles(ADMIN)`: no son de la ola.
    expect(ROUTES.map((entry) => entry.id)).not.toContain(
      'PUT /organization/sites/:siteId/assignments',
    );
  });

  it('las claves de cada ruta son las de la foto (o las nuevas de D-1 a D-3)', () => {
    const changed: Record<string, string> = {
      'POST /inventory/adjustments': 'inventory.stock.adjust',
      'POST /inventory/counts/:id/close': 'inventory.stock.adjust',
      'POST /inventory/write-offs/:id/approve': 'inventory.stock.adjust',
      'POST /inventory/write-offs/:id/reject': 'inventory.stock.adjust',
      'GET /purchasing/tax-presets': 'inventory.purchasing.manage',
      'GET /billing/dashboard/summary': 'billing.dashboard.read',
    };
    for (const entry of ROUTES) {
      const inPhoto = [...(fixture.routes[entry.id]?.permissions ?? [])].sort();
      const own = [...entry.permissions].sort();
      // Tras B4 la foto ya trae las claves nuevas; antes, las rutas de D-1 a D-3 traen las viejas.
      const newKey = changed[entry.id];
      const matches =
        JSON.stringify(own) === JSON.stringify(inPhoto) ||
        (newKey !== undefined && JSON.stringify(own) === JSON.stringify([newKey]));
      expect({ id: entry.id, matches }).toEqual({ id: entry.id, matches: true });
    }
  });

  it('lo que la foto deja pasar por categoría es techo ∩ plantillas con todas las claves', () => {
    const offenders: string[] = [];
    for (const entry of ROUTES) {
      const allowed = (fixture.routes[entry.id]?.allowed ?? []).filter((role) =>
        TENANT_ROLES.includes(role),
      );
      const expected = TENANT_ROLES.filter(
        (role) =>
          entry.ceiling.includes(role) &&
          entry.permissions.every((key) => categoryKeys(role as UserRole).has(key)),
      );
      if (JSON.stringify([...allowed].sort()) !== JSON.stringify(expected.sort())) {
        offenders.push(entry.id);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('Constante = migración tenant 231 (ADR-120 ola 3)', () => {
  const templateKeys = (role: UserRole): readonly AccessPermissionKey[] =>
    MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find((template) => template.baseRoleConstraint === role)
      ?.permissionKeys ?? [];

  it('el catálogo de la migración da las mismas claves, acción y descripción, sin dato personal', () => {
    for (const [key, moduleKey, action, description] of ACCESS_OLA3_231_CATALOG) {
      const entry = MOD00_ACCESS_V2_CATALOG.find((candidate) => candidate.permissionKey === key);
      expect({
        key,
        moduleKey: entry?.moduleKey,
        action: entry?.action,
        d: entry?.description,
      }).toEqual({ key, moduleKey, action, d: description });
      expect(entry?.availability).toBe('ASSIGNABLE');
      expect(PERSONAL_DATA_PERMISSION_PURPOSES[key as AccessPermissionKey]).toBeUndefined();
    }
  });

  it('cada plantilla trae las claves que la migración añade y no las que quita (SR3-02 incluida)', () => {
    for (const [role, keys] of Object.entries(ACCESS_OLA3_231_TEMPLATE_ADDED)) {
      for (const key of keys) expect(templateKeys(role as UserRole)).toContain(key);
    }
    for (const [role, keys] of Object.entries(ACCESS_OLA3_231_TEMPLATE_REMOVED)) {
      for (const key of keys) expect(templateKeys(role as UserRole)).not.toContain(key);
    }
  });

  it('organization.sites.read queda solo en NOC, SUPPORT, ACCOUNTANT, HR y ADMIN (D-4)', () => {
    const holders = TENANT_ROLES.filter((role) =>
      templateKeys(role as UserRole).includes(AccessPermissionKey.ORGANIZATION_SITES_READ),
    ).sort();
    expect(holders).toEqual(['ACCOUNTANT', 'ADMIN', 'HR', 'NOC', 'SUPPORT']);
  });

  it('stock.adjust solo lo trae «Administrador general» y dashboard.read ADMIN, SALES y ACCOUNTANT', () => {
    const holdersOf = (key: AccessPermissionKey): string[] =>
      TENANT_ROLES.filter((role) => templateKeys(role as UserRole).includes(key)).sort();
    expect(holdersOf(AccessPermissionKey.INVENTORY_STOCK_ADJUST)).toEqual(['ADMIN']);
    expect(holdersOf(AccessPermissionKey.BILLING_DASHBOARD_READ)).toEqual([
      'ACCOUNTANT',
      'ADMIN',
      'SALES',
    ]);
  });

  it('OLA3_231_CEILINGS son las claves con un solo techo del archivo congelado, sin ADMIN; hours.manage queda fuera (SEC3-02)', () => {
    const byKey = new Map<string, Set<string>>();
    for (const entry of CEILINGS) {
      for (const key of entry.permissions) {
        const set = byKey.get(key) ?? new Set<string>();
        set.add(JSON.stringify([...entry.ceiling].sort()));
        byKey.set(key, set);
      }
    }
    const expected = Object.fromEntries(
      [...byKey.entries()]
        .filter(([, ceilings]) => ceilings.size === 1)
        .map(([key, ceilings]) => [
          key,
          (JSON.parse([...ceilings][0]!) as string[]).filter((role) => role !== UserRole.ADMIN),
        ]),
    );
    expect(OLA3_231_CEILINGS).toEqual(expected);
    expect(Object.keys(OLA3_231_CEILINGS)).not.toContain(
      AccessPermissionKey.ORGANIZATION_HOURS_MANAGE,
    );
    expect(byKey.get(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE)?.size).toBe(2);
  });
});
