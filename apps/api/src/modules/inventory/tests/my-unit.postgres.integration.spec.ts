/**
 * Confirmaciones de entrega, «Mi unidad» y bloqueos de unidades móviles (ADR-123, B2) por HTTP y
 * contra PostgreSQL real. Apoyos, ausencias y relevos se insertan: sus rutas llegan en B3.
 *
 * Ejecutar (la base debe ser desechable), desde apps/api:
 *   DB_NAME=test pnpm exec jest --config jest.integration.config.js --runInBand src/modules/inventory/tests/my-unit.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { AssetLoanAssignment, StockBalance } from '@iwana/db';
import {
  ExecutionOrderItemAction,
  InventoryDisposition,
  StockBalanceCondition,
  UserRole,
} from '@iwana/shared';
import { buildInventoryItemCostingLockKey } from '../services/inventory-costing.service';
import { UNIT_ENTRY_RULES } from '../services/mobile-unit-confirmation.service';
import { buildStockBalanceLocationLockKey } from '../services/stock-balance.service';
import { HARNESS_TIMEZONE, createMobileUnitsHarness } from './helpers/mobile-units-harness.fixture';
import { holdWhile } from './support/hold-while';

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: HARNESS_TIMEZONE });
const enabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';

interface Unit {
  id: string;
  lead: string;
  assistant: string;
}

it('todo origen de movimiento está clasificado', () => {
  expect(UNIT_ENTRY_RULES).toEqual({
    TRANSFER: 'CONFIRM',
    PURCHASE_RECEIPT: 'CONFIRM',
    COUNTER_PURCHASE: 'CONFIRM',
    EXECUTION_ORDER: 'SHOW',
    ADJUSTMENT: 'SHOW',
    REFURBISH: 'SHOW',
    EXECUTION_ORDER_REVERSAL: 'IF_TEAM_CHANGED',
    RETURN: 'REJECT',
    SALE: 'REJECT',
    INTERNAL_CONSUMPTION: 'REJECT',
    WRITE_OFF: 'REJECT',
  });
});

(enabled ? describe : describe.skip)('confirmaciones de unidades móviles (DB real)', () => {
  const harness = createMobileUnitsHarness('my_unit');
  const { tenantId, sql, one, user, item, balance, asset, as, asAdmin, createUnit } = harness;
  let admin: string;
  let warehouse: string;

  const technician = (id: string) => as(id, UserRole.TECHNICIAN);

  async function unit(body: object = {}): Promise<Unit> {
    const lead = await user(UserRole.TECHNICIAN);
    const assistant = await user(UserRole.TECHNICIAN);
    const { id } = await createUnit({ leadUserId: lead, assistantUserIds: [assistant], ...body });
    return { id, lead, assistant };
  }
  async function stocked(locationId: string, quantity = 10): Promise<string> {
    const itemId = await item('CONSUMABLE');
    await balance(itemId, locationId, quantity);
    return itemId;
  }
  const transferTo = (destinationLocationId: string, body: object) =>
    asAdmin().post('transfers', {
      sourceLocationId: warehouse,
      destinationLocationId,
      quantity: 1,
      handoffReference: 'ACTA',
      ...body,
    });
  /** Entrega un producto nuevo y devuelve su movimiento. */
  async function deliver(unitId: string, quantity = 2): Promise<{ itemId: string; id: string }> {
    const itemId = await stocked(warehouse);
    const { body } = await transferTo(unitId, { itemId, quantity }).expect(201);
    return { itemId, id: body.movement.id };
  }
  const confirmationsOf = (movementId: string) =>
    sql<{ user_id: string; status: string }>(
      `SELECT user_id, status FROM mobile_unit_confirmations
        WHERE movement_id = $1 AND subject = 'DELIVERY' ORDER BY created_at, id`,
      [movementId],
    );
  const pending = (...ids: string[]) =>
    expect.arrayContaining(ids.map((user_id) => ({ user_id, status: 'PENDING' })));
  const confirmationId = (movementId: string, userId: string) =>
    one(`SELECT id FROM mobile_unit_confirmations WHERE movement_id = $1 AND user_id = $2`, [
      movementId,
      userId,
    ]);
  const events = (id: string) =>
    sql(
      `SELECT actor_user_id, action, note, session_jti FROM mobile_unit_confirmation_events
        WHERE confirmation_id = $1 ORDER BY occurred_at`,
      [id],
    );
  const away = (userId: string, home: string | null, host: string | null = null) =>
    one(
      `INSERT INTO mobile_unit_absences
         (tenant_id, user_id, kind, home_location_id, host_location_id, started_by_user_id, expected_return_on)
       VALUES ($1, $2, $3, $4, $5, $6, CURRENT_DATE) RETURNING id`,
      [tenantId, userId, host ? 'SUPPORT' : 'AWAY', home, host, admin],
    );
  const openHandover = (unitId: string) =>
    one(
      `INSERT INTO mobile_unit_handovers (tenant_id, location_id, next_lead_user_id, opened_by_user_id)
       VALUES ($1, $2, $3, $3) RETURNING id`,
      [tenantId, unitId, admin],
    );
  const deactivate = (userId: string) =>
    sql(`UPDATE users SET status = 'INACTIVE' WHERE id = $1`, [userId]);
  /** Lo que hará el relevo de B3: cierra una vigencia y abre otra, con el responsable a la par. */
  async function replaceLead(unitId: string, next: string): Promise<void> {
    await harness.inSchema(async (qr) => {
      await qr.query(
        `UPDATE mobile_unit_members SET ended_at = clock_timestamp(), closed_by_user_id = $2
          WHERE location_id = $1 AND role = 'LEAD' AND ended_at IS NULL`,
        [unitId, admin],
      );
      await qr.query(
        `INSERT INTO mobile_unit_members (tenant_id, location_id, user_id, role, opened_by_user_id)
         VALUES ($1, $2, $3, 'LEAD', $4)`,
        [tenantId, unitId, next, admin],
      );
      await qr.query('UPDATE stock_locations SET responsible_ref_id = $2 WHERE id = $1', [
        unitId,
        next,
      ]);
    });
  }
  const actor = () => ({ sub: admin }) as never;
  const consume = (unitId: string, technicianId: string, body: object) =>
    harness.inTenant(() =>
      harness.services.ledger.recordExecutionOrderMovementForInventoryRequest(
        {
          executionOrderId: randomUUID(),
          technicianCustodyId: technicianId,
          quantity: 1,
          action: ExecutionOrderItemAction.INSTALL,
          finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
          subscriberId: randomUUID(),
          ...body,
        } as never,
        { sub: technicianId },
        unitId,
        async () => undefined,
      ),
    );
  const reverse = (
    movement: { id: string; originRefId: string | null },
    technicianCustodyId: string,
  ) =>
    harness.inTenant(() =>
      harness.services.ledger.reverseExecutionOrderMovementForInventoryRequest(
        {
          executionOrderId: movement.originRefId!,
          reversalRequestId: randomUUID(),
          originalStockMovementId: movement.id,
          technicianCustodyId,
        },
        { sub: technicianCustodyId },
        async () => undefined,
      ),
    );
  const buy = (destinationLocationId: string, line: object) =>
    asAdmin().post('counter-purchases', {
      partyRefId: randomUUID(),
      invoiceNumber: `FAC-${harness.nextSequence()}`,
      destinationLocationId,
      lines: [{ quantityReceived: 1, unitCost: 1000, ...line }],
    });
  async function receive(destinationLocationId: string, itemId: string, line: object = {}) {
    const orderId = await one(
      `INSERT INTO purchase_orders (tenant_id, order_number, party_ref_id, status)
       VALUES ($1, $2, $3, 'APPROVED') RETURNING id`,
      [tenantId, `OC-${harness.nextSequence()}`, randomUUID()],
    );
    const purchaseOrderLineId = await one(
      `INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, item_id, quantity, unit_cost)
       VALUES ($1, $2, $3, 1, 1) RETURNING id`,
      [tenantId, orderId, itemId],
    );
    return () =>
      harness.inTenant(() =>
        harness.services.receipts.receivePurchaseOrder(
          orderId,
          {
            destinationLocationId,
            lines: [{ purchaseOrderLineId, itemId, quantityReceived: 1, ...line }],
          } as never,
          actor(),
        ),
      );
  }
  const custody = (assetId: string) =>
    sql(
      `SELECT current_status, current_responsible_type, current_responsible_ref_id
         FROM serialized_assets WHERE id = $1`,
      [assetId],
    );
  const heldBy = (lead: string) => [
    {
      current_status: 'ASSIGNED_TO_TECHNICIAN',
      current_responsible_type: 'TECHNICIAN',
      current_responsible_ref_id: lead,
    },
  ];

  beforeAll(async () => {
    await harness.start();
    ({ admin, warehouse } = harness);
  }, 300_000);

  afterAll(() => harness.stop(), 60_000);

  describe('entregas (B-6)', () => {
    it('un traslado pide confirmación a cada integrante y a quien apoya; quien está fuera, al volver', async () => {
      const target = await unit();
      const helper = await user(UserRole.TECHNICIAN);
      const former = await user(UserRole.TECHNICIAN);
      await away(helper, null, target.id);
      await away(target.assistant, target.id);
      const ended = await away(former, null, target.id);
      await sql('UPDATE mobile_unit_absences SET ended_at = now() WHERE id = $1', [ended]);

      const { id } = await deliver(target.id);

      const rows = await confirmationsOf(id);
      expect(rows).toHaveLength(3);
      expect(rows).toEqual(
        expect.arrayContaining([
          { user_id: target.lead, status: 'PENDING' },
          { user_id: target.assistant, status: 'ON_RETURN' },
          { user_id: helper, status: 'PENDING' },
        ]),
      );
    });

    it('repetir el mismo traslado no abre otras confirmaciones', async () => {
      const target = await unit();
      const itemId = await stocked(warehouse);
      const body = { itemId, idempotencyKey: randomUUID() };
      const first = await transferTo(target.id, body).expect(201);
      const second = await transferTo(target.id, body).expect(201);
      expect(second.body.movement.id).toBe(first.body.movement.id);
      expect(await confirmationsOf(first.body.movement.id)).toHaveLength(2);
    });

    it('el despacho de una salida también se confirma', async () => {
      const target = await unit();
      const itemId = await stocked(warehouse);
      const issue = await asAdmin()
        .post('issues', {
          type: 'TECHNICIAN_CUSTODY',
          sourceLocationId: warehouse,
          destinationLocationId: target.id,
          lines: [{ itemId, requestedQty: 2 }],
        })
        .expect(201);
      const { body } = await asAdmin()
        .post(`issues/${issue.body.id}/dispatch`, { handoffMethod: 'IN_PERSON' })
        .expect(201);
      expect(await confirmationsOf(body.stockMovementId)).toEqual(
        pending(target.lead, target.assistant),
      );
    });

    it('la compra de mostrador se confirma y deja el equipo a cargo del responsable', async () => {
      const target = await unit();
      const itemId = await item('SERIALIZED');
      const { body } = await buy(target.id, { itemId, serialNumbers: [`SER-${itemId}`] }).expect(
        201,
      );
      expect(await confirmationsOf(body.movement.id)).toEqual(
        pending(target.lead, target.assistant),
      );
      expect(await custody(body.lines[0].serializedAssetId)).toEqual(heldBy(target.lead));
    });

    it('la recepción de compra se confirma y deja el equipo a cargo del responsable', async () => {
      const target = await unit();
      const itemId = await item('SERIALIZED');
      const run = await receive(target.id, itemId, { serialNumbers: [`SER-${itemId}`] });
      const { movement, lines } = await run();
      expect(await confirmationsOf(movement!.id)).toEqual(pending(target.lead, target.assistant));
      expect(await custody(lines[0]!.serializedAssetId!)).toEqual(heldBy(target.lead));
    });

    it('el vehículo del alta también se confirma (R11)', async () => {
      const vehicleAssetId = await asset(warehouse);
      const target = await unit({ vehicleAssetId });
      const { body } = await asAdmin().get(`mobile-units/${target.id}`).expect(200);
      expect(body.deliveries).toHaveLength(1);
      expect(body.deliveries[0].lines).toEqual([
        expect.objectContaining({
          serialNumber: expect.stringContaining('PLACA-'),
          quantity: '1.00',
        }),
      ]);
      expect(await confirmationsOf(body.deliveries[0].movementId)).toEqual(
        pending(target.lead, target.assistant),
      );
    });

    it('un ajuste no pide confirmación: aparece «sin entrega confirmada»', async () => {
      const target = await unit();
      const itemId = await item('CONSUMABLE');
      const { body } = await asAdmin()
        .post('adjustments', {
          itemId,
          locationId: target.id,
          quantityDelta: 3,
          reason: 'CORRECTION',
          idempotencyKey: randomUUID(),
        })
        .expect(201);
      expect(await confirmationsOf(body.movement.id)).toEqual([]);
      const mine = await technician(target.lead).get('my-unit').expect(200);
      expect(mine.body.confirmations).toEqual([]);
      expect(mine.body.places[0].entriesWithoutDelivery).toEqual([
        {
          movementId: body.movement.id,
          enteredAt: expect.any(String),
          lines: [expect.objectContaining({ itemId, quantity: '3.00', serialNumber: null })],
        },
      ]);
    });

    it('un consumo desde la unidad no figura como entrada', async () => {
      const target = await unit();
      await consume(target.id, target.lead, { itemId: await stocked(target.id) });
      const { body } = await technician(target.lead).get('my-unit').expect(200);
      expect(body.places[0].entriesWithoutDelivery).toEqual([]);
    });

    it.each([
      ['material', async () => ({ itemId: await stocked(warehouse), quantity: 1 })],
      [
        'un equipo a tránsito',
        async () => {
          const serializedAssetId = await asset(warehouse, 'INSTALLED_COMODATO');
          const itemId = await one(
            'SELECT inventory_item_id AS id FROM serialized_assets WHERE id = $1',
            [serializedAssetId],
          );
          return { itemId, serializedAssetId, targetStatus: 'IN_TRANSIT' };
        },
      ],
    ])('una devolución de %s con destino a una unidad: 400', async (_name, body) => {
      const target = await unit();
      const response = await asAdmin()
        .post('returns', {
          sourceLocationId: warehouse,
          destinationLocationId: target.id,
          ...(await body()),
        })
        .expect(400);
      expect(response.body.message).toContain('Una devolución va a bodega');
    });

    it('no se entrega a una unidad cerrada', async () => {
      const target = await unit();
      const itemId = await stocked(warehouse);
      await asAdmin().post(`mobile-units/${target.id}/close`).expect(200);
      const { body } = await transferTo(target.id, { itemId }).expect(409);
      expect(body.message).toContain('cerrada');
      await asAdmin()
        .post('adjustments', {
          itemId,
          locationId: target.id,
          quantityDelta: 1,
          reason: 'CORRECTION',
          idempotencyKey: randomUUID(),
        })
        .expect(409);
    });

    it('no se entrega con el responsable inactivo; el consumo sigue', async () => {
      const target = await unit();
      const itemId = await stocked(warehouse);
      const held = await stocked(target.id);
      await deactivate(target.lead);
      expect((await transferTo(target.id, { itemId }).expect(409)).body.message).toContain(
        'inactiva',
      );
      expect((await buy(target.id, { itemId }).expect(409)).body.message).toContain('inactiva');
      await expect((await receive(target.id, itemId))()).rejects.toThrow('inactiva');
      await expect(consume(target.id, target.lead, { itemId: held })).resolves.toMatchObject({
        created: true,
      });
    });

    it('con un relevo abierto no entra, sale ni se da de baja nada; el consumo y su reverso siguen', async () => {
      const target = await unit();
      const itemId = await stocked(warehouse);
      const held = await stocked(target.id);
      const request = {
        itemId: held,
        locationId: target.id,
        quantity: 1,
        reason: 'LOST',
        occurredOn: today(),
      };
      const before = await asAdmin().post('write-offs', request).expect(201);
      await openHandover(target.id);

      const move = { quantity: 1, handoffReference: 'ACTA' };
      const attempts: Array<[string, object]> = [
        [
          'transfers',
          { ...move, itemId, sourceLocationId: warehouse, destinationLocationId: target.id },
        ],
        [
          'transfers',
          {
            ...move,
            itemId: held,
            sourceLocationId: target.id,
            destinationLocationId: warehouse,
          },
        ],
        [
          'returns',
          {
            itemId: held,
            quantity: 1,
            sourceLocationId: target.id,
            destinationLocationId: warehouse,
          },
        ],
        ['write-offs', request],
      ];
      for (const [path, body] of attempts) {
        const response = await asAdmin().post(path, body).expect(409);
        expect(response.body.message).toContain('relevo abierto');
      }
      const approver = as(await user(UserRole.ADMIN), UserRole.ADMIN);
      await approver.post(`write-offs/${before.body.id}/approve`).expect(409);

      const consumed = await consume(target.id, target.lead, { itemId: held });
      await expect(reverse(consumed.movement, target.lead)).resolves.toMatchObject({
        created: true,
      });
    });

    it('cuando el vehículo sale, la unidad se queda sin vehículo', async () => {
      const vehicleAssetId = await asset(warehouse);
      const target = await unit({ vehicleAssetId });
      const itemId = await one(
        'SELECT inventory_item_id AS id FROM serialized_assets WHERE id = $1',
        [vehicleAssetId],
      );
      await transferTo(warehouse, {
        itemId,
        serializedAssetId: vehicleAssetId,
        sourceLocationId: target.id,
      }).expect(201);
      expect(
        await sql('SELECT vehicle_asset_id FROM stock_locations WHERE id = $1', [target.id]),
      ).toEqual([{ vehicle_asset_id: null }]);
    });
  });

  describe('Mi unidad', () => {
    it('muestra mi unidad, su contenido, su equipo y lo que me falta', async () => {
      const target = await unit();
      const { itemId, id } = await deliver(target.id, 4);
      const { body, text } = await technician(target.assistant).get('my-unit').expect(200);
      expect(body.places).toEqual([
        expect.objectContaining({ relation: 'MEMBER', away: false, unit: expect.anything() }),
      ]);
      const [place] = body.places;
      expect(place.unit.id).toBe(target.id);
      expect(place.contents).toEqual([expect.objectContaining({ itemId, quantity: '4.00' })]);
      expect(place.team.members.map((member: { userId: string }) => member.userId)).toEqual([
        target.lead,
        target.assistant,
      ]);
      expect(body.confirmations).toEqual([
        {
          id: await confirmationId(id, target.assistant),
          subject: 'DELIVERY',
          unit: place.unit,
          status: 'PENDING',
          createdAt: expect.any(String),
          decidedAt: null,
          lines: [
            {
              itemId,
              itemName: expect.any(String),
              serialNumber: null,
              quantity: '4.00',
              unitOfMeasure: 'UNIT',
            },
          ],
          confirmedCount: 0,
          requestedCount: 2,
          differenceNote: null,
          version: null,
          missing: [],
          supporter: null,
          handover: null,
          resolutionNote: null,
        },
      ]);
      expect(text).not.toContain('example.invalid');
    });

    it('un traslado pedido por serial muestra el serial', async () => {
      const target = await unit();
      const assetId = await asset(warehouse);
      const [row] = await sql<{ itemId: string; serialNumber: string }>(
        `SELECT inventory_item_id AS "itemId", serial_number AS "serialNumber"
           FROM serialized_assets WHERE id = $1`,
        [assetId],
      );
      await transferTo(target.id, row!).expect(201);
      const { body } = await technician(target.lead).get('my-unit').expect(200);
      expect(body.confirmations[0].lines).toEqual([
        expect.objectContaining({ serialNumber: row!.serialNumber, quantity: '1.00' }),
      ]);
    });

    it('quien apoya ve primero la unidad a la que apoya y después la suya', async () => {
      const [home, host] = [await unit(), await unit()];
      await away(home.assistant, home.id, host.id);
      const { body } = await technician(home.assistant).get('my-unit').expect(200);
      expect(
        body.places.map((place: { relation: string; away: boolean; unit: { id: string } }) => [
          place.relation,
          place.unit.id,
          place.away,
        ]),
      ).toEqual([
        ['SUPPORT', host.id, false],
        ['MEMBER', home.id, true],
      ]);
      expect(body.places[0].team.supporters).toEqual([
        expect.objectContaining({ userId: home.assistant }),
      ]);
    });

    it('sin unidad: 200 vacío', async () => {
      const { body } = await technician(await user(UserRole.TECHNICIAN))
        .get('my-unit')
        .expect(200);
      expect(body).toEqual({ places: [], confirmations: [] });
    });

    it('quien salió ve solo sus propias confirmaciones', async () => {
      const target = await unit();
      const { id } = await deliver(target.id);
      await sql(
        `UPDATE mobile_unit_members SET ended_at = clock_timestamp()
          WHERE user_id = $1 AND ended_at IS NULL`,
        [target.assistant],
      );
      const { itemId: later } = await deliver(target.id);
      const { body, text } = await technician(target.assistant).get('my-unit').expect(200);
      expect(body.places).toEqual([]);
      expect(body.confirmations.map((confirmation: { id: string }) => confirmation.id)).toEqual([
        await confirmationId(id, target.assistant),
      ]);
      expect(text).not.toContain(later);
      expect(text).not.toContain(target.lead);
    });

    it('confirmar deja un evento con su sesión; repetirlo no deja otro', async () => {
      const target = await unit();
      const { id } = await deliver(target.id);
      const mine = await confirmationId(id, target.lead);
      const client = technician(target.lead);
      const { body } = await client.post(`my-unit/confirmations/${mine}/confirm`).expect(200);
      expect(body).toMatchObject({ status: 'CONFIRMED', confirmedCount: 1, requestedCount: 2 });
      expect(body.decidedAt).not.toBeNull();
      await client.post(`my-unit/confirmations/${mine}/confirm`).expect(200);
      expect(await events(mine)).toEqual([
        { actor_user_id: target.lead, action: 'CONFIRM', note: null, session_jti: client.jti },
      ]);
      await client.post(`my-unit/confirmations/${mine}/difference`, { note: 'Tarde' }).expect(409);
      expect(await confirmationsOf(id)).toEqual(
        expect.arrayContaining([{ user_id: target.assistant, status: 'PENDING' }]),
      );
    });

    it('dos confirmaciones a la vez dejan un solo evento', async () => {
      const target = await unit();
      const mine = await confirmationId((await deliver(target.id)).id, target.lead);
      const client = technician(target.lead);
      const responses: number[] = [];
      const confirm = async () =>
        responses.push((await client.post(`my-unit/confirmations/${mine}/confirm`)).status);
      await holdWhile(
        harness.dataSource,
        harness.tenant.schemaName,
        (manager) =>
          manager.query('SELECT id FROM mobile_unit_confirmations WHERE id = $1 FOR UPDATE', [
            mine,
          ]),
        [confirm, confirm],
      );
      expect(responses).toEqual([200, 200]);
      expect(await events(mine)).toHaveLength(1);
    });

    it('una diferencia exige nota, no mueve existencias y, resuelta, se confirma de nuevo', async () => {
      const target = await unit();
      const { itemId, id } = await deliver(target.id, 2);
      const mine = await confirmationId(id, target.lead);
      const client = technician(target.lead);
      const path = `my-unit/confirmations/${mine}/difference`;
      const stock = () =>
        sql('SELECT location_id, quantity_on_hand FROM stock_balances WHERE item_id = $1', [
          itemId,
        ]);
      const before = await stock();
      for (const body of [{}, { note: '  ' }, { note: 'x'.repeat(501) }]) {
        await client.post(path, body).expect(400);
      }
      const reported = await client.post(path, { note: ' Falta uno ' }).expect(200);
      expect(reported.body).toMatchObject({ status: 'DIFFERENCE', differenceNote: 'Falta uno' });
      expect(await stock()).toEqual(before);
      await client.post(`my-unit/confirmations/${mine}/confirm`).expect(409);

      // Lo que hará la resolución de B3.
      await sql(
        `INSERT INTO mobile_unit_confirmation_events
           (tenant_id, confirmation_id, actor_user_id, action, note)
         VALUES ($1, $2, $3, 'RESOLVE', 'Se entregó el que faltaba')`,
        [tenantId, mine, admin],
      );
      await sql(
        `UPDATE mobile_unit_confirmations SET status = 'PENDING', decided_at = NULL WHERE id = $1`,
        [mine],
      );
      const again = await client.get('my-unit').expect(200);
      expect(again.body.confirmations[0]).toMatchObject({
        status: 'PENDING',
        differenceNote: 'Falta uno',
        resolutionNote: 'Se entregó el que faltaba',
      });
      await client.post(`my-unit/confirmations/${mine}/confirm`).expect(200);
      expect((await events(mine)).map((event) => event['action'])).toEqual([
        'DIFFERENCE',
        'RESOLVE',
        'CONFIRM',
      ]);
    });

    it('lo ajeno, lo de otra unidad, lo de otra empresa y lo inexistente responden el mismo 404', async () => {
      const [target, other] = [await unit(), await unit()];
      const own = (await deliver(target.id)).id;
      const foreign = (await deliver(other.id)).id;
      const otherTenant = await one(
        `INSERT INTO mobile_unit_confirmations (tenant_id, location_id, user_id, subject, movement_id)
         VALUES ($1, $2, $3, 'DELIVERY', $4) RETURNING id`,
        [randomUUID(), other.id, target.lead, foreign],
      );
      const client = technician(target.lead);
      const bodies = new Set<string>();
      for (const id of [
        await confirmationId(own, target.assistant),
        await confirmationId(foreign, other.lead),
        otherTenant,
        randomUUID(),
      ]) {
        for (const action of ['confirm', 'difference']) {
          const { body } = await client
            .post(
              `my-unit/confirmations/${id}/${action}`,
              action === 'confirm' ? undefined : { note: 'Nada' },
            )
            .expect(404);
          bodies.add(JSON.stringify([body.statusCode, body.message, body.code]));
        }
        expect(await events(id)).toEqual([]);
      }
      expect(bodies.size).toBe(1);
      const { text } = await client.get('my-unit').expect(200);
      expect(text).not.toContain(otherTenant);
    });

    it('quien está fuera confirma al volver', async () => {
      const target = await unit();
      await away(target.assistant, target.id);
      const mine = await confirmationId((await deliver(target.id)).id, target.assistant);
      const { body } = await technician(target.assistant)
        .post(`my-unit/confirmations/${mine}/confirm`)
        .expect(409);
      expect(body.message).toContain('Confirma al volver');
      expect(await events(mine)).toEqual([]);
    });

    it('solo Técnico, Contratista y Administrador llegan a «Mi unidad»', async () => {
      for (const role of [UserRole.WAREHOUSE, UserRole.NOC, UserRole.SUPPORT, UserRole.AUDITOR]) {
        const client = as(await user(role), role);
        await client.get('my-unit').expect(403);
        await client.post(`my-unit/confirmations/${randomUUID()}/confirm`).expect(403);
      }
      for (const role of [UserRole.CONTRACTOR, UserRole.ADMIN]) {
        await as(await user(role), role)
          .get('my-unit')
          .expect(200);
      }
      await as(randomUUID(), 'SUPER_ADMIN' as UserRole, 'platform')
        .get('my-unit')
        .expect(403);
    });

    it('la nota no llega a la auditoría, y la decisión sí', async () => {
      const target = await unit();
      const mine = await confirmationId((await deliver(target.id)).id, target.lead);
      const sentinel = `CENTINELA-${randomUUID()}`;
      await technician(target.lead)
        .post(`my-unit/confirmations/${mine}/difference`, { note: sentinel })
        .expect(200);
      // La respuesta de cerrar trae las entregas con sus notas.
      const itemId = await one(
        'SELECT item_id AS id FROM stock_balances WHERE location_id = $1 AND quantity_on_hand > 0',
        [target.id],
      );
      await sql('UPDATE stock_balances SET quantity_on_hand = 0 WHERE item_id = $1', [itemId]);
      const closed = await asAdmin().post(`mobile-units/${target.id}/close`).expect(200);
      expect(closed.text).toContain(sentinel);

      const [{ leaked }] = (await sql(
        'SELECT COUNT(*)::int AS leaked FROM audit_logs a WHERE to_jsonb(a)::text LIKE $1',
        [`%${sentinel}%`],
      )) as [{ leaked: number }];
      expect(leaked).toBe(0);
      expect(
        await sql(
          `SELECT entity_type, action, user_id, old_value, new_value FROM audit_logs
            WHERE entity_id = $1`,
          [mine],
        ),
      ).toEqual([
        {
          entity_type: 'MobileUnitConfirmation',
          action: 'UPDATE',
          user_id: target.lead,
          old_value: { status: 'PENDING' },
          new_value: { status: 'DIFFERENCE', _auditChangedFields: ['status'] },
        },
      ]);
    });

    it('si la auditoría falla, no queda la confirmación ni su evento', async () => {
      const target = await unit();
      const { id } = await deliver(target.id);
      const mine = await confirmationId(id, target.lead);
      const audit = jest
        .spyOn(harness.services.audit, 'logWithin')
        .mockRejectedValueOnce(new Error('auditoría caída'));
      await technician(target.lead).post(`my-unit/confirmations/${mine}/confirm`).expect(500);
      audit.mockRestore();
      expect(await events(mine)).toEqual([]);
      expect(await confirmationsOf(id)).toEqual(pending(target.lead, target.assistant));
    });
  });

  describe('detalle y cierre de la unidad', () => {
    it('el detalle trae las entregas por persona solo a quien gestiona unidades', async () => {
      const target = await unit();
      const { id, itemId } = await deliver(target.id, 3);
      const mine = await confirmationId(id, target.lead);
      await technician(target.lead).post(`my-unit/confirmations/${mine}/confirm`).expect(200);
      const { body } = await asAdmin().get(`mobile-units/${target.id}`).expect(200);
      expect(body.pendingDeliveries).toBe(1);
      expect(body.deliveries).toEqual([
        {
          movementId: id,
          movementNumber: expect.any(String),
          deliveredAt: expect.any(String),
          lines: [expect.objectContaining({ itemId, quantity: '3.00' })],
          confirmations: expect.arrayContaining([
            expect.objectContaining({
              confirmationId: mine,
              userId: target.lead,
              status: 'CONFIRMED',
              active: true,
            }),
            expect.objectContaining({ userId: target.assistant, status: 'PENDING' }),
          ]),
        },
      ]);
      const denied = await technician(target.lead).get(`mobile-units/${target.id}`).expect(200);
      expect(denied.body).not.toHaveProperty('deliveries');
    });

    it('al cerrar, lo que nadie confirmó queda «salió sin confirmar» con su evento', async () => {
      const target = await unit();
      const { id, itemId } = await deliver(target.id);
      const mine = await confirmationId(id, target.lead);
      const left = await confirmationId(id, target.assistant);
      await technician(target.lead).post(`my-unit/confirmations/${mine}/confirm`).expect(200);
      await sql('UPDATE stock_balances SET quantity_on_hand = 0 WHERE item_id = $1', [itemId]);
      const client = asAdmin();
      await client.post(`mobile-units/${target.id}/close`).expect(200);
      expect(await confirmationsOf(id)).toEqual(
        expect.arrayContaining([
          { user_id: target.lead, status: 'CONFIRMED' },
          { user_id: target.assistant, status: 'LEFT_UNCONFIRMED' },
        ]),
      );
      expect(await events(left)).toEqual([
        { actor_user_id: admin, action: 'LEAVE', note: null, session_jti: client.jti },
      ]);
      await technician(target.assistant).post(`my-unit/confirmations/${left}/confirm`).expect(409);
    });
  });

  describe('reverso tras cambiar de responsable (D5)', () => {
    it('lo pide quien era responsable al consumir; el equipo vuelve al de hoy y todos confirman', async () => {
      const target = await unit();
      const assetId = await asset(target.id, 'ASSIGNED_TO_TECHNICIAN');
      await sql(
        `UPDATE serialized_assets SET current_responsible_type = 'TECHNICIAN',
                current_responsible_ref_id = $2 WHERE id = $1`,
        [assetId, target.lead],
      );
      const [row] = await sql<{ itemId: string; serialNumber: string }>(
        `SELECT inventory_item_id AS "itemId", serial_number AS "serialNumber"
           FROM serialized_assets WHERE id = $1`,
        [assetId],
      );
      const { movement } = await consume(target.id, target.lead, {
        ...row,
      });
      const next = await user(UserRole.TECHNICIAN);
      await replaceLead(target.id, next);

      const result = await reverse(movement, target.lead);

      expect(await custody(assetId)).toEqual(heldBy(next));
      expect(await confirmationsOf(result.movement.id)).toEqual(pending(next, target.assistant));
      expect(await confirmationsOf(result.movement.id)).toHaveLength(2);
      expect(
        await harness.inSchema((qr) =>
          qr.manager.count(AssetLoanAssignment, { where: { serializedAssetId: assetId } }),
        ),
      ).toBe(1);
    });

    it('lo que se quedó en la unidad se revierte aunque cambiara el responsable; si se movió, no', async () => {
      for (const moved of [false, true]) {
        const target = await unit();
        const assetId = await asset(target.id, 'ASSIGNED_TO_TECHNICIAN');
        await sql(
          `UPDATE serialized_assets SET current_responsible_type = 'TECHNICIAN',
                  current_responsible_ref_id = $2 WHERE id = $1`,
          [assetId, target.lead],
        );
        const [row] = await sql<{ itemId: string; serialNumber: string }>(
          `SELECT inventory_item_id AS "itemId", serial_number AS "serialNumber"
             FROM serialized_assets WHERE id = $1`,
          [assetId],
        );
        const { movement } = await consume(target.id, target.lead, {
          ...row,
          finalDisposition: InventoryDisposition.RETURNED_TO_TECHNICIAN_STOCK,
        });
        const next = await user(UserRole.TECHNICIAN);
        await replaceLead(target.id, next);
        await sql(
          `UPDATE serialized_assets SET current_responsible_ref_id = $2,
                  current_location_id = COALESCE($3, current_location_id) WHERE id = $1`,
          [assetId, next, moved ? (await unit()).id : null],
        );
        if (moved) {
          await expect(reverse(movement, target.lead)).rejects.toMatchObject({
            reasonCode: 'REVERSAL_ASSET_MOVED',
          });
        } else {
          await reverse(movement, target.lead);
          expect(await custody(assetId)).toEqual(heldBy(next));
        }
      }
    });

    it('con las mismas personas no pide confirmar de nuevo', async () => {
      const target = await unit();
      const itemId = await stocked(target.id);
      const { movement } = await consume(target.id, target.lead, { itemId });
      const result = await reverse(movement, target.lead);
      expect(await confirmationsOf(result.movement.id)).toEqual([]);
    });

    it('un apoyo nuevo también cambia el equipo de personas', async () => {
      const target = await unit();
      const itemId = await stocked(target.id);
      const { movement } = await consume(target.id, target.lead, { itemId });
      const helper = await user(UserRole.TECHNICIAN);
      await away(helper, null, target.id);
      const result = await reverse(movement, target.lead);
      expect(await confirmationsOf(result.movement.id)).toEqual(
        pending(target.lead, target.assistant, helper),
      );
    });

    it('un consumo anterior a la primera vigencia lo revierte quien lo hizo', async () => {
      const target = await unit();
      const itemId = await stocked(target.id);
      const previous = await user(UserRole.TECHNICIAN);
      const { movement } = await consume(target.id, target.lead, { itemId });
      await sql(
        `UPDATE stock_movements SET created_at = now() - interval '30 days', actor_user_id = $2
          WHERE id = $1`,
        [movement.id, previous],
      );
      await expect(reverse(movement, target.assistant)).rejects.toMatchObject({
        reasonCode: 'REVERSAL_ORIGINAL_NOT_FOUND',
      });
      await expect(reverse(movement, previous)).resolves.toMatchObject({ created: true });
    });

    it('quien nunca fue responsable, o lo fue de otro periodo, no lo encuentra', async () => {
      const target = await unit();
      const itemId = await stocked(target.id);
      const second = await user(UserRole.TECHNICIAN);
      const third = await user(UserRole.TECHNICIAN);
      const { movement } = await consume(target.id, target.lead, { itemId });
      await replaceLead(target.id, second);
      await replaceLead(target.id, third);
      for (const person of [target.assistant, second, randomUUID()]) {
        await expect(reverse(movement, person)).rejects.toMatchObject({
          reasonCode: 'REVERSAL_ORIGINAL_NOT_FOUND',
        });
      }
      await expect(reverse(movement, target.lead)).resolves.toMatchObject({ created: true });
    });
  });

  describe('orden de bloqueos (B-7)', () => {
    /**
     * Con la unidad tomada, arranca la operación y después pide costos, saldos y equipos. Si ella
     * los tomó antes que la unidad, PostgreSQL corta el cruce con 40P01.
     */
    async function crossed(
      unitId: string,
      itemId: string,
      operation: () => Promise<unknown>,
    ): Promise<Array<PromiseSettledResult<unknown>>> {
      let running!: Promise<Array<PromiseSettledResult<unknown>>>;
      let finished = false;
      const [locked] = await Promise.allSettled([
        harness.inSchema(async ({ manager }) => {
          await manager.query('SELECT id FROM stock_locations WHERE id = $1 FOR UPDATE', [unitId]);
          const [{ pid }] = (await manager.query('SELECT pg_backend_pid() AS pid')) as [
            { pid: number },
          ];
          running = Promise.allSettled([operation()]).finally(() => {
            finished = true;
          });
          const deadline = Date.now() + 10_000;
          for (let waiting = false; !waiting && !finished; ) {
            if (Date.now() > deadline) throw new Error('La operación no pidió la unidad.');
            await new Promise((resolve) => setTimeout(resolve, 20));
            [{ waiting }] = (await harness.dataSource.query(
              `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                               WHERE $1 = ANY(pg_blocking_pids(pid))) AS waiting`,
              [pid],
            )) as [{ waiting: boolean }];
          }
          const keys = [
            buildInventoryItemCostingLockKey(tenantId, itemId),
            ...[warehouse, unitId].flatMap((locationId) =>
              Object.values(StockBalanceCondition).map((condition) =>
                buildStockBalanceLocationLockKey({ tenantId, itemId, locationId, condition }),
              ),
            ),
          ];
          for (const key of keys) {
            await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
          }
          await manager.query(
            'SELECT id FROM serialized_assets WHERE inventory_item_id = $1 FOR UPDATE',
            [itemId],
          );
          // Si la operación ya terminó, no pidió la unidad y la prueba no probaría nada.
          expect(finished).toBe(false);
        }),
      ]);
      return [...(await running), locked!];
    }
    const ok = async (response: PromiseLike<{ status: number; body: unknown }>) => {
      const { status, body } = await response;
      if (status >= 400) throw new Error(`${status} ${JSON.stringify(body)}`);
    };

    type Case = { itemId: string; run: () => Promise<unknown> };
    const cases: Array<[string, (target: Unit) => Promise<Case>]> = [
      [
        'traslado hacia la unidad',
        async ({ id }) => {
          const itemId = await stocked(warehouse);
          return { itemId, run: () => ok(transferTo(id, { itemId })) };
        },
      ],
      [
        'traslado desde la unidad',
        async ({ id }) => {
          const itemId = await stocked(id);
          return {
            itemId,
            run: () => ok(transferTo(warehouse, { itemId, sourceLocationId: id })),
          };
        },
      ],
      [
        'despacho de una salida',
        async ({ id }) => {
          const itemId = await stocked(warehouse);
          const issue = await asAdmin().post('issues', {
            type: 'TECHNICIAN_CUSTODY',
            sourceLocationId: warehouse,
            destinationLocationId: id,
            lines: [{ itemId, requestedQty: 1 }],
          });
          return {
            itemId,
            run: () =>
              ok(
                asAdmin().post(`issues/${issue.body.id}/dispatch`, { handoffMethod: 'IN_PERSON' }),
              ),
          };
        },
      ],
      [
        'solicitud de una salida',
        async ({ id }) => {
          const itemId = await stocked(warehouse);
          return {
            itemId,
            run: () =>
              ok(
                asAdmin().post('issues', {
                  type: 'TECHNICIAN_CUSTODY',
                  sourceLocationId: warehouse,
                  destinationLocationId: id,
                  lines: [{ itemId, requestedQty: 1 }],
                }),
              ),
          };
        },
      ],
      [
        'edición de una salida',
        async ({ id }) => {
          const itemId = await stocked(warehouse);
          const other = await unit();
          const issue = await asAdmin().post('issues', {
            type: 'TECHNICIAN_CUSTODY',
            sourceLocationId: warehouse,
            destinationLocationId: other.id,
            lines: [{ itemId, requestedQty: 1 }],
          });
          return {
            itemId,
            run: () =>
              ok(asAdmin().patch(`issues/${issue.body.id}`, { destinationLocationId: id })),
          };
        },
      ],
      [
        'compra de mostrador',
        async ({ id }) => {
          const itemId = await item('CONSUMABLE');
          return { itemId, run: () => ok(buy(id, { itemId })) };
        },
      ],
      [
        'recepción de compra',
        async ({ id }) => {
          const itemId = await item('CONSUMABLE');
          return { itemId, run: await receive(id, itemId) };
        },
      ],
      [
        'devolución a bodega',
        async ({ id }) => {
          const itemId = await stocked(id);
          return {
            itemId,
            run: () =>
              ok(
                asAdmin().post('returns', {
                  itemId,
                  quantity: 1,
                  sourceLocationId: id,
                  destinationLocationId: warehouse,
                }),
              ),
          };
        },
      ],
      [
        'ajuste',
        async ({ id }) => {
          const itemId = await stocked(id);
          return {
            itemId,
            run: () =>
              ok(
                asAdmin().post('adjustments', {
                  itemId,
                  locationId: id,
                  quantityDelta: 1,
                  reason: 'CORRECTION',
                  idempotencyKey: randomUUID(),
                }),
              ),
          };
        },
      ],
      [
        'aprobación de una baja',
        async ({ id }) => {
          const itemId = await stocked(id);
          const request = await asAdmin().post('write-offs', {
            itemId,
            locationId: id,
            quantity: 1,
            reason: 'LOST',
            occurredOn: today(),
          });
          const approver = as(await user(UserRole.ADMIN), UserRole.ADMIN);
          return {
            itemId,
            run: () => ok(approver.post(`write-offs/${request.body.id}/approve`)),
          };
        },
      ],
      [
        'baja de un equipo en tránsito que salió de la unidad',
        async ({ id }) => {
          const assetId = await asset(id, 'ASSIGNED_TO_TECHNICIAN');
          const itemId = await one(
            'SELECT inventory_item_id AS id FROM serialized_assets WHERE id = $1',
            [assetId],
          );
          const back = { itemId, serializedAssetId: assetId, destinationLocationId: warehouse };
          await sql(
            `INSERT INTO asset_lifecycle_events
               (tenant_id, serialized_asset_id, event_type, to_status, location_id)
             VALUES ($1, $2, 'TRANSFERRED', 'ASSIGNED_TO_TECHNICIAN', $3)`,
            [tenantId, assetId, id],
          );
          await ok(
            asAdmin().post('returns', {
              ...back,
              sourceLocationId: id,
              targetStatus: 'IN_TRANSIT',
            }),
          );
          const request = await asAdmin().post('write-offs', {
            serializedAssetId: assetId,
            reason: 'LOST',
            occurredOn: today(),
          });
          const approver = as(await user(UserRole.ADMIN), UserRole.ADMIN);
          return {
            itemId,
            run: () => ok(approver.post(`write-offs/${request.body.id}/approve`)),
          };
        },
      ],
      [
        'consumo de una orden',
        async ({ id, lead }) => {
          const itemId = await stocked(id);
          return { itemId, run: () => consume(id, lead, { itemId }) };
        },
      ],
      [
        'reverso de una orden',
        async ({ id, lead }) => {
          const itemId = await stocked(id);
          const { movement } = await consume(id, lead, { itemId });
          return { itemId, run: () => reverse(movement, lead) };
        },
      ],
      [
        'cierre de un conteo',
        async ({ id }) => {
          const itemId = await stocked(id);
          const countId = await one(
            `INSERT INTO stock_counts
               (tenant_id, count_number, location_id, status, created_by_user_id)
             VALUES ($1, $4, $2, 'COUNTING', $3) RETURNING id`,
            [tenantId, id, admin, `CNT-${harness.nextSequence()}`],
          );
          await sql(
            `INSERT INTO stock_count_lines (tenant_id, count_id, item_id, condition, expected_qty, counted_qty)
             VALUES ($1, $2, $3, 'NEW', 10, 12)`,
            [tenantId, countId, itemId],
          );
          return {
            itemId,
            run: () => ok(asAdmin().post(`counts/${countId}/close`)),
          };
        },
      ],
    ];

    it.each(cases)('%s: la unidad va primero, sin 40P01', async (_name, prepare) => {
      const target = await unit();
      const { itemId, run } = await prepare(target);
      const results = await crossed(target.id, itemId, run);
      expect(
        results.map((result) => (result.status === 'rejected' ? String(result.reason) : 'ok')),
      ).toEqual(['ok', 'ok']);
    });

    it('un cierre que termina primero deja sin entrega al traslado que esperaba', async () => {
      const target = await unit();
      const itemId = await stocked(warehouse);
      const statuses: number[] = [];
      await holdWhile(
        harness.dataSource,
        harness.tenant.schemaName,
        (manager) =>
          manager.query('SELECT id FROM stock_locations WHERE id = $1 FOR UPDATE', [target.id]),
        [
          async () =>
            statuses.push((await asAdmin().post(`mobile-units/${target.id}/close`)).status),
          async () => statuses.push((await transferTo(target.id, { itemId })).status),
        ],
      );
      expect(statuses).toEqual([200, 409]);
      const [stock] = await harness.inSchema((qr) =>
        qr.manager.find(StockBalance, { where: { itemId, locationId: target.id } }),
      );
      expect(stock).toBeUndefined();
    });

    it('un traslado que termina primero impide cerrar la unidad', async () => {
      const target = await unit();
      const itemId = await stocked(warehouse);
      const statuses: number[] = [];
      await holdWhile(
        harness.dataSource,
        harness.tenant.schemaName,
        (manager) =>
          manager.query('SELECT id FROM stock_locations WHERE id = $1 FOR UPDATE', [target.id]),
        [
          async () => statuses.push((await transferTo(target.id, { itemId })).status),
          async () =>
            statuses.push((await asAdmin().post(`mobile-units/${target.id}/close`)).status),
        ],
      );
      expect(statuses).toEqual([201, 409]);
    });

    it.each([
      ['el equipo sale antes', [201, 400]],
      ['la edición va antes', [200, 201]],
    ])('editar el vehículo mientras ese equipo sale: %s', async (_name, expected) => {
      const target = await unit();
      const serializedAssetId = await asset(target.id, 'ASSIGNED_TO_TECHNICIAN');
      const itemId = await one(
        'SELECT inventory_item_id AS id FROM serialized_assets WHERE id = $1',
        [serializedAssetId],
      );
      const statuses: number[] = [];
      const leave = async () =>
        statuses.push(
          (
            await transferTo(warehouse, {
              itemId,
              serializedAssetId,
              sourceLocationId: target.id,
            })
          ).status,
        );
      const edit = async () =>
        statuses.push(
          (
            await asAdmin().patch(`mobile-units/${target.id}`, {
              vehicleAssetId: serializedAssetId,
            })
          ).status,
        );
      await holdWhile(
        harness.dataSource,
        harness.tenant.schemaName,
        (manager) =>
          manager.query('SELECT id FROM stock_locations WHERE id = $1 FOR UPDATE', [target.id]),
        expected[0] === 201 ? [leave, edit] : [edit, leave],
      );
      expect(statuses).toEqual(expected);
      expect(
        await sql('SELECT vehicle_asset_id FROM stock_locations WHERE id = $1', [target.id]),
      ).toEqual([{ vehicle_asset_id: null }]);
    });

    it('un traslado que esperaba un cambio de responsable deja el equipo con el nuevo', async () => {
      const target = await unit();
      const next = await user(UserRole.TECHNICIAN);
      const serializedAssetId = await asset(warehouse);
      const itemId = await one(
        'SELECT inventory_item_id AS id FROM serialized_assets WHERE id = $1',
        [serializedAssetId],
      );
      const [result] = await holdWhile(
        harness.dataSource,
        harness.tenant.schemaName,
        async (manager) => {
          await manager.query(
            `UPDATE mobile_unit_members SET ended_at = clock_timestamp()
              WHERE location_id = $1 AND role = 'LEAD' AND ended_at IS NULL`,
            [target.id],
          );
          await manager.query(
            `INSERT INTO mobile_unit_members (tenant_id, location_id, user_id, role)
             VALUES ($1, $2, $3, 'LEAD')`,
            [tenantId, target.id, next],
          );
          await manager.query('UPDATE stock_locations SET responsible_ref_id = $2 WHERE id = $1', [
            target.id,
            next,
          ]);
        },
        [
          async () =>
            (await transferTo(target.id, { itemId, serializedAssetId }).expect(201)).body.movement
              .id,
        ],
      );
      expect(result!.status).toBe('fulfilled');
      expect(await custody(serializedAssetId)).toEqual(heldBy(next));
      expect(await confirmationsOf((result as PromiseFulfilledResult<string>).value)).toEqual(
        pending(next, target.assistant),
      );
    });
  });
});
