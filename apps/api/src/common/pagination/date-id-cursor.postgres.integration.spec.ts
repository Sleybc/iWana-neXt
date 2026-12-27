/**
 * Cursor (fecha, id) contra PostgreSQL real: `timestamptz` guarda microsegundos y el cursor viaja con
 * milisegundos. Recorre todos los listados que lo usan; los mocks de QueryBuilder no ven la pérdida.
 */
import { randomUUID } from 'node:crypto';
import { DataSource, getMetadataArgsStorage, type QueryRunner } from 'typeorm';
import { dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../packages/database/test/ephemeral-schema';
import { AuditQueryService } from '../../modules/audit/audit-query.service';
import { PlatformAuditService } from '../../modules/audit/platform-audit.service';
import { CatalogService } from '../../modules/commercial/services/catalog.service';
import { CompatibilityService } from '../../modules/commercial/services/compatibility.service';
import { PromotionService } from '../../modules/commercial/services/promotion.service';
import { CycleCountService } from '../../modules/inventory/services/cycle-count.service';
import { InventoryItemService } from '../../modules/inventory/services/inventory-item.service';
import { PurchasingQueryService } from '../../modules/inventory/services/purchasing-query.service';
import { SerializedAssetService } from '../../modules/inventory/services/serialized-asset.service';
import { StockBalanceService } from '../../modules/inventory/services/stock-balance.service';
import { StockIssueService } from '../../modules/inventory/services/stock-issue.service';
import { StockLocationService } from '../../modules/inventory/services/stock-location.service';
import { TaxApplicationService } from '../../modules/taxation/services/tax-application.service';
import { dateIdDescCursorParams, dateIdDescCursorWhere, decodeDateIdCursor } from './cursor-codec';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const databaseName = dataSourceOptions.database;
const safeDatabaseName =
  typeof databaseName === 'string' && /^(test|iwana_it_[a-z0-9_]+)$/u.test(databaseName);
const describeWithDb = dbAvailable && safeDatabaseName ? describe : describe.skip;

const LIMIT = 5;
/** 12 filas del mismo instante, 3 del mismo milisegundo y una a cada lado. */
const TIMESTAMPS = [
  '2026-01-05 10:00:00.124000+00',
  '2026-01-05 10:00:00.123999+00',
  '2026-01-05 10:00:00.123457+00',
  ...Array<string>(12).fill('2026-01-05 10:00:00.123456+00'),
  '2026-01-05 10:00:00.123000+00',
  '2026-01-05 10:00:00.122999+00',
];

type Page = { ids: string[]; total: number; nextCursor: string | null };
type ListPage = (cursor?: string) => Promise<Page>;

describeWithDb('Cursor (fecha, id) con microsegundos en PostgreSQL real', () => {
  let dataSource: DataSource;
  const tenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_datecur_it_');
  const context = { tenantId, schemaName, tenantSlug: `datecur-it-${tenantId.slice(0, 8)}` };
  const none = undefined as never;

  const page = (result: {
    data: { id: string }[];
    meta: { total: number; nextCursor: string | null };
  }): Page => ({
    ids: result.data.map((row) => row.id),
    total: result.meta.total,
    nextCursor: result.meta.nextCursor,
  });
  const args = (cursor?: string) => ({ limit: LIMIT, ...(cursor ? { cursor } : {}) });

  /** tabla, columna de orden, índice que sirve el orden (si existe) y listado real. */
  const lists: [string, string, string | null, (query: never) => Promise<Page>][] = [
    [
      'catalog_items',
      'updated_at',
      'idx_pag_catalog_items_updated_id',
      async (query: object) =>
        page(
          await new CatalogService(dataSource, none, {
            countActiveByPlanIds: async () => new Map(),
          }).findAll({ ...query, sort: 'RECENTLY_UPDATED' }),
        ),
    ],
    [
      'catalog_promotions',
      'valid_from',
      null,
      async (query) => page(await new PromotionService(dataSource, none).findAll(query)),
    ],
    [
      'catalog_compatibility_rules',
      'created_at',
      null,
      async (query) => page(await new CompatibilityService(dataSource).findAll(query)),
    ],
    [
      'stock_balances',
      'updated_at',
      'idx_pag_stock_balances_updated_id',
      async (query) => page(await new StockBalanceService(dataSource).list(query)),
    ],
    [
      'stock_counts',
      'created_at',
      'idx_pag_stock_counts_created_id',
      async (query) => page(await new CycleCountService(dataSource, none, none).list(query)),
    ],
    [
      'stock_issues',
      'created_at',
      'idx_pag_stock_issues_created_id',
      async (query) =>
        page(await new StockIssueService(dataSource, none, none, none, none).list(query)),
    ],
    [
      'purchase_requests',
      'created_at',
      'idx_pag_purchase_requests_created_id',
      async (query) =>
        page(await new PurchasingQueryService(dataSource, none, none, none).listRequests(query)),
    ],
    [
      'serialized_assets',
      'updated_at',
      'idx_pag_serialized_assets_updated_id',
      async (query) =>
        page(await new SerializedAssetService(dataSource, none, none, none, none).list(query)),
    ],
    [
      'stock_locations',
      'created_at',
      'idx_pag_stock_locations_created_id',
      async (query) => page(await new StockLocationService(dataSource).list(query)),
    ],
    [
      'inventory_items',
      'created_at',
      'idx_pag_inventory_items_created_id',
      async (query) =>
        page(await new InventoryItemService(dataSource, none, none, none, none).list(query)),
    ],
    [
      'tax_rule_applications',
      'created_at',
      null,
      async (query) =>
        page(await new TaxApplicationService(dataSource, none).listApplications(query)),
    ],
    [
      'tax_rules',
      'created_at',
      null,
      async (query) => page(await new TaxApplicationService(dataSource, none).listRules(query)),
    ],
    [
      'audit_logs',
      'created_at',
      'idx_pag_audit_logs_created_id',
      async (query) => {
        const service = new AuditQueryService(
          dataSource,
          {
            resolveMany: async () => new Map(),
            systemActor: () => ({ id: null, type: 'system', displayName: 'Sistema' }),
          } as never,
          {} as never,
          {} as never,
        );
        const result = await service.query(query);
        return page({ data: result.data, meta: result });
      },
    ],
  ];

  const listPage =
    (list: (query: never) => Promise<Page>): ListPage =>
    (cursor) =>
      TenantContext.run(context, () => list(args(cursor) as never));

  async function walk(list: ListPage): Promise<{ ids: string[]; totals: number[] }> {
    const ids: string[] = [];
    const totals: number[] = [];
    let cursor: string | undefined;
    do {
      const result = await list(cursor);
      ids.push(...result.ids);
      totals.push(result.total);
      cursor = result.nextCursor ?? undefined;
    } while (cursor && totals.length < TIMESTAMPS.length);
    return { ids, totals };
  }

  const inTenant = <T>(work: (qr: QueryRunner) => Promise<T>) =>
    runInTenantSchema(dataSource, schemaName, work);

  /**
   * Deja en `table` una fila por instante. Aquí solo importan fecha e id: se quitan CHECK y FK del
   * schema efímero y las columnas obligatorias se rellenan por tipo.
   */
  async function seed(table: string, dateColumn: string): Promise<void> {
    await inTenant(async (qr) => {
      const constraints: { conname: string }[] = await qr.query(
        `SELECT conname FROM pg_constraint WHERE conrelid = $1::regclass AND contype IN ('c', 'f')`,
        [table],
      );
      for (const { conname } of constraints) {
        await qr.query(`ALTER TABLE ${table} DROP CONSTRAINT "${conname}"`);
      }
      if (table !== 'audit_logs') await qr.query(`DELETE FROM ${table}`);
      const required: { name: string; type: string; max: number | null; label: string | null }[] =
        await qr.query(
          `SELECT column_name AS name, data_type AS type, character_maximum_length AS max,
                (SELECT enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
                  WHERE t.typname = udt_name AND t.typnamespace = $1::text::regnamespace
                  ORDER BY enumsortorder LIMIT 1) AS label
           FROM information_schema.columns
          WHERE table_schema = $1::text AND table_name = $2 AND is_nullable = 'NO'
            AND column_default IS NULL AND column_name <> ALL($3)`,
          [schemaName, table, ['id', 'tenant_id', 'category_id', dateColumn]],
        );
      const fill = ({ type, max, label }: (typeof required)[number]): unknown => {
        if (label !== null) return label;
        if (type === 'uuid') return randomUUID();
        if (type.startsWith('character') || type === 'text') {
          return randomUUID().slice(0, max ?? undefined);
        }
        if (type === 'boolean') return true;
        if (type === 'jsonb') return '{}';
        if (type === 'date' || type.startsWith('timestamp')) return '2026-01-05';
        return 1;
      };
      const [category] =
        table === 'inventory_items'
          ? await qr.query(
              `INSERT INTO inventory_categories (tenant_id, code, name, code_prefix)
               VALUES ($1, 'DATECUR', 'Cursor', 'ZQX') RETURNING id`,
              [tenantId],
            )
          : [];
      for (const date of TIMESTAMPS) {
        const values: Record<string, unknown> = {
          id: randomUUID(),
          tenant_id: tenantId,
          [dateColumn]: date,
          ...Object.fromEntries(required.map((column) => [column.name, fill(column)])),
          ...(category ? { category_id: category.id } : {}),
        };
        const columns = Object.keys(values);
        await qr.query(
          `INSERT INTO ${table} (${columns.join(', ')})
           VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')})`,
          Object.values(values),
        );
      }
    });
  }

  const expectedIds = async (table: string, dateColumn: string): Promise<string[]> =>
    inTenant(async (qr) => {
      const rows: { id: string }[] = await qr.query(
        `SELECT id FROM ${table} ORDER BY ${dateColumn} DESC, id DESC`,
      );
      return rows.map((row) => row.id);
    });

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      // Todas las entidades que cargan los servicios importados.
      entities: getMetadataArgsStorage().tables.map((table) => table.target as never),
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 3, min: 1 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Cursor sintético', $2, $3, 'ACTIVE', 'cursor-it@example.invalid')`,
      [tenantId, context.tenantSlug, schemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, context.tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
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

  it.each(lists)(
    '%s: recorre todas las filas, sin saltos ni repetidos',
    async (table, dateColumn, index, list) => {
      await seed(table, dateColumn);
      const expected = await expectedIds(table, dateColumn);
      expect(expected).toHaveLength(TIMESTAMPS.length);

      const { ids, totals } = await walk(listPage(list));

      expect(ids).toEqual(expected);
      expect(totals).toEqual([17, 17, 17, 17]);

      if (!index) return;
      // El orden y el corte por cursor siguen saliendo del índice, sin ordenar en memoria.
      const cursor = (await listPage(list)()).nextCursor!;
      const plan = await inTenant(async (qr) => {
        await qr.query('SET LOCAL enable_seqscan = off');
        await qr.query('SET LOCAL enable_bitmapscan = off');
        const { invCursorDate, invCursorId } = dateIdDescCursorParams(cursor);
        const where = dateIdDescCursorWhere(table, 't', dateColumn)
          .replaceAll(':invCursorDate', `'${invCursorDate}'`)
          .replaceAll(':invCursorId', `'${invCursorId}'`);
        const rows: { 'QUERY PLAN': string }[] = await qr.query(
          `EXPLAIN SELECT * FROM ${table} t WHERE ${where}
            ${table === 'catalog_items' ? 'AND t.deleted_at IS NULL' : ''}
            ORDER BY t.${dateColumn} DESC, t.id DESC LIMIT ${LIMIT}`,
        );
        return rows.map((row) => row['QUERY PLAN']).join('\n');
      });
      expect(plan).toContain(`using ${index}`);
      expect(plan).toMatch(/Index Cond: \(ROW\(/u);
      expect(plan).not.toContain('Sort');
    },
  );

  it.each([
    ['borrada', `DELETE FROM stock_balances WHERE id = $1`],
    ['actualizada', `UPDATE stock_balances SET updated_at = now() WHERE id = $1`],
  ])(
    'fila del cursor %s entre páginas: no se pierde ninguna de las que faltaban',
    async (_, sql) => {
      await seed('stock_balances', 'updated_at');
      const list = listPage(async (query) =>
        page(await new StockBalanceService(dataSource).list(query)),
      );
      const first = await list();
      const pending = (await expectedIds('stock_balances', 'updated_at')).slice(LIMIT);
      await inTenant((qr) => qr.query(sql, [first.ids.at(-1)]));

      const seen: string[] = [];
      let cursor = first.nextCursor;
      for (let request = 0; cursor && request < TIMESTAMPS.length; request += 1) {
        const next = await list(cursor);
        seen.push(...next.ids);
        cursor = next.nextCursor;
      }

      expect(cursor).toBeNull();
      expect(seen).toEqual(expect.arrayContaining(pending));
      expect(new Set(seen).size).toBe(seen.length);
    },
  );

  it('el cursor conserva su formato: fecha ISO con milisegundos e id', async () => {
    await seed('stock_balances', 'updated_at');
    const first = await listPage(async (query) =>
      page(await new StockBalanceService(dataSource).list(query)),
    )();
    expect(decodeDateIdCursor(first.nextCursor!)).toEqual({
      d: '2026-01-05T10:00:00.123Z',
      i: first.ids.at(-1),
    });
  });

  it('platform_audit_logs: recorre todas las filas, sin saltos ni repetidos', async () => {
    const entityType = `ItCursor${tenantId.slice(0, 8)}`;
    const qr = dataSource.createQueryRunner();
    await qr.connect();
    // El registro es inmutable: la prueba se deshace con la transacción.
    await qr.startTransaction();
    try {
      for (const date of TIMESTAMPS) {
        await qr.query(
          `INSERT INTO public.platform_audit_logs (id, action, entity_type, entity_id, created_at)
           VALUES ($1, 'CREATE', $2, $3, $4)`,
          [randomUUID(), entityType, randomUUID(), date],
        );
      }
      const expected: { id: string }[] = await qr.query(
        `SELECT id FROM public.platform_audit_logs WHERE entity_type = $1
          ORDER BY created_at DESC, id DESC`,
        [entityType],
      );
      const service = new PlatformAuditService(
        qr.manager as unknown as DataSource,
        {
          resolveMany: async () => new Map(),
          systemActor: () => ({ id: null, type: 'system', displayName: 'Sistema' }),
        } as never,
      );
      const { ids, totals } = await walk(async (cursor) => {
        const result = await service.query({ ...args(cursor), entityType });
        return page({ data: result.data, meta: result });
      });
      expect(ids).toEqual(expected.map((row) => row.id));
      expect(totals).toEqual([17, 17, 17, 17]);
    } finally {
      await qr.rollbackTransaction();
      await qr.release();
    }
  });
});
