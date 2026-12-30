import { ConfigService } from '@nestjs/config';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { DataSource, type QueryRunner } from 'typeorm';
import { resolveMigrationDbCredentials, runInTenantSchema, TenantContext } from '@iwana/db';
import { DocumentTypeParty, normalizeDocumentNumber } from '@iwana/shared';
import { createErasureAdapter } from '../../../cli/anonymize-titular';
import { encryptAes256Gcm } from '../../../common/crypto/aes-gcm.util';
import { hmacPii } from '../../../common/crypto/pii-hash-key.util';
import { PqrRetentionReadAdapter } from '../../assurance/privacy/pqr-retention-read.adapter';
import { BillingStandingReadAdapter } from '../../billing/privacy/billing-standing-read.adapter';
import { CrmContractStandingReadAdapter } from '../../crm/privacy-adapters/crm-contract-standing-read.adapter';
import { CrmTitularErasureParticipant } from '../../crm/privacy-adapters/titular-erasure/crm-titular-erasure.participant';
import { TitularPartyReadAdapter } from '../../parties/privacy/titular-party-read.adapter';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { ConservationDutyService } from './conservation-duty.service';
import { RETENTION_EXPIRY_TENANT_JOB } from './retention-expiry.constants';
import { RetentionExpiryProcessor } from './retention-expiry.processor';
import { RetentionExpiryService } from './retention-expiry.service';

