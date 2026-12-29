/**
 * ADR-120 ola 7 (gobierno y transversales) contra PostgreSQL real, sin HTTP:
 * - D7.3: las 10 plantillas de la base migrada (235) coinciden con la constante en las claves de la
 *   ola, y el catálogo las da de alta con los textos, la finalidad y la disponibilidad de la constante.
 * - SR7-11 y SR6-01, sobre un schema efímero con la cadena tenant completa: `users.read` en un
 *   perfil propio de un SUPPORT y la plantilla estándar asignada a otra categoría quedan suspendidos
 *   (no son permiso efectivo) y salen en `db:adr120:ola7-pending`; lo que la categoría sí admite
 *   sigue vigente.
 *
 * Sin PII: claves, plantillas e ids sintéticos; correos `.test`.
 */
// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga; el controlador real lo importa.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import { AccessPermissionKey, UserRole, UserStatus } from '@iwana/shared';
import type { Redis } from 'ioredis';
import { hashEmail } from '../../../common/crypto/hash-email.util';
import {
  MOD00_ACCESS_V2_CATALOG,
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES,
  PERSONAL_DATA_PERMISSION_PURPOSES,
} from '../access-control.constants';
import { UsersController } from '../../users/users.controller';
import { PermissionsGuard } from '../guards/permissions.guard';
import { EffectivePermissionsService } from '../services/effective-permissions.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { AccessGovernanceKeys2350000000235 } from '../../../../../../packages/database/src/migrations/tenant/235_access_governance_keys';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

const describeWithDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;

const TENANT_SCHEMA = /^tenant_[a-z][a-z0-9_]{0,54}$/u;

const OLA7_KEYS: readonly string[] = [
  AccessPermissionKey.USERS_READ,
  AccessPermissionKey.USERS_EXPORT,
  AccessPermissionKey.USERS_SECURITY_READ,
  AccessPermissionKey.USERS_DATA_MANAGE,
  AccessPermissionKey.SETTINGS_PRIORITY_READ,
  AccessPermissionKey.AUDIT_LOGS_READ,
  AccessPermissionKey.AUDIT_LOGS_EXPORT,
  AccessPermissionKey.TENANT_READ,
  AccessPermissionKey.TENANT_SUMMARY_READ,
  AccessPermissionKey.TENANT_PROFILE_MANAGE,
  AccessPermissionKey.TENANT_SETTINGS_MANAGE,
  AccessPermissionKey.TENANT_BRANDING_MANAGE,
  AccessPermissionKey.TENANT_CATALOG_MANAGE,
  AccessPermissionKey.TENANT_COVERAGE_MANAGE,
  AccessPermissionKey.MEDIA_GENERIC_READ,
  AccessPermissionKey.PARTIES_READ,
  AccessPermissionKey.PARTIES_MANAGE,
  AccessPermissionKey.ACCESS_PERMISSIONS_READ,
  AccessPermissionKey.ACCESS_PROFILES_READ,
];

