import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import {
  BACKFILL_TABLE_238,
  BackfillInactiveProfileSuspensions2380000000238,
  SUSPENSION_CEILINGS_238,
} from './238_backfill_inactive_profile_suspensions';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_backfill_238_');
const TENANT_ID = randomUUID();
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 238: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

/** Clave con techo NOC y clave con techo vacío (nadie la tiene sin confirmar). */
const NOC_KEY = 'network.catalog.read';
const NOBODY_KEY = 'migration.clients.import.manage';
const FREE_KEY = 'settings.read';

function requireRunner(runner: QueryRunner | undefined): QueryRunner {
  if (!runner) throw new Error('QueryRunner de integración no inicializado.');
  return runner;
}

describeWithDb('Migración 238 — suspensiones de perfiles y asignaciones inactivos', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new BackfillInactiveProfileSuspensions2380000000238();
  const userIds: Record<string, string> = {};

  async function addUser(active: QueryRunner, key: string, role: string, deleted = false) {
    const rows = (await active.query(
      `INSERT INTO users (tenant_id, role, deleted_at)
       VALUES ($1, $2, CASE WHEN $3::boolean THEN now() END) RETURNING id`,
      [TENANT_ID, role, deleted],
    )) as Array<{ id: string }>;
    userIds[key] = rows[0]!.id;
  }

  async function addProfile(
    active: QueryRunner,
    keys: string[],
    flags: { active?: boolean; deleted?: boolean } = {},
  ): Promise<string> {
    const rows = (await active.query(
      `INSERT INTO access_profiles (tenant_id, name, is_active, deleted_at)
       VALUES ($1, $2, $3, CASE WHEN $4::boolean THEN now() END) RETURNING id`,
      [TENANT_ID, `Perfil ${randomUUID()}`, flags.active ?? true, flags.deleted ?? false],
    )) as Array<{ id: string }>;
    const id = rows[0]!.id;
    for (const key of keys) {
      await active.query(
        `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key) VALUES ($1, $2, $3)`,
        [TENANT_ID, id, key],
      );
    }
    return id;
  }

  async function assign(active: QueryRunner, userKey: string, profileId: string, isActive = true) {
    await active.query(
      `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, is_active)
       VALUES ($1, $2, $3, $4)`,
      [TENANT_ID, userIds[userKey], profileId, isActive],
    );
  }

  async function suspensions(active: QueryRunner): Promise<string[]> {
    const rows = (await active.query(
      `SELECT user_id, permission_key FROM access_permission_suspensions`,
    )) as Array<{ user_id: string; permission_key: string }>;
    const byId = new Map(Object.entries(userIds).map(([key, id]) => [id, key]));
    return rows.map((row) => `${byId.get(row.user_id)}:${row.permission_key}`).sort();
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
    // Columnas de las migraciones 000, 037 y 230 que la 238 toca.
    await runner.query(`
      CREATE TABLE users (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        role varchar(30) NOT NULL, deleted_at timestamptz, PRIMARY KEY (id)
      )
    `);
    await runner.query(`
      CREATE TABLE access_profiles (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        name varchar(120) NOT NULL, is_active boolean NOT NULL DEFAULT true,
        deleted_at timestamptz, PRIMARY KEY (id)
      )
    `);
    await runner.query(`
      CREATE TABLE access_profile_permissions (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        profile_id uuid NOT NULL, permission_key varchar(120) NOT NULL,
        PRIMARY KEY (id), UNIQUE (tenant_id, profile_id, permission_key)
      )
    `);
    await runner.query(`
      CREATE TABLE user_access_profiles (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        user_id uuid NOT NULL, profile_id uuid NOT NULL,
        is_active boolean NOT NULL DEFAULT true, PRIMARY KEY (id)
      )
    `);
    await runner.query(`
      CREATE TABLE access_permission_suspensions (
        tenant_id uuid NOT NULL,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        permission_key varchar(120) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (tenant_id, user_id, permission_key)
      )
    `);

    for (const [key, role] of [
      ['supportInactiveProfile', 'SUPPORT'],
      ['supportInactiveAssignment', 'SUPPORT'],
      ['nocInactiveProfile', 'NOC'],
      ['admin', 'ADMIN'],
      ['deleted', 'SUPPORT'],
      ['alsoActive', 'SUPPORT'],
      ['alreadySuspended', 'SUPPORT'],
      ['deletedProfile', 'SUPPORT'],
      ['freeKey', 'SUPPORT'],
      ['nobodyKey', 'NOC'],
    ] as const) {
      await addUser(runner, key, role, key === 'deleted');
    }

    const inactiveProfile = await addProfile(runner, [NOC_KEY], { active: false });
    const activeProfile = await addProfile(runner, [NOC_KEY]);
    // Perfil activo con asignación inactiva y perfil inactivo con asignación activa.
    await assign(runner, 'supportInactiveProfile', inactiveProfile);
    await assign(runner, 'supportInactiveAssignment', activeProfile, false);
    // Dentro del techo: no se suspende.
    await assign(runner, 'nocInactiveProfile', inactiveProfile);
    await assign(runner, 'admin', inactiveProfile);
    await assign(runner, 'deleted', inactiveProfile);
    // También la recibe por un perfil activo: ya lo decidieron las migraciones anteriores.
    await assign(runner, 'alsoActive', inactiveProfile);
    await assign(runner, 'alsoActive', activeProfile);
    // Ya suspendido: no se duplica ni se registra como propio.
    await assign(runner, 'alreadySuspended', inactiveProfile);
    await runner.query(
      `INSERT INTO access_permission_suspensions (tenant_id, user_id, permission_key) VALUES ($1, $2, $3)`,
      [TENANT_ID, userIds['alreadySuspended'], NOC_KEY],
    );
    // Perfil borrado: no se puede reactivar.
    await assign(runner, 'deletedProfile', await addProfile(runner, [NOC_KEY], { deleted: true }));
    // Clave sin techo: no es suspendible.
    await assign(runner, 'freeKey', await addProfile(runner, [FREE_KEY], { active: false }));
    // Techo vacío: nadie la tiene sin confirmar, ni NOC.
    await assign(runner, 'nobodyKey', await addProfile(runner, [NOBODY_KEY], { active: false }));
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

  it('los techos de la prueba son los de la unión de la 230 a la 236', () => {
    expect(SUSPENSION_CEILINGS_238[NOC_KEY]).toEqual(['NOC']);
    expect(SUSPENSION_CEILINGS_238[NOBODY_KEY]).toEqual([]);
    expect(SUSPENSION_CEILINGS_238[FREE_KEY]).toBeUndefined();
  });

  it('suspende la clave que solo llega por un perfil o una asignación inactivos', async () => {
    const active = requireRunner(runner);

    await migration.up(active);

    expect(await suspensions(active)).toEqual(
      [
        `alreadySuspended:${NOC_KEY}`,
        `nobodyKey:${NOBODY_KEY}`,
        `supportInactiveAssignment:${NOC_KEY}`,
        `supportInactiveProfile:${NOC_KEY}`,
      ].sort(),
    );
    const registered = (await active.query(
      `SELECT user_id FROM ${BACKFILL_TABLE_238} ORDER BY permission_key, user_id`,
    )) as Array<{ user_id: string }>;
    expect(registered.map((row) => row.user_id).sort()).toEqual(
      [
        userIds['nobodyKey'],
        userIds['supportInactiveAssignment'],
        userIds['supportInactiveProfile'],
      ].sort(),
    );
  });

  it('una segunda ejecución no duplica ni registra de nuevo', async () => {
    const active = requireRunner(runner);
    const before = await suspensions(active);

    await migration.up(active);

    expect(await suspensions(active)).toEqual(before);
    const registered = (await active.query(
      `SELECT count(*)::int AS n FROM ${BACKFILL_TABLE_238}`,
    )) as Array<{ n: number }>;
    expect(registered[0]!.n).toBe(3);
  });

  it('down borra solo lo registrado y respeta la suspensión previa; up vuelve a aplicar', async () => {
    const active = requireRunner(runner);

    await migration.down(active);

    expect(await suspensions(active)).toEqual([`alreadySuspended:${NOC_KEY}`]);
    const table = (await active.query(
      `SELECT to_regclass('${BACKFILL_TABLE_238}') AS t`,
    )) as Array<{ t: string | null }>;
    expect(table[0]!.t).toBeNull();

    await migration.up(active);
    expect((await suspensions(active)).length).toBe(4);
  });

  it('down no falla si el administrador ya confirmó una clave', async () => {
    const active = requireRunner(runner);
    await active.query(`DELETE FROM access_permission_suspensions WHERE user_id = $1`, [
      userIds['supportInactiveProfile'],
    ]);

    await migration.down(active);

    expect(await suspensions(active)).toEqual([`alreadySuspended:${NOC_KEY}`]);
  });
});
