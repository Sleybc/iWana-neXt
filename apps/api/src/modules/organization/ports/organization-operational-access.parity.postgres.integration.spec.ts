/**
 * ADR-120 ola 3, D-5(d) y SR3-05: el adaptador de Organización, ahora apoyado en el puerto de
 * lectura de access-control, decide igual que el adaptador anterior (copiado aquí como oráculo)
 * en los 9 casos del encargo, contra PostgreSQL real sobre un schema efímero con toda la cadena
 * de migraciones tenant. Sin PII: ids sintéticos y correos `.test`.
 */
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import {
  AccessProfile,
  AccessProfilePermission,
  dataSourceOptions,
  effectiveAccessProfileSql,
  OrganizationSite,
  OrganizationSiteAssignment,
  OrganizationSiteResponsibilityEntity,
  runInTenantSchema,
  User,
  UserAccessProfile,
} from '@iwana/db';
import {
  AccessPermissionKey,
  bogotaCivilDate,
  OrganizationSiteAssignmentType,
  OrganizationSiteResponsibility,
  UserRole,
  UserStatus,
} from '@iwana/shared';
import { hashEmail } from '../../../common/crypto/hash-email.util';
import type { Redis } from 'ioredis';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { PermissionInSiteReadAdapter } from '../../access-control/ports/permission-in-site-read.adapter';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { OrganizationOperationalAccessAdapter } from './organization-operational-access.adapter';

const describeWithDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;

const PII_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const SUPERVISE = AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE;

const EFFECTIVE_PROFILE_SQL = effectiveAccessProfileSql({
  profile: 'profile',
  assignment: 'assignment',
  userRole: '"user"."role"',
  asOf: ':today',
});

/** Oráculo: el adaptador de 5a93937f, con User/UserAccessProfile/AccessProfile en Organización. */
async function legacyCanSupervise(
  manager: EntityManager,
  input: { tenantId: string; userId: string; organizationSiteId: string },
): Promise<boolean> {
  const today = bogotaCivilDate();
  const result = await manager
    .createQueryBuilder(User, 'user')
    .innerJoin(
      UserAccessProfile,
      'assignment',
      `assignment.tenant_id = :tenantId AND assignment.user_id = "user"."id"`,
    )
    .innerJoin(
      AccessProfile,
      'profile',
      `profile.id = assignment.profile_id
       AND profile.tenant_id = :tenantId
       AND ${EFFECTIVE_PROFILE_SQL}
       AND (profile.scope_site_id IS NULL OR profile.scope_site_id = :siteId)`,
    )
    .innerJoin(
      AccessProfilePermission,
      'profilePermission',
      `profilePermission.profile_id = profile.id
       AND profilePermission.tenant_id = :tenantId
       AND profilePermission.permission_key = :supervisePermission`,
    )
    .innerJoin(
      OrganizationSite,
      'site',
      `site.id = :siteId AND site.tenant_id = :tenantId
       AND site.is_active = true AND site.deleted_at IS NULL`,
    )
    .leftJoin(
      OrganizationSiteAssignment,
      'siteAssignment',
      `siteAssignment.site_id = site.id AND siteAssignment.tenant_id = :tenantId
       AND siteAssignment.user_id = "user"."id"
       AND siteAssignment.assignment_type = :supervisorAssignment
       AND siteAssignment.is_active = true
       AND siteAssignment.valid_from <= :today
       AND (siteAssignment.valid_to IS NULL OR siteAssignment.valid_to >= :today)`,
    )
    .leftJoin(
      OrganizationSiteResponsibilityEntity,
      'siteResponsibility',
      `siteResponsibility.site_id = site.id AND siteResponsibility.tenant_id = :tenantId
       AND siteResponsibility.user_id = "user"."id"
       AND siteResponsibility.responsibility = :fieldOperationsResponsibility
       AND siteResponsibility.valid_from <= :today
       AND (siteResponsibility.valid_to IS NULL OR siteResponsibility.valid_to >= :today)`,
    )
    .where('user.id = :userId', { userId: input.userId })
    .andWhere('user.tenant_id = :tenantId', { tenantId: input.tenantId })
    .andWhere('user.status = :activeStatus', { activeStatus: UserStatus.ACTIVE })
    .andWhere('(siteAssignment.id IS NOT NULL OR siteResponsibility.id IS NOT NULL)')
    .setParameters({
      tenantId: input.tenantId,
      siteId: input.organizationSiteId,
      today,
      supervisePermission: SUPERVISE,
      supervisorAssignment: OrganizationSiteAssignmentType.SUPERVISOR,
      fieldOperationsResponsibility: OrganizationSiteResponsibility.FIELD_OPERATIONS,
    })
    .select('user.id', 'id')
    .getRawOne<{ id: string }>();
  return result?.id === input.userId;
}

