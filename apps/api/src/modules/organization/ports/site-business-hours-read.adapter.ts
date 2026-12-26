import { Injectable } from '@nestjs/common';
import { OrganizationSiteBusinessHour } from '@iwana/db';
import type { BusinessHoursWeekday } from '@iwana/shared';
import type { EntityManager } from 'typeorm';
import {
  type SiteBusinessHoursDay,
  SiteBusinessHoursReadPort,
} from './site-business-hours-read.port';

@Injectable()
export class SiteBusinessHoursReadAdapter extends SiteBusinessHoursReadPort {
  async findDayWithManager(
    manager: Pick<EntityManager, 'find'>,
    input: { tenantId: string; siteId: string; weekday: BusinessHoursWeekday },
  ): Promise<SiteBusinessHoursDay | null> {
    const week = await manager.find(OrganizationSiteBusinessHour, {
      where: { tenantId: input.tenantId, siteId: input.siteId },
    });
    if (week.length === 0) return null;
    const day = week.find((entry) => entry.weekday === input.weekday);
    return day
      ? { isOpen: day.isOpen, opensAt: day.opensAt, closesAt: day.closesAt }
      : { isOpen: false, opensAt: null, closesAt: null };
  }
}
