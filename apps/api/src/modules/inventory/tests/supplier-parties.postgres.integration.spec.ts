/**
 * Proveedores con el puerto real de Parties contra PostgreSQL: búsqueda por nombre, ciudad y ficha.
 *
 * Ejecutar (la base debe ser desechable), desde apps/api:
 *   DB_NAME=test pnpm exec jest --config jest.integration.config.js --runInBand src/modules/inventory/tests/supplier-parties.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { SupplierProfile, TenantContext, dataSourceOptions, runInTenantSchema } from '@iwana/db';
import {
  DocumentTypeParty,
  PartyContactType,
  PartyRoleType,
  PartyType,
  SupplierProfileStatus,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { PartyReadAdapter } from '../../parties/adapters/party-read.adapter';
import { PartyWriteAdapter } from '../../parties/adapters/party-write.adapter';
import { PrivacyMarksAdapter } from '../../privacy/marks/privacy-marks.adapter';
import { SupplierPartyPortAdapter } from '../ports/supplier-party.port';
import { PurchasingPolicyService } from '../services/purchasing-policy.service';
import { PurchasingQueryService } from '../services/purchasing-query.service';
import { SupplierProfileService } from '../services/supplier-profile.service';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

const id = randomUUID();
const tenant = {
  tenantId: id,
  schemaName: ephemeralSchemaName('tenant_inv_suppliers_'),
  slug: `inv-suppliers-${id.slice(0, 8)}`,
};
const ADDRESS = 'Calle Sintética 1 # 2-3';
/** Clave sintética de la huella: la suite no depende del `.env`, que en CI no existe. */
const PII_KEY = '5a'.repeat(32);

(enabled ? describe : describe.skip)('proveedores y Parties (DB real)', () => {
  let dataSource: DataSource;
  let writer: PartyWriteAdapter;
  let suppliers: SupplierProfileService;
  let queries: PurchasingQueryService;
  let documentNumber = 900_000_000;
  const previousHashKey = process.env['PII_HASH_KEY'];

  const inSchema = <T>(fn: Parameters<typeof runInTenantSchema<T>>[2]) =>
    runInTenantSchema(dataSource, tenant.schemaName, fn);
  const run = <T>(fn: () => Promise<T>) => TenantContext.run(tenant as never, fn);
  const sql = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    (await inSchema((qr) => qr.query(text, params))) as T[];

  beforeAll(async () => {
    process.env['PII_HASH_KEY'] = PII_KEY;
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        SupplierProfile,
        `${__dirname}/../../parties/entities/*.entity.ts`,
        `${__dirname}/../../privacy/entities/party-privacy-mark.entity.ts`,
      ],
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Proveedores sintéticos', $2, $3, 'ACTIVE', 'proveedores@example.invalid')`,
      [id, tenant.slug, tenant.schemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${tenant.schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, tenant.schemaName, tenant.slug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    const config = new ConfigService();
    const marks = new PrivacyMarksAdapter(dataSource);
    writer = new PartyWriteAdapter(config, marks);
    const parties = new SupplierPartyPortAdapter(new PartyReadAdapter(dataSource, config, marks));
    suppliers = new SupplierProfileService(dataSource, writer, parties);
    queries = new PurchasingQueryService(dataSource, parties, new PurchasingPolicyService(), {
      listByContext: async () => [],
    } as never);
  }, 300_000);

  afterAll(async () => {
    if (previousHashKey === undefined) delete process.env['PII_HASH_KEY'];
    else process.env['PII_HASH_KEY'] = previousHashKey;
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [id]);
      await dataSource.destroy();
    }
  });

  const newParty = (
    displayName: string,
    options: { role?: PartyRoleType; city?: string; profile?: boolean } = {},
  ) =>
    run(() =>
      inSchema(async ({ manager }) => {
        const { partyId, partyRoleId } = await writer.ensurePartyWithRole(
          {
            partyType: PartyType.ORGANIZATION,
            documentType: DocumentTypeParty.NIT,
            documentNumber: String((documentNumber += 1)),
            displayName,
            ...(options.city ? { city: options.city } : {}),
            contacts: [{ type: PartyContactType.ADDRESS, value: ADDRESS }],
          },
          options.role ?? PartyRoleType.SUPPLIER,
          { manager },
        );
        if (options.profile) {
          await manager.insert(SupplierProfile, {
            tenantId: id,
            partyRefId: partyId,
            partyRoleId,
            supplierCode: `P-${documentNumber}`,
            status: SupplierProfileStatus.ACTIVE,
          });
        }
        return partyId;
      }),
    );

  it('la búsqueda por nombre encuentra a todos los proveedores, no solo a los 20 primeros (C10)', async () => {
    for (let index = 0; index < 25; index += 1) {
      await newParty(`Ferretería sintética ${index}`, { profile: true });
    }
    await newParty('Otro proveedor', { profile: true });

    const search = (page: number) =>
      run(() => suppliers.list({ search: 'ferretería', page, limit: 20 } as never));
    const [first, second] = [await search(1), await search(2)];

    expect([first.total, first.meta.total, first.data.length, second.data.length]).toEqual([
      25, 25, 20, 5,
    ]);
    expect(new Set([...first.data, ...second.data].map((row) => row.partyRefId)).size).toBe(25);
  });

  it('la ciudad es la del tercero y nunca su dirección (C15)', async () => {
    const withCity = await newParty('Con ciudad', { city: 'Tunja', profile: true });
    const withoutCity = await newParty('Sin ciudad', { profile: true });

    expect((await run(() => suppliers.get(withCity))).party!.city).toBe('Tunja');
    expect((await run(() => suppliers.get(withoutCity))).party!.city).toBeNull();
    const { data } = await run(() => suppliers.list({ search: 'ciudad' } as never));
    expect(data.map((row) => row.party!.city).sort()).toEqual(['Tunja', null].sort());
  });

  it('la ficha es solo de quien es o fue proveedor (C15)', async () => {
    const customer = await newParty('Cliente sintético', { role: PartyRoleType.CUSTOMER });
    const attempt = run(() => queries.getProviderSummary(customer));
    await expect(attempt).rejects.toBeInstanceOf(NotFoundException);
    await expect(attempt).rejects.toThrow('Proveedor no encontrado.');

    const former = await newParty('Proveedor retirado');
    await sql(`UPDATE party_role SET status = 'INACTIVE' WHERE party_id = $1`, [former]);
    expect(await run(() => queries.getProviderSummary(former))).toMatchObject({
      partyRefId: former,
      displayName: 'Proveedor retirado',
    });
  });
});
