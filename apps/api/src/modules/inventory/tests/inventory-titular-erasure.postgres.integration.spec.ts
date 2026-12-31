/**
 * Supresión de las notas de unidades móviles (ADR-123 D10) contra PostgreSQL real, con los
 * triggers de la migración 255. Datos ficticios.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@iwana/shared';
import { createErasureAdapter } from '../../../cli/anonymize-titular';
import { InventoryPrivacyModule } from '../privacy/inventory-privacy.module';
import { InventoryTitularErasureParticipant } from '../privacy/inventory-titular-erasure.participant';
import { HARNESS_TIMEZONE, createMobileUnitsHarness } from './helpers/mobile-units-harness.fixture';

const enabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const NOTE = 'Nota ficticia';

it('Inventario entrega su participante a la supresión', () => {
  expect(Reflect.getMetadata('exports', InventoryPrivacyModule)).toContain(
    InventoryTitularErasureParticipant,
  );
});

(enabled ? describe : describe.skip)('supresión de notas de unidades móviles (DB real)', () => {
  const harness = createMobileUnitsHarness('unit_erasure');
  const { tenantId, sql, one, user, createUnit, balance, item } = harness;
  const cryptoKeys = {
    activeEncryptionKey: randomBytes(32),
    previousEncryptionKey: null,
    hashKey: randomBytes(32),
  };
  const participant = new InventoryTitularErasureParticipant(new ConfigService({}));
  const erase = (userId: string, mode: 'dry-run' | 'apply' = 'apply') =>
    harness.inTenant(() =>
      harness.inSchema((qr) =>
        participant.apply(
          {
            partyId: null,
            subscriberIds: [],
            expedienteIds: [],
            userIds: [userId],
            cryptoKeys,
          },
          qr,
          mode,
        ),
      ),
    );

  /** Unidad con una ausencia cerrada, un relevo descartado y una diferencia ya resuelta. */
  async function history() {
    const person = await user(UserRole.TECHNICIAN);
    const other = await user(UserRole.TECHNICIAN);
    const { id: unitId } = await createUnit({ leadUserId: person, assistantUserIds: [other] });
    const absence = (userId: string) =>
      one(
        `INSERT INTO mobile_unit_absences
           (tenant_id, user_id, kind, home_location_id, started_by_user_id, expected_return_on,
            ended_at, ended_by_user_id, end_reason, void_reason)
         VALUES ($1, $2, 'AWAY', $3, $4, CURRENT_DATE, now(), $4, $5, $5) RETURNING id`,
        [tenantId, userId, unitId, harness.admin, NOTE],
      );
    const handover = await one(
      `INSERT INTO mobile_unit_handovers
         (tenant_id, location_id, status, next_lead_user_id, opened_by_user_id, cancelled_at,
          cancelled_by_user_id, cancel_reason)
       VALUES ($1, $2, 'CANCELLED', $3, $4, now(), $4, $5) RETURNING id`,
      [tenantId, unitId, person, harness.admin, NOTE],
    );
    const absences = { own: await absence(person), other: await absence(other) };
    const confirmation = async (userId: string, absenceId: string) => {
      const id = await one(
        `INSERT INTO mobile_unit_confirmations
           (tenant_id, location_id, user_id, subject, absence_id, status)
         VALUES ($1, $2, $3, 'SUPPORT_START', $4, 'CONFIRMED') RETURNING id`,
        [tenantId, unitId, userId, absenceId],
      );
      for (const [actorId, action, note] of [
        [userId, 'DIFFERENCE', NOTE],
        [harness.admin, 'RESOLVE', NOTE],
        [userId, 'CONFIRM', null],
      ]) {
        await sql(
          `INSERT INTO mobile_unit_confirmation_events
             (tenant_id, confirmation_id, actor_user_id, action, note)
           VALUES ($1, $2, $3, $4, $5)`,
          [tenantId, id, actorId, action, note],
        );
      }
      return id;
    };
    return {
      person,
      unitId,
      absences,
      handover,
      own: await confirmation(person, absences.own),
      other: await confirmation(other, absences.other),
    };
  }
  const events = (confirmationId: string) =>
    sql(
      `SELECT action, note, note_erased_at IS NOT NULL AS erased
         FROM mobile_unit_confirmation_events WHERE confirmation_id = $1 ORDER BY occurred_at`,
      [confirmationId],
    );
  const reasons = (absenceId: string) =>
    sql('SELECT end_reason, void_reason FROM mobile_unit_absences WHERE id = $1', [absenceId]);
  const untouched = [
    { action: 'DIFFERENCE', note: NOTE, erased: false },
    { action: 'RESOLVE', note: NOTE, erased: false },
    { action: 'CONFIRM', note: null, erased: false },
  ];

  beforeAll(() => harness.start(), 300_000);
  afterAll(() => harness.stop(), 60_000);

  it('quita las notas y motivos de la persona, conserva los hechos y no toca a los demás', async () => {
    const h = await history();
    expect(
      (await erase(h.person, 'dry-run')).map(({ table, changed }) => [table, changed]),
    ).toEqual([
      ['mobile_unit_absences', 0],
      ['mobile_unit_handovers', 0],
      ['mobile_unit_confirmation_events', 0],
    ]);
    expect(await events(h.own)).toEqual(untouched);

    const results = await erase(h.person);
    expect(results.map(({ table, changed, residual }) => [table, changed, residual])).toEqual([
      ['mobile_unit_absences', 1, 0],
      ['mobile_unit_handovers', 1, 0],
      ['mobile_unit_confirmation_events', 2, 0],
    ]);
    expect(await reasons(h.absences.own)).toEqual([
      { end_reason: 'ANONIMIZADO', void_reason: 'ANONIMIZADO' },
    ]);
    expect(
      await sql('SELECT status, cancel_reason FROM mobile_unit_handovers WHERE id = $1', [
        h.handover,
      ]),
    ).toEqual([{ status: 'CANCELLED', cancel_reason: 'ANONIMIZADO' }]);
    expect(await events(h.own)).toEqual([
      { action: 'DIFFERENCE', note: null, erased: true },
      { action: 'RESOLVE', note: null, erased: true },
      { action: 'CONFIRM', note: null, erased: false },
    ]);
    expect(await events(h.other)).toEqual(untouched);
    expect(await reasons(h.absences.other)).toEqual([{ end_reason: NOTE, void_reason: NOTE }]);
    expect((await erase(h.person)).map(({ changed }) => changed)).toEqual([0, 0, 0]);
  });

  it('quita también la copia del motivo de un relevo que quedó en la confirmación de otra persona', async () => {
    const lead = await user(UserRole.TECHNICIAN);
    const leaving = await user(UserRole.TECHNICIAN);
    const { id: unitId } = await createUnit({ leadUserId: lead, assistantUserIds: [leaving] });
    const itemId = await item('CONSUMABLE');
    await balance(itemId, unitId, 1);
    const admin = harness.asAdmin();
    const { body } = await admin.get(`mobile-units/${unitId}`).expect(200);
    const opened = await admin
      .post(`mobile-units/${unitId}/handovers`, {
        leadUserId: lead,
        contentsVersion: body.contentsVersion,
        stock: [{ itemId, lotId: null, condition: 'NEW', countedQuantity: 1 }],
      })
      .expect(201);
    // Con el relevo abierto, sus notas aún son prueba.
    await expect(erase(leaving)).rejects.toMatchObject({
      response: { code: 'PRIVACY_ERASURE_MOBILE_UNIT_OPEN' },
    });
    await admin
      .post(`mobile-units/${unitId}/handovers/${opened.body.handovers[0].id}/cancel`, {
        reason: NOTE,
      })
      .expect(200);
    await erase(leaving);
    const { text } = await admin.get(`mobile-units/${unitId}`).expect(200);
    expect(text).not.toContain(NOTE);
    expect(text).toContain('ANONIMIZADO');
  });

  it('no toca filas de otra empresa aunque citen a la misma persona', async () => {
    const h = await history();
    const foreign = randomUUID();
    const rows = {
      absence: await one(
        `INSERT INTO mobile_unit_absences
           (tenant_id, user_id, kind, home_location_id, started_by_user_id, expected_return_on,
            ended_at, ended_by_user_id, end_reason)
         VALUES ($1, $2, 'AWAY', $3, $2, CURRENT_DATE, now(), $2, $4) RETURNING id`,
        [foreign, h.person, h.unitId, NOTE],
      ),
      handover: await one(
        `INSERT INTO mobile_unit_handovers
           (tenant_id, location_id, status, next_lead_user_id, opened_by_user_id, cancelled_at,
            cancelled_by_user_id, cancel_reason)
         VALUES ($1, $2, 'CANCELLED', $3, $3, now(), $3, $4) RETURNING id`,
        [foreign, h.unitId, h.person, NOTE],
      ),
    };
    const confirmation = await one(
      `INSERT INTO mobile_unit_confirmations
         (tenant_id, location_id, user_id, subject, absence_id, status)
       VALUES ($1, $2, $3, 'SUPPORT_START', $4, 'DIFFERENCE') RETURNING id`,
      [foreign, h.unitId, h.person, rows.absence],
    );
    await sql(
      `INSERT INTO mobile_unit_confirmation_events
         (tenant_id, confirmation_id, actor_user_id, action, note)
       VALUES ($1, $2, $3, 'DIFFERENCE', $4)`,
      [foreign, confirmation, h.person, NOTE],
    );

    await erase(h.person);

    expect(await events(confirmation)).toEqual([untouched[0]]);
    expect(
      await sql('SELECT end_reason AS reason FROM mobile_unit_absences WHERE id = $1', [
        rows.absence,
      ]),
    ).toEqual([{ reason: NOTE }]);
    expect(
      await sql('SELECT cancel_reason AS reason FROM mobile_unit_handovers WHERE id = $1', [
        rows.handover,
      ]),
    ).toEqual([{ reason: NOTE }]);
  });

  it('una baja pendiente de un equipo en tránsito también es prueba de quienes respondían', async () => {
    const h = await history();
    const assetId = await harness.asset(harness.warehouse);
    await sql(
      `INSERT INTO inventory_write_offs
         (tenant_id, serialized_asset_id, quantity, reason, status, requested_by_user_id, responders)
       VALUES ($1, $2, 1, 'LOST', 'PENDING_APPROVAL', $3, $4)`,
      [
        tenantId,
        assetId,
        harness.admin,
        JSON.stringify({
          side: null,
          chosenByUserId: null,
          teams: [{ side: null, people: [{ userId: h.person }] }],
        }),
      ],
    );
    await expect(erase(h.person)).rejects.toMatchObject({
      response: { code: 'PRIVACY_ERASURE_MOBILE_UNIT_OPEN' },
    });
  });

  it('quien iba a entrar con un relevo abierto tampoco se suprime todavía', async () => {
    const lead = await user(UserRole.TECHNICIAN);
    const entering = await user(UserRole.TECHNICIAN);
    const { id: unitId } = await createUnit({ leadUserId: lead });
    const itemId = await item('CONSUMABLE');
    await balance(itemId, unitId, 1);
    const admin = harness.asAdmin();
    const { body } = await admin.get(`mobile-units/${unitId}`).expect(200);
    await admin
      .post(`mobile-units/${unitId}/handovers`, {
        leadUserId: lead,
        assistantUserIds: [entering],
        contentsVersion: body.contentsVersion,
        stock: [{ itemId, lotId: null, condition: 'NEW', countedQuantity: 1 }],
      })
      .expect(201);
    await expect(erase(entering)).rejects.toMatchObject({
      response: { code: 'PRIVACY_ERASURE_MOBILE_UNIT_OPEN' },
    });
  });

  it.each([
    [
      'una diferencia',
      (h: Awaited<ReturnType<typeof history>>) =>
        sql(`UPDATE mobile_unit_confirmations SET status = 'DIFFERENCE' WHERE id = $1`, [h.other]),
    ],
    [
      'un relevo',
      (h: Awaited<ReturnType<typeof history>>) =>
        sql(
          `INSERT INTO mobile_unit_handovers (tenant_id, location_id, next_lead_user_id, opened_by_user_id)
           VALUES ($1, $2, $3, $3)`,
          [tenantId, h.unitId, harness.admin],
        ),
    ],
    [
      'una baja',
      async (h: Awaited<ReturnType<typeof history>>) => {
        const itemId = await item('CONSUMABLE');
        await balance(itemId, h.unitId, 1);
        await harness
          .asAdmin()
          .post('write-offs', {
            itemId,
            locationId: h.unitId,
            quantity: 1,
            reason: 'LOST',
            occurredOn: new Date().toLocaleDateString('en-CA', { timeZone: HARNESS_TIMEZONE }),
          })
          .expect(201);
      },
    ],
  ])('se niega mientras haya %s sin resolver en su unidad', async (_name, open) => {
    const h = await history();
    await open(h);
    await expect(erase(h.person)).rejects.toMatchObject({
      response: { code: 'PRIVACY_ERASURE_MOBILE_UNIT_OPEN' },
    });
    expect(await events(h.own)).toEqual(untouched);
    // La vista previa sí se puede consultar.
    await expect(erase(h.person, 'dry-run')).resolves.toHaveLength(3);
  });

  it('el proceso de supresión lo ejecuta con los demás', async () => {
    const h = await history();
    await sql('UPDATE users SET deleted_at = now() WHERE id = $1', [h.person]);
    const { results } = await harness.inTenant(() =>
      harness.inSchema((qr) =>
        createErasureAdapter(new ConfigService({})).applyScope(
          {
            partyId: null,
            subscriberIds: [],
            expedienteIds: [],
            userIds: [h.person],
            tenantSchema: harness.tenant.schemaName,
            cryptoKeys,
          },
          qr,
          'dry-run',
        ),
      ),
    );
    expect(results.map(({ table }) => table)).toContain('mobile_unit_confirmation_events');
  });
});
