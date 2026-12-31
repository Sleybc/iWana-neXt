/**
 * Matriz de motivos MOD11↔MOD12 (norma del CTO, 2026-10-08): por cada motivo del catálogo,
 * registro en MOD11 → solicitud en la cola → recibo de MOD12 → proyección `REJECTED` en MOD11,
 * contra PostgreSQL y Redis reales y con el relay y la proyección del worker sin dobles.
 * Incluye R10 de ADR-123: desde la unidad solo consume su responsable.
 *
 * Ejecutar (base desechable), desde apps/api:
 *   DB_NAME=test REDIS_TEST_URL=redis://... pnpm test:integration -- inventory-execution-rejection-projection
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Job, Queue, Worker } from 'bullmq';
import { DataSource } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import {
  AssetLifecycleEvent,
  AssetLoanAssignment,
  dataSourceOptions,
  ExecutionOrderActivity,
  ExecutionOrderItemUsage,
  ExecutionOrderItemUsageReversal,
  ExecutionOrderStatusTransition,
  InventoryCategory,
  InventoryItem,
  InventoryWriteOff,
  MobileUnitAbsence,
  MobileUnitMember,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequestLine,
  resolveMigrationDbCredentials,
  runInTenantSchema,
  SerializedAsset,
  StockBalance,
  StockIssueLineSerial,
  StockLocation,
  StockLot,
  StockMovement,
  StockMovementLine,
  TenantContext,
} from '@iwana/db';
import {
  ExecutionOrderItemAction,
  INVENTORY_CONSUMPTION_REJECTION_REASON_CODES,
  INVENTORY_EXECUTION_REQUESTS_QUEUE,
  InventoryDisposition,
  OPERATIONS_EXECUTION_DLQ,
  OPERATIONS_EXECUTION_EVENTS_QUEUE,
  UserRole,
  WfmWorkType,
  type InventoryConsumptionRejectionReasonCode,
} from '@iwana/shared';
import { ExecutionOrderEventsProcessor } from '../../../../../worker/src/processors/execution-order-events.processor';
import { ExecutionOrderRelayService } from '../../../../../worker/src/services/execution-order-relay.service';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ExecutionOrderReliabilityService } from '../../tasks/services/execution-order-reliability.service';
import { ExecutionOrdersService } from '../../tasks/services/execution-orders.service';
import { InventoryExecutionRequestProcessor } from '../services/inventory-execution-request.processor';
import { createMobileUnitsHarness } from './helpers/mobile-units-harness.fixture';

const redisTestUrl = process.env['REDIS_TEST_URL'];
const describeWithServices =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' && redisTestUrl
    ? describe
    : describe.skip;

type Consumption = {
  itemId: string;
  serialNumber?: string;
  subscriberId?: string | null;
};
/** Ids que solo existen después de sembrar; cada motivo los lee al ejecutarse. */
const seeded = { activeItem: '', inactiveItem: '', serialItem: '', foreignSerial: '' };

/**
 * Un caso por motivo. El tipo obliga a completarlo al compilar y la primera prueba, al ejecutar:
 * un motivo nuevo en el catálogo sin su caso deja la suite en rojo.
 */
const CASES: Record<InventoryConsumptionRejectionReasonCode, () => Consumption> = {
  SUBSCRIBER_REQUIRED: () => ({ itemId: seeded.activeItem, subscriberId: null }),
  CUSTODY_INSUFFICIENT: () => ({ itemId: seeded.activeItem }),
  ITEM_INACTIVE: () => ({ itemId: seeded.inactiveItem }),
  SERIAL_NOT_IN_CUSTODY: () => ({
    itemId: seeded.serialItem,
    serialNumber: seeded.foreignSerial,
  }),
};

it('cada motivo de rechazo del catálogo tiene su caso', () => {
  expect(Object.keys(CASES).sort()).toEqual(
    [...INVENTORY_CONSUMPTION_REJECTION_REASON_CODES].sort(),
  );
});

