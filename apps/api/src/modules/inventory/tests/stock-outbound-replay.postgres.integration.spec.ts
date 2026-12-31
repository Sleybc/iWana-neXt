/**
 * Venta y consumo interno: peticiones repetidas y reintento con `idempotencyKey`, contra
 * PostgreSQL real.
 *
 * Ejecutar (la base debe ser desechable):
 *   DB_NAME=test IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/api test:integration -- --runTestsByPath src/modules/inventory/tests/stock-outbound-replay.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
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
  UserRole,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { InternalConsumptionSchema, SaleMovementSchema } from '../dto';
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
    schemaName: ephemeralSchemaName('tenant_inv_outbound_'),
    slug: `inv-outbound-${id.slice(0, 8)}`,
    main: randomUUID(),
    office: randomUUID(),
  };
};
const tenantA = tenant();
const tenantB = tenant();
type Tenant = ReturnType<typeof tenant>;
type Request = Record<string, unknown>;

(enabled ? describe : describe.skip)('venta y consumo interno: reintento (DB real)', () => {
  let dataSource: DataSource;
  let ledger: StockLedgerService;

  const call = <T>(context: Tenant, fn: (actor: JwtPayload) => Promise<T>) =>
    TenantContext.run(context as never, () =>
      fn({
        sub: randomUUID(),
        email: 'salida@example.invalid',
        role: UserRole.ADMIN,
        tenantId: context.tenantId,
        schemaName: context.schemaName,
        jti: randomUUID(),
        type: 'tenant',
      }),
    );

  const flows = [
    {
      name: 'venta',
      reference: 'commercialRefId',
      otherReference: 'VENTA-002',
      extra: {},
      send: (context: Tenant, request: Request) =>
        call(context, (actor) =>
          ledger.recordSale(
            SaleMovementSchema.parse({
              locationId: context.main,
              commercialRefId: 'VENTA-001',
              ...request,
            }),
            actor,
          ),
        ),
      conflict: (movementNumber: string) =>
        `Esta venta ya se registró como ${movementNumber} con otros datos. ` +
        'Revisa el Kardex antes de registrar otra.',
      otherData: [{ notes: 'Otra nota' }],
    },
    {
      name: 'consumo',
      reference: 'costCenterRefId',
      otherReference: 'CC-002',
      extra: {},
      send: (context: Tenant, request: Request) =>
        call(context, (actor) =>
          ledger.recordInternalConsumption(
            InternalConsumptionSchema.parse({
              locationId: context.main,
              costCenterRefId: 'CC-001',
              reason: 'Uso interno',
              ...request,
            }),
            actor,
          ),
        ),
      conflict: (movementNumber: string) =>
        `Este consumo ya se registró como ${movementNumber} con otros datos. ` +
        'Revisa el Kardex antes de registrar otro.',
      otherData: [{ reason: 'Otro motivo' }, { notes: 'Otra nota' }],
    },
  ];

  /** Producto nuevo con `quantity` en la bodega principal; con `serials`, además sus equipos. */
  async function stock(context: Tenant, quantity: number, serials = 0) {
    const itemId = randomUUID();
    const assets: Array<{ id: string; serial: string }> = [];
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
        trackingMode: serials ? InventoryTrackingMode.SERIALIZED : InventoryTrackingMode.CONSUMABLE,
        unitOfMeasure: 'UNIT',
        status: InventoryItemStatus.ACTIVE,
      });
      await qr.manager.insert(StockBalance, {
        tenantId: context.tenantId,
        itemId,
        locationId: context.main,
        quantityOnHand: String(quantity),
      });
      for (let n = 0; n < serials; n += 1) {
        const id = randomUUID();
        const serial = `SN-${id.slice(0, 8)}`.toUpperCase();
        assets.push({ id, serial });
        await qr.manager.insert(SerializedAsset, {
          id,
          tenantId: context.tenantId,
          inventoryItemId: itemId,
          serialNumber: serial,
          normalizedSerialNumber: serial,
          currentStatus: SerializedAssetStatus.AVAILABLE,
          currentLocationId: context.main,
        });
      }
    });
    return { itemId, assets };
  }

  const state = (context: Tenant, itemId: string) =>
    runInTenantSchema(dataSource, context.schemaName, async (qr) => {
      const balances = await qr.manager.find(StockBalance, {
        where: { tenantId: context.tenantId, itemId },
      });
      const lines = await qr.manager.find(StockMovementLine, {
        where: { tenantId: context.tenantId, itemId },
      });
      return {
        onHand: balances.reduce((sum, balance) => sum + Number(balance.quantityOnHand), 0),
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
         VALUES ($1, 'Salidas sintéticas', $2, $3, 'ACTIVE', 'salidas@example.invalid')`,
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
      await runInTenantSchema(dataSource, context.schemaName, (qr) =>
        qr.manager.insert(
          StockLocation,
          [
            { id: context.main, code: 'PRINCIPAL', type: StockLocationType.MAIN_WAREHOUSE },
            { id: context.office, code: 'OFICINA', type: StockLocationType.OFFICE_STOCK },
          ].map((location) => ({
            ...location,
            tenantId: context.tenantId,
            name: location.code,
            status: StockLocationStatus.ACTIVE,
          })),
        ),
      );
    }

    const lifecycle = new AssetLifecycleService(dataSource);
    ledger = new StockLedgerService(
      dataSource,
      new StockBalanceService(dataSource),
      new SerializedAssetService(dataSource, lifecycle, {} as never, {} as never, {} as never),
      lifecycle,
      {
        resolveSealedUnitCostWithManager: jest.fn().mockResolvedValue(null),
        resolveUnitCostContextWithManager: jest
          .fn()
          .mockResolvedValue({ sealedUnitCost: null, baseUnitCostScale: 2 }),
      } as never,
      {} as never,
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

  describe.each(flows)('$name', ({ send, reference, otherReference, conflict, otherData }) => {
    it('1) dos peticiones iguales sin clave son dos movimientos', async () => {
      const { itemId } = await stock(tenantA, 10);

      const first = await send(tenantA, { itemId, quantity: 3 });
      const second = await send(tenantA, { itemId, quantity: 3 });
      const blank = await send(tenantA, { itemId, quantity: 1, idempotencyKey: '  ' });
      const blankAgain = await send(tenantA, { itemId, quantity: 1, idempotencyKey: '  ' });

      expect([first, second, blank, blankAgain].map((result) => result.created)).toEqual([
        true,
        true,
        true,
        true,
      ]);
      expect(await state(tenantA, itemId)).toEqual({ onHand: 2, movements: 4 });
    });

    it('2) con la misma clave deja un movimiento, también si agotó el saldo', async () => {
      const bulk = await stock(tenantA, 5);
      const serialized = await stock(tenantA, 1, 1);
      for (const request of [
        { itemId: bulk.itemId, quantity: 5, idempotencyKey: `todo-${bulk.itemId}` },
        {
          itemId: serialized.itemId,
          quantity: 1,
          serialNumber: serialized.assets[0]!.serial,
          idempotencyKey: `serial-${serialized.itemId}`,
        },
      ]) {
        const first = await send(tenantA, request);
        const retry = await send(tenantA, request);

        expect(retry).toMatchObject({ created: false, movement: { id: first.movement.id } });
        expect(await state(tenantA, request.itemId)).toEqual({ onHand: 0, movements: 1 });
      }
    });

    it('2) dos simultáneas con la misma clave dejan un movimiento', async () => {
      const { itemId } = await stock(tenantA, 4);
      const request = { itemId, quantity: 4, idempotencyKey: `a-la-vez-${itemId}` };

      const results = await Promise.all([send(tenantA, request), send(tenantA, request)]);

      expect(results.map((result) => result.created).sort()).toEqual([false, true]);
      expect(await state(tenantA, itemId)).toEqual({ onHand: 0, movements: 1 });
    });

    it('3) la misma clave con otros datos responde 409 y no toca los saldos', async () => {
      const { itemId, assets } = await stock(tenantA, 10, 2);
      const other = await stock(tenantA, 10);
      const bulk = { itemId: other.itemId, quantity: 2, idempotencyKey: `otros-${other.itemId}` };
      const serial = {
        itemId,
        quantity: 1,
        serialNumber: assets[0]!.serial,
        idempotencyKey: `otros-${itemId}`,
      };
      const bulkMovement = (await send(tenantA, bulk)).movement.movementNumber;
      const serialMovement = (await send(tenantA, serial)).movement.movementNumber;

      for (const [request, movementNumber] of [
        ...[
          { quantity: 3 },
          { itemId },
          { locationId: tenantA.office },
          { [reference]: otherReference },
          { lotId: randomUUID() },
          { serialNumber: assets[0]!.serial },
          ...otherData,
        ].map((change) => [{ ...bulk, ...change }, bulkMovement] as const),
        ...[{ serialNumber: assets[1]!.serial }, { serialNumber: null }].map(
          (change) => [{ ...serial, ...change }, serialMovement] as const,
        ),
      ]) {
        const retry = send(tenantA, request);
        await expect(retry).rejects.toBeInstanceOf(ConflictException);
        await expect(retry).rejects.toThrow(conflict(movementNumber));
      }

      expect(await state(tenantA, other.itemId)).toEqual({ onHand: 8, movements: 1 });
      expect(await state(tenantA, itemId)).toEqual({ onHand: 9, movements: 1 });
    });

    it('3) la misma clave en otra empresa no interfiere', async () => {
      const a = await stock(tenantA, 5);
      const b = await stock(tenantB, 5);
      const key = `compartida-${a.itemId}`;

      const first = await send(tenantA, { itemId: a.itemId, quantity: 2, idempotencyKey: key });
      const second = await send(tenantB, { itemId: b.itemId, quantity: 3, idempotencyKey: key });

      expect([first.created, second.created]).toEqual([true, true]);
      expect(await state(tenantA, a.itemId)).toEqual({ onHand: 3, movements: 1 });
      expect(await state(tenantB, b.itemId)).toEqual({ onHand: 2, movements: 1 });
    });
  });
});
