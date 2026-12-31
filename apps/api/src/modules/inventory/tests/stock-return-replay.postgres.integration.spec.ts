/**
 * Devoluciones y reintento con `idempotencyKey`, contra PostgreSQL real.
 *
 * Ejecutar (la base debe ser desechable):
 *   DB_NAME=test IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/api test:integration -- --runTestsByPath src/modules/inventory/tests/stock-return-replay.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource, IsNull } from 'typeorm';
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
  StockIssueLineSerial,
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
  InventoryResponsibleType,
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
import { ReturnAssetSchema, TransferStockSchema, type ReturnAssetInput } from '../dto';
import { AssetLifecycleService } from '../services/asset-lifecycle.service';
import { AssetLoanService } from '../services/asset-loan.service';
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
let prefixes = 0;
const nextPrefix = () => (prefixes += 1).toString(36).toUpperCase().padStart(3, '0');

const tenant = () => {
  const id = randomUUID();
  return {
    tenantId: id,
    schemaName: ephemeralSchemaName('tenant_inv_return_'),
    slug: `inv-return-${id.slice(0, 8)}`,
    main: randomUUID(),
    office: randomUUID(),
    customer: randomUUID(),
    crew: randomUUID(),
  };
};
const tenantA = tenant();
const tenantB = tenant();
type Tenant = ReturnType<typeof tenant>;

(enabled ? describe : describe.skip)('devoluciones y reintento (DB real)', () => {
  let dataSource: DataSource;
  let ledger: StockLedgerService;
  let publisher: InventoryDomainEventPublisher;

  const asTenant = <T>(context: Tenant, fn: () => Promise<T>) =>
    TenantContext.run(context as never, fn);

  const actorOf = (context: Tenant): JwtPayload => ({
    sub: randomUUID(),
    email: 'devolucion@example.invalid',
    role: UserRole.ADMIN,
    tenantId: context.tenantId,
    schemaName: context.schemaName,
    jti: randomUUID(),
    type: 'tenant',
  });

  const giveBack = (context: Tenant, input: Partial<ReturnAssetInput>) =>
    asTenant(context, () =>
      ledger.recordReturn(
        ReturnAssetSchema.parse({
          sourceLocationId: context.customer,
          destinationLocationId: context.main,
          // Desde comodato un equipo solo puede salir a tránsito.
          targetStatus:
            input.serialNumber || input.serializedAssetId
              ? SerializedAssetStatus.IN_TRANSIT
              : SerializedAssetStatus.IN_TESTING,
          ...input,
        }),
        actorOf(context),
      ),
    );

  /** Producto nuevo con `quantity` sueltas en `customer`, o con equipos instalados allí. */
  async function stock(
    context: Tenant,
    quantity: number,
    serials = 0,
    trackingMode = serials ? InventoryTrackingMode.SERIALIZED : InventoryTrackingMode.CONSUMABLE,
  ) {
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
        trackingMode,
        unitOfMeasure: 'UNIT',
        status: InventoryItemStatus.ACTIVE,
      });
      await qr.manager.insert(StockBalance, {
        tenantId: context.tenantId,
        itemId,
        locationId: context.customer,
        quantityOnHand: String(serials || quantity),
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
          currentStatus: SerializedAssetStatus.INSTALLED_COMODATO,
          currentLocationId: context.customer,
          currentResponsibleType: InventoryResponsibleType.CUSTOMER,
        });
        await qr.manager.insert(AssetLoanAssignment, {
          tenantId: context.tenantId,
          serializedAssetId: id,
          subscriberRefId: randomUUID(),
          installedAt: new Date(),
        });
      }
    });
    return { itemId, assets };
  }

  /**
   * Reinstala el equipo devuelto con datos directos: el recorrido real (pruebas, reacondicionado,
   * técnico e instalación por orden de trabajo) sale de este módulo.
   */
  const reinstall = (context: Tenant, itemId: string, assetId: string) =>
    runInTenantSchema(dataSource, context.schemaName, async (qr) => {
      await qr.manager.update(SerializedAsset, assetId, {
        currentStatus: SerializedAssetStatus.INSTALLED_COMODATO,
        currentLocationId: context.customer,
        currentResponsibleType: InventoryResponsibleType.CUSTOMER,
      });
      await qr.query(
        `UPDATE stock_balances SET quantity_on_hand = quantity_on_hand + 1
          WHERE item_id = $1 AND location_id = $2`,
        [itemId, context.customer],
      );
      const loan = await qr.manager.insert(AssetLoanAssignment, {
        tenantId: context.tenantId,
        serializedAssetId: assetId,
        subscriberRefId: randomUUID(),
        installedAt: new Date(),
      });
      return loan.identifiers[0]!['id'] as string;
    });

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
        customer: at(context.customer),
        main: at(context.main),
        movements: new Set(lines.map((line) => line.movementId)).size,
      };
    });

  const assetOf = (context: Tenant, assetId: string) =>
    runInTenantSchema(dataSource, context.schemaName, async (qr) => {
      const asset = await qr.manager.findOneByOrFail(SerializedAsset, { id: assetId });
      return { currentStatus: asset.currentStatus, currentLocationId: asset.currentLocationId };
    });

  const openLoans = (context: Tenant, assetId: string) =>
    runInTenantSchema(dataSource, context.schemaName, async (qr) => {
      const loans = await qr.manager.find(AssetLoanAssignment, {
        where: { serializedAssetId: assetId, removedAt: IsNull() },
      });
      return loans.map((loan) => loan.id);
    });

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
        StockIssueLineSerial,
        StockLocation,
        StockLot,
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
         VALUES ($1, 'Devoluciones sintéticas', $2, $3, 'ACTIVE', 'devoluciones@example.invalid')`,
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
          location(context.customer, 'CLIENTE', StockLocationType.CUSTOMER_SITE),
          location(context.crew, 'CUADRILLA', StockLocationType.MOBILE_CREW),
        ]);
      });
    }

    const lifecycle = new AssetLifecycleService(dataSource);
    const loans = new AssetLoanService(dataSource);
    publisher = new InventoryDomainEventPublisher(new EventEmitter2());
    ledger = new StockLedgerService(
      dataSource,
      new StockBalanceService(dataSource),
      new SerializedAssetService(dataSource, lifecycle, {} as never, {} as never, loans),
      lifecycle,
      {
        resolveSealedUnitCostWithManager: jest.fn().mockResolvedValue(null),
        resolveUnitCostContextWithManager: jest
          .fn()
          .mockResolvedValue({ sealedUnitCost: null, baseUnitCostScale: 2 }),
      } as never,
      loans,
      publisher,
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

  it('a) el reintento de una devolución no cierra el comodato de una instalación posterior', async () => {
    const { itemId, assets } = await stock(tenantA, 0, 1);
    const [{ id, serial }] = assets as [{ id: string; serial: string }];
    const input = { itemId, serialNumber: serial, idempotencyKey: `a-${id}` };

    const first = await giveBack(tenantA, input);
    expect(await openLoans(tenantA, id)).toEqual([]);
    const newLoan = await reinstall(tenantA, itemId, id);
    const retry = await giveBack(tenantA, input);

    expect(retry).toMatchObject({ created: false, movement: { id: first.movement.id } });
    expect(await openLoans(tenantA, id)).toEqual([newLoan]);
    expect(await state(tenantA, itemId)).toEqual({ customer: 1, main: 0, movements: 1 });
  });

  it('a) sin clave, devolver el equipo reinstalado es otra devolución y cierra su comodato', async () => {
    const { itemId, assets } = await stock(tenantA, 0, 1);
    const [{ id, serial }] = assets as [{ id: string; serial: string }];
    const input = { itemId, serialNumber: serial };

    const first = await giveBack(tenantA, input);
    await reinstall(tenantA, itemId, id);
    const second = await giveBack(tenantA, input);

    expect(second.created).toBe(true);
    expect(second.movement.id).not.toBe(first.movement.id);
    expect(await openLoans(tenantA, id)).toEqual([]);
    expect(await state(tenantA, itemId)).toEqual({ customer: 0, main: 0, movements: 2 });
  });

  it('b) dos devoluciones sin clave por la misma ruta son dos movimientos', async () => {
    const { itemId } = await stock(tenantA, 10);

    const first = await giveBack(tenantA, { itemId, quantity: 5 });
    const second = await giveBack(tenantA, { itemId, quantity: 3 });

    expect([first.created, second.created]).toEqual([true, true]);
    expect(await state(tenantA, itemId)).toEqual({ customer: 2, main: 8, movements: 2 });
  });

  it('b) una clave vacía cuenta como ausente', async () => {
    const { itemId } = await stock(tenantA, 10);

    for (const idempotencyKey of ['', '', '  ', '  ']) {
      await giveBack(tenantA, { itemId, quantity: 1, idempotencyKey });
    }

    expect(await state(tenantA, itemId)).toEqual({ customer: 6, main: 4, movements: 4 });
  });

  it('b) un equipo ya devuelto no vuelve a descontar existencias de otro', async () => {
    const { itemId, assets } = await stock(tenantA, 0, 3);
    const [transit, testing] = assets as [{ serial: string }, { id: string; serial: string }];
    // «En pruebas» solo se alcanza desde tránsito.
    await runInTenantSchema(dataSource, tenantA.schemaName, (qr) =>
      qr.manager.update(SerializedAsset, testing.id, {
        currentStatus: SerializedAssetStatus.IN_TRANSIT,
        currentLocationId: null,
      }),
    );

    for (const input of [
      { itemId, serialNumber: transit.serial },
      { itemId, serialNumber: testing.serial, targetStatus: SerializedAssetStatus.IN_TESTING },
    ] as const) {
      await giveBack(tenantA, input);
      const before = await state(tenantA, itemId);
      const again = giveBack(tenantA, input);
      await expect(again).rejects.toBeInstanceOf(BadRequestException);
      await expect(again).rejects.toThrow('Este equipo ya figura devuelto');
      expect(await state(tenantA, itemId)).toEqual(before);
    }
  });

  it('c) la misma clave con otros datos responde 409 y no toca saldos ni comodato', async () => {
    const { itemId, assets } = await stock(tenantA, 0, 2);
    const other = await stock(tenantA, 10);
    const [mine, sibling] = assets as [{ id: string; serial: string }, { serial: string }];
    const serialInput = { itemId, serialNumber: mine.serial, idempotencyKey: `c-${mine.id}` };
    const bulkInput = { itemId: other.itemId, quantity: 4, idempotencyKey: `c-${other.itemId}` };
    const serialReturn = await giveBack(tenantA, serialInput);
    const bulkReturn = await giveBack(tenantA, bulkInput);
    const newLoan = await reinstall(tenantA, itemId, mine.id);
    const before = [await state(tenantA, itemId), await state(tenantA, other.itemId)];
    const expectConflict = async (input: Partial<ReturnAssetInput>, movementNumber: string) => {
      const retry = giveBack(tenantA, input);
      await expect(retry).rejects.toBeInstanceOf(ConflictException);
      await expect(retry).rejects.toThrow(
        `Esta devolución ya se registró como ${movementNumber} con otros datos. ` +
          'Revisa el Kardex antes de registrar otra.',
      );
    };

    for (const change of [
      { serialNumber: sibling.serial },
      { itemId: other.itemId },
      { sourceLocationId: tenantA.crew },
      { targetStatus: SerializedAssetStatus.IN_TESTING as const },
      { notes: 'Otra nota' },
      { lotId: randomUUID() },
      { serialNumber: null },
    ]) {
      await expectConflict({ ...serialInput, ...change }, serialReturn.movement.movementNumber);
    }
    for (const change of [
      { quantity: 3 },
      { sourceLocationId: tenantA.crew },
      { destinationLocationId: tenantA.office },
      { serialNumber: mine.serial },
    ]) {
      await expectConflict({ ...bulkInput, ...change }, bulkReturn.movement.movementNumber);
    }

    // Por cantidad el estado de llegada no cambia el movimiento: no es «otros datos».
    await expect(
      giveBack(tenantA, { ...bulkInput, targetStatus: SerializedAssetStatus.IN_TRANSIT }),
    ).resolves.toMatchObject({ created: false, movement: { id: bulkReturn.movement.id } });

    // La clave de un traslado tampoco vale para una devolución.
    const moved = await asTenant(tenantA, () =>
      ledger.transfer(
        TransferStockSchema.parse({
          itemId: other.itemId,
          sourceLocationId: tenantA.main,
          destinationLocationId: tenantA.office,
          quantity: 1,
          handoffReference: 'ACTA-001',
          idempotencyKey: `c-traslado-${other.itemId}`,
        }),
        actorOf(tenantA),
      ),
    );
    await expectConflict(
      { ...bulkInput, idempotencyKey: `c-traslado-${other.itemId}` },
      moved.movement.movementNumber,
    );

    // Límite conocido: en tránsito el destino no se guarda, así que cambiarlo no se detecta.
    await expect(
      giveBack(tenantA, { ...serialInput, destinationLocationId: tenantA.office }),
    ).resolves.toMatchObject({ created: false, movement: { id: serialReturn.movement.id } });

    expect(await openLoans(tenantA, mine.id)).toEqual([newLoan]);
    expect(await state(tenantA, itemId)).toEqual(before[0]);
    expect(await state(tenantA, other.itemId)).toMatchObject({ customer: 6, movements: 2 });
  });

  it('d) el reintento con la misma clave deja un solo movimiento, por serial y por cantidad', async () => {
    const serialized = await stock(tenantA, 0, 1);
    const bulk = await stock(tenantA, 10);
    const inputs = [
      {
        itemId: serialized.itemId,
        serializedAssetId: serialized.assets[0]!.id,
        notes: 'Retiro',
        idempotencyKey: `d-${serialized.itemId}`,
      },
      {
        itemId: bulk.itemId,
        quantity: 4,
        targetStatus: SerializedAssetStatus.IN_TRANSIT as const,
        idempotencyKey: `d-${bulk.itemId}`,
      },
    ];

    for (const input of inputs) {
      const first = await giveBack(tenantA, input);
      const retry = await giveBack(tenantA, input);
      expect(retry).toMatchObject({ created: false, movement: { id: first.movement.id } });
      expect(retry.lines.map((line) => line.id).sort()).toEqual(
        first.lines.map((line) => line.id).sort(),
      );
    }

    expect(await state(tenantA, serialized.itemId)).toEqual({ customer: 0, main: 0, movements: 1 });
    expect(await state(tenantA, bulk.itemId)).toEqual({ customer: 6, main: 4, movements: 1 });
  });

  it('e) dos simultáneas con la misma clave dejan un solo movimiento', async () => {
    const { itemId } = await stock(tenantA, 10);
    const input = { itemId, quantity: 6, idempotencyKey: `e-${itemId}` };

    const results = await Promise.all([giveBack(tenantA, input), giveBack(tenantA, input)]);

    expect(results.map((result) => result.created).sort()).toEqual([false, true]);
    expect(await state(tenantA, itemId)).toEqual({ customer: 4, main: 6, movements: 1 });
  });

  it('f) una devolución normal cierra el comodato', async () => {
    const { itemId, assets } = await stock(tenantA, 0, 1);

    const result = await giveBack(tenantA, { itemId, serialNumber: assets[0]!.serial });

    expect(result.created).toBe(true);
    expect(await openLoans(tenantA, assets[0]!.id)).toEqual([]);
  });

  it('g) la misma clave en otra empresa no interfiere', async () => {
    const a = await stock(tenantA, 5);
    const b = await stock(tenantB, 5);
    const key = `g-${a.itemId}`;

    const first = await giveBack(tenantA, { itemId: a.itemId, quantity: 2, idempotencyKey: key });
    const second = await giveBack(tenantB, { itemId: b.itemId, quantity: 3, idempotencyKey: key });

    expect([first.created, second.created]).toEqual([true, true]);
    expect(await state(tenantA, a.itemId)).toEqual({ customer: 3, main: 2, movements: 1 });
    expect(await state(tenantB, b.itemId)).toEqual({ customer: 2, main: 3, movements: 1 });
  });

  it.each([
    ['en tránsito', SerializedAssetStatus.IN_TRANSIT],
    ['en pruebas', SerializedAssetStatus.IN_TESTING],
    ['sin estado', undefined],
  ] as const)(
    '4) por cantidad %s entra al destino y conserva el total',
    async (_, targetStatus) => {
      const { itemId } = await stock(tenantA, 10);
      const parsed = new ZodValidationPipe(ReturnAssetSchema).transform({
        itemId,
        sourceLocationId: tenantA.customer,
        destinationLocationId: tenantA.main,
        quantity: 4,
        ...(targetStatus ? { targetStatus } : {}),
      }) as ReturnAssetInput;

      await asTenant(tenantA, () => ledger.recordReturn(parsed, actorOf(tenantA)));

      expect(await state(tenantA, itemId)).toEqual({ customer: 6, main: 4, movements: 1 });
    },
  );

  it('5) comodato, tránsito y pruebas mueven el equipo una sola vez', async () => {
    const { itemId, assets } = await stock(tenantA, 0, 2);
    const [mine, sibling] = assets as [
      { id: string; serial: string },
      { id: string; serial: string },
    ];
    const siblingLoans = await openLoans(tenantA, sibling.id);
    const pickUp = { itemId, serialNumber: mine.serial, idempotencyKey: `retiro-${mine.id}` };
    const receive = {
      itemId,
      serialNumber: mine.serial,
      targetStatus: SerializedAssetStatus.IN_TESTING,
      idempotencyKey: `recepcion-${mine.id}`,
    } as const;

    const first = await giveBack(tenantA, pickUp);
    expect(await state(tenantA, itemId)).toEqual({ customer: 1, main: 0, movements: 1 });
    expect(await openLoans(tenantA, mine.id)).toEqual([]);
    const second = await giveBack(tenantA, receive);
    expect(await state(tenantA, itemId)).toEqual({ customer: 1, main: 1, movements: 2 });

    for (const [input, movement] of [
      [pickUp, first.movement],
      [receive, second.movement],
    ] as const) {
      await expect(giveBack(tenantA, input)).resolves.toMatchObject({
        created: false,
        movement: { id: movement.id },
      });
    }
    await expect(
      giveBack(tenantA, { ...receive, destinationLocationId: tenantA.office }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(await state(tenantA, itemId)).toEqual({ customer: 1, main: 1, movements: 2 });
    expect(await openLoans(tenantA, sibling.id)).toEqual(siblingLoans);
  });

  it('5) recibir un equipo en tránsito con el producto equivocado responde 400', async () => {
    const { itemId, assets } = await stock(tenantA, 0, 1);
    const other = await stock(tenantA, 5);
    const serial = assets[0]!.serial;
    await giveBack(tenantA, { itemId, serialNumber: serial });

    await expect(
      giveBack(tenantA, {
        itemId: other.itemId,
        serialNumber: serial,
        targetStatus: SerializedAssetStatus.IN_TESTING,
      }),
    ).rejects.toThrow('El serial indicado no corresponde al ítem seleccionado.');

    expect(await state(tenantA, other.itemId)).toEqual({ customer: 5, main: 0, movements: 0 });
  });

  it('6) un equipo con serial sin estado de llegada responde 400', () => {
    const pipe = new ZodValidationPipe(ReturnAssetSchema);
    for (const identifier of [{ serialNumber: 'SN-1' }, { serializedAssetId: randomUUID() }]) {
      expect(() =>
        pipe.transform({
          itemId: randomUUID(),
          sourceLocationId: tenantA.customer,
          destinationLocationId: tenantA.main,
          ...identifier,
        }),
      ).toThrow(BadRequestException);
    }
  });

  it.each([InventoryTrackingMode.SERIALIZED, InventoryTrackingMode.FIXED_ASSET])(
    '7) un producto %s sin serial responde 400 y no toca saldo, equipo ni comodato',
    async (trackingMode) => {
      const { itemId, assets } = await stock(tenantA, 0, 1, trackingMode);
      const { id } = assets[0]!;
      const loans = await openLoans(tenantA, id);

      for (const identifier of [{}, { serialNumber: '  ' }]) {
        const attempt = giveBack(tenantA, { itemId, quantity: 1, ...identifier });
        await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
        await expect(attempt).rejects.toThrow(
          'Este producto se controla por serial. Indica el serial del equipo que devuelves.',
        );
      }

      expect(await state(tenantA, itemId)).toEqual({ customer: 1, main: 0, movements: 0 });
      expect(await openLoans(tenantA, id)).toEqual(loans);
      expect(await assetOf(tenantA, id)).toEqual({
        currentStatus: SerializedAssetStatus.INSTALLED_COMODATO,
        currentLocationId: tenantA.customer,
      });
    },
  );

  it('8) un activo fijo con su serial se devuelve y cierra el comodato', async () => {
    const { itemId, assets } = await stock(tenantA, 0, 1, InventoryTrackingMode.FIXED_ASSET);
    const [{ id, serial }] = assets as [{ id: string; serial: string }];

    await giveBack(tenantA, { itemId, serialNumber: serial });

    expect(await state(tenantA, itemId)).toEqual({ customer: 0, main: 0, movements: 1 });
    expect(await openLoans(tenantA, id)).toEqual([]);
  });

  it('9) el serial de otro producto responde 400 y no mueve nada', async () => {
    const owner = await stock(tenantA, 0, 1);
    const serialized = await stock(tenantA, 0, 1);
    const consumable = await stock(tenantA, 5);
    const [{ id, serial }] = owner.assets as [{ id: string; serial: string }];
    const loans = await openLoans(tenantA, id);

    for (const input of [
      { itemId: serialized.itemId, serialNumber: serial },
      { itemId: consumable.itemId, serialNumber: serial },
      { itemId: consumable.itemId, serializedAssetId: id },
    ]) {
      await expect(giveBack(tenantA, input)).rejects.toThrow(
        'El serial indicado no corresponde al ítem seleccionado.',
      );
    }

    expect(await state(tenantA, serialized.itemId)).toMatchObject({ customer: 1, movements: 0 });
    expect(await state(tenantA, consumable.itemId)).toMatchObject({ customer: 5, movements: 0 });
    expect(await openLoans(tenantA, id)).toEqual(loans);
    expect(await assetOf(tenantA, id)).toEqual({
      currentStatus: SerializedAssetStatus.INSTALLED_COMODATO,
      currentLocationId: tenantA.customer,
    });
  });

  it('10) una devolución anterior sin serial se reconoce al reintentarla con su clave', async () => {
    const { itemId } = await stock(tenantA, 5);
    const input = { itemId, quantity: 2, idempotencyKey: `antigua-${itemId}` };
    const first = await giveBack(tenantA, input);
    // El producto pasa a controlarse por serial, como si la devolución fuera anterior a la regla.
    await runInTenantSchema(dataSource, tenantA.schemaName, (qr) =>
      qr.manager.update(InventoryItem, itemId, {
        trackingMode: InventoryTrackingMode.SERIALIZED,
      }),
    );

    await expect(giveBack(tenantA, input)).resolves.toMatchObject({
      created: false,
      movement: { id: first.movement.id },
    });
    await expect(giveBack(tenantA, { itemId, quantity: 2 })).rejects.toThrow(
      'Este producto se controla por serial.',
    );

    expect(await state(tenantA, itemId)).toEqual({ customer: 3, main: 2, movements: 1 });
  });

  it('11) devolver un lote mientras otro traslada en sentido contrario no se interbloquea', async () => {
    const { itemId } = await stock(tenantA, 1);
    const [low, high] = [tenantA.main, tenantA.office].sort() as [string, string];
    const lotId = randomUUID();
    await runInTenantSchema(dataSource, tenantA.schemaName, async (qr) => {
      await qr.query(
        `INSERT INTO stock_lots (id, tenant_id, item_id, lot_number) VALUES ($1, $2, $3, 'L-11')`,
        [lotId, tenantA.tenantId, itemId],
      );
      await qr.manager.insert(
        StockBalance,
        [low, high].map((locationId) => ({
          tenantId: tenantA.tenantId,
          itemId,
          locationId,
          lotId,
          quantityOnHand: '5',
        })),
      );
    });

    // El traslado bloquea en orden y espera el primer saldo; la devolución sale del segundo.
    const results = await holdWhile(
      dataSource,
      tenantA.schemaName,
      (manager) =>
        acquireTransactionAdvisoryLock(
          manager,
          buildStockBalanceLocationLockKey({
            tenantId: tenantA.tenantId,
            itemId,
            locationId: low,
          }),
        ),
      [
        () =>
          asTenant(tenantA, () =>
            ledger.transfer(
              TransferStockSchema.parse({
                itemId,
                lotId,
                quantity: 1,
                sourceLocationId: low,
                destinationLocationId: high,
                handoffReference: 'ACTA-011',
              }),
              actorOf(tenantA),
            ),
          ),
        () =>
          giveBack(tenantA, {
            itemId,
            lotId,
            quantity: 2,
            sourceLocationId: high,
            destinationLocationId: low,
          }),
      ],
    );

    expect(results).toEqual([
      expect.objectContaining({ status: 'fulfilled' }),
      expect.objectContaining({ status: 'fulfilled' }),
    ]);
    expect((await state(tenantA, itemId)).main).toBe(low === tenantA.main ? 6 : 4);
  });
});
