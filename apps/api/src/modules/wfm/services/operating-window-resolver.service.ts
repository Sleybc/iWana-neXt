import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  OrganizationBusinessHoursException,
  OrganizationCompanyBusinessHours,
  runInTenantSchema,
  TenantContext,
} from '@iwana/db';
import { BusinessHoursWeekday } from '@iwana/shared';
import { findClosureForDate } from '../../organization/ports/business-hours-closure';
import { SiteBusinessHoursReadPort } from '../../organization/ports/site-business-hours-read.port';

export interface ResolveOperatingWindowInput {
  tenantId: string;
  organizationSiteId?: string | null;
  technicianId?: string | null;
  dateLocal: string;
  timezone: string;
}

export interface OperatingWindowResult {
  status: 'OPEN' | 'CLOSED';
  source: 'HOLIDAY_BLACKOUT' | 'SITE_HOURS' | 'COMPANY_HOURS' | 'MISSING_CONFIGURATION';
  startTime: string | null;
  endTime: string | null;
  reason: string | null;
}

@Injectable()
export class OperatingWindowResolverService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly siteHoursReadPort: SiteBusinessHoursReadPort,
  ) {}

  async resolve(input: ResolveOperatingWindowInput): Promise<OperatingWindowResult> {
    const { schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      this.resolveWithManager(qr.manager, input),
    );
  }

  async resolveWithManager(
    manager: Pick<EntityManager, 'find' | 'findOne'>,
    input: ResolveOperatingWindowInput,
  ): Promise<OperatingWindowResult> {
    const weekday = toBusinessHoursWeekday(input.dateLocal);

    const blackout = await this.findHolidayBlackout(manager, input);
    if (blackout) {
      return {
        status: 'CLOSED',
        source: 'HOLIDAY_BLACKOUT',
        startTime: null,
        endTime: null,
        reason: blackout.name,
      };
    }

    if (input.organizationSiteId) {
      const siteHours = await this.siteHoursReadPort.findDayWithManager(manager, {
        tenantId: input.tenantId,
        siteId: input.organizationSiteId,
        weekday,
      });

      if (siteHours) {
        return this.toBusinessHoursResult(
          'SITE_HOURS',
          siteHours.isOpen,
          siteHours.opensAt,
          siteHours.closesAt,
          'La sede operativa está cerrada para la fecha consultada.',
        );
      }
    }

    const companyHours = await manager.findOne(OrganizationCompanyBusinessHours, {
      where: { tenantId: input.tenantId, weekday },
    });
    if (companyHours) {
      return this.toBusinessHoursResult(
        'COMPANY_HOURS',
        companyHours.isOpen,
        companyHours.opensAt,
        companyHours.closesAt,
        'La empresa está cerrada para la fecha consultada.',
      );
    }

    return {
      status: 'CLOSED',
      source: 'MISSING_CONFIGURATION',
      startTime: null,
      endTime: null,
      reason: 'No existe una configuración de horario operativo para la fecha consultada.',
    };
  }

  private async findHolidayBlackout(
    manager: Pick<EntityManager, 'find'>,
    input: ResolveOperatingWindowInput,
  ): Promise<OrganizationBusinessHoursException | null> {
    const exceptions = await manager.find(OrganizationBusinessHoursException, {
      where: { tenantId: input.tenantId },
    });

    return findClosureForDate(exceptions, input.dateLocal, input.organizationSiteId ?? null);
  }

  private toBusinessHoursResult(
    source: OperatingWindowResult['source'],
    isEnabled: boolean,
    startTime: string | null,
    endTime: string | null,
    closedReason: string,
  ): OperatingWindowResult {
    return {
      status: isEnabled ? 'OPEN' : 'CLOSED',
      source,
      startTime: isEnabled ? startTime : null,
      endTime: isEnabled ? endTime : null,
      reason: isEnabled ? null : closedReason,
    };
  }
}

function toBusinessHoursWeekday(dateLocal: string): BusinessHoursWeekday {
  const day = new Date(`${dateLocal}T12:00:00.000Z`).getUTCDay();

  switch (day) {
    case 0:
      return BusinessHoursWeekday.SUNDAY;
    case 1:
      return BusinessHoursWeekday.MONDAY;
    case 2:
      return BusinessHoursWeekday.TUESDAY;
    case 3:
      return BusinessHoursWeekday.WEDNESDAY;
    case 4:
      return BusinessHoursWeekday.THURSDAY;
    case 5:
      return BusinessHoursWeekday.FRIDAY;
    default:
      return BusinessHoursWeekday.SATURDAY;
  }
}
