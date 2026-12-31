/**
 * Unidades móviles (ADR-123, B1) por HTTP y contra PostgreSQL real, con `PermissionsGuard`,
 * `AudienceGuard`, los servicios y los permisos de las plantillas que siembran las migraciones;
 * solo se simula la sesión. Sin PII: nombres y correos sintéticos.
 *
 * Ejecutar (la base debe ser desechable), desde apps/api:
 *   DB_NAME=test pnpm exec jest --config jest.integration.config.js --runInBand src/modules/inventory/tests/mobile-units.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { StockLocationType, UserRole } from '@iwana/shared';
import { acquireLocationCodeLock } from '../services/inventory-postgres.util';
import { createMobileUnitsHarness } from './helpers/mobile-units-harness.fixture';
import { holdWhile } from './support/hold-while';

const enabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';

(enabled ? describe : describe.skip)('unidades móviles (DB real)', () => {
  const harness = createMobileUnitsHarness('mobile_units');
  const { tenantId, sql, one, user, item, balance, asset, as, asAdmin, createUnit, periods } =
    harness;
  const { nextSequence } = harness;
  let admin: string;
  let warehouse: string;

  beforeAll(async () => {
    await harness.start();
    ({ admin, warehouse } = harness);
  }, 300_000);

  afterAll(() => harness.stop(), 60_000);

  describe('alta', () => {
    it('crea la unidad con sus integrantes y deja la auditoría solo con identificadores', async () => {
      const lead = await user(UserRole.TECHNICIAN, 'Centinela-lider');
      const assistant = await user(UserRole.TECHNICIAN, 'Centinela-auxiliar');
      const unit = await createUnit({
        name: 'Unidad auditada',
        leadUserId: lead,
        assistantUserIds: [assistant],
      });

      expect(unit).toMatchObject({
        name: 'Unidad auditada',
        status: 'ACTIVE',
        lead: { userId: lead, displayName: 'Sintético Centinela-lider', active: true },
        vehicle: null,
        counts: { equipment: 0, materials: 0, tools: 0 },
        contents: [],
      });
      expect(
        unit.team.members.map((m: { userId: string; role: string }) => [m.userId, m.role]),
      ).toEqual([
        [lead, 'LEAD'],
        [assistant, 'ASSISTANT'],
      ]);
      const rows = await periods(unit.id);
      expect(rows).toHaveLength(2);
      expect(rows[0]!['started_at']).toEqual(rows[1]!['started_at']);
      expect(
        await sql('SELECT type, responsible_ref_id FROM stock_locations WHERE id = $1', [unit.id]),
      ).toEqual([{ type: 'MOBILE_TECHNICIAN', responsible_ref_id: lead }]);

      const audit = await sql(
        `SELECT action, entity_type, user_id, new_value FROM audit_logs WHERE entity_id = $1`,
        [unit.id],
      );
      expect(audit).toEqual([
        {
          action: 'CREATE',
          entity_type: 'MobileUnit',
          user_id: admin,
          new_value: {
            code: unit.code,
            leadUserId: lead,
            assistantUserIds: [assistant],
            vehicleAssetId: null,
          },
        },
      ]);
      expect(JSON.stringify(audit)).not.toMatch(/Centinela|Unidad auditada|example\.invalid/);
    });

    it('el vehículo entra por un traslado y queda a cargo del responsable', async () => {
      const vehicleAssetId = await asset(warehouse);
      const lead = await user(UserRole.TECHNICIAN);
      const unit = await createUnit({ leadUserId: lead, vehicleAssetId });

      expect(unit.vehicle).toMatchObject({ assetId: vehicleAssetId });
      expect(unit.counts).toEqual({ equipment: 0, materials: 0, tools: 0 });
      expect(unit.contents).toEqual([
        expect.objectContaining({ serializedAssetId: vehicleAssetId, isVehicle: true }),
      ]);
      expect(
        await sql(
          `SELECT current_status, current_location_id, current_responsible_ref_id
             FROM serialized_assets WHERE id = $1`,
          [vehicleAssetId],
        ),
      ).toEqual([
        {
          current_status: 'ASSIGNED_TO_TECHNICIAN',
          current_location_id: unit.id,
          current_responsible_ref_id: lead,
        },
      ]);
      const lines = await sql<{ location_id: string; quantity: string }>(
        `SELECT l.location_id, l.quantity::float AS quantity FROM stock_movement_lines l
           JOIN stock_movements m ON m.id = l.movement_id
          WHERE m.origin = 'TRANSFER' AND l.serialized_asset_id = $1 ORDER BY 2`,
        [vehicleAssetId],
      );
      expect(lines).toEqual([
        { location_id: warehouse, quantity: -1 },
        { location_id: unit.id, quantity: 1 },
      ]);
    });

    it.each([
      ['no está disponible', () => asset(warehouse, 'IN_REPAIR')],
      ['ya está en otra unidad', async () => asset((await createUnit()).id)],
      ['no existe', async () => randomUUID()],
    ])('un vehículo que %s: 400 y no queda la unidad', async (_name, vehicle) => {
      const vehicleAssetId = await vehicle();
      const leadUserId = await user(UserRole.TECHNICIAN);
      await asAdmin()
        .post('mobile-units', { name: 'Fallida', leadUserId, vehicleAssetId })
        .expect(400);
      expect(await sql(`SELECT id FROM stock_locations WHERE name = 'Fallida'`)).toEqual([]);
      expect(
        await sql('SELECT id FROM mobile_unit_members WHERE user_id = $1', [leadUserId]),
      ).toEqual([]);
    });

    it.each([
      ['contratista con auxiliares', UserRole.CONTRACTOR, UserRole.TECHNICIAN],
      ['auxiliar contratista', UserRole.TECHNICIAN, UserRole.CONTRACTOR],
      ['auxiliar de otra categoría', UserRole.TECHNICIAN, UserRole.NOC],
      ['responsable de otra categoría', UserRole.SUPPORT, UserRole.TECHNICIAN],
    ])('%s: 400', async (_name, leadRole, assistantRole) => {
      await asAdmin()
        .post('mobile-units', {
          name: 'No admitida',
          leadUserId: await user(leadRole),
          assistantUserIds: [await user(assistantRole)],
        })
        .expect(400);
    });

    it('espera el turno del código sin retener al vehículo ni a las personas, como un consumo', async () => {
      const vehicleAssetId = await asset(warehouse);
      const leadUserId = await user(UserRole.TECHNICIAN);
      const [created, free] = await holdWhile(
        harness.dataSource,
        harness.tenant.schemaName,
        (manager) => acquireLocationCodeLock(manager, tenantId),
        [
          async () =>
            (
              await asAdmin().post('mobile-units', {
                name: 'En espera',
                leadUserId,
                vehicleAssetId,
              })
            ).status,
          () =>
            harness.inSchema(async (qr) => {
              const [row] = await qr.query(
                `SELECT pg_try_advisory_xact_lock(hashtext($1)) AS person,
                        EXISTS (SELECT 1 FROM (SELECT id FROM serialized_assets WHERE id = $2
                                                FOR UPDATE SKIP LOCKED) held) AS vehicle`,
                [`mobile-unit-person:${tenantId}:${leadUserId}`, vehicleAssetId],
              );
              return row;
            }),
        ],
      );
      expect(free).toEqual({ status: 'fulfilled', value: { person: true, vehicle: true } });
      expect(created).toEqual({ status: 'fulfilled', value: 201 });
    });

    it('un contratista solo sí es una unidad', async () => {
      const unit = await createUnit({ leadUserId: await user(UserRole.CONTRACTOR) });
      expect(unit.team.members).toHaveLength(1);
    });

    it('persona inactiva o borrada: 400', async () => {
      const inactive = await user(UserRole.TECHNICIAN);
      await sql(`UPDATE users SET status = 'INACTIVE' WHERE id = $1`, [inactive]);
      const deleted = await user(UserRole.TECHNICIAN);
      await sql('UPDATE users SET deleted_at = now() WHERE id = $1', [deleted]);
      for (const leadUserId of [inactive, deleted]) {
        await asAdmin().post('mobile-units', { name: 'No admitida', leadUserId }).expect(400);
      }
    });

    it('persona ya integrada: 409 con el nombre de su unidad', async () => {
      const assistant = await user(UserRole.TECHNICIAN);
      await createUnit({ name: 'Unidad ocupada', assistantUserIds: [assistant] });
      const response = await asAdmin()
        .post('mobile-units', { name: 'Segunda', leadUserId: assistant })
        .expect(409);
      expect(response.body.message).toBe('Una de las personas ya está en Unidad ocupada.');
    });

    it('dos altas a la vez con la misma persona: solo una', async () => {
      const leadUserId = await user(UserRole.TECHNICIAN);
      const client = asAdmin();
      const statuses = await Promise.all(
        ['A', 'B'].map(
          async (name) => (await client.post('mobile-units', { name, leadUserId })).status,
        ),
      );
      expect(statuses.sort()).toEqual([201, 409]);
    });
  });

  it('las personas del selector traen su motivo si no están libres', async () => {
    const free = await user(UserRole.CONTRACTOR);
    const taken = await user(UserRole.TECHNICIAN);
    const supporting = await user(UserRole.TECHNICIAN);
    const outsider = await user(UserRole.NOC);
    const unit = await createUnit({ name: 'Unidad selector', leadUserId: taken });
    await sql(
      `INSERT INTO mobile_unit_absences
         (tenant_id, user_id, kind, host_location_id, started_by_user_id, expected_return_on)
       VALUES ($1, $2, 'SUPPORT', $3, $4, CURRENT_DATE)`,
      [tenantId, supporting, unit.id, admin],
    );
    const { body, text } = await asAdmin().get('mobile-units/people').expect(200);
    const byId = new Map(body.data.map((p: { userId: string }) => [p.userId, p]));
    expect(byId.get(free)).toMatchObject({ canAssist: false, unavailableReason: null });
    expect(byId.get(taken)).toMatchObject({
      canAssist: true,
      unavailableReason: 'Ya está en Unidad selector',
    });
    expect(byId.get(supporting)).toMatchObject({
      unavailableReason: 'Está apoyando a Unidad selector',
    });
    expect(byId.has(outsider)).toBe(false);
    expect(text).not.toContain('example.invalid');
    await asAdmin().post('mobile-units', { name: 'Con apoyo', leadUserId: supporting }).expect(409);
  });

  describe('lectura (B-1)', () => {
    let unit: { id: string; name: string };
    const leadName = `Lider${randomUUID().slice(0, 8)}`;
    const assistantName = `Auxiliar${randomUUID().slice(0, 8)}`;
    let writeOff: string;

    beforeAll(async () => {
      unit = await createUnit({
        name: 'Unidad leída',
        leadUserId: await user(UserRole.TECHNICIAN, leadName),
        assistantUserIds: [await user(UserRole.TECHNICIAN, assistantName)],
      });
      const itemId = await item('CONSUMABLE');
      await balance(itemId, unit.id, 5);
      await balance(await item('CONSUMABLE', 'TOOLS'), unit.id, 1);
      await asset(unit.id, 'ASSIGNED_TO_TECHNICIAN');
      writeOff = await one(
        `INSERT INTO inventory_write_offs
           (tenant_id, item_id, location_id, quantity, reason, status, requested_by_user_id, responders)
         VALUES ($1, $2, $3, 1, 'LOST', 'PENDING_APPROVAL', $4, $5) RETURNING id`,
        [tenantId, itemId, unit.id, admin, JSON.stringify([{ centinela: 'responde' }])],
      );
    });

    it.each([UserRole.TECHNICIAN, UserRole.NOC, UserRole.SUPPORT, UserRole.AUDITOR])(
      '%s ve la unidad y su responsable, sin integrantes, historial ni quién responde por una baja',
      async (role) => {
        const client = as(await user(role), role);
        const list = await client.get('mobile-units?search=Unidad%20leída').expect(200);
        expect(list.body.data).toHaveLength(1);
        const detail = await client.get(`mobile-units/${unit.id}`).expect(200);
        for (const record of [list.body.data[0], detail.body]) {
          expect(record.lead.displayName).toContain(leadName);
          expect(record.counts).toEqual({ equipment: 1, materials: 1, tools: 1 });
          expect(record).not.toHaveProperty('team');
          expect(record).not.toHaveProperty('history');
        }
        expect(detail.body.contents).toHaveLength(3);

        const writeOffs = await client.get('write-offs').expect(200);
        expect(writeOffs.body.data).toHaveLength(1);
        const one = await client.get(`write-offs/${writeOff}`).expect(200);
        for (const { text } of [list, detail, writeOffs, one]) {
          expect(text).not.toContain(assistantName);
          expect(text).not.toMatch(/responders|centinela/);
        }
        await client.get('mobile-units/people').expect(403);
      },
    );

    it('buscar a un auxiliar solo encuentra su unidad con el permiso de integrantes', async () => {
      const search = (client: ReturnType<typeof as>, text: string) =>
        client.get(`mobile-units?search=${text}`).expect(200);
      const technician = await user(UserRole.TECHNICIAN);
      const denied = await search(as(technician, UserRole.TECHNICIAN), assistantName);
      expect(denied.body).toMatchObject({ data: [], meta: { total: 0 } });
      const byLead = await search(as(technician, UserRole.TECHNICIAN), leadName.toUpperCase());
      expect(byLead.body.meta.total).toBe(1);
      const allowed = await search(asAdmin(), assistantName);
      expect(allowed.body.data).toEqual([expect.objectContaining({ id: unit.id })]);
    });

    it('con el permiso llegan los integrantes y el historial', async () => {
      const keeper = await user(UserRole.WAREHOUSE);
      const { body } = await as(keeper, UserRole.WAREHOUSE)
        .get(`mobile-units/${unit.id}`)
        .expect(200);
      expect(body.team.members).toHaveLength(2);
      expect(body.history).toHaveLength(2);
    });

    it('un usuario borrado conserva su nombre', async () => {
      const lead = await user(UserRole.TECHNICIAN, 'Retirado');
      const { id } = await createUnit({ leadUserId: lead });
      await sql('UPDATE users SET deleted_at = now() WHERE id = $1', [lead]);
      const { body } = await asAdmin().get(`mobile-units/${id}`).expect(200);
      expect(body.lead).toEqual({ userId: lead, displayName: 'Sintético Retirado', active: false });
    });

    it('cuenta las entregas pendientes y con diferencia, y pagina', async () => {
      const lead = await user(UserRole.TECHNICIAN);
      const { id } = await createUnit({ name: 'Unidad entregas', leadUserId: lead });
      // Otras unidades de la suite ya tienen entregas: se compara el aumento.
      const { indicators } = (await asAdmin().get('mobile-units').expect(200)).body;
      for (const status of ['PENDING', 'DIFFERENCE', 'CONFIRMED']) {
        const movement = await one(
          `INSERT INTO stock_movements (tenant_id, movement_number, origin, origin_context, idempotency_key)
           VALUES ($1, $2, 'TRANSFER', 'sintetico', $2) RETURNING id`,
          [tenantId, `SINT-${nextSequence()}`],
        );
        await sql(
          `INSERT INTO mobile_unit_confirmations
             (tenant_id, location_id, user_id, subject, movement_id, status)
           VALUES ($1, $2, $3, 'DELIVERY', $4, $5)`,
          [tenantId, id, lead, movement, status],
        );
      }
      const { body } = await asAdmin().get('mobile-units?search=entregas&limit=1').expect(200);
      expect(body.data).toEqual([
        expect.objectContaining({ id, pendingDeliveries: 1, deliveriesWithDifference: 1 }),
      ]);
      expect(body.indicators).toMatchObject({
        withPendingDeliveries: indicators.withPendingDeliveries + 1,
        withDifference: indicators.withDifference + 1,
      });
      const page = await asAdmin().get('mobile-units?limit=1&page=2').expect(200);
      expect(page.body.data).toHaveLength(1);
      expect(page.body.meta.total).toBe(page.body.indicators.active);
    });

    it('una bodega que no es unidad, o un id inexistente: 404', async () => {
      await asAdmin().get(`mobile-units/${warehouse}`).expect(404);
      await asAdmin().get(`mobile-units/${randomUUID()}`).expect(404);
    });
  });

  it('sin el permiso, o con sesión de plataforma, no se escribe: 403', async () => {
    const { id } = await createUnit();
    const technician = await user(UserRole.TECHNICIAN);
    for (const client of [
      as(technician, UserRole.TECHNICIAN),
      as(randomUUID(), 'SUPER_ADMIN' as UserRole, 'platform'),
    ]) {
      await client.post('mobile-units', { name: 'X', leadUserId: technician }).expect(403);
      await client.patch(`mobile-units/${id}`, { name: 'X' }).expect(403);
      await client.post(`mobile-units/${id}/close`).expect(403);
    }
  });

  describe('edición y cierre', () => {
    it('cambia nombre y vehículo; el vehículo debe estar en la unidad', async () => {
      const unit = await createUnit();
      const inside = await asset(unit.id, 'ASSIGNED_TO_TECHNICIAN');
      await asAdmin()
        .patch(`mobile-units/${unit.id}`, { vehicleAssetId: await asset(warehouse) })
        .expect(400);
      const { body } = await asAdmin()
        .patch(`mobile-units/${unit.id}`, { name: 'Renombrada', vehicleAssetId: inside })
        .expect(200);
      expect(body).toMatchObject({ name: 'Renombrada', vehicle: { assetId: inside } });
      expect(body.counts.equipment).toBe(0);
      const cleared = await asAdmin()
        .patch(`mobile-units/${unit.id}`, { vehicleAssetId: null })
        .expect(200);
      expect(cleared.body.vehicle).toBeNull();
      const audit = await sql(
        `SELECT new_value FROM audit_logs WHERE entity_id = $1 AND action = 'UPDATE'`,
        [unit.id],
      );
      expect(audit).toHaveLength(2);
      expect(JSON.stringify(audit)).not.toContain('Renombrada');
    });

    it('no cierra con contenido; vacía, termina las vigencias y libera a su personal', async () => {
      const lead = await user(UserRole.TECHNICIAN);
      const unit = await createUnit({ leadUserId: lead });
      const itemId = await item('CONSUMABLE');
      await balance(itemId, unit.id, 2);
      await asAdmin().post(`mobile-units/${unit.id}/close`).expect(409);
      await sql('UPDATE stock_balances SET quantity_on_hand = 0 WHERE item_id = $1', [itemId]);

      const { body } = await asAdmin().post(`mobile-units/${unit.id}/close`).expect(200);
      expect(body).toMatchObject({ status: 'INACTIVE', lead: null, team: { members: [] } });
      expect(body.history).toEqual([expect.objectContaining({ userId: lead })]);
      expect(body.history[0].endedAt).not.toBeNull();
      await asAdmin().post(`mobile-units/${unit.id}/close`).expect(409);
      await asAdmin().patch(`mobile-units/${unit.id}`, { name: 'X' }).expect(409);
      await createUnit({ leadUserId: lead });
    });

    it('no cierra con un relevo o un apoyo abierto', async () => {
      const unit = await createUnit();
      const next = await user(UserRole.TECHNICIAN);
      const handover = await one(
        `INSERT INTO mobile_unit_handovers (tenant_id, location_id, next_lead_user_id, opened_by_user_id)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [tenantId, unit.id, next, admin],
      );
      const blocked = await asAdmin().post(`mobile-units/${unit.id}/close`).expect(409);
      expect(blocked.body.message).toContain('relevo');
      await sql('DELETE FROM mobile_unit_handovers WHERE id = $1', [handover]);
      await sql(
        `INSERT INTO mobile_unit_absences
           (tenant_id, user_id, kind, host_location_id, started_by_user_id, expected_return_on)
         VALUES ($1, $2, 'SUPPORT', $3, $4, CURRENT_DATE)`,
        [tenantId, next, unit.id, admin],
      );
      const supported = await asAdmin().post(`mobile-units/${unit.id}/close`).expect(409);
      expect(supported.body.message).toContain('apoya');
    });
  });

  describe('Bodegas no es una segunda vía (B-8)', () => {
    it('no cambia el estado ni el responsable de una unidad, y las vigencias quedan intactas', async () => {
      const unit = await createUnit({ assistantUserIds: [await user(UserRole.TECHNICIAN)] });
      const before = await periods(unit.id);
      const other = await user(UserRole.TECHNICIAN);
      for (const body of [
        { status: 'INACTIVE' },
        { responsibleRefId: other },
        { responsibleRefId: null },
      ]) {
        await asAdmin().patch(`locations/${unit.id}`, body).expect(409);
      }
      expect(await periods(unit.id)).toEqual(before);
      // Con los mismos valores, el formulario de Bodegas sigue pudiendo cambiar nombre y capacidad.
      const { body } = await asAdmin()
        .patch(`locations/${unit.id}`, {
          name: 'Con capacidad',
          status: 'ACTIVE',
          responsibleRefId: unit.lead.userId,
          maxCapacity: 20,
        })
        .expect(200);
      expect(body).toMatchObject({ name: 'Con capacidad', maxCapacity: '20.00' });
    });

    it('una unidad cerrada no se reabre desde Bodegas', async () => {
      const unit = await createUnit();
      await asAdmin().post(`mobile-units/${unit.id}/close`).expect(200);
      await asAdmin().patch(`locations/${unit.id}`, { status: 'ACTIVE' }).expect(409);
    });

    it.each([StockLocationType.MOBILE_TECHNICIAN, StockLocationType.MOBILE_CREW])(
      'no crea bodegas %s',
      async (type) => {
        const responsibleRefId = await user(UserRole.TECHNICIAN);
        await asAdmin()
          .post('locations', { name: 'Directa', type, status: 'ACTIVE', responsibleRefId })
          .expect(400);
        expect(await sql(`SELECT id FROM stock_locations WHERE name = 'Directa'`)).toEqual([]);
      },
    );
  });
});
