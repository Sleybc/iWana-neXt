/**
 * Equipos comprometidos en una salida, instalados en un cliente o movidos a la vez, clave de baja
 * repetida y lecturas del Kardex, contra PostgreSQL real. Los equipos entran por la recepción real.
 *
 * Ejecutar (la base debe ser desechable):
 *   DB_NAME=test IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/api test:integration -- --runTestsByPath src/modules/inventory/tests/serial-review.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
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
  StockBalanceCondition,
  StockIssueType,
  StockLocationStatus,
  StockLocationType,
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
  ExecutionOrderMovementSchema,
  InternalConsumptionSchema,
  ReturnAssetSchema,
  SaleMovementSchema,
  TransferStockSchema,
  WriteOffAssetSchema,
} from '../dto';
import type { CreateStockIssueInput } from '../dto';
import { AssetLifecycleService } from '../services/asset-lifecycle.service';
import { AssetLoanService } from '../services/asset-loan.service';
import { GoodsReceiptService } from '../services/goods-receipt.service';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { FinishRepairSchema, FinishTestingSchema } from '../dto/asset-review.dto';
import { INVENTORY_EVENTS } from '../events/inventory.events';
import { PurchasingService } from '../services/purchasing.service';
import { SerializedAssetService } from '../services/serialized-asset.service';
import { SerializedGroupValidator } from '../services/serialized-group.validator';
import {
  buildStockBalanceLocationLockKey,
  StockBalanceService,
  toQuantity,
} from '../services/stock-balance.service';
import { StockIssuePickingService } from '../services/stock-issue-picking.service';
import { StockIssueService } from '../services/stock-issue.service';
import { StockLedgerService } from '../services/stock-ledger.service';
import { StockMovementQueryService } from '../services/stock-movement-query.service';
import { WriteOffService } from '../services/write-off.service';
import { acquireTransactionAdvisoryLock } from '../services/inventory-postgres.util';
import { holdWhile } from './support/hold-while';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';
import { writeOffRespondersForTest } from './helpers/write-off-responders.fixture';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

// Prefijo de categoría único por corrida: tres caracteres de un UUID pueden chocar.
let sequence = 0;
const nextSequence = () => (sequence += 1).toString(36).toUpperCase().padStart(3, '0');

const id = randomUUID();
const tenant = {
  tenantId: id,
  schemaName: ephemeralSchemaName('tenant_inv_review_'),
  slug: `inv-review-${id.slice(0, 8)}`,
  main: randomUUID(),
  office: randomUUID(),
  customer: randomUUID(),
  quarantine: randomUUID(),
  technician: randomUUID(),
  technicianRef: randomUUID(),
};

type Request = Record<string, unknown>;
type Unit = { itemId: string; assetId: string; serial: string; lotId: string };

const INSTALLED =
  'Este equipo está instalado en un cliente. Registra su devolución en Movimientos.';
const NOT_WRITABLE_YET =
  'Este equipo no se puede dar de baja por este motivo en su estado actual. ' +
  'Registra primero su devolución o traslado a bodega.';
const ALREADY_GONE =
  'Este equipo ya salió del inventario y no se puede dar de baja. ' +
  'Revisa su historial en el Kardex.';
const reservedIn = (issueId: string) =>
  `Este equipo está reservado en la salida ${issueId.slice(0, 8).toUpperCase()}. Despáchala o cancélala primero.`;

(enabled ? describe : describe.skip)(
  'movimientos de equipos: hallazgos de revisión (DB real)',
  () => {
    let dataSource: DataSource;
    let ledger: StockLedgerService;
    let writeOffs: WriteOffService;
    let receipts: GoodsReceiptService;
    let issues: StockIssueService;
    let kardex: StockMovementQueryService;
    let picking: StockIssuePickingService;
    let assetService: SerializedAssetService;
    let planning: InventoryDomainEventPublisher;
    const stockLow: Array<{ level: string; available: number }> = [];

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
       VALUES ($1, 'Revisión sintética', $2, $3, 'ACTIVE', 'review@example.invalid')`,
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
      const emitter = new EventEmitter2();
      emitter.on(INVENTORY_EVENTS.STOCK_LOW, (event) => stockLow.push(event));
      const publisher = new InventoryDomainEventPublisher(emitter);
      planning = publisher;
      const assets = new SerializedAssetService(
        dataSource,
        lifecycle,
        {} as never,
        {} as never,
        loans,
      );
      const costing = {
        resolveSealedUnitCostWithManager: jest.fn().mockResolvedValue(null),
        resolveUnitCostContextWithManager: jest
          .fn()
          .mockResolvedValue({ sealedUnitCost: null, baseUnitCostScale: 2 }),
        applyReceiptCostingWithManager: jest.fn(),
      } as never;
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
      kardex = new StockMovementQueryService(dataSource, {} as never);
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

    /** Producto nuevo recibido por una orden de compra aprobada en la bodega principal. */
    async function receive(
      quantity: number,
      trackingMode = InventoryTrackingMode.SERIALIZED,
      condition = StockBalanceCondition.NEW,
    ): Promise<{ itemId: string; units: Unit[] }> {
      const itemId = randomUUID();
      const purchaseOrderId = randomUUID();
      const lineId = randomUUID();
      const serialized = trackingMode !== InventoryTrackingMode.CONSUMABLE;
      const serialNumbers = serialized
        ? Array.from({ length: quantity }, () => `SN-${randomUUID().slice(0, 8)}`.toUpperCase())
        : [];
      await runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
        const categoryId = randomUUID();
        await qr.manager.insert(InventoryCategory, {
          id: categoryId,
          tenantId: tenant.tenantId,
          code: `C-${itemId.slice(0, 8)}`,
          codePrefix: nextSequence(),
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
        await qr.manager.insert(PurchaseOrder, {
          id: purchaseOrderId,
          tenantId: tenant.tenantId,
          orderNumber: `OC-${nextSequence()}`,
          partyRefId: randomUUID(),
          status: PurchaseOrderStatus.APPROVED,
        });
        await qr.manager.insert(PurchaseOrderLine, {
          id: lineId,
          tenantId: tenant.tenantId,
          purchaseOrderId,
          itemId,
          quantity: String(quantity),
          unitCost: '1',
        });
      });
      await call((actor) =>
        receipts.receivePurchaseOrder(
          purchaseOrderId,
          {
            destinationLocationId: tenant.main,
            lines: [
              {
                purchaseOrderLineId: lineId,
                itemId,
                quantityReceived: quantity,
                serialNumbers,
                condition,
              },
            ],
          } as never,
          actor,
        ),
      );
      const assets = await runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
        qr.manager.find(SerializedAsset, {
          where: { tenantId: tenant.tenantId, inventoryItemId: itemId },
          order: { serialNumber: 'ASC' },
        }),
      );
      return {
        itemId,
        units: assets.map((asset) => ({
          itemId,
          assetId: asset.id,
          serial: asset.serialNumber!,
          lotId: asset.lotId!,
        })),
      };
    }

    /** Saldos con existencias: «UBICACIÓN lote|sin lote: cantidad». */
    const balances = (itemId: string) =>
      runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
        const rows = await qr.manager.find(StockBalance, {
          where: { tenantId: tenant.tenantId, itemId },
        });
        const locations = await qr.manager.find(StockLocation, {
          where: { tenantId: tenant.tenantId },
        });
        return rows
          .filter((row) => Number(row.quantityOnHand) !== 0)
          .map((row) => {
            const code = locations.find((location) => location.id === row.locationId)!.code;
            return `${code} ${row.lotId ? 'lote' : 'sin lote'}: ${Number(row.quantityOnHand)}`;
          })
          .sort();
      });

    const assetState = (assetId: string) =>
      runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
        const asset = await qr.manager.findOneByOrFail(SerializedAsset, { id: assetId });
        return [asset.currentStatus, asset.currentLocationId];
      });

    /** Saldo que dejaron los movimientos anteriores al lote: se pasa una unidad a «sin lote». */
    const unlot = (itemId: string) =>
      runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
        await qr.query(
          `UPDATE stock_balances SET quantity_on_hand = quantity_on_hand - 1
          WHERE item_id = $1 AND location_id = $2 AND lot_id IS NOT NULL`,
          [itemId, tenant.main],
        );
        await qr.manager.insert(StockBalance, {
          tenantId: tenant.tenantId,
          itemId,
          locationId: tenant.main,
          quantityOnHand: '1',
        });
      });

    const operations = [
      {
        name: 'venta',
        run: (unit: Unit) => sale({ itemId: unit.itemId, serialNumber: unit.serial }),
      },
      {
        name: 'consumo',
        run: (unit: Unit) => consume({ itemId: unit.itemId, serialNumber: unit.serial }),
      },
      {
        name: 'traslado',
        run: (unit: Unit) => transfer({ itemId: unit.itemId, serialNumber: unit.serial }),
      },
      {
        name: 'baja',
        run: (unit: Unit) => requestWriteOff({ serializedAssetId: unit.assetId }),
      },
      {
        name: 'devolución',
        run: (unit: Unit) =>
          giveBack({
            itemId: unit.itemId,
            serialNumber: unit.serial,
            sourceLocationId: tenant.main,
          }),
      },
    ];

    const issueTypes = [
      {
        name: 'venta',
        extra: { type: StockIssueType.SALE_DISPATCH, originRefId: 'V-1', commercialRefId: 'V-1' },
      },
      {
        name: 'consumo',
        extra: { type: StockIssueType.INTERNAL_CONSUMPTION, costCenter: 'CC-1', reason: 'Uso' },
      },
      {
        name: 'entrega a técnico',
        extra: {
          type: StockIssueType.TECHNICIAN_CUSTODY,
          destinationLocationId: tenant.technician,
        },
      },
    ];

    const reserve = (unit: Unit, extra: Request = issueTypes[0]!.extra) =>
      call((actor) =>
        issues.create(
          {
            sourceLocationId: tenant.main,
            lines: [
              {
                itemId: unit.itemId,
                requestedQty: 1,
                lotId: unit.lotId,
                serializedAssetIds: [unit.assetId],
              },
            ],
            ...extra,
          } as unknown as CreateStockIssueInput,
          actor,
        ),
      );
    const dispatch = (issueId: string) =>
      call((actor) => issues.dispatch(issueId, { handoffMethod: 'ACTA-001' } as never, actor));

    const reservedQty = (itemId: string) =>
      runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
        const rows = await qr.manager.find(StockBalance, {
          where: { tenantId: tenant.tenantId, itemId },
        });
        return rows.reduce((sum, row) => sum + Number(row.quantityReserved), 0);
      });

    const sql = <T = unknown>(query: string, params: unknown[]) =>
      runInTenantSchema(
        dataSource,
        tenant.schemaName,
        (qr) => qr.query(query, params) as Promise<T>,
      );

    /** Producto sin equipos registrados, con `quantity` sin lote en la bodega principal. */
    async function looseStock(
      quantity: number,
      trackingMode = InventoryTrackingMode.CONSUMABLE,
    ): Promise<string> {
      const { itemId } = await receive(quantity, InventoryTrackingMode.CONSUMABLE);
      await sql('UPDATE stock_balances SET lot_id = NULL WHERE item_id = $1', [itemId]);
      await sql('UPDATE inventory_items SET tracking_mode = $2 WHERE id = $1', [
        itemId,
        trackingMode,
      ]);
      return itemId;
    }

    /** Existencia por condición, con y sin lote, sin las que están en cero. */
    const byCondition = async (itemId: string) => {
      const rows = await sql<Array<{ condition: string; lotted: boolean; units: number }>>(
        `SELECT condition::text, lot_id IS NOT NULL AS lotted, quantity_on_hand::float AS units
           FROM stock_balances WHERE item_id = $1 AND quantity_on_hand <> 0`,
        [itemId],
      );
      return rows
        .map((row) => `${row.condition} ${row.lotted ? 'lote' : 'sin lote'}: ${row.units}`)
        .sort();
    };

    /**
     * Arranca `run` mientras otra transacción retiene el saldo del producto, y la suelta después:
     * así las dos operaciones quedan en curso a la vez en todas las corridas.
     */
    async function whileBalanceLocked<T>(
      itemId: string,
      run: () => Promise<T>,
      inside?: (query: (text: string) => Promise<unknown>) => Promise<void>,
      condition?: StockBalanceCondition,
    ): Promise<T> {
      const runner = dataSource.createQueryRunner();
      await runner.connect();
      await runner.startTransaction();
      let pending: Promise<T>;
      try {
        await runner.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
          buildStockBalanceLocationLockKey({
            tenantId: tenant.tenantId,
            itemId,
            locationId: tenant.main,
            ...(condition ? { condition } : {}),
          }),
        ]);
        pending = run();
        pending.catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 500));
        await inside?.((text) => runner.query(text));
      } finally {
        await runner.commitTransaction();
        await runner.release();
      }
      return pending;
    }

    describe('equipo reservado en una salida abierta', () => {
      it.each(operations)('$name responde 400 con la salida y no toca nada', async ({ run }) => {
        const { itemId, units } = await receive(2);
        const issue = await reserve(units[0]!);

        const attempt = run(units[0]!);

        await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
        await expect(attempt).rejects.toThrow(reservedIn(issue.id));
        expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 2']);
        expect((await assetState(units[0]!.assetId))[0]).toBe(SerializedAssetStatus.AVAILABLE);
      });

      it('una salida creada mientras se vende el equipo no lo reserva', async () => {
        const { itemId, units } = await receive(2);
        const unit = units[0]!;

        const results = await holdWhile(
          dataSource,
          tenant.schemaName,
          (manager) =>
            manager.query('SELECT 1 FROM serialized_assets WHERE id = $1 FOR UPDATE', [
              unit.assetId,
            ]),
          [() => sale({ itemId, serialNumber: unit.serial }), () => reserve(unit)],
        );

        expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
        expect(await reservedQty(itemId)).toBe(0);
      });

      it('la devolución de material no toca lo reservado', async () => {
        const itemId = await looseStock(3);
        await call((actor) =>
          issues.create(
            {
              ...issueTypes[0]!.extra,
              sourceLocationId: tenant.main,
              lines: [{ itemId, requestedQty: 2 }],
            } as unknown as CreateStockIssueInput,
            actor,
          ),
        );
        const back = {
          itemId,
          sourceLocationId: tenant.main,
          destinationLocationId: tenant.office,
        };

        await expect(giveBack({ ...back, quantity: 2 })).rejects.toThrow(
          'No hay disponible suficiente: 3.00 en existencia, 2.00 reservados.',
        );
        await giveBack({ ...back, quantity: 1 });
        expect(await reservedQty(itemId)).toBe(2);
      });

      it('la baja pedida antes de la salida no se aprueba', async () => {
        const { itemId, units } = await receive(1);
        const pending = await requestWriteOff({ serializedAssetId: units[0]!.assetId });
        const issue = await reserve(units[0]!);

        await expect(approve(pending.id)).rejects.toThrow(reservedIn(issue.id));
        expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 1']);
      });

      it.each(issueTypes)(
        'la salida de $name se despacha tras los rechazos y descuenta una sola unidad',
        async ({ extra }) => {
          const { itemId, units } = await receive(2);
          const issue = await reserve(units[0]!, extra);
          for (const operation of operations.slice(0, 3)) {
            await expect(operation.run(units[0]!)).rejects.toThrow(reservedIn(issue.id));
          }

          await dispatch(issue.id);

          expect((await balances(itemId)).filter((line) => line.startsWith('PRINCIPAL'))).toEqual([
            'PRINCIPAL lote: 1',
          ]);
        },
      );

      it.each(issueTypes)(
        'el despacho de $name rechaza un equipo que ya no está disponible en el origen',
        async ({ extra }) => {
          const { itemId, units } = await receive(2);
          const gone = await reserve(units[0]!, extra);
          await sql(`UPDATE serialized_assets SET current_status = 'SOLD' WHERE id = $1`, [
            units[0]!.assetId,
          ]);
          const moved = await reserve(units[1]!, extra);
          await sql('UPDATE serialized_assets SET current_location_id = $2 WHERE id = $1', [
            units[1]!.assetId,
            tenant.office,
          ]);

          await expect(dispatch(gone.id)).rejects.toBeInstanceOf(BadRequestException);
          // Sin el estado interno en inglés.
          await expect(dispatch(gone.id)).rejects.toThrow(/no está disponible para salida\.$/);
          await expect(dispatch(moved.id)).rejects.toThrow('no está en la bodega de origen');
          expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 2']);
          expect(await reservedQty(itemId)).toBe(2);
        },
      );
    });

    describe('orden de trabajo frente a salidas y bajas', () => {
      const returnByOrder = async (itemId: string, serialNumber: string | null) => {
        const executionOrderId = randomUUID();
        const { movement } = await call((actor) =>
          ledger.recordExecutionOrderMovementForInventoryRequest(
            {
              executionOrderId,
              itemId,
              technicianCustodyId: tenant.technicianRef,
              quantity: 1,
              serialNumber,
              subscriberId: randomUUID(),
              customerSiteLocationId: tenant.customer,
              action: ExecutionOrderItemAction.RETURN,
              finalDisposition: InventoryDisposition.RETURNED_TO_WAREHOUSE,
              idempotencyKey: randomUUID(),
            } as never,
            actor,
            tenant.technician,
            async () => undefined,
          ),
        );
        return () =>
          call((actor) =>
            ledger.reverseExecutionOrderMovementForInventoryRequest(
              {
                executionOrderId,
                reversalRequestId: randomUUID(),
                originalStockMovementId: movement.id,
                technicianCustodyId: tenant.technicianRef,
              },
              actor,
              async () => undefined,
            ),
          );
      };

      it.each([
        {
          name: 'reservado en una salida',
          hold: async (unit: Unit) => {
            const { id: issueId } = await reserve(unit);
            return () => call((actor) => issues.cancel(issueId, actor));
          },
        },
        {
          name: 'con una baja pendiente',
          hold: async (unit: Unit) => {
            const { id: writeOffId } = await requestWriteOff({ serializedAssetId: unit.assetId });
            return () => call((actor) => writeOffs.reject(writeOffId, {} as never, actor));
          },
        },
      ])('el reverso no se lleva un equipo $name', async ({ hold }) => {
        // La otra unidad deja saldo de sobra: decide el equipo, no la cantidad.
        const { itemId, units } = await receive(2);
        const unit = units[0]!;
        await transfer({ itemId, serialNumber: unit.serial });
        const reverse = await returnByOrder(itemId, unit.serial);
        const release = await hold(unit);

        await expect(reverse()).rejects.toMatchObject({ reasonCode: 'REVERSAL_ASSET_MOVED' });
        expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 2']);
        expect(await assetState(unit.assetId)).toEqual([
          SerializedAssetStatus.AVAILABLE,
          tenant.main,
        ]);

        await release();
        await reverse();
        expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 1', 'TECNICO lote: 1']);
      });

      const toTechnician = issueTypes[2]!.extra;
      const issueOperations = [
        {
          name: 'edición',
          type: issueTypes[0]!.extra,
          run: (issueId: string) =>
            call((actor) => issues.update(issueId, toTechnician as never, actor)),
        },
        { name: 'despacho', type: toTechnician, run: dispatch },
        {
          name: 'cancelación',
          type: toTechnician,
          run: (issueId: string) => call((actor) => issues.cancel(issueId, actor)),
        },
      ];

      it.each(
        ['devolución', 'reverso'].flatMap((order) =>
          issueOperations.map((operation) => ({ order, ...operation })),
        ),
      )('$order y $name de una salida a la vez no se bloquean', async ({ order, type, run }) => {
        const { itemId } = await receive(4, InventoryTrackingMode.CONSUMABLE);
        await transfer({ itemId, quantity: 2 });
        const reverse = order === 'reverso' ? await returnByOrder(itemId, null) : null;
        const [balance] = await sql<Array<{ lotId: string }>>(
          'SELECT lot_id AS "lotId" FROM stock_balances WHERE item_id = $1 LIMIT 1',
          [itemId],
        );
        const issue = await call((actor) =>
          issues.create(
            {
              ...type,
              sourceLocationId: tenant.main,
              lines: [{ itemId, requestedQty: 1, lotId: balance!.lotId }],
            } as unknown as CreateStockIssueInput,
            actor,
          ),
        );

        const results = await holdWhile(
          dataSource,
          tenant.schemaName,
          (manager) =>
            acquireTransactionAdvisoryLock(
              manager,
              buildStockBalanceLocationLockKey({
                tenantId: tenant.tenantId,
                itemId,
                locationId: tenant.main,
              }),
            ),
          [reverse ?? (() => returnByOrder(itemId, null)), () => run(issue.id)],
        );

        expect(results).toEqual([
          expect.objectContaining({ status: 'fulfilled' }),
          expect.objectContaining({ status: 'fulfilled' }),
        ]);
      });
    });

    describe('baja del sobrante con equipos que no guardan su condición', () => {
      /** Dos equipos nuevos sin condición guardada y una unidad dañada sin equipo, en su lote. */
      const surplus = async () => {
        const { itemId, units } = await receive(2);
        await sql('UPDATE serialized_assets SET condition = NULL WHERE inventory_item_id = $1', [
          itemId,
        ]);
        await runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
          qr.manager.insert(StockBalance, {
            tenantId: tenant.tenantId,
            itemId,
            locationId: tenant.main,
            lotId: units[0]!.lotId,
            quantityOnHand: '1',
            condition: StockBalanceCondition.DAMAGED,
          }),
        );
        return { itemId, units };
      };

      it.each([
        { reason: WriteOffReason.DAMAGED, left: ['NEW lote: 2'] },
        { reason: WriteOffReason.LOST, left: ['DAMAGED lote: 1', 'NEW lote: 1'] },
      ])('por $reason sale solo la unidad que sobra', async ({ reason, left }) => {
        const { itemId } = await surplus();

        await expect(requestWriteOff({ itemId, reason, quantity: 2 })).rejects.toThrow('serial');
        const { id: writeOffId } = await requestWriteOff({ itemId, reason });
        await approve(writeOffId);

        expect(await byCondition(itemId)).toEqual(left);
        await expect(requestWriteOff({ itemId, reason })).rejects.toThrow('serial');
      });

      it('con los equipos reservados sale la dañada, aunque sea por pérdida', async () => {
        const { itemId, units } = await surplus();
        for (const unit of units) await reserve(unit);

        const { id: writeOffId } = await requestWriteOff({ itemId });
        await approve(writeOffId);

        expect(await byCondition(itemId)).toEqual(['NEW lote: 2']);
        expect(await reservedQty(itemId)).toBe(2);
      });

      it('lo que no se podría aprobar tampoco se puede solicitar', async () => {
        const { itemId, units } = await surplus();
        // El equipo dañado figura como tal y la unidad nueva que sobra está reservada.
        await sql('UPDATE serialized_assets SET condition = $2 WHERE id = $1', [
          units[0]!.assetId,
          StockBalanceCondition.DAMAGED,
        ]);
        await sql(
          `UPDATE stock_balances SET quantity_reserved = 2 WHERE item_id = $1 AND condition = 'NEW'`,
          [itemId],
        );

        await expect(requestWriteOff({ itemId })).rejects.toThrow(
          'No hay disponible suficiente: 3.00 en existencia, 2.00 reservados.',
        );
      });
    });

    describe('lote del equipo en el traslado y la orden de trabajo', () => {
      const signedInstall = (unit: Unit) =>
        call((actor) =>
          ledger.recordExecutionOrderMovementForInventoryRequest(
            ExecutionOrderMovementSchema.parse({
              executionOrderId: randomUUID(),
              itemId: unit.itemId,
              technicianCustodyId: tenant.technicianRef,
              serialNumber: unit.serial,
              customerSiteLocationId: tenant.customer,
              subscriberId: randomUUID(),
              action: ExecutionOrderItemAction.INSTALL,
              finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
            }),
            actor,
            tenant.technician,
            async () => undefined,
          ),
        );

      it('con saldo en ambos, el traslado lleva el lote del equipo y la orden lo instala', async () => {
        const { itemId, units } = await receive(2);
        await unlot(itemId);

        await transfer({ itemId, serialNumber: units[0]!.serial });
        expect(await balances(itemId)).toEqual(['PRINCIPAL sin lote: 1', 'TECNICO lote: 1']);
        await signedInstall(units[0]!);

        expect(await balances(itemId)).toEqual(['CLIENTE lote: 1', 'PRINCIPAL sin lote: 1']);
      });

      it.each([
        { name: 'firmada', run: signedInstall },
        { name: 'directa', run: install },
      ])('la orden $name usa el saldo sin lote de la custodia', async ({ run }) => {
        const { itemId, units } = await receive(1);
        await transfer({ itemId, serialNumber: units[0]!.serial });
        await sql(
          'UPDATE stock_balances SET lot_id = NULL WHERE item_id = $1 AND location_id = $2',
          [itemId, tenant.technician],
        );

        await run(units[0]!);

        expect(await balances(itemId)).toEqual(['CLIENTE sin lote: 1']);
        expect((await assetState(units[0]!.assetId))[0]).toBe(
          SerializedAssetStatus.INSTALLED_COMODATO,
        );
      });
    });

    it('un equipo instalado en un cliente no se traslada', async () => {
      const { itemId, units } = await receive(1);
      await transfer({ itemId, serialNumber: units[0]!.serial });
      await install(units[0]!);

      const attempt = transfer({
        itemId,
        serialNumber: units[0]!.serial,
        sourceLocationId: tenant.customer,
        destinationLocationId: tenant.main,
      });

      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toThrow(INSTALLED);
      expect(await balances(itemId)).toEqual(['CLIENTE lote: 1']);
    });

    describe('clave de baja reutilizada', () => {
      it('devuelve la existente, pendiente o completada, y con otros datos responde 409', async () => {
        const itemId = await looseStock(5);
        const request = { itemId, quantity: 2, idempotencyKey: `baja-${itemId}` };
        const pending = await requestWriteOff(request);

        await expect(requestWriteOff(request)).resolves.toMatchObject({ id: pending.id });
        await expect(requestWriteOff({ ...request, quantity: 1 })).rejects.toBeInstanceOf(
          ConflictException,
        );
        await approve(pending.id);
        await expect(requestWriteOff(request)).resolves.toMatchObject({ id: pending.id });
        await expect(requestWriteOff({ ...request, quantity: 1 })).rejects.toBeInstanceOf(
          ConflictException,
        );

        expect(await balances(itemId)).toEqual(['PRINCIPAL sin lote: 3']);
        expect(
          await sql('SELECT COUNT(*)::int AS n FROM inventory_write_offs WHERE item_id = $1', [
            itemId,
          ]),
        ).toEqual([{ n: 1 }]);
      });

      it('rechazada la anterior, la misma clave permite solicitar de nuevo', async () => {
        const itemId = await looseStock(5);
        const request = { itemId, quantity: 2, idempotencyKey: `baja-${itemId}` };
        const rejected = await requestWriteOff(request);
        await call((actor) => writeOffs.reject(rejected.id, {}, actor));

        const again = await requestWriteOff({ ...request, quantity: 1 });
        await approve(again.id);

        expect(again.id).not.toBe(rejected.id);
        expect(await balances(itemId)).toEqual(['PRINCIPAL sin lote: 4']);
      });

      it('no se completa si la clave ya la usó otro movimiento', async () => {
        const itemId = await looseStock(5);
        const key = `compartida-${itemId}`;
        const pending = await requestWriteOff({ itemId, idempotencyKey: key });
        await sale({ itemId, idempotencyKey: key });

        await expect(approve(pending.id)).rejects.toBeInstanceOf(ConflictException);

        expect(await balances(itemId)).toEqual(['PRINCIPAL sin lote: 4']);
        expect(
          await sql('SELECT status FROM inventory_write_offs WHERE id = $1', [pending.id]),
        ).toEqual([{ status: 'PENDING_APPROVAL' }]);
      });
    });

    it('dos traslados iguales sin clave son dos traslados', async () => {
      const itemId = await looseStock(5);

      const first = await transfer({ itemId, quantity: 2 });
      const second = await transfer({ itemId, quantity: 2 });

      expect(second.movement.id).not.toBe(first.movement.id);
      expect(await balances(itemId)).toEqual(['PRINCIPAL sin lote: 1', 'TECNICO sin lote: 4']);
    });

    it('la baja del sobrante sin equipo no retiene filas mientras espera el saldo', async () => {
      const itemId = await looseStock(1, InventoryTrackingMode.SERIALIZED);
      const pending = await requestWriteOff({ itemId });

      await whileBalanceLocked(
        itemId,
        () => approve(pending.id),
        // Con las filas retenidas, este NOWAIT falla: sería la mitad de un interbloqueo.
        async (query) => {
          await query(
            `SELECT id FROM "${tenant.schemaName}".stock_balances
            WHERE item_id = '${itemId}' FOR UPDATE NOWAIT`,
          );
        },
      );

      expect(await balances(itemId)).toEqual([]);
    });

    describe('dos operaciones a la vez sobre el mismo equipo', () => {
      const pairs = [
        ['venta', 'venta'],
        ['consumo', 'consumo'],
        ['traslado', 'traslado'],
        ['venta', 'traslado'],
        ['consumo', 'traslado'],
        ['venta', 'consumo'],
      ].flatMap(([first, second]) => [1, 2, 3].map((round) => ({ first, second, round })));

      it.each(pairs)(
        '$first y $second (corrida $round): solo una descuenta',
        async ({ first, second }) => {
          const { itemId, units } = await receive(2);
          const run = (name?: string) =>
            operations.find((operation) => operation.name === name)!.run(units[0]!);

          const results = await whileBalanceLocked(itemId, () =>
            Promise.allSettled([run(first), run(second)]),
          );

          expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
          const rejected = results.find((result) => result.status === 'rejected');
          expect((rejected as PromiseRejectedResult).reason).toBeInstanceOf(BadRequestException);
          expect((await balances(itemId)).filter((line) => line.startsWith('PRINCIPAL'))).toEqual([
            'PRINCIPAL lote: 1',
          ]);
        },
      );

      it.each([1, 2, 3])(
        'dos despachos de la misma salida (corrida %i) dan el mismo movimiento',
        async () => {
          const { itemId, units } = await receive(2);
          const issue = await reserve(units[0]!);

          const [first, second] = await whileBalanceLocked(itemId, () =>
            Promise.all([dispatch(issue.id), dispatch(issue.id)]),
          );

          expect(second.stockMovementId).toBe(first.stockMovementId);
          expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 1']);
          expect(await reservedQty(itemId)).toBe(0);
        },
      );
    });

    it.each([
      ['venta', SaleMovementSchema],
      ['consumo', InternalConsumptionSchema],
      ['devolución', ReturnAssetSchema],
      ['baja', WriteOffAssetSchema],
      ['traslado', TransferStockSchema],
    ])('%s admite hasta dos decimales', (_name, schema) => {
      const messages = (quantity: number) =>
        (schema.safeParse({ quantity }).error?.issues ?? []).map((issue) => issue.message);

      expect(messages(1.005)).toContain('La cantidad admite hasta dos decimales.');
      expect(messages(0.001)).toContain('La cantidad admite hasta dos decimales.');
      expect(messages(1.25)).not.toContain('La cantidad admite hasta dos decimales.');
    });

    it('el Kardex del equipo incluye los movimientos registrados escribiendo el serial', async () => {
      const { itemId, units } = await receive(1);
      const moved = await transfer({ itemId, serialNumber: units[0]!.serial });

      const page = await call(() =>
        kardex.list({ serializedAssetId: units[0]!.assetId, page: 1, limit: 20 } as never),
      );

      expect(page.data.map((movement) => movement.id)).toContain(moved.movement.id);
    });

    it('el buscador de equipos pagina, ordena por serial y busca por el SKU del producto', async () => {
      const { itemId, units } = await receive(3);
      // Sin serial, con placa: queda de último.
      await sql(`UPDATE serialized_assets SET serial_number = NULL, asset_tag = $2 WHERE id = $1`, [
        units[0]!.assetId,
        'PLACA-1',
      ]);
      const sku = `SKU-${itemId.slice(0, 8)}`;
      const search = (q: string, limit?: number) =>
        call(() => assetService.searchForPicker({ q, ...(limit ? { limit } : {}) }));
      const result = (unit: Unit, label: string) => ({
        id: unit.assetId,
        label,
        sublabel: `SKU ${sku}`,
      });

      await expect(search(sku)).resolves.toEqual({
        data: [
          result(units[1]!, units[1]!.serial),
          result(units[2]!, units[2]!.serial),
          result(units[0]!, 'PLACA-1'),
        ],
        total: 3,
      });
      await expect(search(sku, 1)).resolves.toEqual({
        data: [result(units[1]!, units[1]!.serial)],
        total: 3,
      });
    });

    const planned = (itemId: string) =>
      runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
        const photo = await planning.captureItemSnapshots(qr.manager, tenant.tenantId, [itemId]);
        return photo.get(itemId)!.available;
      });
    const watch = async (itemId: string, minimum: number) => {
      await sql('UPDATE inventory_items SET purchasable = TRUE, minimum_stock = $2 WHERE id = $1', [
        itemId,
        minimum,
      ]);
      stockLow.length = 0;
    };
    const finishTesting = (unit: Unit, outcome = 'WORKS', notes?: string) =>
      call((actor) =>
        ledger.finishAssetTesting(
          unit.assetId,
          FinishTestingSchema.parse({ outcome, notes }),
          actor,
        ),
      );
    const finishRepair = (unit: Unit, notes?: string) =>
      call((actor) =>
        ledger.finishAssetRepair(unit.assetId, FinishRepairSchema.parse({ notes }), actor),
      );
    /** Sale a un técnico, se retira a tránsito y se recibe en bodega para probarlo. */
    async function sendToTesting(unit: Unit) {
      await transfer({ itemId: unit.itemId, serialNumber: unit.serial });
      const back = {
        itemId: unit.itemId,
        serialNumber: unit.serial,
        sourceLocationId: tenant.technician,
      };
      await giveBack(back);
      await giveBack({ ...back, targetStatus: SerializedAssetStatus.IN_TESTING });
    }

    describe('baja según el estado del equipo', () => {
      const damaged = (unit: Unit, extra: Request = {}) =>
        requestWriteOff({
          serializedAssetId: unit.assetId,
          reason: WriteOffReason.DAMAGED,
          ...extra,
        });
      const writeOffCount = async (unit: Unit) => {
        const [row] = await sql<Array<{ total: number }>>(
          'SELECT COUNT(*)::int AS total FROM inventory_write_offs WHERE serialized_asset_id = $1',
          [unit.assetId],
        );
        return row!.total;
      };
      const rejected = async (unit: Unit, message: string, extra: Request = {}) => {
        const attempt = damaged(unit, extra);
        await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
        await expect(attempt).rejects.toThrow(message);
      };

      it.each([
        [SerializedAssetStatus.AVAILABLE, WriteOffReason.DAMAGED],
        [SerializedAssetStatus.AVAILABLE, WriteOffReason.OBSOLETE],
        [SerializedAssetStatus.AVAILABLE, WriteOffReason.EXPIRED],
        [SerializedAssetStatus.AVAILABLE_REFURBISHED, WriteOffReason.DAMAGED],
        [SerializedAssetStatus.AVAILABLE_REFURBISHED, WriteOffReason.OTHER],
      ])('%s: la baja %s se aprueba y descuenta', async (status, reason) => {
        const { itemId, units } = await receive(2);
        // Ningún flujo deja hoy un equipo reacondicionado: se fija a mano.
        await sql('UPDATE serialized_assets SET current_status = $2 WHERE id = $1', [
          units[0]!.assetId,
          status,
        ]);

        const request = await damaged(units[0]!, { reason });
        await approve(request.id);

        expect(await assetState(units[0]!.assetId)).toEqual([
          SerializedAssetStatus.WRITTEN_OFF,
          null,
        ]);
        expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 1']);
      });

      it('una baja antigua que solo guardó el equipo se lista y se filtra con su producto', async () => {
        const { itemId, units } = await receive(1);
        const { id } = await requestWriteOff({ serializedAssetId: units[0]!.assetId });
        await sql('UPDATE inventory_write_offs SET item_id = NULL WHERE id = $1', [id]);

        const { data } = await call(() => writeOffs.list({ page: 1, limit: 100 }));

        expect(data.find((row) => row.id === id)?.item).toMatchObject({ id: itemId });
        const filteredIds = async (filter: string) =>
          (await call(() => writeOffs.list({ page: 1, limit: 100, itemId: filter }))).data.map(
            (row) => row.id,
          );
        expect(await filteredIds(itemId)).toEqual([id]);
        expect(await filteredIds(randomUUID())).toEqual([]);
      });

      it('quien la pide no la puede aprobar', async () => {
        const { itemId, units } = await receive(1);

        const attempt = call(async (actor) => {
          const request = await writeOffs.createRequest(
            WriteOffAssetSchema.parse({
              locationId: tenant.main,
              serializedAssetId: units[0]!.assetId,
              reason: WriteOffReason.DAMAGED,
            }),
            actor,
          );
          return writeOffs.approve(request.id, actor);
        });

        await expect(attempt).rejects.toThrow(
          'El aprobador no puede ser el mismo usuario que solicitó la baja.',
        );
        expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 1']);
      });

      it('un equipo reservado sigue rechazado', async () => {
        const { units } = await receive(1);
        const issue = await reserve(units[0]!);

        await rejected(units[0]!, reservedIn(issue.id));
        expect(await writeOffCount(units[0]!)).toBe(0);
      });

      it('asignado a técnico: se rechaza al solicitar y se puede tras trasladarlo', async () => {
        const { itemId, units } = await receive(1);
        await transfer({ itemId, serialNumber: units[0]!.serial });

        for (const reason of [
          WriteOffReason.DAMAGED,
          WriteOffReason.OBSOLETE,
          WriteOffReason.EXPIRED,
          WriteOffReason.OTHER,
        ]) {
          await rejected(units[0]!, NOT_WRITABLE_YET, { reason, locationId: tenant.technician });
        }
        expect(await writeOffCount(units[0]!)).toBe(0);

        await transfer({
          itemId,
          serialNumber: units[0]!.serial,
          sourceLocationId: tenant.technician,
          destinationLocationId: tenant.main,
        });
        await approve((await damaged(units[0]!)).id);
        expect((await assetState(units[0]!.assetId))[0]).toBe(SerializedAssetStatus.WRITTEN_OFF);
      });

      it('asignado a técnico: la pérdida se sigue aprobando', async () => {
        const { itemId, units } = await receive(1);
        await transfer({ itemId, serialNumber: units[0]!.serial });

        const request = await damaged(units[0]!, {
          reason: WriteOffReason.STOLEN,
          locationId: tenant.technician,
          occurredOn: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }),
        });
        await approve(request.id);

        expect((await assetState(units[0]!.assetId))[0]).toBe(SerializedAssetStatus.LOST);
      });

      it('instalado, o dañado en tránsito: se rechaza y se puede tras recibir su devolución', async () => {
        const { itemId, units } = await receive(1);
        const serial = units[0]!.serial;
        await transfer({ itemId, serialNumber: serial });
        await install(units[0]!);
        await rejected(units[0]!, NOT_WRITABLE_YET, { locationId: tenant.customer });

        await giveBack({ itemId, serialNumber: serial });
        await rejected(units[0]!, NOT_WRITABLE_YET, { locationId: null });

        await giveBack({
          itemId,
          serialNumber: serial,
          targetStatus: SerializedAssetStatus.IN_TESTING,
        });
        await approve((await damaged(units[0]!)).id);
        expect((await assetState(units[0]!.assetId))[0]).toBe(SerializedAssetStatus.WRITTEN_OFF);
      });

      it('vendido, consumido, perdido o dado de baja: se rechaza sin mandar a devolverlo', async () => {
        const { itemId, units } = await receive(4);
        await sale({ itemId, serialNumber: units[0]!.serial });
        await consume({ itemId, serialNumber: units[1]!.serial });
        await approve((await requestWriteOff({ serializedAssetId: units[2]!.assetId })).id);
        await approve((await damaged(units[3]!)).id);

        for (const unit of units) {
          await rejected(unit, ALREADY_GONE);
          await rejected(unit, ALREADY_GONE, { reason: WriteOffReason.STOLEN });
        }
      });

      it.each([
        [SerializedAssetStatus.IN_TESTING, WriteOffReason.LOST],
        [SerializedAssetStatus.IN_TESTING, WriteOffReason.STOLEN],
        [SerializedAssetStatus.IN_REPAIR, WriteOffReason.LOST],
        [SerializedAssetStatus.IN_REPAIR, WriteOffReason.STOLEN],
      ])('%s: la baja %s se aprueba y queda perdido', async (status, reason) => {
        const { itemId, units } = await receive(2);
        await sendToTesting(units[0]!);
        // Ningún flujo envía hoy un equipo a reparación: se fija a mano.
        await sql('UPDATE serialized_assets SET current_status = $2 WHERE id = $1', [
          units[0]!.assetId,
          status,
        ]);

        await approve((await damaged(units[0]!, { reason })).id);

        expect(await assetState(units[0]!.assetId)).toEqual([SerializedAssetStatus.LOST, null]);
        expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 1']);
      });

      describe('en tránsito', () => {
        const noLocation = { reason: WriteOffReason.LOST, locationId: null };
        const NOT_IN_TRANSIT =
          'Este equipo no está en tránsito. Solicita su baja desde la ubicación donde figura.';
        const inTransit = async () => {
          const received = await receive(2);
          const unit = received.units[0]!;
          await transfer({ itemId: unit.itemId, serialNumber: unit.serial });
          await install(unit);
          await giveBack({ itemId: unit.itemId, serialNumber: unit.serial });
          return { ...received, unit };
        };

        it.each([WriteOffReason.LOST, WriteOffReason.STOLEN])(
          'la baja %s sin ubicación se aprueba sin tocar saldos y queda en el Kardex',
          async (reason) => {
            const { itemId, unit } = await inTransit();
            const before = await balances(itemId);

            const request = await damaged(unit, { reason, locationId: null });
            expect(request).toMatchObject({ locationId: null, location: null });
            const approved = await approve(request.id);
            const again = await approve(request.id);

            expect(again.movementResult.movement.id).toBe(approved.movementResult.movement.id);
            expect(await balances(itemId)).toEqual(before);
            expect(await assetState(unit.assetId)).toEqual([SerializedAssetStatus.LOST, null]);
            const query = { itemId, serializedAssetId: unit.assetId, origin: 'WRITE_OFF' };
            const { data } = await call(() => kardex.list(query as never));
            expect(data.map((row) => row.lines)).toEqual([
              [
                expect.objectContaining({
                  itemId,
                  locationId: tenant.customer,
                  serializedAssetId: unit.assetId,
                  quantity: '0.00',
                }),
              ],
            ]);
            const events = await sql<Array<{ to_status: string }>>(
              'SELECT to_status FROM asset_lifecycle_events WHERE stock_movement_id = $1',
              [approved.movementResult.movement.id],
            );
            expect(events).toEqual([{ to_status: SerializedAssetStatus.LOST }]);
          },
        );

        it('solo por pérdida, sin ubicación y mientras siga en tránsito', async () => {
          const { itemId, units, unit } = await inTransit();
          await rejected(unit, NOT_WRITABLE_YET, { locationId: null });
          await rejected(unit, 'El equipo no figura en la ubicación indicada', {
            reason: WriteOffReason.LOST,
          });
          await rejected(units[1]!, NOT_IN_TRANSIT, noLocation);
          await expect(requestWriteOff({ itemId, locationId: null })).rejects.toThrow(
            'La solicitud de baja requiere bodega origen.',
          );

          const { id: writeOffId } = await damaged(unit, noLocation);
          await giveBack({
            itemId,
            serialNumber: unit.serial,
            targetStatus: SerializedAssetStatus.IN_TESTING,
          });
          await expect(approve(writeOffId)).rejects.toThrow(NOT_IN_TRANSIT);
          expect((await assetState(unit.assetId))[0]).toBe(SerializedAssetStatus.IN_TESTING);
        });

        it('el reintento de la solicitud responde la misma baja', async () => {
          const { unit } = await inTransit();
          const request = { ...noLocation, idempotencyKey: `transito-${unit.assetId}` };
          const first = await damaged(unit, request);

          expect((await damaged(unit, request)).id).toBe(first.id);
        });

        it('la baja y la llegada a bodega a la vez: solo pasa una', async () => {
          const { itemId, unit } = await inTransit();
          const { id: writeOffId } = await damaged(unit, noLocation);

          const results = await holdWhile(
            dataSource,
            tenant.schemaName,
            (manager) =>
              manager.query('SELECT 1 FROM serialized_assets WHERE id = $1 FOR UPDATE', [
                unit.assetId,
              ]),
            [
              () => approve(writeOffId),
              () =>
                giveBack({
                  itemId,
                  serialNumber: unit.serial,
                  targetStatus: SerializedAssetStatus.IN_TESTING,
                }),
            ],
          );

          expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
          expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 1']);
        });
      });

      describe('dos solicitudes iguales', () => {
        const PENDING = 'Este equipo tiene una baja pendiente. Resuélvela primero.';

        it('un equipo admite una sola baja pendiente, aunque se pidan a la vez', async () => {
          const { units } = await receive(1);
          const unit = units[0]!;
          const results = await holdWhile(
            dataSource,
            tenant.schemaName,
            (manager) =>
              manager.query('SELECT 1 FROM serialized_assets WHERE id = $1 FOR UPDATE', [
                unit.assetId,
              ]),
            [() => damaged(unit), () => damaged(unit, { reason: WriteOffReason.LOST })],
          );
          expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);

          const third = damaged(unit);
          await expect(third).rejects.toBeInstanceOf(ConflictException);
          await expect(third).rejects.toThrow(PENDING);
          expect(await writeOffCount(unit)).toBe(1);
        });

        it('rechazada la primera, se puede pedir otra', async () => {
          const { units } = await receive(1);
          const { id: writeOffId } = await damaged(units[0]!);
          await call((actor) => writeOffs.reject(writeOffId, {} as never, actor));

          await expect(damaged(units[0]!)).resolves.toMatchObject({ possibleDuplicate: false });
        });

        it('el material avisa de otra pendiente igual, sin rechazarla', async () => {
          const itemId = await looseStock(9);
          const ask = (extra: Request = {}) =>
            requestWriteOff({ itemId, reason: WriteOffReason.DAMAGED, quantity: 2, ...extra });
          const first = await ask();
          expect(first.possibleDuplicate).toBe(false);
          const other = await ask({ quantity: 1 });
          const twin = await ask();
          expect(twin.possibleDuplicate).toBe(true);

          const flags = async () => {
            const { data } = await call(() => writeOffs.list({ page: 1, limit: 100, itemId }));
            return Object.fromEntries(data.map((row) => [row.id, row.possibleDuplicate]));
          };
          expect(await flags()).toEqual({ [first.id]: true, [other.id]: false, [twin.id]: true });
          expect((await call(() => writeOffs.getById(first.id))).possibleDuplicate).toBe(true);

          await approve(twin.id);
          expect(Object.values(await flags())).toEqual([false, false, false]);
        });
      });
    });

    describe('equipo «En pruebas» y alerta de stock bajo', () => {
      it('recibirlo en pruebas no apaga la alerta ni permite que se repita', async () => {
        const { itemId, units } = await receive(3);
        await watch(itemId, 3);

        await sendToTesting(units[0]!);
        await sale({ itemId, serialNumber: units[1]!.serial });

        expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 2']);
        expect(await planned(itemId)).toBe(1);
        expect(stockLow).toEqual([
          expect.objectContaining({ level: 'below-minimum', available: 2 }),
        ]);
      });

      it.each([
        {
          name: 'trasladarlo a cuarentena no avisa',
          run: (unit: Unit) =>
            transfer({
              itemId: unit.itemId,
              serialNumber: unit.serial,
              destinationLocationId: tenant.quarantine,
            }),
        },
        {
          name: 'trasladarlo a otra bodega no avisa',
          run: (unit: Unit) =>
            transfer({
              itemId: unit.itemId,
              serialNumber: unit.serial,
              destinationLocationId: tenant.office,
            }),
        },
        {
          name: 'darlo por perdido no avisa',
          run: async (unit: Unit) =>
            approve((await requestWriteOff({ serializedAssetId: unit.assetId })).id),
        },
        {
          name: 'darlo de baja no avisa',
          run: async (unit: Unit) => {
            const request = await requestWriteOff({
              serializedAssetId: unit.assetId,
              reason: WriteOffReason.DAMAGED,
            });
            return approve(request.id);
          },
        },
      ])('$name', async ({ run }) => {
        const { itemId, units } = await receive(3);
        await sendToTesting(units[0]!);
        expect(await planned(itemId)).toBe(2);
        await watch(itemId, 2);

        await run(units[0]!);

        expect(await planned(itemId)).toBe(2);
        expect(stockLow).toEqual([]);
      });
    });

    describe('terminar pruebas y reparación', () => {
      const { AVAILABLE_REFURBISHED, IN_REPAIR, IN_TESTING } = SerializedAssetStatus;
      const NOT_TESTING = 'Este equipo no está en pruebas. Actualiza la ficha para ver su estado.';
      const NOT_REPAIRING =
        'Este equipo no está en reparación. Actualiza la ficha para ver su estado.';
      const PENDING = 'Este equipo tiene una baja pendiente. Resuélvela primero.';
      const CHANGED =
        'El equipo cambió de estado mientras se registraba la baja. Revisa su ficha y vuelve a ' +
        'solicitarla.';

      const asset = (unit: Unit) =>
        runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
          qr.manager.findOneByOrFail(SerializedAsset, { id: unit.assetId }),
        );
      const events = (unit: Unit) =>
        sql<Array<Record<string, string | null>>>(
          `SELECT event_type::text AS type, from_status::text AS "from", to_status::text AS "to",
                  location_id AS location, notes, actor_user_id AS actor
             FROM asset_lifecycle_events
            WHERE serialized_asset_id = $1 AND event_type IN ('REFURBISHED', 'REPAIRED',
                  'STATUS_CHANGED')
            ORDER BY created_at`,
          [unit.assetId],
        );
      const movements = async (itemId: string) => {
        const [row] = await sql<Array<{ total: number }>>(
          'SELECT COUNT(*)::int AS total FROM stock_movement_lines WHERE item_id = $1',
          [itemId],
        );
        return row!.total;
      };
      const openLoans = (unit: Unit) =>
        sql<Array<{ subscriber: string }>>(
          `SELECT subscriber_ref_id AS subscriber FROM asset_loan_assignments
            WHERE serialized_asset_id = $1 AND removed_at IS NULL`,
          [unit.assetId],
        );
      /** Instalado en un cliente, retirado a tránsito y recibido en bodega para probarlo. */
      async function returnedFromCustomer(unit: Unit) {
        const moving = { itemId: unit.itemId, serialNumber: unit.serial };
        await transfer(moving);
        await install(unit);
        await giveBack(moving);
        await giveBack({ ...moving, targetStatus: IN_TESTING });
      }

      it('lo devuelto que funciona se entrega a otro cliente', async () => {
        const { itemId, units } = await receive(1);
        const unit = units[0]!;
        await returnedFromCustomer(unit);
        const previous = (await asset(unit)).subscriberRefId;
        expect(previous).not.toBeNull();
        expect(await planned(itemId)).toBe(0);
        const moved = await movements(itemId);
        const before = await balances(itemId);
        await watch(itemId, 1);

        const result = await finishTesting(unit, 'WORKS', '  Encendió y enlazó  ');

        expect(result).toEqual({
          id: unit.assetId,
          currentStatus: AVAILABLE_REFURBISHED,
          currentLocationId: tenant.main,
        });
        expect(await asset(unit)).toMatchObject({ subscriberRefId: null, contractRefId: null });
        expect(await planned(itemId)).toBe(1);
        expect([await movements(itemId), await balances(itemId)]).toEqual([moved, before]);
        expect(stockLow).toEqual([]);
        expect(await events(unit)).toEqual([
          {
            type: 'REFURBISHED',
            from: IN_TESTING,
            to: AVAILABLE_REFURBISHED,
            location: tenant.main,
            notes: 'Encendió y enlazó',
            actor: expect.any(String),
          },
        ]);

        const issue = await reserve(unit, issueTypes[2]!.extra);
        await dispatch(issue.id);
        expect(await assetState(unit.assetId)).toEqual([
          SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN,
          tenant.technician,
        ]);
        await install(unit);
        expect(await assetState(unit.assetId)).toEqual([
          SerializedAssetStatus.INSTALLED_COMODATO,
          tenant.customer,
        ]);
        const [loan] = await openLoans(unit);
        expect(loan!.subscriber).not.toBe(previous);
      });

      it('lo que pasa por reparación no cuenta hasta terminarla y luego se vende', async () => {
        const { itemId, units } = await receive(1);
        const unit = units[0]!;
        await sendToTesting(unit);

        await finishTesting(unit, 'NEEDS_REPAIR', 'No enciende');

        expect((await assetState(unit.assetId))[0]).toBe(IN_REPAIR);
        expect(await planned(itemId)).toBe(0);
        await finishRepair(unit);
        expect((await assetState(unit.assetId))[0]).toBe(AVAILABLE_REFURBISHED);
        expect(await planned(itemId)).toBe(1);
        expect((await events(unit)).map((event) => [event['type'], event['notes']])).toEqual([
          ['STATUS_CHANGED', 'No enciende'],
          ['REPAIRED', null],
        ]);

        await transfer({
          itemId,
          serialNumber: unit.serial,
          destinationLocationId: tenant.office,
        });
        expect(await assetState(unit.assetId)).toEqual([AVAILABLE_REFURBISHED, tenant.office]);
        await sale({ itemId, serialNumber: unit.serial, locationId: tenant.office });
        expect((await assetState(unit.assetId))[0]).toBe(SerializedAssetStatus.SOLD);
      });

      it('en reparación no se entrega al técnico, y el motivo no muestra códigos', async () => {
        const { itemId, units } = await receive(1);
        await sendToTesting(units[0]!);
        await finishTesting(units[0]!, 'NEEDS_REPAIR', 'No enciende');

        await expect(transfer({ itemId, serialNumber: units[0]!.serial })).rejects.toEqual(
          new BadRequestException(
            'El estado actual de este equipo no permite la operación. Actualiza la ficha para ver su estado.',
          ),
        );
      });

      it('reacondicionado se traslada a un técnico y se instala', async () => {
        const { itemId, units } = await receive(1);
        await sendToTesting(units[0]!);
        await finishTesting(units[0]!);

        await transfer({ itemId, serialNumber: units[0]!.serial });
        await install(units[0]!);

        expect((await assetState(units[0]!.assetId))[0]).toBe(
          SerializedAssetStatus.INSTALLED_COMODATO,
        );
      });

      it('repetir o partir de otro estado responde 409 sin registrar nada', async () => {
        const { units } = await receive(2);
        await sendToTesting(units[0]!);

        for (const attempt of [() => finishTesting(units[1]!), () => finishRepair(units[0]!)]) {
          await expect(attempt()).rejects.toBeInstanceOf(ConflictException);
        }
        await expect(finishTesting(units[1]!)).rejects.toThrow(NOT_TESTING);
        await expect(finishRepair(units[0]!)).rejects.toThrow(NOT_REPAIRING);

        await finishTesting(units[0]!);
        await expect(finishTesting(units[0]!)).rejects.toThrow(NOT_TESTING);
        expect(await events(units[0]!)).toHaveLength(1);
      });

      it('dos cierres a la vez: gana uno', async () => {
        const { itemId, units } = await receive(1);
        await sendToTesting(units[0]!);

        const stock = await byCondition(itemId);
        const moved = await movements(itemId);

        const results = await whileBalanceLocked(itemId, () =>
          Promise.allSettled([
            finishTesting(units[0]!),
            finishTesting(units[0]!, 'WORKS', 'Segundo cierre'),
          ]),
        );

        expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
        const failed = results.find((result) => result.status === 'rejected');
        expect((failed as PromiseRejectedResult).reason.message).toBe(NOT_TESTING);
        expect(await events(units[0]!)).toHaveLength(1);
        expect(await byCondition(itemId)).toEqual(stock);
        expect(await movements(itemId)).toBe(moved);
      });

      it('«funciona» y «necesita reparación» a la vez: queda en reparación', async () => {
        const { itemId, units } = await receive(1);
        await sendToTesting(units[0]!);

        const stock = await byCondition(itemId);
        const moved = await movements(itemId);

        // «Funciona» llega primero: el equipo disponible también admite ir a reparación.
        const results = await holdWhile(
          dataSource,
          tenant.schemaName,
          (manager) =>
            acquireTransactionAdvisoryLock(
              manager,
              buildStockBalanceLocationLockKey({
                tenantId: tenant.tenantId,
                itemId,
                locationId: tenant.main,
              }),
            ),
          [
            () => finishTesting(units[0]!),
            () => finishTesting(units[0]!, 'NEEDS_REPAIR', 'Segundo cierre'),
          ],
        );

        expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
        expect((await asset(units[0]!)).currentStatus).toBe(IN_REPAIR);
        expect((await events(units[0]!)).map(({ from, to }) => [from, to])).toEqual([
          [IN_TESTING, AVAILABLE_REFURBISHED],
          [AVAILABLE_REFURBISHED, IN_REPAIR],
        ]);
        expect(await byCondition(itemId)).toEqual(stock);
        expect(await movements(itemId)).toBe(moved);
      });

      it('con una baja pendiente no se termina; rechazada, sí', async () => {
        const { units } = await receive(1);
        await sendToTesting(units[0]!);
        const request = await requestWriteOff({
          serializedAssetId: units[0]!.assetId,
          reason: WriteOffReason.DAMAGED,
        });

        await expect(finishTesting(units[0]!)).rejects.toThrow(PENDING);
        expect((await assetState(units[0]!.assetId))[0]).toBe(IN_TESTING);

        await call((actor) => writeOffs.reject(request.id, { notes: 'Se repara' }, actor));
        await finishTesting(units[0]!);
      });

      it('recibido con la baja en tránsito pendiente: el aviso la nombra y rechazarla lo libera', async () => {
        const { itemId, units } = await receive(1);
        const unit = units[0]!;
        await transfer({ itemId, serialNumber: unit.serial });
        await giveBack({ itemId, serialNumber: unit.serial, sourceLocationId: tenant.technician });
        const request = await requestWriteOff({
          serializedAssetId: unit.assetId,
          locationId: null,
          occurredOn: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }),
        });
        await giveBack({
          itemId,
          serialNumber: unit.serial,
          sourceLocationId: tenant.technician,
          targetStatus: IN_TESTING,
        });

        await expect(approve(request.id)).rejects.toThrow('Este equipo no está en tránsito.');
        await expect(finishTesting(unit)).rejects.toThrow(PENDING);

        await call((actor) => writeOffs.reject(request.id, {} as never, actor));
        await finishTesting(unit);
        expect((await assetState(unit.assetId))[0]).toBe(
          SerializedAssetStatus.AVAILABLE_REFURBISHED,
        );
      });

      it.each(['baja', 'cierre'])(
        'baja y cierre a la vez, llega primero %s: solo queda uno',
        async (first) => {
          const { itemId, units } = await receive(1);
          await sendToTesting(units[0]!);
          const writeOff = () =>
            requestWriteOff({
              serializedAssetId: units[0]!.assetId,
              reason: WriteOffReason.DAMAGED,
            });
          const finish = () => finishTesting(units[0]!);
          const [start, follow] = first === 'baja' ? [writeOff, finish] : [finish, writeOff];

          const results = await whileBalanceLocked(itemId, async () => {
            const one = start() as Promise<unknown>;
            await new Promise((resolve) => setTimeout(resolve, 200));
            return Promise.allSettled([one, follow()]);
          });

          expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
          expect((results[1] as PromiseRejectedResult).reason.message).toBe(
            first === 'baja' ? PENDING : CHANGED,
          );
        },
      );

      it('un equipo de otra empresa no existe', async () => {
        const { units } = await receive(1);
        await sendToTesting(units[0]!);

        const attempt = TenantContext.run({ ...tenant, tenantId: randomUUID() } as never, () =>
          ledger.finishAssetTesting(units[0]!.assetId, { outcome: 'WORKS' }, {
            sub: randomUUID(),
          } as never),
        );

        await expect(attempt).rejects.toBeInstanceOf(NotFoundException);
        expect((await assetState(units[0]!.assetId))[0]).toBe(IN_TESTING);
      });

      it('sin ubicación o con comodato activo se rechaza', async () => {
        const { units } = await receive(2);
        await sendToTesting(units[0]!);
        await sendToTesting(units[1]!);
        await sql('UPDATE serialized_assets SET current_location_id = NULL WHERE id = $1', [
          units[0]!.assetId,
        ]);
        await sql(
          `INSERT INTO asset_loan_assignments
             (tenant_id, serialized_asset_id, subscriber_ref_id, installed_at, stock_movement_id)
           SELECT tenant_id, serialized_asset_id, $2, now(), stock_movement_id
             FROM asset_lifecycle_events
            WHERE serialized_asset_id = $1 AND stock_movement_id IS NOT NULL LIMIT 1`,
          [units[1]!.assetId, randomUUID()],
        );

        await expect(finishTesting(units[0]!)).rejects.toThrow(
          'Este equipo no figura en ninguna ubicación. Revisa su historial en el Kardex.',
        );
        await expect(finishTesting(units[1]!)).rejects.toThrow(
          'Este equipo tiene un comodato activo. Registra su devolución en Movimientos.',
        );
      });
    });

    describe('baja según la condición del saldo del equipo', () => {
      const { NEW, REFURBISHED, DAMAGED } = StockBalanceCondition;
      const NO_STOCK =
        'No hay existencias de este equipo en la ubicación indicada, así que no se puede ' +
        'dar de baja. Revisa su historial en el Kardex.';
      /** Saldos con existencias: «CONDICIÓN lote|sin lote: cantidad». */
      const writeOff = (unit: Unit, extra: Request = {}) =>
        requestWriteOff({
          serializedAssetId: unit.assetId,
          reason: WriteOffReason.DAMAGED,
          ...extra,
        });
      const dropLot = async (itemId: string) => {
        await sql('UPDATE stock_balances SET lot_id = NULL WHERE item_id = $1', [itemId]);
        await sql('UPDATE serialized_assets SET lot_id = NULL WHERE inventory_item_id = $1', [
          itemId,
        ]);
      };

      it.each(
        [NEW, REFURBISHED, DAMAGED].flatMap((condition) => [
          { condition, lot: 'lote' },
          { condition, lot: 'sin lote' },
        ]),
      )('recibido $condition, $lot: descuenta de ese saldo', async ({ condition, lot }) => {
        const { itemId, units } = await receive(2, InventoryTrackingMode.SERIALIZED, condition);
        if (lot === 'sin lote') {
          await dropLot(itemId);
        }
        const before = await planned(itemId);

        await approve((await writeOff(units[0]!)).id);

        expect(await byCondition(itemId)).toEqual([`${condition} ${lot}: 1`]);
        expect((await assetState(units[0]!.assetId))[0]).toBe(SerializedAssetStatus.WRITTEN_OFF);
        // Lo dañado ya no contaba como disponible: darlo de baja no lo cambia.
        expect(await planned(itemId)).toBe(condition === DAMAGED ? before : before - 1);
      });

      /** Equipos anteriores a la migración 250, con una unidad nueva y otra dañada en el saldo. */
      const mixLegacyStock = async (itemId: string) => {
        await sql(
          "UPDATE stock_balances SET quantity_on_hand = 1, condition = 'NEW' WHERE item_id = $1",
          [itemId],
        );
        await sql(
          `INSERT INTO stock_balances
             (tenant_id, item_id, location_id, lot_id, condition, quantity_on_hand)
           SELECT tenant_id, item_id, location_id, lot_id, 'DAMAGED', 1
             FROM stock_balances WHERE item_id = $1`,
          [itemId],
        );
        await sql('UPDATE serialized_assets SET condition = NULL WHERE inventory_item_id = $1', [
          itemId,
        ]);
      };

      it.each([
        { reason: WriteOffReason.DAMAGED, left: NEW },
        { reason: WriteOffReason.LOST, left: DAMAGED },
        { reason: WriteOffReason.OBSOLETE, left: DAMAGED },
      ])(
        'con saldo nuevo y dañado, la baja $reason deja el saldo $left',
        async ({ reason, left }) => {
          const { itemId, units } = await receive(2);
          await mixLegacyStock(itemId);

          await approve((await writeOff(units[0]!, { reason })).id);

          expect(await byCondition(itemId)).toEqual([`${left} lote: 1`]);
        },
      );

      it.each(['en pruebas', 'reacondicionado'])(
        'el equipo %s sale del saldo nuevo y el que sigue disponible, del dañado',
        async (stage) => {
          const { itemId, units } = await receive(2, InventoryTrackingMode.SERIALIZED, DAMAGED);
          // Antes de guardar la condición, la devolución entraba como nueva aunque se recibiera dañado.
          await mixLegacyStock(itemId);
          await sql("UPDATE serialized_assets SET current_status = 'IN_TESTING' WHERE id = $1", [
            units[0]!.assetId,
          ]);
          expect(await byCondition(itemId)).toEqual(['DAMAGED lote: 1', 'NEW lote: 1']);
          if (stage === 'reacondicionado') {
            await finishTesting(units[0]!);
          }

          await approve((await writeOff(units[0]!)).id);
          expect(await byCondition(itemId)).toEqual(['DAMAGED lote: 1']);

          await approve((await writeOff(units[1]!)).id);
          expect(await byCondition(itemId)).toEqual([]);
        },
      );

      it('repetir con la misma clave devuelve la baja y descuenta una vez', async () => {
        const { itemId, units } = await receive(2, InventoryTrackingMode.SERIALIZED, DAMAGED);
        const key = { idempotencyKey: `baja-${randomUUID()}` };
        const first = await writeOff(units[0]!, key);
        expect((await writeOff(units[0]!, key)).id).toBe(first.id);

        await approve(first.id);

        expect((await writeOff(units[0]!, key)).id).toBe(first.id);
        expect((await approve(first.id)).movementResult.created).toBe(false);
        expect(await byCondition(itemId)).toEqual(['DAMAGED lote: 1']);
      });

      it('sin saldo en ninguna condición se rechaza al solicitar', async () => {
        const { units, itemId } = await receive(1);
        await sql('UPDATE stock_balances SET quantity_on_hand = 0 WHERE item_id = $1', [itemId]);

        const attempt = writeOff(units[0]!);

        await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
        await expect(attempt).rejects.toThrow(NO_STOCK);
      });

      it('toma el saldo dañado antes que el equipo, como los traslados', async () => {
        const { itemId, units } = await receive(1, InventoryTrackingMode.SERIALIZED, DAMAGED);
        const request = await writeOff(units[0]!);

        await whileBalanceLocked(
          itemId,
          () => approve(request.id),
          async (query) => {
            // Si la baja ya tuviera la fila del equipo mientras espera el saldo, esto fallaría.
            await query(
              `SELECT id FROM "${tenant.schemaName}".serialized_assets
                WHERE id = '${units[0]!.assetId}' FOR UPDATE NOWAIT`,
            );
          },
          DAMAGED,
        );

        expect((await assetState(units[0]!.assetId))[0]).toBe(SerializedAssetStatus.WRITTEN_OFF);
      });
    });

    describe('equipo «En pruebas» en el material de una salida', () => {
      const pick = (query: Record<string, unknown>) =>
        call(() =>
          picking.listPickableItems({
            sourceLocationId: tenant.main,
            limit: 100,
            ...query,
          } as never),
        );
      /** Marca los productos para buscarlos juntos sin traer los de otras pruebas. */
      const tag = async (...itemIds: string[]) => {
        const brand = `marca-${randomUUID().slice(0, 8)}`;
        await sql('UPDATE inventory_items SET brand = $2 WHERE id = ANY($1::uuid[])', [
          itemIds,
          brand,
        ]);
        return brand;
      };

      it('un producto cuyo único equipo está en pruebas no figura con disponible', async () => {
        const { itemId, units } = await receive(1);
        await sendToTesting(units[0]!);
        const q = await tag(itemId);

        const withStock = await pick({ q });
        expect([withStock.data, withStock.meta.total]).toEqual([[], 0]);
        const [item] = (await pick({ q, scope: 'catalog' })).data;
        expect(item).toMatchObject({
          totalAvailable: toQuantity(0),
          availability: [{ available: toQuantity(0), quantityOnHand: toQuantity(1) }],
          lots: [],
          availableSerialCount: 0,
        });
      });

      it('resta en el total, la condición, el lote y el orden', async () => {
        const tested = await receive(3);
        const other = await receive(2);
        await sendToTesting(tested.units[0]!);
        await sendToTesting(tested.units[1]!);
        const q = await tag(tested.itemId, other.itemId);

        const result = await pick({ q });

        expect(result.meta.total).toBe(2);
        expect(result.data.map((item) => item.itemId)).toEqual([other.itemId, tested.itemId]);
        expect(result.data[1]).toMatchObject({
          totalAvailable: toQuantity(1),
          availability: [{ available: toQuantity(1), quantityOnHand: toQuantity(3) }],
          lots: [{ available: toQuantity(1) }],
          availableSerialCount: 1,
        });
      });
    });

    it('un serial inexistente responde 404 con un mensaje claro', async () => {
      const { itemId } = await receive(1);

      const attempt = sale({ itemId, serialNumber: 'SN-NO-EXISTE' });

      await expect(attempt).rejects.toBeInstanceOf(NotFoundException);
      await expect(attempt).rejects.toThrow(
        'No encontramos un equipo con ese serial. Revisa cómo está escrito.',
      );
    });
  },
);
