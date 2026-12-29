/**
 * ADR-120 ola 0 (B3 y B4) contra PostgreSQL real, sobre un schema efímero con toda la cadena de
 * migraciones tenant (225, 226 y 227 incluidas): criterios 2 a 5 del addendum PRD-MOD00 §4.3.5,
 * el bloqueo del último ADMIN tras la 226 (SR-6) y el predicado único en los sitios del API.
 *
 * Dobles: Redis en memoria, cola, búsqueda y correo. Sin PII: correos sintéticos `.test`.
 */
import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { DataSource, type QueryRunner } from 'typeorm';
import { dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  ACCESS_CONTROL_ERROR_CODES,
  ADMIN_ONLY_PERMISSION_KEYS,
  AccessPermissionKey,
  OrganizationSiteAssignmentType,
  PlatformRole,
  UserRole,
  UserStatus,
  type MigrationImportableUserRole,
} from '@iwana/shared';
import type { Redis } from 'ioredis';
import { hashEmail } from '../../../common/crypto/hash-email.util';
import { AuditService } from '../../audit/audit.service';
import { PlatformAuditService } from '../../audit/platform-audit.service';
import { OrganizationOperationalAccessAdapter } from '../../organization/ports/organization-operational-access.adapter';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PrivacyRequestsController } from '../../privacy/requests/requests.controller';
import { PrivacyRequestsService } from '../../privacy/requests/requests.service';
import { CreateUserDto } from '../../users/dto/user.dto';
import { UsersMigrationProvisioningAdapter } from '../../users/migration-adapters/users-migration-provisioning.adapter';
import { UsersService } from '../../users/users.service';
import { MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES } from '../access-control.constants';
import { AccessControlService } from '../access-control.service';
import { EffectivePermissionScopeAdapter } from '../ports/effective-permission-scope.adapter';
import { PermissionHoldersReadAdapter } from '../ports/permission-holders-read.adapter';
import { PermissionInSiteReadAdapter } from '../ports/permission-in-site-read.adapter';
import { AccessEscalationService } from '../services/access-escalation.service';
import { AccessGovernanceService } from '../services/access-governance.service';
import { EffectivePermissionsService } from '../services/effective-permissions.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { AccessOla2KeysSuspensions2300000000230 } from '../../../../../../packages/database/src/migrations/tenant/230_access_ola2_keys_suspensions';
import { SeedInventoryCostsPermission2490000000249 } from '../../../../../../packages/database/src/migrations/tenant/249_seed_inventory_costs_permission';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

const describeWithDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;

const PII_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const ENC_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
// El default de `valid_from` es la fecha UTC: de noche en Bogotá la asignación quedaría futura.
const BOGOTA_TODAY = `(now() AT TIME ZONE 'America/Bogota')::date`;
const PURPOSE = 'Supervisar las órdenes de trabajo de la sede asignada';

class MemoryRedis {
  private readonly values = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async set(key: string, value: string, ...options: unknown[]): Promise<'OK' | null> {
    if (options.includes('NX') && this.values.has(key)) return null;
    this.values.set(key, value);
    return 'OK';
  }
  async del(...keys: string[]): Promise<number> {
    return keys.filter((key) => this.values.delete(key)).length;
  }
}

