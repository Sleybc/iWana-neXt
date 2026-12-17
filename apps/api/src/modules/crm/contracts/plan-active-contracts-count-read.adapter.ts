import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import type { DataSource } from 'typeorm';
import { PlanActiveContractsCountReadPort } from '../../commercial/ports/plan-active-contracts-count-read.port';
import { ContractStatus } from '../enums/contract-status.enum';

@Injectable()
export class PlanActiveContractsCountReadAdapter extends PlanActiveContractsCountReadPort {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    super();
  }

  async countActiveByPlanIds(planIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    // `contracts.plan_id` es texto y puede traer identificadores heredados que no son UUID: se
    // compara como texto en minúsculas, sin casts que aborten la transacción con 22P02.
    const ids = [...new Set(planIds.map((id) => id.toLowerCase()))];
    const counts = new Map<string, number>(ids.map((id) => [id, 0]));
    if (ids.length === 0) return counts;

    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const rows = (await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.query(
        `SELECT lower(c.plan_id) AS plan_id, COUNT(*)::int AS total
           FROM contracts c
          WHERE c.tenant_id = $1
            AND c.status = $2
            AND c.deleted_at IS NULL
            AND lower(c.plan_id) = ANY($3::text[])
          GROUP BY lower(c.plan_id)`,
        [tenantId, ContractStatus.ACTIVE, ids],
      ),
    )) as Array<{ plan_id: string; total: number }>;
    for (const row of rows) counts.set(row.plan_id, Number(row.total));
    return counts;
  }
}
