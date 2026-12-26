import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { SeedInstallationEquipmentCategory2450000000245 } from './245_seed_installation_equipment_category';
import { applyTenantMigrationsInOrder, createTenantDataSource } from './runner';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

/**
 * Migracion 245 contra PostgreSQL real. La empresa se crea como en el alta: fila en
 * `public.tenants`, schema vacio y la cadena completa de migraciones tenant.
 */
const SCHEMA = ephemeralSchemaName('tenant_it245_');
const TENANT_ID = randomUUID();
/** Codigo que exige la plantilla de instalacion (131). */
const CODE = 'CPE';
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;

if (dbAvailable && !/^(dbiw|test|iwana_it_[a-z0-9_]+)$/u.test(process.env['DB_NAME'] ?? '')) {
  throw new Error('Integracion 245: DB_NAME debe ser dbiw, test o iwana_it_*.');
}

interface CategoryRow {
  id: string;
  code: string;
  code_prefix: string;
  name: string;
  description: string | null;
  status: string;
}

describeWithDb('245 siembra la categoria de equipos de cliente', () => {
  let base: DataSource;
  let tenantDataSource: DataSource;
  let runner: QueryRunner;
  /** Lo que dejo la cadena completa, antes de que las pruebas limpien las tablas. */
  let afterProvisioning: CategoryRow[];
  const migration = new SeedInstallationEquipmentCategory2450000000245();

  const categories = (): Promise<CategoryRow[]> =>
    runner.query(
      `SELECT id, code, code_prefix, name, description, status::text AS status
         FROM inventory_categories ORDER BY code`,
    );

  const seeded = async (): Promise<CategoryRow> =>
    (await categories()).find((row) => row.code === CODE)!;

  const addCategory = async (code: string, prefix: string, name: string, status = 'ACTIVE') => {
    const [row] = (await runner.query(
      `INSERT INTO inventory_categories (tenant_id, code, code_prefix, name, status)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [TENANT_ID, code, prefix, name, status],
    )) as Array<{ id: string }>;
    return row!.id;
  };

  const addProduct = (categoryId: string) =>
    runner.query(
      `INSERT INTO inventory_items
         (tenant_id, sku, name, category, tracking_mode, unit_of_measure, category_id)
       VALUES ($1, $2, 'Equipo sintetico', 'CPE', 'SERIALIZED', 'UNIT', $3)`,
      [TENANT_ID, `IT245-${randomUUID().slice(0, 8)}`, categoryId],
    );

  beforeAll(async () => {
    const credentials = resolveMigrationDbCredentials();
    base = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? 'localhost',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5432', 10),
      username: credentials.username,
      password: credentials.password,
      database: process.env['DB_NAME'] ?? '',
      synchronize: false,
      logging: false,
      extra: { max: 2, connectionTimeoutMillis: 5_000 },
    });
    await base.initialize();
    await base.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, contact_email)
       VALUES ($1, 'Integration tenant 245', $2, $3, $4)`,
      [TENANT_ID, `${SCHEMA}-slug`, SCHEMA, `${SCHEMA}@invalid.example`],
    );
    await base.query(`CREATE SCHEMA "${SCHEMA}"`);

    tenantDataSource = createTenantDataSource(base, SCHEMA);
    await tenantDataSource.initialize();
    await applyTenantMigrationsInOrder(tenantDataSource);

    runner = tenantDataSource.createQueryRunner();
    await runner.connect();
    await runner.query(`SET search_path TO "${SCHEMA}"`);
    afterProvisioning = await categories();
  });

  afterAll(async () => {
    try {
      await runner?.release();
      if (tenantDataSource?.isInitialized) await tenantDataSource.destroy();
    } finally {
      if (base?.isInitialized) {
        await base.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
        await base.query('DELETE FROM public.tenants WHERE id = $1', [TENANT_ID]);
        await base.destroy();
      }
    }
  });

  /** Deja el tenant sin categorias, como estaba antes de la 245. */
  beforeEach(async () => {
    await runner.query('DELETE FROM inventory_items');
    await runner.query('DELETE FROM inventory_categories');
  });

  it('la empresa nueva nace con la categoria que exige la plantilla de instalacion', async () => {
    expect(afterProvisioning).toEqual([
      {
        id: expect.any(String),
        code: CODE,
        code_prefix: 'CPE',
        name: 'Equipos de cliente',
        description: 'Equipos que el técnico instala y registra en el sitio del cliente',
        status: 'ACTIVE',
      },
    ]);
    const requirements = (await runner.query(
      `SELECT DISTINCT config->>'itemCategory' AS code
         FROM execution_order_template_requirements WHERE kind = 'MATERIAL'
          AND config ? 'itemCategory'`,
    )) as Array<{ code: string }>;
    expect(requirements).toEqual([{ code: CODE }]);
  });

  it('volver a ejecutarla no cambia nada', async () => {
    await migration.up(runner);
    const first = await categories();

    await migration.up(runner);

    expect(await categories()).toEqual(first);
  });

  it('respeta la categoria CPE propia, con su nombre, prefijo y estado', async () => {
    await addCategory('CPE', 'ONT', 'Mis equipos', 'INACTIVE');
    const own = await categories();

    await migration.up(runner);
    await migration.down(runner);

    expect(await categories()).toEqual(own);
  });

  it('con el prefijo ocupado usa el siguiente libre sin tocar el existente', async () => {
    await addCategory('OTRA', 'CPE', 'Otra');
    await addCategory('MAS', 'CP1', 'Mas');

    await migration.up(runner);

    expect((await seeded()).code_prefix).toBe('CP2');
    expect((await categories()).map((row) => [row.code, row.code_prefix])).toEqual([
      ['CPE', 'CP2'],
      ['MAS', 'CP1'],
      ['OTRA', 'CPE'],
    ]);
  });

  it('con el nombre ocupado usa uno distinguible sin renombrar la otra', async () => {
    await addCategory('CLIENTE', 'CLI', ' equipos de CLIENTE ');

    await migration.up(runner);
    expect((await seeded()).name).toBe('Equipos de cliente (instalación)');

    await runner.query('DELETE FROM inventory_categories WHERE code = $1', ['CPE']);
    await addCategory('CLIENTE2', 'CL2', 'Equipos de cliente (instalación)');
    await migration.up(runner);

    expect((await seeded()).name).toBe('Equipos de cliente (instalación 2)');
    expect((await categories()).map((row) => row.name)).toContain(' equipos de CLIENTE ');
  });

  it('down borra solo la sembrada y up la repone con el mismo id', async () => {
    await addCategory('OTRA', 'OTR', 'Otra');
    await migration.up(runner);
    const { id } = await seeded();

    await migration.down(runner);
    expect((await categories()).map((row) => row.code)).toEqual(['OTRA']);
    await migration.down(runner);
    await migration.up(runner);

    expect((await seeded()).id).toBe(id);
  });

  it('down no borra nada si la categoria ya tiene productos', async () => {
    await migration.up(runner);
    await addProduct((await seeded()).id);

    await expect(migration.down(runner)).rejects.toThrow(
      /la categoria de equipos de cliente ya tiene 1 producto\(s\)/u,
    );

    expect(await categories()).toHaveLength(1);
  });
});
