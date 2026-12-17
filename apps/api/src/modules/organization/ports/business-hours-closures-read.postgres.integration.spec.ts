/**
 * Lectura de cierres y festivos contra PostgreSQL real con dos schemas efímeros y toda la cadena de
 * migraciones tenant: aislamiento entre empresas, `date` tal como lo entrega el driver y un
 * recurrente guardado con el año 2000. Sin PII: ids sintéticos.
 */
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { dataSourceOptions, runInTenantSchema } from '@iwana/db';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { BusinessHoursClosuresReadAdapter } from './business-hours-closures-read.adapter';

const describeWithDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;

describeWithDb('BusinessHoursClosuresReadAdapter (PostgreSQL real, dos schemas)', () => {
  const tenants = [randomUUID(), randomUUID()] as const;
  const schemas = [
    ephemeralSchemaName('tenant_clo_a_'),
    ephemeralSchemaName('tenant_clo_b_'),
  ] as const;
  let dataSource: DataSource;
  let adapter: BusinessHoursClosuresReadAdapter;

  const insert = (index: 0 | 1, date: string, name: string, recurring = false, open = false) =>
    runInTenantSchema(dataSource, schemas[index], (qr) =>
      qr.query(
        `INSERT INTO organization_business_hours_exceptions
           (tenant_id, exception_date, is_recurring, is_open, opens_at, closes_at, name)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        // ck_org_bh_exceptions_window (040): un cierre sin horas; una apertura con opens_at < closes_at.
        [tenants[index], date, recurring, open, open ? '08:00' : null, open ? '12:00' : null, name],
      ),
    );

  beforeAll(async () => {
    dataSource = new DataSource({ ...dataSourceOptions, migrations: [], logging: false });
    await dataSource.initialize();
    adapter = new BusinessHoursClosuresReadAdapter(dataSource);
    for (const index of [0, 1] as const) {
      await dataSource.query(
        `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
         VALUES ($1, 'Cierres sintético', $2, $3, 'ACTIVE', 'cierres@example.invalid')`,
        [tenants[index], `cierres-${tenants[index].slice(0, 8)}`, schemas[index]],
      );
      await dataSource.query(`CREATE SCHEMA "${schemas[index]}"`);
      const tenantDataSource = createTenantDataSource(dataSource, schemas[index], 'cierres');
      await tenantDataSource.initialize();
      try {
        await applyTenantMigrationsInOrder(tenantDataSource);
      } finally {
        await tenantDataSource.destroy();
      }
    }
    await insert(0, '2026-12-25', 'Navidad A');
    await insert(0, '2000-12-31', 'Fin de año A', true);
    await insert(0, '2026-12-26', 'Apertura A', false, true);
    await insert(1, '2026-12-25', 'Navidad B');
  }, 240_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      for (const index of [0, 1] as const) {
        await dataSource.query(`DROP SCHEMA IF EXISTS "${schemas[index]}" CASCADE`);
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenants[index]]);
      }
    } finally {
      await dataSource.destroy();
    }
  });

  const read = (index: 0 | 1, from: string, to: string) =>
    adapter.listClosures({
      tenantId: tenants[index],
      schemaName: schemas[index],
      from,
      to,
      organizationSiteId: null,
    });

  it('un cierre de la empresa A no sale para B, ni con el tenant de A sobre el schema de B', async () => {
    await expect(read(0, '2026-12-24', '2026-12-26')).resolves.toEqual([
      { date: '2026-12-25', name: 'Navidad A' },
    ]);
    await expect(read(1, '2026-12-24', '2026-12-26')).resolves.toEqual([
      { date: '2026-12-25', name: 'Navidad B' },
    ]);
    await expect(
      adapter.listClosures({
        tenantId: tenants[0],
        schemaName: schemas[1],
        from: '2026-12-24',
        to: '2026-12-26',
        organizationSiteId: null,
      }),
    ).resolves.toEqual([]);
  });

  it('la fecha real del driver sale como AAAA-MM-DD, sin desfase de día', async () => {
    const rows = await runInTenantSchema(dataSource, schemas[0], (qr) =>
      qr.query(
        `SELECT exception_date FROM organization_business_hours_exceptions WHERE name = 'Navidad A'`,
      ),
    );
    expect(rows).toHaveLength(1);
    await expect(read(0, '2026-12-25', '2026-12-25')).resolves.toEqual([
      { date: '2026-12-25', name: 'Navidad A' },
    ]);
  });

  it('un recurrente guardado con el año 2000 sale en otros años y cruza diciembre y enero', async () => {
    await expect(read(0, '2027-12-30', '2028-01-02')).resolves.toEqual([
      { date: '2027-12-31', name: 'Fin de año A' },
    ]);
  });

  it('una apertura extraordinaria no se marca', async () => {
    await expect(read(0, '2026-12-26', '2026-12-26')).resolves.toEqual([]);
  });
});
