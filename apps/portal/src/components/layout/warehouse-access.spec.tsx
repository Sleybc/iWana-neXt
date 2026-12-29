// Categoría «Compras y almacén»: con las 7 claves de su plantilla, el menú y el inicio no piden
// nada que el API vaya a negar.
import { renderHook } from '@testing-library/react';
import { AccessPermissionKey as K, UserRole } from '@iwana/shared';
import {
  composeDashboard,
  DASHBOARD_SOURCE_PERMISSIONS,
  resolveDashboardDataSources,
} from '@/components/dashboard/dashboard-composition';
import { useVisibleNavLinks } from './portal-nav';

const KEYS: readonly K[] = [
  K.COMMERCIAL_CATALOG_READ,
  K.INVENTORY_COSTS_READ,
  K.INVENTORY_PURCHASING_MANAGE,
  K.INVENTORY_PURCHASING_READ,
  K.INVENTORY_STOCK_MANAGE,
  K.INVENTORY_STOCK_READ,
  K.USERS_READ,
];
const mockGranted = new Set<string>();
const hasPermission = (key: K) => mockGranted.has(key);

// Referencias estables entre renders.
const mockAuth = { user: { role: 'WAREHOUSE' } };
const mockPermissions = {
  status: 'ready',
  effectivePermissions: mockGranted,
  hasPermission: (key: string) => mockGranted.has(key),
  hasAnyPermission: (keys: string[]) => keys.some((key) => mockGranted.has(key)),
};

jest.mock('@/components/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

describe(`acceso de la categoría ${UserRole.WAREHOUSE}`, () => {
  beforeAll(() => KEYS.forEach((key) => mockGranted.add(key)));

  it('el menú trae Inventario (con Compras dentro), Usuarios y Comercial', () => {
    const { result } = renderHook(() => useVisibleNavLinks());

    expect(result.current.map((link) => link.label)).toEqual([
      'Inicio',
      'Inventario',
      'Usuarios',
      'Comercial',
    ]);
  });

  it('el inicio solo pide fuentes que sus claves abren, sin la ficha de la empresa', () => {
    const sources = resolveDashboardDataSources(composeDashboard(hasPermission), hasPermission);

    for (const source of sources) {
      expect(DASHBOARD_SOURCE_PERMISSIONS[source].every(hasPermission)).toBe(true);
    }
    expect(sources).not.toContain('tenant-me');
    expect(sources).not.toContain('tenant-summary');
  });
});
