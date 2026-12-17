import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import { PlanActiveContractsCountReadAdapter } from './plan-active-contracts-count-read.adapter';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const databaseName = dataSourceOptions.database;
const safeDatabaseName =
  typeof databaseName === 'string' && /^(test|iwana_it_[a-z0-9_]+)$/u.test(databaseName);
const describeWithDb = dbAvailable && safeDatabaseName ? describe : describe.skip;
if (!safeDatabaseName) {
  console.warn(
    `[plan-contracts-count-integration] describe.skip: DB_NAME=${String(databaseName)}; se requiere test o iwana_it_* .`,
  );
}

function quoteIdentifier(value: string): string {
  return `"${value.replace(/"/gu, '""')}"`;
}

describeWithDb('PlanActiveContractsCountReadAdapter contra PostgreSQL real', () => {
  let dataSource: DataSource;
  let adapter: PlanActiveContractsCountReadAdapter;
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_plan_count_it_');
  const context = { tenantId, schemaName, tenantSlug: `plan-count-${tenantId.slice(0, 8)}` };
  const inContext = <T>(fn: () => Promise<T>) => TenantContext.run(context, fn);

  async function insertSubscriber(ownerTenantId: string): Promise<string> {
    const id = randomUUID();
    await runInTenantSchema(dataSource, schemaName, (qr) =>
      qr.query(
        `INSERT INTO subscribers (
           id, tenant_id, party_id, person_type, customer_segment, document_type,
           document_number_encrypted, first_name, last_name, stratum, business_name, address,
           vat_treatment, rut_responsibilities, created_by
         ) VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', 'sintetico-cifrado', 'Titular',
                   'Sintético', 3, NULL, 'Dirección sintética', 'STANDARD', ARRAY[]::text[], $4)`,
        [id, ownerTenantId, randomUUID(), randomUUID()],
      ),
    );
    return id;
  }

  async function insertContract(input: {
    planId: string;
    status?: 'DRAFT' | 'ACTIVE' | 'SUSPENDED' | 'TERMINATED' | 'ARCHIVED';
    tenantId?: string;
    deleted?: boolean;
  }): Promise<void> {
    const owner = input.tenantId ?? tenantId;
    const subscriberId = await insertSubscriber(owner);
    const status = input.status ?? 'ACTIVE';
    await runInTenantSchema(dataSource, schemaName, (qr) =>
      qr.query(
        `INSERT INTO contracts (
           id, tenant_id, subscriber_id, status, terminated_at, billing_cycle_day, start_date,
           plan_id, plan_snapshot_json, deleted_at
         ) VALUES (
           $1, $2, $3, $4, $5, 15, '2026-01-01', $6,
           '{"name":"Plan sintético","monthlyPrice":"85000.00"}'::jsonb, $7
         )`,
        [
          randomUUID(),
          owner,
          subscriberId,
          status,
          status === 'TERMINATED' || status === 'ARCHIVED' ? '2026-11-14T17:00:00-05:00' : null,
          input.planId,
          input.deleted ? '2026-12-01T00:00:00.000Z' : null,
        ],
      ),
    );
  }

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 3, min: 1 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [
        tenantId,
        'Conteo de contratos por plan sintético',
        context.tenantSlug,
        schemaName,
        'plan-count@example.invalid',
      ],
    );
    await dataSource.query(`CREATE SCHEMA ${quoteIdentifier(schemaName)}`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, context.tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    adapter = new PlanActiveContractsCountReadAdapter(dataSource);
  }, 180_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${quoteIdentifier(schemaName)} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  it('cuenta solo ACTIVE sin borrar de la empresa, agrupado por plan, y 0 al plan sin contratos', async () => {
    const planA = randomUUID();
    const planB = randomUUID();
    const planEmpty = randomUUID();
    await insertContract({ planId: planA });
    await insertContract({ planId: planA });
    await insertContract({ planId: planB });
    // Otros estados, un contrato borrado y uno de otra empresa no cuentan.
    await insertContract({ planId: planA, status: 'DRAFT' });
    await insertContract({ planId: planA, status: 'SUSPENDED' });
    await insertContract({ planId: planA, status: 'TERMINATED' });
    await insertContract({ planId: planA, status: 'ARCHIVED' });
    await insertContract({ planId: planA, deleted: true });
    await insertContract({ planId: planA, tenantId: otherTenantId });
    await insertContract({ planId: planB, tenantId: otherTenantId });

    const counts = await inContext(() => adapter.countActiveByPlanIds([planA, planB, planEmpty]));

    expect(Object.fromEntries(counts)).toEqual({ [planA]: 2, [planB]: 1, [planEmpty]: 0 });
  });

  it('desde la empresa del otro contexto solo ve sus propios contratos', async () => {
    const plan = randomUUID();
    await insertContract({ planId: plan, tenantId: otherTenantId });

    const own = await inContext(() => adapter.countActiveByPlanIds([plan]));
    const other = await TenantContext.run({ ...context, tenantId: otherTenantId }, () =>
      adapter.countActiveByPlanIds([plan]),
    );

    expect(own.get(plan)).toBe(0);
    expect(other.get(plan)).toBe(1);
  });

  it('un plan_id heredado que no es UUID no rompe la consulta ni suma a un plan del catálogo', async () => {
    const plan = randomUUID();
    await insertContract({ planId: 'plan-heredado-fibra-100' });
    await insertContract({ planId: plan });

    const counts = await inContext(() =>
      adapter.countActiveByPlanIds([plan, 'plan-heredado-fibra-100', 'no-es-uuid']),
    );

    expect(counts.get(plan)).toBe(1);
    expect(counts.get('plan-heredado-fibra-100')).toBe(1);
    expect(counts.get('no-es-uuid')).toBe(0);
  });

  it('un plan_id guardado en mayúsculas cuenta para el plan del catálogo', async () => {
    const plan = randomUUID();
    await insertContract({ planId: plan.toUpperCase() });

    const counts = await inContext(() => adapter.countActiveByPlanIds([plan]));

    expect(counts.get(plan)).toBe(1);
  });
});