describeWithDb('ADR-120 ola 0 — autoridad por permiso (PostgreSQL real)', () => {
  const previousHashKey = process.env['PII_HASH_KEY'];
  let dataSource: DataSource;
  let users: UsersService;
  let accessControl: AccessControlService;
  let effective: EffectivePermissionsService;
  let uisp: UsersMigrationProvisioningAdapter;
  let adminId: string;
  const redis = new MemoryRedis();
  // Acota a las conexiones de esta suite las consultas sobre quién está esperando.
  const applicationName = `permission-authority-${randomUUID().slice(0, 8)}`;
  const tenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_adr120_');
  const tenantSlug = `adr120-${tenantId.slice(0, 8)}`;
  const context = { tenantId, schemaName, tenantSlug };
  const run = <T>(fn: () => Promise<T>): Promise<T> => TenantContext.run(context, fn);
  const sql = <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> =>
    runInTenantSchema(dataSource, schemaName, async (qr) => (await qr.query(text, params)) as T[]);
  const within = <T>(fn: (qr: QueryRunner) => Promise<T>): Promise<T> =>
    runInTenantSchema(dataSource, schemaName, fn);

  const config = {
    get: (key: string, fallback?: unknown) =>
      ({ PII_HASH_KEY: PII_KEY, MFA_ENCRYPTION_KEY: ENC_KEY, PII_ENCRYPTION_KEY: ENC_KEY })[key] ??
      fallback,
    getOrThrow: (key: string) => (key === 'PII_HASH_KEY' ? PII_KEY : ENC_KEY),
  } as unknown as ConfigService;

  async function provisionTenant(): Promise<void> {
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [tenantId, 'ADR-120 sintético', tenantSlug, schemaName, 'adr120@example.invalid'],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
  }

  async function seedActiveAdmin(): Promise<string> {
    const id = randomUUID();
    const email = `admin-${id}@example.test`;
    const row: Record<string, unknown> = {
      id,
      email,
      email_hmac: hashEmail(email, Buffer.from(PII_KEY, 'hex')),
      password_hash: await bcrypt.hash('Laboratorio123!', 4),
      role: UserRole.ADMIN,
      status: UserStatus.ACTIVE,
      tenant_id: tenantId,
      mfa_enabled: false,
      mfa_required: false,
      is_operational_resource: false,
      password_reset_required: false,
      failed_login_attempts: 0,
      email_verified: true,
    };
    const names = Object.keys(row);
    await sql(
      `INSERT INTO users (${names.join(', ')}) VALUES (${names.map((_, n) => `$${n + 1}`).join(', ')})`,
      Object.values(row),
    );
    return id;
  }

  /** Alta por el servicio, como la ruta HTTP; queda activa para leer permisos y titulares. */
  async function createUser(
    role: UserRole,
    actor = adminId,
    actorType: 'tenant' | 'platform' = 'tenant',
  ): Promise<string> {
    const dto = Object.assign(new CreateUserDto(), {
      email: `${role.toLowerCase()}-${randomUUID()}@example.test`,
      role,
    });
    const created = await run(() =>
      users.create(dto, actor, '10.0.0.1', randomUUID(), { actorType }),
    );
    await sql(`UPDATE users SET status = 'ACTIVE' WHERE id = $1`, [created.id]);
    return created.id;
  }

  const activeProfileNames = async (userId: string): Promise<string[]> =>
    (
      await sql<{ name: string }>(
        `SELECT p.name FROM user_access_profiles a JOIN access_profiles p ON p.id = a.profile_id
          WHERE a.user_id = $1 AND a.is_active ORDER BY p.name`,
        [userId],
      )
    ).map((row) => row.name);

  const templateKeys = (role: UserRole): AccessPermissionKey[] =>
    [
      ...(MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find((t) => t.baseRoleConstraint === role)
        ?.permissionKeys ?? []),
    ].sort();

  beforeAll(async () => {
    process.env['PII_HASH_KEY'] = PII_KEY;
    dataSource = new DataSource({
      ...dataSourceOptions,
      migrations: [],
      logging: false,
      applicationName,
    } as typeof dataSourceOptions);
    await dataSource.initialize();
    await provisionTenant();

    const audit = new AuditService(dataSource, {
      log: jest.fn().mockResolvedValue(undefined),
      logWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as PlatformAuditService);
    effective = new EffectivePermissionsService(dataSource, redis as unknown as Redis);
    accessControl = new AccessControlService(
      dataSource,
      audit,
      new AccessGovernanceService(),
      effective,
      new AccessEscalationService(effective),
    );
    const tenants = {
      findById: async (id: string) =>
        id === tenantId ? { id: tenantId, schemaName, slug: tenantSlug } : null,
      getPrincipalAdminUserId: async () => null,
    } as never;
    const search = { enqueueUserUpsert: async () => undefined } as never;
    const mailer = { sendMail: async () => undefined } as never;
    users = new UsersService(
      dataSource,
      audit,
      { log: async () => undefined, logWithin: async () => undefined } as never,
      tenants,
      search,
      effective,
      mailer,
      config,
      redis as unknown as Redis,
      {} as never,
      accessControl,
    );
    uisp = new UsersMigrationProvisioningAdapter(
      audit,
      mailer,
      config,
      search,
      effective,
      accessControl,
    );
    adminId = await seedActiveAdmin();
    // Siembra y repara el catálogo y las plantillas canónicas (con su clave estable).
    await run(() => accessControl.listProfiles({ userId: adminId }));
  }, 300_000);

  afterAll(async () => {
    if (previousHashKey === undefined) delete process.env['PII_HASH_KEY'];
    else process.env['PII_HASH_KEY'] = previousHashKey;
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  it('la 249 deja en una empresa existente lo mismo que la siembra da a una nueva', async () => {
    const costs = () =>
      sql(
        `SELECT p.name, c.module_key, c.action, c.description, c.availability, c.personal_data
           FROM access_profile_permissions app
           JOIN access_profiles p ON p.id = app.profile_id
           JOIN access_permission_catalog c
             ON c.tenant_id = app.tenant_id AND c.permission_key = app.permission_key
          WHERE app.permission_key = 'inventory.costs.read' ORDER BY p.name`,
      );
    // El `beforeAll` migró sin catálogo y después sembró desde la constante: empresa nueva.
    const newCompany = await costs();
    // La 249 responde por cuatro plantillas; la de Compras y almacén la aporta la 253 (el
    // `up` de la 249 se la devuelve porque también lleva `inventory.purchasing.read`).
    const WAREHOUSE = 'Acceso estándar Compras y almacén';
    expect(newCompany.filter((row) => row['name'] !== WAREHOUSE)).toHaveLength(4);
    expect(newCompany.filter((row) => row['name'] === WAREHOUSE)).toHaveLength(1);

    const migration = new SeedInventoryCostsPermission2490000000249();
    await within((qr) => migration.down(qr));
    expect(await costs()).toEqual([]);
    await within((qr) => migration.up(qr));
    expect(await costs()).toEqual(newCompany);
  });

  it('CA-5: un TECHNICIAN nace con «Acceso estándar Técnico» y tiene sus permisos desde el alta', async () => {
    const technician = await createUser(UserRole.TECHNICIAN);

    expect(await activeProfileNames(technician)).toEqual(['Acceso estándar Técnico']);
    await expect(run(() => effective.getEffectivePermissionsForUser(technician))).resolves.toEqual(
      templateKeys(UserRole.TECHNICIAN),
    );
  });

  it('CA-4: SUPPORT → NOC sustituye la plantilla, conserva el rol propio y audita el delta', async () => {
    const support = await createUser(UserRole.SUPPORT);
    const own = await run(() =>
      accessControl.createProfile(
        { name: 'Propio de soporte', permissionKeys: [AccessPermissionKey.SETTINGS_MANAGE] },
        { userId: adminId },
      ),
    );
    await run(() => accessControl.addUserProfiles(support, [own.id], { userId: adminId }));

    await run(() =>
      users.update(
        support,
        { role: UserRole.NOC },
        adminId,
        UserRole.ADMIN,
        randomUUID(),
        'tenant',
      ),
    );

    expect(await activeProfileNames(support)).toEqual(['Acceso estándar NOC', 'Propio de soporte']);
    const [audit] = await sql<{ new_value: Record<string, unknown> }>(
      `SELECT new_value FROM audit_logs
        WHERE entity_id = $1 AND entity_type = 'User' AND action = 'UPDATE'
        ORDER BY created_at DESC LIMIT 1`,
      [support],
    );
    const delta = audit?.new_value['permissionDelta'] as Array<{
      userId: string;
      added: string[];
      removed: string[];
    }>;
    expect(delta).toHaveLength(1);
    expect(delta[0]?.userId).toBe(support);
    expect(delta[0]?.added).toContain(AccessPermissionKey.NETWORK_PROVISIONING_READ);
    expect(delta[0]?.removed).toContain(AccessPermissionKey.CRM_SUBSCRIBERS_STATUS_MANAGE);
    expect(delta[0]?.removed).not.toContain(AccessPermissionKey.SETTINGS_MANAGE);
    expect(JSON.stringify(audit?.new_value)).not.toMatch(/@example\.test/u);
  });

  it('edición simultánea de permisos: uno gana, el otro 409 sin escribir ni auditar', async () => {
    const profile = await run(() =>
      accessControl.createProfile(
        { name: 'Simultáneo', permissionKeys: [AccessPermissionKey.ORGANIZATION_HOURS_MANAGE] },
        { userId: adminId },
      ),
    );
    const save = (key: AccessPermissionKey) =>
      run(() =>
        accessControl.replaceProfilePermissions(
          profile.id,
          { permissionKeys: [key], expectedPermissionKeys: profile.permissions },
          { userId: adminId },
        ),
      );

    const results = await Promise.allSettled([
      save(AccessPermissionKey.SETTINGS_MANAGE),
      save(AccessPermissionKey.SETTINGS_READ),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { status: 409, response: { code: 'SECTION_CHANGED' } },
    });
    const audited = await sql<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM audit_logs
        WHERE entity_type = 'access_profile_permissions' AND entity_id = $1`,
      [profile.id],
    );
    expect(audited[0]?.total).toBe(1);
  });

  describe('edición simultánea de los datos de un perfil (spec 2026-12-26 §15)', () => {
    const conflict = { status: 409, response: { code: 'SECTION_CHANGED' } };
    const createProfile = (name: string) =>
      run(() =>
        accessControl.createProfile(
          { name, permissionKeys: [AccessPermissionKey.ORGANIZATION_HOURS_MANAGE] },
          { userId: adminId },
        ),
      );
    const updates = async (profileId: string, entityType: string) =>
      (
        await sql<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM audit_logs
            WHERE entity_type = $1 AND entity_id = $2 AND action = 'UPDATE'`,
          [entityType, profileId],
        )
      )[0]!.total;

    it('dos ediciones a la vez del mismo campo: una gana y la otra 409 sin auditar', async () => {
      const profile = await createProfile('Carrera de datos');
      const rename = (name: string) =>
        run(() =>
          accessControl.updateProfile(
            profile.id,
            { name, expected: { name: profile.name } },
            { userId: adminId },
          ),
        );

      const results = await Promise.allSettled([rename('Carrera A'), rename('Carrera B')]);

      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(results.find((result) => result.status === 'rejected')).toMatchObject({
        reason: conflict,
      });
      expect(await updates(profile.id, 'access_profile')).toBe(1);
    });

    // El reemplazo escribe y, antes de confirmar, llega la edición. Sin la fila bloqueada, la
    // edición valida con las claves viejas y deja sin finalidad un perfil con datos personales.
    it('quitar la finalidad mientras entra un permiso con datos personales no pasa', async () => {
      const profile = await run(() =>
        accessControl.createProfile(
          {
            name: 'Cruce con permisos',
            purpose: PURPOSE,
            permissionKeys: [AccessPermissionKey.ORGANIZATION_HOURS_MANAGE],
          },
          { userId: adminId },
        ),
      );
      const audit = (accessControl as unknown as { auditService: AuditService }).auditService;
      const log = audit.log.bind(audit);
      let edit: Promise<unknown> | undefined;
      const spy = jest.spyOn(audit, 'log').mockImplementationOnce(async (entry) => {
        let settled = false;
        edit = run(() =>
          accessControl.updateProfile(
            profile.id,
            { purpose: null, expected: { purpose: profile.purpose } },
            { userId: adminId },
          ),
        ).finally(() => (settled = true));
        // Puede rechazar al confirmar el reemplazo, antes de que el expect la tome: se ancla ya.
        void edit.catch(() => {});
        let waiting = false;
        while (!settled && !waiting) {
          const rows = (await dataSource.query(
            `SELECT 1 FROM pg_stat_activity
              WHERE application_name = $1 AND wait_event_type = 'Lock' AND query ILIKE '%access_profiles%'`,
            [applicationName],
          )) as unknown[];
          waiting = rows.length > 0;
        }
        return log(entry);
      });

      try {
        await run(() =>
          accessControl.replaceProfilePermissions(
            profile.id,
            {
              permissionKeys: [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ],
              expectedPermissionKeys: profile.permissions,
            },
            { userId: adminId },
          ),
        );
      } finally {
        spy.mockRestore();
      }

      await expect(edit).rejects.toMatchObject({
        response: { code: ACCESS_CONTROL_ERROR_CODES.PROFILE_PURPOSE_REQUIRED },
      });
      const [row] = await sql<{ purpose: string | null }>(
        'SELECT purpose FROM access_profiles WHERE id = $1',
        [profile.id],
      );
      expect(row?.purpose).toBe(PURPOSE);
    });
  });

  it('RF-ACC-30: asignar y editar un rol de empresa audita el delta de claves por usuario', async () => {
    const hr = await createUser(UserRole.HR);
    const profile = await run(() =>
      accessControl.createProfile(
        { name: 'Horarios', permissionKeys: [AccessPermissionKey.ORGANIZATION_HOURS_MANAGE] },
        { userId: adminId },
      ),
    );
    await run(() => accessControl.addUserProfiles(hr, [profile.id], { userId: adminId }));
    await run(() =>
      accessControl.replaceProfilePermissions(
        profile.id,
        {
          permissionKeys: [AccessPermissionKey.SETTINGS_MANAGE],
          expectedPermissionKeys: profile.permissions,
        },
        { userId: adminId },
      ),
    );

    const deltas = await sql<{ entity_type: string; delta: unknown }>(
      `SELECT entity_type, new_value -> 'permissionDelta' AS delta FROM audit_logs
        WHERE entity_type IN ('user_access_profiles', 'access_profile_permissions')
          AND entity_id IN ($1, $2)
        ORDER BY created_at`,
      [hr, profile.id],
    );
    expect(deltas).toEqual([
      {
        entity_type: 'user_access_profiles',
        delta: [
          { userId: hr, added: [AccessPermissionKey.ORGANIZATION_HOURS_MANAGE], removed: [] },
        ],
      },
      {
        entity_type: 'access_profile_permissions',
        delta: [
          {
            userId: hr,
            added: [AccessPermissionKey.SETTINGS_MANAGE],
            removed: [AccessPermissionKey.ORGANIZATION_HOURS_MANAGE],
          },
        ],
      },
    ]);
  });

  it('CA-2: una clave ADMIN_ONLY se rechaza en un rol de empresa y quien no es ADMIN nunca la recibe', async () => {
    await expect(
      run(() =>
        accessControl.createProfile(
          {
            name: 'Gobierno',
            permissionKeys: [AccessPermissionKey.USERS_MANAGE],
            purpose: PURPOSE,
          },
          { userId: adminId },
        ),
      ),
    ).rejects.toMatchObject({
      response: { code: ACCESS_CONTROL_ERROR_CODES.PERMISSION_ADMIN_ONLY },
    });

    // Un perfil antiguo que una migración dejara con claves de gobierno, escrito a mano.
    const technician = await createUser(UserRole.TECHNICIAN);
    const [legacy] = await sql<{ id: string }>(
      `INSERT INTO access_profiles (tenant_id, name, is_system, is_active)
       VALUES ($1, 'Legado con gobierno', false, true) RETURNING id`,
      [tenantId],
    );
    await sql(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT $1, $2, key FROM unnest($3::text[]) AS key`,
      [tenantId, legacy!.id, [...ADMIN_ONLY_PERMISSION_KEYS]],
    );
    await sql(
      `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, valid_from, is_active)
       VALUES ($1, $2, $3, (now() AT TIME ZONE 'America/Bogota')::date, true)`,
      [tenantId, technician, legacy!.id],
    );

    const technicianKeys = await run(() => effective.getEffectivePermissionsForUser(technician));
    for (const key of ADMIN_ONLY_PERMISSION_KEYS) expect(technicianKeys).not.toContain(key);
    const adminKeys = await run(() => effective.getEffectivePermissionsForUser(adminId));
    expect(adminKeys).toEqual(expect.arrayContaining([...ADMIN_ONLY_PERMISSION_KEYS]));
  });

  it('SR-6: tras la 226 ningún perfil lleva claves de gobierno y el último ADMIN sigue bloqueado', async () => {
    const governed = await sql(
      `SELECT 1 FROM access_profile_permissions app JOIN access_profiles p ON p.id = app.profile_id
        WHERE app.permission_key = 'access.assignments.manage' AND p.name <> 'Legado con gobierno'`,
    );
    expect(governed).toEqual([]);

    await expect(
      run(() =>
        users.update(
          adminId,
          { status: UserStatus.INACTIVE },
          adminId,
          UserRole.ADMIN,
          randomUUID(),
          'tenant',
        ),
      ),
    ).rejects.toMatchObject({ response: { code: 'LAST_ADMIN_ACCESS_LOCKOUT' } });
  });

  it('CA-3: un ADMIN no cambia su propia categoría y quien no es ADMIN no escribe ADMIN por ninguna ruta', async () => {
    const forbidden = {
      response: { code: ACCESS_CONTROL_ERROR_CODES.USER_ROLE_ADMIN_WRITE_FORBIDDEN },
    };
    await expect(
      run(() =>
        users.update(
          adminId,
          { role: UserRole.SUPPORT },
          adminId,
          UserRole.ADMIN,
          randomUUID(),
          'tenant',
        ),
      ),
    ).rejects.toMatchObject(forbidden);

    const support = await createUser(UserRole.SUPPORT);
    // Alta.
    await expect(createUser(UserRole.ADMIN, support)).rejects.toMatchObject(forbidden);
    // Edición: su propia categoría tampoco.
    await expect(
      run(() =>
        users.update(
          support,
          { role: UserRole.ADMIN },
          support,
          UserRole.SUPPORT,
          randomUUID(),
          'tenant',
        ),
      ),
    ).rejects.toMatchObject(forbidden);
    // Alta masiva: la categoría del actor se vuelve a comprobar al procesar el job.
    await users.executeBulkCreateJob(
      {
        tenantId,
        schemaName,
        tenantSlug,
        actorUserId: support,
        actorType: 'tenant',
        ipAddress: '10.0.0.1',
        idempotencyKey: `lote-${randomUUID()}`,
        users: [{ email: `masivo-${randomUUID()}@example.test`, role: UserRole.ADMIN }],
      },
      'job-adr120',
    );
    const store = await (
      users as unknown as {
        readBulkResultStore: (
          tenant: string,
          job: string,
        ) => Promise<{
          summary: { failed: number };
          failed: Array<{ code?: string }>;
        } | null>;
      }
    ).readBulkResultStore(tenantId, 'job-adr120');
    expect(store?.summary.failed).toBe(1);
    expect(store?.failed[0]?.code).toBe(ACCESS_CONTROL_ERROR_CODES.USER_ROLE_ADMIN_WRITE_FORBIDDEN);
    expect(await sql(`SELECT 1 FROM users WHERE role = 'ADMIN' AND email LIKE 'masivo-%'`)).toEqual(
      [],
    );
    // Importación UISP.
    await expect(
      within((qr) =>
        uisp.createImportedUser(
          { manager: qr.manager, tenantId, schemaName, actorId: support, actorType: 'tenant' },
          {
            uispUserId: 9001,
            role: UserRole.ADMIN as MigrationImportableUserRole,
            displayName: 'Importado Sintetico',
            email: `uisp-${randomUUID()}@example.test`,
            activeInUisp: true,
          },
        ),
      ),
    ).rejects.toMatchObject(forbidden);

    // P-5 opción A (ADR-120 ola 7): la plataforma no escribe la categoría ADMIN, tampoco ascendiendo.
    const promoted = await createUser(UserRole.SUPPORT);
    await expect(
      run(() =>
        users.update(
          promoted,
          { role: UserRole.ADMIN },
          randomUUID(),
          PlatformRole.SYSTEM_ADMIN,
          randomUUID(),
          'platform',
        ),
      ),
    ).rejects.toMatchObject(forbidden);
    expect(await activeProfileNames(promoted)).toEqual(['Acceso estándar Soporte']);
  });

  it('B4: un rol de empresa sin categoría asignado a un TECHNICIAN cuenta en los sitios del API', async () => {
    const technician = await createUser(UserRole.TECHNICIAN);
    const [site] = await sql<{ id: string }>(
      `INSERT INTO organization_sites (tenant_id, name, code, site_type)
       VALUES ($1, 'Sede sintética', $2, 'OFFICE') RETURNING id`,
      [tenantId, `S${randomUUID().slice(0, 6)}`],
    );
    const tenantWide = await run(() =>
      accessControl.createProfile(
        {
          name: 'Supervisión sin categoría',
          permissionKeys: [
            AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE,
            AccessPermissionKey.CRM_CONTRACTS_PENDING_SIGNATURE_NOTIFY,
          ],
          purpose: PURPOSE,
        },
        { userId: adminId },
      ),
    );
    const scoped = await run(() =>
      accessControl.createProfile(
        {
          name: 'Red por sede sin categoría',
          scopeSiteId: site!.id,
          permissionKeys: [AccessPermissionKey.NETWORK_CATALOG_READ],
        },
        { userId: adminId },
      ),
    );
    expect(tenantWide.baseRoleConstraint).toBeNull();

    // 1. Asignación (`replaceUserProfiles`): ya no exige la misma categoría.
    await run(() =>
      accessControl.addUserProfiles(technician, [tenantWide.id, scoped.id], { userId: adminId }),
    );
    // 2. Cálculo de permisos efectivos.
    const keys = await run(() => effective.getEffectivePermissionsForUser(technician));
    expect(keys).toEqual(
      expect.arrayContaining([
        AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE,
        AccessPermissionKey.CRM_CONTRACTS_PENDING_SIGNATURE_NOTIFY,
      ]),
    );
    // 3. Resumen.
    const summary = await run(() => accessControl.getEffectivePermissionsSummary(technician));
    expect(summary.profileSources.map((source) => source.profileName)).toContain(
      'Supervisión sin categoría',
    );
    // 4. Nombres para la exportación del directorio.
    const names = await run(() =>
      effective.listAssignedProfileNamesByUser([{ id: technician, role: UserRole.TECHNICIAN }]),
    );
    expect(names.get(technician)).toContain('Supervisión sin categoría');
    // 5. Titulares de un permiso (SQL directo).
    const holders = await within((qr) =>
      new PermissionHoldersReadAdapter().holders(
        AccessPermissionKey.CRM_CONTRACTS_PENDING_SIGNATURE_NOTIFY,
        qr.manager,
      ),
    );
    expect(holders.map((holder) => holder.userId)).toContain(technician);
    // 6. Alcance por sede.
    await expect(
      run(() =>
        new EffectivePermissionScopeAdapter(dataSource, effective).listAuthorizedSiteScope({
          actorId: technician,
          permissionKey: AccessPermissionKey.NETWORK_CATALOG_READ,
        }),
      ),
    ).resolves.toEqual({ kind: 'SITE_IDS', siteIds: [site!.id] });
    // 7. Supervisión de órdenes (SQL directo de Organización).
    await sql(
      `INSERT INTO organization_site_assignments
         (tenant_id, site_id, user_id, assignment_type, valid_from)
       VALUES ($1, $2, $3, $4, (now() AT TIME ZONE 'America/Bogota')::date)`,
      [tenantId, site!.id, technician, OrganizationSiteAssignmentType.SUPERVISOR],
    );
    await expect(
      within((qr) =>
        new OrganizationOperationalAccessAdapter(
          new PermissionInSiteReadAdapter(),
        ).canSuperviseExecutionOrder(qr.manager, {
          tenantId,
          userId: technician,
          organizationSiteId: site!.id,
        }),
      ),
    ).resolves.toBe(true);
    // 8. Alta masiva con roles de empresa: se suman a la plantilla, sin aviso.
    const email = `lote-${randomUUID()}@example.test`;
    await users.executeBulkCreateJob(
      {
        tenantId,
        schemaName,
        tenantSlug,
        actorUserId: adminId,
        actorType: 'tenant',
        ipAddress: '10.0.0.1',
        idempotencyKey: `lote-${randomUUID()}`,
        users: [{ email, role: UserRole.TECHNICIAN, accessProfileIds: [tenantWide.id] }],
      },
      'job-b4',
    );
    const [imported] = await sql<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email]);
    expect(await activeProfileNames(imported!.id)).toEqual([
      'Acceso estándar Técnico',
      'Supervisión sin categoría',
    ]);
  });

  it('B6-1: pasar a una categoría externa deja sin roles de empresa y audita el delta', async () => {
    const support = await createUser(UserRole.SUPPORT);
    await run(() =>
      users.update(
        support,
        { role: UserRole.SUBSCRIBER },
        adminId,
        UserRole.ADMIN,
        randomUUID(),
        'tenant',
      ),
    );

    expect(await activeProfileNames(support)).toEqual([]);
    const [audit] = await sql<{ new_value: Record<string, unknown> }>(
      `SELECT new_value FROM audit_logs
        WHERE entity_id = $1 AND entity_type = 'User' AND action = 'UPDATE'
        ORDER BY created_at DESC LIMIT 1`,
      [support],
    );
    expect(audit?.new_value['standardTemplate']).toEqual({
      deactivatedProfileIds: [expect.any(String)],
    });
    const delta = audit?.new_value['permissionDelta'] as Array<{ removed: string[] }>;
    expect(delta[0]?.removed).toContain(AccessPermissionKey.CRM_SUBSCRIBERS_STATUS_MANAGE);

    // PUT con lista vacía es idempotente para un externo; con roles sigue siendo 403.
    await expect(
      run(() =>
        accessControl.replaceUserProfiles(support, { profileIds: [] }, { userId: adminId }),
      ),
    ).resolves.toMatchObject({ profileIds: [] });
    const [anyProfile] = await sql<{ id: string }>(
      `SELECT id FROM access_profiles WHERE standard_template_role = 'SUPPORT'`,
    );
    await expect(
      run(() =>
        accessControl.replaceUserProfiles(
          support,
          { profileIds: [anyProfile!.id] },
          { userId: adminId },
        ),
      ),
    ).rejects.toMatchObject({ response: { code: 'FORBIDDEN' } });
  });

  it('B6-3: una asignación de vigencia futura se lista, no cuenta aún y se conserva al guardar', async () => {
    const technician = await createUser(UserRole.TECHNICIAN);
    const future = await run(() =>
      accessControl.createProfile(
        { name: 'Futuro', permissionKeys: [AccessPermissionKey.SETTINGS_MANAGE] },
        { userId: adminId },
      ),
    );
    const [row] = await sql<{ id: string }>(
      `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, valid_from, is_active)
       VALUES ($1, $2, $3, (now() AT TIME ZONE 'America/Bogota')::date + 30, true) RETURNING id`,
      [tenantId, technician, future.id],
    );

    const summary = await run(() => accessControl.getEffectivePermissionsSummary(technician));
    expect(summary.profileSources.map((source) => source.profileId)).toContain(future.id);
    expect(summary.effectivePermissions).not.toContain(AccessPermissionKey.SETTINGS_MANAGE);

    // El portal guarda con reemplazo el conjunto que leyó: la fila futura sigue intacta.
    await run(() =>
      accessControl.replaceUserProfiles(
        technician,
        { profileIds: summary.profileSources.map((source) => source.profileId) },
        { userId: adminId },
      ),
    );
    expect(
      await sql(
        `SELECT id, is_active, valid_from > (now() AT TIME ZONE 'America/Bogota')::date AS futura FROM user_access_profiles
          WHERE user_id = $1 AND profile_id = $2`,
        [technician, future.id],
      ),
    ).toEqual([{ id: row!.id, is_active: true, futura: true }]);
  });

  it('D7.4 (ola 2, SR2-05): un perfil 162 asignado a otra categoría no gana efecto hasta que se confirma', async () => {
    const technician = await createUser(UserRole.TECHNICIAN);
    const support = await createUser(UserRole.SUPPORT);
    const [network] = await sql<{ id: string }>(
      `SELECT id FROM access_profiles WHERE name = 'Acceso estándar Aprovisionamiento'`,
    );
    const [privacy] = await sql<{ id: string }>(
      `SELECT id FROM access_profiles WHERE name = 'Oficial de protección de datos'`,
    );
    expect(network?.id).toBeDefined();
    expect(privacy?.id).toBeDefined();
    // Estado previo a la 230: asignaciones entre categorías que el techo `@Roles` dejaba dormidas.
    await sql(
      `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, is_active, valid_from)
       VALUES ($1, $2, $3, true, ${BOGOTA_TODAY}), ($1, $4, $5, true, ${BOGOTA_TODAY})`,
      [tenantId, technician, network!.id, support, privacy!.id],
    );
    await within((qr) => new AccessOla2KeysSuspensions2300000000230().up(qr));
    await effective.invalidateUsersPermissions(tenantId, [technician, support]);
    const scope = new EffectivePermissionScopeAdapter(dataSource, effective);

    const technicianKeys = await run(() => effective.getEffectivePermissionsForUser(technician));
    expect(technicianKeys.filter((key) => key.startsWith('network.'))).toEqual([]);
    await expect(
      run(() =>
        scope.authorizeTenantWide({
          actorId: technician,
          permissionKey: AccessPermissionKey.NETWORK_CATALOG_READ,
        }),
      ),
    ).resolves.toBe(false);
    const supportKeys = await run(() => effective.getEffectivePermissionsForUser(support));
    expect(supportKeys).not.toContain(AccessPermissionKey.PRIVACY_READ);
    expect(supportKeys).not.toContain(AccessPermissionKey.PRIVACY_MANAGE);
    // El 147 ya llevaba la lectura sensible (la 230 se la da por su categoría AUDITOR).
    expect(supportKeys).not.toContain(AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ);
    // La referencia sin dato personal nunca se suspende (D-4).
    expect(supportKeys).toContain(AccessPermissionKey.PRIVACY_REFERENCE_READ);
    const holders = await within((qr) =>
      new PermissionHoldersReadAdapter().holders(AccessPermissionKey.PRIVACY_MANAGE, qr.manager),
    );
    expect(holders.map((holder) => holder.userId)).not.toContain(support);

    // Confirmación: el administrador retira y vuelve a asignar el rol (acto explícito, auditado).
    const others = (await activeProfileNames(technician)).length;
    expect(others).toBe(2);
    const [template] = await sql<{ id: string }>(
      `SELECT profile_id AS id FROM user_access_profiles WHERE user_id = $1 AND is_active AND profile_id <> $2`,
      [technician, network!.id],
    );
    await run(() =>
      accessControl.replaceUserProfiles(
        technician,
        { profileIds: [template!.id] },
        { userId: adminId },
      ),
    );
    await run(() =>
      accessControl.replaceUserProfiles(
        technician,
        { profileIds: [template!.id, network!.id] },
        { userId: adminId },
      ),
    );
    await expect(
      run(() =>
        scope.authorizeTenantWide({
          actorId: technician,
          permissionKey: AccessPermissionKey.NETWORK_CATALOG_READ,
        }),
      ),
    ).resolves.toBe(true);
    const [audit] = await sql<{ delta: Array<{ added: string[] }> }>(
      `SELECT new_value -> 'permissionDelta' AS delta FROM audit_logs
        WHERE entity_type = 'user_access_profiles' AND entity_id = $1
        ORDER BY created_at DESC LIMIT 1`,
      [technician],
    );
    expect(audit?.delta[0]?.added).toContain(AccessPermissionKey.NETWORK_CATALOG_READ);
    // El otro usuario sigue suspendido: la confirmación es por usuario.
    expect(
      await sql(`SELECT 1 FROM access_permission_suspensions WHERE user_id = $1`, [support]),
    ).toHaveLength(3);
  });

  it('D7.4 (ola 2, SR2-05) en alcance de sede: la clave de red por un rol de sede suspendido no da acceso en esa sede hasta que se confirma', async () => {
    const technician = await createUser(UserRole.TECHNICIAN);
    const [site] = await sql<{ id: string }>(
      `INSERT INTO organization_sites (tenant_id, name, code, site_type)
       VALUES ($1, 'Sede de suspensión', $2, 'OFFICE') RETURNING id`,
      [tenantId, `S${randomUUID().slice(0, 6)}`],
    );
    const scoped = await run(() =>
      accessControl.createProfile(
        {
          name: 'Red de sede suspendida',
          scopeSiteId: site!.id,
          permissionKeys: [AccessPermissionKey.NETWORK_CATALOG_READ],
        },
        { userId: adminId },
      ),
    );
    const [template] = await sql<{ id: string }>(
      `SELECT profile_id AS id FROM user_access_profiles WHERE user_id = $1 AND is_active`,
      [technician],
    );
    await sql(
      `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, is_active, valid_from)
       VALUES ($1, $2, $3, true, ${BOGOTA_TODAY})`,
      [tenantId, technician, scoped.id],
    );
    // La 230 suspende la clave: un TECHNICIAN no está en su techo.
    await within((qr) => new AccessOla2KeysSuspensions2300000000230().up(qr));
    await effective.invalidateUsersPermissions(tenantId, [technician]);
    const scope = new EffectivePermissionScopeAdapter(dataSource, effective);
    const input = { actorId: technician, permissionKey: AccessPermissionKey.NETWORK_CATALOG_READ };

    await expect(run(() => scope.listAuthorizedSiteScope(input))).rejects.toMatchObject({
      response: { code: 'FORBIDDEN' },
    });
    await expect(run(() => scope.evaluateSite({ ...input, siteId: site!.id }))).resolves.not.toBe(
      'ALLOWED',
    );
    expect(
      await run(() => effective.getEffectivePermissionsForUser(technician, site!.id)),
    ).not.toContain(AccessPermissionKey.NETWORK_CATALOG_READ);

    // Confirmación: el administrador retira y vuelve a asignar el rol de sede.
    await run(() =>
      accessControl.replaceUserProfiles(
        technician,
        { profileIds: [template!.id] },
        { userId: adminId },
      ),
    );
    await run(() =>
      accessControl.replaceUserProfiles(
        technician,
        { profileIds: [template!.id, scoped.id] },
        { userId: adminId },
      ),
    );
    await expect(run(() => scope.listAuthorizedSiteScope(input))).resolves.toEqual({
      kind: 'SITE_IDS',
      siteIds: [site!.id],
    });
    await expect(run(() => scope.evaluateSite({ ...input, siteId: site!.id }))).resolves.toBe(
      'ALLOWED',
    );
  });

  it('C4 (ola 2, D7.4): pasar a NOC levanta en la misma transacción las suspensiones de red, las audita e invalida la caché', async () => {
    const technician = await createUser(UserRole.TECHNICIAN);
    const [network] = await sql<{ id: string }>(
      `SELECT id FROM access_profiles WHERE name = 'Acceso estándar Aprovisionamiento'`,
    );
    const [privacy] = await sql<{ id: string }>(
      `SELECT id FROM access_profiles WHERE name = 'Oficial de protección de datos'`,
    );
    await sql(
      `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, is_active, valid_from)
       VALUES ($1, $2, $3, true, ${BOGOTA_TODAY}), ($1, $2, $4, true, ${BOGOTA_TODAY})`,
      [tenantId, technician, network!.id, privacy!.id],
    );
    await within((qr) => new AccessOla2KeysSuspensions2300000000230().up(qr));
    await effective.invalidateUsersPermissions(tenantId, [technician]);
    // Calienta la caché con las claves suspendidas: el cambio debe invalidarla.
    expect(await run(() => effective.getEffectivePermissionsForUser(technician))).not.toContain(
      AccessPermissionKey.NETWORK_CATALOG_READ,
    );

    await run(() =>
      users.update(
        technician,
        { role: UserRole.NOC },
        adminId,
        UserRole.ADMIN,
        randomUUID(),
        'tenant',
      ),
    );

    // Quedan solo las de privacidad: su techo (AUDITOR) no admite a NOC.
    const remaining = await sql<{ permission_key: string }>(
      `SELECT permission_key FROM access_permission_suspensions WHERE user_id = $1
        ORDER BY permission_key`,
      [technician],
    );
    expect(remaining.map((row) => row.permission_key)).toEqual(
      [
        AccessPermissionKey.PRIVACY_MANAGE,
        AccessPermissionKey.PRIVACY_READ,
        AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ,
      ].sort(),
    );
    const keys = await run(() => effective.getEffectivePermissionsForUser(technician));
    expect(keys).toContain(AccessPermissionKey.NETWORK_CATALOG_READ);
    expect(keys).toContain(AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE);
    expect(keys).not.toContain(AccessPermissionKey.PRIVACY_MANAGE);
    const [audit] = await sql<{ new_value: Record<string, unknown> }>(
      `SELECT new_value FROM audit_logs
        WHERE entity_id = $1 AND entity_type = 'User' AND action = 'UPDATE'
        ORDER BY created_at DESC LIMIT 1`,
      [technician],
    );
    const delta = audit?.new_value['permissionDelta'] as Array<{ added: string[] }>;
    expect(delta[0]?.added).toContain(AccessPermissionKey.NETWORK_CATALOG_READ);
    expect(
      (audit?.new_value['standardTemplate'] as { liftedSuspensions: string[] }).liftedSuspensions,
    ).toContain(AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE);
  });

  it('D7.4 (ola 2, SR2-05) por HTTP: otra categoría con el perfil 147 recibe 403 en GET /privacy/requests; un AUDITOR con el mismo perfil entra', async () => {
    const support = await createUser(UserRole.SUPPORT);
    const auditor = await createUser(UserRole.AUDITOR);
    const [privacy] = await sql<{ id: string }>(
      `SELECT id FROM access_profiles WHERE name = 'Oficial de protección de datos'`,
    );
    await sql(
      `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, is_active, valid_from)
       VALUES ($1, $2, $4, true, ${BOGOTA_TODAY}), ($1, $3, $4, true, ${BOGOTA_TODAY})`,
      [tenantId, support, auditor, privacy!.id],
    );
    await within((qr) => new AccessOla2KeysSuspensions2300000000230().up(qr));
    await effective.invalidateUsersPermissions(tenantId, [support, auditor]);

    const list = jest.fn().mockResolvedValue({ data: [], meta: { total: 0 } });
    let actor = support;
    const moduleRef = await Test.createTestingModule({
      controllers: [PrivacyRequestsController],
      providers: [
        { provide: PrivacyRequestsService, useValue: { list } },
        { provide: EffectivePermissionsService, useValue: effective },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (executionContext: ExecutionContext) => {
          executionContext.switchToHttp().getRequest().user = {
            sub: actor,
            type: 'tenant',
            role: actor === support ? UserRole.SUPPORT : UserRole.AUDITOR,
            tenantId,
            schemaName,
          };
          return true;
        },
      })
      .compile();
    const app = moduleRef.createNestApplication();
    app.use((_req: unknown, _res: unknown, next: () => void) => TenantContext.run(context, next));
    await app.init();
    try {
      const denied = await request(app.getHttpServer()).get('/privacy/requests').expect(403);
      expect(denied.body).toMatchObject({ code: 'FORBIDDEN' });
      expect(list).not.toHaveBeenCalled();

      actor = auditor;
      await request(app.getHttpServer()).get('/privacy/requests').expect(200);
      expect(list).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });
});
