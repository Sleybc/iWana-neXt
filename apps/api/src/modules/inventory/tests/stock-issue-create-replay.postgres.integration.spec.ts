/**
 * Reintento del alta de una salida con la misma `idempotencyKey`, contra PostgreSQL real.
 *
 * Ejecutar (la base debe ser desechable):
 *   DB_NAME=test IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/api test:integration -- --runTestsByPath src/modules/inventory/tests/stock-issue-create-replay.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import {
  InventoryCategory,
  InventoryItem,
  SerializedAsset,
  StockBalance,
  StockIssue,
  StockIssueLine,
  StockIssueLineSerial,
  StockLocation,
  StockLot,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import {
  InventoryItemCategory,
  InventoryItemStatus,
  InventoryTrackingMode,
  SerializedAssetStatus,
  StockIssueStatus,
  StockIssueType,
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
import type { CreateStockIssueInput } from '../dto';
import { INVENTORY_EVENTS } from '../events/inventory.events';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { SerializedGroupValidator } from '../services/serialized-group.validator';
import { StockBalanceService } from '../services/stock-balance.service';
import { StockIssueService } from '../services/stock-issue.service';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

// Prefijo de categoría único por corrida: tres caracteres de un UUID pueden chocar.
let prefixes = 0;
const nextPrefix = () => (prefixes += 1).toString(36).toUpperCase().padStart(3, '0');

const tenant = () => {
  const id = randomUUID();
  return {
    tenantId: id,
    schemaName: ephemeralSchemaName('tenant_inv_issue_'),
    slug: `inv-issue-${id.slice(0, 8)}`,
    main: randomUUID(),
  };
};
const tenantA = tenant();
const tenantB = tenant();
type Tenant = ReturnType<typeof tenant>;

type Input = Omit<CreateStockIssueInput, 'lines'> & {
  idempotencyKey?: string;
  lines: Array<Record<string, unknown>>;
};

(enabled ? describe : describe.skip)('reintento del alta de una salida (DB real)', () => {
  let dataSource: DataSource;
  let service: StockIssueService;
  const createdEvents: string[] = [];

  const asTenant = <T>(context: Tenant, fn: () => Promise<T>) =>
    TenantContext.run(context as never, fn);

  const actorOf = (context: Tenant): JwtPayload => ({
    sub: randomUUID(),
    email: 'salidas@example.invalid',
    role: UserRole.ADMIN,
    tenantId: context.tenantId,
    schemaName: context.schemaName,
    jti: randomUUID(),
    type: 'tenant',
  });

  const create = (context: Tenant, input: Input) =>
    asTenant(context, () => service.create(input as CreateStockIssueInput, actorOf(context)));

  const sale = (context: Tenant, lines: Input['lines'], extra: Partial<Input> = {}): Input => ({
    type: StockIssueType.SALE_DISPATCH,
    sourceLocationId: context.main,
    originRefId: 'VENTA-001',
    lines,
    ...extra,
  });

  /** Producto nuevo con `quantity` en la bodega principal; con `serials`, además sus equipos. */
  async function stock(context: Tenant, quantity: number, serials = 0) {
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
        assetIds.push(id);
        await qr.manager.insert(SerializedAsset, {
          id,
          tenantId: context.tenantId,
          inventoryItemId: itemId,
          serialNumber: `SN-${id.slice(0, 8)}`,
          normalizedSerialNumber: `SN-${id.slice(0, 8)}`.toUpperCase(),
          currentStatus: SerializedAssetStatus.AVAILABLE,
          currentLocationId: context.main,
        });
      }
    });
    return { itemId, assetIds };
  }

  /** Salidas, líneas, seriales y reserva del producto. */
  const state = (context: Tenant, itemId: string) =>
    runInTenantSchema(dataSource, context.schemaName, async (qr) => {
      const lines = await qr.manager.find(StockIssueLine, {
        where: { tenantId: context.tenantId, itemId },
      });
      const serialRows = await qr.query(
        `SELECT COUNT(*)::int AS n FROM stock_issue_line_serials s
           JOIN stock_issue_lines l ON l.id = s.line_id
          WHERE l.tenant_id = $1 AND l.item_id = $2`,
        [context.tenantId, itemId],
      );
      const balance = await qr.manager.findOne(StockBalance, {
        where: { tenantId: context.tenantId, itemId },
      });
      return {
        issues: new Set(lines.map((line) => line.issueId)).size,
        lines: lines.length,
        serials: serialRows[0].n as number,
        reserved: Number(balance!.quantityReserved),
      };
    });

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        InventoryCategory,
        InventoryItem,
        SerializedAsset,
        StockBalance,
        StockIssue,
        StockIssueLine,
        StockIssueLineSerial,
        StockLocation,
        StockLot,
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
        qr.manager.insert(StockLocation, {
          id: context.main,
          tenantId: context.tenantId,
          code: 'PRINCIPAL',
          name: 'Bodega principal',
          type: StockLocationType.MAIN_WAREHOUSE,
          status: StockLocationStatus.ACTIVE,
        }),
      );
    }

    const emitter = new EventEmitter2();
    emitter.on(INVENTORY_EVENTS.ISSUE_CREATED, (event: { issueId: string }) =>
      createdEvents.push(event.issueId),
    );
    service = new StockIssueService(
      dataSource,
      {} as never,
      new StockBalanceService(dataSource),
      new InventoryDomainEventPublisher(emitter),
      new SerializedGroupValidator(),
    );
  }, 300_000);

  beforeEach(() => {
    createdEvents.length = 0;
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      for (const context of [tenantA, tenantB]) {
        await dataSource.query(`DROP SCHEMA IF EXISTS "${context.schemaName}" CASCADE`);
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [context.tenantId]);
      }
      await dataSource.destroy();
    }
  });

  it('devuelve la salida ya creada, sin otra reserva aunque no quede disponible', async () => {
    const { itemId } = await stock(tenantA, 5);
    const input = sale(tenantA, [{ itemId, requestedQty: 5 }], { idempotencyKey: 'todo' });

    const first = await create(tenantA, input);
    const retry = await create(tenantA, input);

    expect(retry.id).toBe(first.id);
    expect(retry.lines.map((line) => line.id)).toEqual(first.lines.map((line) => line.id));
    expect(createdEvents).toEqual([first.id]);
    expect(await state(tenantA, itemId)).toMatchObject({ issues: 1, lines: 1, reserved: 5 });
  });

  it('no duplica los equipos con serial, aunque lleguen en otro orden', async () => {
    const { itemId, assetIds } = await stock(tenantA, 2, 2);
    const input = (ids: string[]) =>
      sale(tenantA, [{ itemId, requestedQty: 2, serializedAssetIds: ids }], {
        idempotencyKey: 'seriales',
      });

    const first = await create(tenantA, input(assetIds));
    const retry = await create(tenantA, input([...assetIds].reverse()));

    expect(retry.id).toBe(first.id);
    expect(await state(tenantA, itemId)).toEqual({ issues: 1, lines: 1, serials: 2, reserved: 2 });
  });

  it('rechaza con 409 la misma clave con otros datos y no toca los saldos', async () => {
    const { itemId } = await stock(tenantA, 10);
    const other = await stock(tenantA, 10);
    const original = sale(tenantA, [{ itemId, requestedQty: 2 }], { idempotencyKey: 'otros' });
    await create(tenantA, original);
    createdEvents.length = 0;

    for (const change of [
      { lines: [{ itemId, requestedQty: 3 }] },
      { lines: [{ itemId: other.itemId, requestedQty: 2 }] },
      {
        lines: [
          { itemId, requestedQty: 2 },
          { itemId: other.itemId, requestedQty: 1 },
        ],
      },
      { originRefId: 'VENTA-002' },
      { reason: 'Otro motivo' },
    ]) {
      const retry = create(tenantA, { ...original, ...change });
      await expect(retry).rejects.toBeInstanceOf(ConflictException);
      await expect(retry).rejects.toThrow(
        'Esta salida ya se registró con otros datos. ' +
          'Ciérrala y revisa la lista de Salidas antes de crear otra.',
      );
    }

    expect(createdEvents).toEqual([]);
    expect(await state(tenantA, itemId)).toMatchObject({ issues: 1, reserved: 2 });
    expect(await state(tenantA, other.itemId)).toMatchObject({ issues: 0, reserved: 0 });
  });

  it('dos peticiones simultáneas crean una sola salida', async () => {
    const { itemId } = await stock(tenantA, 4);
    const input = sale(tenantA, [{ itemId, requestedQty: 4 }], { idempotencyKey: 'simultaneas' });

    const [one, two] = await Promise.all([create(tenantA, input), create(tenantA, input)]);

    expect(one!.id).toBe(two!.id);
    expect(createdEvents).toEqual([one!.id]);
    expect(await state(tenantA, itemId)).toMatchObject({ issues: 1, reserved: 4 });
  });

  it('devuelve la salida editada, comparando con la petición original', async () => {
    const { itemId } = await stock(tenantA, 10);
    const input = sale(tenantA, [{ itemId, requestedQty: 2 }], { idempotencyKey: 'editada' });
    const first = await create(tenantA, input);

    await asTenant(tenantA, () =>
      service.update(
        first.id,
        { lines: [{ itemId, requestedQty: 6 }], reason: 'Ajustada' } as never,
        actorOf(tenantA),
      ),
    );
    const retry = await create(tenantA, input);

    expect(retry.id).toBe(first.id);
    expect(retry.reason).toBe('Ajustada');
    expect(retry.lines.map((line) => line.requestedQty)).toEqual(['6.00']);
    expect(await state(tenantA, itemId)).toMatchObject({ issues: 1, reserved: 6 });
  });

  it('la misma clave en otra empresa no interfiere', async () => {
    const a = await stock(tenantA, 2);
    const b = await stock(tenantB, 2);
    const key = 'compartida';
    // Salida de otra empresa dentro del schema de A, con la misma clave.
    await runInTenantSchema(dataSource, tenantA.schemaName, (qr) =>
      qr.query(
        `INSERT INTO stock_issues (tenant_id, type, status, source_location_id, idempotency_key)
         VALUES ($1, 'SALE_DISPATCH', 'REQUESTED', $2, $3)`,
        [randomUUID(), tenantA.main, key],
      ),
    );

    const first = await create(
      tenantA,
      sale(tenantA, [{ itemId: a.itemId, requestedQty: 2 }], { idempotencyKey: key }),
    );
    const second = await create(
      tenantB,
      sale(tenantB, [{ itemId: b.itemId, requestedQty: 1 }], { idempotencyKey: key }),
    );

    expect(createdEvents).toEqual([first.id, second.id]);
    expect(await state(tenantA, a.itemId)).toMatchObject({ issues: 1, reserved: 2 });
    expect(await state(tenantB, b.itemId)).toMatchObject({ issues: 1, reserved: 1 });
  });

  it('sin clave, o con la clave vacía, cada petición crea su salida', async () => {
    const { itemId } = await stock(tenantA, 10);
    const lines = [{ itemId, requestedQty: 1 }];

    await create(tenantA, sale(tenantA, lines));
    await create(tenantA, sale(tenantA, lines));
    await create(tenantA, sale(tenantA, lines, { idempotencyKey: '' }));
    await create(tenantA, sale(tenantA, lines, { idempotencyKey: '  ' }));

    expect(await state(tenantA, itemId)).toMatchObject({ issues: 4, reserved: 4 });
  });

  it('si el primer intento falla por saldo, la clave queda libre', async () => {
    const { itemId } = await stock(tenantA, 1);
    const input = sale(tenantA, [{ itemId, requestedQty: 3 }], { idempotencyKey: 'sin-saldo' });

    await expect(create(tenantA, input)).rejects.toBeInstanceOf(BadRequestException);
    await runInTenantSchema(dataSource, tenantA.schemaName, (qr) =>
      qr.manager.update(StockBalance, { itemId }, { quantityOnHand: '3' }),
    );
    await create(tenantA, input);

    expect(await state(tenantA, itemId)).toMatchObject({ issues: 1, reserved: 3 });
  });

  it('ni la clave ni la huella salen en ninguna respuesta', async () => {
    const { itemId } = await stock(tenantA, 5);
    const input = sale(tenantA, [{ itemId, requestedQty: 1 }], { idempotencyKey: 'oculta' });

    const created = await create(tenantA, input);
    const replayed = await create(tenantA, input);
    const responses = await asTenant(tenantA, async () => [
      created,
      replayed,
      await service.getById(created.id),
      await service.update(created.id, { reason: 'Nota' } as never, actorOf(tenantA)),
      (await service.list({} as never)).data,
      await service.cancel(created.id, actorOf(tenantA)),
    ]);

    expect(responses.at(-1)).toMatchObject({ status: StockIssueStatus.CANCELLED });
    expect(JSON.stringify(responses)).not.toMatch(/idempotencyKey|creationRequestHash|oculta/);
  });
});