/**
 * La tarea diaria deja anotado quién espera una decisión y no cambia ningún dato.
 * PostgreSQL real, schema efímero, datos ficticios.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const databaseName = process.env['DB_NAME'] ?? '';
if (dbAvailable && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(databaseName)) {
  throw new Error('Clasificación de vencidos: DB_NAME debe ser test o iwana_it_*.');
}

jest.setTimeout(300_000);

const { CC } = DocumentTypeParty;
const VENCIDO = '2015-03-01T12:00:00Z';
const newDocument = () => String(randomInt(100_000_000, 999_999_999));
const DOMAIN_TABLES = [
  'party',
  'subscribers',
  'contracts',
  'expediente_records',
  'party_privacy_marks',
  'data_subject_requests',
  'data_subject_request_events',
  'data_subject_request_tasks',
];

describeWithDb('La tarea diaria de vencimientos solo clasifica (PostgreSQL)', () => {
  const schemaName = ephemeralSchemaName('tenant_retention_classify_');
  const s = `"${schemaName}"`;
  const tenantId = randomUUID();
  const tenantSlug = `retention-classify-${tenantId.slice(0, 8)}`;
  const actorId = randomUUID();
  const key = randomBytes(32);
  let dataSource: DataSource;
  let engine: RetentionExpiryService;

  const inSchema = <T>(operation: (qr: QueryRunner) => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug }, () =>
      runInTenantSchema(dataSource, schemaName, operation),
    );
  const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    (await dataSource.query(text.replaceAll('{s}', s), params)) as T[];
  const hmac = (number: string) => hmacPii(normalizeDocumentNumber(CC, number), key);

  async function insertParty(number: string, deletedAt: Date | null = null): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO {s}.party (id, party_type, document_type, document_number, display_name,
         document_number_hmac, deleted_at)
       VALUES ($1, 'NATURAL', $2, $3, 'Titular ficticio', $4, $5)`,
      [id, CC, encryptAes256Gcm(number, key), hmac(number), deletedAt],
    );
    return id;
  }

  async function insertContract(subscriberId: string, status: 'ACTIVE' | 'TERMINATED') {
    const id = randomUUID();
    await q(
      `INSERT INTO {s}.contracts (id, tenant_id, subscriber_id, plan_id, plan_snapshot_json, status,
         terminated_at, additional_product_ids, additional_service_ids)
       VALUES ($1, $2, $3, 'plan-ficticio', '{}'::jsonb, $4, $5, '{}', '{}')`,
      [id, tenantId, subscriberId, status, status === 'ACTIVE' ? null : VENCIDO],
    );
    return id;
  }

  /** Suscriptor de esa ficha con su contrato terminado hace más de diez años. */
  async function insertSubscriber(partyId: string, number: string) {
    const subscriberId = randomUUID();
    await q(
      `INSERT INTO {s}.subscribers
         (id, tenant_id, party_id, person_type, customer_segment, document_type,
          document_number_encrypted, first_name, last_name, stratum, vat_treatment, tax_regime,
          address, created_by)
       VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', $4, $5, 'Titular', 'Ficticio', 2,
         'STANDARD', 'SIMPLIFIED', 'Dirección ficticia', $6)`,
      [subscriberId, tenantId, partyId, CC, encryptAes256Gcm(number, key), actorId],
    );
    return { subscriberId, contractId: await insertContract(subscriberId, 'TERMINATED') };
  }

  const setMark = (partyId: string, event: 'OPEN' | 'CLOSE', requestId: string | null = null) =>
    q(
      `INSERT INTO {s}.party_privacy_marks (party_id, mark, event, request_id, actor_id)
       VALUES ($1, 'DATOS_BLOQUEADOS', $2, $3, $4)`,
      [partyId, event, requestId, actorId],
    );

  /** Titular bloqueado por una supresión negada, ya sin plazos. */
  async function insertTitular() {
    const number = newDocument();
    const partyId = await insertParty(number);
    const customer = await insertSubscriber(partyId, number);
    const requestId = randomUUID();
    await q(
      `INSERT INTO {s}.data_subject_requests
         (id, requester_kind, kind, "right", status, received_at, due_at, party_id,
          identity_verification_method, identity_verified_at, identity_verified_by, legal_basis,
          requester_document_hmac, requester_document_type, resolved_at)
       VALUES ($1, 'TITULAR', 'CONSULTA', 'SUPRIMIR', 'NO_PROCEDENTE', '2016-05-10', '2016-05-30',
         $2, 'DOCUMENTO_PRESENCIAL', '2016-05-20', $3, 'DEBER_LEGAL_CONSERVACION', $4, $5,
         '2016-06-01')`,
      [requestId, partyId, actorId, hmac(number), CC],
    );
    await setMark(partyId, 'OPEN', requestId);
    return { id: partyId, number, requestId, ...customer };
  }

  async function insertProspect(number: string | null = newDocument()): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO {s}.expediente_records
         (id, tenant_id, full_name, status, status_changed_at, created_by, document_type,
          document_number_encrypted, document_number_hmac)
       VALUES ($1, $2, 'Prospecto ficticio', 'DESCARTADO', '2020-01-10', $3, $4, $5, $6)`,
      [id, tenantId, actorId, CC, number && encryptAes256Gcm(number, key), number && hmac(number)],
    );
    return id;
  }

  /** Consulta respondida hace más de cinco años. */
  async function insertRequest(partyId: string | null = null): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO {s}.data_subject_requests
         (id, requester_kind, kind, "right", status, received_at, due_at, party_id,
          identity_verification_method, identity_verified_at, identity_verified_by,
          requester_name_encrypted, response_text, resolved_at, resolved_by)
       VALUES ($1, 'TITULAR', 'CONSULTA', 'CONOCER', 'RESUELTA', '2018-01-10', '2018-01-24', $3,
         'DOCUMENTO_PRESENCIAL', '2018-01-11', $2, 'ficticio', 'Texto ficticio', '2018-01-20', $2)`,
      [id, actorId, partyId],
    );
    return id;
  }

  /** La tarea real, con la cola simulada. */
  const runDaily = () =>
    new RetentionExpiryProcessor(
      dataSource,
      { add: jest.fn(async () => undefined) } as never,
      engine,
    ).process({
      name: RETENTION_EXPIRY_TENANT_JOB,
      data: { version: 1, tenantId, runId: randomUUID() },
    } as never);
  const verify = () => inSchema((qr) => engine.verifyTenant(qr.manager));
  const ledger = () =>
    q<{ target_id: string; estado: string; reason_code: string | null }>(
      `SELECT target_id::text, estado, reason_code FROM {s}.privacy_retention_expiry_runs
        ORDER BY target_id::text`,
    );
  const row = (target_id: string, estado = 'PENDING', reason_code: string | null = null) => ({
    target_id,
    estado,
    reason_code,
  });
  const sorted = (rows: Array<ReturnType<typeof row>>) =>
    rows.sort((a, b) => (a.target_id < b.target_id ? -1 : 1));
  async function domainData() {
    const data: Record<string, unknown> = {};
    for (const table of DOMAIN_TABLES)
      data[table] = await q(`SELECT to_jsonb(t) AS row FROM {s}.${table} t ORDER BY id`);
    return data;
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
      extra: { max: 6, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(`CREATE SCHEMA ${s}`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Clasificación ficticia', $2, $3, 'ACTIVE', 'retention-classify@example.invalid')`,
      [tenantId, tenantSlug, schemaName],
    );
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    const config = new ConfigService({
      MFA_ENCRYPTION_KEY: key.toString('hex'),
      PII_ENCRYPTION_KEY: key.toString('hex'),
      PII_HASH_KEY: key.toString('hex'),
    });
    const standing = new CrmContractStandingReadAdapter(new CrmTitularErasureParticipant(config));
    const pqr = new PqrRetentionReadAdapter();
    engine = new RetentionExpiryService(
      new ConservationDutyService(standing, new BillingStandingReadAdapter(), pqr),
      standing,
      createErasureAdapter(config),
      { logWithin: jest.fn(async () => undefined) } as never,
      pqr,
      new TitularPartyReadAdapter(config),
    );
  }, 180_000);

  // Las marcas y los eventos son de solo anexar: el caso siguiente parte de cero.
  afterEach(async () => {
    for (const table of [
      'party_privacy_marks',
      'data_subject_request_events',
      'data_subject_request_tasks',
      'data_subject_requests',
      'support_tickets',
      'contracts',
      'subscribers',
      'expediente_records',
      'party',
      'privacy_retention_expiry_runs',
    ])
      await q(
        `ALTER TABLE {s}.${table} DISABLE TRIGGER USER; DELETE FROM {s}.${table};
         ALTER TABLE {s}.${table} ENABLE TRIGGER USER`,
      );
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  it('con un vencido de cada grupo no cambia ningún dato y deja tres pendientes', async () => {
    const targets = [(await insertTitular()).id, await insertProspect(), await insertRequest()];
    const before = await domainData();
    for (const _round of [1, 2]) {
      await runDaily();
      expect(await domainData()).toEqual(before);
      expect(await ledger()).toEqual(sorted(targets.map((id) => row(id))));
    }
  });

  it('un deber sobrevenido o un plazo que ya no corre retira la anotación', async () => {
    const titular = await insertTitular();
    const number = newDocument();
    const prospect = await insertProspect(number);
    const request = await insertRequest();
    await runDaily();
    expect(await ledger()).toEqual(sorted([row(titular.id), row(prospect), row(request)]));

    await insertContract(titular.subscriberId, 'ACTIVE');
    const customer = await insertSubscriber(await insertParty(number), number);
    await insertContract(customer.subscriberId, 'ACTIVE');
    await q('UPDATE {s}.data_subject_requests SET resolved_at = now() WHERE id = $1', [request]);
    await runDaily();
    expect(await ledger()).toEqual([]);
  });

  it('lo dudoso queda con su código y, resuelta la duda, espera la decisión', async () => {
    const titular = await insertTitular();
    const other = await insertParty(titular.number, new Date());
    const partyId = await insertParty(newDocument());
    const request = await insertRequest(partyId);
    await q(
      `INSERT INTO {s}.data_subject_request_tasks (request_id, kind, due_at)
       VALUES ($1, 'SUSPENDER_COBRO_EXTERNO', '2018-02-01')`,
      [request],
    );
    const before = await domainData();
    await runDaily();
    expect(await domainData()).toEqual(before);
    expect(await ledger()).toEqual(
      sorted([
        row(titular.id, 'ATTENTION_REQUIRED', 'UNRECONCILED_SCOPE'),
        row(request, 'ATTENTION_REQUIRED', 'REQUEST_ACTIVE_HOLD'),
      ]),
    );
    expect(await verify()).toMatchObject({
      esperanDecision: { total: 0 },
      requierenRevision: 2,
      tenantConciliado: false,
    });

    await q('DELETE FROM {s}.party WHERE id = $1', [other]);
    await q('UPDATE {s}.data_subject_request_tasks SET done_at = now(), done_by = $1', [actorId]);
    await runDaily();
    expect(await ledger()).toEqual(sorted([row(titular.id), row(request)]));
  });

  it('lo que solo espera una decisión se informa por grupo y no es un fallo', async () => {
    await insertTitular();
    await insertProspect();
    await insertProspect();
    await insertRequest();
    const expected = {
      vencidosSinProcesar: 3,
      solicitudesVencidasSinMinimizar: 1,
      esperanDecision: { titulares: 1, prospectos: 2, solicitudes: 1, total: 4 },
      requierenRevision: 0,
      tenantConciliado: true,
    };
    expect(await verify()).toMatchObject(expected);
    await runDaily();
    expect(await verify()).toMatchObject({ ...expected, ultimaCorridaCompleta: null });

    await insertProspect(null);
    await q(
      `UPDATE {s}.expediente_records SET document_number_encrypted = $1
        WHERE document_number_hmac IS NULL`,
      [encryptAes256Gcm(newDocument(), randomBytes(32))],
    );
    expect(await verify()).toMatchObject({
      esperanDecision: expected.esperanDecision,
      requierenRevision: 1,
      tenantConciliado: false,
    });
  });

  it('no rebaja un acto completo ni retira el aviso de quien sigue bloqueado sin solicitud', async () => {
    const complete = await insertProspect();
    const blocked = await insertTitular();
    await q(`UPDATE {s}.data_subject_requests SET legal_basis = 'OTRO' WHERE id = $1`, [
      blocked.requestId,
    ]);
    const note = (id: string, requestId: string | null, estado: string, reason: string | null) =>
      q(
        `INSERT INTO {s}.privacy_retention_expiry_runs
           (tipo, target_id, request_id, eligible_on, estado, reason_code)
         VALUES ('TITULAR', $1, $2, '2020-01-01', $3, $4)`,
        [id, requestId, estado, reason],
      );
    await note(complete, null, 'COMPLETE', null);
    await note(blocked.id, blocked.requestId, 'FAILED', 'PARTICIPANT_ERROR');
    await runDaily();
    const kept = [row(complete, 'COMPLETE'), row(blocked.id, 'FAILED', 'PARTICIPANT_ERROR')];
    expect((await ledger()).filter((item) => item.target_id !== blocked.requestId)).toEqual(
      sorted(kept),
    );

    await setMark(blocked.id, 'CLOSE');
    await runDaily();
    expect((await ledger()).filter((item) => item.target_id !== blocked.requestId)).toEqual([
      row(complete, 'COMPLETE'),
    ]);
  });

  it('ejecutar el acto parte de lo que está pendiente', async () => {
    const targets = [(await insertTitular()).id, await insertProspect(), await insertRequest()];
    await runDaily();
    await inSchema((qr) =>
      engine.runTenantBatch(qr.manager, { mode: 'apply', actorId, runId: randomUUID() }),
    );
    expect(await ledger()).toEqual(
      expect.arrayContaining(targets.map((id) => row(id, 'COMPLETE'))),
    );
  });

  describe('con otra sesión trabajando a la vez', () => {
    it('no la hace esperar mientras la clasificación sigue abierta', async () => {
      const titular = await insertTitular();
      const prospect = await insertProspect();
      const request = await insertRequest();
      await inSchema(async (qr) => {
        await engine.runTenantBatch(qr.manager, {
          mode: 'classify',
          actorId,
          runId: randomUUID(),
        });
        await dataSource.transaction(async (other) => {
          await other.query(`SET LOCAL lock_timeout = '1s'`);
          for (const [table, id] of [
            ['party', titular.id],
            ['subscribers', titular.subscriberId],
            ['contracts', titular.contractId],
            ['data_subject_requests', titular.requestId],
            ['expediente_records', prospect],
            ['data_subject_requests', request],
          ])
            await other.query(`SELECT 1 FROM ${s}.${table} WHERE id = $1 FOR UPDATE`, [id]);
          await other.query(`SELECT 1 FROM ${s}.retention_policies FOR UPDATE`);
        });
      });
      expect(await ledger()).toEqual(sorted([titular.id, prospect, request].map((id) => row(id))));
    });

    it('no la espera: al titular en uso lo clasifica la corrida siguiente', async () => {
      const titular = await insertTitular();
      const prospect = await insertProspect();
      await dataSource.transaction(async (other) => {
        await other.query(`SELECT 1 FROM ${s}.subscribers WHERE id = $1 FOR UPDATE`, [
          titular.subscriberId,
        ]);
        await runDaily();
      });
      expect(await ledger()).toEqual([row(prospect)]);
      await runDaily();
      expect(await ledger()).toEqual(sorted([row(titular.id), row(prospect)]));
    });
  });
});
