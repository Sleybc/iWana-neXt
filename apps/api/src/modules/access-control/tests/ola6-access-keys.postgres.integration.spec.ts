/**
 * ADR-120 ola 6 (comercial e impuestos) contra PostgreSQL real, sin servicios:
 * - D7.3: las 10 plantillas de la base migrada (234) coinciden con la constante en las claves de la
 *   ola, y el catálogo las da de alta sin datos personales con los textos de la constante (SR6-03).
 *
 * - SR6-01, sobre un schema efímero con la cadena tenant completa: una plantilla estándar asignada a
 *   otra categoría queda suspendida en las claves fuera de su techo (403 por HTTP con los guards
 *   reales) y la suspensión sale en `db:adr120:ola6-pending`.
 *
 * Sin PII: claves, plantillas e ids sintéticos; correos `.test`.
 */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { ExecutionContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import { AccessPermissionKey, UserRole, UserStatus } from '@iwana/shared';
import type { Redis } from 'ioredis';
import { hashEmail } from '../../../common/crypto/hash-email.util';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CatalogController } from '../../commercial/controllers/catalog.controller';
import { PromotionController } from '../../commercial/controllers/promotion.controller';
import { CatalogService } from '../../commercial/services/catalog.service';
import { PlanPermanenceService } from '../../commercial/services/plan-permanence.service';
import { PriceHistoryService } from '../../commercial/services/price-history.service';
import { PromotionService } from '../../commercial/services/promotion.service';
import { TaxApplicationService } from '../../taxation/services/tax-application.service';
import { TaxRulesController } from '../../taxation/tax-rules.controller';
import {
  MOD00_ACCESS_V2_CATALOG,
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES,
} from '../access-control.constants';
import { EffectivePermissionsService } from '../services/effective-permissions.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { AccessCommercialKeys2340000000234 } from '../../../../../../packages/database/src/migrations/tenant/234_access_commercial_keys';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

const describeWithDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;

const TENANT_SCHEMA = /^tenant_[a-z][a-z0-9_]{0,54}$/u;

const OLA6_KEYS: readonly string[] = [
  AccessPermissionKey.COMMERCIAL_CATALOG_READ,
  AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE,
  AccessPermissionKey.COMMERCIAL_OFFERS_READ,
  AccessPermissionKey.COMMERCIAL_PRICES_READ,
  AccessPermissionKey.COMMERCIAL_COMPATIBILITY_READ,
  AccessPermissionKey.COMMERCIAL_PRICING_MANAGE,
  AccessPermissionKey.TAXATION_READ,
  AccessPermissionKey.TAXATION_MANAGE,
  AccessPermissionKey.TAXATION_DEFINITIONS_DELETE,
  AccessPermissionKey.TAXATION_SIMULATE,
];

describeWithDb('ADR-120 ola 6 — claves de comercial e impuestos (PostgreSQL real)', () => {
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
      [OLA6_KEYS],
    )) as Array<{ role: string; keys: string[] }>;
    const inDatabase = Object.fromEntries(rows.map((row) => [row.role, row.keys]));
    expect(MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES).toHaveLength(10);
    const inConstant = Object.fromEntries(
      MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.map((template) => [
        template.baseRoleConstraint,
        template.permissionKeys.filter((key) => OLA6_KEYS.includes(key)).sort(),
      ]).filter(([, keys]) => (keys as string[]).length > 0),
    );
    expect(inDatabase).toEqual(inConstant);
    expect(inDatabase['ADMIN']).toEqual([...OLA6_KEYS].sort());
    expect(inDatabase['ACCOUNTANT']).not.toContain(AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE);
  });

  it('el catálogo de la base tiene las 10 claves con los textos de la constante y sin datos personales', async () => {
    expect(schema).toMatch(TENANT_SCHEMA);
    const rows = (await dataSource.query(
      `SELECT DISTINCT permission_key, module_key, action, description, availability,
              personal_data, purpose
         FROM "${schema}".access_permission_catalog WHERE permission_key = ANY($1::text[])
        ORDER BY permission_key`,
      [OLA6_KEYS],
    )) as Array<Record<string, unknown>>;
    expect(rows).toEqual(
      MOD00_ACCESS_V2_CATALOG.filter((entry) => OLA6_KEYS.includes(entry.permissionKey))
        .sort((a, b) => a.permissionKey.localeCompare(b.permissionKey))
        .map((entry) => ({
          permission_key: entry.permissionKey,
          module_key: entry.moduleKey,
          action: entry.action,
          description: entry.description,
          availability: entry.availability,
          personal_data: false,
          purpose: null,
        })),
    );
  });
});

