/**
 * Existencias agregadas y custodia contra PostgreSQL real.
 *
 * Ejecutar (la base debe ser desechable):
 *   DB_NAME=test IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/api test:integration -- --runTestsByPath src/modules/inventory/tests/stock-overview.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  AssetLifecycleEvent,
  InventoryCategory,
  InventoryItem,
  SerializedAsset,
  StockBalance,
  StockLocation,
  StockMovement,
  StockMovementLine,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import {
  AssetLifecycleEventType,
  InventoryItemCategory,
  InventoryItemKind,
  InventoryItemStatus,
  InventoryTrackingMode,
  STOCK_LEVELS,
  SerializedAssetStatus,
  StockLocationStatus,
  StockLocationType,
  StockMovementOrigin,
  type StockLevel,
  type StockOverviewRecord,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { ListStockOverviewQuerySchema } from '../dto/stock-overview.dto';
import { InventoryDashboardService } from '../services/inventory-dashboard.service';
import { StockOverviewService } from '../services/stock-overview.service';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

const tenant = () => {
  const id = randomUUID();
  return {
    tenantId: id,
    schemaName: ephemeralSchemaName('tenant_inv_overview_'),
    slug: `inv-overview-${id.slice(0, 8)}`,
  };
};
const tenantA = tenant();
const tenantB = tenant();
/** Filas de otra empresa dentro del schema de A: ningún predicado puede contarlas. */
const strayTenantId = randomUUID();

const loc = {
  main: randomUUID(),
  office: randomUUID(),
  tech1: randomUUID(),
  tech2: randomUUID(),
  tech3: randomUUID(),
  crew: randomUUID(),
  emptyTech: randomUUID(),
  oldTech: randomUUID(),
  site: randomUUID(),
  quarantine: randomUUID(),
};

const at = (day: string) => new Date(`${day}T12:00:00.000Z`);

