import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { MobileUnits2550000000255 } from './255_mobile_units';
import { applyTenantMigrationsInOrder, createTenantDataSource } from './runner';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

/**
 * Migración 255 en PostgreSQL real (ADR-123): carga inicial, unicidad de vigencias, evidencia
 * inmutable (condición B-2) y reversa.
 */
const SCHEMA = ephemeralSchemaName('tenant_m255_');
const TENANT_ID = randomUUID();
const ACTOR = randomUUID();
const DESTRUCTIVE = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const databaseAllowed = /^(test|iwana_it_[a-z0-9_]+)$/u.test(process.env['DB_NAME'] ?? '');
const describeWithDb = dbAvailable && databaseAllowed ? describe : describe.skip;
const FORBIDDEN = '42501';
const UNIQUE = '23505';
const CHECK = '23514';

jest.setTimeout(900_000);

describeWithDb('Migración 255 — unidades móviles', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new MobileUnits2550000000255();

  function qr(): QueryRunner {
    if (!runner) throw new Error('QueryRunner no inicializado.');
    return runner;
  }
  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await qr().query(sql, params)) as T[];

  /** Ejecuta en un punto de guardado y devuelve el código de rechazo o «aceptado». */
  async function codeOf(sql: string, params: unknown[] = []): Promise<string> {
    await qr().query('SAVEPOINT sp_m255');
    try {
      await qr().query(sql, params);
    } catch (error) {
      await qr().query('ROLLBACK TO SAVEPOINT sp_m255');
      return (error as { code?: string }).code ?? 'sin-codigo';
    }
    await qr().query('RELEASE SAVEPOINT sp_m255');
    return 'aceptado';
  }
  async function messageOf(operation: () => Promise<unknown>): Promise<string> {
    await qr().query('SAVEPOINT sp_m255_op');
    try {
      await operation();
      return 'aceptado';
    } catch (error) {
      return (error as Error).message;
    } finally {
      await qr().query('ROLLBACK TO SAVEPOINT sp_m255_op');
    }
  }

  let users = 0;
  async function user(role = 'TECHNICIAN', deleted = false): Promise<string> {
    users += 1;
    const [row] = await rows<{ id: string }>(
      `INSERT INTO users (email, email_hmac, password_hash, role, status, tenant_id, deleted_at)
       VALUES ($1 || '@example.invalid', $1, 'x', $2, 'ACTIVE', $3, CASE WHEN $4::boolean THEN now() END)
       RETURNING id`,
      [`m255-${users}`, role, TENANT_ID, deleted],
    );
    return row!.id;
  }
  async function location(
    code: string,
    responsible: string | null,
    type = 'MOBILE_TECHNICIAN',
    status = 'ACTIVE',
  ): Promise<string> {
    const [row] = await rows<{ id: string }>(
      `INSERT INTO stock_locations (tenant_id, code, name, type, status, responsible_ref_id)
       VALUES ($1, $2, $2, $3, $4, $5) RETURNING id`,
      [TENANT_ID, code, type, status, responsible],
    );
    return row!.id;
  }
  const member = `INSERT INTO mobile_unit_members
      (tenant_id, location_id, user_id, role, opened_by_user_id) VALUES ($1, $2, $3, $4, $5)`;
  const present = async () =>
    (
      await rows<{ name: string }>(
        `SELECT table_name AS name FROM information_schema.tables
          WHERE table_schema = $1 AND table_name LIKE 'mobile_unit%'
         UNION ALL
         SELECT table_name || '.' || column_name FROM information_schema.columns
          WHERE table_schema = $1 AND column_name IN
            ('vehicle_asset_id', 'occurred_on', 'occurred_time', 'responders')
         UNION ALL
         SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = $1 AND (p.proname LIKE '%mobile_unit%' OR p.proname LIKE '%write_off%')
         UNION ALL
         SELECT permission_key FROM access_permission_catalog
          WHERE permission_key IN ('inventory.own_unit.confirm', 'inventory.mobile_units.manage')
          ORDER BY 1`,
        [SCHEMA],
      )
    ).map(({ name }) => name);

  beforeAll(async () => {
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? 'localhost',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5432', 10),
      username: credentials.username,
      password: credentials.password,
      database: process.env['DB_NAME'] ?? '',
      entities: [],
      migrations: [],
      synchronize: false,
      logging: false,
      extra: { max: 2, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(`CREATE SCHEMA "${SCHEMA}"`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Migración 255 sintética', $2, $3, 'INACTIVE', $4)`,
      [TENANT_ID, SCHEMA.replaceAll('_', '-'), SCHEMA, `${SCHEMA}@invalid.example`],
    );
    const tenantDataSource = createTenantDataSource(dataSource, SCHEMA);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.query(`SET search_path TO "${SCHEMA}"`);

    // Un rol propio y una suspensión anteriores: la 255 se vuelve a aplicar sobre ellos.
    await migration.down(runner);
    await runner.query(
      `WITH own AS (INSERT INTO access_profiles (tenant_id, name) VALUES ($1, 'Propio') RETURNING id)
       INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT $1, id, 'inventory.stock.manage' FROM own`,
      [TENANT_ID],
    );
    await runner.query(
      `INSERT INTO users (id, email, email_hmac, password_hash, role, status, tenant_id)
       VALUES ($1, 'actor@example.invalid', 'm255-actor', 'x', 'NOC', 'ACTIVE', $2)`,
      [ACTOR, TENANT_ID],
    );
    await runner.query(
      `INSERT INTO access_permission_suspensions (tenant_id, user_id, permission_key)
       VALUES ($1, $2, 'inventory.stock.manage')`,
      [TENANT_ID, ACTOR],
    );
    await migration.up(runner);
  });

  beforeEach(async () => {
    delete process.env[DESTRUCTIVE];
    await qr().startTransaction();
  });
  afterEach(async () => {
    await qr().rollbackTransaction();
  });

  afterAll(async () => {
    delete process.env[DESTRUCTIVE];
    try {
      if (runner && !runner.isReleased) await runner.release();
    } finally {
      if (dataSource?.isInitialized) {
        await dataSource.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [TENANT_ID]);
        await dataSource.destroy();
      }
    }
  });

  describe('carga inicial y reversa', () => {
    it('down retira todo y up lo repone con el responsable de cada bodega móvil activa', async () => {
      const before = await present();
      expect(before).toHaveLength(15);
      await migration.down(qr());
      expect(await present()).toEqual([]);

      const lead = await user();
      const former = await user();
      const unit = await location('MOV-A', lead);
      await location('MOV-INACTIVA', former, 'MOBILE_TECHNICIAN', 'INACTIVE');
      await location('CUA-INACTIVA', former, 'MOBILE_CREW', 'INACTIVE');
      await location('PRI-A', null, 'MAIN_WAREHOUSE');
      await migration.up(qr());

      expect(await present()).toEqual(before);
      expect(
        await rows(
          `SELECT location_id, user_id, role, ended_at, opened_by_user_id,
                  started_at > now() - interval '1 hour' AS recent FROM mobile_unit_members`,
        ),
      ).toEqual([
        {
          location_id: unit,
          user_id: lead,
          role: 'LEAD',
          ended_at: null,
          opened_by_user_id: null,
          recent: true,
        },
      ]);
      // Con solo la carga inicial, la reversa no se niega.
      await migration.down(qr());
      expect(await present()).toEqual([]);
    });

    it.each([
      ['una bodega de cuadrilla activa', 'MOBILE_CREW', 'ok', 'MOV-X: son de cuadrilla'],
      ['una bodega sin responsable', 'MOBILE_TECHNICIAN', 'none', 'MOV-X: no tienen responsable'],
      ['un responsable eliminado', 'MOBILE_TECHNICIAN', 'deleted', 'MOV-X: tienen un responsable'],
      [
        'un responsable inexistente',
        'MOBILE_TECHNICIAN',
        'unknown',
        'MOV-X: tienen un responsable',
      ],
    ])('up se detiene con %s y nombra su código', async (_case, type, lead, expected) => {
      await migration.down(qr());
      const responsible = {
        ok: await user(),
        none: null,
        deleted: await user('TECHNICIAN', true),
        unknown: randomUUID(),
      }[lead as 'ok'];
      await location('MOV-OK', await user());
      await location('MOV-X', responsible, type);

      const message = await messageOf(() => migration.up(qr()));
      expect(message).toContain(expected);
      expect(message).not.toContain('MOV-OK');
      if (responsible) expect(message).not.toContain(responsible);
      expect(await present()).toEqual([]);
    });

    it('up se detiene si una persona responde por dos bodegas activas y nombra las dos', async () => {
      await migration.down(qr());
      // El índice de la 047 ya lo impide; se retira para probar una base que lo hubiera perdido.
      await qr().query('DROP INDEX uq_stock_locations_active_mobile_responsible');
      const lead = await user();
      await location('MOV-1', lead);
      await location('MOV-2', lead);
      expect(await messageOf(() => migration.up(qr()))).toContain(
        'MOV-1, MOV-2: comparten el mismo responsable',
      );
    });

    it('siembra las claves en sus plantillas, en ningún otro rol, y hereda las suspensiones', async () => {
      expect(
        await rows(
          `SELECT COALESCE(p.standard_template_role, p.name) AS name,
                  array_agg(app.permission_key ORDER BY app.permission_key) AS keys
             FROM access_profile_permissions app JOIN access_profiles p ON p.id = app.profile_id
            WHERE app.permission_key IN ('inventory.own_unit.confirm', 'inventory.mobile_units.manage')
            GROUP BY 1 ORDER BY 1`,
        ),
      ).toEqual([
        { name: 'ADMIN', keys: ['inventory.mobile_units.manage', 'inventory.own_unit.confirm'] },
        { name: 'CONTRACTOR', keys: ['inventory.own_unit.confirm'] },
        { name: 'TECHNICIAN', keys: ['inventory.own_unit.confirm'] },
        { name: 'WAREHOUSE', keys: ['inventory.mobile_units.manage'] },
      ]);
      expect(
        await rows(`SELECT permission_key AS key, user_id FROM access_permission_suspensions
                     ORDER BY permission_key`),
      ).toEqual([
        { key: 'inventory.mobile_units.manage', user_id: ACTOR },
        { key: 'inventory.stock.manage', user_id: ACTOR },
      ]);
    });

    it('down se niega con una vigencia posterior a la carga, salvo autorización explícita', async () => {
      const unit = await location('MOV-D', await user());
      await qr().query(member, [TENANT_ID, unit, await user(), 'ASSISTANT', ACTOR]);
      expect(await messageOf(() => migration.down(qr()))).toContain(DESTRUCTIVE);
      expect(await present()).toHaveLength(15);

      process.env[DESTRUCTIVE] = 'true';
      await migration.down(qr());
      expect(await present()).toEqual([]);
    });
  });

  describe('restricciones', () => {
    it('una persona no integra dos unidades y una unidad no tiene dos responsables', async () => {
      const [lead, assistant] = [await user(), await user()];
      const [first, second] = [await location('MOV-1', lead), await location('MOV-2', null)];
      expect(await codeOf(member, [TENANT_ID, first, lead, 'LEAD', ACTOR])).toBe('aceptado');
      expect(await codeOf(member, [TENANT_ID, first, assistant, 'LEAD', ACTOR])).toBe(UNIQUE);
      expect(await codeOf(member, [TENANT_ID, first, assistant, 'ASSISTANT', ACTOR])).toBe(
        'aceptado',
      );
      expect(await codeOf(member, [TENANT_ID, second, assistant, 'ASSISTANT', ACTOR])).toBe(UNIQUE);

      // Al cerrar la vigencia, la persona puede entrar en otra.
      await qr().query(
        'UPDATE mobile_unit_members SET ended_at = clock_timestamp() WHERE user_id = $1',
        [assistant],
      );
      expect(await codeOf(member, [TENANT_ID, second, assistant, 'LEAD', ACTOR])).toBe('aceptado');
    });

    it('un solo apoyo abierto por persona y un solo relevo abierto por unidad', async () => {
      const person = await user();
      const [home, host] = [await location('MOV-1', null), await location('MOV-2', null)];
      const support = `INSERT INTO mobile_unit_absences
          (tenant_id, user_id, kind, home_location_id, host_location_id, started_by_user_id, expected_return_on)
        VALUES ($1, $2, 'SUPPORT', $3, $4, $5, CURRENT_DATE)`;
      const supportParams = [TENANT_ID, person, home, host, ACTOR];
      expect(await codeOf(support, supportParams)).toBe('aceptado');
      expect(await codeOf(support, supportParams)).toBe(UNIQUE);
      await qr().query('UPDATE mobile_unit_absences SET voided_at = now()');
      expect(await codeOf(support, supportParams)).toBe('aceptado');

      const handover = `INSERT INTO mobile_unit_handovers
          (tenant_id, location_id, next_lead_user_id, opened_by_user_id) VALUES ($1, $2, $3, $4)`;
      expect(await codeOf(handover, [TENANT_ID, home, person, ACTOR])).toBe('aceptado');
      expect(await codeOf(handover, [TENANT_ID, home, person, ACTOR])).toBe(UNIQUE);
    });

    it('un relevo dice quién lo cerró o lo descartó; descartarlo exige motivo', async () => {
      const unit = await location('MOV-1', null);
      await qr().query(
        `INSERT INTO mobile_unit_handovers
           (tenant_id, location_id, next_lead_user_id, opened_by_user_id) VALUES ($1, $2, $3, $3)`,
        [TENANT_ID, unit, ACTOR],
      );
      const close = `UPDATE mobile_unit_handovers SET status = 'CLOSED', closed_at = now()`;
      expect(await codeOf(close)).toBe(CHECK);
      const cancel = `UPDATE mobile_unit_handovers
          SET status = 'CANCELLED', cancelled_at = now(), cancelled_by_user_id = $1, cancel_reason = $2`;
      for (const reason of [null, '', '   ']) {
        expect(await codeOf(cancel, [ACTOR, reason])).toBe(CHECK);
      }
      expect(await codeOf(cancel, [null, 'Se contó mal'])).toBe(CHECK);
      await qr().query('SAVEPOINT handover_closed');
      expect(await codeOf(`${close}, closed_by_user_id = $1`, [ACTOR])).toBe('aceptado');
      await qr().query('ROLLBACK TO SAVEPOINT handover_closed');
      expect(await codeOf(cancel, [ACTOR, 'Se contó mal'])).toBe('aceptado');
    });
  });

  describe('evidencia inmutable (B-2)', () => {
    let confirmation: string;
    const event = `INSERT INTO mobile_unit_confirmation_events
        (tenant_id, confirmation_id, actor_user_id, action, note, session_jti)
      VALUES ($1, $2, $3, $4, $5, 'jti-sintetico')`;

    beforeEach(async () => {
      const lead = await user();
      const unit = await location('MOV-E', lead);
      await qr().query(member, [TENANT_ID, unit, lead, 'LEAD', ACTOR]);
      const [movement] = await rows<{ id: string }>(
        `INSERT INTO stock_movements (tenant_id, movement_number, origin, origin_context, idempotency_key)
         VALUES ($1, 'M255-1', 'TRANSFER', 'sintetico', 'm255') RETURNING id`,
        [TENANT_ID],
      );
      const [row] = await rows<{ id: string }>(
        `INSERT INTO mobile_unit_confirmations (tenant_id, location_id, user_id, subject, movement_id)
         VALUES ($1, $2, $3, 'DELIVERY', $4) RETURNING id`,
        [TENANT_ID, unit, lead, movement!.id],
      );
      confirmation = row!.id;
      await qr().query(event, [TENANT_ID, confirmation, lead, 'DIFFERENCE', 'Falta una unidad']);
      await qr().query(event, [TENANT_ID, confirmation, ACTOR, 'RESOLVE', 'Se entregó']);
      await qr().query(event, [TENANT_ID, confirmation, lead, 'CONFIRM', null]);
    });

    it('diferencia, resolución y confirmación quedan como tres eventos, en orden', async () => {
      expect(
        await rows('SELECT action FROM mobile_unit_confirmation_events ORDER BY occurred_at'),
      ).toEqual([{ action: 'DIFFERENCE' }, { action: 'RESOLVE' }, { action: 'CONFIRM' }]);
    });

    it.each([
      ['borrar', 'DELETE FROM mobile_unit_confirmation_events'],
      ['cambiar la nota', `UPDATE mobile_unit_confirmation_events SET note = 'otra'`],
      ['vaciar la nota sin fecharla', 'UPDATE mobile_unit_confirmation_events SET note = NULL'],
      ['fechar sin vaciar', 'UPDATE mobile_unit_confirmation_events SET note_erased_at = now()'],
      [
        'suprimir y cambiar el autor',
        `UPDATE mobile_unit_confirmation_events
            SET note = NULL, note_erased_at = now(), actor_user_id = gen_random_uuid()
          WHERE note IS NOT NULL`,
      ],
      [
        'suprimir donde no había nota',
        `UPDATE mobile_unit_confirmation_events SET note_erased_at = now() WHERE action = 'CONFIRM'`,
      ],
      ['cambiar la hora', 'UPDATE mobile_unit_confirmation_events SET occurred_at = now()'],
      ['cambiar la acción', `UPDATE mobile_unit_confirmation_events SET action = 'CONFIRM'`],
      ['cambiar la sesión', `UPDATE mobile_unit_confirmation_events SET session_jti = 'x'`],
    ])('eventos: no se puede %s', async (_case, sql) => {
      expect(await codeOf(sql)).toBe(FORBIDDEN);
    });

    it('una nota se suprime una sola vez y conserva el resto del evento', async () => {
      const erase = `UPDATE mobile_unit_confirmation_events
                        SET note = NULL, note_erased_at = now() WHERE action = 'DIFFERENCE'`;
      expect(await codeOf(erase)).toBe('aceptado');
      expect(await codeOf(erase)).toBe(FORBIDDEN);
      expect(
        await codeOf(
          `UPDATE mobile_unit_confirmation_events SET note = 'vuelve' WHERE action = 'DIFFERENCE'`,
        ),
      ).toBe(FORBIDDEN);
    });

    it.each(['CLOSE_WITHOUT', 'VOID', 'RESOLVE', 'DIFFERENCE'])(
      '%s exige nota, también cuando llega nula',
      async (action) => {
        for (const note of [null, '', '   ']) {
          expect(await codeOf(event, [TENANT_ID, confirmation, ACTOR, action, note])).toBe(CHECK);
        }
      },
    );

    it('una confirmación apunta a un solo hecho y una entrega no se cierra sin confirmar', async () => {
      expect(await codeOf('UPDATE mobile_unit_confirmations SET movement_id = NULL')).toBe(CHECK);
      expect(await codeOf(`UPDATE mobile_unit_confirmations SET status = 'CLOSED_WITHOUT'`)).toBe(
        CHECK,
      );
      expect(await codeOf('DELETE FROM mobile_unit_confirmations')).not.toBe('aceptado');
    });

    it('una vigencia solo se cierra, y una sola vez', async () => {
      for (const sql of [
        'DELETE FROM mobile_unit_members',
        `UPDATE mobile_unit_members SET role = 'ASSISTANT'`,
        `UPDATE mobile_unit_members SET started_at = started_at - interval '1 day'`,
        'UPDATE mobile_unit_members SET user_id = gen_random_uuid(), ended_at = clock_timestamp()',
        'UPDATE mobile_unit_members SET closed_by_user_id = gen_random_uuid()',
      ]) {
        expect([sql, await codeOf(sql)]).toEqual([sql, FORBIDDEN]);
      }
      expect(await codeOf('UPDATE mobile_unit_members SET ended_at = clock_timestamp()')).toBe(
        'aceptado',
      );
      expect(await codeOf('UPDATE mobile_unit_members SET ended_at = NULL')).toBe(FORBIDDEN);
      expect(await codeOf('UPDATE mobile_unit_members SET ended_at = clock_timestamp()')).toBe(
        FORBIDDEN,
      );
    });

    it('en una baja no cambian quiénes respondían, la fecha, la hora, el solicitante ni el relevo', async () => {
      await qr().query(
        `WITH category AS (
           INSERT INTO inventory_categories (tenant_id, code, code_prefix, name, status, sort_order)
           VALUES ($1, 'M255', 'M25', 'Sintética', 'ACTIVE', 0) RETURNING id
         ), item AS (
           INSERT INTO inventory_items (tenant_id, sku, name, item_kind, category, category_id,
             tracking_mode, unit_of_measure, status)
           SELECT $1, 'M255', 'Sintético', 'STOCK', 'CPE', id, 'CONSUMABLE', 'UNIT', 'ACTIVE'
             FROM category RETURNING id
         )
         INSERT INTO inventory_write_offs
           (tenant_id, item_id, location_id, reason, requested_by_user_id, occurred_on,
            occurred_time, responders)
         SELECT $1, item.id, l.id, 'LOST', $2, '2026-12-01', '10:00', '[]'
           FROM item, stock_locations l`,
        [TENANT_ID, ACTOR],
      );
      for (const change of [
        `responders = '[1]'`,
        'responders = NULL',
        `occurred_on = '2026-12-02'`,
        `occurred_time = '11:00'`,
        'occurred_time = NULL',
        'requested_by_user_id = gen_random_uuid()',
        'handover_id = gen_random_uuid()',
      ]) {
        const sql = `UPDATE inventory_write_offs SET ${change}`;
        expect([change, await codeOf(sql)]).toEqual([change, FORBIDDEN]);
      }
      expect(
        await codeOf(`UPDATE inventory_write_offs SET status = 'APPROVED', approved_at = now()`),
      ).toBe('aceptado');
    });
  });
});
