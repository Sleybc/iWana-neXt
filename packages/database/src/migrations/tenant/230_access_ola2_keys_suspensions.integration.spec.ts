import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import {
  AccessOla2KeysSuspensions2300000000230,
  OLA2_230_CATALOG,
} from './230_access_ola2_keys_suspensions';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_ola2_keys_230_');
const TENANT_ID = randomUUID();
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 230: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

const OLD_IMPORT = 'migration.import.manage';
const PRIVACY_READ = 'privacy.read';
const PRIVACY_MANAGE = 'privacy.manage';
const REFERENCE = 'privacy.reference.read';
const SENSITIVE = 'privacy.requests.sensitive.read';
const CLIENTS = 'migration.clients.import.manage';
const NET_READ = 'network.catalog.read';
const NET_RESERVE = 'network.provisioning.execute';
const OTHER = 'settings.read';
const NEW_KEYS = OLA2_230_CATALOG.map(([key]) => key);

interface ProfileSeed {
  name: string;
  base: string | null;
  template: string | null;
  isSystem: boolean;
  keys: string[];
  /** Usuarios asignados: alias del usuario (su categoría va en `USERS`). */
  assignees: string[];
  isActive?: boolean;
  deleted?: boolean;
}

/** Usuarios del escenario: alias → categoría. */
const USERS: Record<string, string> = {
  admin: 'ADMIN',
  noc: 'NOC',
  tecnico: 'TECHNICIAN',
  auditor: 'AUDITOR',
  soporte: 'SUPPORT',
  comercial: 'SALES',
};

const PROFILES: ProfileSeed[] = [
  ...[
    ['ADMIN', [OTHER, NET_READ, PRIVACY_READ, PRIVACY_MANAGE]],
    ['NOC', [OTHER, NET_READ]],
    ['SUPPORT', [OTHER]],
    ['SALES', [OTHER]],
    ['TECHNICIAN', [OTHER]],
    ['ACCOUNTANT', [OTHER]],
    ['HR', [OTHER]],
    ['CONTRACTOR', [OTHER]],
    ['AUDITOR', [OTHER]],
  ].map(([role, keys]) => ({
    name: `Plantilla ${role as string}`,
    base: role as string,
    template: role as string,
    isSystem: true,
    keys: keys as string[],
    assignees: [],
  })),
  // Como el de la migración 162: lo usa un NOC y, entre categorías, un técnico.
  {
    name: 'Sistema aprovisionamiento',
    base: 'NOC',
    template: null,
    isSystem: true,
    keys: [NET_READ, NET_RESERVE],
    assignees: ['noc', 'tecnico'],
  },
  // Como el 147: sin asignados, su categoría es AUDITOR.
  {
    name: 'Sistema privacidad',
    base: 'AUDITOR',
    template: null,
    isSystem: true,
    keys: [PRIVACY_READ, PRIVACY_MANAGE],
    assignees: [],
  },
  {
    name: 'Propio privacidad auditor',
    base: null,
    template: null,
    isSystem: false,
    keys: [PRIVACY_MANAGE],
    assignees: ['auditor'],
  },
  // Soporte con privacidad: no cabe en el techo, no gana la lectura sensible y queda suspendido.
  {
    name: 'Propio privacidad soporte',
    base: 'SUPPORT',
    template: null,
    isSystem: false,
    keys: [PRIVACY_MANAGE, OTHER],
    assignees: ['soporte'],
  },
  {
    name: 'Propio importación',
    base: 'SALES',
    template: null,
    isSystem: false,
    keys: [OLD_IMPORT, OTHER],
    assignees: ['admin'],
  },
  {
    name: 'Propio sin categoría',
    base: null,
    template: null,
    isSystem: false,
    keys: [OTHER],
    assignees: [],
  },
  {
    name: 'Propio inactivo',
    base: 'SALES',
    template: null,
    isSystem: false,
    keys: [OTHER],
    assignees: [],
    isActive: false,
  },
  {
    name: 'Propio eliminado',
    base: 'SALES',
    template: null,
    isSystem: false,
    keys: [OTHER],
    assignees: [],
    deleted: true,
  },
];