const SCRIPT = join(__dirname, '../../../../../../scripts/db/adr120-ola6-pending-confirmation.mjs');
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
  aplicada_234?: boolean;
  usuarios?: Array<{ usuario: string; claves: Array<{ clave: string }> }>;
  plantilla_de_otra_categoria?: Array<{ usuario: string }>;
}

describeWithDb('ADR-120 ola 6 — SR6-01: plantilla de otra categoría (PostgreSQL real)', () => {
  let dataSource: DataSource;
  const tenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_adr120o6_');
  const tenantSlug = `adr120o6-${tenantId.slice(0, 8)}`;
  const context = { tenantId, schemaName, tenantSlug };
  const sql = <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> =>
    runInTenantSchema(dataSource, schemaName, async (qr) => (await qr.query(text, params)) as T[]);
  const users: Partial<Record<'sales' | 'noc' | 'accountant', string>> = {};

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

  beforeAll(async () => {
    dataSource = new DataSource({ ...dataSourceOptions, migrations: [], logging: false });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [tenantId, 'ADR-120 ola 6 sintético', tenantSlug, schemaName, 'adr120o6@example.invalid'],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    users.sales = await seedUser(UserRole.SALES);
    users.noc = await seedUser(UserRole.NOC);
    users.accountant = await seedUser(UserRole.ACCOUNTANT);
    await assignTemplate(UserRole.ACCOUNTANT, [users.sales, users.accountant]);
    await assignTemplate(UserRole.SALES, [users.noc]);
    // Las asignaciones previas al corte: la 234 se reaplica (idempotente) y calcula las suspensiones.
    await runInTenantSchema(dataSource, schemaName, (qr) =>
      new AccessCommercialKeys2340000000234().up(qr),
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

  it('por HTTP con los guards reales: SALES con «Contable» y NOC con «Comercial» reciben 403 en lo suspendido', async () => {
    const roleOf = {
      [users.sales!]: UserRole.SALES,
      [users.noc!]: UserRole.NOC,
      [users.accountant!]: UserRole.ACCOUNTANT,
    };
    let actor = users.sales!;
    const listRules = jest.fn().mockResolvedValue({ data: [], meta: {} });
    const createRule = jest.fn();
    const createPromotion = jest.fn();
    const getCurrentPrice = jest.fn();
    const findOne = jest.fn().mockResolvedValue({ id: 'x' });
    const moduleRef = await Test.createTestingModule({
      controllers: [TaxRulesController, PromotionController, CatalogController],
      providers: [
        { provide: TaxApplicationService, useValue: { listRules, createRule } },
        { provide: PromotionService, useValue: { create: createPromotion } },
        { provide: CatalogService, useValue: { findOne } },
        { provide: PriceHistoryService, useValue: { getCurrentPrice } },
        { provide: PlanPermanenceService, useValue: {} },
        {
          provide: EffectivePermissionsService,
          useValue: new EffectivePermissionsService(
            dataSource,
            new MemoryRedis() as unknown as Redis,
          ),
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (executionContext: ExecutionContext) => {
          executionContext.switchToHttp().getRequest().user = {
            sub: actor,
            type: 'tenant',
            role: roleOf[actor],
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
    const itemId = randomUUID();
    try {
      await request(app.getHttpServer()).post('/taxation/tax-rules').send({}).expect(403);
      await request(app.getHttpServer()).post('/commercial/promotions').send({}).expect(403);
      expect(createRule).not.toHaveBeenCalled();
      expect(createPromotion).not.toHaveBeenCalled();

      actor = users.noc!;
      await request(app.getHttpServer())
        .get(`/commercial/catalog/${itemId}/price?segment=RESIDENTIAL`)
        .expect(403);
      expect(getCurrentPrice).not.toHaveBeenCalled();
      // Lo que su categoría sí abre sigue entrando: no es un bloqueo total del perfil.
      await request(app.getHttpServer()).get(`/commercial/catalog/${itemId}`).expect(200);

      actor = users.accountant!;
      await request(app.getHttpServer()).get('/taxation/tax-rules').expect(200);
      expect(listRules).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it('db:adr120:ola6-pending lista las dos suspensiones y sale con 2', () => {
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
    expect(report.aplicada_234).toBe(true);
    expect(keysOf(users.sales!)).toEqual(
      expect.arrayContaining([
        AccessPermissionKey.TAXATION_MANAGE,
        AccessPermissionKey.COMMERCIAL_PRICING_MANAGE,
      ]),
    );
    expect(keysOf(users.noc!)).toContain(AccessPermissionKey.COMMERCIAL_PRICES_READ);
    expect(keysOf(users.accountant!)).toEqual([]);
    expect(report.plantilla_de_otra_categoria?.map((entry) => entry.usuario).sort()).toEqual(
      [users.sales!, users.noc!].sort(),
    );
  });
});
