import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { OrganizationBusinessHoursException, runInTenantSchema } from '@iwana/db';
import type { WfmCalendarClosure } from '@iwana/shared';
import { DataSource } from 'typeorm';
import { listClosuresInRange } from './business-hours-closure';
import { BusinessHoursClosuresReadPort } from './business-hours-closures-read.port';

@Injectable()
export class BusinessHoursClosuresReadAdapter extends BusinessHoursClosuresReadPort {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    super();
  }

  async listClosures(input: {
    tenantId: string;
    schemaName: string;
    from: string;
    to: string;
    organizationSiteId: string | null;
  }): Promise<WfmCalendarClosure[]> {
    // Los recurrentes no se filtran por fecha en SQL (su año guardado no cuenta): se leen todos los cierres.
    const rows = await runInTenantSchema(this.dataSource, input.schemaName, (qr) =>
      qr.manager.getRepository(OrganizationBusinessHoursException).find({
        where: { tenantId: input.tenantId, isOpen: false },
      }),
    );
    return listClosuresInRange(rows, input.from, input.to, input.organizationSiteId);
  }
}
