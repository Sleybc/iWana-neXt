/**
 * Reintento de un traslado con la misma Idempotency-Key, contra PostgreSQL real.
 *
 * Ejecutar (la base debe ser desechable):
 *   DB_NAME=test IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/api test:integration -- --runTestsByPath src/modules/inventory/tests/stock-transfer-replay.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import {
  AssetLifecycleEvent,
  InventoryCategory,
  InventoryItem,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequestLine,
  SerializedAsset,
  StockBalance,
  StockIssueLineSerial,
  StockLocation,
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
  SerializedAssetStatus,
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
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { TransferStockSchema, type TransferStockInput } from '../dto';
import { AssetLifecycleService } from '../services/asset-lifecycle.service';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { SerializedAssetService } from '../services/serialized-asset.service';
import { StockBalanceService } from '../services/stock-balance.service';
import { StockLedgerService } from '../services/stock-ledger.service';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

// Prefijo de categoría único por corrida: tres caracteres de un UUID pueden chocar.
let prefixes = 0;
const nextPrefix = () => (prefixes += 1).toString(36).toUpperCase().padStart(3, '0');

const tenant = () => {
  const id = randomUUID();
  return {
    tenantId: id,
    schemaName: ephemeralSchemaName('tenant_inv_replay_'),
    slug: `inv-replay-${id.slice(0, 8)}`,
    main: randomUUID(),
    office: randomUUID(),
    crew: randomUUID(),
  };
};
const tenantA = tenant();
const tenantB = tenant();
type Tenant = ReturnType<typeof tenant>;

(enabled ? describe : describe.skip)('reintento de traslado (DB real)', () => {
  let dataSource: DataSource;
  let ledger: StockLedgerService;

  const asTenant = <T>(context: Tenant, fn: () => Promise<T>) =>
    TenantContext.run(context as never, fn);

  const transfer = (context: Tenant, input: Partial<TransferStockInput>) => {
    const actor: JwtPayload = {
      sub: randomUUID(),
      email: 'reintento@example.invalid',
      role: UserRole.ADMIN,
      tenantId: context.tenantId,
      schemaName: context.schemaName,
      jti: randomUUID(),
      type: 'tenant',
    };
    return asTenant(context, () =>
      ledger.transfer(
        TransferStockSchema.parse({
          sourceLocationId: context.main,
          destinationLocationId: context.office,
          handoffReference: 'ACTA-001',
          ...input,
        }),
        actor,
      ),
    );
  };

  /** Producto nuevo con `quantity` en la bodega principal; con `serials`, además sus equipos. */
  async function stock(context: Tenant, quantity: number, serials: string[] = []) {
    const itemId = randomUUID();
    const assetIds: string[] = [];
    await runInTenantSchema(dataSource, context.schemaName, async (qr) => {
      const categoryId = randomUUID();
      await qr.manager.insert(InventoryCategory, {
        id: categoryId,
        tenantId: context.tenantId,
        code: `C-${itemId.slice(0, 8)}`,
        codePrefix: nextPrefix(),
        name: `Categoría ${itemId.slice(0, 8)}`,
      });
      await qr.manager.insert(InventoryItem, {
        id: itemId,
        tenantId: context.tenantId,
        sku: `SKU-${itemId.slice(0, 8)}`,
        name: 'Producto sintético',
        category: InventoryItemCategory.CONSUMABLES,
        categoryId,
        trackingMode: serials.length
          ? InventoryTrackingMode.SERIALIZED
          : InventoryTrackingMode.CONSUMABLE,
        unitOfMeasure: 'UNIT',
        status: InventoryItemStatus.ACTIVE,
      });
      await qr.manager.insert(StockBalance, {
        tenantId: context.tenantId,
        itemId,
        locationId: context.main,
        quantityOnHand: String(quantity),
      });
      for (const serial of serials) {
        const id = randomUUID();
        assetIds.push(id);
        await qr.manager.insert(SerializedAsset, {
          id,
          tenantId: context.tenantId,
          inventoryItemId: itemId,
          serialNumber: serial,
          normalizedSerialNumber: serial.toUpperCase(),
          currentStatus: SerializedAssetStatus.AVAILABLE,
          currentLocationId: context.main,
        });
      }
    });
    return { itemId, assetIds };
  }

  /** Existencia por ubicación y movimientos del producto. */
  const state = (context: Tenant, itemId: string) =>
    runInTenantSchema(dataSource, context.schemaName, async (qr) => {
      const balances = await qr.manager.find(StockBalance, {
        where: { tenantId: context.tenantId, itemId },
      });
      const lines = await qr.manager.find(StockMovementLine, {
        where: { tenantId: context.tenantId, itemId },
      });
      const at = (locationId: string) =>
        balances
          .filter((balance) => balance.locationId === locationId)
          .reduce((sum, balance) => sum + Number(balance.quantityOnHand), 0);
      return {
        main: at(context.main),
        office: at(context.office),
        crew: at(context.crew),
        movements: new Set(lines.map((line) => line.movementId)).size,
      };
    });

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        AssetLifecycleEvent,
        InventoryCategory,
        InventoryItem,
        PurchaseOrder,
        PurchaseOrderLine,
        PurchaseRequestLine,
        SerializedAsset,
        StockBalance,
        StockIssueLineSerial,
        StockLocation,
        StockMovement,
        StockMovementLine,
      ],
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();

    for (const context of [tenantA, tenantB]) {
      await dataSource.query(
        `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
         VALUES ($1, 'Traslados sintéticos', $2, $3, 'ACTIVE', 'traslados@example.invalid')`,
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

      await runInTenantSchema(dataSource, context.schemaName, async (qr) => {
        const location = (id: string, code: string, type: StockLocationType) => ({
          id,
          tenantId: context.tenantId,
          code,
          name: code,
          type,
          status: StockLocationStatus.ACTIVE,
          responsibleRefId: randomUUID(),
        });
        await qr.manager.insert(StockLocation, [
          location(context.main, 'PRINCIPAL', StockLocationType.MAIN_WAREHOUSE),
          location(context.office, 'OFICINA', StockLocationType.OFFICE_STOCK),
          {
            ...location(context.crew, 'CUADRILLA', StockLocationType.MOBILE_CREW),
            maxCapacity: '3',
          },
        ]);
      });
    }

    const lifecycle = new AssetLifecycleService(dataSource);
    const loans = { openLoanWithManager: jest.fn(), closeOpenLoanWithManager: jest.fn() };
    ledger = new StockLedgerService(
      dataSource,
      new StockBalanceService(dataSource),
      new SerializedAssetService(dataSource, lifecycle, {} as never, {} as never, loans as never),
      lifecycle,
      {
        resolveSealedUnitCostWithManager: jest.fn().mockResolvedValue(null),
        resolveUnitCostContextWithManager: jest
          .fn()
          .mockResolvedValue({ sealedUnitCost: null, baseUnitCostScale: 2 }),
      } as never,
      loans as never,
      new InventoryDomainEventPublisher(new EventEmitter2()),
      mobileUnitConfirmationsForTest(),
    );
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

  async function expectReplay(context: Tenant, input: Partial<TransferStockInput>) {
    const first = await transfer(context, input);
    const retry = await transfer(context, input);

    expect(first.created).toBe(true);
    expect(retry.created).toBe(false);
    expect(retry.movement.id).toBe(first.movement.id);
    expect(retry.lines.map((line) => line.id).sort()).toEqual(
      first.lines.map((line) => line.id).sort(),
    );
    return first;
  }

  it('devuelve el movimiento registrado aunque el origen haya quedado vacío', async () => {
    const { itemId } = await stock(tenantA, 5);

    await expectReplay(tenantA, { itemId, quantity: 5, idempotencyKey: 'todo-el-saldo' });

    expect(await state(tenantA, itemId)).toMatchObject({ main: 0, office: 5, movements: 1 });
  });

  it('devuelve el movimiento de un equipo que ya cambió de ubicación', async () => {
    const byText = await stock(tenantA, 1, ['SN-TEXTO']);
    const byId = await stock(tenantA, 1, ['SN-ID']);

    await expectReplay(tenantA, {
      itemId: byText.itemId,
      quantity: 1,
      serialNumber: 'sn-texto',
      idempotencyKey: 'serial-por-texto',
    });
    await expectReplay(tenantA, {
      itemId: byId.itemId,
      quantity: 1,
      serializedAssetId: byId.assetIds[0]!,
      idempotencyKey: 'serial-por-id',
    });

    for (const itemId of [byText.itemId, byId.itemId]) {
      expect(await state(tenantA, itemId)).toMatchObject({ main: 0, office: 1, movements: 1 });
    }
  });

  it('devuelve el movimiento aunque el destino haya quedado a tope', async () => {
    const { itemId } = await stock(tenantA, 10);

    await expectReplay(tenantA, {
      itemId,
      quantity: 3,
      destinationLocationId: tenantA.crew,
      idempotencyKey: 'destino-a-tope',
    });

    expect(await state(tenantA, itemId)).toMatchObject({ main: 7, crew: 3, movements: 1 });
  });

  it('rechaza con 409 la misma clave con otros datos y no toca los saldos', async () => {
    const { itemId } = await stock(tenantA, 5);
    const other = await stock(tenantA, 5);
    const original = { itemId, quantity: 2, idempotencyKey: 'otros-datos', notes: 'Nota uno' };
    const { movement } = await transfer(tenantA, original);

    for (const change of [
      { quantity: 3 },
      { itemId: other.itemId },
      { destinationLocationId: tenantA.crew },
      { sourceLocationId: tenantA.office, destinationLocationId: tenantA.main },
      { handoffReference: 'ACTA-002' },
      { notes: 'Nota dos' },
      { lotId: randomUUID() },
      { serialNumber: 'SN-NO-EXISTE', quantity: 1 },
    ]) {
      const retry = transfer(tenantA, { ...original, ...change });
      await expect(retry).rejects.toBeInstanceOf(ConflictException);
      await expect(retry).rejects.toThrow(
        `Este traslado ya se registró como ${movement.movementNumber} con otros datos. ` +
          'Ciérralo y revisa el Kardex antes de registrar otro.',
      );
    }

    expect(await state(tenantA, itemId)).toMatchObject({ main: 3, office: 2, movements: 1 });
  });

  it('rechaza con 409 otro serial o una clave que ya usó otro tipo de movimiento', async () => {
    const { itemId } = await stock(tenantA, 2, ['SN-UNO', 'SN-DOS']);
    await transfer(tenantA, {
      itemId,
      quantity: 1,
      serialNumber: 'SN-UNO',
      idempotencyKey: 'otro-serial',
    });
    await expect(
      transfer(tenantA, {
        itemId,
        quantity: 1,
        serialNumber: 'SN-DOS',
        idempotencyKey: 'otro-serial',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    await runInTenantSchema(dataSource, tenantA.schemaName, (qr) =>
      qr.manager.insert(StockMovement, {
        tenantId: tenantA.tenantId,
        movementNumber: 'MOV-900001',
        origin: StockMovementOrigin.SALE,
        originContext: 'inventory.sale',
        idempotencyKey: 'clave-de-venta',
      }),
    );
    await expect(
      transfer(tenantA, { itemId, quantity: 1, idempotencyKey: 'clave-de-venta' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('dos peticiones simultáneas registran un solo movimiento', async () => {
    const { itemId } = await stock(tenantA, 4);
    const input = { itemId, quantity: 4, idempotencyKey: 'simultaneas' };

    const results = await Promise.all([transfer(tenantA, input), transfer(tenantA, input)]);

    expect(results.map((result) => result.created).sort()).toEqual([false, true]);
    expect(results[0]!.movement.id).toBe(results[1]!.movement.id);
    expect(await state(tenantA, itemId)).toMatchObject({ main: 0, office: 4, movements: 1 });
  });

  it('la misma clave en otra empresa no interfiere', async () => {
    const a = await stock(tenantA, 2);
    const b = await stock(tenantB, 2);
    const key = 'clave-compartida';
    // Fila de otra empresa dentro del schema de A, con la misma clave.
    await runInTenantSchema(dataSource, tenantA.schemaName, (qr) =>
      qr.manager.insert(StockMovement, {
        tenantId: randomUUID(),
        movementNumber: 'MOV-900002',
        origin: StockMovementOrigin.TRANSFER,
        originContext: 'inventory.transfer',
        idempotencyKey: key,
      }),
    );

    const first = await transfer(tenantA, { itemId: a.itemId, quantity: 2, idempotencyKey: key });
    const second = await transfer(tenantB, { itemId: b.itemId, quantity: 1, idempotencyKey: key });

    expect([first.created, second.created]).toEqual([true, true]);
    expect(await state(tenantA, a.itemId)).toMatchObject({ main: 0, office: 2, movements: 1 });
    expect(await state(tenantB, b.itemId)).toMatchObject({ main: 1, office: 1, movements: 1 });
  });

  it('una clave nueva sin saldo sigue dando 400', async () => {
    const { itemId } = await stock(tenantA, 1);
    await transfer(tenantA, { itemId, quantity: 1, idempotencyKey: 'primera' });

    await expect(
      transfer(tenantA, { itemId, quantity: 1, idempotencyKey: 'nueva' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
