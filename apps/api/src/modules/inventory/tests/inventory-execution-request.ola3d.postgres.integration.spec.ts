import { randomBytes, randomUUID, createHash, createHmac } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import { Job, Queue, Worker } from 'bullmq';
import { DataSource, EntityManager } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import {
  dataSourceOptions,
  resolveMigrationDbCredentials,
  ExecutionOrder,
  ExecutionOrderActivity,
  ExecutionOrderAuditIntent,
  ExecutionOrderIdempotencyRecord,
  ExecutionOrderItemUsage,
  ExecutionOrderOutboxEvent,
  ExecutionOrderStatusTransition,
  AssetLifecycleEvent,
  AssetLoanAssignment,
  InventoryCategory,
  InventoryItem,
  StockBalance,
  StockLot,
  StockLocation,
  StockMovement,
  StockMovementLine,
  SerializedAsset,
  StockIssueLineSerial,
  InventoryWriteOff,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequestLine,
  TenantContext,
  runInTenantSchema,
} from '@iwana/db';
import {
  ExecutionOrderItemAction,
  InventoryDisposition,
  InventoryItemCategory,
  InventoryItemKind,
  InventoryItemStatus,
  InventoryResponsibleType,
  InventoryTrackingMode,
  SerializedAssetStatus,
  StockBalanceCondition,
  StockLocationStatus,
  StockLocationType,
  StockMovementOrigin,
  UserRole,
  WfmWorkType,
  INVENTORY_EXECUTION_REQUESTS_QUEUE,
  OPERATIONS_EXECUTION_EVENTS_QUEUE,
  OPERATIONS_EXECUTION_DLQ,
  InventoryConsumptionReversalRequestedV1EnvelopeSchema,
  SignedInventoryExecutionReversalRequestSchema,
  canonicalizeInventoryExecutionRequest,
  type OperationalEventEnvelopeV1,
  type SignedInventoryExecutionReversalRequest,
} from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { InventoryExecutionRequestProcessor } from '../services/inventory-execution-request.processor';
import { StockBalanceService } from '../services/stock-balance.service';
import { AssetLifecycleService } from '../services/asset-lifecycle.service';
import { StockMovementQueryService } from '../services/stock-movement-query.service';
import { AssetLoanService } from '../services/asset-loan.service';
import { SerializedAssetService } from '../services/serialized-asset.service';
import { InventoryCostingService } from '../services/inventory-costing.service';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { StockLedgerService } from '../services/stock-ledger.service';
import { CustomerSiteLocationResolver } from '../services/customer-site-location.resolver';
import { ExecutionOrderReliabilityService } from '../../tasks/services/execution-order-reliability.service';
import { ExecutionOrdersService } from '../../tasks/services/execution-orders.service';
import { signInventoryExecutionRequestForTest } from './helpers/sign-inventory-execution-request';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';

// Base desechable `test` o clon `iwana_it_*` de CI; Redis desde REDIS_TEST_URL (CI: 6390/2, local: DB 15).
const DISPOSABLE_DB = /^(test|iwana_it_[a-z0-9_]+)$/u;
const integrationTenantSlug = process.env['E2E_TENANT_SLUG'];
const redisTestUrl = process.env['REDIS_TEST_URL'];
const servicesAvailable =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' &&
  DISPOSABLE_DB.test(process.env['DB_NAME'] ?? '');
const describeWithDb =
  servicesAvailable && integrationTenantSlug && redisTestUrl ? describe : describe.skip;

type OutboxRow = {
  event_id: string;
  tenant_id: string;
  aggregate_id: string;
  aggregate_version: number;
  event_type: OperationalEventEnvelopeV1['eventType'];
  payload: OperationalEventEnvelopeV1['payload'];
  correlation_id: string;
  occurred_at: Date | string;
};

function safeClassName(error: unknown): string {
  return error instanceof Error ? error.constructor.name : 'NonErrorThrow';
}

