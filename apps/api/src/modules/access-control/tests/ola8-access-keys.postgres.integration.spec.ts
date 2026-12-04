/**
 * ADR-120 ola 8 (WFM y búsqueda global) contra PostgreSQL real, sin HTTP:
 * - Las 9 plantillas de la base migrada (236) coinciden con la constante en las 10 claves de la ola,
 *   y el catálogo las da de alta con los textos y la finalidad de la constante.
 * - SR8-04 y SEC5-01, sobre un schema efímero con la cadena tenant completa: `wfm.schedule.read` en
 *   un perfil propio de un ACCOUNTANT y `wfm.eventualities.manage` de «Administrador general» en
 *   manos de un NOC quedan suspendidas (no son permiso efectivo) y salen en `db:adr120:ola8-pending`
 *   hasta que se confirmen; lo que la categoría sí admite sigue vigente.
 * - D-7 y SR8-06: el script cuenta al NOC sin plantilla y al SUPPORT que entra a las bandejas de
 *   despacho solo con `schedule.read` propio.
 * - SEC8-01: SALES con `wfm.schedule.manage` por un rol de sede A crea en A con origen CRM
 *   (`PermissionsGuard` y `VisitRequestsService` reales); sede B, sede nula y origen TASKS → 403, y
 *   el 409 de duplicado no trae ids.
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
import { ConflictException, ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DataSource } from 'typeorm';
import {
  dataSourceOptions,
  runInTenantSchema,
  ScheduleEvent,
  TenantContext,
  VisitRequest,
} from '@iwana/db';
import {
  AccessPermissionKey,
  UserRole,
  UserStatus,
  WfmWorkType,
  WorkOrderSourceContext,
} from '@iwana/shared';
import type { Redis } from 'ioredis';
import { hashEmail } from '../../../common/crypto/hash-email.util';
import {
  MOD00_ACCESS_V2_CATALOG,
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES,
  PERSONAL_DATA_PERMISSION_PURPOSES,
} from '../access-control.constants';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { AuditService } from '../../audit/audit.service';
import { VisitRequestsService } from '../../wfm/services/visit-requests.service';
import { WfmController } from '../../wfm/wfm.controller';
import { PermissionsGuard } from '../guards/permissions.guard';
import { EffectivePermissionsService } from '../services/effective-permissions.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import {
  AccessWfmSearchKeys2360000000236,
  OLA8_236_CEILINGS,
} from '../../../../../../packages/database/src/migrations/tenant/236_access_wfm_search_keys';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

const describeWithDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;

const TENANT_SCHEMA = /^tenant_[a-z][a-z0-9_]{0,54}$/u;
const OLA8_KEYS: readonly string[] = Object.keys(OLA8_236_CEILINGS);
const K = AccessPermissionKey;

describeWithDb('ADR-120 ola 8 — claves de WFM y búsqueda global (PostgreSQL real)', () => {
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

  it('las 9 plantillas de la base migrada traen las claves de la ola que da la constante', async () => {
    expect(schema).toMatch(TENANT_SCHEMA);
    expect(OLA8_KEYS).toHaveLength(10);
    const rows = (await dataSource.query(
      `SELECT p.standard_template_role AS role,
              array_agg(app.permission_key ORDER BY app.permission_key) AS keys
         FROM "${schema}".access_profiles p
         JOIN "${schema}".access_profile_permissions app ON app.profile_id = p.id
        WHERE p.is_system AND p.standard_template_role IS NOT NULL
          AND app.permission_key = ANY($1::text[])
        GROUP BY p.standard_template_role`,
      [OLA8_KEYS],
    )) as Array<{ role: string; keys: string[] }>;
    const inDatabase = Object.fromEntries(rows.map((row) => [row.role, row.keys]));
    expect(MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES).toHaveLength(9);
    const inConstant = Object.fromEntries(
      MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.map((template) => [
        template.baseRoleConstraint,
        template.permissionKeys.filter((key) => OLA8_KEYS.includes(key)).sort(),
      ]).filter(([, keys]) => (keys as string[]).length > 0),
    );
    expect(inDatabase).toEqual(inConstant);
    expect(inDatabase['HR']).toBeUndefined();
    expect(inDatabase['ACCOUNTANT']).toEqual([K.PORTAL_SEARCH_USE]);
    expect(inDatabase['NOC']).not.toContain(K.WFM_EVENTUALITIES_MANAGE);
  });

  it('el catálogo de la base tiene las claves con los textos y la finalidad de la constante (SR8-07)', async () => {
    expect(schema).toMatch(TENANT_SCHEMA);
    const rows = (await dataSource.query(
      `SELECT DISTINCT permission_key, module_key, action, description, availability,
              personal_data, purpose
         FROM "${schema}".access_permission_catalog WHERE permission_key = ANY($1::text[])
        ORDER BY permission_key`,
      [OLA8_KEYS],
    )) as Array<Record<string, unknown>>;
    expect(rows).toEqual(
      MOD00_ACCESS_V2_CATALOG.filter((entry) => OLA8_KEYS.includes(entry.permissionKey))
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
    expect(rows.every((row) => row['personal_data'] === true)).toBe(true);
  });
});

const SCRIPT = join(__dirname, '../../../../../../scripts/db/adr120-ola8-pending-confirmation.mjs');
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
  aplicada_236?: boolean;
  usuarios?: Array<{ usuario: string; claves: Array<{ clave: string }> }>;
  pierden_rutas_sin_plantilla?: Array<{ usuario: string; claves: string[] }>;
  pierden_bandejas_despacho?: string[];
}

describeWithDb('ADR-120 ola 8 — D7.4, SR8-04 y D-7 (PostgreSQL real)', () => {
  let dataSource: DataSource;
  const tenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_adr120o8_');
  const tenantSlug = `adr120o8-${tenantId.slice(0, 8)}`;
  const context = { tenantId, schemaName, tenantSlug };
  const sql = <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> =>
    runInTenantSchema(dataSource, schemaName, async (qr) => (await qr.query(text, params)) as T[]);
  const users: Partial<
    Record<
      'accountant' | 'nocAdmin' | 'noc' | 'nocNoTemplate' | 'supportOwn' | 'salesSiteA',
      string
    >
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

  /** Un rol de empresa propio con las claves dadas, asignado a un usuario; con sede, solo en ella. */
  async function assignOwnProfile(
    userId: string,
    keys: string[],
    scopeSiteId: string | null = null,
  ): Promise<void> {
    const [profile] = await sql<{ id: string }>(
      `INSERT INTO access_profiles (tenant_id, name, scope_site_id, is_system, is_active)
       VALUES ($1, $2, $3, false, true) RETURNING id`,
      [tenantId, `Propio ola 8 ${randomUUID().slice(0, 8)}`, scopeSiteId],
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

  const SITE_A = randomUUID();
  const SITE_B = randomUUID();

  const effective = (userId: string): Promise<AccessPermissionKey[]> =>
    TenantContext.run(context, () =>
      new EffectivePermissionsService(
        dataSource,
        new MemoryRedis() as unknown as Redis,
      ).getEffectivePermissionsForUser(userId),
    );

  beforeAll(async () => {
    // SEC8-01 usa `VisitRequestsService` real: suma las dos entidades de WFM que consulta.
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        ...(dataSourceOptions.entities as Array<new () => unknown>),
        VisitRequest,
        ScheduleEvent,
      ],
      migrations: [],
      logging: false,
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [tenantId, 'ADR-120 ola 8 sintético', tenantSlug, schemaName, 'adr120o8@example.invalid'],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    users.accountant = await seedUser(UserRole.ACCOUNTANT);
    users.nocAdmin = await seedUser(UserRole.NOC);
    users.noc = await seedUser(UserRole.NOC);
    users.nocNoTemplate = await seedUser(UserRole.NOC);
    users.supportOwn = await seedUser(UserRole.SUPPORT);
    await assignTemplate(UserRole.ACCOUNTANT, [users.accountant]);
    await assignTemplate(UserRole.ADMIN, [users.nocAdmin]);
    await assignTemplate(UserRole.NOC, [users.noc]);
    // SEC5-01: un rol de empresa propio con `wfm.schedule.read` en manos de un ACCOUNTANT.
    await assignOwnProfile(users.accountant, [K.WFM_SCHEDULE_READ]);
    // SR8-06: un SUPPORT sin plantilla que hoy entra a las bandejas con `schedule.read` propio.
    await assignOwnProfile(users.supportOwn, [K.WFM_SCHEDULE_READ]);
    // SEC8-01: SALES con su plantilla y `schedule.manage` solo en la sede A.
    users.salesSiteA = await seedUser(UserRole.SALES);
    await assignTemplate(UserRole.SALES, [users.salesSiteA]);
    await assignOwnProfile(users.salesSiteA, [K.WFM_SCHEDULE_MANAGE], SITE_A);
    // Las asignaciones previas al corte: la 236 se reaplica (idempotente) y calcula las suspensiones.
    await runInTenantSchema(dataSource, schemaName, (qr) =>
      new AccessWfmSearchKeys2360000000236().up(qr),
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

  it('SEC5-01: un ACCOUNTANT con un rol propio con wfm.schedule.read no la tiene efectiva hasta que se confirme', async () => {
    const keys = await effective(users.accountant!);
    expect(keys).not.toContain(K.WFM_SCHEDULE_READ);
    // Lo que su categoría sí admite sigue vigente: no es un bloqueo total.
    expect(keys).toContain(K.PORTAL_SEARCH_USE);
  });

  it('SR8-04: un NOC con «Administrador general» no tiene eventualities.manage y conserva el despacho', async () => {
    const keys = await effective(users.nocAdmin!);
    expect(keys).not.toContain(K.WFM_EVENTUALITIES_MANAGE);
    expect(keys).toEqual(expect.arrayContaining([K.WFM_DISPATCH_READ, K.WFM_DISPATCH_MANAGE]));
    // El NOC con su plantilla recibe lo de la tabla congelada, sin `schedule.manage`.
    const noc = await effective(users.noc!);
    expect(noc).toEqual(
      expect.arrayContaining([K.WFM_DISPATCH_READ, K.WFM_WORK_ORDERS_EXECUTE, K.PORTAL_SEARCH_USE]),
    );
    expect(noc).not.toContain(K.WFM_SCHEDULE_MANAGE);
  });

  it('db:adr120:ola8-pending lista suspensiones, pérdidas sin plantilla y bandejas, y sale con 2', () => {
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
    expect(report.aplicada_236).toBe(true);
    expect(keysOf(users.accountant!)).toEqual([K.WFM_SCHEDULE_READ]);
    expect(keysOf(users.nocAdmin!)).toEqual([K.WFM_EVENTUALITIES_MANAGE]);
    expect(keysOf(users.noc!)).toEqual([]);
    const lost = Object.fromEntries(
      (report.pierden_rutas_sin_plantilla ?? []).map((entry) => [entry.usuario, entry.claves]),
    );
    // D-7: el NOC sin plantilla pierde todo lo que hoy abre por su rol, salvo `schedule.manage`.
    expect(lost[users.nocNoTemplate!]).toEqual(
      OLA8_KEYS.filter(
        (key) => key !== K.WFM_SCHEDULE_MANAGE && OLA8_236_CEILINGS[key]!.includes('NOC'),
      ).sort(),
    );
    expect(lost[users.noc!]).toBeUndefined();
    expect(lost[users.nocAdmin!]).toBeUndefined();
    expect(report.pierden_bandejas_despacho).toEqual([users.supportOwn!]);
  });

  it('down sobre la cadena tenant completa restaura las plantillas y las suspensiones, y up las reaplica', async () => {
    const templateKeys = async (role: string): Promise<string[]> =>
      (
        await sql<{ permission_key: string }>(
          `SELECT app.permission_key
             FROM access_profile_permissions app JOIN access_profiles p ON p.id = app.profile_id
            WHERE p.is_system AND p.standard_template_role = $1 AND app.permission_key = ANY($2::text[])
            ORDER BY app.permission_key`,
          [role, OLA8_KEYS],
        )
      ).map((row) => row.permission_key);
    const afterUp = await templateKeys('NOC');
    expect(afterUp).toContain(K.WFM_DISPATCH_READ);

    await runInTenantSchema(dataSource, schemaName, (qr) =>
      new AccessWfmSearchKeys2360000000236().down(qr),
    );
    expect(await templateKeys('NOC')).toEqual([K.WFM_SCHEDULE_READ]);
    expect(await templateKeys('ADMIN')).toEqual(
      [K.WFM_SCHEDULE_MANAGE, K.WFM_SCHEDULE_READ, K.WFM_WORK_ORDERS_EXECUTE].sort(),
    );
    expect(await templateKeys('ACCOUNTANT')).toEqual([]);
    expect(await sql(`SELECT 1 FROM access_permission_suspensions LIMIT 1`)).toEqual([]);
    expect(
      await sql(`SELECT 1 FROM access_permission_catalog WHERE permission_key = $1`, [
        K.WFM_DISPATCH_READ,
      ]),
    ).toEqual([]);

    await runInTenantSchema(dataSource, schemaName, (qr) =>
      new AccessWfmSearchKeys2360000000236().up(qr),
    );
    expect(await templateKeys('NOC')).toEqual(afterUp);
  });

  it('POST /wfm/operational-eventualities da 403 al NOC con la clave suspendida y pasa al confirmarla (PermissionsGuard real)', async () => {
    const reaches = async (userId: string): Promise<boolean> => {
      const guard = new PermissionsGuard(
        new Reflector(),
        new EffectivePermissionsService(dataSource, new MemoryRedis() as unknown as Redis),
      );
      const executionContext = {
        getHandler: () => WfmController.prototype.createOperationalEventuality,
        getClass: () => WfmController,
        switchToHttp: () => ({
          getRequest: () => ({
            user: { sub: userId, role: UserRole.NOC, type: 'tenant' },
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
    expect(await reaches(users.nocAdmin!)).toBe(false);
    expect(await reaches(users.noc!)).toBe(false);

    // El administrador confirma la clave con su finalidad (D7.4): la suspensión se levanta.
    await sql(
      `DELETE FROM access_permission_suspensions WHERE user_id = $1 AND permission_key = $2`,
      [users.nocAdmin, K.WFM_EVENTUALITIES_MANAGE],
    );
    expect(await reaches(users.nocAdmin!)).toBe(true);
    expect(await reaches(users.noc!)).toBe(false);
  });

  it('SEC8-01: SALES con schedule.manage de la sede A crea en A con origen CRM; sede B, sede nula y TASKS → 403; el 409 no trae ids', async () => {
    const service = new VisitRequestsService(
      dataSource,
      { getTimezone: async () => 'America/Bogota' } as never,
      {} as never,
      {} as never,
      {} as never,
      {
        findDisplayNameById: async () => null,
        findDisplayNameByShortCode: async () => null,
        findDisplayNamesByIds: async () => new Map(),
      } as never,
      {} as never,
      { findExpedienteId: async () => null } as never,
      new AuditService(dataSource, {} as never),
      {} as never,
      {} as never,
    );
    const actor = {
      sub: users.salesSiteA!,
      role: UserRole.SALES,
      type: 'tenant',
      tenantId,
      schemaName,
    } as unknown as JwtPayload;
    /** Guard real y, si deja pasar, el servicio real con los permisos de empresa del request. */
    const post = (body: Record<string, unknown>) =>
      TenantContext.run(context, async () => {
        const request: Record<string, unknown> = { user: actor, params: {}, query: {}, body };
        const guard = new PermissionsGuard(
          new Reflector(),
          new EffectivePermissionsService(dataSource, new MemoryRedis() as unknown as Redis),
        );
        await guard.canActivate({
          getHandler: () => WfmController.prototype.createVisitRequest,
          getClass: () => WfmController,
          switchToHttp: () => ({ getRequest: () => request }),
        } as unknown as ExecutionContext);
        return service.createVisitRequest(
          body as never,
          actor,
          request['tenantEffectivePermissions'] as readonly string[] | undefined,
        );
      });
    const crm = {
      originContext: WorkOrderSourceContext.CRM,
      originRef: `exp-sec8-${randomUUID().slice(0, 8)}`,
      workType: WfmWorkType.INSTALLATION,
      title: 'Instalación sede A',
    };

    const created = await post({ ...crm, organizationSiteId: SITE_A });
    expect(created.organizationSiteId).toBe(SITE_A);
    expect(created.originContext).toBe(WorkOrderSourceContext.CRM);

    for (const organizationSiteId of [SITE_B, null, undefined]) {
      await expect(
        post({ ...crm, originRef: `${crm.originRef}-x`, organizationSiteId }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(
      post({
        ...crm,
        originContext: WorkOrderSourceContext.TASKS,
        originRef: `tarea-${randomUUID().slice(0, 8)}`,
        organizationSiteId: SITE_A,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const conflict = await post({ ...crm, organizationSiteId: SITE_A }).catch(
      (error: unknown) => error,
    );
    expect(conflict).toBeInstanceOf(ConflictException);
    expect((conflict as ConflictException).getResponse()).toEqual({
      error: 'DUPLICATE_ACTIVE_WORK',
      originRef: crm.originRef,
    });
  });
  it('SECD2-06: el guard real del PATCH de contexto da 403 a un perfil de sede sin sede en el cuerpo, con sede nula o con otra sede', async () => {
    const siteOnly = await seedUser(UserRole.SALES);
    await assignOwnProfile(siteOnly, [K.WFM_VISIT_REQUESTS_MANAGE], SITE_A);
    const actor = {
      sub: siteOnly,
      role: UserRole.SALES,
      type: 'tenant',
      tenantId,
      schemaName,
    } as unknown as JwtPayload;
    const passes = (body: Record<string, unknown>) =>
      TenantContext.run(context, async () => {
        const guard = new PermissionsGuard(
          new Reflector(),
          new EffectivePermissionsService(dataSource, new MemoryRedis() as unknown as Redis),
        );
        try {
          return await guard.canActivate({
            getHandler: () => WfmController.prototype.updateVisitRequestContext,
            getClass: () => WfmController,
            switchToHttp: () => ({
              getRequest: () => ({ user: actor, params: {}, query: {}, body }),
            }),
          } as unknown as ExecutionContext);
        } catch (error) {
          if (error instanceof ForbiddenException) return false;
          throw error;
        }
      });
    expect(await passes({ organizationSiteId: SITE_A })).toBe(true);
    expect(await passes({ organizationSiteId: SITE_B })).toBe(false);
    expect(await passes({ organizationSiteId: null })).toBe(false);
    expect(await passes({ address: 'Otra' })).toBe(false);
  });
});