/** Asignaciones a plantillas, aparte para no inflar las categorías de los perfiles de arriba. */
const TEMPLATE_ASSIGNMENTS: Array<[template: string, user: string]> = [
  ['Plantilla ADMIN', 'comercial'],
  ['Plantilla ADMIN', 'admin'],
  ['Plantilla NOC', 'noc'],
];

const sorted = (keys: Iterable<string>): string[] => [...keys].sort();

const EXPECTED: Record<string, string[]> = {
  'Plantilla ADMIN': sorted([
    OTHER,
    NET_READ,
    PRIVACY_READ,
    PRIVACY_MANAGE,
    REFERENCE,
    SENSITIVE,
    CLIENTS,
  ]),
  'Plantilla NOC': sorted([OTHER, NET_READ, REFERENCE]),
  ...Object.fromEntries(
    ['SUPPORT', 'SALES', 'TECHNICIAN', 'ACCOUNTANT', 'HR', 'CONTRACTOR', 'AUDITOR'].map((role) => [
      `Plantilla ${role}`,
      sorted([OTHER, REFERENCE]),
    ]),
  ),
  // NOC y TECHNICIAN: referencia sí; la clave de red no cambia (se suspende por usuario).
  'Sistema aprovisionamiento': sorted([NET_READ, NET_RESERVE, REFERENCE]),
  'Sistema privacidad': sorted([PRIVACY_READ, PRIVACY_MANAGE, REFERENCE, SENSITIVE]),
  'Propio privacidad auditor': sorted([PRIVACY_MANAGE, REFERENCE, SENSITIVE]),
  'Propio privacidad soporte': sorted([PRIVACY_MANAGE, OTHER, REFERENCE]),
  // Solo ADMIN asignado: cuenta su categoría (SALES). La clave antigua sale y no se traduce:
  // la importación de clientes solo la da el acceso completo de ADMIN.
  'Propio importación': sorted([OTHER, REFERENCE]),
  // La referencia entra en todo perfil vivo: sin categoría, sin asignados o inactivo (D-4).
  'Propio sin categoría': sorted([OTHER, REFERENCE]),
  'Propio inactivo': sorted([OTHER, REFERENCE]),
  'Propio eliminado': [OTHER],
};

/** Suspensiones esperadas: alias → claves (SR2-05). */
const EXPECTED_SUSPENSIONS: Record<string, string[]> = {
  tecnico: sorted([NET_READ, NET_RESERVE]),
  soporte: [PRIVACY_MANAGE],
  comercial: sorted([NET_READ, PRIVACY_READ, PRIVACY_MANAGE, SENSITIVE, CLIENTS]),
};

function requireRunner(runner: QueryRunner | undefined): QueryRunner {
  if (!runner) throw new Error('QueryRunner de integración no inicializado.');
  return runner;
}

