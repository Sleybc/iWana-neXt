/**
 * Lo dañado no sale hasta repararse (MOD12, bloque E; ADR-055), contra PostgreSQL real: condición
 * del equipo, salidas, traslados con acta, reparación, material sin serial y lo que sigue permitido.
 *
 * Ejecutar (la base debe ser desechable):
 *   DB_NAME=test IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/api test:integration -- --runTestsByPath src/modules/inventory/tests/damaged-stock.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource, EntityManager } from 'typeorm';
import {
  AssetLifecycleEvent,
  AssetLoanAssignment,
  GoodsReceipt,
  GoodsReceiptLine,
  InventoryCategory,
  InventoryItem,
  InventoryWriteOff,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequestLine,
  SerializedAsset,
  StockBalance,
  StockCount,
  StockCountLine,
  StockIssue,
  StockIssueLine,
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
  ExecutionOrderItemAction,
  InventoryDisposition,
  InventoryItemCategory,
  InventoryItemStatus,
  InventoryTrackingMode,
  PurchaseOrderStatus,
  SerializedAssetStatus,
  StockAdjustmentReason,
  StockBalanceCondition,
  StockIssueType,
  StockLocationStatus,
  StockLocationType,
  StockMovementOrigin,
  UserRole,
  WriteOffReason,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import {
  CreateStockAdjustmentSchema,
  ExecutionOrderMovementSchema,
  InternalConsumptionSchema,
  RefurbishMaterialSchema,
  ReturnAssetSchema,
  SaleMovementSchema,
  TransferStockSchema,
  WriteOffAssetSchema,
} from '../dto';
import type { CreateStockIssueInput } from '../dto';
import { AssetLifecycleService } from '../services/asset-lifecycle.service';
import { AssetLoanService } from '../services/asset-loan.service';
import { CycleCountService } from '../services/cycle-count.service';
import { ExecutorCustodyService } from '../services/executor-custody.service';
import { GoodsReceiptService } from '../services/goods-receipt.service';
import { InventoryCostingService } from '../services/inventory-costing.service';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { FinishRepairSchema, FinishTestingSchema } from '../dto/asset-review.dto';
import { PurchasingService } from '../services/purchasing.service';
import { SerializedAssetService } from '../services/serialized-asset.service';
import { SerializedGroupValidator } from '../services/serialized-group.validator';
import { StockBalanceService } from '../services/stock-balance.service';
import { StockIssuePickingService } from '../services/stock-issue-picking.service';
import { StockIssueService } from '../services/stock-issue.service';
import { StockLedgerService } from '../services/stock-ledger.service';
import { StockOverviewService } from '../services/stock-overview.service';
import { WriteOffService } from '../services/write-off.service';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';
import { writeOffRespondersForTest } from './helpers/write-off-responders.fixture';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

// Prefijo de categoría único por corrida: tres caracteres de un UUID pueden chocar.
let sequence = 0;
const nextSequence = () => (sequence += 1).toString(36).toUpperCase().padStart(3, '0');

const id = randomUUID();
const tenant = {
  tenantId: id,
  schemaName: ephemeralSchemaName('tenant_inv_damaged_'),
  slug: `inv-damaged-${id.slice(0, 8)}`,
  main: randomUUID(),
  crew: randomUUID(),
  repair: randomUUID(),
  customer: randomUUID(),
  quarantine: randomUUID(),
  technician: randomUUID(),
  technicianRef: randomUUID(),
};

type Request = Record<string, unknown>;
type Unit = { itemId: string; assetId: string; serial: string; lotId: string };
type Stock = Partial<Record<StockBalanceCondition, number>>;

const { NEW, REFURBISHED, DAMAGED } = StockBalanceCondition;
const { AVAILABLE, AVAILABLE_REFURBISHED, IN_REPAIR, IN_TESTING } = SerializedAssetStatus;
const DAMAGED_ASSET = 'está dañado: envíalo a reparación o solicita su baja.';
const DAMAGED_MATERIAL =
  'Este material está dañado: pásalo a reacondicionado o solicita su baja antes de entregarlo.';

(enabled ? describe : describe.skip)('lo dañado no sale hasta repararse (DB real)', () => {
  let dataSource: DataSource;
  let ledger: StockLedgerService;
  let writeOffs: WriteOffService;
  let receipts: GoodsReceiptService;
  let issues: StockIssueService;
  let counts: CycleCountService;
  let picking: StockIssuePickingService;
  let assetService: SerializedAssetService;
  let overview: StockOverviewService;

  const call = <T>(fn: (actor: JwtPayload) => Promise<T>) =>
    TenantContext.run(tenant as never, () =>
      fn({
        sub: randomUUID(),
        email: 'danados@example.invalid',
        role: UserRole.ADMIN,
        tenantId: tenant.tenantId,
        schemaName: tenant.schemaName,
        jti: randomUUID(),
        type: 'tenant',
      }),
    );

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        AssetLifecycleEvent,
        AssetLoanAssignment,
        GoodsReceipt,
        GoodsReceiptLine,
        InventoryCategory,
        InventoryItem,
        InventoryWriteOff,
        PurchaseOrder,
        PurchaseOrderLine,
        PurchaseRequestLine,
        SerializedAsset,
        StockBalance,
        StockCount,
        StockCountLine,
        StockIssue,
        StockIssueLine,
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

    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Dañados sintéticos', $2, $3, 'ACTIVE', 'danados@example.invalid')`,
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
          { id: tenant.repair, code: 'AREA_REPARACION', type: StockLocationType.REPAIR },
          {
            id: tenant.crew,
            code: 'CUADRILLA',
            type: StockLocationType.MOBILE_CREW,
            responsibleRefId: randomUUID(),
          },
          { id: tenant.customer, code: 'CLIENTE', type: StockLocationType.CUSTOMER_SITE },
          { id: tenant.quarantine, code: 'CUARENTENA', type: StockLocationType.QUARANTINE },
          {
            id: tenant.technician,
            code: 'TECNICO',
            type: StockLocationType.MOBILE_TECHNICIAN,
            responsibleRefId: tenant.technicianRef,
            maxCapacity: '1000',
          },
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
    const assets = new SerializedAssetService(
      dataSource,
      lifecycle,
      {} as never,
      {} as never,
      loans,
    );
    const costing = new InventoryCostingService();
    ledger = new StockLedgerService(
      dataSource,
      new StockBalanceService(dataSource),
      assets,
      lifecycle,
      costing,
      loans,
      publisher,
      mobileUnitConfirmationsForTest(),
    );
    writeOffs = new WriteOffService(dataSource, ledger, publisher, writeOffRespondersForTest());
    receipts = new GoodsReceiptService(
      dataSource,
      // Solo se usa la lectura de la orden.
      { requirePurchaseOrder: PurchasingService.prototype.requirePurchaseOrder } as never,
      ledger,
      assets,
      costing,
      publisher,
    );
    issues = new StockIssueService(
      dataSource,
      ledger,
      new StockBalanceService(dataSource),
      publisher,
      new SerializedGroupValidator(),
    );
    counts = new CycleCountService(dataSource, ledger, publisher);
    overview = new StockOverviewService(dataSource);
    picking = new StockIssuePickingService(dataSource);
    assetService = assets;
  }, 300_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenant.tenantId]);
      await dataSource.destroy();
    }
  });

  const inSchema = <T>(work: (manager: EntityManager) => Promise<T>) =>
    runInTenantSchema(dataSource, tenant.schemaName, (qr) => work(qr.manager));
  const sql = <T = unknown>(query: string, params: unknown[]) =>
    inSchema((manager) => manager.query(query, params) as Promise<T>);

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
          destinationLocationId: tenant.technician,
          handoffReference: 'ACTA-001',
          quantity: 1,
          ...request,
        }),
        actor,
      ),
    );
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
  const install = (unit: Unit) =>
    call((actor) =>
      ledger.recordExecutionOrderMovement(
        ExecutionOrderMovementSchema.parse({
          executionOrderId: randomUUID(),
          itemId: unit.itemId,
          technicianCustodyId: tenant.technician,
          serialNumber: unit.serial,
          customerSiteLocationId: tenant.customer,
          subscriberId: randomUUID(),
          action: ExecutionOrderItemAction.INSTALL,
          finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
        }),
        actor,
      ),
    );
  const requestWriteOff = (request: Request) =>
    call((actor) =>
      writeOffs.createRequest(
        WriteOffAssetSchema.parse({
          locationId: tenant.main,
          reason: WriteOffReason.LOST,
          quantity: 1,
          ...request,
        }),
        actor,
      ),
    );
  const approve = (writeOffId: string) => call((actor) => writeOffs.approve(writeOffId, actor));

  /** Producto nuevo recibido en la bodega principal, con una línea (y un lote) por condición. */
  async function receive(
    stock: Stock,
    trackingMode = InventoryTrackingMode.SERIALIZED,
  ): Promise<{
    itemId: string;
    units: Record<StockBalanceCondition, Unit[]>;
    lots: Record<StockBalanceCondition, string>;
  }> {
    const itemId = randomUUID();
    const purchaseOrderId = randomUUID();
    const serialized = trackingMode !== InventoryTrackingMode.CONSUMABLE;
    const lines = Object.entries(stock).map(([condition, quantity]) => ({
      purchaseOrderLineId: randomUUID(),
      itemId,
      quantityReceived: quantity,
      condition: condition as StockBalanceCondition,
      serialNumbers: serialized
        ? Array.from({ length: quantity }, () => `SN-${randomUUID().slice(0, 8)}`.toUpperCase())
        : [],
    }));
    await inSchema(async (manager) => {
      const categoryId = randomUUID();
      await manager.insert(InventoryCategory, {
        id: categoryId,
        tenantId: tenant.tenantId,
        code: `C-${itemId.slice(0, 8)}`,
        codePrefix: nextSequence(),
        name: `Categoría ${itemId.slice(0, 8)}`,
      });
      await manager.insert(InventoryItem, {
        id: itemId,
        tenantId: tenant.tenantId,
        sku: `SKU-${itemId.slice(0, 8)}`,
        name: 'Producto sintético',
        brand: itemId,
        category: InventoryItemCategory.CONSUMABLES,
        categoryId,
        trackingMode,
        unitOfMeasure: 'UNIT',
        status: InventoryItemStatus.ACTIVE,
      });
      await manager.insert(PurchaseOrder, {
        id: purchaseOrderId,
        tenantId: tenant.tenantId,
        orderNumber: `OC-${nextSequence()}`,
        partyRefId: randomUUID(),
        status: PurchaseOrderStatus.APPROVED,
      });
      await manager.insert(
        PurchaseOrderLine,
        lines.map((line, index) => ({
          id: line.purchaseOrderLineId,
          tenantId: tenant.tenantId,
          purchaseOrderId,
          itemId,
          quantity: String(line.quantityReceived),
          unitCost: String(10 + index),
        })),
      );
    });
    await call((actor) =>
      receipts.receivePurchaseOrder(
        purchaseOrderId,
        { destinationLocationId: tenant.main, lines } as never,
        actor,
      ),
    );
    const assets = await inSchema((manager) =>
      manager.find(SerializedAsset, {
        where: { tenantId: tenant.tenantId, inventoryItemId: itemId },
      }),
    );
    const balances = await inSchema((manager) =>
      manager.find(StockBalance, { where: { tenantId: tenant.tenantId, itemId } }),
    );
    const unitsOf = (condition: StockBalanceCondition) =>
      (lines.find((line) => line.condition === condition)?.serialNumbers ?? []).map((serial) => {
        const asset = assets.find((row) => row.serialNumber === serial)!;
        return { itemId, assetId: asset.id, serial, lotId: asset.lotId! };
      });
    return {
      itemId,
      lots: Object.fromEntries(
        balances.map((balance) => [balance.condition, balance.lotId]),
      ) as Record<StockBalanceCondition, string>,
      units: {
        [NEW]: unitsOf(NEW),
        [REFURBISHED]: unitsOf(REFURBISHED),
        [DAMAGED]: unitsOf(DAMAGED),
      },
    };
  }

  const material = (stock: Stock) => receive(stock, InventoryTrackingMode.CONSUMABLE);

  /** Saldos con existencia o reserva: «UBICACIÓN CONDICIÓN: existencia», más «(r n)». */
  const stockOf = async (itemId: string) => {
    const rows = await sql<
      Array<{ code: string; condition: string; units: number; reserved: number }>
    >(
      `SELECT l.code, b.condition::text, SUM(b.quantity_on_hand)::float AS units,
                SUM(b.quantity_reserved)::float AS reserved
           FROM stock_balances b JOIN stock_locations l ON l.id = b.location_id
          WHERE b.item_id = $1 GROUP BY 1, 2`,
      [itemId],
    );
    return rows
      .filter((row) => row.units !== 0 || row.reserved !== 0)
      .map(
        (row) =>
          `${row.code} ${row.condition}: ${row.units}` +
          (row.reserved ? ` (r ${row.reserved})` : ''),
      )
      .sort();
  };

  const asset = (unit: Unit) =>
    inSchema((manager) => manager.findOneByOrFail(SerializedAsset, { id: unit.assetId }));
  const assetState = async (unit: Unit) => {
    const { currentStatus, currentLocationId, condition } = await asset(unit);
    return [currentStatus, currentLocationId, condition];
  };

  /** Equipos anteriores a la migración 250 que esta no pudo resolver. */
  const forgetCondition = (itemId: string) =>
    sql('UPDATE serialized_assets SET condition = NULL WHERE inventory_item_id = $1', [itemId]);
  /** Mezcla en un solo saldo sin lote por condición, como dejaron los movimientos antiguos. */
  const dropLots = async (itemId: string) => {
    await sql('UPDATE stock_balances SET lot_id = NULL WHERE item_id = $1', [itemId]);
    await sql('UPDATE serialized_assets SET lot_id = NULL WHERE inventory_item_id = $1', [itemId]);
  };
  /** Todo lo del producto pasa a dañado, como lo dejó un registro anterior a la regla. */
  const breakStock = async (itemId: string) => {
    await sql("UPDATE stock_balances SET condition = 'DAMAGED' WHERE item_id = $1", [itemId]);
    await sql("UPDATE stock_issue_lines SET condition = 'DAMAGED' WHERE item_id = $1", [itemId]);
    await sql("UPDATE serialized_assets SET condition = 'DAMAGED' WHERE inventory_item_id = $1", [
      itemId,
    ]);
  };

  const lineOf = (unit: Unit, condition = NEW) => ({
    itemId: unit.itemId,
    requestedQty: 1,
    serializedAssetIds: [unit.assetId],
    lotId: unit.lotId,
    condition,
  });
  const TO_TECHNICIAN = {
    type: StockIssueType.TECHNICIAN_CUSTODY,
    destinationLocationId: tenant.technician,
  };
  const createIssue = (lines: Request[], extra: Request = TO_TECHNICIAN) =>
    call((actor) =>
      issues.create(
        { sourceLocationId: tenant.main, lines, ...extra } as unknown as CreateStockIssueInput,
        actor,
      ),
    );
  const editIssue = (issueId: string, lines: Request[]) =>
    call((actor) => issues.update(issueId, { lines } as never, actor));
  const cancelIssue = (issueId: string) => call((actor) => issues.cancel(issueId, actor));
  const dispatch = (issueId: string) =>
    call((actor) => issues.dispatch(issueId, { handoffMethod: 'ACTA-001' } as never, actor));
  const pick = async (itemId: string, scope = 'with-stock') =>
    (
      await call(() =>
        picking.listPickableItems({
          sourceLocationId: tenant.main,
          q: itemId,
          scope,
        } as never),
      )
    ).data[0];
  const breakdown = (itemId: string) => call(() => overview.getBreakdown(itemId));
  const finishTesting = (unit: Unit, outcome = 'WORKS', notes?: string) =>
    call((actor) =>
      ledger.finishAssetTesting(unit.assetId, FinishTestingSchema.parse({ outcome, notes }), actor),
    );
  const sendToRepair = (unit: Unit) => finishTesting(unit, 'NEEDS_REPAIR', 'No enciende');
  const finishRepair = (unit: Unit, notes?: string) =>
    call((actor) =>
      ledger.finishAssetRepair(unit.assetId, FinishRepairSchema.parse({ notes }), actor),
    );
  const refurbish = (request: Request) =>
    call((actor) =>
      ledger.refurbishMaterial(
        RefurbishMaterialSchema.parse({
          locationId: tenant.main,
          quantity: 1,
          reason: 'Se cambió el conector',
          idempotencyKey: `reacondicionar-${randomUUID()}`,
          ...request,
        }),
        actor,
      ),
    );
  /** Líneas del kardex de un origen: «CONDICIÓN lote: cantidad». */
  const kardex = async (itemId: string, origin: StockMovementOrigin) =>
    (
      await sql<Array<{ condition: string; lot: string | null; units: number }>>(
        `SELECT ml.condition::text, ml.lot_id AS lot, ml.quantity::float AS units
             FROM stock_movement_lines ml JOIN stock_movements m ON m.id = ml.movement_id
            WHERE ml.item_id = $1 AND m.origin = $2 ORDER BY ml.quantity`,
        [itemId, origin],
      )
    ).map((row) => [row.condition, row.lot, row.units]);

  const costOf = async (itemId: string) =>
    (await inSchema((manager) => manager.findOneByOrFail(InventoryItem, { id: itemId })))
      .averageCost;

  const rejects = async (attempt: Promise<unknown>, message: string) => {
    await expect(attempt).rejects.toThrow(message);
    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
  };

  describe('condición del equipo', () => {
    it('la fija la entrada y la conserva cada movimiento', async () => {
      const { itemId, units } = await receive({ [NEW]: 1, [REFURBISHED]: 1, [DAMAGED]: 1 });
      for (const condition of [NEW, REFURBISHED, DAMAGED]) {
        expect((await asset(units[condition][0]!)).condition).toBe(condition);
      }

      const unit = units[REFURBISHED][0]!;
      const issue = await createIssue([lineOf(unit, REFURBISHED)]);
      await dispatch(issue.id);
      expect(await assetState(unit)).toEqual([
        SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN,
        tenant.technician,
        REFURBISHED,
      ]);
      await install(unit);
      expect((await asset(unit)).condition).toBe(REFURBISHED);
      // El retiro del cliente entra con la condición del equipo, no como nuevo.
      const back = { itemId, serialNumber: unit.serial };
      await giveBack(back);
      expect(await assetState(unit)).toEqual([SerializedAssetStatus.IN_TRANSIT, null, REFURBISHED]);
      await giveBack({ ...back, targetStatus: IN_TESTING });
      expect(await assetState(unit)).toEqual([IN_TESTING, tenant.main, REFURBISHED]);
      expect(await stockOf(itemId)).toEqual([
        'PRINCIPAL DAMAGED: 1',
        'PRINCIPAL NEW: 1',
        'PRINCIPAL REFURBISHED: 1',
      ]);
    });

    it('sin condición guardada, manda el saldo: si solo hay dañado, no sale', async () => {
      const { itemId, units } = await receive({ [NEW]: 1, [DAMAGED]: 1 });
      await forgetCondition(itemId);

      await rejects(createIssue([lineOf(units[DAMAGED][0]!)]), DAMAGED_ASSET);
      await rejects(transfer({ itemId, serialNumber: units[DAMAGED][0]!.serial }), DAMAGED_ASSET);
      expect(await pick(itemId)).toMatchObject({ availableSerialCount: 1 });

      await dispatch((await createIssue([lineOf(units[NEW][0]!)])).id);
      expect((await asset(units[NEW][0]!)).condition).toBe(NEW);
    });

    it('sin condición guardada y con saldo mezclado sale uno bueno, y el que queda ya no', async () => {
      const { itemId, units } = await receive({ [NEW]: 1, [DAMAGED]: 1 });
      await dropLots(itemId);
      await forgetCondition(itemId);
      const [first, second] = [units[NEW][0]!, units[DAMAGED][0]!];

      await transfer({ itemId, serialNumber: first.serial });

      expect((await asset(first)).condition).toBe(NEW);
      await rejects(transfer({ itemId, serialNumber: second.serial }), DAMAGED_ASSET);
      expect(await pick(itemId, 'catalog')).toMatchObject({ availableSerialCount: 0 });
      expect(
        (await call(() => assetService.list({ itemId } as never))).data.find(
          (row) => row.id === second.assetId,
        )!.condition,
      ).toBe(DAMAGED);
    });

    it('sin condición guardada, uno bueno sale aunque lo utilizable sea reacondicionado', async () => {
      const { itemId, units } = await receive({ [REFURBISHED]: 2, [DAMAGED]: 1 });
      await dropLots(itemId);
      await forgetCondition(itemId);
      const [first, second] = units[REFURBISHED];

      await transfer({ itemId, serialNumber: first!.serial });
      await sale({ itemId, serialNumber: second!.serial });

      expect((await asset(first!)).condition).toBe(REFURBISHED);
      expect(await stockOf(itemId)).toEqual(['PRINCIPAL DAMAGED: 1', 'TECNICO REFURBISHED: 1']);
      await install(first!);
    });

    it('si una salida se llevó la unidad de otra condición, el que queda no se bloquea', async () => {
      const { itemId, units } = await receive({ [NEW]: 2, [REFURBISHED]: 1 });
      await dropLots(itemId);
      const [one, other] = units[NEW];
      // La línea sale como nueva aunque el equipo sea el reacondicionado.
      const issue = await createIssue([
        { ...lineOf(units[REFURBISHED][0]!), lotId: null },
        { ...lineOf(one!), lotId: null },
      ]);
      await dispatch(issue.id);
      expect(await stockOf(itemId)).toEqual(['PRINCIPAL REFURBISHED: 1', 'TECNICO NEW: 2']);

      await transfer({ itemId, serialNumber: other!.serial });

      expect((await asset(other!)).condition).toBe(REFURBISHED);
      await install(other!);
    });

    it('sin condición guardada, el que está en pruebas ocupa el saldo bueno', async () => {
      const { itemId, units } = await receive({ [NEW]: 1, [DAMAGED]: 1 });
      await dropLots(itemId);
      await forgetCondition(itemId);
      await sql("UPDATE serialized_assets SET current_status = 'IN_TESTING' WHERE id = $1", [
        units[NEW][0]!.assetId,
      ]);

      await rejects(transfer({ itemId, serialNumber: units[DAMAGED][0]!.serial }), DAMAGED_ASSET);
      await finishTesting(units[NEW][0]!);
      await transfer({ itemId, serialNumber: units[NEW][0]!.serial });
      expect(await stockOf(itemId)).toEqual(['PRINCIPAL DAMAGED: 1', 'TECNICO NEW: 1']);
    });
  });

  describe('salidas y entregas', () => {
    it('el material de una salida no cuenta lo dañado', async () => {
      const { itemId, units } = await receive({ [NEW]: 3, [DAMAGED]: 2 });

      expect(await pick(itemId)).toMatchObject({
        totalAvailable: '3.00',
        availability: [{ condition: NEW, quantityOnHand: '3.00', available: '3.00' }],
        lots: [{ lotId: units[NEW][0]!.lotId, available: '3.00' }],
        availableSerialCount: 3,
      });

      const broken = await material({ [DAMAGED]: 4 });
      expect(await pick(broken.itemId)).toBeUndefined();
      expect(await pick(broken.itemId, 'catalog')).toMatchObject({
        totalAvailable: '0.00',
        availability: [],
        lots: [],
      });
    });

    it('la lista de seriales a elegir no trae los dañados; la general sí, con su condición', async () => {
      const { itemId, units } = await receive({ [NEW]: 1, [DAMAGED]: 1 });
      const serials = async (extra: Request) =>
        (await call(() => assetService.list({ itemId, ...extra } as never))).data
          .map((row) => [row.serialNumber, row.condition])
          .sort();

      const good = [units[NEW][0]!.serial, NEW];
      const bad = [units[DAMAGED][0]!.serial, DAMAGED];
      expect(await serials({ excludeDamaged: 'true' })).toEqual([good]);
      expect(await serials({})).toEqual([good, bad].sort());

      await forgetCondition(itemId);
      expect(await serials({ excludeDamaged: 'true' })).toEqual([good].map(([s]) => [s, null]));
      expect(await serials({})).toEqual([[good[0], null], bad].sort());
    });

    it.each([
      { name: 'entrega a técnico', extra: TO_TECHNICIAN },
      {
        name: 'venta',
        extra: { type: StockIssueType.SALE_DISPATCH, originRefId: 'V-1', commercialRefId: 'V-1' },
      },
      {
        name: 'consumo',
        extra: { type: StockIssueType.INTERNAL_CONSUMPTION, costCenter: 'CC-1', reason: 'Uso' },
      },
    ])('$name: no reserva lo dañado, ni al crear ni al editar', async ({ extra }) => {
      const { itemId, units } = await receive({ [NEW]: 1, [DAMAGED]: 1 });
      const bad = units[DAMAGED][0]!;
      const supplies = await material({ [NEW]: 5, [DAMAGED]: 5 });
      const badMaterial = { itemId: supplies.itemId, requestedQty: 2, condition: DAMAGED };

      for (const condition of [NEW, DAMAGED]) {
        await rejects(createIssue([lineOf(bad, condition)], extra), DAMAGED_ASSET);
      }
      await rejects(createIssue([badMaterial], extra), DAMAGED_MATERIAL);
      const issue = await createIssue([lineOf(units[NEW][0]!)], extra);
      await rejects(editIssue(issue.id, [lineOf(bad, DAMAGED)]), DAMAGED_ASSET);
      await rejects(editIssue(issue.id, [badMaterial]), DAMAGED_MATERIAL);

      expect(await stockOf(itemId)).toEqual(['PRINCIPAL DAMAGED: 1', 'PRINCIPAL NEW: 1 (r 1)']);
      expect(await stockOf(supplies.itemId)).toEqual(['PRINCIPAL DAMAGED: 5', 'PRINCIPAL NEW: 5']);
    });

    it.each(['technician', 'crew', 'customer'] as const)(
      'no se traslada con acta a %s',
      async (destination) => {
        const { itemId, units } = await receive({ [DAMAGED]: 1 });
        const supplies = await material({ [DAMAGED]: 5 });
        const destinationLocationId = tenant[destination];

        for (const extra of [{}, { condition: DAMAGED }]) {
          await rejects(
            transfer({
              itemId,
              serialNumber: units[DAMAGED][0]!.serial,
              destinationLocationId,
              ...extra,
            }),
            DAMAGED_ASSET,
          );
        }
        await rejects(
          transfer({ itemId: supplies.itemId, destinationLocationId, condition: DAMAGED }),
          DAMAGED_MATERIAL,
        );
        expect(await stockOf(itemId)).toEqual(['PRINCIPAL DAMAGED: 1']);
      },
    );

    it('la venta y el consumo directos tampoco lo entregan', async () => {
      const { itemId, units } = await receive({ [NEW]: 1, [DAMAGED]: 1 });
      const bad = { itemId, serialNumber: units[DAMAGED][0]!.serial };

      await rejects(sale(bad), DAMAGED_ASSET);
      await rejects(consume(bad), DAMAGED_ASSET);

      await sale({ itemId, serialNumber: units[NEW][0]!.serial });
      expect(await stockOf(itemId)).toEqual(['PRINCIPAL DAMAGED: 1']);
    });

    it('la venta de un reacondicionado descuenta de su saldo', async () => {
      const { itemId, units } = await receive({ [NEW]: 1, [REFURBISHED]: 1 });

      await sale({ itemId, serialNumber: units[REFURBISHED][0]!.serial });

      expect(await stockOf(itemId)).toEqual(['PRINCIPAL NEW: 1']);
    });

    it('una orden no instala el dañado que quedó en poder de un técnico', async () => {
      const { itemId, units } = await receive({ [NEW]: 2 });
      for (const unit of units[NEW]) {
        await transfer({ itemId, serialNumber: unit.serial });
      }
      await sql("UPDATE serialized_assets SET condition = 'DAMAGED' WHERE id = $1", [
        units[NEW][0]!.assetId,
      ]);

      await expect(install(units[NEW][0]!)).rejects.toMatchObject({
        reasonCode: 'CUSTODY_INSUFFICIENT',
      });
      await install(units[NEW][1]!);
    });
  });

  describe('borradores que ya reservaron dañado', () => {
    const drafts = [
      {
        name: 'equipo',
        message: DAMAGED_ASSET,
        open: async () => {
          const { itemId, units } = await receive({ [NEW]: 1 });
          return { itemId, issue: await createIssue([lineOf(units[NEW][0]!)]) };
        },
      },
      {
        name: 'material',
        message: DAMAGED_MATERIAL,
        open: async () => {
          const { itemId, lots } = await material({ [NEW]: 3 });
          const line = { itemId, requestedQty: 1, lotId: lots[NEW] };
          return { itemId, issue: await createIssue([line]) };
        },
      },
    ];

    it.each(drafts)('$name: no se despacha y cancelarlo libera la reserva', async (draft) => {
      const { itemId, issue } = await draft.open();
      await breakStock(itemId);
      const [before] = await stockOf(itemId);
      expect(before).toContain('(r 1)');

      await rejects(dispatch(issue.id), draft.message);
      expect(await stockOf(itemId)).toEqual([before]);

      await cancelIssue(issue.id);
      expect(await stockOf(itemId)).toEqual([before!.replace(' (r 1)', '')]);
    });

    it.each(drafts)('$name: quitarlo al editar libera la reserva', async (draft) => {
      const { itemId, issue } = await draft.open();
      await breakStock(itemId);
      const [before] = await stockOf(itemId);
      const other = await material({ [NEW]: 2 });

      await editIssue(issue.id, [
        { itemId: other.itemId, requestedQty: 2, lotId: other.lots[NEW] },
      ]);

      expect(await stockOf(itemId)).toEqual([before!.replace(' (r 1)', '')]);
      await dispatch(issue.id);
      expect(await stockOf(other.itemId)).toEqual(['TECNICO NEW: 2']);
    });
  });

  describe('reparación de un equipo dañado', () => {
    it('disponible y dañado: pasa a reparación y vuelve reacondicionado, con su Kardex', async () => {
      const { itemId, units } = await receive({ [NEW]: 1, [DAMAGED]: 2 });
      const unit = units[DAMAGED][0]!;
      const averageCost = await costOf(itemId);

      expect(await sendToRepair(unit)).toEqual({
        id: unit.assetId,
        currentStatus: IN_REPAIR,
        currentLocationId: tenant.main,
      });
      expect(await assetState(unit)).toEqual([IN_REPAIR, tenant.main, DAMAGED]);
      // Su saldo ya no contaba: estar en reparación no descuenta además uno bueno.
      expect(await breakdown(itemId)).toMatchObject({ available: '1.00', unavailable: '2.00' });
      expect(await pick(itemId)).toMatchObject({ totalAvailable: '1.00' });

      await finishRepair(unit, 'Se cambió la fuente');

      expect(await assetState(unit)).toEqual([AVAILABLE_REFURBISHED, tenant.main, REFURBISHED]);
      expect(await stockOf(itemId)).toEqual([
        'PRINCIPAL DAMAGED: 1',
        'PRINCIPAL NEW: 1',
        'PRINCIPAL REFURBISHED: 1',
      ]);
      expect(await kardex(itemId, StockMovementOrigin.REFURBISH)).toEqual([
        [DAMAGED, unit.lotId, -1],
        [REFURBISHED, unit.lotId, 1],
      ]);
      expect(
        await sql(
          `SELECT event_type::text AS type, from_status::text AS "from", to_status::text AS "to",
                    notes, stock_movement_id IS NOT NULL AS moved
               FROM asset_lifecycle_events
              WHERE serialized_asset_id = $1 AND event_type IN ('STATUS_CHANGED', 'REPAIRED')
              ORDER BY created_at`,
          [unit.assetId],
        ),
      ).toEqual([
        {
          type: 'STATUS_CHANGED',
          from: AVAILABLE,
          to: IN_REPAIR,
          notes: 'No enciende',
          moved: false,
        },
        {
          type: 'REPAIRED',
          from: IN_REPAIR,
          to: AVAILABLE_REFURBISHED,
          notes: 'Se cambió la fuente',
          moved: true,
        },
      ]);
      expect(await costOf(itemId)).toBe(averageCost);
      expect(await breakdown(itemId)).toMatchObject({ available: '2.00', unavailable: '1.00' });

      await dispatch((await createIssue([lineOf(unit, REFURBISHED)])).id);
      await install(unit);
      expect(await stockOf(itemId)).toContain('CLIENTE REFURBISHED: 1');
    });

    it('el que está en pruebas y era dañado también cambia su saldo al funcionar', async () => {
      const { itemId, units } = await receive({ [DAMAGED]: 1 });
      const unit = units[DAMAGED][0]!;
      await sql("UPDATE serialized_assets SET current_status = 'IN_TESTING' WHERE id = $1", [
        unit.assetId,
      ]);

      await finishTesting(unit);

      expect(await assetState(unit)).toEqual([AVAILABLE_REFURBISHED, tenant.main, REFURBISHED]);
      expect(await stockOf(itemId)).toEqual(['PRINCIPAL REFURBISHED: 1']);
    });

    it('sin condición guardada: enviarlo a reparación lo identifica como el dañado', async () => {
      const { itemId, units } = await receive({ [NEW]: 1, [DAMAGED]: 1 });
      await dropLots(itemId);
      await forgetCondition(itemId);
      const unit = units[DAMAGED][0]!;

      await sendToRepair(unit);
      expect((await asset(unit)).condition).toBe(DAMAGED);
      // Ya no hay otro dañado sin identificar: el que queda es bueno.
      await sendToRepair(units[NEW][0]!);
      expect((await asset(units[NEW][0]!)).condition).not.toBe(DAMAGED);
      await finishRepair(unit);

      expect(await stockOf(itemId)).toEqual(['PRINCIPAL NEW: 1', 'PRINCIPAL REFURBISHED: 1']);
    });

    it('un equipo que falla en bodega va a reparación, no sale y vuelve a entregarse', async () => {
      const { itemId, units } = await receive({ [NEW]: 2 });
      const [unit, other] = units[NEW] as [Unit, Unit];
      const averageCost = await costOf(itemId);

      expect(await sendToRepair(unit)).toMatchObject({ currentStatus: IN_REPAIR });
      expect(await assetState(unit)).toEqual([IN_REPAIR, tenant.main, NEW]);
      expect(await breakdown(itemId)).toMatchObject({ available: '1.00', unavailable: '1.00' });
      expect(await pick(itemId)).toMatchObject({ totalAvailable: '1.00' });
      await expect(createIssue([lineOf(unit)])).rejects.toBeInstanceOf(BadRequestException);
      await expect(sale({ itemId, serializedAssetId: unit.assetId })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(transfer({ itemId, serializedAssetId: unit.assetId })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      await finishRepair(unit, 'Se cambió la fuente');
      expect(await breakdown(itemId)).toMatchObject({ available: '2.00', unavailable: '0.00' });
      expect(await stockOf(itemId)).toEqual(['PRINCIPAL NEW: 2']);
      expect(await costOf(itemId)).toBe(averageCost);
      expect(await kardex(itemId, StockMovementOrigin.REFURBISH)).toEqual([]);

      // Ya reacondicionado puede volver a fallar.
      await sendToRepair(unit);
      await finishRepair(unit);
      await dispatch((await createIssue([lineOf(unit), lineOf(other)])).id);
      expect(await stockOf(itemId)).toEqual(['TECNICO NEW: 2']);
      const inCustody = sendToRepair(unit);
      await expect(inCustody).rejects.toBeInstanceOf(ConflictException);
      await expect(inCustody).rejects.toThrow('Este equipo no está en pruebas.');
    });

    it('uno disponible no se da por probado', async () => {
      const { units } = await receive({ [NEW]: 1, [DAMAGED]: 1 });

      for (const unit of [units[NEW][0]!, units[DAMAGED][0]!]) {
        const attempt = finishTesting(unit);
        await expect(attempt).rejects.toBeInstanceOf(ConflictException);
        await expect(attempt).rejects.toThrow('Este equipo no está en pruebas.');
      }
    });

    it('uno bueno reservado en una salida no va a reparación', async () => {
      const { units } = await receive({ [NEW]: 1 });
      const unit = units[NEW][0]!;
      const issue = await createIssue([lineOf(unit)]);

      await rejects(
        sendToRepair(unit),
        `Este equipo está reservado en la salida ${issue.id.slice(0, 8).toUpperCase()}. ` +
          'Despáchala o cancélala primero.',
      );
    });

    it('no se envía si lo tiene una salida o una baja sin resolver', async () => {
      const { itemId, units } = await receive({ [NEW]: 1 });
      const unit = units[NEW][0]!;
      const issue = await createIssue([lineOf(unit)]);
      await breakStock(itemId);
      // Dañado ya no se puede despachar: el mensaje solo ofrece editar o cancelar la salida.
      const issueNumber = issue.id.slice(0, 8).toUpperCase();
      await rejects(
        sendToRepair(unit),
        `Este equipo está reservado en la salida ${issueNumber}. Edítala o cancélala primero.`,
      );

      await cancelIssue(issue.id);
      await requestWriteOff({ serializedAssetId: unit.assetId, reason: WriteOffReason.DAMAGED });
      await expect(sendToRepair(unit)).rejects.toThrow('Este equipo tiene una baja pendiente.');
    });

    it('dos cierres a la vez cambian el saldo una sola vez', async () => {
      const { itemId, units } = await receive({ [DAMAGED]: 2 });
      const unit = units[DAMAGED][0]!;
      await sendToRepair(unit);

      const results = await Promise.allSettled([finishRepair(unit), finishRepair(unit)]);

      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(await stockOf(itemId)).toEqual(['PRINCIPAL DAMAGED: 1', 'PRINCIPAL REFURBISHED: 1']);
    });
  });

  describe('material sin serial: de dañado a reacondicionado', () => {
    it('cambia la condición en su lugar y lote, sin crear unidades ni tocar el costo', async () => {
      const { itemId } = await material({ [NEW]: 5, [DAMAGED]: 4 });
      const averageCost = await costOf(itemId);

      const result = await refurbish({ itemId, quantity: 1.5, reason: '  Se secó y probó  ' });

      expect(result).toMatchObject({
        created: true,
        movement: { origin: StockMovementOrigin.REFURBISH, notes: 'Se secó y probó' },
      });
      expect(await stockOf(itemId)).toEqual([
        'PRINCIPAL DAMAGED: 2.5',
        'PRINCIPAL NEW: 5',
        'PRINCIPAL REFURBISHED: 1.5',
      ]);
      const [out, back] = await kardex(itemId, StockMovementOrigin.REFURBISH);
      expect([out, back]).toEqual([
        [DAMAGED, expect.any(String), -1.5],
        [REFURBISHED, out![1], 1.5],
      ]);
      expect(await costOf(itemId)).toBe(averageCost);
      expect(await breakdown(itemId)).toMatchObject({ onHand: '9.00', available: '6.50' });
    });

    it('repetir con la misma clave no lo hace dos veces, y con otros datos responde 409', async () => {
      const { itemId } = await material({ [DAMAGED]: 4 });
      const request = { itemId, quantity: 2, idempotencyKey: `clave-${randomUUID()}` };
      const [one, two] = await Promise.all([refurbish(request), refurbish(request)]);

      expect(one.movement.id).toBe(two.movement.id);
      expect([one.created, two.created].sort()).toEqual([false, true]);
      for (const other of [{ quantity: 1 }, { reason: 'Otro motivo' }]) {
        await expect(refurbish({ ...request, ...other })).rejects.toBeInstanceOf(ConflictException);
      }
      expect(await stockOf(itemId)).toEqual(['PRINCIPAL DAMAGED: 2', 'PRINCIPAL REFURBISHED: 2']);
    });

    it('no pasa de lo dañado sin reservar, ni toma del lote que no es', async () => {
      const { itemId, lots } = await material({ [NEW]: 5, [DAMAGED]: 4 });
      await sql(
        `UPDATE stock_balances SET quantity_reserved = 3
            WHERE item_id = $1 AND condition = 'DAMAGED'`,
        [itemId],
      );

      for (const request of [
        { quantity: 2 },
        { quantity: 2, lotId: lots[DAMAGED] },
        { lotId: lots[NEW] },
      ]) {
        await expect(refurbish({ itemId, ...request })).rejects.toBeInstanceOf(BadRequestException);
      }
      await refurbish({ itemId, lotId: lots[DAMAGED] });
      expect(await stockOf(itemId)).toEqual([
        'PRINCIPAL DAMAGED: 3 (r 3)',
        'PRINCIPAL NEW: 5',
        'PRINCIPAL REFURBISHED: 1',
      ]);
    });

    it('los productos con serial van por la reparación de cada equipo', async () => {
      const { itemId } = await receive({ [DAMAGED]: 1 });

      await rejects(
        refurbish({ itemId }),
        'Este producto se controla por serial. Envía a reparación el equipo dañado.',
      );
    });
  });

  describe('material reacondicionado en movimientos directos', () => {
    const outgoing = [
      { name: 'venta', run: sale, origin: StockMovementOrigin.SALE },
      { name: 'consumo', run: consume, origin: StockMovementOrigin.INTERNAL_CONSUMPTION },
    ];
    /** Deja todo el producto en un solo lote, como al reacondicionar parte de una compra. */
    const oneLot = (itemId: string, lotId: string) =>
      sql('UPDATE stock_balances SET lot_id = $2 WHERE item_id = $1', [itemId, lotId]);

    it.each(outgoing)('$name: primero lo nuevo, luego lo reacondicionado', async (operation) => {
      const { itemId, lots } = await material({ [NEW]: 1, [REFURBISHED]: 2, [DAMAGED]: 3 });

      await operation.run({ itemId, quantity: 2 });

      expect(await stockOf(itemId)).toEqual(['PRINCIPAL DAMAGED: 3', 'PRINCIPAL REFURBISHED: 1']);
      expect(await kardex(itemId, operation.origin)).toEqual(
        expect.arrayContaining([
          [NEW, lots[NEW], -1],
          [REFURBISHED, lots[REFURBISHED], -1],
        ]),
      );
      await rejects(operation.run({ itemId, quantity: 2 }), 'No hay disponible suficiente');
      await rejects(
        operation.run({ itemId, lotId: lots[DAMAGED] }),
        'No hay disponible suficiente',
      );
    });

    it.each([...outgoing, { name: 'devolución', run: giveBack }])(
      '$name con lote: toma sus dos condiciones y el reintento responde el original',
      async ({ run }) => {
        const { itemId, lots } = await material({ [NEW]: 1, [REFURBISHED]: 2 });
        const lotId = lots[NEW];
        await oneLot(itemId, lotId);
        const request = {
          itemId,
          lotId,
          quantity: 3,
          sourceLocationId: tenant.main,
          destinationLocationId: tenant.repair,
          idempotencyKey: `clave-${randomUUID()}`,
        };
        const first = await run(request);

        await expect(run(request)).resolves.toMatchObject({
          created: false,
          movement: { id: first.movement.id },
        });
        expect((await stockOf(itemId)).filter((row) => row.startsWith('PRINCIPAL'))).toEqual([]);
      },
    );

    it('el reintento con otra condición responde 409, en traslado y en ajuste', async () => {
      const { itemId } = await material({ [NEW]: 3, [DAMAGED]: 3 });
      const key = () => `condicion-${randomUUID()}`;
      const adjust = (request: Request) =>
        call((actor) =>
          ledger.recordAdjustment(
            CreateStockAdjustmentSchema.parse({
              itemId,
              locationId: tenant.main,
              quantityDelta: 1,
              reason: Object.values(StockAdjustmentReason)[0],
              ...request,
            }),
            actor,
          ),
        );
      const move = (request: Request) =>
        transfer({ itemId, destinationLocationId: tenant.repair, ...request });

      for (const run of [move, adjust]) {
        const request = { idempotencyKey: key() };
        const first = await run(request);
        // Sin condición es lo nuevo.
        await expect(run({ ...request, condition: NEW })).resolves.toMatchObject({
          created: false,
          movement: { id: first.movement.id },
        });
        await expect(run({ ...request, condition: DAMAGED })).rejects.toBeInstanceOf(
          ConflictException,
        );
        // Anteriores a la migración 247: no la guardaron y no se compara.
        await sql('UPDATE stock_movement_lines SET condition = NULL WHERE movement_id = $1', [
          first.movement.id,
        ]);
        await expect(run({ ...request, condition: DAMAGED })).resolves.toMatchObject({
          created: false,
        });
      }

      const { units } = await receive({ [DAMAGED]: 1 });
      const unit = units[DAMAGED][0]!;
      const serial = {
        itemId: unit.itemId,
        serialNumber: unit.serial,
        idempotencyKey: key(),
      };
      await move(serial);
      // Con serial manda la condición del equipo.
      await expect(move(serial)).resolves.toMatchObject({ created: false });
    });

    it('devolución: después de lo utilizable vuelve lo dañado, cada uno en su condición', async () => {
      const { itemId } = await material({ [NEW]: 1, [REFURBISHED]: 1, [DAMAGED]: 3 });
      await sql('UPDATE stock_balances SET location_id = $2 WHERE item_id = $1', [
        itemId,
        tenant.customer,
      ]);

      await giveBack({ itemId, quantity: 2 });
      expect(await stockOf(itemId)).toEqual([
        'CLIENTE DAMAGED: 3',
        'PRINCIPAL NEW: 1',
        'PRINCIPAL REFURBISHED: 1',
      ]);
      await giveBack({ itemId, quantity: 2 });
      expect(await stockOf(itemId)).toEqual([
        'CLIENTE DAMAGED: 1',
        'PRINCIPAL DAMAGED: 2',
        'PRINCIPAL NEW: 1',
        'PRINCIPAL REFURBISHED: 1',
      ]);
    });
  });

  describe('sigue permitido con lo dañado', () => {
    it.each(['quarantine', 'repair'] as const)(
      'traslado a %s y regreso a bodega',
      async (place) => {
        const { itemId, units } = await receive({ [NEW]: 1, [DAMAGED]: 1 });
        const unit = units[DAMAGED][0]!;
        const supplies = await material({ [DAMAGED]: 3 });
        const code = place === 'quarantine' ? 'CUARENTENA' : 'AREA_REPARACION';
        const away = { destinationLocationId: tenant[place] };
        const home = { sourceLocationId: tenant[place], destinationLocationId: tenant.main };

        // Sin indicar la condición, manda la del equipo.
        await transfer({ itemId, serialNumber: unit.serial, ...away });
        await transfer({ itemId: supplies.itemId, quantity: 2, condition: DAMAGED, ...away });
        expect(await stockOf(itemId)).toEqual([`${code} DAMAGED: 1`, 'PRINCIPAL NEW: 1']);
        expect(await stockOf(supplies.itemId)).toEqual([
          `${code} DAMAGED: 2`,
          'PRINCIPAL DAMAGED: 1',
        ]);

        await transfer({ itemId, serialNumber: unit.serial, ...home });
        await transfer({ itemId: supplies.itemId, quantity: 2, condition: DAMAGED, ...home });
        expect(await assetState(unit)).toEqual([AVAILABLE, tenant.main, DAMAGED]);
        expect(await stockOf(itemId)).toEqual(['PRINCIPAL DAMAGED: 1', 'PRINCIPAL NEW: 1']);
        expect(await stockOf(supplies.itemId)).toEqual(['PRINCIPAL DAMAGED: 3']);
      },
    );

    it('regreso a bodega de lo que un técnico ya tenía dañado', async () => {
      const { itemId, units } = await receive({ [NEW]: 1 });
      const supplies = await material({ [NEW]: 3 });
      await transfer({ itemId, serialNumber: units[NEW][0]!.serial });
      await transfer({ itemId: supplies.itemId, quantity: 3 });
      await breakStock(itemId);
      await breakStock(supplies.itemId);
      const home = { sourceLocationId: tenant.technician, destinationLocationId: tenant.main };

      await transfer({ itemId, serialNumber: units[NEW][0]!.serial, ...home });
      await transfer({ itemId: supplies.itemId, quantity: 3, condition: DAMAGED, ...home });

      expect(await assetState(units[NEW][0]!)).toEqual([AVAILABLE, tenant.main, DAMAGED]);
      expect(await stockOf(itemId)).toEqual(['PRINCIPAL DAMAGED: 1']);
      expect(await stockOf(supplies.itemId)).toEqual(['PRINCIPAL DAMAGED: 3']);
    });

    it('devolución de un equipo dañado desde el cliente, que luego se repara', async () => {
      const { itemId, units } = await receive({ [NEW]: 1 });
      const unit = units[NEW][0]!;
      await transfer({ itemId, serialNumber: unit.serial });
      await install(unit);
      await breakStock(itemId);

      await giveBack({ itemId, serialNumber: unit.serial });
      await giveBack({ itemId, serialNumber: unit.serial, targetStatus: IN_TESTING });

      expect(await assetState(unit)).toEqual([IN_TESTING, tenant.main, DAMAGED]);
      expect(await stockOf(itemId)).toEqual(['PRINCIPAL DAMAGED: 1']);
      await sendToRepair(unit);
      await finishRepair(unit);
      expect(await stockOf(itemId)).toEqual(['PRINCIPAL REFURBISHED: 1']);
    });

    it.each([WriteOffReason.DAMAGED, WriteOffReason.LOST])(
      'baja %s de un equipo: sale de su propio saldo',
      async (reason) => {
        const { itemId, units } = await receive({ [NEW]: 1, [DAMAGED]: 1 });
        await dropLots(itemId);

        const { id: writeOffId } = await requestWriteOff({
          serializedAssetId: units[DAMAGED][0]!.assetId,
          reason,
        });
        await approve(writeOffId);

        expect(await stockOf(itemId)).toEqual(['PRINCIPAL NEW: 1']);
      },
    );

    it.each([
      { reason: WriteOffReason.DAMAGED, left: ['PRINCIPAL DAMAGED: 1', 'PRINCIPAL NEW: 5'] },
      { reason: WriteOffReason.LOST, left: ['PRINCIPAL DAMAGED: 4', 'PRINCIPAL NEW: 2'] },
    ])('baja $reason de 3 unidades de material', async ({ reason, left }) => {
      const { itemId } = await material({ [NEW]: 5, [DAMAGED]: 4 });

      await approve((await requestWriteOff({ itemId, quantity: 3, reason })).id);

      expect(await stockOf(itemId)).toEqual(left);
    });

    it('baja de material que solo queda dañado, y no más de lo que hay', async () => {
      const { itemId } = await material({ [DAMAGED]: 4 });

      await approve((await requestWriteOff({ itemId, quantity: 4 })).id);
      expect(await stockOf(itemId)).toEqual([]);
      await expect(
        requestWriteOff({ itemId, quantity: 1 }).then(({ id: writeOffId }) => approve(writeOffId)),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('conteo y ajuste', async () => {
      const { itemId } = await material({ [NEW]: 5, [DAMAGED]: 4 });
      const count = await call((actor) =>
        counts.create({ locationId: tenant.main } as never, actor),
      );
      const line = count.lines.find((row) => row.itemId === itemId && row.condition === DAMAGED)!;
      await call((actor) =>
        counts.update(count.id, { lines: [{ id: line.id, countedQty: 3 }] } as never, actor),
      );
      await call((actor) => counts.close(count.id, actor));
      expect(await stockOf(itemId)).toEqual(['PRINCIPAL DAMAGED: 3', 'PRINCIPAL NEW: 5']);

      await call((actor) =>
        ledger.recordAdjustment(
          CreateStockAdjustmentSchema.parse({
            itemId,
            locationId: tenant.main,
            lotId: line.lotId,
            condition: DAMAGED,
            quantityDelta: -1,
            reason: Object.values(StockAdjustmentReason)[0],
            idempotencyKey: `ajuste-${randomUUID()}`,
          }),
          actor,
        ),
      );
      expect(await stockOf(itemId)).toEqual(['PRINCIPAL DAMAGED: 2', 'PRINCIPAL NEW: 5']);
    });
  });

  it('todas las cifras de disponible dicen lo mismo', async () => {
    const { itemId, units } = await receive({ [NEW]: 4, [REFURBISHED]: 1, [DAMAGED]: 3 });
    await sendToRepair(units[DAMAGED][0]!);
    await sql("UPDATE serialized_assets SET current_status = 'IN_TESTING' WHERE id = $1", [
      units[NEW][0]!.assetId,
    ]);
    await createIssue([lineOf(units[NEW][1]!)]);

    // 8 en bodega: 3 dañados, 1 en pruebas y 1 reservado.
    expect(await breakdown(itemId)).toMatchObject({
      onHand: '8.00',
      reserved: '1.00',
      available: '3.00',
      unavailable: '4.00',
    });
    expect(await pick(itemId)).toMatchObject({ totalAvailable: '3.00' });
  });

  it('una venta con la clave interna de una salida no la deja despachar sin descontar', async () => {
    const { itemId, lots } = await material({ [NEW]: 5 });
    const issue = await createIssue([{ itemId, requestedQty: 2, lotId: lots[NEW] }]);
    await sale({ itemId, idempotencyKey: `stock-issue:${issue.id}` });

    const attempt = dispatch(issue.id);
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toThrow('es de otra operación');
    expect(await stockOf(itemId)).toEqual(['PRINCIPAL NEW: 4 (r 2)']);
    expect(await sql('SELECT status FROM stock_issues WHERE id = $1', [issue.id])).toEqual([
      { status: 'REQUESTED' },
    ]);
  });

  it('la custodia del técnico dice qué equipos y material están dañados', async () => {
    const known = await receive({ [NEW]: 1, [DAMAGED]: 1 });
    const unknown = await receive({ [DAMAGED]: 1 });
    const bulk = await material({ [NEW]: 2, [DAMAGED]: 3 });
    await forgetCondition(unknown.itemId);
    const itemIds = [known.itemId, unknown.itemId, bulk.itemId];
    // Lo dañado ya no se entrega: llegó a la custodia antes de la regla.
    await sql(`UPDATE stock_balances SET location_id = $1 WHERE item_id = ANY($2::uuid[])`, [
      tenant.technician,
      itemIds,
    ]);
    await sql(
      `UPDATE serialized_assets SET current_location_id = $1
        WHERE inventory_item_id = ANY($2::uuid[])`,
      [tenant.technician, itemIds],
    );

    const { assets, balances } = await call(() =>
      new ExecutorCustodyService(dataSource).getCustody({
        responsibleRefId: tenant.technicianRef,
        page: 1,
        limit: 100,
      } as never),
    );

    const conditionOf = (unit: Unit) =>
      assets.items.find((asset) => asset.id === unit.assetId)?.condition;
    expect(conditionOf(known.units[NEW][0]!)).toBe(NEW);
    expect(conditionOf(known.units[DAMAGED][0]!)).toBe(DAMAGED);
    // Sin condición guardada decide el saldo, como al rechazarlo.
    const [damagedUnit] = await inSchema((manager) =>
      manager.find(SerializedAsset, { where: { inventoryItemId: unknown.itemId } }),
    );
    expect(assets.items.find((asset) => asset.id === damagedUnit!.id)?.condition).toBe(DAMAGED);
    expect(
      balances.items
        .filter((balance) => balance.itemId === bulk.itemId)
        .map((balance) => `${balance.condition}: ${balance.quantityOnHand}`)
        .sort(),
    ).toEqual([`${DAMAGED}: 3.00`, `${NEW}: 2.00`]);
  });
});
