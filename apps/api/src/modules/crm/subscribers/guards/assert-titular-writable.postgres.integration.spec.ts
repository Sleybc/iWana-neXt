import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { resolveMigrationDbCredentials, runInTenantSchema } from '@iwana/db';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../../packages/database/test/ephemeral-schema';
import type { TitularWriteReference } from '../../ports/titular-write-reference';
import { assertTitularWritable } from './assert-titular-writable';

/**
 * El guard de escritura compara el id de la referencia con las filas del CRM: las referencias de
 * otros módulos son texto libre (mayúsculas, espacios, UUID sin guiones) y no deben saltar el
 * bloqueo de un titular anonimizado. PostgreSQL real, schema efímero, sin datos personales.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const databaseName = process.env['DB_NAME'] ?? '';
if (dbAvailable && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(databaseName)) {
  throw new Error('Guard de titular: DB_NAME debe ser test o iwana_it_*.');
}

const schemaName = ephemeralSchemaName('tenant_titular_guard_');
const q = `"${schemaName}"`;
const tenantId = randomUUID();
const adminId = randomUUID();
const ids = {
  liveSubscriber: randomUUID(),
  anonSubscriber: randomUUID(),
  liveContract: randomUUID(),
  anonContract: randomUUID(),
  liveExpediente: randomUUID(),
  anonExpediente: randomUUID(),
};

/** Formas en que otro módulo puede haber guardado la misma referencia. */
const variants = (id: string): Array<[string, string]> => [
  ['canónico', id],
  ['mayúsculas', id.toUpperCase()],
  ['con espacios', ` ${id} `],
  ['sin guiones', id.replaceAll('-', '')],
  ['sin guiones, mayúsculas y con salto de línea', `${id.replaceAll('-', '').toUpperCase()}\n`],
];

describeWithDb('assertTitularWritable — referencias sin normalizar (PostgreSQL real)', () => {
  let dataSource: DataSource;

  const guard = (references: TitularWriteReference[]) =>
    runInTenantSchema(dataSource, schemaName, (qr) => assertTitularWritable(references, qr));

  async function insertSubscriber(id: string, anonymized: boolean): Promise<void> {
    await dataSource.query(
      `INSERT INTO ${q}.subscribers (
         id, tenant_id, person_type, customer_segment, document_type, document_number_encrypted,
         first_name, last_name, stratum, vat_treatment, tax_regime, address, created_by, status,
         vat_responsibility, rut_responsibilities, activated_at, anonymized_at, anonymized_request_id
       ) VALUES ($1, $2, 'NATURAL', 'RESIDENTIAL', 'CC', $3, 'Titular', 'Sintético', 2,
         'EXCLUDED', 'SIMPLIFIED', 'Dirección sintética', $4, 'ACTIVE', 'RESPONSABLE',
         ARRAY['O-13']::text[], now(), $5, $6)`,
      [
        id,
        tenantId,
        anonymized ? null : 'cifrado-sintetico',
        adminId,
        anonymized ? new Date() : null,
        anonymized ? randomUUID() : null,
      ],
    );
  }

  async function insertContract(id: string, subscriberId: string): Promise<void> {
    await dataSource.query(
      `INSERT INTO ${q}.contracts (
         id, tenant_id, subscriber_id, plan_id, plan_snapshot_json, status, alias,
         installation_address, installation_city, start_date, created_at
       ) VALUES ($1, $2, $3, $4, '{"name":"Plan sintético"}'::jsonb, 'ACTIVE', 'Sede sintética',
         'Calle sintética 1', 'Municipio Uno', CURRENT_DATE, now())`,
      [id, tenantId, subscriberId, randomUUID()],
    );
  }

  beforeAll(async () => {
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? '127.0.0.1',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5432', 10),
      username: credentials.username,
      password: credentials.password,
      database: databaseName,
      entities: [],
      migrations: [],
      synchronize: false,
      logging: false,
      extra: { max: 3, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Guard de titular sintético', $2, $3, 'ACTIVE', 'guard-titular@example.invalid')`,
      [tenantId, `guard-titular-${tenantId.slice(0, 8)}`, schemaName],
    );
    await dataSource.query(`CREATE SCHEMA ${q}`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, 'guard-titular');
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    await insertSubscriber(ids.liveSubscriber, false);
    await insertSubscriber(ids.anonSubscriber, true);
    await insertContract(ids.liveContract, ids.liveSubscriber);
    await insertContract(ids.anonContract, ids.anonSubscriber);
    await dataSource.query(
      `INSERT INTO ${q}.expediente_records (id, tenant_id, full_name, created_by, anonymized_at, anonymized_request_id)
       VALUES ($1, $3, 'Prospecto Sintético Vivo', $4, NULL, NULL),
              ($2, $3, 'Prospecto Sintético Suprimido', $4, now(), $5)`,
      [ids.liveExpediente, ids.anonExpediente, tenantId, adminId, randomUUID()],
    );
  }, 180_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      try {
        await dataSource.query(`DROP SCHEMA IF EXISTS ${q} CASCADE`);
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      } finally {
        await dataSource.destroy();
      }
    }
  });

  describe.each([
    ['SUBSCRIBER', () => ids.anonSubscriber, () => ids.liveSubscriber],
    ['CONTRACT', () => ids.anonContract, () => ids.liveContract],
    ['EXPEDIENTE', () => ids.anonExpediente, () => ids.liveExpediente],
  ] as const)('%s', (type, anonymized, live) => {
    it.each(variants(randomUUID()).map(([name], index) => [name, index] as const))(
      'titular anonimizado con la referencia %s: 409 PRIVACY_TITULAR_ANONYMIZED',
      async (_name, index) => {
        const id = variants(anonymized())[index]![1];
        await expect(guard([{ type, id }])).rejects.toMatchObject({
          response: { code: 'PRIVACY_TITULAR_ANONYMIZED' },
        });
      },
    );

    it.each(variants(randomUUID()).map(([name], index) => [name, index] as const))(
      'titular no anonimizado con la referencia %s: se puede escribir',
      async (_name, index) => {
        const id = variants(live())[index]![1];
        await expect(guard([{ type, id }])).resolves.toBeUndefined();
      },
    );
  });

  it('una referencia externa que no es UUID no bloquea ni falla', async () => {
    await expect(
      guard([
        { type: 'SUBSCRIBER', id: 'CRM-EXTERNO-1' },
        { type: 'CONTRACT', id: '' },
      ]),
    ).resolves.toBeUndefined();
  });

  it('un titular anonimizado entre varias referencias bloquea el conjunto', async () => {
    await expect(
      guard([
        { type: 'SUBSCRIBER', id: ids.liveSubscriber.toUpperCase() },
        { type: 'EXPEDIENTE', id: ` ${ids.anonExpediente.replaceAll('-', '')}` },
      ]),
    ).rejects.toMatchObject({ response: { code: 'PRIVACY_TITULAR_ANONYMIZED' } });
  });
});
