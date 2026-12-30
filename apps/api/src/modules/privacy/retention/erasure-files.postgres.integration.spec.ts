import { ConfigService } from '@nestjs/config';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { DataSource, type QueryRunner } from 'typeorm';
import { resolveMigrationDbCredentials, runInTenantSchema, TenantContext } from '@iwana/db';
import { DocumentTypeParty, normalizeDocumentNumber } from '@iwana/shared';
import { createErasureAdapter } from '../../../cli/anonymize-titular';
import { encryptAes256Gcm } from '../../../common/crypto/aes-gcm.util';
import { hmacPii } from '../../../common/crypto/pii-hash-key.util';
import { PqrRetentionReadAdapter } from '../../assurance/privacy/pqr-retention-read.adapter';
import { AuditService } from '../../audit/audit.service';
import { BillingStandingReadAdapter } from '../../billing/privacy/billing-standing-read.adapter';
import { CrmContractStandingReadAdapter } from '../../crm/privacy-adapters/crm-contract-standing-read.adapter';
import { CrmTitularErasureParticipant } from '../../crm/privacy-adapters/titular-erasure/crm-titular-erasure.participant';
import { MigrationTitularErasureParticipant } from '../../migration/privacy/migration-titular-erasure.participant';
import { TitularPartyReadAdapter } from '../../parties/privacy/titular-party-read.adapter';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { PrivacyRequestsService } from '../requests/requests.service';
import { ConservationDutyService } from './conservation-duty.service';
import { RetentionExpiryCasesService } from './retention-expiry-cases.service';
import { RetentionExpiryService } from './retention-expiry.service';

