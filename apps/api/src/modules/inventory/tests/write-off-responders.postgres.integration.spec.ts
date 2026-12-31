/**
 * Quiénes respondían al solicitar la baja de una unidad móvil (ADR-123 D6; B-1 y B-5) por HTTP y
 * contra PostgreSQL real. Las fechas son las de la maqueta: relevo el 15 de diciembre a las 8:00.
 *
 * Ejecutar (la base debe ser desechable), desde apps/api:
 *   DB_NAME=test pnpm exec jest --config jest.integration.config.js --runInBand src/modules/inventory/tests/write-off-responders.postgres.integration.spec.ts
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { UserRole, type WriteOffResponders } from '@iwana/shared';
import { InventoryTitularErasureParticipant } from '../privacy/inventory-titular-erasure.participant';
import { HARNESS_TIMEZONE, createMobileUnitsHarness } from './helpers/mobile-units-harness.fixture';

const enabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const day = (offset = 0) =>
  new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', {
    timeZone: HARNESS_TIMEZONE,
  });

(enabled ? describe : describe.skip)('quiénes respondían por una baja (DB real)', () => {
  const harness = createMobileUnitsHarness('responders');
  const { tenantId, sql, one, user, item, balance, asset, as, asAdmin, createUnit } = harness;

  const technician = () => user(UserRole.TECHNICIAN);
  const member = (
    unitId: string,
    userId: string,
    role: string,
    from: string,
    to: string | null = null,
  ) =>
    sql(
      `INSERT INTO mobile_unit_members (tenant_id, location_id, user_id, role, started_at, ended_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [tenantId, unitId, userId, role, from, to],
    );
  const emptyUnit = async (leadId: string) =>
    one(
      `INSERT INTO stock_locations (tenant_id, code, name, type, status, responsible_ref_id)
       VALUES ($1, $2, $2, 'MOBILE_TECHNICIAN', 'ACTIVE', $3) RETURNING id`,
      [tenantId, `MOV-${harness.nextSequence()}`, leadId],
    );
  async function stocked(locationId: string, quantity = 10): Promise<string> {
    const itemId = await item('CONSUMABLE');
    await balance(itemId, locationId, quantity);
    return itemId;
  }

  /** Unidad 02 de la maqueta. */
  async function mockup() {
    const people = {
      daniela: await technician(),
      sara: await technician(),
      mateo: await technician(),
      julian: await technician(),
      laura: await technician(),
    };
    const id = await emptyUnit(people.daniela);
    const relief = '2026-12-15T08:00:00-05:00';
    await member(id, people.daniela, 'LEAD', '2026-08-03T08:00:00-05:00');
    await member(id, people.sara, 'ASSISTANT', '2026-09-01T08:00:00-05:00');
    await member(id, people.mateo, 'ASSISTANT', '2026-08-03T08:00:00-05:00', relief);
    await member(id, people.julian, 'ASSISTANT', relief);
    const supportId = await one(
      `INSERT INTO mobile_unit_absences
         (tenant_id, user_id, kind, host_location_id, started_at, started_by_user_id, expected_return_on)
       VALUES ($1, $2, 'SUPPORT', $3, '2026-12-28T08:00:00-05:00', $4, '2027-01-03') RETURNING id`,
      [tenantId, people.laura, id, harness.admin],
    );
    await sql(
      `INSERT INTO mobile_unit_confirmations
         (tenant_id, location_id, user_id, subject, absence_id, status, decided_at)
       VALUES ($1, $2, $3, 'SUPPORT_START', $4, 'CONFIRMED', '2026-12-28T09:00:00-05:00')`,
      [tenantId, id, people.laura, supportId],
    );
    return { id, supportId, itemId: await stocked(id), ...people };
  }
  type Mockup = Awaited<ReturnType<typeof mockup>>;

  const request = (m: { id: string; itemId: string }, body: object) =>
    asAdmin().post('write-offs', {
      itemId: m.itemId,
      locationId: m.id,
      quantity: 1,
      reason: 'LOST',
      ...body,
    });
  const respondersOf = async (m: Mockup, body: object): Promise<WriteOffResponders> =>
    (await request(m, body).expect(201)).body.responders;
  const ids = ({ teams }: WriteOffResponders) =>
    teams.map(({ people }) => people.map(({ userId }) => userId));

  beforeAll(() => harness.start(), 300_000);
  afterAll(() => harness.stop(), 60_000);

  describe('fecha del hecho (B-5)', () => {
    it('10 y 29 de diciembre: los integrantes de ese día y quien apoyaba', async () => {
      const m = await mockup();
      const tenth = await respondersOf(m, { occurredOn: '2026-12-10' });
      expect(tenth.side).toBeNull();
      expect(ids(tenth)).toEqual([[m.daniela, m.mateo, m.sara]]);

      const last = await respondersOf(m, { occurredOn: '2026-12-29' });
      expect(ids(last)).toEqual([[m.daniela, m.sara, m.julian, m.laura]]);
      expect(
        last.teams[0]!.people.map(({ role, supportConfirmed }) => [role, supportConfirmed]),
      ).toEqual([
        ['LEAD', null],
        ['ASSISTANT', null],
        ['ASSISTANT', null],
        ['SUPPORT', true],
      ]);
      expect(last.teams[0]!.people[0]!.displayName).toContain('Sintético');
      const support = await respondersOf(m, { occurredOn: '2026-12-28', occurredTime: '08:30' });
      expect(support.teams[0]!.people[3]).toMatchObject({
        userId: m.laura,
        supportConfirmed: false,
        startedThatDay: true,
        endedThatDay: false,
      });
    });

    it('15 de diciembre, día de relevo: con hora, un equipo; sin hora exige elegir y guarda los dos', async () => {
      const m = await mockup();
      const before = [m.daniela, m.mateo, m.sara];
      const after = [m.daniela, m.sara, m.julian];
      const on = { occurredOn: '2026-12-15' };
      expect(ids(await respondersOf(m, { ...on, occurredTime: '07:59' }))).toEqual([before]);
      expect(ids(await respondersOf(m, { ...on, occurredTime: '08:00' }))).toEqual([after]);

      expect((await request(m, on).expect(400)).body.message).toContain('relevo');
      const chosen = await respondersOf(m, { ...on, side: 'BEFORE' });
      expect(chosen).toMatchObject({ side: 'BEFORE', chosenBy: { userId: harness.admin } });
      expect(chosen.teams.map(({ side }) => side)).toEqual(['BEFORE', 'AFTER']);
      expect(ids(chosen)).toEqual([before, after]);

      await request(m, { ...on, occurredTime: '07:59', side: 'BEFORE' }).expect(400);
      await request(m, { occurredOn: '2026-12-10', side: 'BEFORE' }).expect(400);
    });

    it('la fecha es obligatoria en una unidad y no puede ser futura; en una bodega sigue sin pedirse', async () => {
      const m = await mockup();
      expect((await request(m, {}).expect(400)).body.message).toContain('fecha');
      await request(m, { occurredOn: day(1) }).expect(400);
      await request(m, { occurredOn: '2026-02-30' }).expect(400);
      await request(m, { occurredOn: '2026-12-10', occurredTime: '25:00' }).expect(400);
      const later = new Date(Date.now() + 3_600_000).toLocaleTimeString('en-GB', {
        timeZone: HARNESS_TIMEZONE,
        hour: '2-digit',
        minute: '2-digit',
      });
      // Una hora más adelante: mañana si ya pasaron las once de la noche.
      const future = new Date(Date.now() + 3_600_000).toLocaleDateString('en-CA', {
        timeZone: HARNESS_TIMEZONE,
      });
      await request(m, { occurredOn: future, occurredTime: later }).expect(400);

      const warehoused = { id: harness.warehouse, itemId: await stocked(harness.warehouse) };
      const { body } = await request(warehoused, {}).expect(201);
      expect(body.responders).toBeNull();
      await request(warehoused, { side: 'BEFORE' }).expect(400);
      await request(warehoused, { occurredOn: day(1) }).expect(400);
    });

    it('el Kardex debe ubicar lo perdido en la unidad en esa fecha', async () => {
      const lead = await technician();
      const id = await emptyUnit(lead);
      await member(id, lead, 'LEAD', '2026-08-03T08:00:00-05:00');
      const itemId = await stocked(harness.warehouse);
      const assetId = await asset(harness.warehouse);
      const serialItem = await one(
        'SELECT inventory_item_id AS id FROM serialized_assets WHERE id = $1',
        [assetId],
      );
      for (const line of [
        { itemId, quantity: 5 },
        { itemId: serialItem, quantity: 1, serializedAssetId: assetId },
      ]) {
        await asAdmin()
          .post('transfers', {
            ...line,
            sourceLocationId: harness.warehouse,
            destinationLocationId: id,
            handoffReference: 'ACTA',
          })
          .expect(201);
      }
      const material = { id, itemId };
      const denied = await request(material, { occurredOn: '2026-12-10' }).expect(400);
      expect(denied.body.message).toContain('no estaba');
      await request(material, { occurredOn: day(-1) }).expect(400);
      await request(material, { occurredOn: day() }).expect(201);
      const lost = { serializedAssetId: assetId, itemId: serialItem };
      await request({ id, itemId: serialItem }, { ...lost, occurredOn: day(-1) }).expect(400);
      await request({ id, itemId: serialItem }, { ...lost, occurredOn: day() }).expect(201);
    });

    it('un equipo que salió de una unidad hacia tránsito exige fecha y guarda a sus responsables', async () => {
      const lead = await technician();
      const assistant = await technician();
      const { id } = await createUnit({ leadUserId: lead, assistantUserIds: [assistant] });
      const assetId = await asset(harness.warehouse);
      const itemId = await one(
        'SELECT inventory_item_id AS id FROM serialized_assets WHERE id = $1',
        [assetId],
      );
      const held = { itemId, serializedAssetId: assetId };
      await asAdmin()
        .post('transfers', {
          ...held,
          quantity: 1,
          sourceLocationId: harness.warehouse,
          destinationLocationId: id,
          handoffReference: 'ACTA',
        })
        .expect(201);
      const inTransit = { ...held, destinationLocationId: harness.warehouse };
      await asAdmin()
        .post('returns', { ...inTransit, sourceLocationId: id, targetStatus: 'IN_TRANSIT' })
        .expect(201);
      // Sale de la unidad después de que el equipo pasó a tránsito.
      await sql(
        `UPDATE mobile_unit_members SET ended_at = clock_timestamp(), closed_by_user_id = $2
          WHERE location_id = $1 AND user_id = $3`,
        [id, harness.admin, assistant],
      );
      const lose = (body: object) =>
        asAdmin().post('write-offs', { serializedAssetId: assetId, reason: 'LOST', ...body });

      const undated = await lose({}).expect(400);
      expect(undated.body.message).toContain('unidad móvil');
      expect(undated.body.message).toContain('Indica la fecha');
      await lose({ occurredOn: day(-1) }).expect(400);
      const { body } = await lose({ occurredOn: day(), side: 'AFTER' }).expect(201);
      expect(body.locationId).toBeNull();
      expect(ids(body.responders)).toEqual([[lead, assistant], [lead]]);

      for (const person of [lead, assistant]) {
        const party = await harness.promote(person);
        await party.post(`write-offs/${body.id}/approve`).expect(403);
        await party
          .post(`write-offs/${body.id}/reject`, { notes: 'Motivo suficientemente largo' })
          .expect(403);
      }
      const other = as(await user(UserRole.ADMIN), UserRole.ADMIN);
      await other.post(`write-offs/${body.id}/approve`).expect(201);
    });

    it('un equipo en tránsito desde una bodega sigue sin pedir fecha', async () => {
      const assetId = await asset(harness.warehouse);
      const itemId = await one(
        'SELECT inventory_item_id AS id FROM serialized_assets WHERE id = $1',
        [assetId],
      );
      await sql(
        `UPDATE serialized_assets SET current_status = 'IN_TRANSIT', current_location_id = NULL
          WHERE id = $1`,
        [assetId],
      );
      await sql(
        `INSERT INTO asset_lifecycle_events (tenant_id, serialized_asset_id, event_type, to_status, location_id)
         VALUES ($1, $2, 'RECEIVED', 'AVAILABLE', $3)`,
        [tenantId, assetId, harness.warehouse],
      );
      const { body } = await asAdmin()
        .post('write-offs', { itemId, serializedAssetId: assetId, reason: 'LOST' })
        .expect(201);
      expect(body.responders).toBeNull();
    });

    it('del material cuenta lo que había ese día, no lo que hay hoy', async () => {
      const m = await mockup();
      const movement = await one(
        `INSERT INTO stock_movements (tenant_id, movement_number, idempotency_key, origin, origin_context, created_at)
         VALUES ($1, $2, $2, 'ADJUSTMENT', 'prueba', '2026-12-12T10:00:00-05:00') RETURNING id`,
        [tenantId, `MOV-P-${harness.nextSequence()}`],
      );
      await sql(
        `INSERT INTO stock_movement_lines (tenant_id, movement_id, item_id, location_id, quantity, condition)
         VALUES ($1, $2, $3, $4, 5, 'NEW')`,
        [tenantId, movement, m.itemId, m.id],
      );
      // Hoy hay 10 y el 12 entraron 5: antes había 5.
      await request(m, { occurredOn: '2026-12-11', quantity: 6 }).expect(400);
      await request(m, { occurredOn: '2026-12-11', quantity: 5 }).expect(201);
      await request(m, { occurredOn: '2026-12-12', quantity: 10 }).expect(201);
    });

    it('la misma clave con otra fecha, hora o elección → 409; igual, la misma baja', async () => {
      const m = await mockup();
      const body = {
        occurredOn: '2026-12-15',
        occurredTime: '07:30',
        idempotencyKey: randomUUID(),
      };
      const first = await request(m, body).expect(201);
      expect((await request(m, body).expect(201)).body).toMatchObject({
        id: first.body.id,
        responders: first.body.responders,
      });
      await request(m, { ...body, occurredOn: '2026-12-14' }).expect(409);
      await request(m, { ...body, occurredTime: '07:31' }).expect(409);
      await request(m, { ...body, occurredTime: undefined, side: 'BEFORE' }).expect(409);
      const chosen = {
        occurredOn: '2026-12-15',
        side: 'BEFORE',
        idempotencyKey: randomUUID(),
      };
      await request(m, chosen).expect(201);
      await request(m, chosen).expect(201);
      await request(m, { ...chosen, side: 'AFTER' }).expect(409);
    });

    it('sin registro de integrantes para esa fecha queda una lista vacía', async () => {
      const m = await mockup();
      expect(await respondersOf(m, { occurredOn: '2026-07-01' })).toEqual({
        side: null,
        chosenBy: null,
        teams: [{ side: null, people: [] }],
      });
    });

    it('quien estaba fuera aparece como fuera, y la copia no cambia si después cambia la unidad', async () => {
      const m = await mockup();
      const awayId = await one(
        `INSERT INTO mobile_unit_absences
           (tenant_id, user_id, kind, home_location_id, started_at, started_by_user_id, expected_return_on)
         VALUES ($1, $2, 'AWAY', $3, '2026-12-20T08:00:00-05:00', $4, '2026-12-30') RETURNING id`,
        [tenantId, m.sara, m.id, harness.admin],
      );
      const { body } = await request(m, { occurredOn: '2026-12-22' }).expect(201);
      const sara = (r: WriteOffResponders) =>
        r.teams[0]!.people.find(({ userId }) => userId === m.sara);
      expect(sara(body.responders)).toMatchObject({ away: 'AWAY', startedThatDay: false });
      await sql(
        `UPDATE mobile_unit_members SET ended_at = now() WHERE location_id = $1 AND user_id = $2`,
        [m.id, m.sara],
      );
      await sql(`UPDATE mobile_unit_absences SET ended_at = now() WHERE id = $1`, [awayId]);
      const again = await asAdmin().get(`write-offs/${body.id}`).expect(200);
      expect(again.body.responders).toEqual(body.responders);
    });

    it('un apoyo anulado aparece como anulado con su motivo; una supresión de datos lo quita también de aquí', async () => {
      const host = await createUnit({ leadUserId: await technician() });
      const helper = await technician();
      const itemId = await stocked(host.id);
      const { body } = await asAdmin()
        .post(`mobile-units/${host.id}/supports`, { userId: helper, expectedReturnOn: day() })
        .expect(201);
      const reason = `CENTINELA-${randomUUID()}`;
      await asAdmin()
        .post(`mobile-units/absences/${body.absences[0].id}/void`, { reason })
        .expect(200);
      const writeOff = await request({ id: host.id, itemId }, { occurredOn: day() }).expect(201);
      const supporter = (r: WriteOffResponders) =>
        r.teams[0]!.people.find(({ userId }) => userId === helper);
      expect(supporter(writeOff.body.responders)).toMatchObject({
        role: 'SUPPORT',
        voided: true,
        voidReason: reason,
        supportConfirmed: false,
      });
      const [stored] = await sql<{ text: string }>(
        `SELECT responders::text AS text FROM inventory_write_offs WHERE id = $1`,
        [writeOff.body.id],
      );
      expect(stored!.text).not.toContain(reason);

      const approver = as(await user(UserRole.ADMIN), UserRole.ADMIN);
      await approver
        .post(`write-offs/${writeOff.body.id}/reject`, { notes: 'Motivo suficientemente largo' })
        .expect(201);
      const participant = new InventoryTitularErasureParticipant(new ConfigService({}));
      await harness.inTenant(() =>
        harness.inSchema((qr) =>
          participant.apply(
            {
              partyId: null,
              subscriberIds: [],
              expedienteIds: [],
              userIds: [helper],
              cryptoKeys: {
                activeEncryptionKey: randomBytes(32),
                previousEncryptionKey: null,
                hashKey: randomBytes(32),
              },
            },
            qr,
            'apply',
          ),
        ),
      );
      // Ni en la baja, ni en la ausencia, ni en la confirmación del responsable que copió el motivo.
      const read = await asAdmin().get(`write-offs/${writeOff.body.id}`).expect(200);
      expect(supporter(read.body.responders)).toMatchObject({
        voided: true,
        voidReason: 'ANONIMIZADO',
      });
      const detail = await asAdmin().get(`mobile-units/${host.id}`).expect(200);
      expect(detail.text).not.toContain(reason);
    });
  });

  describe('vista previa', () => {
    const preview = (id: string, query: string, client = asAdmin()) =>
      client.get(`mobile-units/${id}/responders?${query}`);

    it('dice qué falta elegir y da los mismos equipos que guardará la baja', async () => {
      const m = await mockup();
      for (const [query, body, choice] of [
        ['occurredOn=2026-12-10', { occurredOn: '2026-12-10' }, 'NONE'],
        ['occurredOn=2026-12-29', { occurredOn: '2026-12-29' }, 'NONE'],
        ['occurredOn=2026-12-15', { occurredOn: '2026-12-15', side: 'AFTER' }, 'SIDE'],
        [
          'occurredOn=2026-12-15&occurredTime=07:59',
          { occurredOn: '2026-12-15', occurredTime: '07:59' },
          'NONE',
        ],
      ] as const) {
        const { body: seen } = await preview(m.id, query).expect(200);
        expect(seen).toEqual({ choice, teams: (await respondersOf(m, body)).teams });
      }
      await member(m.id, m.laura, 'ASSISTANT', '2026-12-15T15:00:00-05:00');
      expect((await preview(m.id, 'occurredOn=2026-12-15').expect(200)).body).toEqual({
        choice: 'TIME',
        teams: [],
      });
      const { body } = await preview(m.id, 'occurredOn=2026-12-15&occurredTime=16:00').expect(200);
      expect(body.choice).toBe('NONE');
      expect(ids(body)).toEqual([[m.daniela, m.sara, m.julian, m.laura]]);
      expect((await preview(m.id, 'occurredOn=2026-01-10').expect(200)).body).toEqual({
        choice: 'NONE',
        teams: [{ side: null, people: [] }],
      });
    });

    it('fecha futura, ausente o mal escrita → 400; lo que no es una unidad de la empresa, el mismo 404', async () => {
      const m = await mockup();
      for (const query of [
        `occurredOn=${day(1)}`,
        '',
        'occurredTime=08:00',
        'occurredOn=2026-02-30',
        'occurredOn=2026-12-10&occurredTime=25:00',
      ]) {
        await preview(m.id, query).expect(400);
      }
      const foreign = await one(
        `INSERT INTO stock_locations (tenant_id, code, name, type, status)
         VALUES ($1, 'AJENA', 'AJENA', 'MOBILE_TECHNICIAN', 'ACTIVE') RETURNING id`,
        [randomUUID()],
      );
      const messages = new Set<string>();
      for (const id of [randomUUID(), foreign, harness.warehouse]) {
        const { body } = await preview(id, 'occurredOn=2026-12-10').expect(404);
        messages.add(body.message);
      }
      expect([...messages]).toEqual(['La unidad móvil no existe.']);
    });

    it('NOC solo ve qué elegir, Compras y almacén ve los equipos y un técnico no entra', async () => {
      const m = await mockup();
      const query = 'occurredOn=2026-12-15';
      const noc = as(await user(UserRole.NOC), UserRole.NOC);
      expect((await preview(m.id, query, noc).expect(200)).body).toEqual({ choice: 'SIDE' });
      const keeper = as(await user(UserRole.WAREHOUSE), UserRole.WAREHOUSE);
      expect(ids((await preview(m.id, query, keeper).expect(200)).body)).toEqual([
        [m.daniela, m.mateo, m.sara],
        [m.daniela, m.sara, m.julian],
      ]);
      await preview(m.id, query, as(m.daniela, UserRole.TECHNICIAN)).expect(403);
    });

    it('responde aunque otra operación tenga la unidad bloqueada', async () => {
      const m = await mockup();
      const runner = harness.dataSource.createQueryRunner();
      await runner.connect();
      await runner.startTransaction();
      try {
        await runner.query(
          `SELECT id FROM "${harness.tenant.schemaName}".stock_locations WHERE id = $1 FOR UPDATE`,
          [m.id],
        );
        await preview(m.id, 'occurredOn=2026-12-10').expect(200);
      } finally {
        await runner.rollbackTransaction();
        await runner.release();
      }
    });
  });

  describe('lectura (B-1)', () => {
    it('solo la ve quien gestiona unidades o ajusta existencias, y nunca queda en la auditoría', async () => {
      const m = await mockup();
      const created = await request(m, { occurredOn: '2026-12-10' }).expect(201);
      const id = created.body.id as string;
      const path = `write-offs/${id}`;

      for (const role of [UserRole.TECHNICIAN, UserRole.NOC, UserRole.SUPPORT, UserRole.AUDITOR]) {
        const client = as(await user(role), role);
        const one = await client.get(path).expect(200);
        const list = await client.get(`write-offs?itemId=${m.itemId}`).expect(200);
        expect(list.body.data).toHaveLength(1);
        for (const { text } of [one, list]) {
          expect(text).not.toMatch(/responders|supportConfirmed/);
          expect(text).not.toContain(m.mateo);
        }
      }
      // Soporte puede solicitarla, pero no ver quiénes respondían.
      const support = as(await user(UserRole.SUPPORT), UserRole.SUPPORT);
      const asked = await support
        .post('write-offs', {
          itemId: m.itemId,
          locationId: m.id,
          quantity: 2,
          reason: 'LOST',
          occurredOn: '2026-12-10',
        })
        .expect(201);
      expect(asked.text).not.toContain('responders');

      const keeper = as(await user(UserRole.WAREHOUSE), UserRole.WAREHOUSE);
      const list = await keeper.get(`write-offs?itemId=${m.itemId}`).expect(200);
      expect(ids(list.body.data[1].responders)).toEqual([[m.daniela, m.mateo, m.sara]]);
      expect((await keeper.get(path).expect(200)).body.responders).toEqual(created.body.responders);

      const approver = as(await user(UserRole.ADMIN), UserRole.ADMIN);
      const approved = await approver.post(`${path}/approve`).expect(201);
      expect(approved.body.writeOff.responders).toEqual(created.body.responders);
      // La auditoría automática se escribe después de responder: se espera a las tres.
      let entries: Array<{ entry: string }> = [];
      for (let attempt = 0; attempt < 50 && entries.length < 3; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        entries = (await sql(
          `SELECT a::text AS entry FROM audit_logs a WHERE a.entity_type = 'Inventory'
              AND a.entity_id IN ($1, $2)`,
          [id, asked.body.id],
        )) as Array<{ entry: string }>;
      }
      expect(entries).toHaveLength(3);
      for (const { entry } of entries) {
        expect(entry).not.toContain('responders');
        expect(entry).not.toContain(m.mateo);
      }
    });
  });
});
