import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';
import { resolveMigrationDbCredentials } from '../../db-credentials';
import { TENANT_MIGRATIONS } from './runner';
import { SubscriberStratumOptionalNonResidential2400000000240 } from './240_subscriber_stratum_optional_non_residential';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const enabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describePg = enabled ? describe : describe.skip;
if (enabled && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(process.env['DB_NAME'] ?? '')) {
  throw new Error('La integración 240 requiere una base de pruebas aprobada.');
}
jest.setTimeout(900_000);

const CONSTRAINT = 'chk_subscriber_person_fields';

describePg('240 — estrato opcional con uso no residencial contra PostgreSQL real', () => {
  const schema = ephemeralSchemaName('tenant_it240_');
  const tenantId = randomUUID();
  const migration = new SubscriberStratumOptionalNonResidential2400000000240();
  let ds: DataSource;
  let qr: QueryRunner;

  async function insertNatural(
    segment: string,
    stratum: number | null,
    anonymized = false,
  ): Promise<void> {
    await qr.query(
      `INSERT INTO subscribers (id,tenant_id,person_type,customer_segment,
        document_type,document_number_encrypted,first_name,last_name,stratum,
        email_encrypted,phone_encrypted,vat_treatment,tax_regime,address,created_by,
        anonymized_at,anonymized_request_id)
      VALUES ($1,$2,'NATURAL',$3::customer_segment_enum,'CC',$4,'Fixture','C240',$5,
        'synthetic','synthetic','STANDARD','SIMPLIFIED','Sintética',$6,$7,$8)`,
      [
        randomUUID(),
        tenantId,
        segment,
        anonymized ? null : 'synthetic',
        stratum,
        randomUUID(),
        anonymized ? new Date('2026-11-01T00:00:00Z') : null,
        anonymized ? randomUUID() : null,
      ],
    );
  }

  async function definition(): Promise<string> {
    const rows: Array<{ definition: string }> = await qr.query(
      `SELECT pg_get_constraintdef(c.oid) AS definition
         FROM pg_constraint c
         JOIN pg_class t ON t.oid = c.conrelid
         JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE c.conname = $1 AND t.relname = 'subscribers' AND n.nspname = $2`,
      [CONSTRAINT, schema],
    );
    return rows[0]?.definition ?? '';
  }

  async function fingerprint(): Promise<string> {
    const rows: Array<{ value: string }> = await qr.query(
      `SELECT md5(COALESCE(string_agg(s::text, '|' ORDER BY s.id), '')) AS value FROM subscribers s`,
    );
    return rows[0]?.value ?? '';
  }

  const expectCheckViolation = (action: Promise<unknown>) =>
    expect(action).rejects.toMatchObject({
      driverError: { code: '23514', constraint: CONSTRAINT },
    });

  beforeAll(async () => {
    ds = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? 'localhost',
      port: Number(process.env['DB_PORT'] ?? 5432),
      ...resolveMigrationDbCredentials(),
      database: process.env['DB_NAME'] ?? 'test',
      synchronize: false,
      logging: false,
    });
    await ds.initialize();
    qr = ds.createQueryRunner();
    await qr.query(`CREATE SCHEMA "${schema}"`);
    await qr.query(
      `INSERT INTO public.tenants (id,name,slug,schema_name,contact_email,status)
      VALUES ($1,'Fixture 240',$2,$2,'c240@invalid.example','INACTIVE')`,
      [tenantId, schema],
    );
    await qr.query(`SET search_path TO "${schema}", public`);
    const last = TENANT_MIGRATIONS.findIndex(
      (Migration) => new Migration().name === migration.name,
    );
    expect(last).toBeGreaterThan(0);
    for (const Migration of TENANT_MIGRATIONS.slice(0, last)) {
      await new Migration().up(qr);
    }
  });

  afterAll(async () => {
    if (qr && !qr.isReleased) await qr.release();
    if (ds?.isInitialized) {
      await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await ds.query('DELETE FROM public.tenants WHERE id=$1', [tenantId]);
      await ds.destroy();
    }
  });

  it('up → down → up: el comercial entra sin estrato y el residencial sigue exigiéndolo', async () => {
    const original = await definition();
    await insertNatural('RESIDENTIAL', 3);
    await expectCheckViolation(insertNatural('SOHO', null));

    const beforeUp = await fingerprint();
    await migration.up(qr);
    const relaxed = await definition();
    expect(relaxed).not.toBe(original);
    expect(await fingerprint()).toBe(beforeUp);

    await insertNatural('SOHO', null);
    await insertNatural('PYME', 2);
    await insertNatural('RESIDENTIAL', 1);
    await insertNatural('RESIDENTIAL', null, true);
    await expectCheckViolation(insertNatural('RESIDENTIAL', null));
    // La columna es NOT NULL: un segmento NULL ni siquiera llega al CHECK.
    await expect(
      qr.query(`UPDATE subscribers SET customer_segment = NULL WHERE stratum IS NULL`),
    ).rejects.toMatchObject({ driverError: { code: '23502' } });

    // Con un comercial guardado, el down falla claro y no toca nada.
    const beforeDown = await fingerprint();
    await expect(migration.down(qr)).rejects.toThrow(/migracion 240.*sin estrato/u);
    expect(await definition()).toBe(relaxed);
    expect(await fingerprint()).toBe(beforeDown);

    // Sin comerciales el down restaura el CHECK de la 177 exacto y el up lo vuelve a ampliar.
    await qr.query(`DELETE FROM subscribers WHERE stratum IS NULL AND anonymized_at IS NULL`);
    await migration.down(qr);
    expect(await definition()).toBe(original);
    await expectCheckViolation(insertNatural('SOHO', null));
    await migration.up(qr);
    expect(await definition()).toBe(relaxed);
    await insertNatural('SOHO', null);
  });
});
