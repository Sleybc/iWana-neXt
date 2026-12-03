/**
 * ADR-120 ola 3 (B2) contra PostgreSQL real, sin servicios:
 * - SR3-02: las plantillas de la base migrada (231) coinciden con la constante, y «Administrador
 *   general» trae las dos claves nuevas.
 * - SR3-01: el script `db:adr120:ola3-pending` lista cada par (usuario no ADMIN, ruta) que ganaría
 *   acceso al retirar el techo y sale con código 2. Corre sobre schemas efímeros mínimos.
 *
 * Sin PII: ids sintéticos, sin correos ni nombres.
 */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { dataSourceOptions } from '@iwana/db';
import { AccessPermissionKey } from '@iwana/shared';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES } from '../access-control.constants';

const describeWithDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;

const SCRIPT = join(__dirname, '../../../../../../scripts/db/adr120-ola3-pending-confirmation.mjs');
const TENANT_SCHEMA = /^tenant_[a-z][a-z0-9_]{0,54}$/u;

interface UserGain {
  usuario: string;
  categoria: string;
  rutas: string[];
}
interface TenantReport {
  pares: number;
  ganan_acceso: UserGain[];
  pares_latentes: number;
  latentes: UserGain[];
  d3_no_concedido: Array<{ perfil: string }>;
  d4_no_concedido: Array<{ perfil: string }>;
  d2_afectados: Array<{ perfil: string }>;
}

