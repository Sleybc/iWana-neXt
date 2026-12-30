import { randomInt, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  AuditLog,
  resolveMigrationDbCredentials,
  runInTenantSchema,
  TenantContext,
} from '@iwana/db';
import {
  ConsentStatus,
  ConsentType,
  DocumentTypeParty,
  ExpedienteStatus,
  PartyRoleType,
  PartyType,
} from '@iwana/shared';
import { DataSource, type EntityManager, type QueryRunner } from 'typeorm';
import {
  anonymizeTitularInTenantSchema,
  createErasureAdapter,
} from '../../../cli/anonymize-titular';
import { encryptAes256Gcm } from '../../../common/crypto/aes-gcm.util';
import { hmacPii } from '../../../common/crypto/pii-hash-key.util';
import { PqrRetentionReadAdapter } from '../../assurance/privacy/pqr-retention-read.adapter';
import { AuditService } from '../../audit/audit.service';
import { BillingStandingReadAdapter } from '../../billing/privacy/billing-standing-read.adapter';
import { PartyWriteAdapter } from '../../parties/adapters/party-write.adapter';
import { PartyContact } from '../../parties/entities/party-contact.entity';
import { PartyRole } from '../../parties/entities/party-role.entity';
import { Party } from '../../parties/entities/party.entity';
import { TitularPartyReadAdapter } from '../../parties/privacy/titular-party-read.adapter';
import { PartyRoleService } from '../../parties/services/party-role.service';
import { PartyTitularAccessService } from '../../parties/services/party-titular-access.service';
import { PrivacyAuthorizationAdapter } from '../../privacy/authorizations/privacy-authorization.adapter';
import { DataAuthorizationEntity } from '../../privacy/entities/data-authorization.entity';
import { LegalTextEntity } from '../../privacy/entities/legal-text.entity';
import { PartyPrivacyMarkEntity } from '../../privacy/entities/party-privacy-mark.entity';
import { LegalTextsService } from '../../privacy/legal-texts/legal-texts.service';
import { PrivacyMarksAdapter } from '../../privacy/marks/privacy-marks.adapter';
import { PrivacyRequestsService } from '../../privacy/requests/requests.service';
import { assertTitularWritable } from '../subscribers/guards/assert-titular-writable';
import { ConservationDutyService } from '../../privacy/retention/conservation-duty.service';
import { RetentionExpiryService } from '../../privacy/retention/retention-expiry.service';
import { SalesAttribution } from '../attributions/entities/sales-attribution.entity';
import { Contract } from '../contracts/entities/contract.entity';
import { ContractsService } from '../contracts/contracts.service';
import { ConsentRecord } from '../expedientes/entities/consent-record-v2.entity';
import { ContactAttempt } from '../expedientes/entities/contact-attempt.entity';
import { CoverageCheck } from '../expedientes/entities/coverage-check.entity';
import { CrmConversionFailure } from '../expedientes/entities/crm-conversion-failure.entity';
import { ExpedienteRecord } from '../expedientes/entities/expediente-record.entity';
import { StatusChange } from '../expedientes/entities/status-change.entity';
import { CrmContractImpersonationAdapter } from '../privacy-adapters/crm-contract-impersonation.adapter';
import { CrmContractStandingReadAdapter } from '../privacy-adapters/crm-contract-standing-read.adapter';
import { CrmTitularErasureParticipant } from '../privacy-adapters/titular-erasure/crm-titular-erasure.participant';
import { Subscriber } from '../subscribers/entities/subscriber.entity';
import { SubscriberCreationService } from '../subscribers/subscriber-creation.service';
import { SubscriberFiscalCompletenessService } from '../subscribers/subscriber-fiscal-completeness.service';
import { SubscriberStatusTransitionService } from '../subscribers/subscriber-status-transition.service';
import { SubscribersService } from '../subscribers/subscribers.service';
import { VatTreatmentService } from '../subscribers/vat-treatment.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

/**
 * Cerrojos de la supresión frente a altas y conversiones simultáneas, y rol de proveedor, contra
 * PostgreSQL real con conexiones distintas. Datos ficticios.
 */
const describeWithDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const keyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const key = Buffer.from(keyHex, 'hex');
const { CC } = DocumentTypeParty;
const VENCIDO = '2015-03-01T12:00:00Z';

jest.setTimeout(300_000);

