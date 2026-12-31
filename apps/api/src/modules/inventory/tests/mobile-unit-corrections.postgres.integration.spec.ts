/**
 * Ajustes, conteos y salidas de una unidad móvil (ADR-123 D11, 2026-12-31)
 * por HTTP y contra PostgreSQL real.
 *
 * Ejecutar (la base debe ser desechable), desde apps/api:
 *   DB_NAME=test pnpm exec jest --config jest.integration.config.js --runInBand src/modules/inventory/tests/mobile-unit-corrections.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { StockMovementOrigin, UserRole } from '@iwana/shared';
import { HARNESS_TIMEZONE, createMobileUnitsHarness } from './helpers/mobile-units-harness.fixture';
import { holdWhile } from './support/hold-while';

const enabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const day = (offset = 0) =>
  new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', {
    timeZone: HARNESS_TIMEZONE,
  });

(enabled ? describe : describe.skip)('correcciones de una unidad móvil (DB real)', () => {
  const harness = createMobileUnitsHarness('corrections');
  const { tenantId, sql, one, user, item, as, asAdmin, createUnit, promote } = harness;
  type Client = ReturnType<typeof asAdmin>;

  const technician = () => user(UserRole.TECHNICIAN);
  const newAdmin = async () => as(await user(UserRole.ADMIN), UserRole.ADMIN);
  const stock = (itemId: string, locationId: string, quantity: number, condition = 'NEW') =>
    sql(
      `INSERT INTO stock_balances
         (tenant_id, item_id, location_id, condition, quantity_on_hand, quantity_reserved)
       VALUES ($1, $2, $3, $4, $5, 0)`,
      [tenantId, itemId, locationId, condition, quantity],
    );
  async function stocked(locationId: string, quantity = 10): Promise<string> {
    const itemId = await item('CONSUMABLE');
    await stock(itemId, locationId, quantity);
    return itemId;
  }
  const onHand = async (itemId: string, locationId: string) =>
    (
      await sql<{ condition: string; quantity: string }>(
        `SELECT condition, SUM(quantity_on_hand)::text AS quantity FROM stock_balances
          WHERE item_id = $1 AND location_id = $2 GROUP BY condition ORDER BY condition::text`,
        [itemId, locationId],
      )
    ).map(({ condition, quantity }) => [condition, Number(quantity)]);

  /** Directo: por HTTP no se envía a apoyar a quien ya es Administrador. */
  const START_SUPPORT = `INSERT INTO mobile_unit_absences
      (tenant_id, user_id, kind, host_location_id, started_at, started_by_user_id, expected_return_on)
    VALUES ($1, $2, 'SUPPORT', $3, clock_timestamp(), $4, $5)`;

  /** Quien integra la unidad o la apoya, ya con permiso para ajustar. */
  async function party(kind: string): Promise<{ unitId: string; person: Client }> {
    const leadUserId = await technician();
    const assistant = await technician();
    const helper = await technician();
    const { id: unitId } = await createUnit({ leadUserId, assistantUserIds: [assistant] });
    if (kind === 'fuera temporalmente') {
      await asAdmin()
        .post(`mobile-units/${unitId}/absences`, { userId: assistant, expectedReturnOn: day(1) })
        .expect(201);
    }
    if (kind === 'de apoyo') {
      await asAdmin()
        .post(`mobile-units/${unitId}/supports`, { userId: helper, expectedReturnOn: day(1) })
        .expect(201);
    }
    const who = kind === 'responsable' ? leadUserId : kind === 'de apoyo' ? helper : assistant;
    return { unitId, person: await promote(who) };
  }
  const PARTIES = ['responsable', 'auxiliar', 'fuera temporalmente', 'de apoyo'];

  const adjustment = (locationId: string, itemId: string, body: object = {}) => ({
    itemId,
    locationId,
    quantityDelta: -1,
    reason: 'CORRECTION',
    idempotencyKey: randomUUID(),
    ...body,
  });
  /** Conteo con lo contado por condición; cada clave es «producto:condición». */
  async function counted(locationId: string, quantities: Record<string, number>): Promise<string> {
    const { body } = await asAdmin().post('counts', { locationId }).expect(201);
    const known = new Map(
      (body.lines as Array<{ id: string; itemId: string; condition: string }>).map((line) => [
        `${line.itemId}:${line.condition}`,
        line.id,
      ]),
    );
    const lines = Object.entries(quantities).map(([key, countedQty]) => {
      const [itemId, condition] = key.split(':');
      const id = known.get(key);
      return id ? { id, countedQty } : { itemId, condition, countedQty };
    });
    await asAdmin().patch(`counts/${body.id}`, { lines }).expect(200);
    return body.id;
  }
  const close = (countId: string, client = asAdmin()) => client.post(`counts/${countId}/close`, {});

  beforeAll(() => harness.start(), 300_000);
  afterAll(() => harness.stop(), 60_000);

  describe('ajuste manual', () => {
    it.each(PARTIES)(
      'quien responde por la unidad (%s) no ajusta, sume o reste: 403',
      async (kind) => {
        const { unitId, person } = await party(kind);
        const itemId = await stocked(unitId);
        for (const quantityDelta of [-1, 1]) {
          const { body } = await person
            .post('adjustments', adjustment(unitId, itemId, { quantityDelta }))
            .expect(403);
          expect(body.message).toContain('Integras o apoyas esta unidad móvil');
        }
        expect(await onHand(itemId, unitId)).toEqual([['NEW', 10]]);

        // Su unidad sí; una bodega o la unidad de otros, no.
        const other = (await createUnit()).id;
        for (const locationId of [harness.warehouse, other]) {
          const elsewhere = await stocked(locationId);
          await person.post('adjustments', adjustment(locationId, elsewhere)).expect(201);
        }
      },
    );

    it.each(['CYCLE_COUNT', 'DAMAGE', 'INITIAL_LOAD', 'LOSS', 'FOUND', 'OTHER'])(
      'restar por «%s» en una unidad remite a Bajas; sumar, o restar en una bodega, sigue igual',
      async (reason) => {
        const { id } = await createUnit();
        const itemId = await stocked(id);
        const { body } = await asAdmin()
          .post('adjustments', adjustment(id, itemId, { reason }))
          .expect(400);
        expect(body.message).toContain('Bajas');
        await asAdmin()
          .post('adjustments', adjustment(id, itemId, { reason, quantityDelta: 2 }))
          .expect(201);
        expect(await onHand(itemId, id)).toEqual([['NEW', 12]]);

        const stored = await stocked(harness.warehouse);
        await asAdmin()
          .post('adjustments', adjustment(harness.warehouse, stored, { reason }))
          .expect(201);
      },
    );

    it('corregir hacia abajo lo hace quien no integra la unidad', async () => {
      const { id } = await createUnit();
      const itemId = await stocked(id);
      await asAdmin().post('adjustments', adjustment(id, itemId)).expect(201);
      expect(await onHand(itemId, id)).toEqual([['NEW', 9]]);
    });

    it('repetir un ajuste registrado responde lo mismo aunque después entre a la unidad', async () => {
      const { id } = await createUnit();
      const itemId = await stocked(id);
      const helper = await technician();
      const person = await promote(helper);
      const body = adjustment(id, itemId);
      const first = await person.post('adjustments', body).expect(201);
      await sql(START_SUPPORT, [tenantId, helper, id, harness.admin, day(1)]);
      const again = await person.post('adjustments', body).expect(201);
      expect(again.body.movement.id).toBe(first.body.movement.id);
      await person.post('adjustments', adjustment(id, itemId)).expect(403);
      expect(await onHand(itemId, id)).toEqual([['NEW', 9]]);
    });

    it('la pertenencia se mira con la unidad bloqueada: quien entró mientras esperaba no ajusta', async () => {
      const { id } = await createUnit();
      const itemId = await stocked(id);
      const countId = await counted(id, { [`${itemId}:NEW`]: 11 });
      const helper = await technician();
      const person = await promote(helper);
      const results = await holdWhile(
        harness.dataSource,
        harness.tenant.schemaName,
        async (manager) => {
          await manager.query('SELECT id FROM stock_locations WHERE id = $1 FOR UPDATE', [id]);
          await manager.query(START_SUPPORT, [tenantId, helper, id, harness.admin, day(1)]);
        },
        [
          async () => (await person.post('adjustments', adjustment(id, itemId))).status,
          async () => (await close(countId, person)).status,
          ...EXITS.map(([, path, route]) => async () => {
            const body = { itemId, quantity: 1, ...route(id, harness.warehouse) };
            return (await person.post(path, body)).status;
          }),
        ],
      );
      expect(results.map((result) => 'value' in result && result.value)).toEqual([
        403, 403, 403, 403, 403,
      ]);
      expect(await onHand(itemId, id)).toEqual([['NEW', 10]]);
    });
  });

  /** Salidas de una ubicación; `to` solo cuenta en las que tienen destino. */
  const EXITS: Array<[string, string, (from: string, to: string) => object]> = [
    ['venta', 'movements/sale', (locationId) => ({ locationId, commercialRefId: 'VENTA-1' })],
    [
      'traslado',
      'transfers',
      (sourceLocationId, destinationLocationId) => ({
        sourceLocationId,
        destinationLocationId,
        handoffReference: 'ACTA',
      }),
    ],
    [
      'devolución',
      'returns',
      (sourceLocationId, destinationLocationId) => ({ sourceLocationId, destinationLocationId }),
    ],
  ];
  const bodega = (type = 'OFFICE_STOCK') =>
    one(
      `INSERT INTO stock_locations (tenant_id, code, name, type, status)
       VALUES ($1, $2, $2, $3, 'ACTIVE') RETURNING id`,
      [tenantId, `BOD-${harness.nextSequence()}`, type],
    );
  async function equipment(locationId: string, status?: string) {
    const serializedAssetId = await harness.asset(locationId, status);
    const [row] = (await sql(
      `SELECT inventory_item_id AS "itemId", serial_number AS "serialNumber"
         FROM serialized_assets WHERE id = $1`,
      [serializedAssetId],
    )) as [{ itemId: string; serialNumber: string }];
    return { serializedAssetId, ...row };
  }

  describe.each(EXITS)('%s', (name, path, route) => {
    const output = (from: string, to: string, body: object) => ({
      quantity: 1,
      idempotencyKey: randomUUID(),
      ...route(from, to),
      ...body,
    });
    // La devolución de un equipo dice cómo llega.
    const arrival = name === 'devolución' ? { targetStatus: 'IN_TRANSIT' } : {};

    it.each(PARTIES)(
      'no saca material de su unidad quien responde por ella (%s): 403',
      async (kind) => {
        const { unitId, person } = await party(kind);
        const itemId = await stocked(unitId);
        const to = await bodega();
        const { body } = await person.post(path, output(unitId, to, { itemId })).expect(403);
        expect(body.message).toContain('Integras o apoyas esta unidad móvil');
        expect(await onHand(itemId, unitId)).toEqual([['NEW', 10]]);

        // Desde una bodega o la unidad de otros, y quien no integra la unidad, como siempre.
        for (const from of [harness.warehouse, (await createUnit()).id]) {
          await person.post(path, output(from, to, { itemId: await stocked(from) })).expect(201);
        }
        await asAdmin()
          .post(path, output(unitId, to, { itemId }))
          .expect(201);
        expect(await onHand(itemId, unitId)).toEqual([['NEW', 9]]);
      },
    );

    it('un equipo de su unidad no sale indicando otra ubicación', async () => {
      const { unitId, person } = await party('auxiliar');
      const { itemId, serializedAssetId, serialNumber } = await equipment(
        unitId,
        name === 'devolución' ? 'ASSIGNED_TO_TECHNICIAN' : 'AVAILABLE',
      );
      const to = await bodega();
      for (const serial of [{ serializedAssetId }, { serialNumber }]) {
        const body = { itemId, ...serial, ...arrival };
        await person.post(path, output(unitId, to, body)).expect(403);
        await person.post(path, output(harness.warehouse, to, body)).expect(400);
      }
      expect(await onHand(itemId, unitId)).toEqual([['NEW', 1]]);
      await asAdmin()
        .post(path, output(unitId, to, { itemId, serializedAssetId, ...arrival }))
        .expect(201);
    });

    it('repetir un registro ya hecho responde lo mismo aunque después entre a la unidad', async () => {
      const { id } = await createUnit();
      const itemId = await stocked(id);
      const helper = await technician();
      const person = await promote(helper);
      const to = await bodega();
      const body = output(id, to, { itemId });
      const first = await person.post(path, body).expect(201);
      await sql(START_SUPPORT, [tenantId, helper, id, harness.admin, day(1)]);
      const again = await person.post(path, body).expect(201);
      expect(again.body.movement.id).toBe(first.body.movement.id);
      await person.post(path, output(id, to, { itemId })).expect(403);
      expect(await onHand(itemId, id)).toEqual([['NEW', 9]]);
    });
  });

  describe('entre unidades, clientes y tránsito', () => {
    it('no pasa material de su unidad a otra; de la otra a la suya, sí', async () => {
      const { unitId, person } = await party('responsable');
      const other = (await createUnit()).id;
      const move = (from: string, to: string, itemId: string) =>
        person.post('transfers', {
          itemId,
          quantity: 1,
          sourceLocationId: from,
          destinationLocationId: to,
          handoffReference: 'ACTA',
        });
      await move(unitId, other, await stocked(unitId)).expect(403);
      await move(other, unitId, await stocked(other)).expect(201);
      await move(harness.warehouse, unitId, await stocked(harness.warehouse)).expect(201);
    });

    it('no retira a tránsito un equipo de su unidad; ya en tránsito o en un cliente, lo recibe', async () => {
      const { unitId, person } = await party('auxiliar');
      const { serialNumber: _serial, ...held } = await equipment(unitId, 'ASSIGNED_TO_TECHNICIAN');
      const send = {
        ...held,
        sourceLocationId: unitId,
        destinationLocationId: harness.warehouse,
        targetStatus: 'IN_TRANSIT',
      };
      await person.post('returns', send).expect(403);
      await asAdmin().post('returns', send).expect(201);
      await person.post('returns', { ...send, targetStatus: 'IN_TESTING' }).expect(201);
      expect(await onHand(held.itemId, harness.warehouse)).toEqual([['NEW', 1]]);

      const site = await bodega('CUSTOMER_SITE');
      const { serialNumber: _other, ...installed } = await equipment(site, 'INSTALLED_COMODATO');
      await person
        .post('returns', {
          ...installed,
          sourceLocationId: site,
          destinationLocationId: harness.warehouse,
          targetStatus: 'IN_TRANSIT',
        })
        .expect(201);
    });
  });

  describe('consumo interno', () => {
    const consumption = (locationId: string, itemId: string, body: object = {}) => ({
      itemId,
      locationId,
      quantity: 1,
      costCenterRefId: 'CC-1',
      reason: 'Uso',
      idempotencyKey: randomUUID(),
      ...body,
    });
    const path = 'movements/internal-consumption';

    it('nadie lo registra desde una unidad, tampoco con serial; desde una bodega sigue igual', async () => {
      const { unitId, person } = await party('auxiliar');
      const itemId = await stocked(unitId);
      const { serializedAssetId, itemId: serialItem } = await equipment(unitId);
      for (const client of [person, asAdmin()]) {
        const { body } = await client.post(path, consumption(unitId, itemId)).expect(400);
        expect(body.message).toContain('Devuelve antes el material a una bodega');
        await client.post(path, consumption(unitId, serialItem, { serializedAssetId })).expect(400);
        await client
          .post(path, consumption(harness.warehouse, serialItem, { serializedAssetId }))
          .expect(400);
        const stored = await stocked(harness.warehouse);
        await client.post(path, consumption(harness.warehouse, stored)).expect(201);
      }
      expect(await onHand(itemId, unitId)).toEqual([['NEW', 10]]);
      expect(await onHand(serialItem, unitId)).toEqual([['NEW', 1]]);
    });

    it('repetir uno registrado antes de esta regla devuelve su movimiento', async () => {
      const { id } = await createUnit();
      const itemId = await stocked(id);
      const body = consumption(id, itemId);
      const { movement } = await harness.inTenant(() =>
        harness.inSchema(({ manager }) =>
          harness.services.ledger.recordMovementWithManager(
            manager,
            tenantId,
            {
              origin: StockMovementOrigin.INTERNAL_CONSUMPTION,
              originContext: path.replace('movements/', 'inventory.'),
              originRefId: 'CC-1',
              idempotencyKey: body.idempotencyKey,
              notes: 'Uso',
              lines: [{ itemId, locationId: id, quantity: -1, lotId: null }],
            },
            { sub: harness.admin },
          ),
        ),
      );
      const again = await asAdmin().post(path, body).expect(201);
      expect(again.body.movement.id).toBe(movement.id);
      await asAdmin().post(path, consumption(id, itemId)).expect(400);
      expect(await onHand(itemId, id)).toEqual([['NEW', 9]]);
    });
  });

  // ADR-123: cambiar de categoría se trata como la desactivación; no cierra la pertenencia.
  it.each([UserRole.ADMIN, UserRole.WAREHOUSE])(
    'quien pasa de Técnico a %s sigue como integrante y D11 le aplica',
    async (role) => {
      const assistant = await technician();
      const { id } = await createUnit({ assistantUserIds: [assistant] });
      const itemId = await stocked(id);
      const person = await promote(assistant, role);

      expect(await harness.periods(id)).toContainEqual(
        expect.objectContaining({ user_id: assistant, role: 'ASSISTANT', ended_at: null }),
      );
      for (const [, path, route] of EXITS.filter(([name]) => name !== 'venta')) {
        const body = { itemId, quantity: 1, ...route(id, harness.warehouse) };
        const refused = await person.post(path, body).expect(403);
        expect(refused.body.message).toContain('Integras o apoyas esta unidad móvil');
      }
      expect(await onHand(itemId, id)).toEqual([['NEW', 10]]);
    },
  );

  describe('cierre de un conteo', () => {
    it.each(PARTIES)('no lo cierra quien responde por la unidad (%s): 403', async (kind) => {
      const { unitId, person } = await party(kind);
      const itemId = await stocked(unitId);
      const countId = await counted(unitId, { [`${itemId}:NEW`]: 12 });
      const { body } = await close(countId, person).expect(403);
      expect(body.message).toContain('Integras o apoyas esta unidad móvil');
      await close(countId).expect(201);
      // Ya cerrado responde lo guardado, como siempre.
      expect((await close(countId, person).expect(201)).body.status).toBe('CLOSED');
      expect(await onHand(itemId, unitId)).toEqual([['NEW', 12]]);
    });

    it('con un faltante no cierra y nombra los productos; aprobada su baja, cierra', async () => {
      const { id } = await createUnit();
      const [missing, complete, extra] = [await stocked(id), await stocked(id), await stocked(id)];
      const countId = await counted(id, {
        [`${missing}:NEW`]: 7,
        [`${complete}:NEW`]: 10,
        [`${extra}:NEW`]: 11,
      });
      const nameOf = (itemId: string) =>
        one('SELECT name AS id FROM inventory_items WHERE id = $1', [itemId]);

      const { body } = await close(countId).expect(409);
      expect(body.message).toContain(await nameOf(missing));
      expect(body.message).toContain('baja');
      for (const itemId of [complete, extra]) {
        expect(body.message).not.toContain(await nameOf(itemId));
      }
      expect(await onHand(extra, id)).toEqual([['NEW', 10]]);
      expect((await asAdmin().get(`counts/${countId}`).expect(200)).body.status).toBe('COUNTING');

      const request = await asAdmin()
        .post('write-offs', {
          itemId: missing,
          locationId: id,
          quantity: 3,
          reason: 'LOST',
          occurredOn: day(),
        })
        .expect(201);
      // Solicitada no basta: el material sigue en existencias.
      await close(countId).expect(409);
      await (await newAdmin()).post(`write-offs/${request.body.id}/approve`).expect(201);
      expect((await close(countId).expect(201)).body.status).toBe('CLOSED');
      expect(await onHand(missing, id)).toEqual([['NEW', 7]]);
      expect(await onHand(extra, id)).toEqual([['NEW', 11]]);
    });

    it('un cambio de condición con el mismo total cierra; si además falta, no', async () => {
      const { id } = await createUnit();
      const itemId = await stocked(id);
      await stock(itemId, id, 2, 'DAMAGED');
      const short = await counted(id, { [`${itemId}:NEW`]: 7, [`${itemId}:DAMAGED`]: 4 });
      await close(short).expect(409);
      const even = await counted(id, { [`${itemId}:NEW`]: 7, [`${itemId}:DAMAGED`]: 5 });
      await close(even).expect(201);
      expect(await onHand(itemId, id)).toEqual([
        ['DAMAGED', 5],
        ['NEW', 7],
      ]);
    });

    it('lo que faltaba en un lote y sobraba en otro del mismo producto cierra', async () => {
      const { id } = await createUnit();
      const itemId = await item('CONSUMABLE');
      for (const lot of ['L-1', 'L-2']) {
        const lotId = await one(
          'INSERT INTO stock_lots (tenant_id, item_id, lot_number) VALUES ($1, $2, $3) RETURNING id',
          [tenantId, itemId, lot],
        );
        await sql(
          `INSERT INTO stock_balances
             (tenant_id, item_id, location_id, lot_id, condition, quantity_on_hand, quantity_reserved)
           VALUES ($1, $2, $3, $4, 'NEW', 5, 0)`,
          [tenantId, itemId, id, lotId],
        );
      }
      const { body } = await asAdmin().post('counts', { locationId: id }).expect(201);
      const [first, second] = body.lines as Array<{ id: string }>;
      const count = (countedQty: number) =>
        asAdmin()
          .patch(`counts/${body.id}`, {
            lines: [
              { id: first!.id, countedQty: 4.7 },
              { id: second!.id, countedQty },
            ],
          })
          .expect(200);
      await count(5.29);
      await close(body.id).expect(409);
      await count(5.3);
      await close(body.id).expect(201);
      expect(await onHand(itemId, id)).toEqual([['NEW', 10]]);
    });

    it('en una bodega un faltante sigue ajustándose al cerrar', async () => {
      const itemId = await stocked(harness.warehouse);
      const { body } = await asAdmin()
        .post('counts', { locationId: harness.warehouse })
        .expect(201);
      const line = body.lines.find((entry: { itemId: string }) => entry.itemId === itemId);
      await asAdmin()
        .patch(`counts/${body.id}`, { lines: [{ id: line.id, countedQty: 6 }] })
        .expect(200);
      await close(body.id).expect(201);
      expect(await onHand(itemId, harness.warehouse)).toEqual([['NEW', 6]]);
    });
  });
});
