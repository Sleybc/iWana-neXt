import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';
import { resolveMigrationDbCredentials } from '../../db-credentials';
import { TENANT_MIGRATIONS } from './runner';
import { SubscriberNoteImportColumns2210000000221 } from './221_subscriber_note_import_columns';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const enabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describePg = enabled ? describe : describe.skip;
if (enabled && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(process.env['DB_NAME'] ?? '')) {
  throw new Error('La integración 221 requiere una base de pruebas aprobada (test o iwana_it_*).');
}
jest.setTimeout(900_000);

interface PgFailure {
  code?: string;
  hint?: string;
  message: string;
}

describePg('221 — columnas de importación de subscriber_note y excepción de reversión', () => {
  const schema = ephemeralSchemaName('tenant_it221_');
  const tenantId = randomUUID();
  const actorId = randomUUID();
  const migration = new SubscriberNoteImportColumns2210000000221();
  let ds: DataSource;
  let qr: QueryRunner;
  let guardBodyBefore221 = '';

  const guardBody = async (): Promise<string> => {
    const rows = (await qr.query(
      `SELECT prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = $1 AND p.proname = 'subscriber_note_guard'`,
      [schema],
    )) as Array<{ prosrc: string }>;
    return rows[0]?.prosrc ?? '';
  };

  async function insertSubscriber(): Promise<string> {
    const id = randomUUID();
    await qr.query(
      `INSERT INTO subscribers
        (id, tenant_id, person_type, customer_segment, document_type, document_number_encrypted,
         first_name, last_name, stratum, vat_treatment, address, created_by)
       VALUES ($1, $2, 'NATURAL', 'RESIDENTIAL', 'CC', 'sintetico-cifrado', 'Titular',
               'Sintético', 3, 'STANDARD', 'Dirección sintética', $3)`,
      [id, tenantId, actorId],
    );
    return id;
  }

  const insertNote = async (
    subscriberId: string,
    opts: { externalId?: string | null; batchId?: string | null } = {},
  ): Promise<string> => {
    const rows = (await qr.query(
      `INSERT INTO subscriber_note (subscriber_id, body_encrypted, created_by, external_id, import_batch_id)
       VALUES ($1, 'cifrado-sintetico', $2, $3, $4) RETURNING id`,
      [subscriberId, actorId, opts.externalId ?? null, opts.batchId ?? null],
    )) as Array<{ id: string }>;
    return rows[0]?.id as string;
  };

  /** Ejecuta `sql` en una transacción con los GUC indicados; hace commit o rollback si falla. */
  const withGucs = async (gucs: string[], sql: string, params: unknown[]): Promise<void> => {
    await qr.startTransaction();
    try {
      for (const guc of gucs) await qr.query(`SELECT set_config($1, 'on', true)`, [guc]);
      await qr.query(sql, params);
      await qr.commitTransaction();
    } catch (error) {
      await qr.rollbackTransaction();
      throw error;
    }
  };

  const failureOf = async (action: () => Promise<unknown>): Promise<PgFailure> => {
    try {
      await action();
    } catch (error) {
      const driver = (error as { driverError?: PgFailure }).driverError;
      return driver ?? (error as PgFailure);
    }
    throw new Error('Se esperaba un error de Postgres y la operación terminó sin fallar.');
  };

  const noteExists = async (id: string): Promise<boolean> => {
    const rows = (await qr.query('SELECT 1 FROM subscriber_note WHERE id = $1', [id])) as unknown[];
    return rows.length === 1;
  };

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
       VALUES ($1,'Fixture 221',$2,$2,'it221@invalid.example','INACTIVE')`,
      [tenantId, schema],
    );
    await qr.query(`SET search_path TO "${schema}", public`);
    const index = TENANT_MIGRATIONS.findIndex((M) => new M().name === migration.name);
    expect(index).toBeGreaterThanOrEqual(0);
    for (const M of TENANT_MIGRATIONS.slice(0, index)) await new M().up(qr);
    guardBodyBefore221 = await guardBody();
    await migration.up(qr);
    await migration.up(qr); // idempotente
  });

  afterAll(async () => {
    delete process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
    if (qr && !qr.isReleased) await qr.release();
    if (ds?.isInitialized) {
      await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await ds.query('DELETE FROM public.tenants WHERE id=$1', [tenantId]);
      await ds.destroy();
    }
  });

  it('1. crea external_id e import_batch_id y el índice único parcial por external_id', async () => {
    const cols = (await qr.query(
      `SELECT column_name, data_type, is_nullable FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = 'subscriber_note'
          AND column_name IN ('external_id', 'import_batch_id') ORDER BY column_name`,
      [schema],
    )) as Array<{ column_name: string; data_type: string; is_nullable: string }>;
    expect(cols).toEqual([
      { column_name: 'external_id', data_type: 'text', is_nullable: 'YES' },
      { column_name: 'import_batch_id', data_type: 'uuid', is_nullable: 'YES' },
    ]);
    const idx = (await qr.query(
      `SELECT indexdef FROM pg_indexes
        WHERE schemaname = $1 AND tablename = 'subscriber_note'
          AND indexname = 'uq_subscriber_note_external_id'`,
      [schema],
    )) as Array<{ indexdef: string }>;
    expect(idx).toHaveLength(1);
    expect(idx[0]?.indexdef).toMatch(/UNIQUE/u);
    expect(idx[0]?.indexdef).toMatch(/WHERE \(?external_id IS NOT NULL\)?/u);
    const batchIdx = (await qr.query(
      `SELECT 1 FROM pg_indexes WHERE schemaname = $1 AND indexname = 'idx_subscriber_note_import_batch'`,
      [schema],
    )) as unknown[];
    expect(batchIdx).toHaveLength(1);
  });

  it('2. dos notas con el mismo external_id violan la unicidad (23505); sin external_id no chocan', async () => {
    const subscriberId = await insertSubscriber();
    const externalId = `uisp:client_note:${randomUUID()}`;
    await insertNote(subscriberId, { externalId });
    const failure = await failureOf(() => insertNote(subscriberId, { externalId }));
    expect(failure.code).toBe('23505');
    await insertNote(subscriberId);
    await insertNote(subscriberId);
  });

  it('3. sin GUC, DELETE de una nota importada falla con SUBSCRIBER_NOTE_APPEND_ONLY', async () => {
    const noteId = await insertNote(await insertSubscriber(), { batchId: randomUUID() });
    const failure = await failureOf(() =>
      qr.query('DELETE FROM subscriber_note WHERE id = $1', [noteId]),
    );
    expect(failure.code).toBe('55000');
    expect(failure.hint).toBe('SUBSCRIBER_NOTE_APPEND_ONLY');
    expect(await noteExists(noteId)).toBe(true);
  });

  it('4. con iwana.migration_revert, DELETE de una nota importada la borra', async () => {
    const noteId = await insertNote(await insertSubscriber(), { batchId: randomUUID() });
    await withGucs(['iwana.migration_revert'], 'DELETE FROM subscriber_note WHERE id = $1', [
      noteId,
    ]);
    expect(await noteExists(noteId)).toBe(false);
  });

  it('5. con el GUC, DELETE de una nota sin import_batch_id falla con SUBSCRIBER_NOTE_REVERT_ONLY', async () => {
    const noteId = await insertNote(await insertSubscriber());
    const failure = await failureOf(() =>
      withGucs(['iwana.migration_revert'], 'DELETE FROM subscriber_note WHERE id = $1', [noteId]),
    );
    expect(failure.code).toBe('55000');
    expect(failure.hint).toBe('SUBSCRIBER_NOTE_REVERT_ONLY');
    expect(await noteExists(noteId)).toBe(true);
  });

  it('6. con el GUC, UPDATE de cualquier nota falla con SUBSCRIBER_NOTE_REVERT_ONLY', async () => {
    const subscriberId = await insertSubscriber();
    const manual = await insertNote(subscriberId);
    const imported = await insertNote(subscriberId, { batchId: randomUUID() });
    for (const noteId of [manual, imported]) {
      const failure = await failureOf(() =>
        withGucs(
          ['iwana.migration_revert'],
          `UPDATE subscriber_note SET body_encrypted = 'alterado' WHERE id = $1`,
          [noteId],
        ),
      );
      expect(failure.code).toBe('55000');
      expect(failure.hint).toBe('SUBSCRIBER_NOTE_REVERT_ONLY');
    }
  });

  it('7. con el GUC, DELETE de una nota importada de un titular anonimizado falla con PRIVACY_TITULAR_ANONYMIZED', async () => {
    const subscriberId = await insertSubscriber();
    const noteId = await insertNote(subscriberId, { batchId: randomUUID() });
    await qr.query(
      `UPDATE subscribers SET anonymized_at = now(), anonymized_request_id = $2 WHERE id = $1`,
      [subscriberId, randomUUID()],
    );
    const failure = await failureOf(() =>
      withGucs(['iwana.migration_revert'], 'DELETE FROM subscriber_note WHERE id = $1', [noteId]),
    );
    expect(failure.code).toBe('55000');
    expect(failure.hint).toBe('PRIVACY_TITULAR_ANONYMIZED');
    expect(await noteExists(noteId)).toBe(true);
  });

  it('8. conserva las excepciones previas: supresión y recifrado (solo body_encrypted)', async () => {
    const noteId = await insertNote(await insertSubscriber(), {
      externalId: `uisp:client_note:${randomUUID()}`,
      batchId: randomUUID(),
    });
    await withGucs(
      ['iwana.titular_erasure'],
      `UPDATE subscriber_note SET body_encrypted = 'marcador' WHERE id = $1`,
      [noteId],
    );
    await withGucs(
      ['iwana.pii_reencrypt'],
      `UPDATE subscriber_note SET body_encrypted = 'recifrado' WHERE id = $1`,
      [noteId],
    );
    const rows = (await qr.query('SELECT body_encrypted FROM subscriber_note WHERE id = $1', [
      noteId,
    ])) as Array<{ body_encrypted: string }>;
    expect(rows[0]?.body_encrypted).toBe('recifrado');

    for (const column of ['import_batch_id', 'external_id']) {
      const value = column === 'import_batch_id' ? 'gen_random_uuid()' : `'otro'`;
      const failure = await failureOf(() =>
        withGucs(
          ['iwana.pii_reencrypt'],
          `UPDATE subscriber_note SET ${column} = ${value} WHERE id = $1`,
          [noteId],
        ),
      );
      expect(failure.hint).toBe('SUBSCRIBER_NOTE_REENCRYPT_ONLY');
    }
  });

  it('9. down restaura la guarda de la 181, retira columnas e índices y se bloquea con filas importadas', async () => {
    const noteId = await insertNote(await insertSubscriber(), { batchId: randomUUID() });
    delete process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
    await expect(migration.down(qr)).rejects.toThrow(/bloqueado/u);
    expect(await noteExists(noteId)).toBe(true);

    process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'] = 'true';
    await migration.down(qr);
    await migration.down(qr); // idempotente
    delete process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];

    expect(await guardBody()).toBe(guardBodyBefore221);
    const cols = (await qr.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = 'subscriber_note'
          AND column_name IN ('external_id', 'import_batch_id')`,
      [schema],
    )) as unknown[];
    expect(cols).toHaveLength(0);
    const idx = (await qr.query(
      `SELECT 1 FROM pg_indexes WHERE schemaname = $1
          AND indexname IN ('uq_subscriber_note_external_id', 'idx_subscriber_note_import_batch')`,
      [schema],
    )) as unknown[];
    expect(idx).toHaveLength(0);

    await migration.up(qr);
    expect(await guardBody()).not.toBe(guardBodyBefore221);
  });
});
