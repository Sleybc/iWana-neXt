import { randomUUID } from 'node:crypto';
import { requestTaskKindSchema } from '@iwana/shared';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { PrivacyReviewTasks2540000000254 } from './254_privacy_review_tasks';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const enabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describePg = enabled ? describe : describe.skip;
if (enabled && !/^(dbiw|test|iwana_it_[a-z0-9_]+)$/u.test(process.env['DB_NAME'] ?? '')) {
  throw new Error('La integración 254 requiere una base de pruebas aprobada.');
}

describePg('Migración 254 — tareas de revisión de privacidad', () => {
  const schema = ephemeralSchemaName('tenant_it254_');
  const migration = new PrivacyReviewTasks2540000000254();
  let ds: DataSource;
  let qr: QueryRunner;

  const insert = (kind: string) =>
    qr.query('INSERT INTO data_subject_request_tasks (id, kind) VALUES ($1, $2)', [
      randomUUID(),
      kind,
    ]);

  beforeAll(async () => {
    ds = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? 'localhost',
      port: Number(process.env['DB_PORT'] ?? 5432),
      ...resolveMigrationDbCredentials(),
      database: process.env['DB_NAME'] ?? 'dbiw',
      synchronize: false,
      logging: false,
    });
    await ds.initialize();
    qr = ds.createQueryRunner();
    await qr.query(`CREATE SCHEMA "${schema}"`);
    await qr.query(`SET search_path TO "${schema}"`);
    await qr.query(`
      CREATE TABLE data_subject_request_tasks (
        id uuid PRIMARY KEY,
        kind varchar(40) NOT NULL,
        CONSTRAINT ck_data_subject_request_tasks_kind
          CHECK (kind IN ('SUSPENDER_COBRO_EXTERNO', 'ENTREGAR_COPIA_DOCUMENTOS',
            'FORMULAR_DENUNCIA_OPERADOR', 'COMUNICAR_PLAZO_DENUNCIA',
            'CLASIFICAR_DESTINO_TRASLADO'))
      )
    `);
  });

  afterAll(async () => {
    if (qr && !qr.isReleased) await qr.release();
    if (ds?.isInitialized) {
      await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await ds.destroy();
    }
  });

  it('up admite las dos tareas, down las protege y sin ellas restaura el catálogo', async () => {
    await expect(insert('REVISAR_SUPRESION_NEGADA')).rejects.toThrow(/kind/u);
    await insert('CLASIFICAR_DESTINO_TRASLADO');

    await migration.up(qr);
    await insert('REVISAR_SUPRESION_NEGADA');
    await insert('CERTIFICAR_REVISION_FICHAS');
    await expect(insert('OTRA')).rejects.toThrow(/kind/u);

    await expect(migration.down(qr)).rejects.toThrow('existen 2 tareas nuevas');
    expect(await qr.query('SELECT id FROM data_subject_request_tasks')).toHaveLength(3);

    await qr.query(
      `DELETE FROM data_subject_request_tasks WHERE kind <> 'CLASIFICAR_DESTINO_TRASLADO'`,
    );
    await migration.down(qr);
    await expect(insert('CERTIFICAR_REVISION_FICHAS')).rejects.toThrow(/kind/u);
    await migration.up(qr);
    await insert('CERTIFICAR_REVISION_FICHAS');
  });

  it('el CHECK de tareas conserva la paridad con requestTaskKindSchema en la punta', async () => {
    const [constraint] = (await qr.query(`
      SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
       WHERE conrelid = 'data_subject_request_tasks'::regclass
         AND conname = 'ck_data_subject_request_tasks_kind'
    `)) as Array<{ definition: string }>;
    const kinds = Array.from(
      constraint?.definition.matchAll(/'([^']+)'/gu) ?? [],
      (match) => match[1],
    );
    expect(kinds.sort()).toEqual([...requestTaskKindSchema.options].sort());
  });
});
