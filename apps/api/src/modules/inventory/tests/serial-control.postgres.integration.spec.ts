/**
 * Venta, consumo, traslado y baja de productos controlados por serial, contra PostgreSQL real.
 *
 * Ejecutar (la base debe ser desechable):
 *   DB_NAME=test IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/api test:integration -- --runTestsByPath src/modules/inventory/tests/serial-control.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource, IsNull } from 'typeorm';
import {
  AssetLifecycleEvent,
  AssetLoanAssignment,
  InventoryCategory,
  InventoryItem,
  InventoryWriteOff,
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
  InventoryResponsibleType,
  InventoryTrackingMode,
  SerializedAssetStatus,
  StockLocationStatus,
  StockLocationType,
  UserRole,
  WriteOffReason,
  WriteOffStatus,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import {
  InternalConsumptionSchema,
  ReturnAssetSchema,
  SaleMovementSchema,
  TransferStockSchema,
  WriteOffAssetSchema,
} from '../dto';
import { AssetLifecycleService } from '../services/asset-lifecycle.service';
import { AssetLoanService } from '../services/asset-loan.service';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { SerializedAssetService } from '../services/serialized-asset.service';
import { StockBalanceService } from '../services/stock-balance.service';
import { StockLedgerService } from '../services/stock-ledger.service';
import { WriteOffService } from '../services/write-off.service';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';
import { writeOffRespondersForTest } from './helpers/write-off-responders.fixture';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

// Prefijo de categoría único por corrida: tres caracteres de un UUID pueden chocar.
let prefixes = 0;
const nextPrefix = () => (prefixes += 1).toString(36).toUpperCase().padStart(3, '0');

const id = randomUUID();
const tenant = {
  tenantId: id,
  schemaName: ephemeralSchemaName('tenant_inv_serial_'),
  slug: `inv-serial-${id.slice(0, 8)}`,
  main: randomUUID(),
  office: randomUUID(),
  customer: randomUUID(),
};

type Request = Record<string, unknown>;

const MISSING = 'Este producto se controla por serial. Indica el serial del equipo.';
const MISSING_WRITE_OFF =
  'Este producto se controla por serial. Indica el serial del equipo que das de baja.';
const MISMATCH = 'El serial indicado no corresponde al ítem seleccionado.';
const ELSEWHERE = 'El equipo no figura en la ubicación indicada. Revisa dónde está en Activos.';

(enabled ? describe : describe.skip)('productos controlados por serial (DB real)', () => {
  let dataSource: DataSource;
  let ledger: StockLedgerService;
  let writeOffs: WriteOffService;

  const call = <T>(fn: (actor: JwtPayload) => Promise<T>) =>
    TenantContext.run(tenant as never, () =>
      fn({
        sub: randomUUID(),
        email: 'serial@example.invalid',
        role: UserRole.ADMIN,
        tenantId: tenant.tenantId,
        schemaName: tenant.schemaName,
        jti: randomUUID(),
        type: 'tenant',
      }),
    );

  const sale = (request: Request) =>
    call((actor) =>
      ledger.recordSale(
        SaleMovementSchema.parse({
          locationId: tenant.main,
          commercialRefId: 'VENTA-001',
          quantity: 1,
          ...request,
        }),
        actor,
      ),
    );
  const consume = (request: Request) =>
    call((actor) =>
      ledger.recordInternalConsumption(
        InternalConsumptionSchema.parse({
          locationId: tenant.main,
          costCenterRefId: 'CC-001',
          reason: 'Uso interno',
          quantity: 1,
          ...request,
        }),
        actor,
      ),
    );
  const transfer = (request: Request) =>
    call((actor) =>
      ledger.transfer(
        TransferStockSchema.parse({
          sourceLocationId: tenant.main,
          destinationLocationId: tenant.office,
          handoffReference: 'ACTA-001',
          quantity: 1,
          ...request,
        }),
        actor,
      ),
    );
  const requestWriteOff = (request: Request) =>
    call((actor) =>
      writeOffs.createRequest(
        WriteOffAssetSchema.parse({
          locationId: tenant.main,
          // Un equipo en bodega solo admite salir como perdido.
          reason: WriteOffReason.LOST,
          quantity: 1,
          ...request,
        }),
        actor,
      ),
    );
  const approve = (writeOffId: string) => call((actor) => writeOffs.approve(writeOffId, actor));
  const writeOff = async (request: Request) => approve((await requestWriteOff(request)).id);

  const operations = [
    { name: 'venta', run: sale, missing: MISSING },
    { name: 'consumo', run: consume, missing: MISSING },
    { name: 'traslado', run: transfer, missing: MISSING },
    { name: 'baja', run: writeOff, missing: MISSING_WRITE_OFF },
  ];

  /** Producto nuevo con `quantity` en la bodega principal y `serials` equipos registrados allí. */
  async function stock(
    quantity: number,
    serials = 0,
    trackingMode = serials ? InventoryTrackingMode.SERIALIZED : InventoryTrackingMode.CONSUMABLE,
  ) {
    const itemId = randomUUID();
    const assets: Array<{ id: string; serial: string }> = [];
    await runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
      const categoryId = randomUUID();
      await qr.manager.insert(InventoryCategory, {
        id: categoryId,
        tenantId: tenant.tenantId,
        code: `C-${itemId.slice(0, 8)}`,
        codePrefix: nextPrefix(),
        name: `Categoría ${itemId.slice(0, 8)}`,
      });
      await qr.manager.insert(InventoryItem, {
        id: itemId,
        tenantId: tenant.tenantId,
        sku: `SKU-${itemId.slice(0, 8)}`,
        name: 'Producto sintético',
        category: InventoryItemCategory.CONSUMABLES,
        categoryId,
        trackingMode,
        unitOfMeasure: 'UNIT',
        status: InventoryItemStatus.ACTIVE,
      });
      await qr.manager.insert(StockBalance, {
        tenantId: tenant.tenantId,
        itemId,
        locationId: tenant.main,
        quantityOnHand: String(quantity),
      });
      for (let n = 0; n < serials; n += 1) {
        const assetId = randomUUID();
        const serial = `SN-${assetId.slice(0, 8)}`.toUpperCase();
        assets.push({ id: assetId, serial });
        await qr.manager.insert(SerializedAsset, {
          id: assetId,
          tenantId: tenant.tenantId,
          inventoryItemId: itemId,
          serialNumber: serial,
          normalizedSerialNumber: serial,
          currentStatus: SerializedAssetStatus.AVAILABLE,
          currentLocationId: tenant.main,
        });
      }
    });
    return { itemId, assets };
  }

  /** Cómo identifica cada operación a un equipo: la baja solo admite el id. */
  const serialOf = (name: string, asset: { id: string; serial: string }) =>
    name === 'baja' ? { serializedAssetId: asset.id } : { serialNumber: asset.serial };

  const state = (itemId: string) =>
    runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
      const balances = await qr.manager.find(StockBalance, {
        where: { tenantId: tenant.tenantId, itemId },
      });
      const lines = await qr.manager.find(StockMovementLine, {
        where: { tenantId: tenant.tenantId, itemId },
      });
      const assets = await qr.manager.find(SerializedAsset, {
        where: { tenantId: tenant.tenantId, inventoryItemId: itemId },
        order: { serialNumber: 'ASC' },
      });
      const at = (locationId: string) =>
        balances
          .filter((balance) => balance.locationId === locationId)
          .reduce((sum, balance) => sum + Number(balance.quantityOnHand), 0);
      return {
        main: at(tenant.main),
        office: at(tenant.office),
        customer: at(tenant.customer),
        movements: new Set(lines.map((line) => line.movementId)).size,
        assets: assets.map((asset) => [asset.currentStatus, asset.currentLocationId]),
      };
    });

  const controlBySerial = (itemId: string) =>
    runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
      qr.manager.update(InventoryItem, itemId, {
        trackingMode: InventoryTrackingMode.SERIALIZED,
      }),
    );

  const writeOffStatus = (writeOffId: string) =>
    runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
      const row = await qr.manager.findOneByOrFail(InventoryWriteOff, { id: writeOffId });
      return row.status;
    });

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        AssetLifecycleEvent,
        AssetLoanAssignment,
        InventoryCategory,
        InventoryItem,
        InventoryWriteOff,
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

    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Seriales sintéticos', $2, $3, 'ACTIVE', 'serial@example.invalid')`,
      [tenant.tenantId, tenant.slug, tenant.schemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${tenant.schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, tenant.schemaName, tenant.slug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    await runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
      qr.manager.insert(
        StockLocation,
        [
          { id: tenant.main, code: 'PRINCIPAL', type: StockLocationType.MAIN_WAREHOUSE },
          { id: tenant.office, code: 'OFICINA', type: StockLocationType.OFFICE_STOCK },
          { id: tenant.customer, code: 'CLIENTE', type: StockLocationType.CUSTOMER_SITE },
        ].map((location) => ({
          ...location,
          tenantId: tenant.tenantId,
          name: location.code,
          status: StockLocationStatus.ACTIVE,
        })),
      ),
    );

    const lifecycle = new AssetLifecycleService(dataSource);
    const loans = new AssetLoanService(dataSource);
    const publisher = new InventoryDomainEventPublisher(new EventEmitter2());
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
    writeOffs = new WriteOffService(dataSource, ledger, publisher, writeOffRespondersForTest());
  }, 300_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenant.tenantId]);
      await dataSource.destroy();
    }
  });

  describe.each(operations)('$name', ({ name, run, missing }) => {
    it.each([InventoryTrackingMode.SERIALIZED, InventoryTrackingMode.FIXED_ASSET])(
      '%s sin serial responde 400 y no toca saldo ni equipo',
      async (trackingMode) => {
        const { itemId } = await stock(2, 2, trackingMode);
        const before = await state(itemId);

        const attempt = run({ itemId });

        await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
        await expect(attempt).rejects.toThrow(missing);
        expect(await state(itemId)).toEqual(before);
      },
    );

    it('el serial de otro producto responde 400 y no toca nada', async () => {
      const owner = await stock(1, 1);
      const serialized = await stock(1, 1);
      const consumable = await stock(5);
      const before = await Promise.all(
        [owner, serialized, consumable].map(({ itemId }) => state(itemId)),
      );

      for (const { itemId } of [serialized, consumable]) {
        const attempt = run({ itemId, ...serialOf(name, owner.assets[0]!) });
        await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
        await expect(attempt).rejects.toThrow(MISMATCH);
      }

      expect(
        await Promise.all([owner, serialized, consumable].map(({ itemId }) => state(itemId))),
      ).toEqual(before);
    });

    it('con su serial y con consumibles funciona como antes', async () => {
      const serialized = await stock(1, 1);
      const consumable = await stock(5);

      await run({ itemId: serialized.itemId, ...serialOf(name, serialized.assets[0]!) });
      await run({ itemId: consumable.itemId, quantity: 2 });

      expect(await state(serialized.itemId)).toMatchObject({ main: 0, movements: 1 });
      expect(await state(consumable.itemId)).toMatchObject({ main: 3, movements: 1 });
    });
  });

  it.each([
    ['venta', sale],
    ['consumo', consume],
    ['traslado', transfer],
  ] as const)(
    '%s: un registro anterior sin serial se reconoce al reintentarlo con su clave',
    async (_, run) => {
      const { itemId } = await stock(5);
      const request = { itemId, quantity: 2, idempotencyKey: `antigua-${itemId}` };
      const first = await run(request);
      await controlBySerial(itemId);

      await expect(run(request)).resolves.toMatchObject({
        created: false,
        movement: { id: first.movement.id },
      });
      await expect(run({ itemId, quantity: 2 })).rejects.toThrow(MISSING);
      expect(await state(itemId)).toMatchObject({ main: 3, movements: 1 });
    },
  );

  describe('baja por cantidad de unidades sin equipo registrado', () => {
    it('se admite dentro del sobrante y se rechaza por encima', async () => {
      const { itemId } = await stock(5, 2);

      await expect(requestWriteOff({ itemId, quantity: 4 })).rejects.toThrow(MISSING_WRITE_OFF);
      await writeOff({ itemId, quantity: 3 });
      await expect(requestWriteOff({ itemId, quantity: 1 })).rejects.toThrow(MISSING_WRITE_OFF);

      expect(await state(itemId)).toMatchObject({ main: 2, movements: 1 });
    });

    it('dos aprobaciones a la vez no superan el sobrante', async () => {
      const { itemId } = await stock(8, 2);
      const requests = [
        await requestWriteOff({ itemId, quantity: 4 }),
        await requestWriteOff({ itemId, quantity: 4 }),
      ];

      const results = await Promise.allSettled(requests.map(({ id }) => approve(id)));

      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(await state(itemId)).toMatchObject({ main: 4, movements: 1 });
    });

    it('una solicitud anterior que ya no cumple no se aplica y se puede rechazar', async () => {
      const { itemId } = await stock(5);
      const pending = await requestWriteOff({ itemId, quantity: 2 });
      const another = await stock(2, 2);
      // La solicitud se creó cuando el producto aún era consumible y sus unidades tenían equipo.
      await runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
        await qr.manager.update(
          SerializedAsset,
          { inventoryItemId: another.itemId },
          { inventoryItemId: itemId },
        );
        await qr.manager.update(StockBalance, { itemId }, { quantityOnHand: '2' });
      });
      await controlBySerial(itemId);

      await expect(approve(pending.id)).rejects.toThrow(MISSING_WRITE_OFF);

      expect(await writeOffStatus(pending.id)).toBe(WriteOffStatus.PENDING_APPROVAL);
      expect(await state(itemId)).toMatchObject({ main: 2, movements: 0 });
      await call((actor) => writeOffs.reject(pending.id, { notes: 'No aplica' }, actor));
      expect(await writeOffStatus(pending.id)).toBe(WriteOffStatus.REJECTED);
    });
  });

  describe('ubicación del equipo', () => {
    const giveBack = (request: Request) =>
      call((actor) =>
        ledger.recordReturn(
          ReturnAssetSchema.parse({
            sourceLocationId: tenant.customer,
            destinationLocationId: tenant.main,
            targetStatus: SerializedAssetStatus.IN_TRANSIT,
            ...request,
          }),
          actor,
        ),
      );

    const moveAsset = (assetId: string, currentLocationId: string | null) =>
      runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
        qr.manager.update(SerializedAsset, assetId, { currentLocationId }),
      );

    const addBalance = (itemId: string, locationId: string, quantity: number) =>
      runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
        qr.manager.insert(StockBalance, {
          tenantId: tenant.tenantId,
          itemId,
          locationId,
          quantityOnHand: String(quantity),
        }),
      );

    const openLoans = (assetId: string) =>
      runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
        qr.manager.count(AssetLoanAssignment, {
          where: { serializedAssetId: assetId, removedAt: IsNull() },
        }),
      );

    /** Un equipo en comodato en el sitio del cliente, con su saldo y su préstamo abierto. */
    async function installed() {
      const { itemId, assets } = await stock(0, 1);
      const asset = assets[0]!;
      await addBalance(itemId, tenant.customer, 1);
      await runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
        await qr.manager.update(SerializedAsset, asset.id, {
          currentStatus: SerializedAssetStatus.INSTALLED_COMODATO,
          currentLocationId: tenant.customer,
          currentResponsibleType: InventoryResponsibleType.CUSTOMER,
        });
        await qr.manager.insert(AssetLoanAssignment, {
          tenantId: tenant.tenantId,
          serializedAssetId: asset.id,
          subscriberRefId: randomUUID(),
          installedAt: new Date(),
        });
      });
      return { itemId, asset };
    }

    it.each([
      { name: 'venta', run: sale },
      { name: 'consumo', run: consume },
      { name: 'baja', run: requestWriteOff },
    ])(
      '$name: un equipo que no figura en la ubicación responde 400 sin cambios',
      async ({ name, run }) => {
        const { itemId, assets } = await stock(2, 2);
        await moveAsset(assets[0]!.id, tenant.office);
        await moveAsset(assets[1]!.id, null);
        const before = await state(itemId);

        for (const asset of assets) {
          const attempt = run({ itemId, ...serialOf(name, asset) });
          await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
          await expect(attempt).rejects.toThrow(ELSEWHERE);
        }

        expect(await state(itemId)).toEqual(before);
      },
    );

    it('baja: un equipo movido antes de aprobar no se aplica y la solicitud se puede rechazar', async () => {
      const { itemId, assets } = await stock(1, 1);
      const pending = await requestWriteOff({ itemId, serializedAssetId: assets[0]!.id });
      await moveAsset(assets[0]!.id, tenant.office);
      const before = await state(itemId);

      await expect(approve(pending.id)).rejects.toThrow(ELSEWHERE);

      expect(await writeOffStatus(pending.id)).toBe(WriteOffStatus.PENDING_APPROVAL);
      expect(await state(itemId)).toEqual(before);
      await call((actor) => writeOffs.reject(pending.id, { notes: 'No aplica' }, actor));
      expect(await writeOffStatus(pending.id)).toBe(WriteOffStatus.REJECTED);
    });

    it('devolución: un origen que no es la ubicación del equipo no descuenta ni cierra el comodato', async () => {
      const { itemId, asset } = await installed();
      await addBalance(itemId, tenant.office, 1);
      const before = await state(itemId);

      const attempt = giveBack({
        itemId,
        serialNumber: asset.serial,
        sourceLocationId: tenant.office,
      });

      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toThrow(ELSEWHERE);
      expect(await state(itemId)).toEqual(before);
      expect(await openLoans(asset.id)).toBe(1);
    });

    it('devolución: recibir desde tránsito admite cualquier origen', async () => {
      const { itemId, asset } = await installed();
      await giveBack({ itemId, serialNumber: asset.serial });

      await giveBack({
        itemId,
        serialNumber: asset.serial,
        sourceLocationId: tenant.office,
        targetStatus: SerializedAssetStatus.IN_TESTING,
      });

      expect(await state(itemId)).toMatchObject({
        main: 1,
        office: 0,
        customer: 0,
        movements: 2,
        assets: [[SerializedAssetStatus.IN_TESTING, tenant.main]],
      });
    });

    it('baja de un equipo en comodato desde el sitio del cliente cierra el comodato', async () => {
      const { itemId, asset } = await installed();

      await writeOff({ itemId, serializedAssetId: asset.id, locationId: tenant.customer });

      expect(await state(itemId)).toMatchObject({
        customer: 0,
        assets: [[SerializedAssetStatus.LOST, null]],
      });
      expect(await openLoans(asset.id)).toBe(0);
    });

    it('baja solo con el equipo guarda su producto y descuenta una unidad', async () => {
      const { itemId, assets } = await stock(1, 1);

      const pending = await requestWriteOff({ serializedAssetId: assets[0]!.id });
      expect(pending.itemId).toBe(itemId);
      await approve(pending.id);

      expect(await state(itemId)).toMatchObject({
        main: 0,
        movements: 1,
        assets: [[SerializedAssetStatus.LOST, null]],
      });
    });

    it('una solicitud anterior guardada sin producto se puede aprobar', async () => {
      const { itemId, assets } = await stock(1, 1);
      const writeOffId = randomUUID();
      await runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
        qr.manager.insert(InventoryWriteOff, {
          id: writeOffId,
          tenantId: tenant.tenantId,
          serializedAssetId: assets[0]!.id,
          itemId: null,
          locationId: tenant.main,
          quantity: '1',
          reason: WriteOffReason.LOST,
          status: WriteOffStatus.PENDING_APPROVAL,
          requestedByUserId: randomUUID(),
        }),
      );

      await approve(writeOffId);

      expect(await writeOffStatus(writeOffId)).toBe(WriteOffStatus.COMPLETED);
      expect(await state(itemId)).toMatchObject({ main: 0, movements: 1 });
    });

    it.each([
      { name: 'venta', run: sale },
      { name: 'consumo', run: consume },
    ])(
      '$name: el reintento con clave devuelve la existente aunque el equipo ya no tenga ubicación',
      async ({ run }) => {
        const { itemId, assets } = await stock(1, 1);
        const request = {
          itemId,
          serialNumber: assets[0]!.serial,
          idempotencyKey: `loc-${itemId}`,
        };
        const first = await run(request);

        await expect(run(request)).resolves.toMatchObject({
          created: false,
          movement: { id: first.movement.id },
        });
        expect(await state(itemId)).toMatchObject({ main: 0, movements: 1 });
      },
    );
  });
});
