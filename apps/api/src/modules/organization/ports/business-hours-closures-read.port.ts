import type { WfmCalendarClosure } from '@iwana/shared';

/** Cierres y festivos de la empresa por rango de fechas, para pintar la Agenda de WFM. */
export abstract class BusinessHoursClosuresReadPort {
  /** Una fila por fecha con cierre (`isOpen = false`); `from` y `to` son fechas civiles de la empresa. */
  abstract listClosures(input: {
    tenantId: string;
    schemaName: string;
    from: string;
    to: string;
    organizationSiteId: string | null;
  }): Promise<WfmCalendarClosure[]>;
}
