/**
 * Conteo físico contra PostgreSQL real: cierre parcial, cierres y ediciones simultáneas y líneas
 * repetidas.
 *
 * Ejecutar (la base debe ser desechable), desde apps/api:
 *   DB_NAME=test pnpm exec jest --config jest.integration.config.js --runInBand src/modules/inventory/tests/cycle-count.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource, EntityManager } from 'typeorm';
import {
  AssetLifecycleEvent,
  AssetLoanAssignment,
  InventoryCategory,
  InventoryItem,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequestLine,
  SerializedAsset,
  StockBalance,
  StockCount,
  StockCountLine,
  StockLocation,
  StockLot,
  StockMovement,
  StockMovementLine,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import {
  InventoryItemCategory,
  InventoryItemStatus,
  InventoryTrackingMode,
  StockAdjustmentReason,
  StockBalanceCondition,
  StockCountStatus,
  StockLocationStatus,
  StockLocationType,
  StockMovementOrigin,
  UserRole,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { requestChangedFields } from '../../audit/audit-changed-fields';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { AssetLifecycleService } from '../services/asset-lifecycle.service';
import { AssetLoanService } from '../services/asset-loan.service';
import { CycleCountService } from '../services/cycle-count.service';
import { InventoryCostingService } from '../services/inventory-costing.service';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { SerializedAssetService } from '../services/serialized-asset.service';
import { acquireTransactionAdvisoryLock } from '../services/inventory-postgres.util';
import {
  buildStockBalanceLocationLockKey,
  StockBalanceService,
} from '../services/stock-balance.service';
import { StockLedgerService } from '../services/stock-ledger.service';
import { holdWhile } from './support/hold-while';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

// Prefijo de categoría único por corrida: tres caracteres de un UUID pueden chocar.
let sequence = 0;
const nextSequence = () => (sequence += 1).toString(36).toUpperCase().padStart(3, '0');

const id = randomUUID();
const tenant = {
  tenantId: id,
  schemaName: ephemeralSchemaName('tenant_inv_count_'),
  slug: `inv-count-${id.slice(0, 8)}`,
};
const { tenantId } = tenant;

(enabled ? describe : describe.skip)('conteo físico (DB real)', () => {
  let dataSource: DataSource;
  let service: CycleCountService;
  let ledger: StockLedgerService;

  const inSchema = <T>(fn: (manager: EntityManager) => Promise<T>) =>
    runInTenantSchema(dataSource, tenant.schemaName, (qr) => fn(qr.manager));

  const call = <T>(fn: (actor: JwtPayload) => Promise<T>) =>
    TenantContext.run(tenant as never, () =>
      fn({
        sub: randomUUID(),
        email: 'conteo@example.invalid',
        role: UserRole.ADMIN,
        tenantId,
        schemaName: tenant.schemaName,
        jti: randomUUID(),
        type: 'tenant',
      }),
    );

  const update = (countId: string, lines: Array<Record<string, unknown>>) =>
    call((actor) => service.update(countId, { lines } as never, actor));
  const close = (countId: string) => call((actor) => service.close(countId, actor));
  const cancel = (countId: string) => call((actor) => service.cancel(countId, actor));

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        AssetLifecycleEvent,
        AssetLoanAssignment,
        InventoryCategory,
        InventoryItem,
        PurchaseOrder,
        PurchaseOrderLine,
        PurchaseRequestLine,
        SerializedAsset,
        StockBalance,
        StockCount,
        StockCountLine,
        StockLocation,
        StockLot,
        StockMovement,
        StockMovementLine,
      ],
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();

    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Conteo sintético', $2, $3, 'ACTIVE', 'conteo@example.invalid')`,
      [tenantId, tenant.slug, tenant.schemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${tenant.schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, tenant.schemaName, tenant.slug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    const lifecycle = new AssetLifecycleService(dataSource);
    const loans = new AssetLoanService(dataSource);
    const publisher = new InventoryDomainEventPublisher(new EventEmitter2());
    ledger = new StockLedgerService(
      dataSource,
      new StockBalanceService(dataSource),
      new SerializedAssetService(dataSource, lifecycle, {} as never, {} as never, loans),
      lifecycle,
      new InventoryCostingService(),
      loans,
      publisher,
      mobileUnitConfirmationsForTest(),
    );
    service = new CycleCountService(dataSource, ledger, publisher);
  }, 300_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      await dataSource.destroy();
    }
  });

  /** Conteo abierto en una bodega nueva con un producto por cada existencia indicada. */
  async function openCount(...quantities: number[]) {
    const locationId = randomUUID();
    const itemIds = quantities.map(() => randomUUID());
    await inSchema(async (manager) => {
      await manager.insert(StockLocation, {
        id: locationId,
        tenantId,
        code: `B-${locationId.slice(0, 8)}`,
        name: 'Bodega sintética',
        type: StockLocationType.OFFICE_STOCK,
        status: StockLocationStatus.ACTIVE,
      });
      for (const [index, itemId] of itemIds.entries()) {
        const categoryId = randomUUID();
        await manager.insert(InventoryCategory, {
          id: categoryId,
          tenantId,
          code: `C-${itemId.slice(0, 8)}`,
          codePrefix: nextSequence(),
          name: `Categoría ${itemId.slice(0, 8)}`,
        });
        await manager.insert(InventoryItem, {
          id: itemId,
          tenantId,
          sku: `SKU-${itemId.slice(0, 8)}`,
          name: 'Producto sintético',
          category: InventoryItemCategory.CONSUMABLES,
          categoryId,
          trackingMode: InventoryTrackingMode.CONSUMABLE,
          unitOfMeasure: 'UNIT',
          status: InventoryItemStatus.ACTIVE,
        });
        await manager.insert(StockBalance, {
          tenantId,
          itemId,
          locationId,
          quantityOnHand: String(quantities[index]),
        });
      }
    });
    const count = await call((actor) => service.create({ locationId } as never, actor));
    return {
      countId: count.id,
      locationId,
      itemIds,
      lineIds: itemIds.map((itemId) => count.lines.find((line) => line.itemId === itemId)!.id),
      /** Existencia actual de cada producto, en el orden de `quantities`. */
      stock: () =>
        inSchema(async (manager) => {
          const rows = await manager.find(StockBalance, { where: { tenantId, locationId } });
          return itemIds.map((itemId) =>
            Number(rows.find((row) => row.itemId === itemId)!.quantityOnHand),
          );
        }),
      movements: () =>
        inSchema((manager) =>
          manager.count(StockMovement, { where: { tenantId, originRefId: count.id } }),
        ),
    };
  }

  /**
   * Otra petición tiene tomada la fila del conteo y la cambia con `change`. `operation` arranca
   * mientras tanto; la otra petición confirma cuando `operation` queda esperando o termina.
   */
  async function during<T>(
    countId: string,
    change: (manager: EntityManager) => Promise<unknown>,
    operation: () => Promise<T>,
  ): Promise<PromiseSettledResult<T>> {
    let running!: Promise<PromiseSettledResult<T>>;
    await inSchema(async (manager) => {
      await manager.findOneOrFail(StockCount, {
        where: { id: countId },
        lock: { mode: 'pessimistic_write' },
      });
      await change(manager);
      const [{ pid }] = (await manager.query('SELECT pg_backend_pid() AS pid')) as [
        { pid: number },
      ];

      let finished = false;
      running = Promise.allSettled([operation()]).then(([result]) => {
        finished = true;
        return result!;
      });
      const deadline = Date.now() + 10_000;
      while (!finished) {
        const waiting = (await dataSource.query(
          'SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))',
          [pid],
        )) as unknown[];
        if (waiting.length > 0) break;
        if (Date.now() > deadline) throw new Error('La operación no terminó ni quedó esperando.');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    });
    return running;
  }

  it('el cierre parcial conserva la existencia de lo que no se contó', async () => {
    const { countId, lineIds, stock } = await openCount(10, 7);
    await update(countId, [{ id: lineIds[0], countedQty: 8 }]);

    const closed = await close(countId);

    expect(await stock()).toEqual([8, 7]);
    expect(closed.status).toBe(StockCountStatus.CLOSED);
    expect(closed.lines.map((line) => line.countedQty).sort()).toEqual(['8.00', null]);
  });

  it('contar 0 de verdad deja la existencia en cero', async () => {
    const { countId, lineIds, stock } = await openCount(10);
    await update(countId, [{ id: lineIds[0], countedQty: 0 }]);

    await close(countId);

    expect(await stock()).toEqual([0]);
  });

  it.each([null, ''])('countedQty %j devuelve la línea a «sin contar»', async (blank) => {
    const { countId, lineIds, stock, movements } = await openCount(10);
    await update(countId, [{ id: lineIds[0], countedQty: 3 }]);

    const updated = await update(countId, [{ id: lineIds[0], countedQty: blank }]);
    await close(countId);

    expect(updated.lines[0]).toMatchObject({ countedQty: null, variance: null });
    expect(await stock()).toEqual([10]);
    expect(await movements()).toBe(0);
  });

  it('una línea nueva exige la cantidad contada', async () => {
    const { countId, itemIds } = await openCount(10);

    await expect(
      update(countId, [
        { itemId: itemIds[0], condition: StockBalanceCondition.DAMAGED, countedQty: null },
      ]),
    ).rejects.toThrow('Las líneas nuevas del conteo requieren la cantidad contada.');
  });

  describe('material con lote y reserva', () => {
    /** Un producto con dos lotes (10 con 3 reservadas, y 4) y su conteo abierto. */
    async function openLotCount() {
      const { locationId, itemIds } = await openCount(10);
      const itemId = itemIds[0]!;
      const lots = [randomUUID(), randomUUID()] as const;
      await inSchema(async (manager) => {
        for (const [index, id] of lots.entries()) {
          await manager.insert(StockLot, { id, tenantId, itemId, lotNumber: `L-${index + 1}` });
        }
        await manager.update(
          StockBalance,
          { tenantId, itemId, locationId },
          { lotId: lots[0], quantityReserved: '3' },
        );
        await manager.insert(StockBalance, {
          tenantId,
          itemId,
          locationId,
          lotId: lots[1],
          quantityOnHand: '4',
        });
      });
      const count = await call((actor) => service.create({ locationId } as never, actor));
      const lineIds = lots.map((lotId) => count.lines.find((line) => line.lotId === lotId)!.id);
      return {
        countId: count.id,
        lots,
        lineIds,
        /** [existencia, reservado] de cada lote. */
        balances: () =>
          inSchema(async (manager) => {
            const rows = await manager.find(StockBalance, { where: { tenantId, itemId } });
            return lots.map((lotId) => {
              const row = rows.find((balance) => balance.lotId === lotId)!;
              return [Number(row.quantityOnHand), Number(row.quantityReserved)];
            });
          }),
        kardex: () =>
          inSchema((manager) =>
            manager.query(
              `SELECT ml.lot_id AS lot, ml.quantity::float AS units
                 FROM stock_movement_lines ml JOIN stock_movements m ON m.id = ml.movement_id
                WHERE m.origin_ref_id = $1 ORDER BY ml.quantity`,
              [count.id],
            ),
          ),
      };
    }

    it('el cierre ajusta cada lote y conserva la reserva', async () => {
      const { countId, lots, lineIds, balances, kardex } = await openLotCount();
      await update(countId, [
        { id: lineIds[0], countedQty: 8 },
        { id: lineIds[1], countedQty: 6 },
      ]);

      await close(countId);

      expect(await balances()).toEqual([
        [8, 3],
        [6, 0],
      ]);
      expect(await kardex()).toEqual([
        { lot: lots[0], units: -2 },
        { lot: lots[1], units: 2 },
      ]);
    });

    it('contar menos de lo reservado no cierra ni toca ningún lote', async () => {
      const { countId, lineIds, balances, kardex } = await openLotCount();
      await update(countId, [
        { id: lineIds[0], countedQty: 2 },
        { id: lineIds[1], countedQty: 6 },
      ]);

      await expect(close(countId)).rejects.toThrow('por debajo de lo reservado');

      expect(await balances()).toEqual([
        [10, 3],
        [4, 0],
      ]);
      expect(await kardex()).toEqual([]);
      expect(
        await inSchema((manager) => manager.findOneByOrFail(StockCount, { id: countId })),
      ).toMatchObject({ status: StockCountStatus.COUNTING });
    });
  });

  it('el ajuste manual sube y baja la existencia sin cambiar el costo promedio', async () => {
    const { itemIds, locationId, stock } = await openCount(10);
    const itemId = itemIds[0]!;
    await inSchema((manager) =>
      manager.update(InventoryItem, { id: itemId }, { averageCost: '5' }),
    );
    const adjust = (quantityDelta: number, reason: StockAdjustmentReason) => {
      const input = { itemId, locationId, quantityDelta, reason, idempotencyKey: randomUUID() };
      return () => call((actor) => ledger.recordAdjustment(input, actor));
    };
    const up = adjust(3, StockAdjustmentReason.FOUND);

    await up();
    await up();
    expect(await stock()).toEqual([13]);
    await adjust(-4, StockAdjustmentReason.LOSS)();
    expect(await stock()).toEqual([9]);

    expect(
      await inSchema((manager) =>
        manager.query(
          `SELECT m.origin, m.origin_context AS context, m.origin_ref_id AS reason,
                  ml.quantity::float AS units, ml.unit_cost::float AS cost
             FROM stock_movement_lines ml JOIN stock_movements m ON m.id = ml.movement_id
            WHERE ml.item_id = $1 ORDER BY ml.quantity DESC`,
          [itemId],
        ),
      ),
    ).toEqual(
      [
        [StockAdjustmentReason.FOUND, 3],
        [StockAdjustmentReason.LOSS, -4],
      ].map(([reason, units]) => ({
        origin: StockMovementOrigin.ADJUSTMENT,
        context: 'inventory.adjustment',
        reason,
        units,
        cost: 5,
      })),
    );
    const item = await inSchema((manager) =>
      manager.findOneByOrFail(InventoryItem, { id: itemId }),
    );
    expect(Number(item.averageCost)).toBe(5);
  });

  it('dos ajustes a la vez con la misma clave son uno solo; con otros datos, 409', async () => {
    const { itemIds, locationId, stock } = await openCount(10);
    const input = {
      itemId: itemIds[0]!,
      locationId,
      quantityDelta: 3,
      reason: StockAdjustmentReason.FOUND,
      idempotencyKey: randomUUID(),
    };
    const adjust = (change: Record<string, unknown> = {}) =>
      call((actor) => ledger.recordAdjustment({ ...input, ...change } as never, actor));

    // Con la tabla retenida ninguno escribe todavía; al soltarla siguen los dos a la vez.
    const results = await holdWhile(
      dataSource,
      tenant.schemaName,
      (manager) => manager.query('LOCK TABLE stock_movements IN EXCLUSIVE MODE'),
      [() => adjust(), () => adjust()],
    );
    expect(results).toEqual([
      { status: 'fulfilled', value: expect.objectContaining({ created: true }) },
      { status: 'fulfilled', value: expect.objectContaining({ created: false }) },
    ]);

    for (const change of [
      { quantityDelta: 4 },
      { reason: StockAdjustmentReason.LOSS },
      { notes: 'Otra nota' },
    ]) {
      const attempt = adjust(change);
      await expect(attempt).rejects.toBeInstanceOf(ConflictException);
      await expect(attempt).rejects.toThrow('Este ajuste ya se registró como MOV-');
    }
    expect(await stock()).toEqual([13]);
  });

  it('un ajuste con la clave interna del conteo no lo deja cerrar sin ajustar', async () => {
    const { countId, itemIds, lineIds, locationId, stock } = await openCount(10);
    await update(countId, [{ id: lineIds[0], countedQty: 4 }]);
    await call((actor) =>
      ledger.recordAdjustment(
        {
          itemId: itemIds[0]!,
          locationId,
          quantityDelta: 1,
          reason: StockAdjustmentReason.FOUND,
          idempotencyKey: `cycle-count:${countId}`,
        },
        actor,
      ),
    );

    const attempt = close(countId);
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toThrow('es de otra operación');
    expect(await stock()).toEqual([11]);
    expect(
      await inSchema((manager) => manager.findOneByOrFail(StockCount, { id: countId })),
    ).toMatchObject({ status: StockCountStatus.COUNTING, stockMovementId: null });
  });

  it('dos cierres simultáneos ajustan una sola vez y ambos responden', async () => {
    const { countId, lineIds, stock, movements } = await openCount(10);
    await update(countId, [{ id: lineIds[0], countedQty: 8 }]);

    const [one, two] = await Promise.all([close(countId), close(countId)]);

    expect(one!.stockMovementId).toBe(two!.stockMovementId);
    expect(await stock()).toEqual([8]);
    expect(await movements()).toBe(1);
  });

  it('el cierre espera a una edición en curso y usa sus cantidades', async () => {
    const { countId, lineIds, stock } = await openCount(10);
    await update(countId, [{ id: lineIds[0], countedQty: 8 }]);

    const closed = await during(
      countId,
      (manager) => manager.update(StockCountLine, { id: lineIds[0]! }, { countedQty: '6.00' }),
      () => close(countId),
    );

    expect(closed).toMatchObject({ status: 'fulfilled', value: { status: 'CLOSED' } });
    expect(await stock()).toEqual([6]);
  });

  it.each([
    { name: 'editar', run: update },
    { name: 'cancelar', run: cancel },
  ])('$name espera a un cierre en curso y se rechaza', async ({ run }) => {
    const { countId, lineIds } = await openCount(10);

    const result = await during(
      countId,
      (manager) => manager.update(StockCount, { id: countId }, { status: StockCountStatus.CLOSED }),
      () => run(countId, [{ id: lineIds[0], countedQty: 4 }]),
    );

    expect(result).toMatchObject({ status: 'rejected', reason: expect.any(BadRequestException) });
    const [count, line] = await inSchema(async (manager) => [
      await manager.findOneByOrFail(StockCount, { id: countId }),
      await manager.findOneByOrFail(StockCountLine, { id: lineIds[0]! }),
    ]);
    expect(count).toMatchObject({ status: StockCountStatus.CLOSED });
    expect(line).toMatchObject({ countedQty: null });
  });

  it('rechaza repetir producto, lote y condición, y no guarda nada de esa petición', async () => {
    const { countId, itemIds, lineIds } = await openCount(10);
    const itemId = itemIds[0]!;
    const lotId = randomUUID();
    await inSchema((manager) =>
      manager.insert(StockLot, { id: lotId, tenantId, itemId, lotNumber: 'L-1' }),
    );
    const message = 'El conteo ya incluye ese producto con el mismo lote y condición.';
    const added = { itemId, lotId, countedQty: 2 };

    // Ya está en el conteo: sin lote y, por defecto, nueva.
    for (const repeated of [
      [
        { id: lineIds[0], countedQty: 5 },
        { itemId, countedQty: 5 },
      ],
      [{ itemId: itemId.toUpperCase(), countedQty: 5 }],
      [added, { ...added, lotId: lotId.toUpperCase(), condition: StockBalanceCondition.NEW }],
    ]) {
      const attempt = update(countId, repeated);
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toThrow(message);
    }

    const saved = await update(countId, [
      added,
      { itemId, condition: StockBalanceCondition.DAMAGED, countedQty: 1 },
    ]);
    expect(saved.lines.map((line) => line.countedQty).sort()).toEqual(['1.00', '2.00', null]);
    await expect(update(countId, [added])).rejects.toThrow(message);
  });

  it('dos conteos de la misma bodega cerrados a la vez dejan lo que contó el último', async () => {
    const { countId, itemIds, lineIds, locationId, stock } = await openCount(10);
    const second = await call((actor) => service.create({ locationId } as never, actor));
    await update(countId, [{ id: lineIds[0], countedQty: 8 }]);
    await update(second.id, [{ id: second.lines[0]!.id, countedQty: 6 }]);

    const results = await holdWhile(
      dataSource,
      tenant.schemaName,
      (manager) =>
        acquireTransactionAdvisoryLock(
          manager,
          buildStockBalanceLocationLockKey({ tenantId, itemId: itemIds[0]!, locationId }),
        ),
      [() => close(countId), () => close(second.id)],
    );

    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(await stock()).toEqual([6]);
  });

  it('solo la primera captura declara el cambio de estado en la auditoría', async () => {
    const { countId, lineIds } = await openCount(10);
    const body = { lines: [{ id: lineIds[0], countedQty: 8 }] };
    // El servicio los crea en COUNTING: OPEN es el valor por defecto de la tabla.
    await inSchema((manager) =>
      manager.update(StockCount, { id: countId }, { status: StockCountStatus.OPEN }),
    );

    const first = await update(countId, body.lines);
    const again = await update(countId, body.lines);

    expect(requestChangedFields(body, first)).toEqual(['status', 'lines']);
    expect(requestChangedFields(body, again)).toEqual(['lines']);
  });
});
