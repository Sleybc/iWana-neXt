import { randomUUID } from 'node:crypto';
import { AppDataSource, runInTenantSchema } from '@iwana/db';
import { UserRole, UserStatus } from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { AccessEscalationService } from './access-escalation.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const schemaName = ephemeralSchemaName('tenant_escalation_site_');

describeWithDb('AccessEscalationService.assertInternalActiveUsers (PostgreSQL, B-16)', () => {
  const service = new AccessEscalationService({} as never);
  const ids: Record<string, string> = {};
  let tenantId: string;
  let createdSchema = false;
  let createdTenant = false;
  let initializedDataSource = false;
  let tenantDataSource: ReturnType<typeof createTenantDataSource>;

  async function addUser(key: string, role: UserRole, status: UserStatus, deleted = false) {
    const rows = (await tenantDataSource.query(
      `INSERT INTO "${schemaName}".users (tenant_id, email, email_hmac, password_hash, role, status, deleted_at)
       VALUES ($1, $2, $3, 'x', $4, $5, CASE WHEN $6::boolean THEN now() END) RETURNING id`,
      [tenantId, `${key}@example.invalid`, `hmac-${key}`, role, status, deleted],
    )) as Array<{ id: string }>;
    ids[key] = rows[0]!.id;
  }

  beforeAll(async () => {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
      initializedDataSource = true;
    }
    tenantId = randomUUID();
    await AppDataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Escalada sede sintético', $2, $3, 'ACTIVE', 'escalation-site@example.invalid')`,
      [tenantId, `escalation-site-${tenantId.slice(0, 8)}`, schemaName],
    );
    createdTenant = true;
    await AppDataSource.query(`CREATE SCHEMA "${schemaName}"`);
    createdSchema = true;
    tenantDataSource = createTenantDataSource(
      AppDataSource,
      schemaName,
      `escalation-${schemaName}`,
    );
    await tenantDataSource.initialize();
    await applyTenantMigrationsInOrder(tenantDataSource);
    await addUser('support', UserRole.SUPPORT, UserStatus.ACTIVE);
    await addUser('admin', UserRole.ADMIN, UserStatus.ACTIVE);
    await addUser('inactive', UserRole.SUPPORT, UserStatus.INACTIVE);
    await addUser('subscriber', UserRole.SUBSCRIBER, UserStatus.ACTIVE);
    await addUser('deleted', UserRole.SUPPORT, UserStatus.ACTIVE, true);
  }, 120_000);

  afterAll(async () => {
    if (tenantDataSource?.isInitialized) await tenantDataSource.destroy();
    if (createdSchema && AppDataSource.isInitialized) {
      await AppDataSource.query(`DROP SCHEMA "${schemaName}" CASCADE`);
    }
    if (createdTenant && AppDataSource.isInitialized) {
      await AppDataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    }
    if (initializedDataSource && AppDataSource.isInitialized) await AppDataSource.destroy();
  }, 30_000);

  const check = (keys: string[], tenant = tenantId) =>
    runInTenantSchema(AppDataSource, schemaName, (qr) =>
      service.assertInternalActiveUsers(
        qr.manager,
        tenant,
        keys.map((key) => ids[key] ?? key),
      ),
    );

  it('acepta a internos activos, incluido el ADMIN', async () => {
    await expect(check(['support', 'admin'])).resolves.toBeUndefined();
  });

  it.each(['inactive', 'subscriber', 'deleted'])('rechaza al usuario %s', async (key) => {
    await expect(check(['support', key])).rejects.toMatchObject({
      response: { code: 'SITE_ASSIGNEE_NOT_ELIGIBLE' },
    });
  });

  it('rechaza un id que no existe y a un usuario de otro tenant', async () => {
    await expect(check([randomUUID()])).rejects.toMatchObject({ status: 400 });
    await expect(check(['support'], randomUUID())).rejects.toMatchObject({ status: 400 });
  });
});
