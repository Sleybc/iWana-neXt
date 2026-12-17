import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';
import { resolveMigrationDbCredentials } from '../../db-credentials';
import { TENANT_MIGRATIONS } from './runner';
import { AddAssigneesToScheduleRescheduleLogs2410000000241 } from './241_add_assignees_to_schedule_reschedule_logs';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const enabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describePg = enabled ? describe : describe.skip;
if (enabled && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(process.env['DB_NAME'] ?? '')) {
  throw new Error('La integración 241 requiere una base de pruebas aprobada.');
}
jest.setTimeout(900_000);

describePg('241 — responsables en el historial de reagendamientos contra PostgreSQL real', () => {
  const schema = ephemeralSchemaName('tenant_it241_');
  const tenantId = randomUUID();
  const migration = new AddAssigneesToScheduleRescheduleLogs2410000000241();
  let ds: DataSource;
  let qr: QueryRunner;

  const columns = async (): Promise<string[]> =>
    (
      (await qr.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = 'schedule_reschedule_logs'
            AND column_name IN ('from_assigned_user_id', 'to_assigned_user_id')
          ORDER BY column_name`,
        [schema],
      )) as Array<{ column_name: string }>
    ).map((row) => row.column_name);

  const insertLog = async (id: string, from: string | null, to: string | null) =>
    qr.query(
      `INSERT INTO schedule_reschedule_logs
        (id, tenant_id, schedule_event_id, from_start_at, from_end_at, to_start_at, to_end_at, reason, changed_by${
          from === undefined ? '' : ', from_assigned_user_id, to_assigned_user_id'
        })
       VALUES ($1, $2, $3, NOW(), NOW(), NOW(), NOW(), 'Motivo sintético', $4${
         from === undefined ? '' : ', $5, $6'
       })`,
      from === undefined
        ? [id, tenantId, randomUUID(), randomUUID()]
        : [id, tenantId, randomUUID(), randomUUID(), from, to],
    );

  beforeAll(async () => {
    ds = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? 'localhost',
      port: Number(process.env['DB_PORT'] ?? 5432),
      ...resolveMigrationDbCredentials(),
      database: process.env['DB_NAME'] ?? 'test',
      synchronize: false,
      logging: false,
    });
    await ds.initialize();
    qr = ds.createQueryRunner();
    await qr.query(`CREATE SCHEMA "${schema}"`);
    await qr.query(
      `INSERT INTO public.tenants (id,name,slug,schema_name,contact_email,status)
       VALUES ($1,'Fixture 241',$2,$2,'c241@invalid.example','INACTIVE')`,
      [tenantId, schema],
    );
    await qr.query(`SET search_path TO "${schema}", public`);
    const last = TENANT_MIGRATIONS.findIndex(
      (Migration) => new Migration().name === migration.name,
    );
    expect(last).toBeGreaterThan(0);
    // Todas las anteriores; la 241 se prueba aparte.
    for (const Migration of TENANT_MIGRATIONS.slice(0, last)) {
      await new Migration().up(qr);
    }
  });

  afterAll(async () => {
    if (qr && !qr.isReleased) await qr.release();
    if (ds?.isInitialized) {
      await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await ds.query('DELETE FROM public.tenants WHERE id=$1', [tenantId]);
      await ds.destroy();
    }
  });

  it('up → down → up: agrega las dos columnas, conserva el registro anterior y es idempotente', async () => {
    expect(await columns()).toEqual([]);
    const legacyId = randomUUID();
    await qr.query(
      `INSERT INTO schedule_reschedule_logs
        (id, tenant_id, schedule_event_id, from_start_at, from_end_at, to_start_at, to_end_at, reason, changed_by)
       VALUES ($1, $2, $3, NOW(), NOW(), NOW(), NOW(), 'Registro anterior', $4)`,
      [legacyId, tenantId, randomUUID(), randomUUID()],
    );

    await migration.up(qr);
    expect(await columns()).toEqual(['from_assigned_user_id', 'to_assigned_user_id']);
    // Un segundo up no falla ni duplica.
    await migration.up(qr);
    expect(await columns()).toEqual(['from_assigned_user_id', 'to_assigned_user_id']);

    const [legacy] = (await qr.query(
      `SELECT from_assigned_user_id, to_assigned_user_id FROM schedule_reschedule_logs WHERE id = $1`,
      [legacyId],
    )) as Array<{ from_assigned_user_id: string | null; to_assigned_user_id: string | null }>;
    expect(legacy).toEqual({ from_assigned_user_id: null, to_assigned_user_id: null });

    const [from, to, newId] = [randomUUID(), randomUUID(), randomUUID()];
    await insertLog(newId, from, to);
    const [saved] = (await qr.query(
      `SELECT from_assigned_user_id, to_assigned_user_id FROM schedule_reschedule_logs WHERE id = $1`,
      [newId],
    )) as Array<{ from_assigned_user_id: string; to_assigned_user_id: string }>;
    expect(saved).toEqual({ from_assigned_user_id: from, to_assigned_user_id: to });

    await migration.down(qr);
    expect(await columns()).toEqual([]);
    const remaining = (await qr.query(
      `SELECT id FROM schedule_reschedule_logs WHERE id = ANY($1::uuid[]) ORDER BY id`,
      [[legacyId, newId]],
    )) as Array<{ id: string }>;
    // El down solo pierde el responsable: ningún registro se borra.
    expect(remaining.map((row) => row.id).sort()).toEqual([legacyId, newId].sort());

    await migration.up(qr);
    expect(await columns()).toEqual(['from_assigned_user_id', 'to_assigned_user_id']);
  });
});