(enabled ? describe : describe.skip)('existencias agregadas (DB real)', () => {
  let dataSource: DataSource;
  let service: StockOverviewService;
  const item = new Map<string, string>();

  const asTenant = <T>(context: { tenantId: string; schemaName: string }, fn: () => Promise<T>) =>
    TenantContext.run(context as never, fn);

  const list = (query: Record<string, unknown> = {}) =>
    service.list(ListStockOverviewQuerySchema.parse(query));

  const listAll = async (query: Record<string, unknown> = {}, limit = 7) => {
    const rows: StockOverviewRecord[] = [];
    for (let page = 1; ; page += 1) {
      const result = await list({ ...query, page, limit });
      rows.push(...result.data);
      if (!result.meta.hasMore) return rows;
    }
  };

  async function seed(context: typeof tenantA, ownerId: string, prefix: string) {
    await runInTenantSchema(dataSource, context.schemaName, async (qr) => {
      const m = qr.manager;
      const categoryId = randomUUID();
      await m.insert(InventoryCategory, {
        id: categoryId,
        tenantId: ownerId,
        code: `${prefix}CAT`,
        codePrefix: prefix,
        name: 'Conectores ópticos',
      });

      const location = (
        id: string,
        name: string,
        type: StockLocationType,
        status = StockLocationStatus.ACTIVE,
      ) => ({
        id,
        tenantId: ownerId,
        code: `${prefix}-${name}`,
        name,
        type,
        status,
        responsibleRefId: randomUUID(),
      });
      const own = ownerId === tenantA.tenantId;
      const L = own
        ? loc
        : (Object.fromEntries(Object.keys(loc).map((k) => [k, randomUUID()])) as typeof loc);
      await m.insert(StockLocation, [
        location(L.main, 'Bodega central', StockLocationType.MAIN_WAREHOUSE),
        location(L.office, 'Bodega norte', StockLocationType.OFFICE_STOCK),
        location(L.tech1, 'Técnico 1', StockLocationType.MOBILE_TECHNICIAN),
        location(L.tech2, 'Técnico 2', StockLocationType.MOBILE_TECHNICIAN),
        location(L.tech3, 'Técnico 3', StockLocationType.MOBILE_TECHNICIAN),
        location(L.crew, 'Cuadrilla 1', StockLocationType.MOBILE_CREW),
        location(L.emptyTech, 'Técnico vacío', StockLocationType.MOBILE_TECHNICIAN),
        location(
          L.oldTech,
          'Técnico retirado',
          StockLocationType.MOBILE_TECHNICIAN,
          StockLocationStatus.INACTIVE,
        ),
        location(L.site, 'Sitio cliente', StockLocationType.CUSTOMER_SITE),
        location(L.quarantine, 'Cuarentena', StockLocationType.QUARANTINE),
      ]);

      const addItem = async (
        key: string,
        options: {
          minimum?: number;
          reorder?: number;
          status?: InventoryItemStatus;
          serial?: boolean;
          kind?: InventoryItemKind;
          controlled?: boolean;
          balances?: Array<[string, number, number?]>;
        },
      ) => {
        const id = randomUUID();
        if (own) item.set(key, id);
        await m.insert(InventoryItem, {
          id,
          tenantId: ownerId,
          sku: `${prefix}-${key}`,
          name: `Producto ${key}`,
          category: InventoryItemCategory.CONSUMABLES,
          categoryId,
          itemKind: options.kind ?? InventoryItemKind.STOCK,
          inventoryControlled: options.controlled ?? true,
          trackingMode: options.serial
            ? InventoryTrackingMode.SERIALIZED
            : InventoryTrackingMode.CONSUMABLE,
          unitOfMeasure: 'UNIT',
          minimumStock: String(options.minimum ?? 0),
          reorderPoint: String(options.reorder ?? 0),
          status: options.status ?? InventoryItemStatus.ACTIVE,
        });
        for (const [locationId, onHand, reserved] of options.balances ?? []) {
          await m.insert(StockBalance, {
            tenantId: ownerId,
            itemId: id,
            locationId,
            quantityOnHand: String(onHand),
            quantityReserved: String(reserved ?? 0),
          });
        }
        return id;
      };

      // 28 productos con mínimo 5 y reorden 10, total 0..27 repartido entre dos bodegas.
      for (let n = 0; n < 28; n += 1) {
        const half = Math.floor(n / 2);
        await addItem(`P${String(n).padStart(2, '0')}`, {
          minimum: 5,
          reorder: 10,
          balances:
            n === 0 ? [] : [[L.main, n - half], ...(half ? [[L.office, half] as never] : [])],
        });
      }
      await addItem('SIN-REORDEN-VACIO', {});
      await addItem('SIN-REORDEN-CON', { balances: [[L.main, 3]] });
      await addItem('INACTIVO-CON', {
        status: InventoryItemStatus.INACTIVE,
        balances: [[L.quarantine, 2]],
      });
      await addItem('INACTIVO-SIN', { status: InventoryItemStatus.INACTIVE });
      // Un servicio no maneja existencia: sin saldo no aparece, aunque tenga mínimo y reorden.
      await addItem('SERVICIO-SIN', { kind: InventoryItemKind.SERVICE, minimum: 5, reorder: 10 });
      // Con saldo (cargado por error) se deja visible para poder corregirlo.
      await addItem('SERVICIO-CON', {
        kind: InventoryItemKind.SERVICE,
        balances: [[L.main, 1]],
      });
      // Sin control de inventario: solo se ve mientras tenga existencia, y no lleva nivel.
      await addItem('LIBRE-SIN', { controlled: false, minimum: 5, reorder: 10 });
      await addItem('LIBRE-CON', {
        controlled: false,
        minimum: 5,
        reorder: 10,
        balances: [[L.main, 1]],
      });
      // Reservado: existencia 12, disponible 4 → bajo mínimo.
      await addItem('RESERVADO', { minimum: 5, reorder: 10, balances: [[L.main, 12, 8]] });
      // Suficiente en total aunque en la oficina haya una sola unidad.
      await addItem('REPARTIDO', {
        minimum: 5,
        reorder: 10,
        balances: [
          [L.main, 30],
          [L.office, 1],
          [L.tech1, 2],
          [L.site, 1],
        ],
      });

      const serialId = await addItem('EQUIPO', {
        serial: true,
        balances: [
          [L.main, 1],
          [L.tech1, 2],
          [L.tech2, 1],
          [L.oldTech, 1],
        ],
      });
      const cableId = await addItem('CABLE', { balances: [[L.tech3, 5]] });
      const clipId = await addItem('GRAPA', { balances: [[L.tech1, 2]] });
      await addItem('SIN-RASTRO', { balances: [[L.crew, 4]] });
      const reversedId = await addItem('REVERSADO', { balances: [[L.tech3, 1]] });

      const movement = async (
        day: string,
        lines: Array<[string, string, number]>,
        extra: Partial<StockMovement> = {},
      ) => {
        const id = extra.id ?? randomUUID();
        await m.insert(StockMovement, {
          tenantId: ownerId,
          movementNumber: `MOV-${id.slice(0, 8)}`,
          origin: StockMovementOrigin.TRANSFER,
          originContext: 'test',
          idempotencyKey: id,
          createdAt: at(day),
          ...extra,
          id,
        });
        for (const [itemId, locationId, quantity] of lines) {
          await m.insert(StockMovementLine, {
            tenantId: ownerId,
            movementId: id,
            itemId,
            locationId,
            quantity: String(quantity),
          });
        }
        return id;
      };

      // En mano 5: lo de octubre ya salió; lo más antiguo que queda es de enero (ni octubre ni febrero).
      await movement('2025-10-10', [[cableId, L.tech3, 2]]);
      await movement('2025-10-20', [[cableId, L.tech3, -2]]);
      await movement('2026-01-10', [[cableId, L.tech3, 3]]);
      await movement('2026-02-10', [[cableId, L.tech3, 4]]);
      await movement('2026-03-10', [[cableId, L.tech3, -2]]);
      await movement('2025-11-01', [[clipId, L.tech1, 2]]);
      await movement('2025-12-01', [[clipId, L.tech1, -2]]);
      await movement('2026-03-01', [[clipId, L.tech1, 2]]);

      await movement('2026-01-20', [[reversedId, L.tech3, 1]]);
      // Mismo orden que el kardex: se guarda el reverso y luego se marca el original.
      const original = await movement('2026-03-20', [[reversedId, L.tech3, -1]]);
      const reversal = await movement('2026-03-21', [[reversedId, L.tech3, 1]], {
        isReversal: true,
      });
      await m.update(StockMovement, { id: original }, { reversedByMovementId: reversal });

      const asset = async (serial: string, path: Array<[string, string]>) => {
        const id = randomUUID();
        await m.insert(SerializedAsset, {
          id,
          tenantId: ownerId,
          inventoryItemId: serialId,
          serialNumber: serial,
          normalizedSerialNumber: serial.toUpperCase(),
          currentStatus: SerializedAssetStatus.AVAILABLE,
          currentLocationId: path.at(-1)![1],
        });
        for (const [day, locationId] of path) {
          const movementId = await movement(day, []);
          await m.insert(AssetLifecycleEvent, {
            tenantId: ownerId,
            serializedAssetId: id,
            eventType: AssetLifecycleEventType.TRANSFERRED,
            locationId,
            stockMovementId: movementId,
            createdAt: at(day),
          });
        }
      };
      await asset(`SN-${prefix}-0001`, [['2026-01-05', L.tech1]]);
      // Estuvo en el técnico, volvió a bodega y regresó: cuenta desde el regreso.
      await asset(`SN-${prefix}-0002`, [
        ['2025-12-01', L.tech1],
        ['2026-01-02', L.main],
        ['2026-02-01', L.tech1],
      ]);
      await asset(`SN-${prefix}-0003`, [
        ['2025-12-01', L.tech2],
        ['2026-01-02', L.main],
        ['2026-02-15', L.tech2],
      ]);
      await asset(`SN-${prefix}-0004`, [['2026-02-20', L.main]]);
      await asset(`SN-${prefix}-0005`, [['2026-02-21', L.oldTech]]);
    });
  }

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        AssetLifecycleEvent,
        InventoryCategory,
        InventoryItem,
        SerializedAsset,
        StockBalance,
        StockLocation,
        StockMovement,
        StockMovementLine,
      ],
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();
    service = new StockOverviewService(dataSource);

    for (const context of [tenantA, tenantB]) {
      await dataSource.query(
        `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
         VALUES ($1, 'Existencias sintéticas', $2, $3, 'ACTIVE', 'existencias@example.invalid')`,
        [context.tenantId, context.slug, context.schemaName],
      );
      await dataSource.query(`CREATE SCHEMA "${context.schemaName}"`);
      const tenantDataSource = createTenantDataSource(dataSource, context.schemaName, context.slug);
      await tenantDataSource.initialize();
      try {
        await applyTenantMigrationsInOrder(tenantDataSource);
      } finally {
        await tenantDataSource.destroy();
      }
    }

    await seed(tenantA, tenantA.tenantId, 'AA');
    await seed(tenantA, strayTenantId, 'ZZ');
    await seed(tenantB, tenantB.tenantId, 'BB');
  }, 300_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      for (const context of [tenantA, tenantB]) {
        await dataSource.query(`DROP SCHEMA IF EXISTS "${context.schemaName}" CASCADE`);
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [context.tenantId]);
      }
      await dataSource.destroy();
    }
  });

  /**
   * 28 + 2 sin reorden + inactivo, servicio y sin control con existencia + reservado + repartido
   * + 5 de custodia.
   */
  const UNIVERSE = 40;

  it('lista el universo completo sin repetir ni perder filas entre páginas', async () => {
    await asTenant(tenantA, async () => {
      const rows = await listAll();
      const ids = rows.map((row) => row.id);

      expect(ids).toHaveLength(UNIVERSE);
      expect(new Set(ids).size).toBe(UNIVERSE);
      expect(ids).toContain(item.get('INACTIVO-CON'));
      expect(ids).not.toContain(item.get('INACTIVO-SIN'));
      expect(rows.every((row) => row.sku.startsWith('AA-'))).toBe(true);
      expect((await listAll({}, 100)).map((row) => row.id)).toEqual(ids);
    });
  });

  it('excluye los servicios sin saldo del listado y de los conteos, y deja el que tiene', async () => {
    await asTenant(tenantA, async () => {
      const rows = await listAll();
      expect(rows.map((row) => row.id)).not.toContain(item.get('SERVICIO-SIN'));
      expect(rows.map((row) => row.id)).toContain(item.get('SERVICIO-CON'));

      const services = await list({ search: 'producto servicio' });
      expect(services.data.map((row) => row.id)).toEqual([item.get('SERVICIO-CON')]);
      expect(services.levelCounts).toEqual({ all: 1, belowMinimum: 0, belowReorder: 0, ok: 1 });
      expect((await list({ search: 'servicio-sin', level: 'below-minimum' })).meta.total).toBe(0);
    });
  });

  it('sin control de inventario: visible solo con existencia y en ningún nivel', async () => {
    await asTenant(tenantA, async () => {
      const free = await list({ search: 'producto libre' });

      expect(free.data.map((row) => [row.id, row.level, row.inventoryControlled])).toEqual([
        [item.get('LIBRE-CON'), 'ok', false],
      ]);
      expect(free.levelCounts).toEqual({ all: 1, belowMinimum: 0, belowReorder: 0, ok: 0 });
      for (const level of STOCK_LEVELS) {
        expect((await list({ search: 'producto libre', level })).meta.total).toBe(0);
      }
    });
  });

  it('ordena por urgencia, con los productos sin reorden en su sitio', async () => {
    await asTenant(tenantA, async () => {
      const all = await listAll();
      // Sin control no hay urgencia: al final en los dos sentidos.
      expect(all.at(-1)!.id).toBe(item.get('LIBRE-CON'));
      const rows = all.filter((row) => row.inventoryControlled);
      const urgency = (row: StockOverviewRecord) => {
        const divisor = Number(row.reorderPoint) || Number(row.minimumStock);
        if (divisor) return Number(row.available) / divisor;
        return Number(row.available) <= 0 ? 0 : Number.POSITIVE_INFINITY;
      };
      const ratios = rows.map(urgency);

      expect(ratios).toEqual([...ratios].sort((a, b) => a - b));
      expect(rows.findIndex((row) => row.id === item.get('SIN-REORDEN-VACIO'))).toBeLessThan(3);
      expect(ratios.at(-1)).toBe(Number.POSITIVE_INFINITY);

      const desc = await listAll({ sortDir: 'desc' });
      expect(urgency(desc[0]!)).toBe(Number.POSITIVE_INFINITY);
      expect(desc.at(-1)!.id).toBe(item.get('LIBRE-CON'));

      const byName = (await listAll({ sortBy: 'name' })).map((row) => row.name);
      expect((await listAll({ sortBy: 'name', sortDir: 'desc' })).map((row) => row.name)).toEqual(
        [...byName].reverse(),
      );
      const byStock = (await listAll({ sortBy: 'onHand', sortDir: 'desc' })).map((row) =>
        Number(row.onHand),
      );
      expect(byStock).toEqual([...byStock].sort((a, b) => b - a));
    });
  });

  it('cada conteo de nivel iguala el meta.total del listado, con y sin filtros', async () => {
    await asTenant(tenantA, async () => {
      for (const filters of [{}, { search: 'producto p' }, { stockLocationId: loc.office }]) {
        const { levelCounts, meta } = await list(filters);
        const totals = new Map<StockLevel, number>();
        for (const level of STOCK_LEVELS) {
          const result = await list({ ...filters, level, limit: 100 });
          totals.set(level, result.meta.total);
          expect(result.data).toHaveLength(result.meta.total);
          expect(result.levelCounts).toEqual(levelCounts);
        }

        expect(levelCounts.all).toBe(meta.total);
        expect(levelCounts.belowMinimum).toBe(totals.get('below-minimum'));
        expect(levelCounts.belowReorder).toBe(totals.get('below-reorder'));
        expect(levelCounts.ok).toBe(totals.get('ok'));
        expect(totals.get('out')!).toBeLessThanOrEqual(levelCounts.belowMinimum);
        const uncontrolled = (await listAll(filters)).filter((row) => !row.inventoryControlled);
        expect(levelCounts.all).toBe(
          levelCounts.belowMinimum +
            levelCounts.belowReorder +
            levelCounts.ok +
            uncontrolled.length,
        );
      }
    });
  });

  it('el nivel sale del disponible total y el filtro de ubicación no lo cambia', async () => {
    await asTenant(tenantA, async () => {
      const all = new Map((await listAll()).map((row) => [row.id, row]));
      const office = await listAll({ stockLocationId: loc.office });

      expect(office.length).toBeGreaterThan(20);
      for (const row of office) {
        expect(row.level).toBe(all.get(row.id)!.level);
        expect(row.onHand).toBe(all.get(row.id)!.onHand);
        expect(Number(row.locationOnHand)).toBeGreaterThan(0);
      }
      expect(office.find((row) => row.id === item.get('REPARTIDO'))).toMatchObject({
        onHand: '34.00',
        locationOnHand: '1.00',
        level: 'ok',
      });
      expect(all.get(item.get('RESERVADO')!)).toMatchObject({
        onHand: '12.00',
        reserved: '8.00',
        available: '4.00',
        level: 'below-minimum',
        locationOnHand: null,
      });

      const custody = await listAll({ custody: 'true' });
      expect(custody.map((row) => row.sku).sort()).toEqual(
        ['CABLE', 'EQUIPO', 'GRAPA', 'REPARTIDO', 'REVERSADO', 'SIN-RASTRO'].map((k) => `AA-${k}`),
      );
      expect(custody.find((row) => row.id === item.get('EQUIPO'))).toMatchObject({
        controlMode: 'SERIAL',
        locationOnHand: '4.00',
        onHand: '5.00',
      });
      // Ubicación de otra empresa: no coincide con nada.
      expect((await list({ stockLocationId: randomUUID() })).meta.total).toBe(0);
    });
  });

  it('busca por nombre, SKU, categoría y serial', async () => {
    await asTenant(tenantA, async () => {
      expect((await list({ search: 'aa-cable' })).data.map((row) => row.id)).toEqual([
        item.get('CABLE'),
      ]);
      expect((await list({ search: 'sn-aa-0003' })).data.map((row) => row.id)).toEqual([
        item.get('EQUIPO'),
      ]);
      expect((await list({ search: 'conectores' })).meta.total).toBe(UNIVERSE);
      expect((await list({ search: 'sn-zz-0001' })).meta.total).toBe(0);
      expect((await list({ search: '%' })).meta.total).toBe(0);
    });
  });

  it('los indicadores del tablero coinciden con levelCounts', async () => {
    await asTenant(tenantA, async () => {
      const { stockIndicators } = await new InventoryDashboardService(dataSource).getSummary();
      const { levelCounts } = await list();
      const out = await list({ level: 'out' });

      expect(stockIndicators).toEqual({
        products: levelCounts.all,
        productsWithStock: (await listAll()).filter((row) => Number(row.onHand) > 0).length,
        belowMinimum: levelCounts.belowMinimum,
        outOfStock: out.meta.total,
        serializedInWarehouses: 1,
        serializedWithTechnicians: 4,
      });
      // Cifras fijas: sin disponible, P00, SIN-REORDEN-VACIO e INACTIVO-CON (solo en cuarentena);
      // SERVICIO-SIN no cuenta.
      expect(stockIndicators).toMatchObject({ products: UNIVERSE, outOfStock: 3 });
      expect(stockIndicators.productsWithStock).toBeGreaterThan(20);
    });
  });

  it('el desglose suma lo mismo que la fila del listado', async () => {
    await asTenant(tenantA, async () => {
      for (const row of await listAll()) {
        const breakdown = await service.getBreakdown(row.id);
        const sum = (key: 'onHand' | 'reserved' | 'available' | 'unavailable') =>
          breakdown.locations.reduce((total, l) => total + Number(l[key]), 0).toFixed(2);

        const expected = [row.onHand, row.reserved, row.available, row.unavailable];
        expect([
          breakdown.onHand,
          breakdown.reserved,
          breakdown.available,
          breakdown.unavailable,
        ]).toEqual(expected);
        expect([sum('onHand'), sum('reserved'), sum('available'), sum('unavailable')]).toEqual(
          expected,
        );
      }

      const spread = await service.getBreakdown(item.get('REPARTIDO')!);
      expect(spread.locations.map((l) => [l.name, l.group, l.onHand])).toEqual([
        ['Bodega central', 'warehouse', '30.00'],
        ['Bodega norte', 'warehouse', '1.00'],
        ['Sitio cliente', 'other', '1.00'],
        ['Técnico 1', 'custody', '2.00'],
      ]);
      // ADR-055 1.1: lo que está en el sitio del cliente no es disponible.
      expect(spread).toMatchObject({ available: '33.00', unavailable: '1.00' });
    });
  });

  it('resume la custodia con la fecha de entrada real o sin fecha', async () => {
    await asTenant(tenantA, async () => {
      const { data, meta } = await service.getCustodySummary({ page: 1, limit: 100 });

      expect(meta.total).toBe(4);
      expect(
        data.map((row) => [row.name, row.serializedUnits, row.quantityProducts, row.oldestSince]),
      ).toEqual([
        // REPARTIDO no tiene movimientos en esta bodega: no se puede afirmar lo más antiguo.
        ['Cuadrilla 1', 0, 1, null],
        ['Técnico 1', 2, 2, null],
        ['Técnico 2', 1, 0, at('2026-02-15').toISOString()],
        // CABLE por FIFO (10 ene); el reverso de marzo no rejuvenece a REVERSADO (20 ene).
        ['Técnico 3', 0, 2, at('2026-01-10').toISOString()],
      ]);

      // Con la entrada de REPARTIDO registrada, gana el equipo que entró primero.
      await runInTenantSchema(dataSource, tenantA.schemaName, async (qr) => {
        const movementId = randomUUID();
        await qr.manager.insert(StockMovement, {
          id: movementId,
          tenantId: tenantA.tenantId,
          movementNumber: 'MOV-EXTRA',
          origin: StockMovementOrigin.TRANSFER,
          originContext: 'test',
          idempotencyKey: movementId,
          createdAt: at('2026-02-25'),
        });
        await qr.manager.insert(StockMovementLine, {
          tenantId: tenantA.tenantId,
          movementId,
          itemId: item.get('REPARTIDO')!,
          locationId: loc.tech1,
          quantity: '2',
        });
      });
      const second = await service.getCustodySummary({ page: 2, limit: 1 });
      expect(second.meta).toMatchObject({ total: 4, page: 2, totalPages: 4 });
      expect(second.data).toEqual([
        expect.objectContaining({
          locationId: loc.tech1,
          type: StockLocationType.MOBILE_TECHNICIAN,
          oldestSince: at('2026-01-05').toISOString(),
        }),
      ]);
    });
  });

  it('aísla a cada empresa', async () => {
    await asTenant(tenantB, async () => {
      const rows = await listAll();

      expect(rows).toHaveLength(UNIVERSE);
      expect(rows.every((row) => row.sku.startsWith('BB-'))).toBe(true);
      expect((await list({ search: 'sn-aa-0001' })).meta.total).toBe(0);
      expect((await list({ stockLocationId: loc.main })).meta.total).toBe(0);
      await expect(service.getBreakdown(item.get('CABLE')!)).rejects.toMatchObject({
        status: 404,
      });
      const custody = await service.getCustodySummary({ page: 1, limit: 100 });
      expect(custody.meta.total).toBe(4);
      expect(custody.data.map((row) => row.locationId)).not.toContain(loc.tech1);
    });
  });
});
