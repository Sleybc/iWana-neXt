import type { GlobalSearchGroup, GlobalSearchItem, GlobalSearchResponse } from '@/lib/api-client';

/** Datos ficticios con la forma de `GET /search/global` (sin correos: el API no los envía). */
export const tenantItem = (overrides: Partial<GlobalSearchItem> = {}): GlobalSearchItem => ({
  id: 'tenant-1',
  type: 'tenant',
  title: 'Empresa Demo',
  subtitle: 'Empresa Demo S.A.S.',
  meta: 'Active',
  route: '/tenants/tenant-1/settings',
  highlights: [],
  matchedBy: null,
  ...overrides,
});

export const userItem = (overrides: Partial<GlobalSearchItem> = {}): GlobalSearchItem => ({
  id: 'user-1',
  type: 'user',
  title: 'Liliana Ruiz',
  subtitle: 'Empresa Demo',
  meta: 'Administrador · Active',
  route: '/users?tenant=empresa-demo&search=user-1&openUser=user-1',
  highlights: [],
  matchedBy: null,
  ...overrides,
});

export const tenantsGroup = (
  items: GlobalSearchItem[],
  total = items.length,
): GlobalSearchGroup => ({ type: 'tenants', label: 'Empresas', total, items });

export const usersGroup = (items: GlobalSearchItem[], total = items.length): GlobalSearchGroup => ({
  type: 'users',
  label: 'Usuarios de empresa',
  total,
  items,
});

export const searchResponse = (
  query: string,
  groups: GlobalSearchGroup[],
): GlobalSearchResponse => ({ query, groups, tookMs: 5, exactMatch: null });
