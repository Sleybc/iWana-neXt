import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import {
  BACKFILL_TABLE_237,
  BackfillStandardTemplateAssignments2370000000237,
} from './237_backfill_standard_template_assignments';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_backfill_237_');
const TENANT_ID = randomUUID();
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 237: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

function requireRunner(runner: QueryRunner | undefined): QueryRunner {
  if (!runner) throw new Error('QueryRunner de integración no inicializado.');
  return runner;
}

describeWithDb('Migración 237 — plantilla estándar para usuarios sin asignación', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new BackfillStandardTemplateAssignments2370000000237();
  const templateByRole = new Map<string, string>();
  const userIds: Record<string, string> = {};

  async function addUser(
    active: QueryRunner,
    key: string,
    role: string,
    status: string,
    deleted = false,
  ) {
    const rows = (await active.query(
      `INSERT INTO users (tenant_id, role, status, deleted_at)
       VALUES ($1, $2, $3, CASE WHEN $4::boolean THEN now() END) RETURNING id`,
      [TENANT_ID, role, status, deleted],
    )) as Array<{ id: string }>;
    userIds[key] = rows[0]!.id;
  }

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

    const bootstrap = dataSource.createQueryRunner();
    await bootstrap.connect();
    try {
      await bootstrap.query(`CREATE SCHEMA "${SCHEMA}"`);
    } finally {
      await bootstrap.release();
    }

    runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    await runner.query(`SET LOCAL search_path TO "${SCHEMA}"`);
    // Columnas de las migraciones 000, 037 y 119 que la 237 toca.
    await runner.query(`
      CREATE TABLE users (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        role varchar(30) NOT NULL, status varchar(30) NOT NULL, deleted_at timestamptz,
        PRIMARY KEY (id)
      )
    `);
    await runner.query(`
      CREATE TABLE access_profiles (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        name varchar(120) NOT NULL, standard_template_role varchar(30),
        is_system boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true,
        deleted_at timestamptz, PRIMARY KEY (id)
      )
    `);
    await runner.query(`
      CREATE TABLE user_access_profiles (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        user_id uuid NOT NULL, profile_id uuid NOT NULL,
        valid_from date NOT NULL DEFAULT CURRENT_DATE, valid_to date,
        is_active boolean NOT NULL DEFAULT true, PRIMARY KEY (id)
      )
    `);
    await runner.query(
      `CREATE UNIQUE INDEX uq_uap_active ON user_access_profiles (tenant_id, user_id, profile_id)
       WHERE is_active = true`,
    );
    for (const role of ['ADMIN', 'NOC', 'SUPPORT', 'TECHNICIAN']) {
      const rows = (await runner.query(
        `INSERT INTO access_profiles (tenant_id, name, standard_template_role, is_system)
         VALUES ($1, $2, $3, true) RETURNING id`,
        [TENANT_ID, `Plantilla ${role}`, role],
      )) as Array<{ id: string }>;
      templateByRole.set(role, rows[0]!.id);
    }
    // SALES: su plantilla está inactiva, así que no hay a quién asignar.
    await runner.query(
      `INSERT INTO access_profiles (tenant_id, name, standard_template_role, is_system, is_active)
       VALUES ($1, 'Plantilla SALES', 'SALES', true, false)`,
      [TENANT_ID],
    );

    await addUser(runner, 'inactiveNoc', 'NOC', 'INACTIVE');
    await addUser(runner, 'pendingSupport', 'SUPPORT', 'PENDING_VERIFICATION');
    await addUser(runner, 'activeTech', 'TECHNICIAN', 'ACTIVE');
    await addUser(runner, 'withInactiveRow', 'NOC', 'INACTIVE');
    await addUser(runner, 'withActiveRow', 'SUPPORT', 'ACTIVE');
    await addUser(runner, 'admin', 'ADMIN', 'INACTIVE');
    await addUser(runner, 'subscriber', 'SUBSCRIBER', 'ACTIVE');
    await addUser(runner, 'deleted', 'NOC', 'INACTIVE', true);
    await addUser(runner, 'noTemplate', 'SALES', 'INACTIVE');
    // Una fila inactiva (retirada a propósito) y una activa de un perfil propio.
    await runner.query(
      `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, is_active, valid_to)
       VALUES ($1, $2, $3, false, CURRENT_DATE)`,
      [TENANT_ID, userIds['withInactiveRow'], templateByRole.get('NOC')],
    );
    await runner.query(
      `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id) VALUES ($1, $2, $3)`,
      [TENANT_ID, userIds['withActiveRow'], templateByRole.get('NOC')],
    );
  });

  afterAll(async () => {
    try {
      if (runner && !runner.isReleased) {
        try {
          if (runner.isTransactionActive) await runner.rollbackTransaction();
        } finally {
          await runner.release();
        }
      }
    } finally {
      if (dataSource?.isInitialized) {
        const cleanup = dataSource.createQueryRunner();
        try {
          await cleanup.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
        } finally {
          await cleanup.release();
          await dataSource.destroy();
        }
      }
    }
  });

  /** Estado de todas las asignaciones, ordenado, para comparar antes y después. */
  async function snapshot(active: QueryRunner): Promise<string[]> {
    const rows = (await active.query(
      `SELECT user_id, profile_id, is_active, valid_to IS NULL AS open
         FROM user_access_profiles ORDER BY user_id, profile_id, is_active`,
    )) as Array<Record<string, unknown>>;
    return rows.map((row) => JSON.stringify(row));
  }

  async function profilesOf(active: QueryRunner, key: string): Promise<string[]> {
    const rows = (await active.query(
      `SELECT profile_id FROM user_access_profiles WHERE user_id = $1 ORDER BY profile_id`,
      [userIds[key]],
    )) as Array<{ profile_id: string }>;
    return rows.map((row) => row.profile_id);
  }

  it('asigna la plantilla a quien no tiene filas, sin importar su estado, y respeta al resto', async () => {
    const active = requireRunner(runner);
    const before = await snapshot(active);

    await migration.up(active);

    expect(await profilesOf(active, 'inactiveNoc')).toEqual([templateByRole.get('NOC')]);
    expect(await profilesOf(active, 'pendingSupport')).toEqual([templateByRole.get('SUPPORT')]);
    expect(await profilesOf(active, 'activeTech')).toEqual([templateByRole.get('TECHNICIAN')]);
    // Misma vigencia que `assignStandardTemplateWithin`: activa, abierta, desde hoy.
    const created = (await active.query(
      `SELECT is_active, valid_to, valid_from = (now() AT TIME ZONE 'America/Bogota')::date AS today
         FROM user_access_profiles WHERE user_id = $1`,
      [userIds['inactiveNoc']],
    )) as Array<{ is_active: boolean; valid_to: string | null; today: boolean }>;
    expect(created).toEqual([{ is_active: true, valid_to: null, today: true }]);

    // Quien tuvo una fila (inactiva o activa), ADMIN, externo, borrado y rol sin plantilla: sin cambios.
    expect(await profilesOf(active, 'withInactiveRow')).toEqual([templateByRole.get('NOC')]);
    const inactive = (await active.query(
      `SELECT is_active FROM user_access_profiles WHERE user_id = $1`,
      [userIds['withInactiveRow']],
    )) as Array<{ is_active: boolean }>;
    expect(inactive).toEqual([{ is_active: false }]);
    expect(await profilesOf(active, 'withActiveRow')).toEqual([templateByRole.get('NOC')]);
    for (const key of ['admin', 'subscriber', 'deleted', 'noTemplate']) {
      expect(await profilesOf(active, key)).toEqual([]);
    }

    const registered = (await active.query(
      `SELECT count(*)::int AS n FROM ${BACKFILL_TABLE_237}`,
    )) as Array<{ n: number }>;
    expect(registered[0]!.n).toBe(3);
    expect((await snapshot(active)).length).toBe(before.length + 3);
  });

  it('una segunda ejecución no duplica ni registra de nuevo', async () => {
    const active = requireRunner(runner);
    const before = await snapshot(active);

    await migration.up(active);

    expect(await snapshot(active)).toEqual(before);
    const registered = (await active.query(
      `SELECT count(*)::int AS n FROM ${BACKFILL_TABLE_237}`,
    )) as Array<{ n: number }>;
    expect(registered[0]!.n).toBe(3);
  });

  it('down borra solo lo registrado, elimina la tabla y deja el estado previo; up vuelve a aplicar', async () => {
    const active = requireRunner(runner);

    await migration.down(active);

    const table = (await active.query(
      `SELECT to_regclass('${BACKFILL_TABLE_237}') AS t`,
    )) as Array<{
      t: string | null;
    }>;
    expect(table[0]!.t).toBeNull();
    for (const key of ['inactiveNoc', 'pendingSupport', 'activeTech', 'admin', 'subscriber']) {
      expect(await profilesOf(active, key)).toEqual([]);
    }
    expect(await profilesOf(active, 'withInactiveRow')).toEqual([templateByRole.get('NOC')]);
    expect(await profilesOf(active, 'withActiveRow')).toEqual([templateByRole.get('NOC')]);
    expect((await snapshot(active)).length).toBe(2);

    await migration.up(active);
    expect((await snapshot(active)).length).toBe(5);
  });
});
