import type { TenantStatus } from '../enums/tenant-status.enum';

/** `GET /api/v1/tenants/status-counts`: conteo del directorio por estado, con la búsqueda aplicada. */
export interface TenantStatusCounts {
  total: number;
  /** Todos los estados, también los que están en 0. */
  byStatus: Record<TenantStatus, number>;
}