/**
 * Los archivos de un titular se borran al final: si algo falla antes, filas y archivos siguen.
 * PostgreSQL real, schema efímero, almacenamiento simulado y datos ficticios.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const databaseName = process.env['DB_NAME'] ?? '';
if (dbAvailable && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(databaseName)) {
  throw new Error('Archivos de supresión: DB_NAME debe ser test o iwana_it_*.');
}

jest.setTimeout(300_000);

describeWithDb('Archivos del titular en la supresión (PostgreSQL)', () => {
  const schemaName = ephemeralSchemaName('tenant_erasure_files_');
  const s = `"${schemaName}"`;
  const tenantId = randomUUID();
  const tenantSlug = `erasure-files-${tenantId.slice(0, 8)}`;
  const actorId = randomUUID();
  const key = randomBytes(32);
  const events: string[] = [];
  const storage = { deleteObject: jest.fn() };
  let dataSource: DataSource;
  let engine: RetentionExpiryService;
  let cases: RetentionExpiryCasesService;
  let requests: PrivacyRequestsService;
  let audit: AuditService;

  const asTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug }, operation);
  const inSchema = <T>(operation: (qr: QueryRunner) => Promise<T>): Promise<T> =>
    asTenant(() => runInTenantSchema(dataSource, schemaName, operation));
  const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    (await dataSource.query(text.replaceAll('{s}', s), params)) as T[];

  /** Titular sin deberes vigentes, con un soporte documental y un PDF de factura importado. */
  async function insertTitular(path: 'caso' | 'solicitud') {
    const partyId = randomUUID();
    const subscriberId = randomUUID();
    const requestId = randomUUID();
    const contractId = randomUUID();
    const number = String(randomInt(100_000_000, 999_999_999));
    const hmac = hmacPii(normalizeDocumentNumber(DocumentTypeParty.CC, number), key);
    await q(
      `INSERT INTO {s}.party (id, party_type, document_type, document_number, display_name,
         document_number_hmac)
       VALUES ($1, 'NATURAL', 'CC', $2, 'Titular ficticio', $3)`,
      [partyId, encryptAes256Gcm(number, key), hmac],
    );
    await q(
      `INSERT INTO {s}.subscribers
         (id, tenant_id, party_id, person_type, customer_segment, document_type,
          document_number_encrypted, first_name, last_name, stratum, vat_treatment, tax_regime,
          address, created_by)
       VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', $4, 'Titular', 'Ficticio', 2,
         'STANDARD', 'SIMPLIFIED', 'Dirección ficticia', $5)`,
      [subscriberId, tenantId, partyId, encryptAes256Gcm(number, key), actorId],
    );
    await q(
      `INSERT INTO {s}.contracts (id, tenant_id, subscriber_id, plan_id, plan_snapshot_json, status,
         terminated_at, additional_product_ids, additional_service_ids)
       VALUES ($1, $2, $3, 'plan-ficticio', '{}'::jsonb, 'TERMINATED', '2012-01-10', '{}', '{}')`,
      [contractId, tenantId, subscriberId],
    );
    const support = `${schemaName}/subscribers/${randomUUID()}.enc`;
    const pdf = `${schemaName}/invoices/${randomUUID()}.pdf`;
    await q(
      `INSERT INTO {s}.subscriber_documents
         (tenant_id, subscriber_id, kind, content_type, size_bytes, sha256, storage_key, origin,
          external_id, import_batch_id)
       VALUES ($1, $2, 'PDF', 'application/pdf', 10, $3, $4, 'IMPORTADO', $5, $6)`,
      [tenantId, subscriberId, 'a'.repeat(64), support, randomUUID(), randomUUID()],
    );
    await q(
      `INSERT INTO {s}.billing_documents (tenant_id, contract_id, subscriber_id, status,
         external_number, issue_date, due_date, subtotal, tax_total, total, external_id,
         import_batch_id, external_pdf_key)
       VALUES ($1, $2, $3, 'IMPORTADO', 'HIST-1', '2012-01-05', '2012-01-15', 100, 0, 100, $4, $5, $6)`,
      [tenantId, contractId, subscriberId, randomUUID(), randomUUID(), pdf],
    );
    await q(
      `INSERT INTO {s}.billing_payments (tenant_id, subscriber_id, method, amount, paid_at,
         idempotency_key, created_by, note)
       VALUES ($1, $2, 'EFECTIVO', 100, '2012-01-20', $3, $4, 'Nota ficticia')`,
      [tenantId, subscriberId, randomUUID(), actorId],
    );
    const blocked = path === 'caso';
    await q(
      `INSERT INTO {s}.data_subject_requests
         (id, requester_kind, kind, "right", status, received_at, due_at, party_id,
          identity_verification_method, identity_verified_at, identity_verified_by,
          legal_basis, requester_document_type, requester_document_hmac, resolved_at)
       VALUES ($1, 'TITULAR', 'CONSULTA', 'SUPRIMIR', $2, $3, $4, $5, 'DOCUMENTO_PRESENCIAL',
         $3, $6, $7, 'CC', $8, $9)`,
      [
        requestId,
        blocked ? 'NO_PROCEDENTE' : 'EN_TRAMITE',
        blocked ? '2014-01-10' : new Date(),
        blocked ? '2014-01-24' : new Date(Date.now() + 20 * 86_400_000),
        partyId,
        actorId,
        blocked ? 'DEBER_LEGAL_CONSERVACION' : null,
        hmac,
        blocked ? '2014-01-20' : null,
      ],
    );
    if (blocked)
      await q(
        `INSERT INTO {s}.party_privacy_marks (party_id, mark, event, request_id, actor_id)
         VALUES ($1, 'DATOS_BLOQUEADOS', 'OPEN', $2, $3)`,
        [partyId, requestId, actorId],
      );
    return { partyId, subscriberId, requestId, support, pdf };
  }
  type Titular = Awaited<ReturnType<typeof insertTitular>>;

  const snapshot = (titular: Titular) =>
    Promise.all(
      [
        `SELECT to_jsonb(t) AS row FROM {s}.subscribers t WHERE id = $1`,
        `SELECT to_jsonb(t) AS row FROM {s}.subscriber_documents t WHERE subscriber_id = $1`,
        `SELECT to_jsonb(t) AS row FROM {s}.billing_documents t WHERE subscriber_id = $1`,
        `SELECT to_jsonb(t) AS row FROM {s}.billing_payments t WHERE subscriber_id = $1`,
      ]
        .map((sql) => q(sql, [titular.subscriberId]))
        .concat(
          q(`SELECT to_jsonb(t) AS row FROM {s}.data_subject_requests t WHERE id = $1`, [
            titular.requestId,
          ]),
        ),
    );
  /** Estado del caso en el registro; en la vía de solicitud no hay caso. */
  const caseState = async (titular: Titular) =>
    (
      await q<{ estado: string }>(
        `SELECT estado FROM {s}.privacy_retention_expiry_runs WHERE target_id = $1`,
        [titular.partyId],
      )
    )[0]?.estado;

  const paths = {
    caso: {
      prepare: async (titular: Titular) => {
        await inSchema((qr) =>
          engine.runTenantBatch(qr.manager, { mode: 'classify', actorId, runId: randomUUID() }),
        );
        const [row] = await q<{ id: string }>(
          `SELECT id::text AS id FROM {s}.privacy_retention_expiry_runs WHERE target_id = $1`,
          [titular.partyId],
        );
        return () =>
          asTenant(() =>
            cases.anonymize(row!.id, { reason: 'RETENTION_PERIOD_ENDED', confirm: true }, actorId),
          );
      },
    },
    solicitud: {
      prepare: async (titular: Titular) => () =>
        asTenant(() =>
          requests.transition(
            titular.requestId,
            'resolve',
            {
              responseText: 'Respuesta ficticia',
              responseChannel: 'PRESENCIAL',
              erasure: { confirm: true, expedienteIds: [] },
            },
            actorId,
          ),
        ),
    },
  };

  /** Toma una fila en otra sesión mientras corre `operation`. */
  async function whileHeld<T>(sql: string, params: unknown[], operation: () => Promise<T>) {
    const holder = dataSource.createQueryRunner();
    await holder.connect();
    await holder.startTransaction();
    try {
      await holder.query(sql.replaceAll('{s}', s), params);
      return await operation();
    } finally {
      await holder.rollbackTransaction();
      await holder.release();
    }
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
      // La resolución de una solicitud espera la fila: con tope para que la prueba termine.
      extra: { max: 8, min: 1, connectionTimeoutMillis: 5_000, options: '-c lock_timeout=3000' },
    });
    await dataSource.initialize();
    await dataSource.query(`CREATE SCHEMA ${s}`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Archivos ficticios', $2, $3, 'ACTIVE', 'erasure-files@example.invalid')`,
      [tenantId, tenantSlug, schemaName],
    );
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    const { AuditLog } = await import('@iwana/db');
    await dataSource.destroy();
    dataSource.setOptions({ entities: [AuditLog] });
    await dataSource.initialize();
    const config = new ConfigService({
      MFA_ENCRYPTION_KEY: key.toString('hex'),
      PII_ENCRYPTION_KEY: key.toString('hex'),
      PII_HASH_KEY: key.toString('hex'),
    });
    const standing = new CrmContractStandingReadAdapter(new CrmTitularErasureParticipant(config));
    const billing = new BillingStandingReadAdapter();
    const pqr = new PqrRetentionReadAdapter();
    const erasure = createErasureAdapter(config, storage as never);
    audit = new AuditService(dataSource, {} as never);
    engine = new RetentionExpiryService(
      new ConservationDutyService(standing, billing, pqr),
      standing,
      erasure,
      audit,
      pqr,
      new TitularPartyReadAdapter(config),
    );
    cases = new RetentionExpiryCasesService(
      dataSource,
      { getJobs: jest.fn(async () => []) } as never,
      engine,
      standing,
    );
    requests = new PrivacyRequestsService(
      dataSource,
      config,
      audit,
      { suspendForImpersonation: jest.fn() } as never,
      standing,
      { findOne: jest.fn() } as never,
      undefined,
      erasure,
      billing,
      pqr,
      undefined,
      new TitularPartyReadAdapter(config),
    );
  }, 180_000);

  beforeEach(() => {
    events.length = 0;
    storage.deleteObject.mockReset();
    storage.deleteObject.mockImplementation(async (objectKey: string) => {
      events.push(objectKey);
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    // Los titulares que quedaron sin anonimizar no deben volver a entrar en otra prueba.
    await q(`DELETE FROM {s}.privacy_retention_expiry_runs`);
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

  describe.each(['caso', 'solicitud'] as const)('por %s', (path) => {
    const expectCase = async (titular: Titular, estado: string) =>
      expect(await caseState(titular)).toBe(path === 'caso' ? estado : undefined);
    /** El error inyectado: en la vía por caso llega como su código. */
    const failure = (code: string, request: Record<string, unknown>) =>
      path === 'caso' ? { response: { code } } : request;
    const untouched = async (
      error: Record<string, unknown>,
      arrange: (titular: Titular) => Promise<void> | void,
      run: (titular: Titular, act: () => Promise<unknown>) => Promise<unknown> = (_t, act) => act(),
    ) => {
      const titular = await insertTitular(path);
      const act = await paths[path].prepare(titular);
      await arrange(titular);
      const before = await snapshot(titular);
      await expect(run(titular, act)).rejects.toMatchObject(error);
      expect(await snapshot(titular)).toEqual(before);
      return titular;
    };

    it('borra cada archivo una vez, después de la constancia', async () => {
      const titular = await insertTitular(path);
      const act = await paths[path].prepare(titular);
      const logWithin = audit.logWithin.bind(audit);
      jest.spyOn(audit, 'logWithin').mockImplementation(async (...args) => {
        await logWithin(...args);
        events.push('constancia');
      });
      await act();
      expect(events[0]).toBe('constancia');
      expect(events.slice(1).sort()).toEqual([titular.pdf, titular.support].sort());
      expect(
        await q(`SELECT 1 FROM {s}.subscriber_documents WHERE subscriber_id = $1`, [
          titular.subscriberId,
        ]),
      ).toEqual([]);
      expect(
        await q(
          `SELECT external_pdf_key AS pdf FROM {s}.billing_documents WHERE subscriber_id = $1`,
          [titular.subscriberId],
        ),
      ).toEqual([{ pdf: null }]);
    });

    it('si falla la constancia no borra ningún archivo', async () => {
      const injected = failure('RETENTION_AUDIT_UNAVAILABLE', { message: 'sin auditoría' });
      const titular = await untouched(injected, () => {
        jest.spyOn(audit, 'logWithin').mockRejectedValue(new Error('sin auditoría'));
      });
      expect(storage.deleteObject).not.toHaveBeenCalled();
      await expectCase(titular, 'PENDING');
    });

    it('si falla un participante posterior no borra ningún archivo', async () => {
      const injected = failure('RETENTION_ATTEMPT_FAILED', { message: 'participante caído' });
      const titular = await untouched(injected, () => {
        jest
          .spyOn(MigrationTitularErasureParticipant.prototype, 'apply')
          .mockRejectedValue(new Error('participante caído'));
      });
      expect(storage.deleteObject).not.toHaveBeenCalled();
      await expectCase(titular, 'FAILED');
    });

    it('con una fila tomada no borra ningún archivo', async () => {
      const titular = await untouched(
        failure('RETENTION_CASE_IN_USE', { driverError: { code: '55P03' } }),
        () => undefined,
        (titular, act) =>
          whileHeld(
            'SELECT 1 FROM {s}.billing_payments WHERE subscriber_id = $1 FOR UPDATE',
            [titular.subscriberId],
            act,
          ),
      );
      expect(storage.deleteObject).not.toHaveBeenCalled();
      await expectCase(titular, 'PENDING');
    });

    it('si falla el borrado de un archivo todo se revierte', async () => {
      const injected = failure('RETENTION_ATTEMPT_FAILED', { message: 'almacenamiento caído' });
      const titular = await untouched(injected, () => {
        storage.deleteObject.mockRejectedValue(new Error('almacenamiento caído'));
      });
      expect(storage.deleteObject).toHaveBeenCalledTimes(1);
      await expectCase(titular, 'FAILED');
    });
  });
});
