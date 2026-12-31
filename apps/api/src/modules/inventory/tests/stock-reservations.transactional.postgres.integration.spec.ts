/**
 * EV-1 — Smoke transaccional real (PostgreSQL) para reservas efectivas Fase 03B.
 *
 * Prueba el invariante y el ciclo create → transfer 400 → dispatch/cancel
 * contra EntityManager/TypeORM reales (no mocks).
 *
 * Ejecutar:
 *   IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/api test:integration -- --runTestsByPath src/modules/inventory/tests/stock-reservations.transactional.postgres.integration.spec.ts
 *
 * Sin IWANA_DB_INTEGRATION_AVAILABLE=true la suite se omite.
 */
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  InventoryCategory,
  InventoryItem,
  StockBalance,
  StockIssue,
  StockIssueLine,
  StockIssueLineSerial,
  StockLocation,
  StockMovement,
  StockMovementLine,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import { StockBalanceCondition, StockIssueType, UserRole } from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { StockBalanceService } from '../services/stock-balance.service';
import { StockIssueService } from '../services/stock-issue.service';
import { SerializedGroupValidator } from '../services/serialized-group.validator';
import { StockLedgerService } from '../services/stock-ledger.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { buildStockBalanceLocationLockKey } from '../services/stock-balance.service';
import { acquireTransactionAdvisoryLock } from '../services/inventory-postgres.util';
import { holdWhile } from './support/hold-while';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';

function loadWorkspaceEnv(): void {
  if (process.env.DB_HOST && process.env.DB_PASSWORD) {
    return;
  }

  const candidates = [
    resolve(process.cwd(), '.env'),
    resolve(process.cwd(), '../../.env'),
    resolve(__dirname, '../../../../../../.env'),
    resolve(__dirname, '../../../../../../../.env'),
  ];

  for (const envPath of candidates) {
    if (!existsSync(envPath)) {
      continue;
    }
    const content = readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) {
        continue;
      }
      const eq = line.indexOf('=');
      if (eq <= 0) {
        continue;
      }
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
    break;
  }
}

loadWorkspaceEnv();

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';
const syntheticTenantId = randomUUID();
const syntheticTenantSlug = `ev1-reservations-${syntheticTenantId.slice(0, 8)}`;
const syntheticSchemaName = ephemeralSchemaName('tenant_ev1_reservations_');

const actor: JwtPayload = {
  sub: '00000000-0000-4000-8000-0000000000e1',
  email: 'ev1-reservations@example.test',
  role: UserRole.ADMIN,
  tenantId: syntheticTenantId,
  schemaName: syntheticSchemaName,
  jti: 'jti-ev1-reservations',
  type: 'tenant',
};

