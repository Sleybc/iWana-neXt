/**
 * Relevo, apoyo, ausencia, diferencias y «nadie es juez y parte» de unidades móviles (ADR-123, B3)
 * por HTTP y contra PostgreSQL real.
 *
 * Ejecutar (la base debe ser desechable), desde apps/api:
 *   DB_NAME=test pnpm exec jest --config jest.integration.config.js --runInBand src/modules/inventory/tests/mobile-unit-changes.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import {
  ExecutionOrderItemAction,
  InventoryDisposition,
  UserRole,
  type MobileUnitContentLine,
  type MobileUnitDetail,
  type MyUnitConfirmation,
} from '@iwana/shared';
import { HARNESS_TIMEZONE, createMobileUnitsHarness } from './helpers/mobile-units-harness.fixture';
import { holdWhile } from './support/hold-while';

const enabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const day = (offset = 0) =>
  new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', {
    timeZone: HARNESS_TIMEZONE,
  });

(enabled ? describe : describe.skip)('cambios de una unidad móvil (DB real)', () => {
  const harness = createMobileUnitsHarness('unit_changes');
  const { tenantId, sql, one, user, promote, item, balance, asset, as, asAdmin, createUnit } =
    harness;
  type Client = ReturnType<typeof as>;

  const technician = () => user(UserRole.TECHNICIAN);
  const tech = (id: string) => as(id, UserRole.TECHNICIAN);

  async function unit(body: object = {}) {
    const lead = await technician();
    const assistant = await technician();
    const { id } = await createUnit({ leadUserId: lead, assistantUserIds: [assistant], ...body });
    return { id: id as string, lead, assistant };
  }
  async function stocked(locationId: string, quantity = 10): Promise<string> {
    const itemId = await item('CONSUMABLE');
    await balance(itemId, locationId, quantity);
    return itemId;
  }
  const detail = async (unitId: string): Promise<MobileUnitDetail> =>
    (await asAdmin().get(`mobile-units/${unitId}`).expect(200)).body;

  /** Conteo completo: lo que no se nombra se cuenta igual a lo esperado. */
  const counted = (
    contents: MobileUnitContentLine[],
    { quantities = {}, absent = [] }: { quantities?: Record<string, number>; absent?: string[] },
  ) => ({
    assets: contents
      .filter(({ serializedAssetId }) => serializedAssetId)
      .map(({ serializedAssetId }) => ({
        serializedAssetId,
        present: !absent.includes(serializedAssetId!),
      })),
    stock: contents
      .filter(({ serializedAssetId }) => !serializedAssetId)
      .map(({ itemId, lotId, condition, quantity }) => ({
        itemId,
        lotId,
        condition,
        countedQuantity: quantities[itemId] ?? Number(quantity),
      })),
  });
  async function openHandover(
    unitId: string,
    team: { leadUserId: string; assistantUserIds?: string[] },
    count: Parameters<typeof counted>[1] = {},
    client: Client = asAdmin(),
  ) {
    const { contents, contentsVersion } = await detail(unitId);
    return client.post(`mobile-units/${unitId}/handovers`, {
      ...team,
      contentsVersion,
      ...counted(contents, count),
    });
  }
  async function handover(...args: Parameters<typeof openHandover>): Promise<string> {
    const response = await openHandover(...args);
    expect([response.status, response.body.message]).toEqual([201, undefined]);
    return (response.body as MobileUnitDetail).handovers![0]!.id;
  }
  const support = async (hostId: string, userId: string, expectedReturnOn = day(3)) => {
    const { body } = await asAdmin()
      .post(`mobile-units/${hostId}/supports`, { userId, expectedReturnOn })
      .expect(201);
    return (body as MobileUnitDetail).absences!.find(({ person }) => person.userId === userId)!.id;
  };
  const away = async (unitId: string, userId: string) => {
    const { body } = await asAdmin()
      .post(`mobile-units/${unitId}/absences`, { userId, expectedReturnOn: day(1) })
      .expect(201);
    return (body as MobileUnitDetail).absences!.find(({ person }) => person.userId === userId)!.id;
  };
  const mine = async (userId: string): Promise<MyUnitConfirmation[]> =>
    (await tech(userId).get('my-unit').expect(200)).body.confirmations;
  const task = async (userId: string, subject: string) =>
    (await mine(userId)).find((entry) => entry.subject === subject)!;
  const confirm = async (userId: string, subject: string) => {
    const { id, version } = await task(userId, subject);
    return tech(userId)
      .post(`my-unit/confirmations/${id}/confirm`, version ? { version } : undefined)
      .expect(200);
  };
  const differ = async (userId: string, subject: string) => {
    const { id, version } = await task(userId, subject);
    await tech(userId)
      .post(`my-unit/confirmations/${id}/difference`, {
        note: 'No coincide',
        ...(version ? { version } : {}),
      })
      .expect(200);
    return id;
  };
  const statusOf = async (id: string) =>
    (await sql(`SELECT status FROM mobile_unit_confirmations WHERE id = $1`, [id]))[0]!['status'];
  const actionsOf = async (id: string) =>
    (
      await sql<{ action: string }>(
        `SELECT action FROM mobile_unit_confirmation_events WHERE confirmation_id = $1 ORDER BY occurred_at`,
        [id],
      )
    ).map(({ action }) => action);
  const team = async (unitId: string) =>
    (await detail(unitId)).team!.members.map(({ userId, role }) => [userId, role]);
  const writeOffs = (unitId: string) =>
    sql(
      `SELECT item_id, serialized_asset_id, quantity::float AS quantity, reason, status,
              requested_by_user_id, handover_id, occurred_on::text AS occurred_on, responders
         FROM inventory_write_offs WHERE location_id = $1 ORDER BY serialized_asset_id NULLS LAST`,
      [unitId],
    );
  const deliver = async (unitId: string) => {
    const itemId = await stocked(harness.warehouse);
    const { body } = await asAdmin()
      .post('transfers', {
        itemId,
        quantity: 2,
        sourceLocationId: harness.warehouse,
        destinationLocationId: unitId,
        handoffReference: 'ACTA',
      })
      .expect(201);
    return body.movement.id as string;
  };
  const consume = (unitId: string, technicianId: string, itemId: string, quantity: number) =>
    harness.inTenant(() =>
      harness.services.ledger.recordExecutionOrderMovementForInventoryRequest(
        {
          executionOrderId: randomUUID(),
          technicianCustodyId: technicianId,
          quantity,
          itemId,
          action: ExecutionOrderItemAction.INSTALL,
          finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
          subscriberId: randomUUID(),
        } as never,
        { sub: technicianId },
        unitId,
        async () => undefined,
      ),
    );

  beforeAll(() => harness.start(), 300_000);
  afterAll(() => harness.stop(), 60_000);

  describe('relevo', () => {
    it('sin contar algo, contando de más o sin cambios → 400; si la lista cambió → 409', async () => {
      const target = await unit();
      const itemId = await stocked(target.id);
      await asset(target.id, 'ASSIGNED_TO_TECHNICIAN');
      const next = await technician();
      const { contents, contentsVersion } = await detail(target.id);
      const full = { leadUserId: next, contentsVersion, ...counted(contents, {}) };
      const path = `mobile-units/${target.id}/handovers`;
      const [line] = full.stock;
      for (const body of [
        { ...full, stock: [] },
        { ...full, assets: [] },
        { ...full, stock: [line, line] },
        { ...full, stock: [{ ...line, itemId: randomUUID() }] },
        { ...full, stock: [{ ...line, countedQuantity: 11 }] },
        { ...full, leadUserId: target.lead, assistantUserIds: [target.assistant] },
      ]) {
        await asAdmin().post(path, body).expect(400);
      }
      await consume(target.id, target.lead, itemId, 1);
      await asAdmin().post(path, full).expect(409);
      expect((await detail(target.id)).handoverOpen).toBe(false);
    });

    it('cambia el equipo solo al cerrar, en un mismo instante, y cada faltante deja su baja con los de antes', async () => {
      const target = await unit();
      const itemId = await stocked(target.id);
      const kept = await asset(target.id, 'ASSIGNED_TO_TECHNICIAN');
      const lost = await asset(target.id, 'ASSIGNED_TO_TECHNICIAN');
      const next = await technician();
      const id = await handover(
        target.id,
        { leadUserId: next, assistantUserIds: [target.assistant] },
        { quantities: { [itemId]: 7.5 }, absent: [lost] },
      );

      const seen = await task(next, 'HANDOVER');
      expect(seen).toMatchObject({
        status: 'PENDING',
        handover: {
          nextLead: { userId: next },
          leaving: [{ userId: target.lead }],
          entering: [{ userId: next }],
        },
      });
      expect(seen.missing.map(({ quantity }) => quantity).sort()).toEqual(['1.00', '2.50']);
      expect(seen.lines.map(({ quantity }) => quantity).sort()).toEqual(['1.00', '7.50']);

      await confirm(target.lead, 'HANDOVER');
      await confirm(target.assistant, 'HANDOVER');
      expect(await team(target.id)).toEqual([
        [target.lead, 'LEAD'],
        [target.assistant, 'ASSISTANT'],
      ]);
      expect(await writeOffs(target.id)).toEqual([]);

      await confirm(next, 'HANDOVER');
      expect(await team(target.id)).toEqual([
        [next, 'LEAD'],
        [target.assistant, 'ASSISTANT'],
      ]);
      const [unitRow] = await sql(`SELECT responsible_ref_id FROM stock_locations WHERE id = $1`, [
        target.id,
      ]);
      expect(unitRow).toEqual({ responsible_ref_id: next });
      expect(
        await sql(
          `SELECT DISTINCT current_responsible_ref_id AS id FROM serialized_assets WHERE id = ANY($1::uuid[])`,
          [[kept, lost]],
        ),
      ).toEqual([{ id: next }]);
      expect(
        await sql(
          `SELECT COUNT(DISTINCT at)::int AS instants FROM (
             SELECT ended_at AS at FROM mobile_unit_members WHERE location_id = $1 AND ended_at IS NOT NULL
             UNION ALL SELECT started_at FROM mobile_unit_members WHERE handover_id = $2
             UNION ALL SELECT closed_at FROM mobile_unit_handovers WHERE id = $2) t`,
          [target.id, id],
        ),
      ).toEqual([{ instants: 1 }]);

      const requests = await writeOffs(target.id);
      expect(requests).toEqual([
        expect.objectContaining({ serialized_asset_id: lost, quantity: 1 }),
        expect.objectContaining({ item_id: itemId, serialized_asset_id: null, quantity: 2.5 }),
      ]);
      for (const request of requests) {
        expect(request).toMatchObject({
          reason: 'LOST',
          status: 'PENDING_APPROVAL',
          requested_by_user_id: harness.admin,
          handover_id: id,
          occurred_on: day(),
          responders: {
            side: null,
            teams: [
              {
                people: [
                  { userId: target.lead, role: 'LEAD' },
                  { userId: target.assistant, role: 'ASSISTANT' },
                ],
              },
            ],
          },
        });
      }

      // Otro relevo no toca lo guardado (D6). Lo perdido sigue en la lista hasta aprobar su baja.
      await handover(target.id, { leadUserId: target.assistant }, { absent: [lost] });
      await confirm(next, 'HANDOVER');
      await confirm(target.assistant, 'HANDOVER');
      expect(await writeOffs(target.id)).toEqual(requests);
      expect(await team(target.id)).toEqual([[target.assistant, 'LEAD']]);
    });

    it.each([
      ['todo el faltante', 3, []],
      ['una parte', 1, [2]],
    ])('un consumo entre conteo y cierre descuenta %s', async (_name, used, expected) => {
      const target = await unit();
      const itemId = await stocked(target.id);
      const next = await technician();
      await handover(target.id, { leadUserId: next }, { quantities: { [itemId]: 7 } });
      await consume(target.id, target.lead, itemId, used);
      for (const id of [target.lead, target.assistant, next]) await confirm(id, 'HANDOVER');
      expect((await writeOffs(target.id)).map(({ quantity }) => quantity)).toEqual(expected);
    });

    it('el equipo que ya tenía una baja pendiente no abre otra', async () => {
      const target = await unit();
      const lost = await asset(target.id, 'ASSIGNED_TO_TECHNICIAN');
      await asAdmin()
        .post('write-offs', {
          serializedAssetId: lost,
          locationId: target.id,
          reason: 'LOST',
          occurredOn: day(),
        })
        .expect(201);
      const next = await technician();
      await handover(target.id, { leadUserId: next }, { absent: [lost] });
      for (const id of [target.lead, target.assistant, next]) await confirm(id, 'HANDOVER');
      expect(await team(target.id)).toEqual([[next, 'LEAD']]);
      expect(await writeOffs(target.id)).toHaveLength(1);
    });

    it('un faltante ya pedido en otro relevo no se pide dos veces; lo nuevo que falte, sí', async () => {
      const target = await unit();
      const itemId = await stocked(target.id);
      const [second, third] = [await technician(), await technician()];
      const quantities = async () =>
        (await writeOffs(target.id)).map(({ quantity }) => quantity).sort();
      await handover(target.id, { leadUserId: second }, { quantities: { [itemId]: 6 } });
      for (const id of [target.lead, target.assistant, second]) await confirm(id, 'HANDOVER');
      expect(await quantities()).toEqual([4]);

      await handover(target.id, { leadUserId: third }, { quantities: { [itemId]: 6 } });
      for (const id of [second, third]) await confirm(id, 'HANDOVER');
      expect(await quantities()).toEqual([4]);

      await handover(target.id, { leadUserId: second }, { quantities: { [itemId]: 5 } });
      for (const id of [third, second]) await confirm(id, 'HANDOVER');
      expect(await quantities()).toEqual([1, 4]);
    });

    it.each([
      ['STOLEN', []],
      ['DAMAGED', [4]],
      ['OTHER', [4]],
    ])(
      'una baja pendiente por %s: lo que ya no está se descuenta y lo que sigue allí no',
      async (reason, expected) => {
        const target = await unit();
        const itemId = await stocked(target.id);
        const requested = { itemId, locationId: target.id, quantity: 4, reason, occurredOn: day() };
        await asAdmin().post('write-offs', requested).expect(201);
        const next = await technician();
        await handover(target.id, { leadUserId: next }, { quantities: { [itemId]: 6 } });
        for (const id of [target.lead, target.assistant, next]) await confirm(id, 'HANDOVER');
        expect(
          (await writeOffs(target.id))
            .filter(({ handover_id }) => handover_id)
            .map(({ quantity }) => quantity),
        ).toEqual(expected);
      },
    );

    it('al cambiar el responsable, sus equipos quedan a cargo de un técnico', async () => {
      const target = await unit();
      const assetId = await asset(target.id, 'ASSIGNED_TO_TECHNICIAN');
      const next = await technician();
      await handover(target.id, { leadUserId: next });
      for (const id of [target.lead, target.assistant, next]) await confirm(id, 'HANDOVER');
      expect(
        await sql(
          `SELECT current_responsible_type AS type, current_responsible_ref_id AS id
             FROM serialized_assets WHERE id = $1`,
          [assetId],
        ),
      ).toEqual([{ type: 'TECHNICIAN', id: next }]);
    });

    it('quien sigue y está fuera no frena el cierre y confirma al volver', async () => {
      const target = await unit();
      await stocked(target.id);
      const absence = await away(target.id, target.assistant);
      const next = await technician();
      await handover(target.id, { leadUserId: next, assistantUserIds: [target.assistant] });
      const { id } = await task(target.assistant, 'HANDOVER');
      expect(await statusOf(id)).toBe('ON_RETURN');
      await confirm(target.lead, 'HANDOVER');
      await confirm(next, 'HANDOVER');
      expect(await team(target.id)).toEqual([
        [next, 'LEAD'],
        [target.assistant, 'ASSISTANT'],
      ]);
      await asAdmin().post(`mobile-units/absences/${absence}/end`).expect(200);
      expect(await statusOf(id)).toBe('PENDING');
      await confirm(target.assistant, 'HANDOVER');
      expect(await actionsOf(id)).toEqual(['RETURN', 'CONFIRM']);
    });

    it('quien queda fuera con el relevo abierto deja de frenarlo', async () => {
      const target = await unit();
      await stocked(target.id);
      const next = await technician();
      await handover(target.id, { leadUserId: next, assistantUserIds: [target.assistant] });
      await confirm(target.lead, 'HANDOVER');
      await confirm(next, 'HANDOVER');
      const { id } = await task(target.assistant, 'HANDOVER');
      await away(target.id, target.assistant);
      expect(await statusOf(id)).toBe('ON_RETURN');
      expect((await detail(target.id)).lead?.userId).toBe(next);
    });

    it.each(['absences', 'supports'])(
      'quien sale no se marca fuera ni se envía a apoyar con el relevo abierto (%s): 409',
      async (route) => {
        const target = await unit();
        const destination = route === 'absences' ? target : await unit();
        await stocked(target.id);
        await handover(target.id, { leadUserId: target.lead });
        await confirm(target.lead, 'HANDOVER');
        const { id } = await task(target.assistant, 'HANDOVER');
        const { body } = await asAdmin()
          .post(`mobile-units/${destination.id}/${route}`, {
            userId: target.assistant,
            expectedReturnOn: day(1),
          })
          .expect(409);
        expect(body.message).toMatch(/sale de Unidad \d+ con un relevo abierto/);
        expect(await statusOf(id)).toBe('PENDING');
        expect((await detail(target.id)).handoverOpen).toBe(true);
        const { body: people } = await asAdmin().get('mobile-units/people').expect(200);
        expect(
          people.data.find(({ userId }: { userId: string }) => userId === target.assistant)
            .supportUnavailableReason,
        ).toMatch(/sale de/i);
      },
    );

    it('quien entra y no confirma no queda como integrante; el próximo responsable sí debe confirmar', async () => {
      const target = await unit();
      await stocked(target.id);
      const [next, entering] = [await technician(), await technician()];
      await handover(target.id, { leadUserId: next, assistantUserIds: [entering] });
      await confirm(target.lead, 'HANDOVER');
      await confirm(target.assistant, 'HANDOVER');
      const without = async (userId: string) =>
        asAdmin().post(
          `mobile-units/confirmations/${(await task(userId, 'HANDOVER')).id}/close-without`,
          { reason: 'No se presentó' },
        );
      expect((await without(next)).status).toBe(409);
      expect((await without(entering)).status).toBe(200);
      expect(await team(target.id)).toEqual([
        [target.lead, 'LEAD'],
        [target.assistant, 'ASSISTANT'],
      ]);
      await confirm(next, 'HANDOVER');
      expect(await team(target.id)).toEqual([[next, 'LEAD']]);
      // Quedó libre para otra unidad.
      await createUnit({ leadUserId: entering });
    });

    it('quien sale y no confirma se cierra con motivo; sus entregas quedan «salió sin confirmar»', async () => {
      const target = await unit();
      const movementId = await deliver(target.id);
      const next = await technician();
      await handover(target.id, { leadUserId: next, assistantUserIds: [target.assistant] });
      await confirm(next, 'HANDOVER');
      await confirm(target.assistant, 'HANDOVER');
      const { id } = await task(target.lead, 'HANDOVER');
      const path = `mobile-units/confirmations/${id}/close-without`;
      await asAdmin().post(path).expect(400);
      await asAdmin().post(path, { reason: '  ' }).expect(400);
      const { body } = await asAdmin().post(path, { reason: 'Ya no trabaja aquí' }).expect(200);
      expect(body).toMatchObject({ handoverOpen: false, lead: { userId: next } });
      expect(body.handovers[0].confirmations).toContainEqual(
        expect.objectContaining({
          userId: target.lead,
          status: 'CLOSED_WITHOUT',
          closeNote: 'Ya no trabaja aquí',
        }),
      );
      await asAdmin().post(path, { reason: 'Otra vez' }).expect(409);
      const deliveries = await sql<{ id: string; user_id: string; status: string }>(
        `SELECT id, user_id, status FROM mobile_unit_confirmations WHERE movement_id = $1`,
        [movementId],
      );
      const own = deliveries.find(({ user_id }) => user_id === target.lead)!;
      expect(own.status).toBe('LEFT_UNCONFIRMED');
      expect(await actionsOf(own.id)).toEqual(['LEAVE']);
      expect(deliveries.find(({ user_id }) => user_id === target.assistant)!.status).toBe(
        'PENDING',
      );
      // Una entrega no se cierra por esta vía.
      const other = deliveries.find(({ user_id }) => user_id === target.assistant)!;
      await asAdmin()
        .post(`mobile-units/confirmations/${other.id}/close-without`, { reason: 'x' })
        .expect(409);
    });

    it('sin contenido se cierra en el acto', async () => {
      const target = await unit();
      const next = await technician();
      const { body } = await await openHandover(target.id, { leadUserId: next });
      expect(body).toMatchObject({ handoverOpen: false, lead: { userId: next } });
      expect(body.handovers).toEqual([
        expect.objectContaining({ status: 'CLOSED', confirmations: [] }),
      ]);
      expect(await team(target.id)).toEqual([[next, 'LEAD']]);
    });

    it('descartarlo exige motivo, conserva lo confirmado y permite contar de nuevo', async () => {
      const target = await unit();
      await stocked(target.id);
      const next = await technician();
      const id = await handover(target.id, { leadUserId: next });
      await confirm(next, 'HANDOVER');
      const path = `mobile-units/${target.id}/handovers/${id}/cancel`;
      await asAdmin().post(path).expect(400);
      await asAdmin()
        .post(`mobile-units/${(await unit()).id}/handovers/${id}/cancel`, { reason: 'x' })
        .expect(404);
      const { body } = await asAdmin().post(path, { reason: 'Mal contado' }).expect(200);
      expect(body.handovers[0]).toMatchObject({ status: 'CANCELLED', cancelReason: 'Mal contado' });
      expect(
        body.handovers[0].confirmations.map(({ status }: { status: string }) => status).sort(),
      ).toEqual(['CONFIRMED', 'VOIDED', 'VOIDED']);
      await asAdmin().post(path, { reason: 'Otra vez' }).expect(409);
      expect((await detail(target.id)).lead?.userId).toBe(target.lead);
      await handover(target.id, { leadUserId: next });
    });

    it('nadie queda en dos unidades: quien entra está reservado hasta que cierre o se descarte', async () => {
      const [a, b] = [await unit(), await unit()];
      await stocked(a.id);
      const next = await technician();
      const id = await handover(a.id, { leadUserId: next });
      expect((await openHandover(b.id, { leadUserId: next })).status).toBe(409);
      expect((await openHandover(b.id, { leadUserId: a.lead })).status).toBe(409);
      await asAdmin().post('mobile-units', { name: 'Otra', leadUserId: next }).expect(409);
      await asAdmin()
        .post(`mobile-units/${b.id}/supports`, { userId: next, expectedReturnOn: day() })
        .expect(409);
      const people = (await asAdmin().get('mobile-units/people').expect(200)).body.data;
      expect(people.find(({ userId }: { userId: string }) => userId === next)).toMatchObject({
        unavailableReason: expect.stringContaining('relevo'),
        supportUnavailableReason: expect.stringContaining('relevo'),
      });
      await asAdmin()
        .post(`mobile-units/${a.id}/handovers/${id}/cancel`, { reason: 'x' })
        .expect(200);
      expect((await openHandover(b.id, { leadUserId: next })).status).toBe(201);
    });

    it('un contratista no recibe auxiliares ni apoyos; quien está fuera no puede quedar a cargo', async () => {
      const target = await unit();
      const contractor = await user(UserRole.CONTRACTOR);
      const lead = { leadUserId: contractor };
      expect(
        (await openHandover(target.id, { ...lead, assistantUserIds: [target.assistant] })).status,
      ).toBe(400);
      await support(target.id, await technician());
      expect((await openHandover(target.id, lead)).status).toBe(409);
      await away(target.id, target.assistant);
      expect((await openHandover(target.id, { leadUserId: target.assistant })).status).toBe(409);
    });

    it('al salir se termina su «Fuera temporalmente», pero no su apoyo a otra unidad', async () => {
      const [target, host] = [await unit(), await unit()];
      const other = await technician();
      expect(
        (
          await openHandover(target.id, {
            leadUserId: target.lead,
            assistantUserIds: [target.assistant, other],
          })
        ).status,
      ).toBe(201);
      await away(target.id, target.assistant);
      const helping = await support(host.id, other);
      expect((await openHandover(target.id, { leadUserId: target.lead })).status).toBe(201);
      expect(
        await sql(
          `SELECT user_id FROM mobile_unit_absences
            WHERE home_location_id = $1 AND ended_at IS NULL AND voided_at IS NULL`,
          [target.id],
        ),
      ).toEqual([{ user_id: other }]);
      expect((await detail(host.id)).team!.supporters).toHaveLength(1);
      // Ya no la frena: esa persona no es de la unidad.
      await asAdmin().post(`mobile-units/${target.id}/close`).expect(200);
      await confirm(other, 'SUPPORT_START');
      await confirm(host.lead, 'SUPPORT_START');
      await asAdmin().post(`mobile-units/absences/${helping}/end`).expect(200);
    });
  });

  describe('apoyo y ausencia', () => {
    it('rechaza al responsable, a quien ya apoya, a contratistas, a la propia unidad y un regreso pasado', async () => {
      const [host, home] = [await unit(), await unit()];
      const contractor = await user(UserRole.CONTRACTOR);
      const { id: contracted } = await createUnit({ leadUserId: contractor });
      const helper = await technician();
      const post = (unitId: string, userId: string, body: object = {}) =>
        asAdmin().post(`mobile-units/${unitId}/supports`, {
          userId,
          expectedReturnOn: day(),
          ...body,
        });
      await post(host.id, home.lead).expect(409);
      await post(host.id, host.assistant).expect(409);
      await post(host.id, contractor).expect(400);
      await post(contracted, helper).expect(400);
      await post(host.id, await user(UserRole.ADMIN)).expect(400);
      await post(host.id, randomUUID()).expect(400);
      await post(host.id, helper, { expectedReturnOn: day(-1) }).expect(400);
      await post(host.id, helper, { reason: 'texto' }).expect(400);
      await post(randomUUID(), helper).expect(404);
      await post(host.id, helper).expect(201);
      await post(home.id, helper).expect(409);
      await away(home.id, home.assistant);
      await post(host.id, home.assistant).expect(409);
      const people = (await asAdmin().get('mobile-units/people').expect(200)).body.data;
      const reason = (id: string) =>
        people.find(({ userId }: { userId: string }) => userId === id).supportUnavailableReason;
      expect(reason(home.lead)).toContain('responsable');
      expect(reason(home.assistant)).toContain('fuera');
      expect(reason(contractor)).toContain('técnico');
      expect(reason(host.assistant)).toBeNull();
      expect(reason(helper)).toContain('apoyando');
    });

    it('confirman quien apoya y el responsable que recibe; lo confirmado no varía y el cierre pide otra vez', async () => {
      const [host, home] = [await unit(), await unit()];
      const itemId = await stocked(host.id);
      const id = await support(host.id, home.assistant);
      expect(await task(host.assistant, 'SUPPORT_START')).toBeUndefined();
      const seen = await task(home.assistant, 'SUPPORT_START');
      expect(seen).toMatchObject({
        unit: { id: host.id },
        supporter: { userId: home.assistant },
        lines: [expect.objectContaining({ itemId, quantity: '10.00' })],
      });
      const path = `my-unit/confirmations/${seen.id}/confirm`;
      await consume(host.id, host.lead, itemId, 1);
      // B-3: la lista cambió entre la lectura y la confirmación.
      await tech(home.assistant).post(path, { version: seen.version }).expect(409);
      await tech(home.assistant)
        .post(`my-unit/confirmations/${seen.id}/difference`, { note: 'x', version: seen.version })
        .expect(409);
      await tech(home.assistant).post(path).expect(400);
      expect((await task(home.assistant, 'SUPPORT_START')).status).toBe('PENDING');
      await confirm(home.assistant, 'SUPPORT_START');
      const stored = () =>
        sql(`SELECT start_contents FROM mobile_unit_absences WHERE id = $1`, [id]);
      const before = await stored();
      expect(before).toEqual([
        {
          start_contents: [
            expect.objectContaining({
              userId: home.assistant,
              lines: [expect.objectContaining({ itemId, quantity: '9.00' })],
            }),
          ],
        },
      ]);

      // Pedir el cierre exige que el inicio esté confirmado por ambos.
      const end = `mobile-units/absences/${id}/end`;
      await asAdmin().post(end).expect(409);
      await consume(host.id, host.lead, itemId, 1);
      expect((await task(home.assistant, 'SUPPORT_START')).lines).toMatchObject([
        { quantity: '9.00' },
      ]);
      await confirm(host.lead, 'SUPPORT_START');
      const both = await stored();
      expect((both[0]!['start_contents'] as unknown[])[0]).toEqual(
        (before[0]!['start_contents'] as unknown[])[0],
      );
      expect(both[0]!['start_contents']).toHaveLength(2);
      // Repetir lo ya confirmado no exige la versión ni cambia nada.
      await tech(home.assistant).post(path).expect(200);
      expect(await stored()).toEqual(both);

      const movementId = await deliver(home.id);
      const [waiting] = await sql<{ id: string }>(
        `SELECT id FROM mobile_unit_confirmations WHERE movement_id = $1 AND user_id = $2`,
        [movementId, home.assistant],
      );
      expect(await statusOf(waiting!.id)).toBe('ON_RETURN');

      await asAdmin().post(end).expect(200);
      await asAdmin().post(end).expect(409);
      await confirm(home.assistant, 'SUPPORT_END');
      expect((await detail(host.id)).team!.supporters).toHaveLength(1);
      await confirm(host.lead, 'SUPPORT_END');
      expect((await detail(host.id)).team!.supporters).toEqual([]);
      expect(await statusOf(waiting!.id)).toBe('PENDING');
      expect(await actionsOf(waiting!.id)).toEqual(['RETURN']);
      expect(await stored()).toEqual(both);
      expect((await detail(home.id)).absences).toEqual([
        expect.objectContaining({
          id,
          kind: 'SUPPORT',
          host: expect.objectContaining({ id: host.id }),
          home: expect.objectContaining({ id: home.id }),
          endReason: null,
        }),
      ]);
    });

    it('cerrar sin la confirmación que falta exige motivo; sin faltantes no se admite', async () => {
      const host = await unit();
      const helper = await technician();
      const id = await support(host.id, helper);
      const movementId = await deliver(host.id);
      const path = `mobile-units/absences/${id}/end`;
      await confirm(host.lead, 'SUPPORT_START');
      const { id: start } = await task(helper, 'SUPPORT_START');
      const { body } = await asAdmin().post(path, { reason: 'No llegó' }).expect(200);
      expect(body.absences[0]).toMatchObject({ endReason: 'No llegó', voidedAt: null });
      expect(body.absences[0].endedAt).not.toBeNull();
      expect(await statusOf(start)).toBe('CLOSED_WITHOUT');
      const [delivery] = await sql<{ status: string }>(
        `SELECT status FROM mobile_unit_confirmations WHERE movement_id = $1 AND user_id = $2`,
        [movementId, helper],
      );
      expect(delivery!.status).toBe('LEFT_UNCONFIRMED');
      await asAdmin().post(path, { reason: 'Otra vez' }).expect(409);

      const again = await support(host.id, helper);
      await confirm(helper, 'SUPPORT_START');
      await confirm(host.lead, 'SUPPORT_START');
      await asAdmin()
        .post(`mobile-units/absences/${again}/end`, { reason: 'Sin faltantes' })
        .expect(409);
    });

    it('anular exige motivo y solo vale antes de que confirme quien apoya', async () => {
      const [host, home] = [await unit(), await unit()];
      const id = await support(host.id, home.assistant);
      await deliver(home.id);
      const path = `mobile-units/absences/${id}/void`;
      await confirm(host.lead, 'SUPPORT_START');
      await asAdmin().post(path).expect(400);
      const { body } = await asAdmin().post(path, { reason: 'Registrado por error' }).expect(200);
      expect(body.absences[0]).toMatchObject({ voidReason: 'Registrado por error', endedAt: null });
      expect(
        body.absences[0].confirmations.map(({ status }: { status: string }) => status),
      ).toEqual(expect.arrayContaining(['CONFIRMED', 'VOIDED']));
      expect((await task(home.assistant, 'DELIVERY')).status).toBe('PENDING');
      await asAdmin().post(path, { reason: 'Otra vez' }).expect(409);

      const second = await support(host.id, home.assistant);
      await confirm(home.assistant, 'SUPPORT_START');
      await asAdmin().post(`mobile-units/absences/${second}/void`, { reason: 'Tarde' }).expect(409);
    });

    it('un regreso vencido no cierra nada, y se puede cambiar a una fecha que no haya pasado', async () => {
      const host = await unit();
      const id = await support(host.id, await technician());
      await sql(
        `UPDATE mobile_unit_absences SET expected_return_on = CURRENT_DATE - 9 WHERE id = $1`,
        [id],
      );
      expect((await detail(host.id)).team!.supporters).toHaveLength(1);
      const path = `mobile-units/absences/${id}`;
      await asAdmin()
        .patch(path, { expectedReturnOn: day(-1) })
        .expect(400);
      await asAdmin()
        .patch(path, { expectedReturnOn: day(5), reason: 'x' })
        .expect(400);
      const { body } = await asAdmin()
        .patch(path, { expectedReturnOn: day(5) })
        .expect(200);
      expect(body.absences[0].expectedReturnOn).toBe(day(5));
      await asAdmin()
        .patch(`mobile-units/absences/${randomUUID()}`, { expectedReturnOn: day(5) })
        .expect(404);
    });

    it('«Fuera temporalmente»: solo un auxiliar de la unidad, sin ningún texto; termina en el acto', async () => {
      const target = await unit();
      const path = `mobile-units/${target.id}/absences`;
      const body = { userId: target.assistant, expectedReturnOn: day(1) };
      const sentinel = `CENTINELA-${randomUUID()}`;
      for (const field of ['reason', 'note', 'comment', 'motivo']) {
        const response = await asAdmin()
          .post(path, { ...body, [field]: sentinel })
          .expect(400);
        expect(response.text).not.toContain(sentinel);
      }
      await asAdmin()
        .post(path, { ...body, userId: target.lead })
        .expect(409);
      await asAdmin()
        .post(path, { ...body, userId: await technician() })
        .expect(409);
      const id = await away(target.id, target.assistant);
      await asAdmin().post(path, body).expect(409);
      const end = `mobile-units/absences/${id}/end`;
      await asAdmin().post(end, { reason: 'x' }).expect(400);
      await asAdmin().post(`mobile-units/absences/${id}/void`, { reason: 'x' }).expect(400);
      await asAdmin().post(end).expect(200);
      expect((await detail(target.id)).team!.members[1]!.away).toBeNull();
      const [{ found }] = (await sql(
        `SELECT EXISTS (SELECT 1 FROM audit_logs a WHERE a::text LIKE $1) AS found`,
        [`%${sentinel}%`],
      )) as [{ found: boolean }];
      expect(found).toBe(false);
    });

    it('si cambia el responsable, la confirmación que falta del apoyo pasa al nuevo', async () => {
      const host = await unit();
      const helper = await technician();
      const id = await support(host.id, helper);
      await confirm(helper, 'SUPPORT_START');
      expect((await openHandover(host.id, { leadUserId: host.assistant })).status).toBe(201);
      expect((await task(host.lead, 'SUPPORT_START')).status).toBe('LEFT_UNCONFIRMED');
      await confirm(host.assistant, 'SUPPORT_START');
      await asAdmin().post(`mobile-units/absences/${id}/end`).expect(200);
    });

    it('quien apoya también confirma el relevo; al terminar su apoyo deja de frenarlo', async () => {
      const host = await unit();
      await stocked(host.id);
      const [helper, late, next] = [await technician(), await technician(), await technician()];
      const first = await support(host.id, helper);
      await handover(host.id, { leadUserId: next });
      const second = await support(host.id, late);
      for (const id of [host.lead, host.assistant, next]) await confirm(id, 'HANDOVER');
      expect((await detail(host.id)).handoverOpen).toBe(true);
      const { id } = await task(helper, 'HANDOVER');
      await asAdmin().post(`mobile-units/absences/${first}/end`, { reason: 'Se fue' }).expect(200);
      expect(await statusOf(id)).toBe('LEFT_UNCONFIRMED');
      expect((await detail(host.id)).handoverOpen).toBe(true);
      await asAdmin().post(`mobile-units/absences/${second}/void`, { reason: 'Error' }).expect(200);
      expect((await detail(host.id)).handoverOpen).toBe(false);
    });
  });

  describe('diferencias', () => {
    it('resolver exige nota y la persona confirma de nuevo; la del relevo lo frena hasta entonces', async () => {
      const target = await unit();
      await stocked(target.id);
      const next = await technician();
      await handover(target.id, { leadUserId: next });
      const id = await differ(target.lead, 'HANDOVER');
      await confirm(target.assistant, 'HANDOVER');
      await confirm(next, 'HANDOVER');
      await asAdmin()
        .post(`mobile-units/confirmations/${id}/close-without`, { reason: 'x' })
        .expect(409);
      const path = `mobile-units/confirmations/${id}/resolve`;
      await asAdmin().post(path).expect(400);
      const { body } = await asAdmin().post(path, { note: 'Contado juntos' }).expect(200);
      expect(body.handovers[0].confirmations).toContainEqual(
        expect.objectContaining({
          confirmationId: id,
          status: 'PENDING',
          decidedAt: null,
          differenceNote: 'No coincide',
          resolutionNote: 'Contado juntos',
        }),
      );
      await asAdmin().post(path, { note: 'Otra vez' }).expect(409);
      await asAdmin()
        .post(`mobile-units/confirmations/${randomUUID()}/resolve`, { note: 'x' })
        .expect(404);
      expect((await detail(target.id)).handoverOpen).toBe(true);
      await confirm(target.lead, 'HANDOVER');
      expect(await actionsOf(id)).toEqual(['DIFFERENCE', 'RESOLVE', 'CONFIRM']);
      expect((await detail(target.id)).handoverOpen).toBe(false);
    });

    it('si quien la reportó ya salió, resolverla la cierra como «salió sin confirmar»', async () => {
      const target = await unit();
      await deliver(target.id);
      const id = await differ(target.assistant, 'DELIVERY');
      await handover(target.id, { leadUserId: target.lead });
      await confirm(target.lead, 'HANDOVER');
      await confirm(target.assistant, 'HANDOVER');
      expect(await statusOf(id)).toBe('DIFFERENCE');
      await asAdmin()
        .post(`mobile-units/confirmations/${id}/resolve`, { note: 'Aclarado' })
        .expect(200);
      expect(await statusOf(id)).toBe('LEFT_UNCONFIRMED');
    });
  });

  describe('nadie es juez y parte (B-4, D11)', () => {
    it('un integrante no resuelve, ni la suya ni la de otro de su unidad; quien apoya tampoco', async () => {
      const target = await unit();
      const helper = await technician();
      await support(target.id, helper);
      await deliver(target.id);
      const id = await differ(target.assistant, 'DELIVERY');
      const path = `mobile-units/confirmations/${id}/resolve`;
      for (const party of [target.assistant, target.lead, helper]) {
        await (await promote(party)).post(path, { note: 'x' }).expect(403);
      }
      expect(await statusOf(id)).toBe('DIFFERENCE');
      await asAdmin().post(path, { note: 'x' }).expect(200);
    });

    it('quien ya salió de la unidad no resuelve una entrega que se le pidió', async () => {
      const target = await unit();
      await deliver(target.id);
      const id = await differ(target.assistant, 'DELIVERY');
      await handover(target.id, {
        leadUserId: target.assistant,
      });
      await confirm(target.assistant, 'HANDOVER');
      await confirm(target.lead, 'HANDOVER');
      await (await promote(target.lead))
        .post(`mobile-units/confirmations/${id}/resolve`, { note: 'x' })
        .expect(403);
    });

    it('quien sale, sigue, entra o apoya no cierra con motivo ni descarta el relevo', async () => {
      const target = await unit();
      await stocked(target.id);
      const [helper, next] = [await technician(), await technician()];
      await support(target.id, helper);
      const id = await handover(target.id, {
        leadUserId: next,
        assistantUserIds: [target.assistant],
      });
      const { id: confirmation } = await task(target.lead, 'HANDOVER');
      for (const party of [target.lead, target.assistant, next, helper]) {
        const client = await promote(party);
        await client
          .post(`mobile-units/confirmations/${confirmation}/close-without`, { reason: 'x' })
          .expect(403);
        await client
          .post(`mobile-units/${target.id}/handovers/${id}/cancel`, { reason: 'x' })
          .expect(403);
      }
      await asAdmin()
        .post(`mobile-units/confirmations/${confirmation}/close-without`, { reason: 'x' })
        .expect(200);
      await asAdmin()
        .post(`mobile-units/${target.id}/handovers/${id}/cancel`, { reason: 'x' })
        .expect(200);
    });

    it('quien apoya, el responsable y un auxiliar que recibe no cierran con motivo ni anulan el apoyo', async () => {
      const host = await unit();
      const helper = await technician();
      const id = await support(host.id, helper);
      for (const party of [helper, host.lead, host.assistant]) {
        const client = await promote(party);
        await client.post(`mobile-units/absences/${id}/end`, { reason: 'x' }).expect(403);
        await client.post(`mobile-units/absences/${id}/void`, { reason: 'x' }).expect(403);
      }
      await asAdmin().post(`mobile-units/absences/${id}/void`, { reason: 'x' }).expect(200);
      const again = await support(host.id, await technician());
      await asAdmin().post(`mobile-units/absences/${again}/end`, { reason: 'x' }).expect(200);
    });

    it('una baja no la aprueban ni rechazan sus integrantes, quien apoyaba, ni quien abrió o cerró el relevo', async () => {
      const target = await unit();
      const itemId = await stocked(target.id);
      const [helper, next] = [await technician(), await technician()];
      await support(target.id, helper);
      const opener = as(await user(UserRole.ADMIN), UserRole.ADMIN);
      const closerId = await user(UserRole.ADMIN);
      await handover(target.id, { leadUserId: next }, { quantities: { [itemId]: 9 } }, opener);
      for (const id of [target.lead, target.assistant, helper]) await confirm(id, 'HANDOVER');
      // La última confirmación cierra el relevo: aquí la da quien entra.
      await confirm(next, 'HANDOVER');
      const [request] = await sql<{ id: string }>(
        `SELECT id FROM inventory_write_offs WHERE location_id = $1`,
        [target.id],
      );
      const path = `write-offs/${request!.id}`;
      const deny = async (client: Client, status: number) => {
        await client.post(`${path}/approve`).expect(status);
        await client
          .post(`${path}/reject`, { notes: 'Motivo suficientemente largo' })
          .expect(status);
      };
      // ADR-060 sigue primero: quien solicitó recibe su 400 de siempre.
      await deny(opener, 400);
      for (const party of [target.lead, target.assistant, helper, next]) {
        await deny(await promote(party), 403);
      }
      await as(closerId, UserRole.ADMIN).post(`${path}/approve`).expect(201);
    });

    it('quien cerró el relevo con motivo tampoco decide sus bajas', async () => {
      const target = await unit();
      const itemId = await stocked(target.id);
      const next = await technician();
      await handover(target.id, { leadUserId: next }, { quantities: { [itemId]: 9 } });
      await confirm(next, 'HANDOVER');
      await confirm(target.assistant, 'HANDOVER');
      const closer = as(await user(UserRole.ADMIN), UserRole.ADMIN);
      await closer
        .post(
          `mobile-units/confirmations/${(await task(target.lead, 'HANDOVER')).id}/close-without`,
          { reason: 'x' },
        )
        .expect(200);
      const [request] = await sql<{ id: string }>(
        `SELECT id FROM inventory_write_offs WHERE location_id = $1`,
        [target.id],
      );
      await closer.post(`write-offs/${request!.id}/approve`).expect(403);
      await closer
        .post(`write-offs/${request!.id}/reject`, { notes: 'Motivo suficientemente largo' })
        .expect(403);
    });
  });

  describe('lectura y auditoría', () => {
    it('la lista se filtra por estado con el criterio de cada indicador, que no se filtra', async () => {
      const [withDelivery, withDifference, withHandover, quiet] = [
        await unit(),
        await unit(),
        await unit(),
        await unit(),
      ];
      await deliver(withDelivery.id);
      await deliver(withDifference.id);
      await differ(withDifference.assistant, 'DELIVERY');
      await confirm(withDifference.lead, 'DELIVERY');
      await stocked(withHandover.id);
      await handover(withHandover.id, { leadUserId: withHandover.assistant });
      const all = (await asAdmin().get('mobile-units?limit=100').expect(200)).body;
      const own = [withDelivery.id, withDifference.id, withHandover.id, quiet.id];
      for (const [status, indicator, expected] of [
        ['PENDING_DELIVERIES', 'withPendingDeliveries', withDelivery.id],
        ['WITH_DIFFERENCE', 'withDifference', withDifference.id],
        ['OPEN_HANDOVER', 'withOpenHandover', withHandover.id],
      ] as const) {
        const { body } = await asAdmin().get(`mobile-units?limit=100&status=${status}`).expect(200);
        const ids = body.data.map(({ id }: { id: string }) => id);
        expect(ids.filter((id: string) => own.includes(id))).toEqual([expected]);
        expect(body.indicators).toEqual(all.indicators);
        expect(body.meta.total).toBe(all.indicators[indicator]);
      }
      await asAdmin().get('mobile-units?status=OTRO').expect(400);
    });

    it('apoyos y ausencias terminados o anulados quedan a la vista solo de quien gestiona unidades', async () => {
      const [host, home] = [await unit(), await unit()];
      const ended = await away(home.id, home.assistant);
      await asAdmin().post(`mobile-units/absences/${ended}/end`).expect(200);
      const voided = await support(host.id, home.assistant);
      await asAdmin()
        .post(`mobile-units/absences/${voided}/void`, { reason: 'Registrado por error' })
        .expect(200);
      const person = expect.objectContaining({ userId: home.assistant });
      expect((await detail(home.id)).absences).toEqual([
        expect.objectContaining({
          kind: 'SUPPORT',
          person,
          host: expect.objectContaining({ id: host.id }),
          endedAt: null,
          voidedAt: expect.any(String),
          voidReason: 'Registrado por error',
        }),
        expect.objectContaining({
          kind: 'AWAY',
          person,
          home: expect.objectContaining({ id: home.id }),
          host: null,
          startedAt: expect.any(String),
          endedAt: expect.any(String),
          voidedAt: null,
        }),
      ]);
      const auditor = as(await user(UserRole.AUDITOR), UserRole.AUDITOR);
      const { text } = await auditor.get(`mobile-units/${home.id}`).expect(200);
      expect(text).not.toMatch(/absences|Registrado por error/);
    });

    it('sin el permiso de unidades no hay relevos, ausencias ni versión, y ninguna ruta de cambio abre', async () => {
      const target = await unit();
      await stocked(target.id);
      const id = await handover(target.id, { leadUserId: await technician() });
      for (const role of [UserRole.TECHNICIAN, UserRole.NOC, UserRole.SUPPORT, UserRole.AUDITOR]) {
        const client = as(await user(role), role);
        const { body } = await client.get(`mobile-units/${target.id}`).expect(200);
        for (const key of ['handovers', 'absences', 'contentsVersion']) {
          expect(body).not.toHaveProperty(key);
        }
        for (const path of [
          `${target.id}/handovers`,
          `${target.id}/handovers/${id}/cancel`,
          `${target.id}/supports`,
          `${target.id}/absences`,
          `absences/${id}/end`,
          `absences/${id}/void`,
          `confirmations/${id}/resolve`,
          `confirmations/${id}/close-without`,
        ]) {
          await client.post(`mobile-units/${path}`, {}).expect(403);
        }
        await client.patch(`mobile-units/absences/${id}`, {}).expect(403);
      }
      const keeper = as(await user(UserRole.WAREHOUSE), UserRole.WAREHOUSE);
      const { body } = await keeper.get(`mobile-units/${target.id}`).expect(200);
      expect(body.handovers).toHaveLength(1);
    });

    it('cada decisión queda en la auditoría y ningún motivo ni nota llega a ella', async () => {
      const target = await unit();
      await stocked(target.id);
      const sentinel = `CENTINELA-${randomUUID()}`;
      const next = await technician();
      const first = await handover(target.id, { leadUserId: next });
      const note = await task(target.lead, 'HANDOVER');
      await tech(target.lead)
        .post(`my-unit/confirmations/${note.id}/difference`, {
          note: sentinel,
          version: note.version,
        })
        .expect(200);
      await asAdmin()
        .post(`mobile-units/confirmations/${note.id}/resolve`, { note: sentinel })
        .expect(200);
      await asAdmin()
        .post(`mobile-units/confirmations/${note.id}/close-without`, { reason: sentinel })
        .expect(200);
      await asAdmin()
        .post(`mobile-units/${target.id}/handovers/${first}/cancel`, { reason: sentinel })
        .expect(200);
      const helper = await technician();
      const voided = await support(target.id, helper);
      await asAdmin()
        .post(`mobile-units/absences/${voided}/void`, { reason: sentinel })
        .expect(200);
      const ended = await support(target.id, helper);
      await asAdmin().post(`mobile-units/absences/${ended}/end`, { reason: sentinel }).expect(200);

      const logs = await sql<{ entity_type: string; entity_id: string; text: string }>(
        `SELECT entity_type, entity_id, a::text AS text FROM audit_logs a
          WHERE entity_type LIKE 'MobileUnit%'`,
      );
      const count = (id: string) => logs.filter(({ entity_id }) => entity_id === id).length;
      expect([note.id, first, voided, ended].map(count)).toEqual([3, 2, 2, 2]);
      const [{ leaked }] = (await sql(
        `SELECT COUNT(*)::int AS leaked FROM audit_logs a WHERE a::text LIKE $1`,
        [`%${sentinel}%`],
      )) as [{ leaked: number }];
      expect(leaked).toBe(0);
    });
  });

  describe('dos conexiones a la vez (B-7)', () => {
    const lockUnit =
      (id: string) => (manager: { query: (text: string, p: unknown[]) => unknown }) =>
        Promise.resolve(
          manager.query('SELECT id FROM stock_locations WHERE id = $1 FOR UPDATE', [id]),
        );
    /** Estados en el orden en que se lanzaron, con la unidad retenida hasta que ambas esperan. */
    async function race(unitId: string, ...operations: Array<() => Promise<{ status: number }>>) {
      const results = await holdWhile(
        harness.dataSource,
        harness.tenant.schemaName,
        lockUnit(unitId),
        operations,
      );
      return results.map((result) =>
        result.status === 'fulfilled'
          ? (result.value as { status: number }).status
          : String(result.reason),
      );
    }
    async function prepared() {
      const target = await unit();
      const itemId = await stocked(target.id);
      const next = await technician();
      const { contents, contentsVersion } = await detail(target.id);
      const body = { leadUserId: next, contentsVersion, ...counted(contents, {}) };
      const open = async (more: object = {}) =>
        asAdmin().post(`mobile-units/${target.id}/handovers`, { ...body, ...more });
      return { target, itemId, next, open };
    }

    const rivals: Array<
      [
        string,
        (p: Awaited<ReturnType<typeof prepared>>) => Promise<() => Promise<{ status: number }>>,
      ]
    > = [
      [
        'una entrega',
        async ({ target }) => {
          const itemId = await stocked(harness.warehouse);
          return async () =>
            asAdmin().post('transfers', {
              itemId,
              quantity: 1,
              sourceLocationId: harness.warehouse,
              destinationLocationId: target.id,
              handoffReference: 'ACTA',
            });
        },
      ],
      [
        'otro relevo',
        async ({ open }) =>
          async () =>
            open({ leadUserId: await technician() }),
      ],
    ];
    it.each(rivals)('relevo contra %s: una gana y la otra recibe 409', async (_name, build) => {
      for (const first of [0, 1]) {
        const p = await prepared();
        const operations = [() => p.open(), await build(p)];
        if (first === 1) operations.reverse();
        expect(await race(p.target.id, ...(operations as never[]))).toEqual([201, 409]);
      }
    });

    it('relevo contra baja: con el relevo abierto, la baja recibe 409; sin interbloqueo', async () => {
      const { target, itemId, open } = await prepared();
      const writeOff = async () =>
        asAdmin().post('write-offs', {
          itemId,
          locationId: target.id,
          quantity: 1,
          reason: 'LOST',
          occurredOn: day(),
        });
      expect(await race(target.id, () => open(), writeOff)).toEqual([201, 409]);
      // Al revés no se estorban: solicitar no mueve existencias.
      const other = await prepared();
      expect(
        await race(
          other.target.id,
          async () =>
            asAdmin().post('write-offs', {
              itemId: other.itemId,
              locationId: other.target.id,
              quantity: 1,
              reason: 'LOST',
              occurredOn: day(),
            }),
          () => other.open(),
        ),
      ).toEqual([201, 201]);
    });

    it('un consumo que termina antes del relevo cambia la lista: 409', async () => {
      const { target, itemId, open } = await prepared();
      const use = () => consume(target.id, target.lead, itemId, 1).then(() => ({ status: 201 }));
      expect(await race(target.id, use, () => open())).toEqual([201, 409]);
      const other = await prepared();
      expect(
        await race(
          other.target.id,
          () => other.open(),
          () =>
            consume(other.target.id, other.target.lead, other.itemId, 1).then(() => ({
              status: 201,
            })),
        ),
      ).toEqual([201, 201]);
    });

    it('las dos últimas confirmaciones a la vez cierran el relevo una sola vez', async () => {
      const { target, itemId, next } = await prepared();
      await handover(target.id, { leadUserId: next }, { quantities: { [itemId]: 9 } });
      await confirm(target.lead, 'HANDOVER');
      const last = [];
      for (const id of [target.assistant, next]) {
        const { id: confirmation, version } = await task(id, 'HANDOVER');
        last.push(async () =>
          tech(id).post(`my-unit/confirmations/${confirmation}/confirm`, { version }),
        );
      }
      expect(await race(target.id, ...last)).toEqual([200, 200]);
      expect(await team(target.id)).toEqual([[next, 'LEAD']]);
      expect(await writeOffs(target.id)).toHaveLength(1);
    });

    it('descartar mientras alguien confirma: gana el primero, sin dejar un cierre a medias', async () => {
      const { target, next } = await prepared();
      const id = await handover(target.id, { leadUserId: next });
      await confirm(target.lead, 'HANDOVER');
      await confirm(target.assistant, 'HANDOVER');
      const { id: confirmation, version } = await task(next, 'HANDOVER');
      expect(
        await race(
          target.id,
          async () =>
            asAdmin().post(`mobile-units/${target.id}/handovers/${id}/cancel`, { reason: 'x' }),
          async () => tech(next).post(`my-unit/confirmations/${confirmation}/confirm`, { version }),
        ),
      ).toEqual([200, 409]);
      expect((await detail(target.id)).lead?.userId).toBe(target.lead);
    });

    it('apoyos cruzados entre dos unidades y la misma persona en dos destinos, sin 40P01', async () => {
      const [a, b] = [await unit(), await unit()];
      const post = (unitId: string, userId: string) => async () =>
        asAdmin().post(`mobile-units/${unitId}/supports`, { userId, expectedReturnOn: day() });
      expect(await race(a.id, post(a.id, b.assistant), post(b.id, a.assistant))).toEqual([
        201, 201,
      ]);
      const free = await technician();
      const [c, d] = [await unit(), await unit()];
      const results = await Promise.all([post(c.id, free)(), post(d.id, free)()]);
      expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    });
  });
});
