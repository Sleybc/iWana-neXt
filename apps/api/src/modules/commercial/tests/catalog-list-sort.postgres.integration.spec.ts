// Listado del catálogo contra PostgreSQL real: orden combinado con filtros que unen las tablas de
// detalle. Los mocks de QueryBuilder no ven los errores de TypeORM al armar esa consulta.
import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import { CatalogItemType, ChargeType, ProductCategory } from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import type { CatalogQueryDto } from '../dto/catalog-query.dto';
import { CatalogItem } from '../entities/catalog-item.entity';
import { CatalogPriceHistory } from '../entities/catalog-price-history.entity';
import { PlanDetail } from '../entities/plan-detail.entity';
import { ProductDetail } from '../entities/product-detail.entity';
import { ServiceDetail } from '../entities/service-detail.entity';
import { CatalogService } from '../services/catalog.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const databaseName = dataSourceOptions.database;
const safeDatabaseName =
  typeof databaseName === 'string' && /^(test|iwana_it_[a-z0-9_]+)$/u.test(databaseName);
const describeWithDb = dbAvailable && safeDatabaseName ? describe : describe.skip;

type Filters = Partial<CatalogQueryDto>;

describeWithDb('Comercial · orden y filtros del catálogo con PostgreSQL real', () => {
  let dataSource: DataSource;
  let catalog: CatalogService;
  const tenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_catsort_it_');
  const context = { tenantId, schemaName, tenantSlug: `catsort-it-${tenantId.slice(0, 8)}` };

  const list = (query: Filters) =>
    TenantContext.run(context, () => catalog.findAll(query as CatalogQueryDto));
  const names = (rows: { name: string }[]) => rows.map((row) => row.name);

  /** `updatedDay` fija `updated_at`: mayor es más reciente. */
  async function insertItem(
    name: string,
    type: CatalogItemType,
    isActive: boolean,
    updatedDay: number,
    detail: { table: string; columns: Record<string, unknown> },
    owner = tenantId,
  ) {
    const id = randomUUID();
    const columns = Object.keys(detail.columns);
    await runInTenantSchema(dataSource, schemaName, async (qr) => {
      await qr.query(
        `INSERT INTO catalog_items (id, tenant_id, type, name, is_active, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, owner, type, name, isActive, new Date(Date.UTC(2026, 0, updatedDay))],
      );
      await qr.query(
        `INSERT INTO ${detail.table} (item_id, ${columns.join(', ')})
         VALUES ($1, ${columns.map((_, index) => `$${index + 2}`).join(', ')})`,
        [id, ...Object.values(detail.columns)],
      );
    });
  }

  const product = (category: ProductCategory, isLoan: boolean) => ({
    table: 'product_details',
    columns: { category, is_loan: isLoan },
  });
  const service = (chargeType: ChargeType) => ({
    table: 'service_details',
    columns: { charge_type: chargeType },
  });

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [CatalogItem, PlanDetail, ProductDetail, ServiceDetail, CatalogPriceHistory],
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
        'Catálogo sintético',
        context.tenantSlug,
        schemaName,
        'catalogo-it@example.invalid',
      ],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, context.tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
      await tenantDataSource.query(`DELETE FROM "${schemaName}".catalog_items`);
    } finally {
      await tenantDataSource.destroy();
    }
    catalog = new CatalogService(dataSource, new EventEmitter2(), {
      countActiveByPlanIds: async (ids) => new Map(ids.map((id) => [id, 0])),
    });

    const { PRODUCT, SERVICE, PLAN } = CatalogItemType;
    const { NETWORKING, SECURITY, CPE } = ProductCategory;
    await insertItem('Antena', PRODUCT, false, 9, product(NETWORKING, true));
    await insertItem('Mesh', PRODUCT, true, 2, product(NETWORKING, true));
    await insertItem('Router', PRODUCT, true, 5, product(NETWORKING, true));
    await insertItem('Switch', PRODUCT, true, 7, product(NETWORKING, false));
    await insertItem('Camara', PRODUCT, true, 3, product(SECURITY, true));
    await insertItem('Bateria', PRODUCT, true, 8, product(CPE, false));
    await insertItem('Domicilio', SERVICE, false, 6, service(ChargeType.RECURRING));
    await insertItem('Soporte', SERVICE, true, 1, service(ChargeType.RECURRING));
    await insertItem('Traslado', SERVICE, true, 4, service(ChargeType.RECURRING));
    await insertItem('Visita', SERVICE, true, 10, service(ChargeType.ONE_TIME));
    for (const [name, isActive, day, speed] of [
      ['Plan 100', true, 11, 100],
      ['Plan 300', false, 12, 300],
    ] as const) {
      await insertItem(name, PLAN, isActive, day, {
        table: 'plan_details',
        columns: { download_speed_mbps: speed, upload_speed_mbps: speed, technology: 'FTTH' },
      });
    }
    // Otra empresa en el mismo schema: ninguna lista ni total debe contarla.
    await insertItem('Ajeno', PRODUCT, true, 20, product(NETWORKING, true), randomUUID());
  }, 180_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  const networking: Filters = { category: ProductCategory.NETWORKING };
  const loan: Filters = { model: 'LOAN' };
  const recurring: Filters = { charge: ChargeType.RECURRING };

  it.each<[string, Filters, string[]]>([
    [
      'CATEGORY_NAME sin filtro',
      { sort: 'CATEGORY_NAME' },
      // Seguridad, redes y CPE; al final lo que no es producto, por nombre.
      [
        'Camara',
        'Antena',
        'Mesh',
        'Router',
        'Switch',
        'Bateria',
        'Domicilio',
        'Plan 100',
        'Plan 300',
        'Soporte',
        'Traslado',
        'Visita',
      ],
    ],
    [
      'CATEGORY_NAME + category',
      { sort: 'CATEGORY_NAME', ...networking },
      ['Antena', 'Mesh', 'Router', 'Switch'],
    ],
    [
      'CATEGORY_NAME + model',
      { sort: 'CATEGORY_NAME', ...loan },
      ['Camara', 'Antena', 'Mesh', 'Router'],
    ],
    [
      'CATEGORY_NAME + charge',
      { sort: 'CATEGORY_NAME', ...recurring },
      ['Domicilio', 'Soporte', 'Traslado'],
    ],
    [
      'ACTIVE_NAME + category',
      { sort: 'ACTIVE_NAME', ...networking },
      ['Mesh', 'Router', 'Switch', 'Antena'],
    ],
    [
      'ACTIVE_NAME + model',
      { sort: 'ACTIVE_NAME', ...loan },
      ['Camara', 'Mesh', 'Router', 'Antena'],
    ],
    [
      'ACTIVE_NAME + charge',
      { sort: 'ACTIVE_NAME', ...recurring },
      ['Soporte', 'Traslado', 'Domicilio'],
    ],
    [
      'RECENTLY_UPDATED + category',
      { sort: 'RECENTLY_UPDATED', ...networking },
      ['Antena', 'Switch', 'Router', 'Mesh'],
    ],
    [
      'RECENTLY_UPDATED + model',
      { sort: 'RECENTLY_UPDATED', ...loan },
      ['Antena', 'Router', 'Camara', 'Mesh'],
    ],
    [
      'RECENTLY_UPDATED + charge',
      { sort: 'RECENTLY_UPDATED', ...recurring },
      ['Domicilio', 'Traslado', 'Soporte'],
    ],
    ['sin sort + category', networking, ['Antena', 'Mesh', 'Router', 'Switch']],
  ])('%s: mismo orden y total por página y por cursor', async (_label, query, expected) => {
    const limit = 2;
    const pages = Math.ceil(expected.length / limit);

    const byPage: string[] = [];
    for (let page = 1; page <= pages; page += 1) {
      const result = await list({ ...query, page, limit });
      expect(result.meta).toMatchObject({ total: expected.length, page, limit });
      byPage.push(...names(result.data));
    }
    expect(byPage).toEqual(expected);
    expect((await list({ ...query, page: pages + 1, limit })).data).toEqual([]);

    const byCursor: string[] = [];
    let cursor: string | undefined;
    let requests = 0;
    do {
      const result = await list({ ...query, limit, ...(cursor ? { cursor } : {}) });
      expect(result.meta).toMatchObject({ total: expected.length, limit });
      byCursor.push(...names(result.data));
      cursor = result.meta.nextCursor ?? undefined;
      requests += 1;
    } while (cursor && requests <= pages);
    expect(byCursor).toEqual(expected);
    expect(requests).toBe(pages);
  });

  it('la fila filtrada trae el ítem con su detalle y sin columnas de la consulta', async () => {
    const { data } = await list({ sort: 'ACTIVE_NAME', ...networking, page: 1, limit: 1 });
    const [unfiltered] = (await list({ name: 'Mesh', limit: 1 })).data;

    expect(data).toEqual([unfiltered]);
    expect(data[0]).toMatchObject({
      name: 'Mesh',
      type: CatalogItemType.PRODUCT,
      isActive: true,
      updatedAt: new Date(Date.UTC(2026, 0, 2)),
      category: ProductCategory.NETWORKING,
      isLoan: true,
    });
  });

  it('planes por columna: el orden calculado sigue paginando', async () => {
    const query: Filters = {
      type: CatalogItemType.PLAN,
      sortBy: 'downloadSpeedMbps',
      sortDir: 'desc',
      limit: 1,
    };
    expect(names((await list({ ...query, page: 1 })).data)).toEqual(['Plan 300']);
    expect(names((await list({ ...query, page: 2 })).data)).toEqual(['Plan 100']);
  });

  it('buscador de planes: une plan_details para buscar por tecnología y respeta el límite', async () => {
    const result = await TenantContext.run(context, () =>
      catalog.searchForPicker({
        type: CatalogItemType.PLAN,
        q: 'ftth',
        isActive: true,
        limit: 1,
      }),
    );
    expect(result.total).toBe(1);
    expect(result.data.map((row) => row.label)).toEqual(['Plan 100']);
  });
});
