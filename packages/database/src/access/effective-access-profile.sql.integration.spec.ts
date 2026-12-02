import { DataSource } from 'typeorm';
import { PlatformRole, UserRole, isAccessProfileEffectiveForUser } from '@iwana/shared';

import { resolveMigrationDbCredentials } from '../db-credentials';
import { effectiveAccessProfileSql } from './effective-access-profile.sql';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;

const AS_OF = '2026-12-01';
const DAYS = { past: '2026-11-01', today: AS_OF, future: '2026-12-15' } as const;

interface Case {
  profileActive: boolean;
  profileDeleted: string | null;
  assignmentActive: boolean;
  validFrom: string;
  validTo: string | null;
  role: string;
}

/** Producto cartesiano de los estados que decide el predicado. */
function cases(): Case[] {
  const out: Case[] = [];
  for (const profileActive of [true, false])
    for (const profileDeleted of [null, '2026-11-20T10:00:00Z'])
      for (const assignmentActive of [true, false])
        for (const validFrom of Object.values(DAYS))
          for (const validTo of [null, ...Object.values(DAYS)])
            for (const role of [
              UserRole.TECHNICIAN,
              UserRole.ADMIN,
              UserRole.CONTRACTOR,
              UserRole.SUBSCRIBER,
              UserRole.PARTNER,
              UserRole.INVESTOR,
              PlatformRole.SYSTEM_ADMIN,
            ])
              out.push({
                profileActive,
                profileDeleted,
                assignmentActive,
                validFrom,
                validTo,
                role,
              });
  return out;
}

/**
 * El SQL directo del predicado (holders, supervisión de órdenes) debe decidir igual que la
 * función compartida (ADR-120 B4.2, RF-ACC-23). Solo evalúa expresiones: no crea tablas.
 */
describeWithDb('effectiveAccessProfileSql = isAccessProfileEffectiveForUser', () => {
  let dataSource: DataSource | undefined;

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
      extra: { max: 1, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  it('decide igual en cada combinación de perfil, asignación, vigencia y categoría', async () => {
    const all = cases();
    const predicate = effectiveAccessProfileSql({
      profile: 'profile',
      assignment: 'assignment',
      userRole: 'c.role',
      asOf: '$8::date',
    });
    const rows = (await dataSource!.query(
      `SELECT c.i, ${predicate} AS ok
         FROM unnest($1::int[], $2::bool[], $3::timestamptz[], $4::bool[], $5::date[],
                     $6::date[], $7::text[])
              AS c(i, p_active, p_deleted, a_active, a_from, a_to, role)
        CROSS JOIN LATERAL (SELECT c.p_active AS is_active, c.p_deleted AS deleted_at) AS profile
        CROSS JOIN LATERAL (
          SELECT c.a_active AS is_active, c.a_from AS valid_from, c.a_to AS valid_to
        ) AS assignment
        ORDER BY c.i`,
      [
        all.map((_, i) => i),
        all.map((c) => c.profileActive),
        all.map((c) => c.profileDeleted),
        all.map((c) => c.assignmentActive),
        all.map((c) => c.validFrom),
        all.map((c) => c.validTo),
        all.map((c) => c.role),
        AS_OF,
      ],
    )) as Array<{ i: number; ok: boolean }>;

    const expected = all.map((c) =>
      isAccessProfileEffectiveForUser({
        profile: { isActive: c.profileActive, deletedAt: c.profileDeleted },
        user: { role: c.role },
        assignment: { isActive: c.assignmentActive, validFrom: c.validFrom, validTo: c.validTo },
        asOf: AS_OF,
      }),
    );
    expect(rows.map((row) => row.ok)).toEqual(expected);
    // La matriz cubre los dos desenlaces.
    expect(expected.filter(Boolean).length).toBeGreaterThan(0);
    expect(expected.filter((value) => !value).length).toBeGreaterThan(0);
  });
});