describeWithDb(
  'Organización: supervisión de OT, adaptador nuevo = anterior (PostgreSQL real)',
  () => {
    const tenantId = randomUUID();
    const schemaName = ephemeralSchemaName('tenant_ola3_par_');
    const previousHashKey = process.env['PII_HASH_KEY'];
    const port = new PermissionInSiteReadAdapter();
    const adapter = new OrganizationOperationalAccessAdapter(port);
    let effective!: EffectivePermissionsService;
    let dataSource: DataSource;
    let siteA: string;
    let siteB: string;

    const sql = <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> =>
      runInTenantSchema(
        dataSource,
        schemaName,
        async (qr) => (await qr.query(text, params)) as T[],
      );
    const day = (offset: number): string => {
      const date = new Date(`${bogotaCivilDate()}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + offset);
      return date.toISOString().slice(0, 10);
    };

    beforeAll(async () => {
      process.env['PII_HASH_KEY'] = PII_KEY;
      dataSource = new DataSource({ ...dataSourceOptions, migrations: [], logging: false });
      await dataSource.initialize();
      // `computeForUserWithin` no usa la caché: un Redis vacío basta.
      effective = new EffectivePermissionsService(dataSource, {} as unknown as Redis);
      await dataSource.query(
        `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Paridad sintético', $2, $3, 'ACTIVE', 'paridad@example.invalid')`,
        [tenantId, `paridad-${tenantId.slice(0, 8)}`, schemaName],
      );
      await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
      const tenantDataSource = createTenantDataSource(dataSource, schemaName, 'paridad');
      await tenantDataSource.initialize();
      try {
        await applyTenantMigrationsInOrder(tenantDataSource);
      } finally {
        await tenantDataSource.destroy();
      }
      const sites = await sql<{ id: string }>(
        `INSERT INTO organization_sites (tenant_id, name, code, site_type)
       SELECT $1, 'Sede ' || n, 'P' || n || $2, 'OFFICE' FROM unnest(ARRAY['A','B']) AS n
       RETURNING id`,
        [tenantId, randomUUID().slice(0, 4)],
      );
      siteA = sites[0]!.id;
      siteB = sites[1]!.id;
    }, 120_000);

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

    interface Scenario {
      role?: UserRole;
      status?: UserStatus;
      profile?: {
        scopeSiteId?: 'A' | 'B';
        isActive?: boolean;
        deleted?: boolean;
        validFrom?: number;
        validTo?: number | null;
        keys?: string[];
      } | null;
      /** `A`: vigente en la sede A. `vencida` y `futura`: una asignación fuera de fecha. */
      site?: 'vigente' | 'vencida' | 'futura' | 'responsable' | 'ninguna';
    }

    async function seed(scenario: Scenario): Promise<string> {
      const id = randomUUID();
      const email = `par-${id}@example.test`;
      await sql(
        `INSERT INTO users (id, email, email_hmac, password_hash, role, status, tenant_id,
         mfa_enabled, mfa_required, is_operational_resource, password_reset_required,
         failed_login_attempts, email_verified)
       VALUES ($1, $2, $3, 'x', $4, $5, $6, false, false, false, false, 0, true)`,
        [
          id,
          email,
          hashEmail(email, Buffer.from(PII_KEY, 'hex')),
          scenario.role ?? UserRole.TECHNICIAN,
          scenario.status ?? UserStatus.ACTIVE,
          tenantId,
        ],
      );
      const profile = scenario.profile === undefined ? {} : scenario.profile;
      if (profile) {
        const [row] = await sql<{ id: string }>(
          `INSERT INTO access_profiles (tenant_id, name, is_system, is_active, scope_site_id, deleted_at)
         VALUES ($1, $2, false, $3, $4, $5) RETURNING id`,
          [
            tenantId,
            `Perfil ${id}`,
            profile.isActive ?? true,
            profile.scopeSiteId === 'A' ? siteA : profile.scopeSiteId === 'B' ? siteB : null,
            profile.deleted ? new Date() : null,
          ],
        );
        await sql(
          `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
         SELECT $1, $2, key FROM unnest($3::text[]) AS key`,
          [tenantId, row!.id, profile.keys ?? [SUPERVISE]],
        );
        await sql(
          `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, valid_from, valid_to, is_active)
         VALUES ($1, $2, $3, $4, $5, true)`,
          [
            tenantId,
            id,
            row!.id,
            day(profile.validFrom ?? 0),
            profile.validTo === undefined || profile.validTo === null ? null : day(profile.validTo),
          ],
        );
      }
      const site = scenario.site ?? 'vigente';
      if (site === 'responsable') {
        await sql(
          `INSERT INTO organization_site_responsibilities
           (tenant_id, site_id, user_id, responsibility, valid_from)
         VALUES ($1, $2, $3, $4, $5)`,
          [tenantId, siteA, id, OrganizationSiteResponsibility.FIELD_OPERATIONS, day(0)],
        );
      } else if (site !== 'ninguna') {
        await sql(
          `INSERT INTO organization_site_assignments
           (tenant_id, site_id, user_id, assignment_type, valid_from, valid_to)
         VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            tenantId,
            siteA,
            id,
            OrganizationSiteAssignmentType.SUPERVISOR,
            site === 'futura' ? day(3) : day(-10),
            site === 'vencida' ? day(-1) : null,
          ],
        );
      }
      return id;
    }

    const cases: Array<[string, Scenario, boolean]> = [
      ['perfil de empresa', { profile: {} }, true],
      ['perfil de la misma sede', { profile: { scopeSiteId: 'A' } }, true],
      ['perfil de otra sede', { profile: { scopeSiteId: 'B' } }, false],
      ['responsabilidad de operaciones de campo vigente', { site: 'responsable' }, true],
      ['asignación vencida', { site: 'vencida' }, false],
      ['asignación futura', { site: 'futura' }, false],
      ['asignación del perfil vencida', { profile: { validTo: -1 } }, false],
      ['perfil inactivo', { profile: { isActive: false } }, false],
      ['perfil borrado', { profile: { deleted: true } }, false],
      ['usuario INACTIVE', { status: UserStatus.INACTIVE }, false],
      ['categoría externa', { role: UserRole.SUBSCRIBER }, false],
      [
        'ADMIN sin «Administrador general» ni perfil',
        { role: UserRole.ADMIN, profile: null },
        false,
      ],
      ['ADMIN con perfil de supervisión', { role: UserRole.ADMIN }, true],
      ['perfil sin la clave', { profile: { keys: [AccessPermissionKey.SETTINGS_READ] } }, false],
      ['sin hecho de sede', { site: 'ninguna' }, false],
    ];

    it.each(cases)('%s', async (_name, scenario, expected) => {
      const userId = await seed(scenario);
      const input = { tenantId, userId, organizationSiteId: siteA };
      const [before, after] = await runInTenantSchema(dataSource, schemaName, async (qr) => [
        await legacyCanSupervise(qr.manager, input),
        await adapter.canSuperviseExecutionOrder(qr.manager, input),
      ]);
      expect(after).toBe(before);
      expect(after).toBe(expected);
    });

    it('«Administrador general» (ADMIN con la plantilla del sistema) decide igual', async () => {
      const userId = await seed({ role: UserRole.ADMIN, profile: null });
      const [template] = await sql<{ id: string }>(
        `SELECT id FROM access_profiles WHERE standard_template_role = 'ADMIN' AND is_system LIMIT 1`,
      );
      await sql(
        `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, valid_from, is_active)
       VALUES ($1, $2, $3, $4, true)`,
        [tenantId, userId, template!.id, day(0)],
      );
      const input = { tenantId, userId, organizationSiteId: siteA };
      const [before, after] = await runInTenantSchema(dataSource, schemaName, async (qr) => [
        await legacyCanSupervise(qr.manager, input),
        await adapter.canSuperviseExecutionOrder(qr.manager, input),
      ]);
      expect(after).toBe(before);
    });

    // SEC3-01 y B7-1: para quien no es ADMIN, el puerto decide igual que `computeForUserWithin`
    // con la sede; ADMIN queda fuera a propósito (el puerto es «solo por perfil»).
    describe('puerto frente a computeForUserWithin (no ADMIN)', () => {
      const NETWORK_READ = AccessPermissionKey.NETWORK_CATALOG_READ;
      const decide = async (userId: string): Promise<{ viaPort: boolean; viaCompute: boolean }> =>
        runInTenantSchema(dataSource, schemaName, async (qr) => ({
          viaPort: await port.holdsExecutionOrderSupervisionInSite(qr.manager, {
            tenantId,
            userId,
            siteId: siteA,
            asOf: bogotaCivilDate(),
          }),
          viaCompute: (
            await effective.computeForUserWithin(qr.manager, tenantId, userId, siteA)
          ).includes(SUPERVISE),
        }));

      it.each(cases.filter(([, scenario]) => scenario.role !== UserRole.ADMIN && !scenario.status))(
        '%s',
        async (_name, scenario) => {
          const userId = await seed({ ...scenario, site: 'vigente' });
          const { viaPort, viaCompute } = await decide(userId);
          expect(viaPort).toBe(viaCompute);
        },
      );

      it('una clave suspendida no cuenta ni en el puerto ni en el cálculo', async () => {
        const userId = await seed({ profile: { keys: [SUPERVISE, NETWORK_READ] } });
        expect(await decide(userId)).toEqual({ viaPort: true, viaCompute: true });
        await sql(
          `INSERT INTO access_permission_suspensions (tenant_id, user_id, permission_key)
         VALUES ($1, $2, $3)`,
          [tenantId, userId, SUPERVISE],
        );
        expect(await decide(userId)).toEqual({ viaPort: false, viaCompute: false });
      });

      it('suspender otra clave no afecta a la supervisión', async () => {
        const userId = await seed({ profile: { keys: [SUPERVISE, NETWORK_READ] } });
        await sql(
          `INSERT INTO access_permission_suspensions (tenant_id, user_id, permission_key)
         VALUES ($1, $2, $3)`,
          [tenantId, userId, NETWORK_READ],
        );
        expect(await decide(userId)).toEqual({ viaPort: true, viaCompute: true });
      });
    });

    it('una sede inactiva o borrada no autoriza a nadie', async () => {
      const userId = await seed({});
      await sql(`UPDATE organization_sites SET is_active = false WHERE id = $1`, [siteA]);
      try {
        const input = { tenantId, userId, organizationSiteId: siteA };
        const [before, after] = await runInTenantSchema(dataSource, schemaName, async (qr) => [
          await legacyCanSupervise(qr.manager, input),
          await adapter.canSuperviseExecutionOrder(qr.manager, input),
        ]);
        expect([before, after]).toEqual([false, false]);
      } finally {
        await sql(`UPDATE organization_sites SET is_active = true WHERE id = $1`, [siteA]);
      }
    });
  },
);