describeWithServices('rechazo de consumo de MOD11 a MOD12 y de vuelta', () => {
  /** Empresa efímera con sus migraciones; las unidades se crean por la API real. */
  const harness = createMobileUnitsHarness('rejection');
  const { tenantId, tenant, sql, one } = harness;
  const signingKey = randomBytes(32).toString('base64');
  const prefix = `rrp${randomUUID().replaceAll('-', '')}`;
  let dataSource: DataSource;
  let tasks: ExecutionOrdersService;
  let relay: ExecutionOrderRelayService;
  let projector: ExecutionOrderEventsProcessor;
  let queues: Queue[] = [];
  let workers: Worker[] = [];
  const failedJobs: string[] = [];

  const inTenant = <T>(fn: () => Promise<T>) => TenantContext.run(tenant as never, fn);

  const technician = async (): Promise<JwtPayload> => ({
    sub: await harness.user(UserRole.TECHNICIAN),
    email: 'actor-rrp@example.test',
    role: UserRole.TECHNICIAN,
    tenantId,
    schemaName: tenant.schemaName,
    jti: randomUUID(),
    type: 'tenant',
  });
  /** Unidad nueva con `lead` de responsable. */
  const unitOf = async (lead: JwtPayload, assistantUserIds: string[] = []) =>
    (await harness.createUnit({ leadUserId: lead.sub, assistantUserIds })).id as string;

  async function startedOrder(actor: JwtPayload, subscriberId: string | null) {
    const order = await inTenant(() =>
      tasks.createFromScheduling(
        {
          scheduleEventId: randomUUID(),
          assignedTechnicianId: actor.sub,
          assignedCrewId: null,
          originContext: 'RRP-INTEGRATION',
          originRefId: `rrp-${randomUUID()}`,
          customerDisplayLabel: 'Cliente de prueba sintético',
          subscriberId,
          workType: WfmWorkType.INSTALLATION,
          workSummary: 'Prueba integrada de rechazo de inventario',
          plannedWindowStartAt: '2030-02-01T10:00:00.000Z',
          plannedWindowEndAt: '2030-02-01T11:00:00.000Z',
        },
        actor,
      ),
    );
    await inTenant(() => tasks.start(order.id, {}, actor));
    return order.id;
  }

  async function register(
    orderId: string,
    actor: JwtPayload,
    input: Consumption & { custodyId?: string },
  ): Promise<string> {
    const usage = await inTenant(() =>
      tasks.registerItemUsage(
        orderId,
        {
          itemId: input.itemId,
          technicianCustodyId: input.custodyId ?? actor.sub,
          quantity: 1,
          ...(input.serialNumber ? { serialNumber: input.serialNumber } : {}),
          action: ExecutionOrderItemAction.INSTALL,
          finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
        },
        actor,
        { idempotencyKey: `rrp-${randomUUID()}`, correlationId: randomUUID() },
      ),
    );
    if (!usage.inventoryRequestId) throw new Error('INVENTORY_REQUEST_ID_MISSING');
    return usage.inventoryRequestId;
  }

  /** El relay real publica el outbox y los dos procesadores reales hacen el resto. */
  async function deliver(requestId: string) {
    const deadline = Date.now() + 30_000;
    for (;;) {
      await relay.scanAndRelay();
      const [usage] = await sql<{
        movement_status: string;
        rejection_reason_code: string | null;
        stock_movement_id: string | null;
      }>(
        `SELECT movement_status, rejection_reason_code, stock_movement_id
           FROM execution_order_item_usage WHERE inventory_request_id = $1`,
        [requestId],
      );
      if (usage && usage.movement_status !== 'PENDING') return usage;
      if (Date.now() > deadline) {
        throw new Error(`Sin proyección en MOD11. Jobs fallidos: ${failedJobs.join(' | ')}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  async function expectRejected(
    orderId: string,
    requestId: string,
    reason: InventoryConsumptionRejectionReasonCode,
  ) {
    expect(await deliver(requestId)).toEqual({
      movement_status: 'REJECTED',
      rejection_reason_code: reason,
      stock_movement_id: null,
    });
    expect(
      await sql(
        `SELECT outcome, reason_code, stock_movement_id
           FROM inventory_execution_request_receipts
          WHERE kind = 'CONSUMPTION' AND request_id = $1`,
        [requestId],
      ),
    ).toEqual([{ outcome: 'REJECTED', reason_code: reason, stock_movement_id: null }]);
    // Lo que lee la pantalla de la orden.
    const listed = await inTenant(() => tasks.listItemUsage(orderId, { page: 1, limit: 10 }));
    expect(listed.data).toEqual([
      expect.objectContaining({ movementStatus: 'REJECTED', rejectionReasonCode: reason }),
    ]);
  }

  beforeAll(async () => {
    await harness.start();
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        ...((dataSourceOptions.entities ?? []) as unknown as Function[]),
        ExecutionOrderActivity,
        ExecutionOrderItemUsage,
        ExecutionOrderItemUsageReversal,
        ExecutionOrderStatusTransition,
        AssetLifecycleEvent,
        AssetLoanAssignment,
        InventoryCategory,
        InventoryItem,
        InventoryWriteOff,
        MobileUnitAbsence,
        MobileUnitMember,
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
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 6, min: 1 },
    });
    await dataSource.initialize();

    const postgres = dataSourceOptions as PostgresConnectionOptions;
    const credentials = resolveMigrationDbCredentials();
    const values: Record<string, string | number> = {
      DB_HOST: postgres.host ?? '127.0.0.1',
      DB_PORT: postgres.port ?? 5433,
      DB_USER: credentials.username,
      DB_PASSWORD: credentials.password,
      DB_NAME: process.env['DB_NAME']!,
      INTERNAL_QUEUE_SIGNING_KEY: signingKey,
    };
    const config = {
      get: (name: string, fallback?: unknown) => values[name] ?? fallback,
      getOrThrow: (name: string) => {
        const value = values[name];
        if (value === undefined) throw new Error(`Falta la configuración ${name}`);
        return value;
      },
    } as unknown as ConfigService;

    const redis = new URL(redisTestUrl!);
    const queueOptions = {
      prefix,
      connection: {
        host: redis.hostname,
        port: Number(redis.port || 6379),
        db: Number(redis.pathname.slice(1) || 0),
        ...(redis.password ? { password: decodeURIComponent(redis.password) } : {}),
      },
    };
    const requestQueue = new Queue(INVENTORY_EXECUTION_REQUESTS_QUEUE, queueOptions);
    const eventsQueue = new Queue(OPERATIONS_EXECUTION_EVENTS_QUEUE, queueOptions);
    const dlqQueue = new Queue(OPERATIONS_EXECUTION_DLQ, queueOptions);
    queues = [requestQueue, eventsQueue, dlqQueue];

    const inventory = new InventoryExecutionRequestProcessor(
      dataSource,
      config,
      harness.services.ledger,
      eventsQueue,
      dlqQueue,
      requestQueue,
    );
    projector = new ExecutionOrderEventsProcessor(config, dlqQueue, requestQueue);
    // El relay solo usa su cola propia al programarse en el arranque del worker.
    relay = new ExecutionOrderRelayService(config, {} as Queue, eventsQueue);

    workers = [
      new Worker(
        INVENTORY_EXECUTION_REQUESTS_QUEUE,
        (job) => inventory.process(job as Job<unknown>),
        queueOptions,
      ),
      new Worker(OPERATIONS_EXECUTION_EVENTS_QUEUE, (job) => projector.process(job), queueOptions),
    ];
    for (const worker of workers) {
      worker.on('failed', (job, error) =>
        failedJobs.push(`${worker.name} ${job?.id ?? ''}: ${error.message}`),
      );
    }
    await Promise.all(workers.map((worker) => worker.waitUntilReady()));

    tasks = new ExecutionOrdersService(
      dataSource,
      undefined,
      undefined,
      undefined,
      new ExecutionOrderReliabilityService({ getOrThrow: () => 'rrp-secret' } as never),
    );

    seeded.activeItem = await harness.item('CONSUMABLE');
    seeded.inactiveItem = await harness.item('CONSUMABLE');
    await sql(`UPDATE inventory_items SET status = 'INACTIVE' WHERE id = $1`, [
      seeded.inactiveItem,
    ]);
    // Un serial que existe, pero en la unidad de otra persona.
    const assetId = await harness.asset(await unitOf(await technician()));
    seeded.serialItem = await one(
      'SELECT inventory_item_id AS id FROM serialized_assets WHERE id = $1',
      [assetId],
    );
    seeded.foreignSerial = (
      await sql<{ serial_number: string }>(
        'SELECT serial_number FROM serialized_assets WHERE id = $1',
        [assetId],
      )
    )[0]!.serial_number;
  });

  afterAll(async () => {
    await Promise.all(workers.map((worker) => worker.close()));
    // El prefijo es único por corrida: se borra todo lo que dejaron las colas en Redis.
    await Promise.all(queues.map((queue) => queue.obliterate({ force: true })));
    await Promise.all(queues.map((queue) => queue.close()));
    await relay?.['pool'].end();
    await projector?.['pool'].end();
    if (dataSource?.isInitialized) await dataSource.destroy();
    await harness.stop();
  });

  it.each([...INVENTORY_CONSUMPTION_REJECTION_REASON_CODES])(
    '%s: MOD11 lo registra, MOD12 lo rechaza y la orden lo proyecta',
    async (reason) => {
      expect(CASES[reason]).toBeDefined();
      const actor = await technician();
      await unitOf(actor);
      const input = CASES[reason]();
      const orderId = await startedOrder(
        actor,
        input.subscriberId === undefined ? randomUUID() : input.subscriberId,
      );

      const requestId = await register(orderId, actor, input);

      await expectRejected(orderId, requestId, reason);
    },
  );

  it('R10: un auxiliar no consume desde la unidad; su responsable sí', async () => {
    const lead = await technician();
    const assistant = await technician();
    const unitId = await unitOf(lead, [assistant.sub]);
    await harness.balance(seeded.activeItem, unitId, 5);
    const onHand = async () =>
      Number(
        (
          await sql<{ quantity: string }>(
            `SELECT SUM(quantity_on_hand)::text AS quantity FROM stock_balances
              WHERE location_id = $1 AND item_id = $2`,
            [unitId, seeded.activeItem],
          )
        )[0]!.quantity,
      );
    const consumption = { itemId: seeded.activeItem };

    const leadOrder = await startedOrder(lead, randomUUID());
    await expect(register(leadOrder, assistant, consumption)).rejects.toMatchObject({
      status: 403,
    });

    const assistantOrder = await startedOrder(assistant, randomUUID());
    await expect(
      register(assistantOrder, assistant, { ...consumption, custodyId: lead.sub }),
    ).rejects.toMatchObject({ status: 403, response: { code: 'CUSTODY_MISMATCH' } });
    const own = await register(assistantOrder, assistant, consumption);
    await expectRejected(assistantOrder, own, 'CUSTODY_INSUFFICIENT');
    expect(await onHand()).toBe(5);

    const requestId = await register(leadOrder, lead, consumption);
    expect(await deliver(requestId)).toMatchObject({
      movement_status: 'CONFIRMED',
      rejection_reason_code: null,
    });
    expect(await onHand()).toBe(4);
  });
});