function uuidV5(name: string): string {
  const namespace = Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex');
  const digest = createHash('sha1').update(namespace).update(name).digest().subarray(0, 16);
  digest[6] = ((digest[6] ?? 0) & 0x0f) | 0x50;
  digest[8] = ((digest[8] ?? 0) & 0x3f) | 0x80;
  const hex = digest.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

describeWithDb('R-CA04 — API: MOD11 → Redis → MOD12 → recibo y evento de respuesta', () => {
  let dataSource: DataSource;
  let tenantId: string;
  let schemaName: string;
  let tasksService: ExecutionOrdersService;
  let apiProcessor: InventoryExecutionRequestProcessor;
  let requestQueue: Queue;
  let eventsQueue: Queue;
  let dlqQueue: Queue;
  let apiWorker: Worker;
  let redisPrefix: string;
  let signingKey: string;
  let categoryId: string;
  let activeItemId: string;
  let inactiveItemId: string;
  let serialItemId: string;
  let serialOtherLocationId: string;
  const createdOrderIds: string[] = [];
  const createdIntentIds: string[] = [];
  const createdEventIds: string[] = [];
  const createdRequestIds: string[] = [];
  const createdReversalRequestIds: string[] = [];
  const createdResponseJobIds: string[] = [];
  const createdSerialNumbers: string[] = [];
  const createdStockLocationIds: string[] = [];
  const createdLotIds: string[] = [];
  const createdTestMovementIds: string[] = [];

  const tenantContext = () => ({
    tenantId,
    schemaName,
    tenantSlug: integrationTenantSlug!,
  });

  const configValues: Record<string, string | number> = {};
  const config = {
    get: <T = string>(name: string): T | undefined => configValues[name] as T | undefined,
    getOrThrow: <T = string>(name: string): T => {
      const value = configValues[name];
      if (value === undefined) throw new Error(`Missing local integration configuration: ${name}`);
      return value as T;
    },
  } as ConfigService;

  async function waitCompleted(worker: Worker, jobId: string): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      const timeout = setTimeout(() => finish(new Error('WORKER_COMPLETION_TIMEOUT')), 20_000);
      const onCompleted = (job: Job | undefined) => {
        if (job?.id !== jobId) return;
        finish(undefined, job.attemptsMade);
      };
      const onFailed = (job: Job | undefined, error: Error) => {
        if (job?.id !== jobId) return;
        finish(new Error(safeClassName(error)));
      };
      const finish = (error?: Error, attempts?: number) => {
        clearTimeout(timeout);
        worker.off('completed', onCompleted);
        worker.off('failed', onFailed);
        if (error) reject(error);
        else resolve(attempts ?? 0);
      };
      worker.on('completed', onCompleted);
      worker.on('failed', onFailed);
    });
  }

  async function createOrderAndUsage(input: {
    itemId: string;
    quantity?: number;
    technicianCustodyId?: string;
    serialNumber?: string;
    finalDisposition?: InventoryDisposition;
    action?: ExecutionOrderItemAction;
    subscriberId?: string | null;
  }): Promise<{
    inventoryRequestId: string;
    executionOrderId: string;
    technicianCustodyId: string;
    actor: JwtPayload;
  }> {
    const technicianId = input.technicianCustodyId ?? randomUUID();
    const actor: JwtPayload = {
      sub: technicianId,
      email: 'actor-r-ca04@example.test',
      role: UserRole.TECHNICIAN,
      tenantId,
      schemaName,
      jti: randomUUID(),
      type: 'tenant',
    };
    const created = await TenantContext.run(tenantContext(), () =>
      tasksService.createFromScheduling(
        {
          scheduleEventId: randomUUID(),
          assignedTechnicianId: technicianId,
          assignedCrewId: null,
          originContext: 'R-CA04-INTEGRATION',
          originRefId: `r-ca04-${randomUUID()}`,
          customerDisplayLabel: 'Cliente de prueba sintético',
          subscriberId: input.subscriberId ?? null,
          workType: WfmWorkType.INSTALLATION,
          workSummary: 'Prueba integrada de rechazo de inventario',
          plannedWindowStartAt: '2030-02-01T10:00:00.000Z',
          plannedWindowEndAt: '2030-02-01T11:00:00.000Z',
        },
        actor,
      ),
    );
    createdOrderIds.push(created.id);
    await TenantContext.run(tenantContext(), () => tasksService.start(created.id, {}, actor));
    const usage = await TenantContext.run(tenantContext(), () =>
      tasksService.registerItemUsage(
        created.id,
        {
          itemId: input.itemId,
          technicianCustodyId: technicianId,
          quantity: input.quantity ?? 1,
          ...(input.serialNumber ? { serialNumber: input.serialNumber } : {}),
          action: input.action ?? ExecutionOrderItemAction.INSTALL,
          finalDisposition: input.finalDisposition ?? InventoryDisposition.INSTALLED_AT_CUSTOMER,
        },
        actor,
        { idempotencyKey: `r-ca04-${randomUUID()}`, correlationId: randomUUID() },
      ),
    );
    const inventoryRequestId = usage.inventoryRequestId;
    if (!inventoryRequestId) throw new Error('INVENTORY_REQUEST_ID_MISSING');
    createdIntentIds.push(inventoryRequestId);
    createdRequestIds.push(inventoryRequestId);
    return {
      inventoryRequestId,
      executionOrderId: created.id,
      technicianCustodyId: technicianId,
      actor,
    };
  }

  async function seedLottedCustody(
    responsibleRefId: string,
    itemId: string,
    balances: Array<{
      onHand: number;
      reserved?: number;
      expiryDate: string | null;
      createdAt: string;
    }>,
  ): Promise<{ locationId: string; lotIds: string[] }> {
    const locationId = randomUUID();
    const lotIds = balances.map(() => randomUUID());
    await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        await qr.query(
          `INSERT INTO stock_locations
             (id, tenant_id, code, name, type, status, responsible_ref_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            locationId,
            tenantId,
            `RLOT-${randomUUID().slice(0, 8)}`,
            'Custodia de integración con lotes',
            StockLocationType.MOBILE_TECHNICIAN,
            StockLocationStatus.ACTIVE,
            responsibleRefId,
          ],
        );
        for (const [index, balance] of balances.entries()) {
          const lotId = lotIds[index]!;
          await qr.query(
            `INSERT INTO stock_lots
               (id, tenant_id, item_id, lot_number, expiry_date, created_at)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              lotId,
              tenantId,
              itemId,
              `RLOT-${randomUUID().slice(0, 12)}`,
              balance.expiryDate,
              balance.createdAt,
            ],
          );
          await qr.query(
            `INSERT INTO stock_balances
               (tenant_id, item_id, location_id, lot_id, condition, quantity_on_hand, quantity_reserved)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              tenantId,
              itemId,
              locationId,
              lotId,
              StockBalanceCondition.NEW,
              balance.onHand,
              balance.reserved ?? 0,
            ],
          );
        }
      }),
    );
    createdStockLocationIds.push(locationId);
    createdLotIds.push(...lotIds);
    return { locationId, lotIds };
  }

  async function seedSerializedAssetInCustody(
    itemId: string,
    locationId: string,
    responsibleRefId: string,
  ): Promise<{ id: string; serialNumber: string }> {
    const id = randomUUID();
    const serialNumber = `RLOT-SERIAL-${randomUUID()}`;
    createdSerialNumbers.push(serialNumber);
    await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        await qr.query(
          `INSERT INTO serialized_assets
             (id, tenant_id, inventory_item_id, serial_number, normalized_serial_number,
              current_status, current_location_id, current_responsible_type,
              current_responsible_ref_id, lot_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL)`,
          [
            id,
            tenantId,
            itemId,
            serialNumber,
            serialNumber.toUpperCase(),
            SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN,
            locationId,
            InventoryResponsibleType.TECHNICIAN,
            responsibleRefId,
          ],
        );
      }),
    );
    return { id, serialNumber };
  }

  async function readRequestOutbox(inventoryRequestId: string): Promise<{
    row: OutboxRow;
    envelope: OperationalEventEnvelopeV1;
  }> {
    return TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        const rows = (await qr.query(
          `SELECT event_id, tenant_id, aggregate_id, aggregate_version,
                  event_type, payload, correlation_id, occurred_at
             FROM execution_order_outbox_events
            WHERE tenant_id = $1 AND payload ->> 'inventoryRequestId' = $2
              AND event_type = 'InventoryConsumptionRequestedV2'
            ORDER BY occurred_at DESC
            LIMIT 1`,
          [tenantId, inventoryRequestId],
        )) as OutboxRow[];
        const row = rows[0];
        if (!row) throw new Error('INVENTORY_REQUEST_OUTBOX_MISSING');
        const envelope = {
          eventId: row.event_id,
          eventType: row.event_type,
          tenantId: row.tenant_id,
          aggregateId: row.aggregate_id,
          aggregateVersion: Number(row.aggregate_version),
          occurredAt: new Date(row.occurred_at).toISOString(),
          correlationId: row.correlation_id,
          payload: row.payload,
        } as OperationalEventEnvelopeV1;
        createdEventIds.push(row.event_id);
        return { row, envelope };
      }),
    );
  }

  async function runThroughApiQueue(inventoryRequestId: string): Promise<{
    apiAttempts: number;
    apiErrorClass: string | null;
    responseEvent: { tenantId: string; envelope: OperationalEventEnvelopeV1 } | null;
  }> {
    const { row, envelope } = await readRequestOutbox(inventoryRequestId);
    const responseEventId = uuidV5(inventoryRequestId);
    const responseJobId = `inventory-response-${responseEventId}`;
    createdResponseJobIds.push(responseJobId);
    const requestCompletion = waitCompleted(apiWorker, row.event_id);
    const signedRequest = signInventoryExecutionRequestForTest(tenantId, envelope, signingKey);
    await requestQueue.add('process-inventory-execution-request', signedRequest, {
      jobId: row.event_id,
      attempts: 1,
      removeOnComplete: false,
      removeOnFail: false,
    });
    let apiErrorClass: string | null = null;
    let apiAttempts = 0;
    try {
      apiAttempts = await requestCompletion;
    } catch (error) {
      apiErrorClass = error instanceof Error ? error.message : safeClassName(error);
    }
    const responseJob = apiErrorClass === null ? await eventsQueue.getJob(responseJobId) : null;
    return {
      apiAttempts,
      apiErrorClass,
      responseEvent: responseJob
        ? (responseJob.data as { tenantId: string; envelope: OperationalEventEnvelopeV1 })
        : null,
    };
  }

  function signReversal(input: {
    executionOrderId: string;
    reversalRequestId: string;
    inventoryRequestId: string;
    originalStockMovementId: string;
    technicianCustodyId: string;
    actorUserId: string;
  }): SignedInventoryExecutionReversalRequest {
    const eventId = randomUUID();
    const envelope = InventoryConsumptionReversalRequestedV1EnvelopeSchema.parse({
      eventId,
      eventType: 'InventoryConsumptionReversalRequestedV1',
      tenantId,
      aggregateId: input.executionOrderId,
      aggregateVersion: 3,
      occurredAt: new Date().toISOString(),
      correlationId: input.reversalRequestId,
      payload: { ...input, eventId },
    });
    const signature = createHmac('sha256', Buffer.from(signingKey, 'base64'))
      .update(canonicalizeInventoryExecutionRequest(tenantId, envelope))
      .digest('hex');
    return SignedInventoryExecutionReversalRequestSchema.parse({
      tenantId,
      envelope,
      signature,
    });
  }

  async function runThroughReversalApiQueue(
    request: SignedInventoryExecutionReversalRequest,
  ): Promise<{
    apiAttempts: number;
    apiErrorClass: string | null;
    responseEvent: { tenantId: string; envelope: OperationalEventEnvelopeV1 } | null;
  }> {
    const { envelope } = request;
    const responseEventId = uuidV5(`reversal:${envelope.payload.reversalRequestId}`);
    const responseJobId = `inventory-response-${responseEventId}`;
    createdReversalRequestIds.push(envelope.payload.reversalRequestId);
    createdResponseJobIds.push(responseJobId);
    createdEventIds.push(envelope.eventId);
    const completion = waitCompleted(apiWorker, envelope.eventId);
    await requestQueue.add('process-inventory-execution-request', request, {
      jobId: envelope.eventId,
      attempts: 1,
      removeOnComplete: false,
      removeOnFail: false,
    });
    try {
      const apiAttempts = await completion;
      const responseJob = await eventsQueue.getJob(responseJobId);
      return {
        apiAttempts,
        apiErrorClass: null,
        responseEvent: responseJob
          ? (responseJob.data as { tenantId: string; envelope: OperationalEventEnvelopeV1 })
          : null,
      };
    } catch (error) {
      return {
        apiAttempts: 0,
        apiErrorClass: error instanceof Error ? error.message : safeClassName(error),
        responseEvent: null,
      };
    }
  }

  async function seedOriginalMovement(input: {
    custodyStatus?: StockLocationStatus;
    serialized?: 'moved' | 'reserved' | 'write-off' | 'loan-mismatch';
    seedDestinationBalance?: boolean;
  }): Promise<{
    executionOrderId: string;
    inventoryRequestId: string;
    originalStockMovementId: string;
    technicianCustodyId: string;
    actorUserId: string;
  }> {
    const executionOrderId = randomUUID();
    const inventoryRequestId = randomUUID();
    const originalStockMovementId = randomUUID();
    const technicianCustodyId = randomUUID();
    const actorUserId = randomUUID();
    const sourceLocationId = randomUUID();
    const destinationLocationId = randomUUID();
    const itemId = input.serialized ? serialItemId : activeItemId;
    const assetId = input.serialized ? randomUUID() : null;
    const serialNumber = assetId ? `REV-${randomUUID()}` : null;
    const customerRefId = randomUUID();
    createdTestMovementIds.push(originalStockMovementId);
    createdStockLocationIds.push(sourceLocationId, destinationLocationId);
    if (assetId && serialNumber) {
      createdSerialNumbers.push(serialNumber);
    }

    await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        await qr.query(
          `INSERT INTO stock_locations
             (id, tenant_id, code, name, type, status, responsible_ref_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7), ($8, $2, $9, $10, $11, $12, NULL)`,
          [
            sourceLocationId,
            tenantId,
            `REV-${randomUUID().slice(0, 8)}`,
            'Custodia de integración para reverso',
            StockLocationType.MOBILE_TECHNICIAN,
            input.custodyStatus ?? StockLocationStatus.ACTIVE,
            technicianCustodyId,
            destinationLocationId,
            `REV-${randomUUID().slice(0, 8)}`,
            'Destino de integración para reverso',
            StockLocationType.CUSTOMER_SITE,
            StockLocationStatus.ACTIVE,
          ],
        );
        if (assetId && serialNumber) {
          const isMoved = input.serialized === 'moved';
          await qr.query(
            `INSERT INTO serialized_assets
               (id, tenant_id, inventory_item_id, serial_number, normalized_serial_number,
                current_status, current_location_id, current_responsible_type,
                current_responsible_ref_id, subscriber_ref_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              assetId,
              tenantId,
              serialItemId,
              serialNumber,
              serialNumber.toUpperCase(),
              isMoved ? 'AVAILABLE' : 'INSTALLED_COMODATO',
              isMoved ? sourceLocationId : destinationLocationId,
              isMoved ? 'TECHNICIAN' : 'CUSTOMER',
              isMoved ? technicianCustodyId : customerRefId,
              customerRefId,
            ],
          );
        }
        await qr.query(
          `INSERT INTO stock_movements
             (id, tenant_id, movement_number, origin, origin_context, origin_ref_id,
              idempotency_key, actor_user_id, is_reversal)
           VALUES ($1, $2, $3, $4, 'tasks.execution-order', $5, $6, $7, false)`,
          [
            originalStockMovementId,
            tenantId,
            `ORIG-${randomUUID().replaceAll('-', '').slice(0, 24)}`,
            StockMovementOrigin.EXECUTION_ORDER,
            executionOrderId,
            `orig-${randomUUID()}`,
            actorUserId,
          ],
        );
        await qr.query(
          `INSERT INTO stock_movement_lines
             (tenant_id, movement_id, item_id, location_id, serialized_asset_id, quantity, unit_cost)
           VALUES ($1, $2, $3, $4, $5, -1, 1), ($1, $2, $3, $6, $5, 1, 1)`,
          [
            tenantId,
            originalStockMovementId,
            itemId,
            sourceLocationId,
            assetId,
            destinationLocationId,
          ],
        );
        if (assetId) {
          await qr.query(
            `INSERT INTO asset_lifecycle_events
               (tenant_id, serialized_asset_id, event_type, from_status, to_status,
                location_id, responsible_ref_id, actor_user_id, stock_movement_id)
             VALUES ($1, $2, 'INSTALLED', 'ASSIGNED_TO_TECHNICIAN', 'INSTALLED_COMODATO',
                     $3, $4, $5, $6)`,
            [
              tenantId,
              assetId,
              destinationLocationId,
              customerRefId,
              actorUserId,
              originalStockMovementId,
            ],
          );
        }
        if (input.serialized === 'reserved') {
          await qr.query(
            `WITH issue AS (
               INSERT INTO stock_issues (tenant_id, type, status, source_location_id)
               VALUES ($1, 'SALE_DISPATCH', 'REQUESTED', $2) RETURNING id
             ), line AS (
               INSERT INTO stock_issue_lines (tenant_id, issue_id, item_id, requested_qty)
               SELECT $1, id, $3, 1 FROM issue RETURNING id, issue_id
             )
             INSERT INTO stock_issue_line_serials
               (tenant_id, line_id, issue_id, issue_status, serialized_asset_id)
             SELECT $1, id, issue_id, 'REQUESTED', $4 FROM line`,
            [tenantId, destinationLocationId, itemId, assetId],
          );
        }
        if (input.serialized === 'write-off') {
          await qr.query(
            `INSERT INTO inventory_write_offs
               (tenant_id, serialized_asset_id, item_id, location_id, reason, status,
                requested_by_user_id)
             VALUES ($1, $2, $3, $4, 'LOST', 'PENDING_APPROVAL', $5)`,
            [tenantId, assetId, itemId, destinationLocationId, actorUserId],
          );
        }
        if (input.seedDestinationBalance) {
          await qr.query(
            `INSERT INTO stock_balances
               (tenant_id, item_id, location_id, lot_id, condition, quantity_on_hand, quantity_reserved)
             VALUES ($1, $2, $3, NULL, 'NEW', 1, 0)`,
            [tenantId, itemId, destinationLocationId],
          );
        }
      }),
    );
    return {
      executionOrderId,
      inventoryRequestId,
      originalStockMovementId,
      technicianCustodyId,
      actorUserId,
    };
  }

  async function readReversalReceipt(reversalRequestId: string): Promise<{
    kind: string;
    outcome: string;
    reason_code: string | null;
    stock_movement_id: string | null;
    original_stock_movement_id: string | null;
  }> {
    return TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        const rows = (await qr.query(
          `SELECT kind, outcome, reason_code, stock_movement_id, original_stock_movement_id
             FROM inventory_execution_request_receipts
            WHERE tenant_id = $1 AND kind = 'REVERSAL' AND request_id = $2`,
          [tenantId, reversalRequestId],
        )) as Array<{
          kind: string;
          outcome: string;
          reason_code: string | null;
          stock_movement_id: string | null;
          original_stock_movement_id: string | null;
        }>;
        if (!rows[0]) throw new Error('INVENTORY_REVERSAL_RECEIPT_MISSING');
        return rows[0];
      }),
    );
  }

  async function seedFixtures(): Promise<void> {
    categoryId = randomUUID();
    activeItemId = randomUUID();
    inactiveItemId = randomUUID();
    serialItemId = randomUUID();
    serialOtherLocationId = randomUUID();
    const categoryCode = `RCA04-${randomUUID().slice(0, 8)}`;
    const prefix = randomUUID().replaceAll('-', '').slice(0, 3).toUpperCase();
    await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        await qr.query(
          `INSERT INTO inventory_categories
             (id, tenant_id, code, code_prefix, name, status, sort_order)
           VALUES ($1, $2, $3, $4, $5, 'ACTIVE', 0)`,
          [categoryId, tenantId, categoryCode, prefix, 'Categoria R-CA04 sintética'],
        );
        for (const [id, sku, status, trackingMode, itemKind] of [
          [
            activeItemId,
            `RCA04-ACTIVE-${randomUUID().slice(0, 8)}`,
            InventoryItemStatus.ACTIVE,
            InventoryTrackingMode.CONSUMABLE,
            InventoryItemKind.CONSUMABLE,
          ],
          [
            inactiveItemId,
            `RCA04-INACTIVE-${randomUUID().slice(0, 8)}`,
            InventoryItemStatus.INACTIVE,
            InventoryTrackingMode.CONSUMABLE,
            InventoryItemKind.STOCK,
          ],
          [
            serialItemId,
            `RCA04-SERIAL-${randomUUID().slice(0, 8)}`,
            InventoryItemStatus.ACTIVE,
            InventoryTrackingMode.SERIALIZED,
            InventoryItemKind.SERIALIZED,
          ],
        ] as const) {
          await qr.query(
            `INSERT INTO inventory_items
               (id, tenant_id, sku, name, item_kind, category, category_id, tracking_mode,
                unit_of_measure, status, purchasable, inventory_controlled, asset_controlled)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'UNIT', $9, true, true, $10)`,
            [
              id,
              tenantId,
              sku,
              'Artículo de prueba R-CA04',
              itemKind,
              InventoryItemCategory.CPE,
              categoryId,
              trackingMode,
              status,
              trackingMode === InventoryTrackingMode.SERIALIZED,
            ],
          );
        }
        const otherTechId = randomUUID();
        await qr.query(
          `INSERT INTO stock_locations
             (id, tenant_id, code, name, type, status, responsible_ref_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            serialOtherLocationId,
            tenantId,
            `RCA04-${randomUUID().slice(0, 8)}`,
            'Ubicación sintética ajena',
            StockLocationType.MOBILE_TECHNICIAN,
            StockLocationStatus.ACTIVE,
            otherTechId,
          ],
        );
        createdStockLocationIds.push(serialOtherLocationId);
        const serialNumber = `RCA04-${randomUUID()}`;
        createdSerialNumbers.push(serialNumber);
        await qr.query(
          `INSERT INTO serialized_assets
             (id, tenant_id, inventory_item_id, serial_number, normalized_serial_number,
              current_status, current_location_id, current_responsible_type,
              current_responsible_ref_id)
           VALUES ($1, $2, $3, $4, $5, 'ASSIGNED_TO_TECHNICIAN', $6, 'TECHNICIAN', $7)`,
          [
            randomUUID(),
            tenantId,
            serialItemId,
            serialNumber,
            serialNumber.toUpperCase(),
            serialOtherLocationId,
            otherTechId,
          ],
        );
      }),
    );
  }

  async function seedActiveMobileCustody(responsibleRefId: string): Promise<string> {
    const locationId = randomUUID();
    expect(locationId).not.toBe(responsibleRefId);
    await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        await qr.query(
          `INSERT INTO stock_locations
             (id, tenant_id, code, name, type, status, responsible_ref_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            locationId,
            tenantId,
            `RCA04-${randomUUID().slice(0, 8)}`,
            'Custodia móvil sintética',
            StockLocationType.MOBILE_TECHNICIAN,
            StockLocationStatus.ACTIVE,
            responsibleRefId,
          ],
        );
      }),
    );
    createdStockLocationIds.push(locationId);
    return locationId;
  }

  async function readReceipt(inventoryRequestId: string): Promise<{
    outcome: string;
    reason_code: string | null;
    stock_movement_id: string | null;
  }> {
    return TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        const rows = (await qr.query(
          `SELECT receipt.outcome, receipt.reason_code, receipt.stock_movement_id
             FROM inventory_execution_request_receipts receipt
            WHERE receipt.tenant_id = $1 AND receipt.kind = 'CONSUMPTION'
              AND receipt.request_id = $2`,
          [tenantId, inventoryRequestId],
        )) as Array<{
          outcome: string;
          reason_code: string | null;
          stock_movement_id: string | null;
        }>;
        if (!rows[0]) throw new Error('INVENTORY_RECEIPT_MISSING');
        return rows[0];
      }),
    );
  }

  async function readMovementLines(
    movementId: string,
  ): Promise<
    Array<{ item_id: string; location_id: string; lot_id: string | null; quantity: string }>
  > {
    return TenantContext.run(tenantContext(), () =>
      runInTenantSchema(
        dataSource,
        schemaName,
        async (qr) =>
          (await qr.query(
            `SELECT item_id, location_id, lot_id, quantity::text AS quantity
             FROM stock_movement_lines
            WHERE tenant_id = $1 AND movement_id = $2
            ORDER BY created_at ASC, id ASC`,
            [tenantId, movementId],
          )) as Array<{
            item_id: string;
            location_id: string;
            lot_id: string | null;
            quantity: string;
          }>,
      ),
    );
  }

  async function readLotBalances(
    locationId: string,
    lotIds: string[],
  ): Promise<Array<{ lot_id: string; quantity_on_hand: string }>> {
    return TenantContext.run(tenantContext(), () =>
      runInTenantSchema(
        dataSource,
        schemaName,
        async (qr) =>
          (await qr.query(
            `SELECT lot_id, quantity_on_hand::text AS quantity_on_hand
             FROM stock_balances
            WHERE tenant_id = $1 AND location_id = $2 AND lot_id = ANY($3::uuid[])
            ORDER BY lot_id`,
            [tenantId, locationId, lotIds],
          )) as Array<{ lot_id: string; quantity_on_hand: string }>,
      ),
    );
  }

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        ...((dataSourceOptions.entities ?? []) as unknown as Function[]),
        ExecutionOrderActivity,
        ExecutionOrderItemUsage,
        ExecutionOrderStatusTransition,
        AssetLifecycleEvent,
        AssetLoanAssignment,
        InventoryCategory,
        InventoryItem,
        StockBalance,
        StockLot,
        StockLocation,
        StockMovement,
        StockMovementLine,
        SerializedAsset,
        StockIssueLineSerial,
        InventoryWriteOff,
        PurchaseOrder,
        PurchaseOrderLine,
        PurchaseRequestLine,
      ],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 6, min: 1 },
    });
    await dataSource.initialize();
    const tenants = (await dataSource.query(
      'SELECT id, schema_name FROM public.tenants WHERE slug = $1 LIMIT 1',
      [integrationTenantSlug],
    )) as Array<{ id: string; schema_name: string }>;
    if (!tenants[0]) throw new Error('El tenant de integración no existe en la base desechable.');
    tenantId = tenants[0].id;
    schemaName = tenants[0].schema_name;

    signingKey = randomBytes(32).toString('base64');
    redisPrefix = `rca04${randomUUID().replaceAll('-', '')}`;
    const postgresOptions = dataSourceOptions as PostgresConnectionOptions;
    configValues['DB_HOST'] = postgresOptions.host ?? '127.0.0.1';
    configValues['DB_PORT'] = postgresOptions.port ?? 5433;
    const dbCredentials = resolveMigrationDbCredentials();
    configValues['DB_USER'] = dbCredentials.username;
    configValues['DB_PASSWORD'] = dbCredentials.password;
    configValues['DB_NAME'] = process.env['DB_NAME']!;
    configValues['INTERNAL_QUEUE_SIGNING_KEY'] = signingKey;

    const redisUrl = new URL(redisTestUrl!);
    const connection = {
      host: redisUrl.hostname,
      port: Number(redisUrl.port || 6379),
      db: Number(redisUrl.pathname.slice(1) || 0),
      ...(redisUrl.password ? { password: decodeURIComponent(redisUrl.password) } : {}),
    };
    const queueOptions = { connection, prefix: redisPrefix };
    requestQueue = new Queue(INVENTORY_EXECUTION_REQUESTS_QUEUE, queueOptions);
    eventsQueue = new Queue(OPERATIONS_EXECUTION_EVENTS_QUEUE, queueOptions);
    dlqQueue = new Queue(OPERATIONS_EXECUTION_DLQ, queueOptions);
    await Promise.all([
      requestQueue.waitUntilReady(),
      eventsQueue.waitUntilReady(),
      dlqQueue.waitUntilReady(),
    ]);

    const stockBalance = new StockBalanceService(dataSource);
    const assetLifecycle = new AssetLifecycleService(dataSource);
    const movementQuery = new StockMovementQueryService(dataSource, {} as never);
    const assetLoan = new AssetLoanService(dataSource);
    const serializedAsset = new SerializedAssetService(
      dataSource,
      assetLifecycle,
      movementQuery,
      {} as never,
      assetLoan,
    );
    const domainPublisher = new InventoryDomainEventPublisher(new EventEmitter2());
    const customerSiteLocationResolver = new CustomerSiteLocationResolver();
    const ledger = new StockLedgerService(
      dataSource,
      stockBalance,
      serializedAsset,
      assetLifecycle,
      new InventoryCostingService(),
      assetLoan,
      domainPublisher,
      mobileUnitConfirmationsForTest(),
      {
        findActiveWithManager: customerSiteLocationResolver.findActiveWithManager,
        resolveOrCreateWithManager: async (
          manager: EntityManager,
          currentTenantId: string,
          subscriberId: string,
        ) => {
          const locationId = await customerSiteLocationResolver.resolveOrCreateWithManager(
            manager,
            currentTenantId,
            subscriberId,
          );
          createdStockLocationIds.push(locationId);
          return locationId;
        },
      } as never,
    );
    apiProcessor = new InventoryExecutionRequestProcessor(
      dataSource,
      config,
      ledger,
      eventsQueue,
      dlqQueue,
      requestQueue,
    );

    apiWorker = new Worker(
      INVENTORY_EXECUTION_REQUESTS_QUEUE,
      (job) => apiProcessor.process(job as Job<unknown>),
      queueOptions,
    );
    await apiWorker.waitUntilReady();

    const reliability = new ExecutionOrderReliabilityService({
      getOrThrow: () => 'r-ca04-idempotency-secret',
    } as never);
    tasksService = new ExecutionOrdersService(
      dataSource,
      undefined,
      undefined,
      undefined,
      reliability,
    );
    await seedFixtures();
  });

  afterAll(async () => {
    if (apiWorker) await apiWorker.close();

    if (requestQueue && createdEventIds.length > 0) {
      for (const id of createdEventIds) {
        const job = await requestQueue.getJob(id);
        if (job) await job.remove().catch(() => undefined);
      }
    }
    if (eventsQueue) {
      for (const id of createdResponseJobIds) {
        const job = await eventsQueue.getJob(id);
        if (job) await job.remove().catch(() => undefined);
      }
    }

    if (dataSource?.isInitialized && tenantId && schemaName) {
      await TenantContext.run(tenantContext(), () =>
        runInTenantSchema(dataSource, schemaName, async (qr) => {
          if (createdRequestIds.length > 0) {
            await qr.query(
              `DELETE FROM inventory_execution_request_receipts
                WHERE tenant_id = $1 AND kind = 'CONSUMPTION' AND request_id = ANY($2::uuid[])`,
              [tenantId, createdRequestIds],
            );
            await qr.query(
              'DELETE FROM execution_order_inbox_events WHERE event_id = ANY($1::uuid[])',
              [createdEventIds],
            );
          }
          if (createdReversalRequestIds.length > 0) {
            await qr.query(
              `DELETE FROM inventory_execution_request_receipts
                WHERE tenant_id = $1 AND kind = 'REVERSAL' AND request_id = ANY($2::uuid[])`,
              [tenantId, createdReversalRequestIds],
            );
          }
          if (createdTestMovementIds.length > 0) {
            const movementIds = [...new Set(createdTestMovementIds)];
            await qr.query('DELETE FROM stock_movement_lines WHERE movement_id = ANY($1::uuid[])', [
              movementIds,
            ]);
            await qr.query(
              'DELETE FROM asset_lifecycle_events WHERE stock_movement_id = ANY($1::uuid[])',
              [movementIds],
            );
            await qr.query(
              'DELETE FROM asset_loan_assignments WHERE stock_movement_id = ANY($1::uuid[])',
              [movementIds],
            );
            await qr.query(
              'UPDATE stock_movements SET reversed_by_movement_id = NULL WHERE id = ANY($1::uuid[]) OR reversed_by_movement_id = ANY($1::uuid[])',
              [movementIds],
            );
            await qr.query('DELETE FROM stock_movements WHERE id = ANY($1::uuid[])', [movementIds]);
          }
          if (createdStockLocationIds.length > 0) {
            await qr.query(
              'DELETE FROM stock_balances WHERE tenant_id = $1 AND location_id = ANY($2::uuid[])',
              [tenantId, createdStockLocationIds],
            );
          }
          if (createdLotIds.length > 0) {
            await qr.query('DELETE FROM stock_lots WHERE tenant_id = $1 AND id = ANY($2::uuid[])', [
              tenantId,
              createdLotIds,
            ]);
          }
          if (createdOrderIds.length > 0) {
            await qr.query(
              'DELETE FROM execution_order_item_usage WHERE execution_order_id = ANY($1::uuid[])',
              [createdOrderIds],
            );
            await qr.query(
              'DELETE FROM execution_order_activities WHERE execution_order_id = ANY($1::uuid[])',
              [createdOrderIds],
            );
            await qr.query(
              'DELETE FROM execution_order_status_transitions WHERE execution_order_id = ANY($1::uuid[])',
              [createdOrderIds],
            );
            await qr.query(
              'DELETE FROM execution_order_outbox_events WHERE aggregate_id = ANY($1::uuid[])',
              [createdOrderIds],
            );
            if (createdEventIds.length > 0) {
              await qr.query(
                'DELETE FROM execution_order_outbox_events WHERE event_id = ANY($1::uuid[])',
                [createdEventIds],
              );
            }
            await qr.query(
              'DELETE FROM execution_order_inbox_events WHERE aggregate_id = ANY($1::uuid[])',
              [createdOrderIds],
            );
            if (createdIntentIds.length > 0) {
              await qr.query(
                'DELETE FROM execution_order_audit_intents WHERE intent_id = ANY($1::uuid[])',
                [createdIntentIds],
              );
              await qr.query(
                'DELETE FROM execution_order_idempotency_records WHERE intent_id = ANY($1::uuid[])',
                [createdIntentIds],
              );
            }
            await qr.manager.delete(ExecutionOrder, createdOrderIds);
          }
          if (createdStockLocationIds.length > 0) {
            await qr.query(
              `DELETE FROM stock_issue_lines WHERE issue_id IN (
                 SELECT id FROM stock_issues WHERE source_location_id = ANY($1::uuid[]))`,
              [createdStockLocationIds],
            );
            await qr.query(
              'DELETE FROM stock_issues WHERE tenant_id = $1 AND source_location_id = ANY($2::uuid[])',
              [tenantId, createdStockLocationIds],
            );
            await qr.query(
              'DELETE FROM inventory_write_offs WHERE tenant_id = $1 AND location_id = ANY($2::uuid[])',
              [tenantId, createdStockLocationIds],
            );
          }
          if (createdSerialNumbers.length > 0) {
            await qr.query(
              'DELETE FROM serialized_assets WHERE tenant_id = $1 AND serial_number = ANY($2::varchar[])',
              [tenantId, createdSerialNumbers],
            );
          }
          if (createdStockLocationIds.length > 0) {
            await qr.query(
              'DELETE FROM stock_locations WHERE tenant_id = $1 AND id = ANY($2::uuid[])',
              [tenantId, createdStockLocationIds],
            );
          }
          if (categoryId) {
            await qr.query(
              'DELETE FROM inventory_items WHERE tenant_id = $1 AND category_id = $2',
              [tenantId, categoryId],
            );
            await qr.query('DELETE FROM inventory_categories WHERE tenant_id = $1 AND id = $2', [
              tenantId,
              categoryId,
            ]);
          }
        }),
      );
      await dataSource.destroy();
    }
    // El prefijo es único por corrida: se borra todo lo que dejaron las colas en Redis.
    await Promise.all(
      [requestQueue, eventsQueue, dlqQueue].map((queue) => queue?.obliterate({ force: true })),
    );
    await Promise.all([requestQueue?.close(), eventsQueue?.close(), dlqQueue?.close()]);
  });

  it('SUBSCRIBER_REQUIRED llega al recibo y publica el evento de rechazo sin reintento', async () => {
    const result = await createOrderAndUsage({ itemId: randomUUID() });
    const processing = await runThroughApiQueue(result.inventoryRequestId);
    const { apiAttempts, apiErrorClass, responseEvent } = processing;
    expect(apiErrorClass).toBeNull();
    expect(apiAttempts).toBe(1);
    expect(responseEvent).toMatchObject({
      tenantId,
      envelope: {
        eventType: 'InventoryMovementRejectedV1',
        payload: { reasonCode: 'SUBSCRIBER_REQUIRED' },
      },
    });
    expect(await readReceipt(result.inventoryRequestId)).toMatchObject({
      outcome: 'REJECTED',
      reason_code: 'SUBSCRIBER_REQUIRED',
    });
  });

  it('CUSTODY_INSUFFICIENT llega al recibo y a REJECTED sin reintento', async () => {
    const result = await createOrderAndUsage({
      itemId: activeItemId,
      subscriberId: randomUUID(),
    });
    await seedActiveMobileCustody(result.actor.sub);
    const attempts = await runThroughApiQueue(result.inventoryRequestId);
    expect(attempts).toMatchObject({
      apiAttempts: 1,
      apiErrorClass: null,
      responseEvent: {
        tenantId,
        envelope: {
          eventType: 'InventoryMovementRejectedV1',
          payload: { reasonCode: 'CUSTODY_INSUFFICIENT' },
        },
      },
    });
    expect(await readReceipt(result.inventoryRequestId)).toMatchObject({
      outcome: 'REJECTED',
      reason_code: 'CUSTODY_INSUFFICIENT',
    });
  });

  it('confirma una solicitud consumible repartida entre dos lotes FEFO', async () => {
    const result = await createOrderAndUsage({
      itemId: activeItemId,
      quantity: 3,
      subscriberId: randomUUID(),
    });
    const custody = await seedLottedCustody(result.actor.sub, activeItemId, [
      {
        onHand: 2,
        expiryDate: '2027-01-01',
        createdAt: '2025-01-01T00:00:00.000Z',
      },
      {
        onHand: 2,
        expiryDate: '2028-01-01',
        createdAt: '2025-02-01T00:00:00.000Z',
      },
    ]);

    const processing = await runThroughApiQueue(result.inventoryRequestId);
    expect(processing).toMatchObject({
      apiAttempts: 1,
      apiErrorClass: null,
      responseEvent: {
        tenantId,
        envelope: {
          eventType: 'InventoryMovementConfirmedV1',
        },
      },
    });
    const receipt = await readReceipt(result.inventoryRequestId);
    expect(receipt).toMatchObject({ outcome: 'CONFIRMED', reason_code: null });
    expect(receipt.stock_movement_id).toBeTruthy();
    if (!receipt.stock_movement_id) throw new Error('CONFIRMED_MOVEMENT_ID_MISSING');
    createdTestMovementIds.push(receipt.stock_movement_id);

    const lines = await readMovementLines(receipt.stock_movement_id);
    expect(lines).toHaveLength(4);
    const sourceLines = lines.filter((line) => Number(line.quantity) < 0);
    const destinationLines = lines.filter((line) => Number(line.quantity) > 0);
    expect(sourceLines).toHaveLength(2);
    expect(destinationLines).toHaveLength(2);
    expect(sourceLines.every((line) => line.location_id === custody.locationId)).toBe(true);
    expect(destinationLines.every((line) => line.location_id !== custody.locationId)).toBe(true);
    for (const [index, lotId] of custody.lotIds.entries()) {
      const lotLines = lines.filter((line) => line.lot_id === lotId);
      expect(lotLines.map((line) => Number(line.quantity)).sort((a, b) => a - b)).toEqual(
        index === 0 ? [-2, 2] : [-1, 1],
      );
    }

    const destinationLocationId = destinationLines[0]!.location_id;
    expect(destinationLines.every((line) => line.location_id === destinationLocationId)).toBe(true);
    await expect(readLotBalances(custody.locationId, custody.lotIds)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ lot_id: custody.lotIds[0], quantity_on_hand: '0.00' }),
        expect.objectContaining({ lot_id: custody.lotIds[1], quantity_on_hand: '1.00' }),
      ]),
    );
    await expect(readLotBalances(destinationLocationId, custody.lotIds)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ lot_id: custody.lotIds[0], quantity_on_hand: '2.00' }),
        expect.objectContaining({ lot_id: custody.lotIds[1], quantity_on_hand: '1.00' }),
      ]),
    );
  });

  it('rechaza CUSTODY_INSUFFICIENT cuando la suma disponible de los lotes no alcanza', async () => {
    const result = await createOrderAndUsage({
      itemId: activeItemId,
      quantity: 3,
      subscriberId: randomUUID(),
    });
    await seedLottedCustody(result.actor.sub, activeItemId, [
      {
        onHand: 1,
        expiryDate: '2027-01-01',
        createdAt: '2025-01-01T00:00:00.000Z',
      },
      {
        onHand: 1,
        expiryDate: '2028-01-01',
        createdAt: '2025-02-01T00:00:00.000Z',
      },
    ]);

    const processing = await runThroughApiQueue(result.inventoryRequestId);
    expect(processing).toMatchObject({
      apiAttempts: 1,
      apiErrorClass: null,
      responseEvent: {
        tenantId,
        envelope: {
          eventType: 'InventoryMovementRejectedV1',
          payload: { reasonCode: 'CUSTODY_INSUFFICIENT' },
        },
      },
    });
    expect(await readReceipt(result.inventoryRequestId)).toMatchObject({
      outcome: 'REJECTED',
      reason_code: 'CUSTODY_INSUFFICIENT',
      stock_movement_id: null,
    });
  });

  it('asigna por FEFO el lote a un serial que no tiene lote y no modifica el activo', async () => {
    const technicianId = randomUUID();
    const custody = await seedLottedCustody(technicianId, serialItemId, [
      {
        onHand: 1,
        expiryDate: '2027-01-01',
        createdAt: '2025-01-01T00:00:00.000Z',
      },
      {
        onHand: 1,
        expiryDate: '2028-01-01',
        createdAt: '2025-02-01T00:00:00.000Z',
      },
    ]);
    const asset = await seedSerializedAssetInCustody(
      serialItemId,
      custody.locationId,
      technicianId,
    );
    const result = await createOrderAndUsage({
      itemId: serialItemId,
      serialNumber: asset.serialNumber,
      subscriberId: randomUUID(),
      technicianCustodyId: technicianId,
    });

    const processing = await runThroughApiQueue(result.inventoryRequestId);
    expect(processing.responseEvent?.envelope.eventType).toBe('InventoryMovementConfirmedV1');
    const receipt = await readReceipt(result.inventoryRequestId);
    expect(receipt.outcome).toBe('CONFIRMED');
    if (!receipt.stock_movement_id) throw new Error('CONFIRMED_MOVEMENT_ID_MISSING');
    createdTestMovementIds.push(receipt.stock_movement_id);
    const lines = await readMovementLines(receipt.stock_movement_id);
    expect(lines).toHaveLength(2);
    expect(lines.every((line) => line.lot_id === custody.lotIds[0])).toBe(true);

    const assetRows = (await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, (qr) =>
        qr.query(
          'SELECT lot_id, current_status FROM serialized_assets WHERE tenant_id = $1 AND id = $2',
          [tenantId, asset.id],
        ),
      ),
    )) as Array<{ lot_id: string | null; current_status: string }>;
    expect(assetRows[0]).toMatchObject({ lot_id: null, current_status: 'INSTALLED_COMODATO' });
  });

  it('revierte en Redis y PostgreSQL un movimiento repartido y conserva el lote por línea', async () => {
    const result = await createOrderAndUsage({
      itemId: activeItemId,
      quantity: 3,
      subscriberId: randomUUID(),
    });
    const custody = await seedLottedCustody(result.actor.sub, activeItemId, [
      {
        onHand: 2,
        expiryDate: '2027-01-01',
        createdAt: '2025-01-01T00:00:00.000Z',
      },
      {
        onHand: 2,
        expiryDate: '2028-01-01',
        createdAt: '2025-02-01T00:00:00.000Z',
      },
    ]);
    await runThroughApiQueue(result.inventoryRequestId);
    const receipt = await readReceipt(result.inventoryRequestId);
    if (!receipt.stock_movement_id) throw new Error('CONFIRMED_MOVEMENT_ID_MISSING');
    createdTestMovementIds.push(receipt.stock_movement_id);
    const reversal = signReversal({
      executionOrderId: result.executionOrderId,
      reversalRequestId: randomUUID(),
      inventoryRequestId: result.inventoryRequestId,
      originalStockMovementId: receipt.stock_movement_id,
      technicianCustodyId: result.technicianCustodyId,
      actorUserId: result.actor.sub,
    });
    const reversalResult = await runThroughReversalApiQueue(reversal);
    expect(reversalResult).toMatchObject({
      apiAttempts: 1,
      apiErrorClass: null,
      responseEvent: {
        tenantId,
        envelope: { eventType: 'InventoryReversalConfirmedV1' },
      },
    });
    const reversalReceipt = await readReversalReceipt(reversal.envelope.payload.reversalRequestId);
    expect(reversalReceipt).toMatchObject({
      outcome: 'CONFIRMED',
      original_stock_movement_id: receipt.stock_movement_id,
    });
    if (!reversalReceipt.stock_movement_id) throw new Error('REVERSAL_MOVEMENT_ID_MISSING');
    createdTestMovementIds.push(reversalReceipt.stock_movement_id);

    const originalLines = await readMovementLines(receipt.stock_movement_id);
    const reversalLines = await readMovementLines(reversalReceipt.stock_movement_id);
    expect(reversalLines).toHaveLength(originalLines.length);
    for (const originalLine of originalLines) {
      const matchingReverseLine = reversalLines.find(
        (line) =>
          line.item_id === originalLine.item_id &&
          line.location_id === originalLine.location_id &&
          line.lot_id === originalLine.lot_id &&
          Number(line.quantity) === -Number(originalLine.quantity),
      );
      expect(matchingReverseLine).toBeDefined();
    }

    const custodyBalances = await readLotBalances(custody.locationId, custody.lotIds);
    expect(custodyBalances).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ lot_id: custody.lotIds[0], quantity_on_hand: '2.00' }),
        expect.objectContaining({ lot_id: custody.lotIds[1], quantity_on_hand: '2.00' }),
      ]),
    );
    const destinationLocationId = originalLines.find(
      (line) => Number(line.quantity) > 0,
    )!.location_id;
    expect(await readLotBalances(destinationLocationId, custody.lotIds)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ lot_id: custody.lotIds[0], quantity_on_hand: '0.00' }),
        expect.objectContaining({ lot_id: custody.lotIds[1], quantity_on_hand: '0.00' }),
      ]),
    );
  });

  it('ITEM_INACTIVE llega al recibo y a REJECTED sin reintento', async () => {
    const result = await createOrderAndUsage({
      itemId: inactiveItemId,
      subscriberId: randomUUID(),
    });
    await seedActiveMobileCustody(result.actor.sub);
    const attempts = await runThroughApiQueue(result.inventoryRequestId);
    expect(attempts).toMatchObject({
      apiAttempts: 1,
      apiErrorClass: null,
      responseEvent: {
        tenantId,
        envelope: {
          eventType: 'InventoryMovementRejectedV1',
          payload: { reasonCode: 'ITEM_INACTIVE' },
        },
      },
    });
    expect(await readReceipt(result.inventoryRequestId)).toMatchObject({
      outcome: 'REJECTED',
      reason_code: 'ITEM_INACTIVE',
    });
  });

  it('SERIAL_NOT_IN_CUSTODY llega al recibo y a REJECTED sin reintento', async () => {
    const result = await createOrderAndUsage({
      itemId: serialItemId,
      serialNumber: createdSerialNumbers[0]!,
      subscriberId: randomUUID(),
    });
    await seedActiveMobileCustody(result.actor.sub);
    const attempts = await runThroughApiQueue(result.inventoryRequestId);
    expect(attempts).toMatchObject({
      apiAttempts: 1,
      apiErrorClass: null,
      responseEvent: {
        tenantId,
        envelope: {
          eventType: 'InventoryMovementRejectedV1',
          payload: { reasonCode: 'SERIAL_NOT_IN_CUSTODY' },
        },
      },
    });
    expect(await readReceipt(result.inventoryRequestId)).toMatchObject({
      outcome: 'REJECTED',
      reason_code: 'SERIAL_NOT_IN_CUSTODY',
    });
  });

  it.each([
    ['REVERSAL_ORIGINAL_NOT_FOUND', undefined],
    // El consumo existe, pero quien lo pide nunca respondió por esa unidad (ADR-123 D5).
    ['REVERSAL_ORIGINAL_NOT_FOUND', { seedDestinationBalance: true, stranger: true }],
    ['REVERSAL_CUSTODY_INACTIVE', { custodyStatus: StockLocationStatus.INACTIVE }],
    ['REVERSAL_ASSET_MOVED', { serialized: 'moved' as const }],
    ['REVERSAL_ASSET_MOVED', { serialized: 'reserved' as const }],
    ['REVERSAL_ASSET_MOVED', { serialized: 'write-off' as const }],
    // Material sin serial: ya no hay existencia donde lo dejó el consumo.
    ['REVERSAL_ASSET_MOVED', {}],
    ['REVERSAL_LOAN_MISMATCH', { serialized: 'loan-mismatch' as const }],
  ] as const)(
    '%s atraviesa Redis y persiste la decisión de reverso en PostgreSQL',
    async (reasonCode, seedOptions) => {
      const original = seedOptions
        ? await seedOriginalMovement(seedOptions)
        : {
            executionOrderId: randomUUID(),
            inventoryRequestId: randomUUID(),
            originalStockMovementId: randomUUID(),
            technicianCustodyId: randomUUID(),
            actorUserId: randomUUID(),
          };
      const request = signReversal({
        ...original,
        ...(seedOptions && 'stranger' in seedOptions ? { technicianCustodyId: randomUUID() } : {}),
        reversalRequestId: randomUUID(),
      });
      const result = await runThroughReversalApiQueue(request);

      expect(result).toMatchObject({
        apiAttempts: 1,
        apiErrorClass: null,
        responseEvent: {
          tenantId,
          envelope: {
            eventType: 'InventoryReversalRejectedV1',
            payload: { reasonCode },
          },
        },
      });
      expect(await readReversalReceipt(request.envelope.payload.reversalRequestId)).toMatchObject({
        kind: 'REVERSAL',
        outcome: 'REJECTED',
        reason_code: reasonCode,
        stock_movement_id: null,
        original_stock_movement_id: original.originalStockMovementId,
      });
    },
  );

  it('serializa dos reversos simultáneos del mismo movimiento en PostgreSQL', async () => {
    const original = await seedOriginalMovement({ seedDestinationBalance: true });
    const requests = [
      signReversal({ ...original, reversalRequestId: randomUUID() }),
      signReversal({ ...original, reversalRequestId: randomUUID() }),
    ] as const;
    const results = await Promise.all(
      requests.map((request) => runThroughReversalApiQueue(request)),
    );
    expect(results.every((result) => result.apiErrorClass === null)).toBe(true);
    expect(results.map((result) => result.apiAttempts)).toEqual([1, 1]);

    const receipts = await Promise.all(
      requests.map((request) => readReversalReceipt(request.envelope.payload.reversalRequestId)),
    );
    expect(receipts.map((receipt) => receipt.outcome).sort()).toEqual(['CONFIRMED', 'REJECTED']);
    const confirmed = receipts.find((receipt) => receipt.outcome === 'CONFIRMED')!;
    const rejected = receipts.find((receipt) => receipt.outcome === 'REJECTED')!;
    expect(confirmed.stock_movement_id).toBeTruthy();
    expect(confirmed.original_stock_movement_id).toBe(original.originalStockMovementId);
    expect(rejected.reason_code).toBe('REVERSAL_ASSET_MOVED');
    if (confirmed.stock_movement_id) createdTestMovementIds.push(confirmed.stock_movement_id);

    for (const result of results) {
      expect(result.responseEvent?.envelope.eventType).toMatch(
        /^InventoryReversal(Confirmed|Rejected)V1$/u,
      );
    }
    const reversalCount = await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        const rows = (await qr.query(
          `SELECT COUNT(*)::int AS total FROM stock_movements
            WHERE tenant_id = $1 AND origin = $2 AND origin_ref_id = $3`,
          [
            tenantId,
            StockMovementOrigin.EXECUTION_ORDER_REVERSAL,
            original.originalStockMovementId,
          ],
        )) as Array<{ total: number }>;
        return rows[0]?.total ?? 0;
      }),
    );
    expect(reversalCount).toBe(1);
  });
});
