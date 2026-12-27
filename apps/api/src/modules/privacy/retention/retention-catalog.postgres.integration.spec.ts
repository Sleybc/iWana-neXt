/**
 * Listado y cambio de plazos de conservación sobre el catálogo que siembran las migraciones
 * (CA-23): incluye la categoría sin plazo definido (0 años).
 */
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { dataSourceOptions, TenantContext } from '@iwana/db';
import { updateRetentionPolicySchema } from '@iwana/shared';
import { RetentionPolicyEntity } from '../entities/retention-policy.entity';
import { RetentionController } from './retention.controller';
import { RetentionService } from './retention.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;

describeWithDb('Plazos de conservación sembrados en PostgreSQL real', () => {
  let dataSource: DataSource;
  let controller: RetentionController;
  const tenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_ret_');
  const tenantSlug = `retention-${tenantId.slice(0, 8)}`;
  const run = <T>(fn: () => Promise<T>) =>
    TenantContext.run({ tenantId, schemaName, tenantSlug }, fn);

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [RetentionPolicyEntity],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 2, min: 1 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Conservación sintética', $2, $3, 'INACTIVE', 'retention@example.invalid')`,
      [tenantId, tenantSlug, schemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    controller = new RetentionController(new RetentionService(dataSource));
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    await dataSource.destroy();
  });

  it('lista todo lo sembrado, con 0 años en la categoría sin plazo', async () => {
    const { data } = await run(() => controller.list());

    expect(data.map((policy) => [policy.category, policy.years])).toEqual(
      expect.arrayContaining([
        ['LOGS_IP_CONEXION', 0],
        ['FACTURACION_SOPORTES_CONTABLES', 10],
      ]),
    );
    expect(data.length).toBeGreaterThanOrEqual(6);
  });

  it('no deja cambiar la categoría sin plazo definido', async () => {
    const dto = updateRetentionPolicySchema.parse({ category: 'LOGS_IP_CONEXION', years: 1 });

    await expect(run(() => controller.extend(dto))).rejects.toThrow('sin plazo definido');
    const { data } = await run(() => controller.list());
    expect(data.find((policy) => policy.category === 'LOGS_IP_CONEXION')?.years).toBe(0);
  });
});
