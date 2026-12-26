import { BadRequestException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  getLocalDateString,
  isScheduleRangeWithinOperatingWindow,
  type OperatingTimeWindow,
} from './installation-schedule-window';
import type { OperatingWindowResolverService } from './operating-window-resolver.service';

/** `window: null` es día cerrado; devuelve `null` cuando la instalación cabe en su ventana. */
export async function findInstallationWindowViolation(
  resolver: OperatingWindowResolverService,
  manager: EntityManager,
  params: {
    tenantId: string;
    organizationSiteId: string | null;
    technicianId: string;
    startAt: Date;
    endAt: Date;
    timezone: string;
  },
): Promise<{ window: OperatingTimeWindow | null } | null> {
  const { tenantId, organizationSiteId, technicianId, startAt, endAt, timezone } = params;
  const dateLocal = getLocalDateString(startAt, timezone);
  if (!dateLocal) {
    throw new BadRequestException(
      'No se pudo determinar el día de la instalación. Revisa la fecha y la zona horaria de la empresa.',
    );
  }
  const window = await resolver.resolveWithManager(manager, {
    tenantId,
    organizationSiteId,
    technicianId,
    dateLocal,
    timezone,
  });
  if (window.status !== 'OPEN' || !window.startTime || !window.endTime) {
    return { window: null };
  }
  const open = { startTime: window.startTime, endTime: window.endTime };
  return isScheduleRangeWithinOperatingWindow(startAt, endAt, timezone, open)
    ? null
    : { window: open };
}