(enabled ? describe : describe.skip)('EV-1 reservas transaccionales (DB real)', () => {
  let dataSource: DataSource;
  let tenantId: string;
  let schemaName: string;
  let schemaReady = false;
  let balanceService: StockBalanceService;
  let issueService: StockIssueService;
  let ledgerService: StockLedgerService;

  let mainLocationId: string;
  let otherWarehouseId: string;
  let itemId: string;
  let createdIssueIds: string[] = [];

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        InventoryCategory,
        InventoryItem,
        StockBalance,
        StockIssue,
        StockIssueLine,
        StockIssueLineSerial,
        StockLocation,
        StockMovement,
        StockMovementLine,
      ],
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();
    tenantId = syntheticTenantId;
    schemaName = syntheticSchemaName;
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [
        tenantId,
        'EV1 reservations synthetic',
        syntheticTenantSlug,
        schemaName,
        'ev1-reservations@example.invalid',
      ],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, syntheticTenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    schemaReady = true;
    actor.tenantId = tenantId;
    actor.schemaName = schemaName;

    balanceService = new StockBalanceService(dataSource);
    ledgerService = new StockLedgerService(
      dataSource,
      balanceService,
      {
        resolveForMovementWithManager: jest.fn(),
        transitionAssetWithManager: jest.fn(),
      } as never,
      { recordWithManager: jest.fn() } as never,
      {
        resolveSealedUnitCostWithManager: jest.fn().mockResolvedValue(null),
        resolveUnitCostContextWithManager: jest
          .fn()
          .mockResolvedValue({ sealedUnitCost: null, baseUnitCostScale: 2 }),
      } as never,
      { openLoanWithManager: jest.fn(), closeOpenLoanWithManager: jest.fn() } as never,
      {
        captureItemSnapshots: jest.fn().mockResolvedValue(new Map()),
        publishAfterCommittedMovement: jest.fn(),
      } as never,
      mobileUnitConfirmationsForTest(),
    );
    issueService = new StockIssueService(
      dataSource,
      ledgerService,
      balanceService,
      {
        captureItemSnapshots: jest.fn().mockResolvedValue(new Map()),
        publishAfterCommittedMovement: jest.fn(),
        emitIssueCreated: jest.fn(),
        emitIssueUpdated: jest.fn(),
        emitIssueCancelled: jest.fn(),
      } as never,
      new SerializedGroupValidator(),
    );

    await runInTenantSchema(dataSource, schemaName, async (qr) => {
      const categoryRows = (await qr.query(
        `INSERT INTO inventory_categories (tenant_id, code, code_prefix, name, status, sort_order)
         VALUES ($1, 'EV1-CAT', 'EV1', 'EV1 categoría sintética', 'ACTIVE', 0)
         RETURNING id::text AS id`,
        [tenantId],
      )) as Array<{ id: string }>;
      const itemRows = (await qr.query(
        `INSERT INTO inventory_items (
           tenant_id, sku, name, item_kind, category, category_id,
           tracking_mode, unit_of_measure, status, purchasable
         ) VALUES ($1, 'EV1-RES-001', 'EV1 item sintético', 'STOCK', 'CPE', $2,
                   'CONSUMABLE', 'UNIT', 'ACTIVE', false)
         RETURNING id::text AS id`,
        [tenantId, categoryRows[0]!.id],
      )) as Array<{ id: string }>;
      itemId = itemRows[0]!.id;

      const mainRows = (await qr.query(
        `INSERT INTO stock_locations (
           tenant_id, code, name, type, status, responsible_ref_id, max_capacity
         ) VALUES ($1, 'EV1-MAIN', 'EV1 bodega principal', 'MAIN_WAREHOUSE', 'ACTIVE', NULL, NULL)
         RETURNING id::text AS id`,
        [tenantId],
      )) as Array<{ id: string }>;
      mainLocationId = mainRows[0]!.id;
      const otherRows = (await qr.query(
        `INSERT INTO stock_locations (
           tenant_id, code, name, type, status, responsible_ref_id, max_capacity
         ) VALUES ($1, 'EV1-BOD', 'EV1 bodega secundaria', 'OFFICE_STOCK', 'ACTIVE', NULL, NULL)
         RETURNING id::text AS id`,
        [tenantId],
      )) as Array<{ id: string }>;
      otherWarehouseId = otherRows[0]!.id;

      await qr.query(
        `INSERT INTO stock_balances (
           tenant_id, item_id, location_id, lot_id, condition,
           quantity_on_hand, quantity_reserved
         ) VALUES ($1, $2, $3, NULL, 'NEW', 20.00, 0.00)
         ON CONFLICT DO NOTHING`,
        [tenantId, itemId, mainLocationId],
      );

      await qr.query(
        `UPDATE stock_balances
         SET quantity_on_hand = GREATEST(quantity_on_hand, 20.00),
             quantity_reserved = 0.00
         WHERE tenant_id = $1
           AND item_id = $2
           AND location_id = $3
           AND lot_id IS NULL
           AND condition = 'NEW'`,
        [tenantId, itemId, mainLocationId],
      );
    });
  }, 60_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) {
      return;
    }

    if (schemaReady)
      await TenantContext.run(
        { tenantId, schemaName, tenantSlug: syntheticTenantSlug },
        async () => {
          for (const issueId of createdIssueIds) {
            try {
              await issueService.cancel(issueId, actor);
            } catch {
              // ya terminal o inexistente
            }
          }
        },
      );

    if (schemaReady)
      await runInTenantSchema(dataSource, schemaName, async (qr) => {
        if (createdIssueIds.length > 0) {
          await qr.query(`DELETE FROM stock_issue_lines WHERE issue_id = ANY($1::uuid[])`, [
            createdIssueIds,
          ]);
          await qr.query(`DELETE FROM stock_issues WHERE id = ANY($1::uuid[])`, [createdIssueIds]);
        }

        await qr.query(
          `UPDATE stock_balances
         SET quantity_reserved = 0.00
         WHERE tenant_id = $1 AND item_id = $2 AND location_id = $3 AND lot_id IS NULL`,
          [tenantId, itemId, mainLocationId],
        );
      });

    await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);

    await dataSource.destroy();
  }, 60_000);

  async function readAvailability() {
    return runInTenantSchema(dataSource, schemaName, async (qr) =>
      balanceService.getAvailabilityWithManager(qr.manager, tenantId, {
        itemId,
        locationId: mainLocationId,
        lotId: null,
        condition: StockBalanceCondition.NEW,
      }),
    );
  }

  it('reserva al crear; transferencia sobre comprometido falla; cancel libera; despacho libera y descuenta', async () => {
    await TenantContext.run({ tenantId, schemaName, tenantSlug: syntheticTenantSlug }, async () => {
      const before = await readAvailability();
      expect(before.onHand).toBeGreaterThanOrEqual(10);
      expect(before.reserved).toBe(0);

      const issueA = await issueService.create(
        {
          type: StockIssueType.SALE_DISPATCH,
          sourceLocationId: mainLocationId,
          originRefId: '00000000-0000-4000-8000-0000000000c1',
          lines: [
            {
              itemId,
              requestedQty: 5,
              condition: StockBalanceCondition.NEW,
            },
          ],
        },
        actor,
      );
      createdIssueIds.push(issueA.id);

      const afterCreate = await readAvailability();
      expect(afterCreate.onHand).toBe(before.onHand);
      expect(afterCreate.reserved).toBe(5);
      expect(afterCreate.available).toBe(before.onHand - 5);

      await expect(
        ledgerService.transfer(
          {
            itemId,
            sourceLocationId: mainLocationId,
            destinationLocationId: otherWarehouseId,
            quantity: before.onHand,
            condition: StockBalanceCondition.NEW,
            handoffReference: 'EV1-ACTA-OVERSELL',
          },
          actor,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        ledgerService.transfer(
          {
            itemId,
            sourceLocationId: mainLocationId,
            destinationLocationId: otherWarehouseId,
            quantity: before.onHand,
            condition: StockBalanceCondition.NEW,
            handoffReference: 'EV1-ACTA-OVERSELL',
          },
          actor,
        ),
      ).rejects.toThrow(/reservados|disponible suficiente/);

      const stillReserved = await readAvailability();
      expect(stillReserved.reserved).toBe(5);
      expect(stillReserved.onHand).toBe(before.onHand);

      const issueB = await issueService.create(
        {
          type: StockIssueType.SALE_DISPATCH,
          sourceLocationId: mainLocationId,
          originRefId: '00000000-0000-4000-8000-0000000000c2',
          lines: [
            {
              itemId,
              requestedQty: 2,
              condition: StockBalanceCondition.NEW,
            },
          ],
        },
        actor,
      );
      createdIssueIds.push(issueB.id);

      const afterSecond = await readAvailability();
      expect(afterSecond.reserved).toBe(7);

      await issueService.cancel(issueB.id, actor);
      createdIssueIds = createdIssueIds.filter((id) => id !== issueB.id);

      const afterCancel = await readAvailability();
      expect(afterCancel.reserved).toBe(5);
      expect(afterCancel.onHand).toBe(before.onHand);

      const dispatched = await issueService.dispatch(
        issueA.id,
        {
          handoffMethod: 'ACTA',
          handoffNotes: 'EV1 despacho',
          handoffAttachments: [],
        },
        actor,
      );
      createdIssueIds = createdIssueIds.filter((id) => id !== issueA.id);

      expect(dispatched.stockMovementId).toBeTruthy();

      const afterDispatch = await readAvailability();
      expect(afterDispatch.reserved).toBe(0);
      expect(afterDispatch.onHand).toBe(before.onHand - 5);
    });
  }, 120_000);

  it('rechaza applyDelta que dejaría existencia bajo lo reservado (invariante real)', async () => {
    await TenantContext.run({ tenantId, schemaName, tenantSlug: syntheticTenantSlug }, async () => {
      const issue = await issueService.create(
        {
          type: StockIssueType.SALE_DISPATCH,
          sourceLocationId: mainLocationId,
          originRefId: '00000000-0000-4000-8000-0000000000c3',
          lines: [
            {
              itemId,
              requestedQty: 4,
              condition: StockBalanceCondition.NEW,
            },
          ],
        },
        actor,
      );
      createdIssueIds.push(issue.id);

      const availability = await readAvailability();
      expect(availability.reserved).toBeGreaterThanOrEqual(4);

      await expect(
        runInTenantSchema(dataSource, schemaName, async (qr) =>
          balanceService.applyDeltaWithManager(qr.manager, {
            tenantId,
            itemId,
            locationId: mainLocationId,
            lotId: null,
            condition: StockBalanceCondition.NEW,
            delta: -(availability.onHand - availability.reserved + 1),
            reservedDelta: 0,
          }),
        ),
      ).rejects.toThrow(/reservado|existencia/);

      await issueService.cancel(issue.id, actor);
      createdIssueIds = createdIssueIds.filter((id) => id !== issue.id);
    });
  }, 120_000);

  it('dos reservas concurrentes sobre la misma tupla no sobre-reservan (advisory lock)', async () => {
    await TenantContext.run({ tenantId, schemaName, tenantSlug: syntheticTenantSlug }, async () => {
      const before = await readAvailability();
      expect(before.reserved).toBe(0);

      // Ambas transacciones se abren en paralelo contra la misma tupla.
      // Sin el advisory lock, la segunda pisaría la lectura de la primera (lost update)
      // y el reservado final sería 3 en vez de 6.
      const reserveThree = async () =>
        // runInTenantSchema abre su propio QueryRunner + transacción,
        // por lo que cada llamada corre sobre una conexión distinta (concurrencia real).
        runInTenantSchema(dataSource, schemaName, async (qr) =>
          balanceService.applyDeltaWithManager(qr.manager, {
            tenantId,
            itemId,
            locationId: mainLocationId,
            lotId: null,
            condition: StockBalanceCondition.NEW,
            delta: 0,
            reservedDelta: 3,
          }),
        );

      const results = await Promise.allSettled([reserveThree(), reserveThree()]);
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(rejected).toHaveLength(0);

      const after = await readAvailability();
      expect(after.onHand).toBe(before.onHand);
      expect(after.reserved).toBe(6);
      expect(after.available).toBe(before.onHand - 6);

      await runInTenantSchema(dataSource, schemaName, async (qr) => {
        await qr.query(
          `UPDATE stock_balances
           SET quantity_reserved = 0.00
           WHERE tenant_id = $1
             AND item_id = $2
             AND location_id = $3
             AND lot_id IS NULL
             AND condition = 'NEW'`,
          [tenantId, itemId, mainLocationId],
        );
      });
    });
  }, 120_000);

  describe('dos acciones a la vez sobre la misma salida', () => {
    const cancel = (id: string) => () => issueService.cancel(id, actor);
    const dispatch = (id: string) => () =>
      issueService.dispatch(id, { handoffMethod: 'ACTA', handoffAttachments: [] }, actor);
    const edit = (id: string) => () =>
      issueService.update(
        id,
        { lines: [{ itemId, requestedQty: 3, condition: StockBalanceCondition.NEW }] },
        actor,
      );

    /** Reserva de otra salida: sin ella, liberar dos veces chocaría con el tope en cero. */
    const OTHER_RESERVED = 5;

    async function createIssue(requestedQty: number): Promise<string> {
      const issue = await issueService.create(
        {
          type: StockIssueType.SALE_DISPATCH,
          sourceLocationId: mainLocationId,
          originRefId: randomUUID(),
          lines: [{ itemId, requestedQty, condition: StockBalanceCondition.NEW }],
        },
        actor,
      );
      createdIssueIds.push(issue.id);
      return issue.id;
    }

    it.each([
      { name: 'cancelar y cancelar', first: cancel, second: cancel, reserved: 0, moved: 0 },
      { name: 'despachar y cancelar', first: dispatch, second: cancel, reserved: 0, moved: 2 },
      { name: 'cancelar y despachar', first: cancel, second: dispatch, reserved: 0, moved: 0 },
      { name: 'despachar y editar', first: dispatch, second: edit, reserved: 0, moved: 2 },
      { name: 'cancelar y editar', first: cancel, second: edit, reserved: 0, moved: 0 },
    ])(
      '$name: la segunda se rechaza y la reserva se libera una vez',
      async ({ first, second, reserved, moved }) => {
        await TenantContext.run(
          { tenantId, schemaName, tenantSlug: syntheticTenantSlug },
          async () => {
            const otherId = await createIssue(OTHER_RESERVED);
            const id = await createIssue(2);
            const before = await readAvailability();

            const results = await holdWhile(
              dataSource,
              schemaName,
              (manager) =>
                acquireTransactionAdvisoryLock(
                  manager,
                  buildStockBalanceLocationLockKey({
                    tenantId,
                    itemId,
                    locationId: mainLocationId,
                    condition: StockBalanceCondition.NEW,
                  }),
                ),
              [first(id), second(id)],
            );
            const after = await readAvailability();
            await issueService.cancel(otherId, actor);

            expect(after).toMatchObject({
              onHand: before.onHand - moved,
              reserved: OTHER_RESERVED + reserved,
            });
            expect(results).toEqual([
              expect.objectContaining({ status: 'fulfilled' }),
              { status: 'rejected', reason: expect.any(BadRequestException) },
            ]);
          },
        );
      },
    );

    it('editar y cancelar: la cancelación libera lo que dejó la edición', async () => {
      await TenantContext.run(
        { tenantId, schemaName, tenantSlug: syntheticTenantSlug },
        async () => {
          const otherId = await createIssue(OTHER_RESERVED);
          const id = await createIssue(2);

          const results = await holdWhile(
            dataSource,
            schemaName,
            (manager) =>
              acquireTransactionAdvisoryLock(
                manager,
                buildStockBalanceLocationLockKey({
                  tenantId,
                  itemId,
                  locationId: mainLocationId,
                  condition: StockBalanceCondition.NEW,
                }),
              ),
            [edit(id), cancel(id)],
          );
          const after = await readAvailability();
          await issueService.cancel(otherId, actor);

          expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
          expect(after.reserved).toBe(OTHER_RESERVED);
        },
      );
    });

    it('dos salidas con los mismos productos en otro orden no se bloquean entre sí', async () => {
      await TenantContext.run(
        { tenantId, schemaName, tenantSlug: syntheticTenantSlug },
        async () => {
          const secondItemId = randomUUID();
          await runInTenantSchema(dataSource, schemaName, async ({ manager }) => {
            await manager.query(
              `INSERT INTO inventory_items (id, tenant_id, sku, name, item_kind, category, category_id,
                                            tracking_mode, unit_of_measure, status, purchasable)
               SELECT $1, tenant_id, 'EV1-RES-002', name, item_kind, category, category_id,
                      tracking_mode, unit_of_measure, status, purchasable
                 FROM inventory_items WHERE id = $2`,
              [secondItemId, itemId],
            );
            await manager.insert(StockBalance, {
              tenantId,
              itemId: secondItemId,
              locationId: mainLocationId,
              quantityOnHand: '10.00',
            });
          });
          const issueOf = async (...itemIds: string[]) => {
            const issue = await issueService.create(
              {
                type: StockIssueType.SALE_DISPATCH,
                sourceLocationId: mainLocationId,
                originRefId: randomUUID(),
                lines: itemIds.map((id) => ({
                  itemId: id,
                  requestedQty: 1,
                  condition: StockBalanceCondition.NEW,
                })),
              },
              actor,
            );
            return issue.id;
          };
          const ids = [await issueOf(itemId, secondItemId), await issueOf(secondItemId, itemId)];

          const results = await holdWhile(
            dataSource,
            schemaName,
            (manager) =>
              acquireTransactionAdvisoryLock(
                manager,
                buildStockBalanceLocationLockKey({
                  tenantId,
                  itemId,
                  locationId: mainLocationId,
                  condition: StockBalanceCondition.NEW,
                }),
              ),
            ids.map((id) => cancel(id)),
          );

          expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
          expect((await readAvailability()).reserved).toBe(0);
        },
      );
    });
  });

  describe('nota del movimiento al despachar', () => {
    const REASON = 'Uso en taller';
    const notesOf = async (movementId: string) =>
      runInTenantSchema(
        dataSource,
        schemaName,
        async ({ manager }) =>
          (await manager.findOneByOrFail(StockMovement, { id: movementId, tenantId })).notes,
      );
    const dispatchNew = async (
      extra: Partial<Parameters<StockIssueService['create']>[0]> & { type: StockIssueType },
      handoffNotes?: string,
    ) => {
      const { id } = await issueService.create(
        {
          sourceLocationId: mainLocationId,
          lines: [{ itemId, requestedQty: 1, condition: StockBalanceCondition.NEW }],
          ...extra,
        },
        actor,
      );
      createdIssueIds.push(id);
      const send = () =>
        issueService.dispatch(
          id,
          { handoffMethod: 'ACTA', handoffNotes, handoffAttachments: [] },
          actor,
        );
      return { id, send, movementId: (await send()).stockMovementId };
    };
    const internal = {
      type: StockIssueType.INTERNAL_CONSUMPTION,
      costCenter: 'Taller',
      reason: REASON,
    };
    const run = (work: () => Promise<void>) =>
      TenantContext.run({ tenantId, schemaName, tenantSlug: syntheticTenantSlug }, work);

    const technicianLocationId = randomUUID();
    const toTechnician = {
      type: StockIssueType.TECHNICIAN_CUSTODY,
      destinationLocationId: technicianLocationId,
    };

    beforeAll(() =>
      runInTenantSchema(dataSource, schemaName, async ({ manager }) => {
        await manager.query(
          `INSERT INTO stock_locations (id, tenant_id, code, name, type, status, responsible_ref_id)
           VALUES ($1, $2, 'EV1-TEC', 'EV1 técnico', 'MOBILE_TECHNICIAN', 'ACTIVE', $3)`,
          [technicianLocationId, tenantId, randomUUID()],
        );
        await manager.update(
          StockBalance,
          { tenantId, itemId, locationId: mainLocationId },
          { quantityOnHand: '20.00', quantityReserved: '0.00' },
        );
      }),
    );

    it('el consumo interno lleva el motivo y, si las hay, las notas de entrega', () =>
      run(async () => {
        expect(await notesOf((await dispatchNew(internal)).movementId)).toBe(REASON);
        expect(await notesOf((await dispatchNew(internal, 'Recibe el jefe')).movementId)).toBe(
          `${REASON} | Recibe el jefe`,
        );
      }));

    it('la venta, la entrega a técnico y el traslado llevan solo las notas de entrega, nunca el código de la forma', () =>
      run(async () => {
        const others = [
          { type: StockIssueType.SALE_DISPATCH, originRefId: randomUUID() },
          toTechnician,
          {
            type: StockIssueType.OFFICE_REPLENISHMENT,
            destinationLocationId: otherWarehouseId,
          },
        ];
        for (const extra of others) {
          expect(await notesOf((await dispatchNew(extra)).movementId)).toBeNull();
          expect(await notesOf((await dispatchNew(extra, 'Entregado')).movementId)).toBe(
            'Entregado',
          );
        }
      }));

    it.each([
      ['consumo interno', 'ACTA', internal],
      ['entrega a técnico', 'ACTA', toTechnician],
      ['entrega a técnico', 'Acta: ACTA', toTechnician],
    ])(
      'repetir un despacho anterior (%s, nota «%s») devuelve el mismo movimiento sin descontar',
      (_name, legacyNotes, extra) =>
        run(async () => {
          const { send, movementId } = await dispatchNew(extra);
          await runInTenantSchema(dataSource, schemaName, ({ manager }) =>
            manager.update(StockMovement, { id: movementId, tenantId }, { notes: legacyNotes }),
          );
          const { onHand } = await readAvailability();

          expect((await send()).stockMovementId).toBe(movementId);
          expect((await readAvailability()).onHand).toBe(onHand);
        }),
    );

    it('el detalle trae el centro de costo y el motivo', () =>
      run(async () => {
        const { id } = await dispatchNew(internal);
        expect(await issueService.getById(id)).toMatchObject({
          costCenter: 'Taller',
          reason: REASON,
        });
      }));
  });
});