describeWithDb('Migración 230 — claves de la ola 2 y suspensiones D7.4 en PostgreSQL real', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AccessOla2KeysSuspensions2300000000230();
  const userIds = new Map<string, string>();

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
    // Columnas de las migraciones 037, 225 y 227 que la 230 toca.
    await runner.query(`
      CREATE TABLE access_permission_catalog (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        permission_key varchar(120) NOT NULL, module_key varchar(60) NOT NULL,
        action varchar(60) NOT NULL, description varchar(240) NOT NULL,
        catalog_version varchar(40) NOT NULL, availability varchar(20) NOT NULL,
        is_system boolean NOT NULL DEFAULT true, is_active boolean NOT NULL DEFAULT true,
        personal_data boolean NOT NULL DEFAULT false, purpose varchar(500),
        PRIMARY KEY (id), UNIQUE (tenant_id, permission_key),
        CHECK (NOT personal_data OR purpose IS NOT NULL)
      )
    `);
    await runner.query(`
      CREATE TABLE access_profiles (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        name varchar(120) NOT NULL, base_role_constraint varchar(30),
        standard_template_role varchar(30), is_system boolean NOT NULL DEFAULT false,
        is_active boolean NOT NULL DEFAULT true, deleted_at timestamptz, PRIMARY KEY (id)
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
      CREATE TABLE users (
        id uuid NOT NULL DEFAULT gen_random_uuid(), role varchar(30) NOT NULL,
        deleted_at timestamptz, PRIMARY KEY (id)
      )
    `);
    await runner.query(`
      CREATE TABLE user_access_profiles (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        user_id uuid NOT NULL, profile_id uuid NOT NULL,
        is_active boolean NOT NULL DEFAULT true, PRIMARY KEY (id)
      )
    `);
    await runner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version,
          availability, personal_data, purpose)
       SELECT $1, key, split_part(key, '.', 1), 'manage', 'Clave previa', 'MOD00_ACCESS_V2',
              CASE WHEN key = $3 THEN 'ADMIN_ONLY' ELSE 'ASSIGNABLE' END, false, NULL
         FROM unnest($2::text[]) AS key`,
      [
        TENANT_ID,
        [OLD_IMPORT, PRIVACY_READ, PRIVACY_MANAGE, NET_READ, NET_RESERVE, OTHER],
        OLD_IMPORT,
      ],
    );
    for (const [alias, role] of Object.entries(USERS)) {
      const created = (await runner.query(`INSERT INTO users (role) VALUES ($1) RETURNING id`, [
        role,
      ])) as Array<{ id: string }>;
      userIds.set(alias, created[0]!.id);
    }
    const profileIds = new Map<string, string>();
    for (const profile of PROFILES) {
      const created = (await runner.query(
        `INSERT INTO access_profiles
           (tenant_id, name, base_role_constraint, standard_template_role, is_system, is_active,
            deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7::boolean THEN now() END) RETURNING id`,
        [
          TENANT_ID,
          profile.name,
          profile.base,
          profile.template,
          profile.isSystem,
          profile.isActive ?? true,
          profile.deleted ?? false,
        ],
      )) as Array<{ id: string }>;
      const profileId = created[0]!.id;
      profileIds.set(profile.name, profileId);
      await runner.query(
        `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
         SELECT $1, $2, key FROM unnest($3::text[]) AS key`,
        [TENANT_ID, profileId, profile.keys],
      );
      for (const alias of profile.assignees) {
        await runner.query(
          `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id) VALUES ($1, $2, $3)`,
          [TENANT_ID, userIds.get(alias), profileId],
        );
      }
    }
    for (const [template, alias] of TEMPLATE_ASSIGNMENTS) {
      await runner.query(
        `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id) VALUES ($1, $2, $3)`,
        [TENANT_ID, userIds.get(alias), profileIds.get(template)],
      );
    }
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

  async function keysByProfile(active: QueryRunner): Promise<Record<string, string[]>> {
    const rows = (await active.query(
      `SELECT p.name, array_remove(array_agg(app.permission_key ORDER BY app.permission_key), NULL) AS keys
         FROM access_profiles p LEFT JOIN access_profile_permissions app ON app.profile_id = p.id
        GROUP BY p.name`,
    )) as Array<{ name: string; keys: string[] }>;
    return Object.fromEntries(rows.map((row) => [row.name, row.keys]));
  }

  async function suspensionsByAlias(active: QueryRunner): Promise<Record<string, string[]>> {
    const rows = (await active.query(
      `SELECT user_id::text AS user_id, array_agg(permission_key ORDER BY permission_key) AS keys
         FROM access_permission_suspensions GROUP BY user_id`,
    )) as Array<{ user_id: string; keys: string[] }>;
    const aliasById = new Map([...userIds].map(([alias, id]) => [id, alias]));
    return Object.fromEntries(rows.map((row) => [aliasById.get(row.user_id), row.keys]));
  }

  async function permissionRows(active: QueryRunner): Promise<string[]> {
    const rows = (await active.query(
      `SELECT id, profile_id, permission_key FROM access_profile_permissions ORDER BY id`,
    )) as Array<{ id: string; profile_id: string; permission_key: string }>;
    return rows.map((row) => `${row.id}|${row.profile_id}|${row.permission_key}`);
  }

  async function catalogState(active: QueryRunner): Promise<string[]> {
    const rows = (await active.query(
      `SELECT permission_key, availability, is_active, personal_data
         FROM access_permission_catalog ORDER BY permission_key`,
    )) as Array<{
      permission_key: string;
      availability: string;
      is_active: boolean;
      personal_data: boolean;
    }>;
    return rows.map(
      (row) => `${row.permission_key}|${row.availability}|${row.is_active}|${row.personal_data}`,
    );
  }

  let rowsBefore: string[] = [];
  let catalogBefore: string[] = [];

  it('up da la referencia a todo perfil vivo y traduce privacy.manage solo dentro del techo (D-4)', async () => {
    const active = requireRunner(runner);
    rowsBefore = await permissionRows(active);
    catalogBefore = await catalogState(active);

    await migration.up(active);

    expect(await keysByProfile(active)).toEqual(EXPECTED);
  });

  it('up suspende por usuario las claves de la ola fuera del techo de su categoría (SR2-05)', async () => {
    const active = requireRunner(runner);
    // El NOC, el auditor y el ADMIN no quedan suspendidos; el técnico con el perfil de red, sí.
    expect(await suspensionsByAlias(active)).toEqual(EXPECTED_SUSPENSIONS);
  });

  it('up da de alta las cinco claves con su disponibilidad y deja inactiva migration.import.manage (D-3)', async () => {
    const active = requireRunner(runner);
    const rows = (await active.query(
      `SELECT permission_key, module_key, availability, is_active, personal_data, purpose, description
         FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [[...NEW_KEYS, OLD_IMPORT]],
    )) as Array<{
      permission_key: string;
      module_key: string;
      availability: string;
      is_active: boolean;
      personal_data: boolean;
      purpose: string | null;
      description: string;
    }>;
    const byKey = new Map(rows.map((row) => [row.permission_key, row]));
    expect(byKey.size).toBe(NEW_KEYS.length + 1);
    expect(byKey.get(OLD_IMPORT)?.is_active).toBe(false);
    for (const [key, module, , description, availability, purpose] of OLA2_230_CATALOG) {
      expect(byKey.get(key)).toMatchObject({
        module_key: module,
        availability,
        is_active: true,
        personal_data: purpose !== null,
        purpose,
        description,
      });
    }
    expect(byKey.get(CLIENTS)?.description).toMatch(
      /CRM, facturación, soporte y órdenes de trabajo/u,
    );
  });

  it('down se niega si un administrador escribió una clave nueva en un rol de empresa', async () => {
    const active = requireRunner(runner);
    await active.query('SAVEPOINT admin_written');
    await active.query(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT tenant_id, id, $1 FROM access_profiles WHERE name = 'Propio sin categoría'`,
      [CLIENTS],
    );
    await expect(migration.down(active)).rejects.toThrow(/IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN/u);
    await active.query('ROLLBACK TO SAVEPOINT admin_written');
  });

  it('down restaura fila a fila perfiles y catálogo, quita las suspensiones y se puede reaplicar', async () => {
    const active = requireRunner(runner);
    await migration.down(active);

    expect(await permissionRows(active)).toEqual(rowsBefore);
    expect(await catalogState(active)).toEqual(catalogBefore);
    expect(
      await active.query(
        `SELECT to_regclass('access_ola2_keys_backup_230') AS backup,
                to_regclass('access_permission_suspensions') AS suspensions`,
      ),
    ).toEqual([{ backup: null, suspensions: null }]);

    await migration.up(active);
    expect(await keysByProfile(active)).toEqual(EXPECTED);
    expect(await suspensionsByAlias(active)).toEqual(EXPECTED_SUSPENSIONS);
  });
});