describeWithDb('ADR-120 ola 3 — claves y pendientes D7.4 (PostgreSQL real)', () => {
  let dataSource: DataSource;
  const created: Array<{ id: string; schema: string }> = [];

  beforeAll(async () => {
    dataSource = new DataSource({ ...dataSourceOptions, migrations: [], logging: false });
    await dataSource.initialize();
  }, 60_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      for (const tenant of created) {
        await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schema}" CASCADE`);
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenant.id]);
      }
    } finally {
      await dataSource.destroy();
    }
  });

  describe('SR3-02: plantillas de la base migrada = constante', () => {
    const slug = process.env['E2E_TENANT_SLUG'] ?? 'test';

    // Solo las claves de la ola: el resto de la plantilla de la base lo resincroniza `listProfiles`
    // desde la constante al abrir el centro de acceso, y puede ir por detrás en una base migrada.
    const OLA3_KEYS: readonly string[] = [
      AccessPermissionKey.INVENTORY_STOCK_ADJUST,
      AccessPermissionKey.BILLING_DASHBOARD_READ,
      AccessPermissionKey.ORGANIZATION_SITES_READ,
    ];

    it('cada plantilla estándar trae las claves de la ola que da la constante', async () => {
      const [tenant] = (await dataSource.query(
        `SELECT schema_name FROM public.tenants WHERE slug = $1`,
        [slug],
      )) as Array<{ schema_name: string }>;
      const schema = tenant?.schema_name ?? '';
      expect(schema).toMatch(TENANT_SCHEMA);
      const rows = (await dataSource.query(
        `SELECT p.standard_template_role AS role,
                array_agg(app.permission_key ORDER BY app.permission_key) AS keys
           FROM "${schema}".access_profiles p
           JOIN "${schema}".access_profile_permissions app ON app.profile_id = p.id
          WHERE p.is_system AND p.standard_template_role IS NOT NULL
            AND app.permission_key = ANY($1::text[])
          GROUP BY p.standard_template_role`,
        [OLA3_KEYS],
      )) as Array<{ role: string; keys: string[] }>;
      const inDatabase = Object.fromEntries(rows.map((row) => [row.role, row.keys]));
      const inConstant = Object.fromEntries(
        MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.map((template) => [
          template.baseRoleConstraint,
          template.permissionKeys.filter((key) => OLA3_KEYS.includes(key)).sort(),
        ]).filter(([, keys]) => (keys as string[]).length > 0),
      );
      expect(inDatabase).toEqual(inConstant);
      // SR3-02: la plantilla de ADMIN las trae todas.
      expect(inDatabase['ADMIN']).toEqual([...OLA3_KEYS].sort());
    });

    it('«Administrador general» trae las dos claves nuevas y el catálogo las da de alta', async () => {
      const [tenant] = (await dataSource.query(
        `SELECT schema_name FROM public.tenants WHERE slug = $1`,
        [slug],
      )) as Array<{ schema_name: string }>;
      const schema = tenant?.schema_name ?? '';
      expect(schema).toMatch(TENANT_SCHEMA);
      const admin = (await dataSource.query(
        `SELECT app.permission_key FROM "${schema}".access_profiles p
           JOIN "${schema}".access_profile_permissions app ON app.profile_id = p.id
          WHERE p.standard_template_role = 'ADMIN' AND p.is_system
            AND app.permission_key = ANY($1::text[])`,
        [[AccessPermissionKey.INVENTORY_STOCK_ADJUST, AccessPermissionKey.BILLING_DASHBOARD_READ]],
      )) as Array<{ permission_key: string }>;
      expect(admin.map((row) => row.permission_key).sort()).toEqual([
        'billing.dashboard.read',
        'inventory.stock.adjust',
      ]);
      const catalog = (await dataSource.query(
        `SELECT availability, personal_data FROM "${schema}".access_permission_catalog
          WHERE permission_key = ANY($1::text[])`,
        [[AccessPermissionKey.INVENTORY_STOCK_ADJUST, AccessPermissionKey.BILLING_DASHBOARD_READ]],
      )) as Array<{ availability: string; personal_data: boolean }>;
      expect(catalog.length).toBeGreaterThan(0);
      expect(
        catalog.every((row) => row.availability === 'ASSIGNABLE' && row.personal_data === false),
      ).toBe(true);
    });
  });

  describe('SR3-01: db:adr120:ola3-pending', () => {
    /** Tenant sintético con solo las tablas que lee el script. */
    async function provision(): Promise<{ slug: string; schema: string }> {
      const id = randomUUID();
      const schema = ephemeralSchemaName('tenant_ola3_pending_');
      const slug = `ola3-${id.slice(0, 8)}`;
      await dataSource.query(
        `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
         VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
        [id, 'ADR-120 ola 3 sintético', slug, schema, 'ola3@example.invalid'],
      );
      created.push({ id, schema });
      await dataSource.query(`CREATE SCHEMA "${schema}"`);
      await dataSource.query(`
        CREATE TABLE "${schema}".users (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), role varchar(30) NOT NULL,
          status varchar(30) NOT NULL DEFAULT 'ACTIVE', deleted_at timestamptz
        );
        CREATE TABLE "${schema}".access_profiles (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), base_role_constraint varchar(30),
          standard_template_role varchar(30), is_system boolean NOT NULL DEFAULT false,
          is_active boolean NOT NULL DEFAULT true, deleted_at timestamptz
        );
        CREATE TABLE "${schema}".access_profile_permissions (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), profile_id uuid NOT NULL,
          permission_key varchar(120) NOT NULL
        );
        CREATE TABLE "${schema}".user_access_profiles (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
          profile_id uuid NOT NULL, is_active boolean NOT NULL DEFAULT true,
          valid_from date NOT NULL DEFAULT '2020-01-01', valid_to date
        )
      `);
      return { slug, schema };
    }

    async function seedUser(
      schema: string,
      role: string,
      profile: {
        keys: string[];
        template?: string;
        base?: string | null;
        validTo?: string;
        validFrom?: string;
        status?: string;
      },
    ): Promise<string> {
      const [profileRow] = (await dataSource.query(
        `INSERT INTO "${schema}".access_profiles (base_role_constraint, standard_template_role, is_system)
         VALUES ($1, $2, $3) RETURNING id`,
        [profile.base ?? null, profile.template ?? null, profile.template !== undefined],
      )) as Array<{ id: string }>;
      await dataSource.query(
        `INSERT INTO "${schema}".access_profile_permissions (profile_id, permission_key)
         SELECT $1, key FROM unnest($2::text[]) AS key`,
        [profileRow!.id, profile.keys],
      );
      const [userRow] = (await dataSource.query(
        `INSERT INTO "${schema}".users (role, status) VALUES ($1, $2) RETURNING id`,
        [role, profile.status ?? 'ACTIVE'],
      )) as Array<{ id: string }>;
      await dataSource.query(
        `INSERT INTO "${schema}".user_access_profiles (user_id, profile_id, valid_from, valid_to)
         VALUES ($1, $2, COALESCE($3::date, '2020-01-01'), $4)`,
        [userRow!.id, profileRow!.id, profile.validFrom ?? null, profile.validTo ?? null],
      );
      return userRow!.id;
    }

    function runScript(slug: string): { status: number | null; report: TenantReport } {
      const result = spawnSync(process.execPath, [SCRIPT, '--tenant', slug], {
        env: { ...process.env, DB_NAME: process.env['DB_NAME'] },
        encoding: 'utf8',
      });
      const line = result.stdout.split('\n').find((candidate) => candidate.includes('"schema"'));
      return { status: result.status, report: JSON.parse(line ?? '{}') as TenantReport };
    }

    const adminTemplateKeys = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find(
      (template) => template.baseRoleConstraint === 'ADMIN',
    )!.permissionKeys;
    const gainOf = (report: TenantReport, userId: string): UserGain | undefined =>
      report.ganan_acceso.find((gain) => gain.usuario === userId);

    it('un perfil propio de TECHNICIAN con billing.invoices.read aparece y el script sale con 2', async () => {
      const { slug, schema } = await provision();
      const technician = await seedUser(schema, 'TECHNICIAN', {
        keys: ['billing.invoices.read'],
        base: 'TECHNICIAN',
      });

      const { status, report } = runScript(slug);

      expect(status).toBe(2);
      const gain = gainOf(report, technician);
      expect(gain?.categoria).toBe('TECHNICIAN');
      expect(gain?.rutas).toContain('GET /billing/documents');
      expect(gain?.rutas).toContain('search:invoice');
      // Solo las rutas cuya clave tiene: ninguna de pagos ni de inventario.
      expect(gain?.rutas.some((route) => route.includes('payments'))).toBe(false);
      expect(gain?.rutas).not.toContain('search:equipment');
    });

    it('un NOC con «Administrador general» aparece con billing.policy.manage e inventory.stock.adjust', async () => {
      const { slug, schema } = await provision();
      const noc = await seedUser(schema, 'NOC', {
        keys: [...adminTemplateKeys],
        template: 'ADMIN',
        base: 'ADMIN',
      });

      const { status, report } = runScript(slug);

      expect(status).toBe(2);
      const rutas = gainOf(report, noc)?.rutas ?? [];
      expect(rutas).toContain('PUT /billing/policy');
      expect(rutas).toContain('POST /inventory/adjustments');
      expect(rutas).toContain('GET /billing/dashboard/summary');
      // El techo de NOC ya incluía el resto de inventario y compras: no son casos.
      expect(rutas).not.toContain('GET /inventory/items');
    });

    it('un NOC con organization.hours.manage propio aparece solo en las escrituras de horarios', async () => {
      const { slug, schema } = await provision();
      const noc = await seedUser(schema, 'NOC', {
        keys: ['organization.hours.manage'],
        base: 'NOC',
      });

      const { status, report } = runScript(slug);

      expect(status).toBe(2);
      const rutas = gainOf(report, noc)?.rutas ?? [];
      expect(rutas.length).toBeGreaterThan(0);
      // Los dos GET de horarios ya admitían a NOC; las escrituras tenían techo ADMIN.
      expect(rutas).not.toContain('GET /organization/business-hours/company');
      expect(rutas).not.toContain('GET /organization/business-hours/exceptions');
      expect(rutas.every((route) => route.includes('business-hours'))).toBe(true);
      expect(rutas.every((route) => !route.startsWith('GET '))).toBe(true);
    });

    it('SEC3-03: una asignación con inicio futuro o un usuario que no está ACTIVE ni INACTIVE van a latentes y salen con 2', async () => {
      const { slug, schema } = await provision();
      const future = await seedUser(schema, 'TECHNICIAN', {
        keys: ['billing.invoices.read'],
        base: 'TECHNICIAN',
        validFrom: '2999-01-01',
      });
      const pending = await seedUser(schema, 'TECHNICIAN', {
        keys: ['billing.invoices.read'],
        base: 'TECHNICIAN',
        status: 'PENDING_VERIFICATION',
      });
      const inactive = await seedUser(schema, 'TECHNICIAN', {
        keys: ['billing.invoices.read'],
        base: 'TECHNICIAN',
        status: 'INACTIVE',
      });

      const { status, report } = runScript(slug);

      expect(status).toBe(2);
      expect(report.pares).toBe(0);
      expect(report.latentes.map((gain) => gain.usuario).sort()).toEqual([future, pending].sort());
      expect(report.latentes.map((gain) => gain.usuario)).not.toContain(inactive);
      expect(report.pares_latentes).toBeGreaterThan(0);
    });

    it('SEC3-02: una clave suspendida por la 231 no cuenta como acceso ganado', async () => {
      const { slug, schema } = await provision();
      const tenant = randomUUID();
      const technician = await seedUser(schema, 'TECHNICIAN', {
        keys: ['billing.invoices.read'],
        base: 'TECHNICIAN',
      });
      await dataSource.query(`
        ALTER TABLE "${schema}".users ADD COLUMN tenant_id uuid;
        CREATE TABLE "${schema}".access_permission_suspensions (
          tenant_id uuid NOT NULL, user_id uuid NOT NULL, permission_key varchar(120) NOT NULL
        )
      `);
      await dataSource.query(`UPDATE "${schema}".users SET tenant_id = $1 WHERE id = $2`, [
        tenant,
        technician,
      ]);

      expect(gainOf(runScript(slug).report, technician)).toBeDefined();

      await dataSource.query(
        `INSERT INTO "${schema}".access_permission_suspensions (tenant_id, user_id, permission_key)
         VALUES ($1, $2, 'billing.invoices.read')`,
        [tenant, technician],
      );
      const { status, report } = runScript(slug);
      expect(gainOf(report, technician)).toBeUndefined();
      expect(status).toBe(0);
    });

    it('sin casos sale con 0: plantillas dentro del techo, ADMIN, asignación vencida y usuario inactivo', async () => {
      const { slug, schema } = await provision();
      await seedUser(schema, 'SALES', {
        keys: ['billing.invoices.read', 'billing.payments.read', 'billing.dashboard.read'],
        template: 'SALES',
        base: 'SALES',
      });
      await seedUser(schema, 'ADMIN', {
        keys: [...adminTemplateKeys],
        template: 'ADMIN',
        base: 'ADMIN',
      });
      await seedUser(schema, 'TECHNICIAN', {
        keys: ['billing.invoices.read'],
        base: 'TECHNICIAN',
        validTo: '2020-12-31',
      });
      await seedUser(schema, 'TECHNICIAN', {
        keys: ['billing.invoices.read'],
        base: 'TECHNICIAN',
        status: 'INACTIVE',
      });

      const { status, report } = runScript(slug);

      expect(report.pares).toBe(0);
      expect(status).toBe(0);
    });

    it('lista lo que la 231 no concede y los perfiles afectados por D-2', async () => {
      const { slug, schema } = await provision();
      // Mezcla de {SALES, ACCOUNTANT} con otra categoría: sin dashboard.read, pierde el resumen.
      const [mixed] = (await dataSource.query(
        `INSERT INTO "${schema}".access_profiles (base_role_constraint) VALUES (NULL) RETURNING id`,
      )) as Array<{ id: string }>;
      await dataSource.query(
        `INSERT INTO "${schema}".access_profile_permissions (profile_id, permission_key)
         SELECT $1, key FROM unnest($2::text[]) AS key`,
        [
          mixed!.id,
          ['billing.invoices.read', 'billing.payments.read', 'inventory.purchasing.read'],
        ],
      );
      for (const role of ['SALES', 'SUPPORT']) {
        const [user] = (await dataSource.query(
          `INSERT INTO "${schema}".users (role) VALUES ($1) RETURNING id`,
          [role],
        )) as Array<{ id: string }>;
        await dataSource.query(
          `INSERT INTO "${schema}".user_access_profiles (user_id, profile_id) VALUES ($1, $2)`,
          [user!.id, mixed!.id],
        );
      }

      const { status, report } = runScript(slug);

      expect(status).toBe(2);
      expect(report.d3_no_concedido.map((item) => item.perfil)).toEqual([mixed!.id]);
      expect(report.d2_afectados.map((item) => item.perfil)).toEqual([mixed!.id]);
      expect(report.d4_no_concedido).toEqual([]);
    });

    it('un perfil con organization.sites.read, sin asignados y sin categoría aparece en D-4', async () => {
      const { slug, schema } = await provision();
      const [orphan] = (await dataSource.query(
        `INSERT INTO "${schema}".access_profiles (base_role_constraint) VALUES (NULL) RETURNING id`,
      )) as Array<{ id: string }>;
      await dataSource.query(
        `INSERT INTO "${schema}".access_profile_permissions (profile_id, permission_key)
         VALUES ($1, 'organization.sites.read')`,
        [orphan!.id],
      );

      const { status, report } = runScript(slug);

      expect(status).toBe(2);
      expect(report.d4_no_concedido.map((item) => item.perfil)).toEqual([orphan!.id]);
    });
  });
});
