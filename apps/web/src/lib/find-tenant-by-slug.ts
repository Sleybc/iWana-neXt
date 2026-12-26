import { tenantApi, type TenantListItem } from '@/lib/api-client';

/**
 * Empresa de un enlace que no viene en la lista del selector (suspendida o fuera de las 100
 * primeras). `null` si no existe o no se pudo buscar: el llamador no debe elegir otra en su lugar.
 */
export async function findTenantBySlug(slug: string): Promise<TenantListItem | null> {
  try {
    const matches = await tenantApi.list({ limit: 100, offset: 0, search: slug });
    return matches.find((item) => item.slug === slug) ?? null;
  } catch {
    return null;
  }
}