describeWithDb('ADR-120 ola 7 — claves de gobierno y transversales (PostgreSQL real)', () => {
  let dataSource: DataSource;
  let schema = '';

  beforeAll(async () => {
    dataSource = new DataSource({ ...dataSourceOptions, migrations: [], logging: false });
    await dataSource.initialize();
    const slug = process.env['E2E_TENANT_SLUG'] ?? 'test';
    const [tenant] = (await dataSource.query(
      `SELECT schema_name FROM public.tenants WHERE slug = $1`,
      [slug],
    )) as Array<{ schema_name: string }>;
    schema = tenant?.schema_name ?? '';
  }, 60_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  it('las 10 plantillas de la base migrada traen las claves de la ola que da la constante', async () => {
    expect(schema).toMatch(TENANT_SCHEMA);
    const rows = (await dataSource.query(
      `SELECT p.standard_template_role AS role,
              array_agg(app.permission_key ORDER BY app.permission_key) AS keys
         FROM "${schema}".access_profiles p
         JOIN "${schema}".access_profile_permissions app ON app.profile_id = p.id
        WHERE p.is_system AND p.standard_template_role IS NOT NULL
          AND app.permission_key = ANY($1::text[])
        GROUP BY p.standard_template_role`,
      [OLA7_KEYS],
    )) as Array<{ role: string; keys: string[] }>;
    const inDatabase = Object.fromEntries(rows.map((row) => [row.role, row.keys]));
    expect(MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES).toHaveLength(10);
    const inConstant = Object.fromEntries(
      MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.map((template) => [
        template.baseRoleConstraint,
        template.permissionKeys.filter((key) => OLA7_KEYS.includes(key)).sort(),
      ]).filter(([, keys]) => (keys as string[]).length > 0),
    );
    expect(inDatabase).toEqual(inConstant);
    expect(inDatabase['ADMIN']).not.toContain(AccessPermissionKey.TENANT_SETTINGS_MANAGE);
    expect(inDatabase['SUPPORT']).not.toContain(AccessPermissionKey.USERS_READ);
    expect(inDatabase['AUDITOR']).toEqual([AccessPermissionKey.AUDIT_LOGS_READ]);
  });

  it('el catálogo de la base tiene las claves con los textos, la finalidad y la disponibilidad de la constante', async () => {
    expect(schema).toMatch(TENANT_SCHEMA);
    const rows = (await dataSource.query(
      `SELECT DISTINCT permission_key, module_key, action, description, availability,
              personal_data, purpose
         FROM "${schema}".access_permission_catalog WHERE permission_key = ANY($1::text[])
        ORDER BY permission_key`,
      [OLA7_KEYS],
    )) as Array<Record<string, unknown>>;
    expect(rows).toEqual(
      MOD00_ACCESS_V2_CATALOG.filter((entry) => OLA7_KEYS.includes(entry.permissionKey))
        .sort((a, b) => a.permissionKey.localeCompare(b.permissionKey))
        .map((entry) => ({
          permission_key: entry.permissionKey,
          module_key: entry.moduleKey,
          action: entry.action,
          description: entry.description,
          availability: entry.availability,
          personal_data: PERSONAL_DATA_PERMISSION_PURPOSES[entry.permissionKey] !== undefined,
          purpose: PERSONAL_DATA_PERMISSION_PURPOSES[entry.permissionKey] ?? null,
        })),
    );
  });
});

const SCRIPT = join(__dirname, '../../../../../../scripts/db/adr120-ola7-pending-confirmation.mjs');
const PII_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
// El default de `valid_from` es la fecha UTC: de noche en Bogotá la asignación quedaría futura.
const BOGOTA_TODAY = `(now() AT TIME ZONE 'America/Bogota')::date`;

class MemoryRedis {
  private readonly values = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async set(key: string, value: string): Promise<'OK'> {
    this.values.set(key, value);
    return 'OK';
  }
  async del(...keys: string[]): Promise<number> {
    return keys.filter((key) => this.values.delete(key)).length;
  }
}

interface PendingReport {
  aplicada_235?: boolean;
  usuarios?: Array<{ usuario: string; claves: Array<{ clave: string }> }>;
  plantilla_de_otra_categoria?: Array<{ usuario: string }>;
  pierden_rutas_por_plantilla?: Array<{ usuario: string; claves: string[] }>;
}

describeWithDb('ADR-120 ola 7 — D7.4 y SR7-11 (PostgreSQL real)', () => {
  let dataSource: DataSource;
  const tenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_adr120o7_');
  const tenantSlug = `adr120o7-${tenantId.slice(0, 8)}`;
  const context = { tenantId, schemaName, tenantSlug };
  const sql = <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> =>
    runInTenantSchema(dataSource, schemaName, async (qr) => (await qr.query(text, params)) as T[]);
  const users: Partial<
    Record<'support' | 'supportTemplate' | 'sales' | 'auditor' | 'noOwnTemplate', string>
  > = {};

  async function seedUser(role: UserRole): Promise<string> {
    const id = randomUUID();
    const email = `${role.toLowerCase()}-${id}@example.test`;
    await sql(
      `INSERT INTO users (id, email, email_hmac, password_hash, role, status, tenant_id)
       VALUES ($1, $2, $3, 'sin-clave', $4, $5, $6)`,
      [id, email, hashEmail(email, Buffer.from(PII_KEY, 'hex')), role, UserStatus.ACTIVE, tenantId],
    );
    return id;
  }

  /** Asigna la plantilla estándar que siembra la cadena tenant (225 en adelante). */
  async function assignTemplate(role: UserRole, assignees: string[]): Promise<void> {
    const [profile] = await sql<{ id: string }>(
      `SELECT id FROM access_profiles WHERE is_system AND standard_template_role = $1`,
      [role],
    );
    await sql(
      `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, is_active, valid_from)
       SELECT $1, user_id, $2, true, ${BOGOTA_TODAY} FROM unnest($3::uuid[]) AS user_id`,
      [tenantId, profile!.id, assignees],
    );
  }

  /** Un rol de empresa propio con las claves dadas, asignado a un usuario. */
  async function assignOwnProfile(userId: string, keys: string[]): Promise<void> {
    const [profile] = await sql<{ id: string }>(
      `INSERT INTO access_profiles (tenant_id, name, is_system, is_active)
       VALUES ($1, $2, false, true) RETURNING id`,
      [tenantId, `Propio ola 7 ${randomUUID().slice(0, 8)}`],
    );
    await sql(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT $1, $2, key FROM unnest($3::text[]) AS key`,
      [tenantId, profile!.id, keys],
    );
    await sql(
      `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, is_active, valid_from)
       VALUES ($1, $2, $3, true, ${BOGOTA_TODAY})`,
      [tenantId, userId, profile!.id],
    );
  }

  const effective = (userId: string): Promise<AccessPermissionKey[]> =>
    TenantContext.run(context, () =>
      new EffectivePermissionsService(
        dataSource,
        new MemoryRedis() as unknown as Redis,
      ).getEffectivePermissionsForUser(userId),
    );

  beforeAll(async () => {
    dataSource = new DataSource({ ...dataSourceOptions, migrations: [], logging: false });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [tenantId, 'ADR-120 ola 7 sintético', tenantSlug, schemaName, 'adr120o7@example.invalid'],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    users.support = await seedUser(UserRole.SUPPORT);
    users.supportTemplate = await seedUser(UserRole.SUPPORT);
    users.sales = await seedUser(UserRole.SALES);
    users.auditor = await seedUser(UserRole.AUDITOR);
    users.noOwnTemplate = await seedUser(UserRole.NOC);
    await assignTemplate(UserRole.SUPPORT, [users.support, users.supportTemplate]);
    await assignTemplate(UserRole.AUDITOR, [users.auditor, users.sales]);
    // Un rol de empresa propio con `users.read` y `settings.read` en manos de un SUPPORT.
    await assignOwnProfile(users.support, [
      AccessPermissionKey.USERS_READ,
      AccessPermissionKey.SETTINGS_READ,
    ]);
    // Las asignaciones previas al corte: la 235 se reaplica (idempotente) y calcula las suspensiones.
    await runInTenantSchema(dataSource, schemaName, (qr) =>
      new AccessGovernanceKeys2350000000235().up(qr),
    );
  }, 300_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  it('SR7-11: un SUPPORT con un rol propio con users.read no la tiene efectiva hasta que se confirme', async () => {
    const keys = await effective(users.support!);
    expect(keys).not.toContain(AccessPermissionKey.USERS_READ);
    // Lo que su categoría sí admite sigue vigente: no es un bloqueo total del perfil.
    expect(keys).toContain(AccessPermissionKey.SETTINGS_READ);
    expect(keys).toContain(AccessPermissionKey.TENANT_READ);
    expect(keys).toContain(AccessPermissionKey.MEDIA_GENERIC_READ);
    // La 235 no tradujo `users.read` a las claves nuevas del perfil propio.
    expect(keys).not.toContain(AccessPermissionKey.USERS_EXPORT);
    expect(keys).not.toContain(AccessPermissionKey.USERS_SECURITY_READ);
    expect(keys).not.toContain(AccessPermissionKey.USERS_DATA_MANAGE);
  });

  it('D7.2: el SUPPORT con su plantilla y el AUDITOR ya no tienen users.read; el AUDITOR lee la auditoría', async () => {
    expect(await effective(users.supportTemplate!)).not.toContain(AccessPermissionKey.USERS_READ);
    const auditor = await effective(users.auditor!);
    expect(auditor).not.toContain(AccessPermissionKey.USERS_READ);
    expect(auditor).not.toContain(AccessPermissionKey.ACCESS_PROFILES_READ);
    expect(auditor).not.toContain(AccessPermissionKey.ACCESS_PERMISSIONS_READ);
    expect(auditor).toContain(AccessPermissionKey.AUDIT_LOGS_READ);
  });

  it('SR6-01: un SALES con la plantilla Auditor queda suspendido en audit.logs.read', async () => {
    const keys = await effective(users.sales!);
    expect(keys).not.toContain(AccessPermissionKey.AUDIT_LOGS_READ);
    expect(keys).toContain(AccessPermissionKey.SETTINGS_READ);
  });

  it('db:adr120:ola7-pending lista las suspensiones y sale con 2', () => {
    const result = spawnSync(process.execPath, [SCRIPT, '--tenant', tenantSlug], {
      env: { ...process.env, DB_NAME: process.env['DB_NAME'] },
      encoding: 'utf8',
    });
    const line = result.stdout.split('\n').find((candidate) => candidate.includes('"schema"'));
    const report = JSON.parse(line ?? '{}') as PendingReport;
    const keysOf = (userId: string): string[] =>
      (report.usuarios?.find((entry) => entry.usuario === userId)?.claves ?? []).map(
        (entry) => entry.clave,
      );

    expect(result.status).toBe(2);
    expect(report.aplicada_235).toBe(true);
    expect(keysOf(users.support!)).toEqual([AccessPermissionKey.USERS_READ]);
    expect(keysOf(users.sales!)).toEqual([AccessPermissionKey.AUDIT_LOGS_READ]);
    expect(keysOf(users.auditor!)).toEqual([]);
    expect(report.plantilla_de_otra_categoria?.map((entry) => entry.usuario)).toEqual([
      users.sales!,
    ]);
    // SR7-13: el NOC sin plantilla pierde lo que hoy abre por el rol.
    const sinPlantilla = report.pierden_rutas_por_plantilla?.find(
      (entry) => entry.usuario === users.noOwnTemplate,
    );
    expect(sinPlantilla?.claves).toEqual([
      AccessPermissionKey.MEDIA_GENERIC_READ,
      AccessPermissionKey.SETTINGS_READ,
      AccessPermissionKey.TENANT_READ,
    ]);
  });

  it('down sobre la cadena tenant completa restaura las plantillas y las suspensiones, y up las reaplica', async () => {
    const templateKeys = async (role: string): Promise<string[]> =>
      (
        await sql<{ permission_key: string }>(
          `SELECT app.permission_key
             FROM access_profile_permissions app JOIN access_profiles p ON p.id = app.profile_id
            WHERE p.is_system AND p.standard_template_role = $1 AND app.permission_key = ANY($2::text[])
            ORDER BY app.permission_key`,
          [role, OLA7_KEYS],
        )
      ).map((row) => row.permission_key);
    const afterUp = await templateKeys('SUPPORT');
    expect(afterUp).not.toContain(AccessPermissionKey.USERS_READ);

    await runInTenantSchema(dataSource, schemaName, (qr) =>
      new AccessGovernanceKeys2350000000235().down(qr),
    );
    expect(await templateKeys('SUPPORT')).toEqual([AccessPermissionKey.USERS_READ]);
    expect(await templateKeys('AUDITOR')).toEqual(
      [
        AccessPermissionKey.ACCESS_PERMISSIONS_READ,
        AccessPermissionKey.ACCESS_PROFILES_READ,
        AccessPermissionKey.USERS_READ,
      ].sort(),
    );
    expect((await templateKeys('ADMIN')).sort()).toEqual(
      [
        AccessPermissionKey.ACCESS_PERMISSIONS_READ,
        AccessPermissionKey.ACCESS_PROFILES_READ,
        AccessPermissionKey.USERS_READ,
      ].sort(),
    );
    expect(await sql(`SELECT 1 FROM access_permission_suspensions LIMIT 1`)).toEqual([]);
    expect(
      await sql(`SELECT 1 FROM access_permission_catalog WHERE permission_key = $1`, [
        AccessPermissionKey.TENANT_SETTINGS_MANAGE,
      ]),
    ).toEqual([]);

    await runInTenantSchema(dataSource, schemaName, (qr) =>
      new AccessGovernanceKeys2350000000235().up(qr),
    );
    expect(await templateKeys('SUPPORT')).toEqual(afterUp);
  });

  it('B4: GET /users da 403 al SUPPORT con users.read suspendido y 200 cuando se confirma (PermissionsGuard real)', async () => {
    const reachesFindAll = async (userId: string): Promise<boolean> => {
      const guard = new PermissionsGuard(
        new Reflector(),
        new EffectivePermissionsService(dataSource, new MemoryRedis() as unknown as Redis),
      );
      const executionContext = {
        getHandler: () => UsersController.prototype.findAll,
        getClass: () => UsersController,
        switchToHttp: () => ({
          getRequest: () => ({
            user: { sub: userId, role: UserRole.SUPPORT, type: 'tenant' },
            params: {},
            query: {},
            body: {},
          }),
        }),
      } as unknown as ExecutionContext;
      try {
        return await TenantContext.run(context, () => guard.canActivate(executionContext));
      } catch (error) {
        if (error instanceof ForbiddenException) return false;
        throw error;
      }
    };
    // Con el perfil propio suspendido y con la plantilla estándar (que ya no trae `users.read`): 403.
    expect(await reachesFindAll(users.support!)).toBe(false);
    expect(await reachesFindAll(users.supportTemplate!)).toBe(false);

    // El administrador confirma la clave con su finalidad (D7.4): la suspensión se levanta.
    await sql(
      `DELETE FROM access_permission_suspensions WHERE user_id = $1 AND permission_key = $2`,
      [users.support, AccessPermissionKey.USERS_READ],
    );
    expect(await reachesFindAll(users.support!)).toBe(true);
    expect(await reachesFindAll(users.supportTemplate!)).toBe(false);
  });
});