describeWithDb('Cerrojos de la supresión del titular en PostgreSQL real', () => {
  const schemaName = ephemeralSchemaName('tenant_erasure_locks_');
  const s = `"${schemaName}"`;
  const tenantId = randomUUID();
  const tenantSlug = `erasure-locks-${schemaName.slice(-10)}`;
  const actorId = randomUUID();
  const legalTextId = randomUUID();

  let dataSource: DataSource;
  let requests: PrivacyRequestsService;
  let engine: RetentionExpiryService;
  let erasure: ReturnType<typeof createErasureAdapter>;
  let conversion: SubscriberCreationService;
  let partyWrite: PartyWriteAdapter;
  let roles: PartyRoleService;
  let contracts: ContractsService;
  /** Se ejecuta dentro del alta del contrato, con el suscriptor tomado y la marca ya comprobada. */
  let duringContract: (manager: EntityManager) => Promise<void> = async () => undefined;
  let partyAccess: PartyTitularAccessService;

  const inTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug }, operation);
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await dataSource.query(sql, params)) as T[];
  const hmac = (document: string) => hmacPii(document, key);
  const settle = <T>(pending: Promise<T>) =>
    pending.then(
      (value) => ({ value, error: undefined }),
      (error: unknown) => ({ value: undefined, error: error as Record<string, unknown> }),
    );
  /** Código de dominio o de PostgreSQL: un 40P01 se ve tal cual. */
  const codeOf = (error: unknown) => {
    const source = error as { response?: { code?: string }; code?: string; message?: string };
    return source?.response?.code ?? source?.code ?? source?.message;
  };

  /** Transacción de otra sesión que retiene lo que tome `sql` hasta `release`. */
  async function hold(sql: string, params: unknown[] = []) {
    const runner = dataSource.createQueryRunner();
    await runner.startTransaction();
    await runner.query(`SET LOCAL search_path TO ${s}, public`);
    await runner.query(sql, params);
    const [{ pid }] = (await runner.query('SELECT pg_backend_pid() AS pid')) as [{ pid: number }];
    return {
      pid,
      runner,
      release: async () => {
        if (runner.isReleased) return;
        if (runner.isTransactionActive) await runner.commitTransaction();
        await runner.release();
      },
    };
  }

  /** Espera a que otra sesión quede detenida por `blockerPid` y devuelve su pid. */
  async function waitBlockedBy(blockerPid: number): Promise<number> {
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      const [row] = await q<{ pid: number }>(
        `SELECT pid FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
            AND $1 = ANY(pg_blocking_pids(pid)) LIMIT 1`,
        [blockerPid],
      );
      if (row) return row.pid;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('Nadie quedó esperando el cerrojo.');
  }

  async function insertParty(document: string | null, deleted = false): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO ${s}.party (id, party_type, document_type, document_number, display_name,
         document_number_hmac, deleted_at)
       VALUES ($1, 'NATURAL', 'CC', $2, 'Titular ficticio', $3, $4)`,
      [
        id,
        encryptAes256Gcm(document ?? 'sintetico', key),
        document && hmac(document),
        deleted ? new Date() : null,
      ],
    );
    return id;
  }

  async function insertSubscriber(
    partyId: string | null,
    status: 'TERMINATED' | 'DRAFT',
    terminatedAt: string | null,
    runner: Pick<QueryRunner, 'query'> = dataSource as never,
    document: string | null = null,
  ): Promise<string> {
    const id = randomUUID();
    await runner.query(
      `INSERT INTO ${s}.subscribers
         (id, tenant_id, party_id, person_type, customer_segment, document_type,
          document_number_encrypted, first_name, last_name, stratum, email_encrypted,
          phone_encrypted, vat_treatment, tax_regime, vat_responsibility, address, created_by,
          rut_responsibilities)
       VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', $5, 'Nombre ficticio',
         'Apellido ficticio', 3, 'sintetico', 'sintetico', 'STANDARD', 'SIMPLIFIED', 'RESPONSABLE',
         'Dirección ficticia', $4, '{O-13}')`,
      [id, tenantId, partyId, actorId, document ? encryptAes256Gcm(document, key) : 'sintetico'],
    );
    await runner.query(
      `INSERT INTO ${s}.contracts (id, tenant_id, subscriber_id, plan_id, plan_snapshot_json, status,
         terminated_at, additional_product_ids, additional_service_ids)
       VALUES ($1, $2, $3, 'plan-sintetico', '{}'::jsonb, $4, $5, '{}', '{}')`,
      [randomUUID(), tenantId, id, status, terminatedAt],
    );
    return id;
  }

  /** Oportunidad lista para convertir, con la autorización que exige el alta. */
  async function insertOpportunity(document: string): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO ${s}.expediente_records (id, tenant_id, status, full_name, first_name, last_name,
         document_type, person_type, stratum, document_number_encrypted, document_number_hmac,
         email_primary_encrypted, phone_primary_encrypted, address, municipality, created_by)
       VALUES ($1, $2, $3, 'Persona ficticia', 'Persona', 'Ficticia', 'CC', 'PERSONA_NATURAL', 2, $4,
         $5, $6, $7, 'Dirección ficticia', 'Municipio ficticio', $8)`,
      [
        id,
        tenantId,
        ExpedienteStatus.LISTO_PARA_INSTALACION,
        encryptAes256Gcm(document, key),
        hmac(document),
        encryptAes256Gcm('titular@example.invalid', key),
        encryptAes256Gcm('3000000000', key),
        actorId,
      ],
    );
    await runInTenantSchema(dataSource, schemaName, (qr) =>
      qr.manager.save(
        ConsentRecord,
        Object.assign(new ConsentRecord(), {
          tenantId,
          expedienteId: id,
          legacyProspectId: id,
          consentType: ConsentType.TRATAMIENTO_DATOS,
          status: ConsentStatus.ACEPTADO,
          legacyAccepted: true,
          channel: 'WEB',
          obtainedAt: new Date('2026-10-01T12:00:00Z'),
          ipAddress: '127.0.0.1',
          legalTextVersion: 'privacy-v1',
        }),
      ),
    );
    return id;
  }

  /** Supresión en trámite, lista para resolver o rechazar. */
  async function openSuppression(
    partyId: string,
    document: string,
    requesterKind: 'TITULAR' | 'APODERADO' = 'TITULAR',
  ): Promise<string> {
    const created = await inTenant(() =>
      requests.create(
        {
          kind: 'CONSULTA',
          right: 'SUPRIMIR',
          requesterKind,
          requesterName: 'Solicitante ficticio',
          requesterDocumentType: CC,
          requesterDocument: document,
          requesterContact: 'solicitante@example.invalid',
          identityVerificationMethod: 'DOCUMENTO_PRESENCIAL',
          partyId,
        },
        actorId,
      ),
    );
    const { id } = created.request;
    await inTenant(() => requests.transition(id, 'complete', {}, actorId));
    return id;
  }

  /** Supresión negada por deber legal con la ficha bloqueada, para el motor. */
  async function rejectedSuppression(partyId: string, document: string): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO ${s}.data_subject_requests
         (id, requester_kind, kind, "right", status, received_at, due_at, party_id,
          identity_verification_method, identity_verified_at, identity_verified_by, legal_basis,
          requester_document_hmac, requester_document_type, resolved_at)
       VALUES ($1, 'TITULAR', 'CONSULTA', 'SUPRIMIR', 'NO_PROCEDENTE', '2020-05-10T12:00:00Z',
         '2020-05-30', $2, 'DOCUMENTO_PRESENCIAL', '2020-05-20T12:00:00Z', $3,
         'DEBER_LEGAL_CONSERVACION', $4, 'CC', '2020-06-01T12:00:00Z')`,
      [id, partyId, actorId, hmac(document)],
    );
    await q(
      `INSERT INTO ${s}.party_privacy_marks (party_id, mark, event, request_id, actor_id)
       VALUES ($1, 'DATOS_BLOQUEADOS', 'OPEN', $2, $3)`,
      [partyId, id, actorId],
    );
    return id;
  }

  const resolve = (id: string, expedienteIds: string[], additionalPartyIds: string[] = []) =>
    inTenant(() =>
      requests.transition(
        id,
        'resolve',
        {
          responseText: 'Respuesta ficticia.',
          responseChannel: 'EMAIL',
          erasure: { confirm: true, expedienteIds, additionalPartyIds },
        },
        actorId,
      ),
    );
  const reject = (id: string) =>
    inTenant(() =>
      requests.transition(
        id,
        'reject',
        {
          responseText: 'Respuesta ficticia.',
          responseChannel: 'EMAIL',
          legalBasis: 'DEBER_LEGAL_CONSERVACION',
        },
        actorId,
      ),
    );
  const runEngine = () =>
    runInTenantSchema(dataSource, schemaName, (qr) =>
      inTenant(() =>
        engine.runTenantBatch(qr.manager, { mode: 'apply', actorId, runId: randomUUID() }),
      ),
    );
  const engineReason = async (partyId: string) =>
    (
      await q<{ estado: string; reason_code: string | null }>(
        `SELECT estado, reason_code FROM ${s}.privacy_retention_expiry_runs
          WHERE tipo = 'TITULAR' AND target_id = $1`,
        [partyId],
      )
    )[0];
  const runCli = (id: string, expedienteIds: string[], mode: 'apply' | 'dry-run' = 'apply') =>
    anonymizeTitularInTenantSchema(
      dataSource,
      schemaName,
      id,
      expedienteIds,
      false,
      { hashKey: key, activeEncryptionKey: key, previousEncryptionKey: null },
      mode,
    );
  const convert = (expedienteId: string) =>
    inTenant(() => conversion.createFromExpediente(expedienteId, actorId));
  const erased = async (table: 'party' | 'expediente_records', id: string) =>
    (
      await q<{ erased: boolean }>(
        `SELECT anonymized_at IS NOT NULL AS erased FROM ${s}.${table} WHERE id = $1`,
        [id],
      )
    )[0]?.erased;
  const marksOf = async (partyId: string) =>
    (
      await q<{ event: string }>(
        `SELECT event FROM ${s}.party_privacy_marks WHERE party_id = $1 AND mark = 'DATOS_BLOQUEADOS'`,
        [partyId],
      )
    ).map((row) => row.event);

  beforeAll(async () => {
    const databaseName = process.env['DB_NAME'] ?? '';
    if (!allowedDatabaseName.test(databaseName)) {
      throw new Error('Cerrojos de supresión: DB_NAME debe ser test o iwana_it_*.');
    }
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? '127.0.0.1',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5432', 10),
      username: credentials.username,
      password: credentials.password,
      database: databaseName,
      entities: [
        AuditLog,
        Party,
        PartyRole,
        PartyContact,
        Subscriber,
        ExpedienteRecord,
        ContactAttempt,
        ConsentRecord,
        Contract,
        CoverageCheck,
        StatusChange,
        SalesAttribution,
        CrmConversionFailure,
        DataAuthorizationEntity,
        LegalTextEntity,
        PartyPrivacyMarkEntity,
      ],
      migrations: [],
      synchronize: false,
      logging: false,
      extra: {
        max: 8,
        min: 1,
        connectionTimeoutMillis: 5_000,
        // Nada se queda colgado: una espera sin fin falla como 55P03.
        options: '-c lock_timeout=15000',
      },
    });
    await dataSource.initialize();
    await dataSource.query(`CREATE SCHEMA ${s}`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Cerrojos de supresión sintético', $2, $3, 'ACTIVE', 'locks@example.invalid')`,
      [tenantId, tenantSlug, schemaName],
    );
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    await q(
      `INSERT INTO ${s}.legal_texts (id, type, version, sha256, content, published_at)
       VALUES ($1, 'AUTORIZACION', 'privacy-v1', repeat('a', 64), 'Texto ficticio', now())`,
      [legalTextId],
    );

    const config = new ConfigService({
      MFA_ENCRYPTION_KEY: keyHex,
      PII_ENCRYPTION_KEY: keyHex,
      PII_HASH_KEY: keyHex,
    });
    const audit = new AuditService(dataSource, { log: jest.fn() } as never);
    erasure = createErasureAdapter(config);
    const standing = new CrmContractStandingReadAdapter(new CrmTitularErasureParticipant(config));
    const billing = new BillingStandingReadAdapter();
    const pqr = new PqrRetentionReadAdapter();
    const titularParties = new TitularPartyReadAdapter(config);
    const marks = new PrivacyMarksAdapter(dataSource);
    const authorizations = new PrivacyAuthorizationAdapter(dataSource);
    requests = new PrivacyRequestsService(
      dataSource,
      config,
      audit,
      new CrmContractImpersonationAdapter(dataSource, new EventEmitter2(), audit),
      standing,
      { findOne: jest.fn() } as never,
      { getEffectivePermissionsForUser: jest.fn(async () => []) } as never,
      erasure,
      billing,
      pqr,
      undefined,
      titularParties,
    );
    engine = new RetentionExpiryService(
      new ConservationDutyService(standing, billing, pqr),
      standing,
      erasure,
      audit as never,
      pqr,
      titularParties,
    );
    partyWrite = new PartyWriteAdapter(config, marks);
    roles = new PartyRoleService(dataSource);
    contracts = new ContractsService(
      dataSource,
      {
        getPlanById: async () => ({ isActive: true }),
        createSnapshot: async (
          _tenantId: string,
          _schemaName: string,
          planId: string,
          _segment: string,
          { manager }: { manager: EntityManager },
        ) => {
          await duringContract(manager);
          return {
            planId,
            name: 'Plan ficticio',
            monthlyPrice: 0,
            installationFee: 0,
            snapshotAt: new Date(),
          };
        },
        getItemVatTreatments: async () => [],
      } as never,
      {} as never,
      audit,
      {} as never,
      config,
      new SubscriberFiscalCompletenessService(),
      {} as never,
      authorizations,
      marks,
    );
    partyAccess = new PartyTitularAccessService(dataSource, marks, audit);
    conversion = new SubscriberCreationService(
      dataSource,
      config,
      new SubscribersService(
        dataSource,
        config,
        new VatTreatmentService(),
        new SubscriberStatusTransitionService(
          dataSource,
          audit,
          new SubscriberFiscalCompletenessService(),
          authorizations,
        ),
        audit,
        partyWrite,
        { getPlansByIds: async () => new Map() } as never,
        authorizations,
        authorizations,
        new LegalTextsService(dataSource, audit),
        marks,
      ),
      new EventEmitter2(),
      audit,
    );
  }, 180_000);

  // El motor recorre todas las fichas bloqueadas: las de los casos anteriores lo harían cada vez más lento.
  beforeEach(() =>
    q(
      `INSERT INTO ${s}.party_privacy_marks (party_id, mark, event, actor_id, occurred_at)
       SELECT DISTINCT party_id, mark, 'CLOSE', $1::uuid, clock_timestamp()
         FROM ${s}.party_privacy_marks WHERE mark = 'DATOS_BLOQUEADOS' AND event = 'OPEN'`,
      [actorId],
    ),
  );

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    if (!/^tenant_erasure_locks_itx[0-9a-z]{8}[a-f0-9]{8}$/u.test(schemaName)) {
      throw new Error('Schema de limpieza inválido.');
    }
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  const newDocument = () => String(randomInt(100_000_000, 999_999_999));

  const ensureParty = (document: string, runner: QueryRunner) =>
    inTenant(() =>
      partyWrite.ensurePartyWithRole(
        {
          partyType: PartyType.NATURAL,
          documentType: CC,
          documentNumber: document,
          displayName: 'Persona ficticia',
        },
        PartyRoleType.CUSTOMER,
        { manager: runner.manager, actorUserId: actorId },
      ),
    );
  const createContract = (subscriberId: string) =>
    inTenant(() =>
      contracts.create(
        { subscriberId, planId: randomUUID(), expectedMonthlyPrice: 0 } as never,
        actorId,
      ),
    );
  const authorize = (partyId: string) =>
    q(
      `INSERT INTO ${s}.data_authorizations
         (party_id, purpose, kind, granted, channel, legal_text_id, captured_by, captured_at)
       VALUES ($1, 'TRATAMIENTO_CONTRACTUAL', 'GRANT', true, 'PRESENCIAL', $2, $3, now())`,
      [partyId, legalTextId, actorId],
    );
  /** Alta de contrato detenida con el suscriptor tomado; devuelve su pid. */
  function pauseContract() {
    let resume = () => undefined as void;
    const paused = new Promise<void>((done) => (resume = done));
    const pid = new Promise<number>((done) => {
      duringContract = async (manager) => {
        const [row] = (await manager.query('SELECT pg_backend_pid() AS pid')) as [{ pid: number }];
        done(row.pid);
        await paused;
      };
    });
    return { pid, resume };
  }

  describe('rechazo por deber legal frente a un alta', () => {
    const VIGENTE = '2024-01-10T12:00:00Z';

    it('si gana el alta, el rechazo espera y decide con el contrato que ella dejó', async () => {
      const document = newDocument();
      const partyId = await insertParty(document);
      await insertSubscriber(partyId, 'TERMINATED', VIGENTE);
      const id = await openSuppression(partyId, document);

      const signUp = await hold('SELECT 1');
      try {
        await ensureParty(document, signUp.runner);
        await insertSubscriber(partyId, 'DRAFT', null, signUp.runner);
        const rejection = settle(reject(id));
        const first = await Promise.race([
          waitBlockedBy(signUp.pid).then(() => 'espera'),
          rejection.then(() => 'termina'),
        ]);
        await signUp.release();
        const { error } = await rejection;

        expect(first).toBe('espera');
        expect(codeOf(error)).toContain('fundamento');
        expect(await marksOf(partyId)).toEqual([]);
      } finally {
        await signUp.release();
      }
    });

    it('si gana el rechazo, el alta espera y se niega', async () => {
      const document = newDocument();
      const partyId = await insertParty(document);
      await insertSubscriber(partyId, 'TERMINATED', VIGENTE);
      const id = await openSuppression(partyId, document);

      // Detiene el rechazo con la marca ya abierta y sin confirmar.
      const gate = await hold(`LOCK TABLE ${s}.data_subject_request_events IN SHARE MODE`);
      const signUp = await hold('SELECT 1');
      try {
        const rejection = settle(reject(id));
        const rejectionPid = await waitBlockedBy(gate.pid);
        const second = settle(ensureParty(document, signUp.runner));
        const first = await Promise.race([
          waitBlockedBy(rejectionPid).then(() => 'espera'),
          second.then(() => 'termina'),
        ]);
        await gate.release();

        expect((await rejection).error).toBeUndefined();
        expect(first).toBe('espera');
        expect(codeOf((await second).error)).toBe('PRIVACY_DATA_BLOCKED');
        expect(await marksOf(partyId)).toEqual(['OPEN']);
      } finally {
        await gate.release();
        await signUp.release();
      }
    });

    const contractsOf = async (subscriberId: string) =>
      (
        await q<{ status: string }>(
          `SELECT status FROM ${s}.contracts WHERE subscriber_id = $1 ORDER BY status`,
          [subscriberId],
        )
      ).map((row) => row.status);
    /** Titular con contrato terminado y autorización: se le puede vender y también rechazar. */
    async function arrangeCustomer() {
      const document = newDocument();
      const partyId = await insertParty(document);
      const subscriberId = await insertSubscriber(partyId, 'TERMINATED', VIGENTE);
      await authorize(partyId);
      return { partyId, subscriberId, id: await openSuppression(partyId, document) };
    }

    it('si gana un contrato nuevo del suscriptor, el rechazo espera y decide con él', async () => {
      const { partyId, subscriberId, id } = await arrangeCustomer();
      const { pid: contractPid, resume } = pauseContract();
      try {
        const contract = settle(createContract(subscriberId));
        const pid = await Promise.race([
          contractPid,
          contract.then(({ error }) => {
            throw error;
          }),
        ]);
        const rejection = settle(reject(id));
        const first = await Promise.race([
          waitBlockedBy(pid).then(() => 'espera'),
          rejection.then(() => 'termina'),
        ]);
        resume();

        expect((await contract).error).toBeUndefined();
        const { error } = await rejection;
        expect(first).toBe('espera');
        expect(codeOf(error)).toContain('fundamento');
        expect(await marksOf(partyId)).toEqual([]);
        expect(await contractsOf(subscriberId)).toEqual(['DRAFT', 'TERMINATED']);
      } finally {
        resume();
        duringContract = async () => undefined;
      }
    });

    it('si gana el rechazo, el contrato nuevo del suscriptor espera y se niega', async () => {
      const { partyId, subscriberId, id } = await arrangeCustomer();
      const gate = await hold(`LOCK TABLE ${s}.data_subject_request_events IN SHARE MODE`);
      try {
        const rejection = settle(reject(id));
        const rejectionPid = await waitBlockedBy(gate.pid);
        const contract = settle(createContract(subscriberId));
        const first = await Promise.race([
          waitBlockedBy(rejectionPid).then(() => 'espera'),
          contract.then(() => 'termina'),
        ]);
        await gate.release();

        expect((await rejection).error).toBeUndefined();
        expect(first).toBe('espera');
        expect(codeOf((await contract).error)).toBe('PRIVACY_DATA_BLOCKED');
        expect(await marksOf(partyId)).toEqual(['OPEN']);
        expect(await contractsOf(subscriberId)).toEqual(['TERMINATED']);
      } finally {
        await gate.release();
      }
    });

    it('toma también el suscriptor sin ficha que es del titular', async () => {
      const document = newDocument();
      const partyId = await insertParty(document);
      await insertSubscriber(partyId, 'TERMINATED', VIGENTE);
      const unlinkedId = await insertSubscriber(null, 'TERMINATED', VIGENTE, undefined, document);
      const id = await openSuppression(partyId, document);
      const writer = await hold('SELECT 1 FROM subscribers WHERE id = $1 FOR UPDATE', [unlinkedId]);
      try {
        const rejection = settle(reject(id));
        const first = await Promise.race([
          waitBlockedBy(writer.pid).then(() => 'espera'),
          rejection.then(() => 'termina'),
        ]);
        await writer.release();

        expect((await rejection).error).toBeUndefined();
        expect(first).toBe('espera');
      } finally {
        await writer.release();
        await q(`DELETE FROM ${s}.contracts WHERE subscriber_id = $1`, [unlinkedId]);
        await q(`DELETE FROM ${s}.subscribers WHERE id = $1`, [unlinkedId]);
      }
    });

    it('toma el suscriptor que dejó el alta mientras esperaba', async () => {
      const document = newDocument();
      const partyId = await insertParty(document);
      await insertSubscriber(partyId, 'TERMINATED', VIGENTE);
      const id = await openSuppression(partyId, document);
      const gate = await hold(`LOCK TABLE ${s}.data_subject_request_events IN SHARE MODE`);
      const signUp = await hold('SELECT 1');
      try {
        await ensureParty(document, signUp.runner);
        const newId = await insertSubscriber(partyId, 'TERMINATED', VIGENTE, signUp.runner);
        const rejection = settle(reject(id));
        await waitBlockedBy(signUp.pid);
        await signUp.release();
        await waitBlockedBy(gate.pid);

        const taken = await settle(
          q(`SELECT 1 FROM ${s}.subscribers WHERE id = $1 FOR UPDATE NOWAIT`, [newId]),
        );
        await gate.release();
        expect((await rejection).error).toBeUndefined();
        expect(codeOf(taken.error)).toBe('55P03');
      } finally {
        await gate.release();
        await signUp.release();
      }
    });

    it('toma también la ficha asignada que la búsqueda por documento no devuelve', async () => {
      const partyId = await insertParty(null);
      await insertSubscriber(partyId, 'TERMINATED', VIGENTE);
      const id = await openSuppression(partyId, newDocument(), 'APODERADO');

      const writer = await hold('SELECT 1 FROM party WHERE id = $1 FOR NO KEY UPDATE', [partyId]);
      try {
        const rejection = settle(reject(id));
        const first = await Promise.race([
          waitBlockedBy(writer.pid).then(() => 'espera'),
          rejection.then(() => 'termina'),
        ]);
        await writer.release();

        expect((await rejection).error).toBeUndefined();
        expect(first).toBe('espera');
      } finally {
        await writer.release();
      }
    });
  });

  describe.each(['API', 'motor', 'CLI'] as const)('supresión por %s y conversión', (source) => {
    async function arrange() {
      const document = newDocument();
      const partyId = await insertParty(document);
      await insertSubscriber(partyId, 'TERMINATED', VENCIDO);
      const expedienteId = await insertOpportunity(document);
      const id =
        source === 'motor'
          ? await rejectedSuppression(partyId, document)
          : await openSuppression(partyId, document);
      const erase = (): Promise<unknown> =>
        source === 'API'
          ? resolve(id, [expedienteId])
          : source === 'motor'
            ? runEngine()
            : runCli(id, [expedienteId]);
      return { document, partyId, expedienteId, erase };
    }

    it('con la conversión primero no hay interbloqueo', async () => {
      const { document, partyId, expedienteId, erase } = await arrange();
      // Detiene la conversión con su oportunidad tomada y antes de llegar a la ficha.
      const gate = await hold('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `party:CC:${hmac(document)}`,
      ]);
      try {
        const converted = settle(convert(expedienteId));
        const conversionPid = await waitBlockedBy(gate.pid);
        const erasure = settle(erase());
        await waitBlockedBy(conversionPid);
        await gate.release();
        const [conversionResult, erasureResult] = await Promise.all([converted, erasure]);

        if (source === 'motor') {
          // La ficha está bloqueada: la conversión se niega y el motor sigue.
          expect(codeOf(conversionResult.error)).toBe('PRIVACY_DATA_BLOCKED');
          expect(erasureResult.error).toBeUndefined();
          expect(await engineReason(partyId)).toEqual({ estado: 'COMPLETE', reason_code: null });
        } else {
          expect(conversionResult.error).toBeUndefined();
          expect(codeOf(erasureResult.error)).toBe('PRIVACY_ERASURE_CANDIDATES_CHANGED');
        }
        expect(await erased('party', partyId)).toBe(source === 'motor');
        expect(await erased('expediente_records', expedienteId)).toBe(source === 'motor');
      } finally {
        await gate.release();
      }
    });

    it('con la supresión primero no hay interbloqueo y la conversión se niega', async () => {
      const { partyId, expedienteId, erase } = await arrange();
      const gate = await hold('SELECT 1 FROM party WHERE id = $1 FOR NO KEY UPDATE', [partyId]);
      try {
        const erasure = settle(erase());
        const erasurePid = await waitBlockedBy(gate.pid);
        const converted = settle(convert(expedienteId));
        await waitBlockedBy(erasurePid);
        await gate.release();
        const [erasureResult, conversionResult] = await Promise.all([erasure, converted]);

        expect(erasureResult.error).toBeUndefined();
        expect(codeOf(conversionResult.error)).toBe('PRIVACY_TITULAR_ANONYMIZED');
        expect(await erased('party', partyId)).toBe(true);
        expect(await erased('expediente_records', expedienteId)).toBe(true);
      } finally {
        await gate.release();
      }
    });
  });

  describe('vencimiento de un prospecto con cambios simultáneos', () => {
    async function insertProspect(document: string, discardedAt = '2020-01-10') {
      const id = await insertOpportunity(document);
      await q(
        `UPDATE ${s}.expediente_records SET status = 'DESCARTADO', status_changed_at = $2 WHERE id = $1`,
        [id, discardedAt],
      );
      return id;
    }
    const outcomeOf = async (id: string) => ({
      erased: await erased('expediente_records', id),
      ledger: (await engineReason(id))?.estado,
    });
    const KEPT = { erased: false, ledger: undefined };
    const ERASED = { erased: true, ledger: 'COMPLETE' };
    /** Prospecto que ya fue cliente: su contrato y sus plazos vencieron. */
    async function formerCustomer(partyDocument?: string) {
      const document = newDocument();
      const partyId = await insertParty(partyDocument ?? document);
      const subscriberId = await insertSubscriber(
        partyId,
        'TERMINATED',
        VENCIDO,
        undefined,
        document,
      );
      await authorize(partyId);
      return { partyId, subscriberId, expedienteId: await insertProspect(document) };
    }
    /** Detiene al motor con todo tomado y sin confirmar. */
    async function pauseEngine() {
      let release = () => undefined as void;
      const paused = new Promise<void>((done) => (release = done));
      const anonymize = erasure.anonymize.bind(erasure);
      const taken = new Promise<number>((done) => {
        const spy = jest.spyOn(erasure, 'anonymize').mockImplementation(async (input, ctx) => {
          spy.mockRestore();
          const applied = await anonymize(input, ctx);
          const [row] = (await ctx.manager.query('SELECT pg_backend_pid() AS pid')) as [
            { pid: number },
          ];
          done(row.pid);
          await paused;
          return applied;
        });
      });
      const running = settle(runEngine());
      return { running, pid: await taken, release };
    }

    it.each([
      ['', async () => formerCustomer()],
      [' de un cliente cuya ficha tiene otro número', async () => formerCustomer(newDocument())],
      [
        ' de otro suscriptor de esa ficha',
        async () => {
          const customer = await formerCustomer(newDocument());
          const subscriberId = await insertSubscriber(customer.partyId, 'TERMINATED', VENCIDO);
          return { ...customer, subscriberId };
        },
      ],
    ])('un contrato en curso%s no se espera y el prospecto se conserva', async (_name, arrange) => {
      const { subscriberId, expedienteId } = await arrange();
      const { pid, resume } = pauseContract();
      try {
        const contract = settle(createContract(subscriberId));
        await Promise.race([pid, contract.then(({ error }) => Promise.reject(error))]);
        const { status } = await runEngine();
        expect(await outcomeOf(expedienteId)).toEqual(KEPT);
        expect(status).toBe('ATTENTION_REQUIRED');
        resume();
        expect((await contract).error).toBeUndefined();
        await runEngine();
        expect(await outcomeOf(expedienteId)).toEqual(KEPT);
      } finally {
        resume();
        duringContract = async () => undefined;
      }
    });

    describe('PQR en otra oportunidad con su número', () => {
      /** Lo que hace el alta de un ticket: toma la oportunidad y lo guarda. */
      const insertPqr = async (expedienteId: string, { runner }: { runner: QueryRunner }) => {
        await assertTitularWritable([{ type: 'EXPEDIENTE', id: expedienteId }], runner);
        await runner.query(
          `INSERT INTO ${s}.support_tickets
             (tenant_id, ticket_number, type, subject, requester_type, subject_type, subject_ref_id,
              created_by_user_id)
           VALUES ($1, $2, 'PQR', 'Asunto ficticio', 'EXTERNAL', 'EXPEDIENTE', $3, $4)`,
          [tenantId, `PQR-${expedienteId.slice(0, 8)}`, expedienteId, actorId],
        );
      };
      const twoOpportunities = async () => {
        const document = newDocument();
        return [await insertProspect(document), await insertOpportunity(document)] as const;
      };

      it('en curso no se espera y el prospecto se conserva', async () => {
        const [expedienteId, otherId] = await twoOpportunities();
        const ticket = await hold('SELECT 1');
        try {
          await insertPqr(otherId, ticket);
          await runEngine();
          expect(await outcomeOf(expedienteId)).toEqual(KEPT);
          await ticket.release();
          await runEngine();
          expect(await outcomeOf(expedienteId)).toEqual(KEPT);
        } finally {
          await ticket.release();
        }
      });

      it('posterior espera a que termine el vencimiento', async () => {
        const [expedienteId, otherId] = await twoOpportunities();
        const engineRun = await pauseEngine();
        const ticket = await hold('SELECT 1');
        try {
          const pqr = settle(insertPqr(otherId, ticket));
          await waitBlockedBy(engineRun.pid);
          await engineRun.release();
          expect((await engineRun.running).error).toBeUndefined();
          expect((await pqr).error).toBeUndefined();
          expect(await outcomeOf(expedienteId)).toEqual(ERASED);
        } finally {
          await engineRun.release();
          await ticket.release();
        }
      });

      it('entre la selección y el proceso lo conserva, sin dejar fila', async () => {
        const [expedienteId, otherId] = await twoOpportunities();
        const lock = erasure.tryLockProspect.bind(erasure);
        const spy = jest.spyOn(erasure, 'tryLockProspect').mockImplementation(async (...args) => {
          spy.mockRestore();
          const ticket = await hold('SELECT 1');
          await insertPqr(otherId, ticket);
          await ticket.release();
          return lock(...args);
        });
        try {
          expect((await runEngine()).counts.prospectos).toBe(0);
          expect(await outcomeOf(expedienteId)).toEqual(KEPT);
        } finally {
          spy.mockRestore();
        }
      });
    });

    it('un contrato posterior espera a que termine el vencimiento', async () => {
      const { subscriberId, expedienteId } = await formerCustomer();
      const engineRun = await pauseEngine();
      try {
        const contract = settle(createContract(subscriberId));
        await waitBlockedBy(engineRun.pid);
        await engineRun.release();
        expect((await engineRun.running).error).toBeUndefined();
        expect((await contract).error).toBeUndefined();
        expect(await outcomeOf(expedienteId)).toEqual(ERASED);
      } finally {
        await engineRun.release();
      }
    });

    it('un alta en curso no se espera y el prospecto se conserva', async () => {
      const document = newDocument();
      const expedienteId = await insertProspect(document);
      const signUp = await hold('SELECT 1');
      try {
        const { partyId } = (await ensureParty(document, signUp.runner)) as { partyId: string };
        await insertSubscriber(partyId, 'DRAFT', null, signUp.runner);
        await runEngine();
        expect(await outcomeOf(expedienteId)).toEqual(KEPT);
        await signUp.release();
        await runEngine();
        expect(await outcomeOf(expedienteId)).toEqual(KEPT);
      } finally {
        await signUp.release();
      }
    });

    it('un alta posterior espera a que termine el vencimiento', async () => {
      const document = newDocument();
      const expedienteId = await insertProspect(document);
      const engineRun = await pauseEngine();
      const signUp = await hold('SELECT 1');
      try {
        const party = settle(ensureParty(document, signUp.runner));
        await waitBlockedBy(engineRun.pid);
        await engineRun.release();
        expect((await engineRun.running).error).toBeUndefined();
        expect((await party).error).toBeUndefined();
        expect(await outcomeOf(expedienteId)).toEqual(ERASED);
      } finally {
        await engineRun.release();
        await signUp.release();
      }
    });

    it.each(['con ficha', 'sin ficha'])(
      'un cliente %s que aparece entre la selección y el proceso lo conserva, sin dejar fila',
      async (kind) => {
        const document = newDocument();
        const expedienteId = await insertProspect(document);
        const lock = erasure.tryLockProspect.bind(erasure);
        const spy = jest
          .spyOn(erasure, 'tryLockProspect')
          .mockImplementationOnce(async (...args) => {
            await insertSubscriber(
              kind === 'con ficha' ? await insertParty(document) : null,
              'DRAFT',
              null,
              undefined,
              document,
            );
            return lock(...args);
          });
        try {
          expect((await runEngine()).counts.prospectos).toBe(0);
          expect(await outcomeOf(expedienteId)).toEqual(KEPT);
        } finally {
          spy.mockRestore();
        }
      },
    );

    it('un fallo al tomar a uno queda registrado y no detiene a los demás', async () => {
      const failedId = await insertProspect(newDocument(), '2019-01-10');
      const nextId = await insertProspect(newDocument(), '2020-01-10');
      const spy = jest
        .spyOn(erasure, 'tryLockProspect')
        .mockImplementationOnce(async (_scope, { manager }) => {
          await manager.query('SELECT 1 / 0');
          return true;
        });
      try {
        await runEngine();
        expect(await outcomeOf(failedId)).toEqual({ erased: false, ledger: 'FAILED' });
        expect(await outcomeOf(nextId)).toEqual(ERASED);
      } finally {
        spy.mockRestore();
      }
    });

    it('un alta que toma a dos personas no se interbloquea con un lote que las tiene', async () => {
      const [first, second] = [newDocument(), newDocument()];
      const firstId = await insertProspect(first, '2019-01-10');
      const secondId = await insertProspect(second, '2020-01-10');
      const signUp = await hold('SELECT 1');
      try {
        // El alta de una empresa toma a la persona jurídica y después a su representante.
        await ensureParty(second, signUp.runner);
        const engineRun = await pauseEngine();
        const representative = settle(ensureParty(first, signUp.runner));
        await waitBlockedBy(engineRun.pid);
        await engineRun.release();
        expect((await engineRun.running).error).toBeUndefined();
        expect((await representative).error).toBeUndefined();
        expect(await outcomeOf(firstId)).toEqual(ERASED);
        expect(await outcomeOf(secondId)).toEqual(KEPT);
      } finally {
        await signUp.release();
      }
    });
  });

  describe('rol de proveedor sin perfil', () => {
    const insertRole = async (partyId: string, role: string, validTo: string | null) => {
      const id = randomUUID();
      await q(
        `INSERT INTO ${s}.party_role (id, party_id, role, status, valid_from, valid_to)
         VALUES ($1, $2, $3, 'ACTIVE', now() - interval '2 days', now() + $4::interval)`,
        [id, partyId, role, validTo],
      );
      return id;
    };
    const preview = (id: string) => inTenant(() => requests.erasurePreview(id));
    const removeRole = (partyId: string, roleId: string) =>
      inTenant(() =>
        roles.deactivate(
          partyId,
          roleId,
          partyAccess.roleRemovalGuard(
            partyId,
            roleId,
            { sub: actorId },
            { ip: '127.0.0.1', headers: {} },
          ),
        ),
      );

    /** Titular vencido con lo que añada `seed`: lo resuelven el motor y el CLI. */
    async function engineAndCliDecide(
      blocks: boolean,
      seed: (partyId: string) => Promise<unknown>,
    ): Promise<void> {
      const own = async () => {
        const number = newDocument();
        const ownId = await insertParty(number);
        await insertSubscriber(ownId, 'TERMINATED', VENCIDO);
        await seed(ownId);
        return { number, ownId };
      };
      const forEngine = await own();
      await rejectedSuppression(forEngine.ownId, forEngine.number);
      await runEngine();
      expect(await engineReason(forEngine.ownId)).toEqual(
        blocks
          ? { estado: 'ATTENTION_REQUIRED', reason_code: 'SUPPLIER_LINKED' }
          : { estado: 'COMPLETE', reason_code: null },
      );

      const forCli = await own();
      const cliRequest = await openSuppression(forCli.ownId, forCli.number);
      const dryRun = await settle(runCli(cliRequest, [], 'dry-run'));
      expect(codeOf(dryRun.error)).toBe(blocks ? 'PRIVACY_ERASURE_SUPPLIER_PROFILE' : undefined);
      const cli = await settle(runCli(cliRequest, []));
      expect(codeOf(cli.error)).toBe(blocks ? 'PRIVACY_ERASURE_SUPPLIER_PROFILE' : undefined);
      expect(await erased('party', forCli.ownId)).toBe(!blocks);
    }

    it.each([
      ['vigente', 'SUPPLIER', null, true, false],
      ['con fecha de fin futura', 'SUPPLIER', '1 day', true, false],
      ['vigente en la ficha adicional', 'SUPPLIER', null, true, true],
      ['terminado', 'SUPPLIER', '-1 day', false, false],
      ['solo de cliente', 'CUSTOMER', null, false, false],
    ])('%s: API, motor y CLI deciden igual', async (_, role, validTo, blocks, additional) => {
      const document = newDocument();
      const partyId = await insertParty(document);
      const otherId = additional ? await insertParty(document, true) : null;
      await insertSubscriber(partyId, 'TERMINATED', VENCIDO);
      await insertRole(otherId ?? partyId, role, validTo);
      const id = await openSuppression(partyId, document);

      expect((await preview(id)).blockers).toEqual(blocks ? ['SUPPLIER_PROFILE_LINKED'] : []);
      const { error } = await settle(resolve(id, [], otherId ? [otherId] : []));
      expect(codeOf(error)).toBe(blocks ? 'PRIVACY_ERASURE_SUPPLIER_PROFILE' : undefined);
      expect(await erased('party', partyId)).toBe(!blocks);
      // El motor y el CLI no alcanzan otras fichas: las rechazan antes o no las buscan.
      if (additional) return;

      await engineAndCliDecide(blocks, (ownId) => insertRole(ownId, role, validTo));
    });

    it('desactivar el rol con la supresión abierta permite resolverla', async () => {
      const document = newDocument();
      const partyId = await insertParty(document);
      await insertSubscriber(partyId, 'TERMINATED', VENCIDO);
      const roleId = await insertRole(partyId, 'SUPPLIER', null);
      const id = await openSuppression(partyId, document);
      expect((await preview(id)).blockers).toEqual(['SUPPLIER_PROFILE_LINKED']);

      await removeRole(partyId, roleId);

      expect((await preview(id)).blockers).toEqual([]);
      await resolve(id, []);
      expect(await erased('party', partyId)).toBe(true);
    });

    const insertOrder = (partyId: string, status: string) =>
      q(
        `INSERT INTO ${s}.purchase_orders (tenant_id, order_number, party_ref_id, status)
         VALUES ($1, left($2, 40), $3, $4)`,
        [tenantId, `OC-${randomUUID()}`, partyId, status],
      );
    const insertProfile = (partyId: string) =>
      q(
        `INSERT INTO ${s}.supplier_profiles (tenant_id, party_ref_id, party_role_id, supplier_code)
         VALUES ($1, $2, $3, $4)`,
        [tenantId, partyId, randomUUID(), randomUUID().slice(0, 20)],
      );
    const insertCounterPurchase = (partyId: string) =>
      q(
        `INSERT INTO ${s}.stock_movements
           (tenant_id, movement_number, origin, origin_context, origin_ref_id, idempotency_key)
         VALUES ($1, left($2, 40), 'COUNTER_PURCHASE', 'inventory.counter-purchase', $3, $2)`,
        [tenantId, randomUUID(), partyId],
      );
    /** Solicitud con una línea que sugiere a la ficha; `extra` cuelga de ella el resto. */
    const insertRequest = async (
      partyId: string,
      status: string,
      extra: (requestId: string, lineId: string) => Promise<unknown> = async () => undefined,
    ) => {
      const requestId = randomUUID();
      const lineId = randomUUID();
      await q(
        `INSERT INTO ${s}.purchase_requests
           (id, tenant_id, request_number, title, status, requested_by_user_id)
         VALUES ($1, $2, gen_random_uuid()::text, 'Solicitud ficticia', $3, $4)`,
        [requestId, tenantId, status, actorId],
      );
      await q(
        `INSERT INTO ${s}.purchase_request_lines (id, tenant_id, purchase_request_id, source_kind,
           free_text_description, quantity_requested, unit_of_measure, suggested_party_ref_id)
         VALUES ($1, $2, $3, 'FREE_TEXT', 'Línea ficticia', 1, 'UND', $4)`,
        [lineId, tenantId, requestId, partyId],
      );
      await extra(requestId, lineId);
    };
    const quote = (partyId: string) => (requestId: string) =>
      q(
        `INSERT INTO ${s}.supplier_quotes
           (tenant_id, purchase_request_id, party_ref_id, quote_number, amount, payable_amount, currency)
         VALUES ($1, $2, $3, 'COT-FICTICIA', 1, 1, 'COP')`,
        [tenantId, requestId, partyId],
      );
    const invitation = (partyId: string) => async (requestId: string) => {
      const rfqId = randomUUID();
      await q(
        `INSERT INTO ${s}.purchase_rfqs (id, tenant_id, purchase_request_id, rfq_number)
         VALUES ($1, $2, $3, gen_random_uuid()::text)`,
        [rfqId, tenantId, requestId],
      );
      await q(
        `INSERT INTO ${s}.purchase_rfq_invitations (tenant_id, rfq_id, party_ref_id)
         VALUES ($1, $2, $3)`,
        [tenantId, rfqId, partyId],
      );
    };
    const award = (partyId: string) => (_requestId: string, lineId: string) =>
      q(
        `INSERT INTO ${s}.purchase_request_line_awards
           (tenant_id, purchase_request_line_id, awarded_party_ref_id, awarded_quantity)
         VALUES ($1, $2, $3, 1)`,
        [tenantId, lineId, partyId],
      );

    type Seed = (partyId: string) => Promise<unknown>;
    it.each<[string, boolean, Seed]>([
      ['orden en borrador', true, (id) => insertOrder(id, 'DRAFT')],
      ['orden recibida', true, (id) => insertOrder(id, 'FULLY_RECEIVED')],
      ['orden cerrada', true, (id) => insertOrder(id, 'CLOSED')],
      ['orden cancelada', false, (id) => insertOrder(id, 'CANCELLED')],
      ['compra de mostrador', true, insertCounterPurchase],
      [
        'invitación en solicitud abierta',
        true,
        (id) => insertRequest(id, 'PENDING_QUOTES', invitation(id)),
      ],
      [
        'cotización en solicitud abierta',
        true,
        (id) => insertRequest(id, 'PENDING_APPROVAL', quote(id)),
      ],
      [
        'adjudicación en solicitud aprobada',
        true,
        (id) => insertRequest(id, 'APPROVED', award(id)),
      ],
      [
        'cotización, invitación y adjudicación en solicitudes terminadas',
        false,
        async (id) => {
          await insertRequest(id, 'REJECTED', quote(id));
          await insertRequest(id, 'CANCELLED', invitation(id));
          await insertRequest(id, 'CONVERTED_TO_PO', award(id));
        },
      ],
      ['solo sugerida en una solicitud abierta', false, (id) => insertRequest(id, 'DRAFT')],
    ])('sin rol ni perfil, %s: frena=%s en API, motor y CLI', async (_, blocks, seed) => {
      const document = newDocument();
      const partyId = await insertParty(document);
      await insertSubscriber(partyId, 'TERMINATED', VENCIDO);
      await seed(partyId);
      const id = await openSuppression(partyId, document);

      expect((await preview(id)).blockers).toEqual(blocks ? ['SUPPLIER_PROFILE_LINKED'] : []);
      const { error } = await settle(resolve(id, []));
      expect(codeOf(error)).toBe(blocks ? 'PRIVACY_ERASURE_SUPPLIER_PROFILE' : undefined);
      expect(await erased('party', partyId)).toBe(!blocks);

      await engineAndCliDecide(blocks, seed);
    });

    async function blockedSupplier() {
      const document = newDocument();
      const partyId = await insertParty(document);
      await insertSubscriber(partyId, 'TERMINATED', VENCIDO);
      const roleId = await insertRole(partyId, 'SUPPLIER', null);
      await rejectedSuppression(partyId, document);
      return { partyId, roleId };
    }

    it.each<[string, boolean, Seed]>([
      ['sin compras se anonimiza', true, async () => undefined],
      ['con una orden cancelada se anonimiza', true, (id) => insertOrder(id, 'CANCELLED')],
      ['con una orden abierta sigue frenada', false, (id) => insertOrder(id, 'APPROVED')],
      ['con una orden cerrada sigue frenada', false, (id) => insertOrder(id, 'CLOSED')],
      ['con perfil sigue frenada', false, insertProfile],
    ])('ficha bloqueada a la que se quita el rol: %s', async (_, completes, seed) => {
      const { partyId, roleId } = await blockedSupplier();
      await seed(partyId);
      const pending = { estado: 'ATTENTION_REQUIRED', reason_code: 'SUPPLIER_LINKED' };
      await runEngine();
      expect(await engineReason(partyId)).toEqual(pending);

      await removeRole(partyId, roleId);
      await runEngine();

      expect(await engineReason(partyId)).toEqual(
        completes ? { estado: 'COMPLETE', reason_code: null } : pending,
      );
      expect(await erased('party', partyId)).toBe(completes);
    });

    it.each(['el retiro del rol', 'el motor'])(
      'si gana %s, el otro espera sin interbloqueo y la ficha termina anonimizada',
      async (first) => {
        const { partyId, roleId } = await blockedSupplier();
        // El retiro toma la ficha y se detiene en su rol; el motor, en otra ficha del mismo lote.
        const other = newDocument();
        const otherId = await insertParty(other);
        await insertSubscriber(otherId, 'TERMINATED', VENCIDO);
        await rejectedSuppression(otherId, other);
        const gate = await (first === 'el motor'
          ? hold(`SELECT 1 FROM party WHERE id = $1 FOR UPDATE`, [otherId])
          : hold(`SELECT 1 FROM party_role WHERE id = $1 FOR UPDATE`, [roleId]));
        const start = {
          'el retiro del rol': () => settle<unknown>(removeRole(partyId, roleId)),
          'el motor': () => settle<unknown>(runEngine()),
        };
        try {
          const winner = start[first as keyof typeof start]();
          await waitBlockedBy(gate.pid);
          const loser = (first === 'el motor' ? start['el retiro del rol'] : start['el motor'])();
          await new Promise((done) => setTimeout(done, 500));
          await gate.release();
          expect([codeOf((await winner).error), codeOf((await loser).error)]).toEqual([
            undefined,
            undefined,
          ]);
        } finally {
          await gate.release();
        }

        await runEngine();
        expect(await erased('party', partyId)).toBe(true);
        expect(await erased('party', otherId)).toBe(true);
      },
    );
  });
});
