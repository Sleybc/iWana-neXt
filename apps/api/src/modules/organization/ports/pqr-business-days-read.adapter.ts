import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { OrganizationCompanyBusinessHours, runInTenantSchema } from '@iwana/db';
import { BusinessHoursWeekday, isPqrSaturdayBusinessDay } from '@iwana/shared';
import { DataSource } from 'typeorm';
import { PqrBusinessDaysReadPort } from './pqr-business-days-read.port';

@Injectable()
export class PqrBusinessDaysReadAdapter extends PqrBusinessDaysReadPort {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    super();
  }

  async isSaturdayBusinessDay(input: { tenantId: string; schemaName: string }): Promise<boolean> {
    const rows = await runInTenantSchema(this.dataSource, input.schemaName, (qr) =>
      qr.manager.getRepository(OrganizationCompanyBusinessHours).find({
        where: { tenantId: input.tenantId, weekday: BusinessHoursWeekday.SATURDAY },
      }),
    );
    return isPqrSaturdayBusinessDay(rows);
  }
}
