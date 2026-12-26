import type { BusinessHoursWeekday } from '@iwana/shared';
import type { EntityManager } from 'typeorm';

export interface SiteBusinessHoursDay {
  isOpen: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

/** Horario semanal propio de una sede (`organization_site_business_hours`). */
export abstract class SiteBusinessHoursReadPort {
  /**
   * El día pedido, leído con el `manager` de quien llama. `null` si la sede no tiene horario propio
   * (rige el de la empresa). El horario propio sustituye la semana completa: un día sin fila es cerrado.
   */
  abstract findDayWithManager(
    manager: Pick<EntityManager, 'find'>,
    input: { tenantId: string; siteId: string; weekday: BusinessHoursWeekday },
  ): Promise<SiteBusinessHoursDay | null>;
}
