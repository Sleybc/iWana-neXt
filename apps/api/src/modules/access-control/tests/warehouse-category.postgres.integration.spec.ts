/**
 * Categoría «Compras y almacén» (WAREHOUSE) sobre un schema tenant con la cadena completa: el alta
 * y el cambio de categoría encuentran la plantilla sin que nadie haya abierto la pantalla de
 * Accesos, y dan exactamente sus claves.
 *
 * Sin PII: correos `.invalid` e ids sintéticos.
 */
import { randomUUID } from 'node:crypto';
import { AppDataSource, runInTenantSchema } from '@iwana/db';
import { AccessPermissionKey, isAdminOnlyPermissionKey, UserRole } from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { AccessControlService } from '../access-control.service';
import { EffectivePermissionsService } from '../services/effective-permissions.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const schemaName = ephemeralSchemaName('tenant_warehouse_role_');

const EXPECTED = [
  AccessPermissionKey.COMMERCIAL_CATALOG_READ,
  AccessPermissionKey.INVENTORY_COSTS_READ,
  AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE,
  AccessPermissionKey.INVENTORY_PURCHASING_MANAGE,
  AccessPermissionKey.INVENTORY_PURCHASING_READ,
  AccessPermissionKey.INVENTORY_STOCK_MANAGE,
  AccessPermissionKey.INVENTORY_STOCK_READ,
  AccessPermissionKey.USERS_READ,
];

describeWithDb('Categoría WAREHOUSE (PostgreSQL real)', () => {
  const effective = new EffectivePermissionsService(AppDataSource, {} as never);
  const service = new AccessControlService(
    AppDataSource,
    {} as never,
    {} as never,
    effective,
    {} as never,
  );
  let tenantId: string;
  let createdSchema = false;
  let createdTenant = false;
  let initializedDataSource = false;
  let tenantDataSource: ReturnType<typeof createTenantDataSource>;

  async function addUser(role: UserRole): Promise<string> {
    const marker = randomUUID();
    const rows = (await tenantDataSource.query(
      `INSERT INTO "${schemaName}".users (tenant_id, email, email_hmac, password_hash, role, status)
       VALUES ($1, $2, $3, 'x', $4, 'ACTIVE') RETURNING id`,
      [tenantId, `${marker}@example.invalid`, marker, role],
    )) as Array<{ id: string }>;
    return rows[0]!.id;
  }

  const inTenant = <T>(work: Parameters<typeof runInTenantSchema<T>>[2]) =>
    runInTenantSchema(AppDataSource, schemaName, work);

  beforeAll(async () => {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
      initializedDataSource = true;
    }
    tenantId = randomUUID();
    await AppDataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Almacén sintético', $2, $3, 'ACTIVE', 'warehouse@example.invalid')`,
      [tenantId, `warehouse-${tenantId.slice(0, 8)}`, schemaName],
    );
    createdTenant = true;
    await AppDataSource.query(`CREATE SCHEMA "${schemaName}"`);
    createdSchema = true;
    tenantDataSource = createTenantDataSource(AppDataSource, schemaName, `warehouse-${schemaName}`);
    await tenantDataSource.initialize();
    await applyTenantMigrationsInOrder(tenantDataSource);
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

  const keysOf = (userId: string) =>
    inTenant((qr) => effective.computeForUserWithin(qr.manager, tenantId, userId));

  it('el alta asigna la plantilla y los permisos efectivos son exactamente los suyos', async () => {
    const userId = await addUser(UserRole.WAREHOUSE);
    const templateId = await inTenant((qr) =>
      service.assignStandardTemplateWithin(qr.manager, tenantId, userId, UserRole.WAREHOUSE),
    );

    expect(templateId).not.toBeNull();
    const keys = await keysOf(userId);
    expect(keys).toEqual(EXPECTED);
    expect(keys.filter((key) => isAdminOnlyPermissionKey(key))).toEqual([]);
  });

  it('el cambio de categoría sustituye la plantilla y levanta las suspensiones que admite', async () => {
    const userId = await addUser(UserRole.SUPPORT);
    await inTenant(async (qr) => {
      await service.assignStandardTemplateWithin(qr.manager, tenantId, userId, UserRole.SUPPORT);
      await qr.manager.query(
        `INSERT INTO access_permission_suspensions (tenant_id, user_id, permission_key)
         SELECT $1, $2, unnest($3::text[])`,
        [tenantId, userId, EXPECTED],
      );
    });

    await inTenant(async (qr) => {
      await qr.manager.query(`UPDATE users SET role = $2 WHERE id = $1`, [
        userId,
        UserRole.WAREHOUSE,
      ]);
      await service.replaceStandardTemplateWithin(
        qr.manager,
        tenantId,
        userId,
        UserRole.SUPPORT,
        UserRole.WAREHOUSE,
      );
    });

    expect(await keysOf(userId)).toEqual(EXPECTED);
  });
});
