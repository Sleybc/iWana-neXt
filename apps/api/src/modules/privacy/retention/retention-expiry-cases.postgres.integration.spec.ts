import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import supertest from 'supertest';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { DataSource, type QueryRunner } from 'typeorm';
import { resolveMigrationDbCredentials, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  dataSubjectRequestDetailSchema,
  dataSubjectRequestSummarySchema,
  requestStatusSchema,
  type RequestSummary,
  DocumentTypeParty,
  erasurePreviewSchema,
  listRetentionCasesQuerySchema,
  normalizeDocumentNumber,
  retentionCaseListSchema,
  retentionCaseResultSchema,
  type ListRetentionCasesQuery,
  type RetentionDecisionReason,
} from '@iwana/shared';
import { createErasureAdapter } from '../../../cli/anonymize-titular';
import { encryptAes256Gcm } from '../../../common/crypto/aes-gcm.util';
import { hmacPii } from '../../../common/crypto/pii-hash-key.util';
import { PqrRetentionReadAdapter } from '../../assurance/privacy/pqr-retention-read.adapter';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { AuditService } from '../../audit/audit.service';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { BillingStandingReadAdapter } from '../../billing/privacy/billing-standing-read.adapter';
import { CrmContractStandingReadAdapter } from '../../crm/privacy-adapters/crm-contract-standing-read.adapter';
import { CrmTitularErasureParticipant } from '../../crm/privacy-adapters/titular-erasure/crm-titular-erasure.participant';
import { TitularPartyReadAdapter } from '../../parties/privacy/titular-party-read.adapter';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { PrivacyRequestsController } from '../requests/requests.controller';
import { PrivacyRequestsService } from '../requests/requests.service';
import { ConservationDutyService } from './conservation-duty.service';
import { RetentionExpiryCasesController } from './retention-expiry-cases.controller';
import { RetentionExpiryCasesService } from './retention-expiry-cases.service';
import { RetentionExpiryService } from './retention-expiry.service';

/**
 * Lista y decisión por caso de los datos vencidos. PostgreSQL real, schema efímero, datos ficticios.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const databaseName = process.env['DB_NAME'] ?? '';
if (dbAvailable && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(databaseName)) {
  throw new Error('Datos vencidos: DB_NAME debe ser test o iwana_it_*.');
}

jest.setTimeout(300_000);

describeWithDb('Datos vencidos: lista y decisión por caso (PostgreSQL)', () => {
  const schemaName = ephemeralSchemaName('tenant_expiry_cases_');
  const s = `"${schemaName}"`;
  const tenantId = randomUUID();
  const tenantSlug = `expiry-cases-${tenantId.slice(0, 8)}`;
  const actorId = randomUUID();
  const key = randomBytes(32);
  const newDocument = () => String(randomInt(100_000_000, 999_999_999));
  const hmac = (number: string) =>
    hmacPii(normalizeDocumentNumber(DocumentTypeParty.CC, number), key);
  let dataSource: DataSource;
  let engine: RetentionExpiryService;
  let cases: RetentionExpiryCasesService;
  let audit: AuditService;

  const context = { tenantId, schemaName, tenantSlug };
  const asTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run(context, operation);
  const inSchema = <T>(operation: (qr: QueryRunner) => Promise<T>): Promise<T> =>
    asTenant(() => runInTenantSchema(dataSource, schemaName, operation));
  const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    (await dataSource.query(text.replaceAll('{s}', s), params)) as T[];

  const classify = () =>
    inSchema((qr) =>
      engine.runTenantBatch(qr.manager, { mode: 'classify', actorId, runId: randomUUID() }),
    );
  const list = (query: Partial<ListRetentionCasesQuery> = {}) =>
    asTenant(() => cases.list(listRetentionCasesQuerySchema.parse(query)));
  const decide = (id: string, reason: RetentionDecisionReason = 'RETENTION_PERIOD_ENDED') =>
    asTenant(() => cases.anonymize(id, { reason, confirm: true }, actorId));
  const rejection = (code: string, extra: Record<string, unknown> = {}) => ({
    response: expect.objectContaining({ code, ...extra }) as unknown,
  });

  const caseOf = async (targetId: string) =>
    (
      await q<{ id: string; estado: string; reason: string | null }>(
        `SELECT id::text AS id, estado, reason_code AS reason
           FROM {s}.privacy_retention_expiry_runs WHERE target_id = $1`,
        [targetId],
      )
    )[0];
  const listed = async (targetId: string): Promise<string> => (await caseOf(targetId))!.id;
  const auditOf = (entityId: string) =>
    q<{ user_id: string; new_value: Record<string, unknown> }>(
      `SELECT user_id::text AS user_id, new_value FROM {s}.audit_logs
        WHERE entity_type = 'RetentionExpiryRun' AND entity_id = $1 ORDER BY created_at`,
      [entityId],
    );

  async function insertProspect(number = newDocument()): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO {s}.expediente_records
         (id, tenant_id, full_name, status, status_changed_at, created_by, document_type,
          document_number_encrypted, document_number_hmac)
       VALUES ($1, $2, 'Prospecto ficticio', 'DESCARTADO', '2020-01-10', $3, 'CC', $4, $5)`,
      [id, tenantId, actorId, encryptAes256Gcm(number, key), hmac(number)],
    );
    return id;
  }

  /** Titular bloqueado con el contrato terminado hace más de un plazo. */
  async function insertTitular() {
    const partyId = randomUUID();
    const subscriberId = randomUUID();
    const requestId = randomUUID();
    const number = newDocument();
    await q(
      `INSERT INTO {s}.party (id, party_type, document_type, document_number, display_name,
         document_number_hmac)
       VALUES ($1, 'NATURAL', 'CC', $2, 'Titular ficticio', $3)`,
      [partyId, encryptAes256Gcm(number, key), hmac(number)],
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
      [randomUUID(), tenantId, subscriberId],
    );
    await q(
      `INSERT INTO {s}.data_subject_requests
         (id, requester_kind, kind, "right", status, received_at, due_at, party_id,
          identity_verification_method, identity_verified_at, identity_verified_by,
          legal_basis, requester_document_type, requester_document_hmac, resolved_at)
       VALUES ($1, 'TITULAR', 'CONSULTA', 'SUPRIMIR', 'NO_PROCEDENTE', '2014-01-10', '2014-01-24',
         $2, 'DOCUMENTO_PRESENCIAL', '2014-01-11', $3, 'DEBER_LEGAL_CONSERVACION', 'CC', $4,
         '2014-01-20')`,
      [requestId, partyId, actorId, hmac(number)],
    );
    await q(
      `INSERT INTO {s}.party_privacy_marks (party_id, mark, event, request_id, actor_id)
       VALUES ($1, 'DATOS_BLOQUEADOS', 'OPEN', $2, $3)`,
      [partyId, requestId, actorId],
    );
    return { partyId, subscriberId, requestId };
  }

  /** Solicitud cerrada hace más de su plazo; con `transferredTo`, con destino sin clasificar. */
  async function insertRequest(transferredTo: string | null = null): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO {s}.data_subject_requests
         (id, requester_kind, kind, "right", status, received_at, due_at,
          identity_verification_method, identity_verified_at, identity_verified_by,
          requester_name_encrypted, response_text, resolved_at, resolved_by, closed_at,
          transferred_to)
       VALUES ($1, 'TITULAR', 'CONSULTA', 'CONOCER', $2, '2014-01-10', '2014-01-24',
         'DOCUMENTO_PRESENCIAL', '2014-01-11', $3, 'cifrado-ficticio', 'Texto ficticio',
         '2014-02-01', $3, '2014-02-01', $4)`,
      [id, transferredTo ? 'TRASLADADA' : 'RESUELTA', actorId, transferredTo],
    );
    return id;
  }

  const insertPqr = (subjectId: string, subjectType: 'SUBSCRIBER' | 'EXPEDIENTE') =>
    q(
      `INSERT INTO {s}.support_tickets
         (tenant_id, ticket_number, type, subject, requester_type, subject_type, subject_ref_id,
          created_by_user_id)
       VALUES ($1, $2, 'PQR', 'Asunto ficticio', 'EXTERNAL', $5, $3, $4)`,
      [tenantId, `PQR-${subjectId.slice(0, 8)}`, subjectId, actorId, subjectType],
    );

  const prospectName = async (id: string) =>
    (
      await q<{ full_name: string }>(`SELECT full_name FROM {s}.expediente_records WHERE id = $1`, [
        id,
      ])
    )[0]!.full_name;
  const requestName = async (id: string) =>
    (
      await q<{ name: string | null }>(
        `SELECT requester_name_encrypted AS name FROM {s}.data_subject_requests WHERE id = $1`,
        [id],
      )
    )[0]!.name;
  const firstName = async (subscriberId: string) =>
    (
      await q<{ first_name: string }>(`SELECT first_name FROM {s}.subscribers WHERE id = $1`, [
        subscriberId,
      ])
    )[0]!.first_name;
  const snapshot = async () =>
    Promise.all(
      [
        'party',
        'subscribers',
        'contracts',
        'expediente_records',
        'data_subject_requests',
        'party_privacy_marks',
      ].map((table) => q(`SELECT to_jsonb(t) AS row FROM {s}.${table} t ORDER BY id`)),
    );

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
      extra: { max: 8, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(`CREATE SCHEMA ${s}`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Datos vencidos ficticios', $2, $3, 'ACTIVE', 'expiry-cases@example.invalid')`,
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
    // La constancia usa la entidad real: se registra en la conexión de la prueba.
    await dataSource.destroy();
    dataSource.setOptions({ entities: [AuditLog] });
    await dataSource.initialize();
    const config = new ConfigService({
      MFA_ENCRYPTION_KEY: key.toString('hex'),
      PII_ENCRYPTION_KEY: key.toString('hex'),
      PII_HASH_KEY: key.toString('hex'),
    });
    const standing = new CrmContractStandingReadAdapter(new CrmTitularErasureParticipant(config));
    const pqr = new PqrRetentionReadAdapter();
    audit = new AuditService(dataSource, {} as never);
    engine = new RetentionExpiryService(
      new ConservationDutyService(standing, new BillingStandingReadAdapter(), pqr),
      standing,
      createErasureAdapter(config),
      audit,
      pqr,
      new TitularPartyReadAdapter(config),
    );
    const queue = { getJobs: jest.fn(async () => []) };
    cases = new RetentionExpiryCasesService(dataSource, queue as never, engine, standing);
  }, 180_000);

  afterEach(async () => {
    jest.restoreAllMocks();
    // Lo minimizado y lo anonimizado queda: sus disparadores no dejan borrarlo.
    await q(
      `DELETE FROM {s}.support_tickets;
       DELETE FROM {s}.privacy_retention_expiry_runs`,
    );
    await q(
      `INSERT INTO {s}.party_privacy_marks (party_id, mark, event, request_id, actor_id, occurred_at)
       SELECT party_id, mark, 'CLOSE', request_id, actor_id, clock_timestamp()
         FROM {s}.party_privacy_marks m WHERE event = 'OPEN' AND NOT EXISTS (
           SELECT 1 FROM {s}.party_privacy_marks c WHERE c.party_id = m.party_id AND c.event = 'CLOSE')`,
    );
    await q(
      `UPDATE {s}.expediente_records SET status = 'CONTACTADO'
        WHERE anonymized_at IS NULL AND status = 'DESCARTADO'`,
    );
    await q(
      `UPDATE {s}.data_subject_requests SET status = 'EN_TRAMITE'
        WHERE minimized_at IS NULL AND erased_at IS NULL AND status IN ('RESUELTA', 'TRASLADADA')`,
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

  it('CA-01/02: lista por sección, tipo y página, sin datos personales', async () => {
    const titular = await insertTitular();
    const prospect = await insertProspect();
    const request = await insertRequest('Entidad ficticia');
    const held = await insertProspect();
    await classify();
    await q(
      `UPDATE {s}.privacy_retention_expiry_runs SET estado = 'FAILED',
         reason_code = 'PARTICIPANT_ERROR' WHERE target_id = $1`,
      [held],
    );
    const done = await insertProspect();
    await q(
      `INSERT INTO {s}.privacy_retention_expiry_runs (tipo, target_id, eligible_on, estado)
       VALUES ('TITULAR', $1, '2015-01-01', 'COMPLETE')`,
      [done],
    );

    const pending = await list();
    retentionCaseListSchema.parse(pending);
    const expected = await q<{ id: string }>(
      `SELECT target_id::text AS id FROM {s}.privacy_retention_expiry_runs
        WHERE estado = 'PENDING' ORDER BY eligible_on, id`,
    );
    expect(pending.items.map((item) => item.targetId)).toEqual(expected.map((row) => row.id));
    expect(pending).toMatchObject({
      total: 3,
      counts: { pending: 3, review: 1, unclassifiedTransfers: 1 },
      dailyReview: { state: 'UNKNOWN', lastRunAt: null },
    });
    const byType = async (type: 'TITULAR' | 'PROSPECT' | 'REQUEST') => (await list({ type })).items;
    expect(await byType('TITULAR')).toEqual([
      expect.objectContaining({
        targetId: titular.partyId,
        requestId: titular.requestId,
        subscriberId: titular.subscriberId,
        transferUnclassified: false,
      }),
    ]);
    expect(await byType('PROSPECT')).toEqual([
      expect.objectContaining({ targetId: prospect, requestId: null, subscriberId: null }),
    ]);
    expect(await byType('REQUEST')).toEqual([
      expect.objectContaining({
        targetId: request,
        requestId: request,
        transferUnclassified: true,
      }),
    ]);
    expect((await list({ section: 'review' })).items).toEqual([
      expect.objectContaining({
        targetId: held,
        status: 'FAILED',
        reviewReason: 'PARTICIPANT_ERROR',
      }),
    ]);
    const second = await list({ page: 2, limit: 2 });
    expect({ total: second.total, items: second.items.length }).toEqual({ total: 3, items: 1 });
    expect(JSON.stringify(pending)).not.toMatch(/ficticio|ficticia|cifrado/iu);
  });

  it('CA-09/13/20: confirmar un caso cambia solo ese y deja una constancia sin datos personales', async () => {
    const target = await insertProspect();
    const others = [await insertProspect(), await insertRequest()];
    const titular = await insertTitular();
    await classify();
    const caseId = await listed(target);
    const before = await snapshot();

    await expect(decide(caseId)).resolves.toEqual({
      id: caseId,
      status: 'COMPLETE',
      transferClassificationPending: false,
    });

    const after = await snapshot();
    const changed = before.flatMap((rows, table) =>
      rows.filter((row, index) => JSON.stringify(row) !== JSON.stringify(after[table]![index])),
    ) as Array<{ row: { id: string } }>;
    expect(changed.map(({ row }) => row.id)).toEqual([target]);
    expect(await caseOf(others[0]!)).toMatchObject({ estado: 'PENDING' });
    expect(await caseOf(others[1]!)).toMatchObject({ estado: 'PENDING' });
    expect(await caseOf(titular.partyId)).toMatchObject({ estado: 'PENDING' });
    const trail = await auditOf(target);
    expect(trail).toHaveLength(1);
    expect(trail[0]).toMatchObject({
      user_id: actorId,
      new_value: {
        operation: 'RETENTION_EXPIRY_PROSPECTO',
        caseId,
        reasonCode: 'RETENTION_PERIOD_ENDED',
        result: 'COMPLETE',
      },
    });
    expect(JSON.stringify(trail)).not.toMatch(/ficticio|ficticia/iu);
    await expect(decide(caseId)).rejects.toMatchObject(rejection('RETENTION_ALREADY_DONE'));
  });

  it('ejecuta un titular y una solicitud', async () => {
    const titular = await insertTitular();
    const request = await insertRequest();
    await classify();
    await decide(await listed(titular.partyId), 'DEFERRED_ERASURE');
    await decide(await listed(request));
    expect(await firstName(titular.subscriberId)).not.toBe('Titular');
    expect(await requestName(request)).toBeNull();
    expect(await auditOf(titular.partyId)).toEqual([
      expect.objectContaining({
        new_value: expect.objectContaining({
          operation: 'RETENTION_EXPIRY_TITULAR',
          reasonCode: 'DEFERRED_ERASURE',
          result: 'COMPLETE',
        }) as unknown,
      }),
    ]);
    expect(await auditOf(request)).toHaveLength(1);
  });

  it('CA-13: sin constancia no cambia nada', async () => {
    const prospect = await insertProspect();
    const request = await insertRequest();
    await classify();
    const before = await snapshot();
    jest.spyOn(audit, 'logWithin').mockRejectedValue(new Error('sin auditoría'));
    for (const target of [prospect, request]) {
      await expect(decide(await listed(target))).rejects.toMatchObject(
        rejection('RETENTION_AUDIT_UNAVAILABLE'),
      );
      expect(await caseOf(target)).toMatchObject({ estado: 'PENDING', reason: null });
    }
    expect(await snapshot()).toEqual(before);
  });

  it('CA-10: un deber aparecido no borra y retira el caso', async () => {
    const prospect = await insertProspect();
    const titular = await insertTitular();
    const contract = await insertTitular();
    await classify();
    await insertPqr(prospect, 'EXPEDIENTE');
    await insertPqr(titular.subscriberId, 'SUBSCRIBER');
    await q(
      `INSERT INTO {s}.contracts (id, tenant_id, subscriber_id, plan_id, plan_snapshot_json, status,
         additional_product_ids, additional_service_ids)
       VALUES ($1, $2, $3, 'plan-ficticio', '{}'::jsonb, 'ACTIVE', '{}', '{}')`,
      [randomUUID(), tenantId, contract.subscriberId],
    );
    for (const target of [prospect, titular.partyId, contract.partyId]) {
      const caseId = await listed(target);
      const before = await snapshot();
      await expect(decide(caseId)).rejects.toMatchObject(rejection('RETENTION_DUTY_APPEARED'));
      expect(await snapshot()).toEqual(before);
      expect(await caseOf(target)).toBeUndefined();
      expect(await auditOf(target)).toEqual([
        expect.objectContaining({
          new_value: expect.objectContaining({ result: 'RETENTION_DUTY_APPEARED' }) as unknown,
        }),
      ]);
    }
  });

  it('CA-10: una duda no borra y deja el caso en revisión con su motivo', async () => {
    const titular = await insertTitular();
    await classify();
    // Otra ficha con su número: ya no se sabe que todo sea de la misma persona.
    await q(
      `INSERT INTO {s}.party (id, party_type, document_type, document_number, display_name,
         document_number_hmac)
       SELECT $2, party_type, 'CE', document_number, display_name, document_number_hmac
         FROM {s}.party WHERE id = $1`,
      [titular.partyId, randomUUID()],
    );
    const before = await snapshot();
    await expect(decide(await listed(titular.partyId))).rejects.toMatchObject(
      rejection('RETENTION_REVIEW_REQUIRED', { reviewReason: 'UNRECONCILED_SCOPE' }),
    );
    expect(await snapshot()).toEqual(before);
    expect(await caseOf(titular.partyId)).toMatchObject({
      estado: 'FAILED',
      reason: 'UNRECONCILED_SCOPE',
    });
  });

  it('CA-10: un deber fiscal sobrevenido no borra y retira el caso', async () => {
    const titular = await insertTitular();
    await classify();
    const caseId = await listed(titular.partyId);
    await q(
      `INSERT INTO {s}.billing_documents (tenant_id, contract_id, subscriber_id, status,
         external_number, issue_date, due_date, subtotal, tax_total, total, external_id,
         import_batch_id)
       SELECT tenant_id, id, subscriber_id, 'IMPORTADO', 'HIST-1', CURRENT_DATE, CURRENT_DATE,
              100, 0, 100, $2, $3
         FROM {s}.contracts WHERE subscriber_id = $1`,
      [titular.subscriberId, randomUUID(), randomUUID()],
    );
    const before = await snapshot();
    await expect(decide(caseId)).rejects.toMatchObject(rejection('RETENTION_DUTY_APPEARED'));
    expect(await snapshot()).toEqual(before);
    expect(await caseOf(titular.partyId)).toBeUndefined();
  });

  it('CA-10: una PQR en una oportunidad de número ilegible deja el prospecto en revisión', async () => {
    const prospect = await insertProspect();
    await classify();
    const caseId = await listed(prospect);
    const other = await insertProspect();
    try {
      // Cifrado con otra clave y sin huella: no se sabe de quién es.
      await q(
        `UPDATE {s}.expediente_records SET status = 'CONTACTADO', document_number_hmac = NULL,
           document_number_encrypted = $2 WHERE id = $1`,
        [other, encryptAes256Gcm('900100200', randomBytes(32))],
      );
      await insertPqr(other, 'EXPEDIENTE');
      const before = await snapshot();
      await expect(decide(caseId)).rejects.toMatchObject(
        rejection('RETENTION_REVIEW_REQUIRED', { reviewReason: 'UNRECONCILED_SCOPE' }),
      );
      expect(await snapshot()).toEqual(before);
      expect(await caseOf(prospect)).toMatchObject({ reason: 'UNRECONCILED_SCOPE' });
    } finally {
      // Si se queda, ningún otro prospecto de este schema se puede decidir.
      await q(`DELETE FROM {s}.expediente_records WHERE id = $1`, [other]);
    }
  });

  it.each<[string, () => Promise<string>, (id: string) => Promise<unknown>]>([
    [
      'solicitud reabierta',
      () => insertRequest(),
      (id) => q(`UPDATE {s}.data_subject_requests SET status = 'EN_TRAMITE' WHERE id = $1`, [id]),
    ],
    [
      'plazo ampliado',
      () => insertRequest(),
      () =>
        q(`UPDATE {s}.retention_policies SET years = 30 WHERE category = 'SOLICITUDES_TITULAR'`),
    ],
    [
      'oportunidad reactivada',
      () => insertProspect(),
      (id) => q(`UPDATE {s}.expediente_records SET status = 'CONTACTADO' WHERE id = $1`, [id]),
    ],
  ])('CA-11: %s entre la lista y la confirmación', async (_name, arrange, change) => {
    const [policy] = await q<{ years: number }>(
      `SELECT years FROM {s}.retention_policies WHERE category = 'SOLICITUDES_TITULAR'`,
    );
    const target = await arrange();
    await classify();
    const caseId = await listed(target);
    await change(target);
    const before = await snapshot();
    try {
      await expect(decide(caseId)).rejects.toMatchObject(rejection('RETENTION_NOT_DUE'));
      expect(await snapshot()).toEqual(before);
      expect(await caseOf(target)).toBeUndefined();
      await expect(decide(caseId)).rejects.toMatchObject(rejection('RETENTION_CASE_NOT_FOUND'));
    } finally {
      // El catálogo solo deja alargar: se restaura sin sus disparadores.
      await q('ALTER TABLE {s}.retention_policies DISABLE TRIGGER USER');
      await q(
        `UPDATE {s}.retention_policies SET years = $1 WHERE category = 'SOLICITUDES_TITULAR'`,
        [policy!.years],
      );
      await q('ALTER TABLE {s}.retention_policies ENABLE TRIGGER USER');
    }
  });

  it('CA-12: dos confirmaciones a la vez producen un solo efecto', async () => {
    const prospect = await insertProspect();
    await classify();
    const caseId = await listed(prospect);
    const results = await Promise.allSettled([decide(caseId), decide(caseId)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const [failure] = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as { response: { code: string } }] : [],
    );
    expect(['RETENTION_CASE_IN_USE', 'RETENTION_ALREADY_DONE']).toContain(failure!.response.code);
    const trail = await auditOf(prospect);
    expect(trail.filter(({ new_value }) => new_value['result'] === 'COMPLETE').length).toBe(1);
    expect((await caseOf(prospect))!.estado).toBe('COMPLETE');
  });

  it('CA-12: fila o registros tomados y tarea diaria en curso responden sin esperar', async () => {
    const prospect = await insertProspect();
    const request = await insertRequest();
    const titular = await insertTitular();
    await classify();
    const caseId = await listed(prospect);
    const attempt = async (sql: string, params: unknown[], id: string, code: string) => {
      const before = await snapshot();
      const started = Date.now();
      await whileHeld(sql, params, () => expect(decide(id)).rejects.toMatchObject(rejection(code)));
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(await snapshot()).toEqual(before);
    };
    await attempt(
      'SELECT 1 FROM {s}.privacy_retention_expiry_runs WHERE id = $1 FOR UPDATE',
      [caseId],
      caseId,
      'RETENTION_CASE_IN_USE',
    );
    await attempt(
      'SELECT 1 FROM {s}.expediente_records WHERE id = $1 FOR UPDATE',
      [prospect],
      caseId,
      'RETENTION_CASE_IN_USE',
    );
    await attempt(
      'SELECT 1 FROM {s}.data_subject_requests WHERE id = $1 FOR UPDATE',
      [request],
      await listed(request),
      'RETENTION_CASE_IN_USE',
    );
    await attempt(
      'SELECT 1 FROM {s}.subscribers WHERE id = $1 FOR UPDATE',
      [titular.subscriberId],
      await listed(titular.partyId),
      'RETENTION_CASE_IN_USE',
    );
    await attempt(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [`hexp:${tenantId}`],
      caseId,
      'RETENTION_REVIEW_RUNNING',
    );
    expect(await caseOf(prospect)).toMatchObject({ estado: 'PENDING' });
    expect(await caseOf(titular.partyId)).toMatchObject({ estado: 'PENDING' });
  });

  it('CA-12: con una fila hija tomada el prospecto responde en uso y no anota nada', async () => {
    const prospect = await insertProspect();
    await q(
      `INSERT INTO {s}.contact_attempts (tenant_id, expediente_id, channel, result, advisor_id)
       VALUES ($1, $2, 'LLAMADA', 'CONTACTADO', $3)`,
      [tenantId, prospect, actorId],
    );
    await classify();
    const caseId = await listed(prospect);
    const before = await snapshot();
    await whileHeld(
      'SELECT 1 FROM {s}.contact_attempts WHERE expediente_id = $1 FOR UPDATE',
      [prospect],
      () => expect(decide(caseId)).rejects.toMatchObject(rejection('RETENTION_CASE_IN_USE')),
    );
    expect(await snapshot()).toEqual(before);
    expect(await caseOf(prospect)).toMatchObject({ estado: 'PENDING', reason: null });
  });

  it('CA-13: un fallo puntual de la constancia no queda como motivo del caso', async () => {
    const prospect = await insertProspect();
    await classify();
    const before = await snapshot();
    jest.spyOn(audit, 'logWithin').mockRejectedValueOnce(new Error('sin auditoría'));
    await expect(decide(await listed(prospect))).rejects.toMatchObject(
      rejection('RETENTION_AUDIT_UNAVAILABLE'),
    );
    expect(await snapshot()).toEqual(before);
    expect(await caseOf(prospect)).toMatchObject({ estado: 'PENDING', reason: null });
  });

  it('CA-14: un intento fallido sobrevive a la tarea diaria y se puede reintentar', async () => {
    const prospect = await insertProspect();
    const gone = await insertProspect();
    const titular = await insertTitular();
    await classify();
    const caseId = await listed(prospect);
    // La verificación del borrado encuentra datos: la operación falla y se revierte.
    const anonymize = jest
      .spyOn(engine['erasurePort']!, 'anonymize')
      .mockRejectedValue(new Error('PRIVACY_ERASURE_VERIFICATION_FAILED'));
    const before = await snapshot();
    await expect(decide(caseId)).rejects.toMatchObject(rejection('RETENTION_ATTEMPT_FAILED'));
    await expect(decide(await listed(gone))).rejects.toMatchObject(
      rejection('RETENTION_ATTEMPT_FAILED'),
    );
    await expect(decide(await listed(titular.partyId))).rejects.toMatchObject(
      rejection('RETENTION_ATTEMPT_FAILED'),
    );
    expect(await snapshot()).toEqual(before);
    anonymize.mockRestore();
    await q(`UPDATE {s}.expediente_records SET status = 'CONTACTADO' WHERE id = $1`, [gone]);
    await classify();
    expect(await caseOf(prospect)).toEqual({
      id: caseId,
      estado: 'FAILED',
      reason: 'RESIDUAL_MISMATCH',
    });
    expect(await caseOf(gone)).toBeUndefined();
    await expect(decide(caseId)).resolves.toMatchObject({ status: 'COMPLETE' });
    expect(await caseOf(titular.partyId)).toMatchObject({ estado: 'FAILED' });
    await expect(decide(await listed(titular.partyId))).resolves.toMatchObject({
      status: 'COMPLETE',
    });
  });

  it('CA-08: el motivo aplazado solo vale para un titular', async () => {
    const prospect = await insertProspect();
    const request = await insertRequest();
    await classify();
    for (const target of [prospect, request]) {
      await expect(decide(await listed(target), 'DEFERRED_ERASURE')).rejects.toMatchObject(
        rejection('RETENTION_REASON_NOT_ALLOWED'),
      );
      expect(await caseOf(target)).toMatchObject({ estado: 'PENDING' });
    }
    expect(await prospectName(prospect)).toBe('Prospecto ficticio');
  });

  it('CA-15: el traslado sin clasificar es éxito, conserva el destino y crea la tarea', async () => {
    const request = await insertRequest('Entidad ficticia');
    await classify();
    await expect(decide(await listed(request))).resolves.toMatchObject({
      status: 'COMPLETE',
      transferClassificationPending: true,
    });
    expect(
      await q(
        `SELECT r.transferred_to, r.transfer_destination_kind AS kind, t.kind AS task
           FROM {s}.data_subject_requests r
           JOIN {s}.data_subject_request_tasks t ON t.request_id = r.id AND t.done_at IS NULL
          WHERE r.id = $1`,
        [request],
      ),
    ).toEqual([
      {
        transferred_to: 'Entidad ficticia',
        kind: 'UNCLASSIFIED',
        task: 'CLASIFICAR_DESTINO_TRASLADO',
      },
    ]);
  });

  it('CA-03: un caso de otra empresa no existe para esta', async () => {
    const other = ephemeralSchemaName('tenant_expiry_other_');
    await dataSource.query(`CREATE SCHEMA "${other}"`);
    try {
      await dataSource.query(
        `CREATE TABLE "${other}".privacy_retention_expiry_runs
           (LIKE ${s}.privacy_retention_expiry_runs INCLUDING DEFAULTS)`,
      );
      const [row] = (await dataSource.query(
        `INSERT INTO "${other}".privacy_retention_expiry_runs (tipo, target_id, eligible_on, estado)
         VALUES ('TITULAR', $1, '2015-01-01', 'PENDING') RETURNING id::text AS id`,
        [randomUUID()],
      )) as Array<{ id: string }>;
      await expect(decide(row!.id)).rejects.toMatchObject(rejection('RETENTION_CASE_NOT_FOUND'));
      expect(
        await dataSource.query(`SELECT estado FROM "${other}".privacy_retention_expiry_runs`),
      ).toEqual([{ estado: 'PENDING' }]);
    } finally {
      await dataSource.query(`DROP SCHEMA "${other}" CASCADE`);
    }
  });

  it('CA-17: la verificación informa la última clasificación y cuenta aparte lo que está en uso', async () => {
    const titular = await insertTitular();
    await classify();
    const verify = () => inSchema((qr) => engine.verifyTenant(qr.manager));
    const free = await verify();
    expect(free.noEvaluadosPorEstarEnUso).toBe(0);
    expect(Date.parse(free.ultimaClasificacion!)).toBeGreaterThan(Date.now() - 60_000);
    const busy = await whileHeld(
      'SELECT 1 FROM {s}.subscribers WHERE id = $1 FOR UPDATE',
      [titular.subscriberId],
      verify,
    );
    expect(busy).toMatchObject({
      noEvaluadosPorEstarEnUso: 1,
      requierenRevision: 0,
      tenantConciliado: false,
    });
  });

  describe('lo que la API responde después de minimizar una solicitud', () => {
    let app: INestApplication;
    let requests: PrivacyRequestsService;
    let granted: AccessPermissionKey[] = [];
    const base = '/privacy/requests';
    const everything = [
      AccessPermissionKey.PRIVACY_READ,
      AccessPermissionKey.PRIVACY_MANAGE,
      AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ,
    ];

    /** Solicitud cerrada con todos los datos del solicitante, un motivo libre y una nota. */
    async function insertClosedRequest({
      right = 'CONOCER',
      transferredTo = null as string | null,
    } = {}): Promise<string> {
      const id = randomUUID();
      const number = newDocument();
      await q(
        `INSERT INTO {s}.data_subject_requests
           (id, requester_kind, kind, "right", status, received_at, due_at,
            identity_verification_method, identity_verified_at, identity_verified_by,
            requester_name_encrypted, requester_document_type, requester_document_encrypted,
            requester_contact_encrypted, requester_document_hmac, response_text,
            response_channel, resolved_at, resolved_by, closed_at, transferred_to)
         VALUES ($1, 'TITULAR', 'CONSULTA', $2, $3, '2014-01-10', '2014-01-24',
           'DOCUMENTO_PRESENCIAL', '2014-01-11', $4, $5, 'CC', $6, $7, $8, 'Texto ficticio',
           'EMAIL', '2014-02-01', $4, '2014-02-01', $9)`,
        [
          id,
          right,
          transferredTo ? 'TRASLADADA' : 'RESUELTA',
          actorId,
          encryptAes256Gcm('Solicitante ficticio', key),
          encryptAes256Gcm(number, key),
          encryptAes256Gcm('ficticio@example.invalid', key),
          hmac(number),
          transferredTo,
        ],
      );
      await q(
        `INSERT INTO {s}.data_subject_request_events (request_id, from_status, to_status, actor_id, reason)
         VALUES ($1, 'EN_TRAMITE', 'RESUELTA', $2, 'Motivo libre ficticio')`,
        [id, actorId],
      );
      return id;
    }

    const http = () => supertest(app.getHttpServer());
    const detail = async (id: string) => (await http().get(`${base}/${id}`).expect(200)).body.data;
    const minimize = async (id: string) => {
      await classify();
      const response = await http()
        .post(`/privacy/retention-expiry/${await listed(id)}/anonymize`)
        .send({ reason: 'RETENTION_PERIOD_ENDED', confirm: true })
        .expect(200);
      retentionCaseResultSchema.parse(response.body.data);
    };

    beforeAll(async () => {
      const config = new ConfigService({
        MFA_ENCRYPTION_KEY: key.toString('hex'),
        PII_ENCRYPTION_KEY: key.toString('hex'),
        PII_HASH_KEY: key.toString('hex'),
      });
      const standing = new CrmContractStandingReadAdapter(new CrmTitularErasureParticipant(config));
      requests = new PrivacyRequestsService(
        dataSource,
        config,
        audit,
        { suspendForImpersonation: jest.fn() } as never,
        standing,
        { findOne: jest.fn() } as never,
        undefined,
        createErasureAdapter(config),
        new BillingStandingReadAdapter(),
        new PqrRetentionReadAdapter(),
        undefined,
        new TitularPartyReadAdapter(config),
      );
      const open = {
        canActivate: (executionContext: ExecutionContext) => {
          const request = executionContext.switchToHttp().getRequest();
          request.user = { sub: actorId };
          request.effectivePermissions = granted;
          return true;
        },
      };
      const moduleRef = await Test.createTestingModule({
        controllers: [PrivacyRequestsController, RetentionExpiryCasesController],
        providers: [
          { provide: PrivacyRequestsService, useValue: requests },
          { provide: RetentionExpiryCasesService, useValue: cases },
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue(open)
        .overrideGuard(AudienceGuard)
        .useValue({ canActivate: () => true })
        .overrideGuard(PermissionsGuard)
        .useValue({ canActivate: () => true })
        .compile();
      app = moduleRef.createNestApplication();
      app.use((_request: unknown, _response: unknown, next: () => void) =>
        TenantContext.run(context, next),
      );
      await app.init();
    });

    beforeEach(() => {
      granted = everything;
    });

    afterAll(() => app.close());

    it.each([
      ['con', everything],
      ['sin', [AccessPermissionKey.PRIVACY_READ]],
    ])(
      'el detalle %s lectura sensible cumple el contrato, sin solicitante',
      async (_name, keys) => {
        const id = await insertClosedRequest();
        retentionCaseListSchema.parse(
          (await classify(), (await http().get('/privacy/retention-expiry').expect(200)).body.data),
        );
        await minimize(id);
        granted = keys;
        const body = await detail(id);
        expect(dataSubjectRequestDetailSchema.parse(body).request.requester).toBeNull();
      },
    );

    it.each<[string, string]>([
      ['un campo ilegible', `requester_name_encrypted = 'no-es-un-cifrado'`],
      ['un campo que falta', 'requester_contact_encrypted = NULL'],
      [
        'todos en blanco sin haberse minimizado',
        `requester_name_encrypted = NULL, requester_document_type = NULL,
         requester_document_encrypted = NULL, requester_contact_encrypted = NULL`,
      ],
    ])('%s sigue siendo un error', async (_name, change) => {
      const id = await insertClosedRequest();
      await q(`UPDATE {s}.data_subject_requests SET ${change} WHERE id = $1`, [id]);
      await http().get(`${base}/${id}`).expect(500);
    });

    it('ninguna otra lectura ni acción sobre una solicitud minimizada falla con 500', async () => {
      const plain = await insertClosedRequest();
      const erasure = await insertClosedRequest({ right: 'SUPRIMIR' });
      const transferred = await insertClosedRequest({ transferredTo: 'Entidad ficticia' });
      for (const id of [plain, erasure, transferred]) await minimize(id);

      await http().get(base).expect(200);
      for (const id of [plain, erasure, transferred]) {
        dataSubjectRequestDetailSchema.parse(await detail(id));
        await http().get(`${base}/${id}/evidence`).expect(404);
        await http()
          .post(`${base}/${id}/titular`)
          .send({ documentType: 'CC', documentNumber: newDocument() })
          .expect(409);
        await http()
          .post(`${base}/${id}/verify-identity`)
          .send({ identityVerificationMethod: 'DOCUMENTO_PRESENCIAL' })
          .expect(409);
        const answer = { responseText: 'Respuesta ficticia', responseChannel: 'EMAIL' };
        for (const [action, payload] of [
          ['require-info', { missingItems: 'Dato ficticio', channel: 'EMAIL' }],
          ['complete', {}],
          ['extend', { reason: 'Motivo ficticio' }],
          ['resolve', answer],
          ['reject', { ...answer, legalBasis: 'DEBER_LEGAL_CONSERVACION' }],
          ['transfer', { transferredTo: 'Entidad', reason: 'Motivo', channel: 'EMAIL' }],
        ] as const) {
          const response = await http().post(`${base}/${id}/${action}`).send(payload);
          expect([action, response.status, response.body.code]).toEqual([
            action,
            409,
            'PRIVACY_REQUEST_INVALID_TRANSITION',
          ]);
        }
      }
      const preview = await http().get(`${base}/${erasure}/erasure-preview`).expect(200);
      expect(erasurePreviewSchema.parse(preview.body.data).eligible).toBe(false);
      await http().get(`${base}/${plain}/erasure-preview`).expect(422);
      const [task] = await q<{ id: string }>(
        `SELECT id::text AS id FROM {s}.data_subject_request_tasks
          WHERE request_id = $1 AND kind = 'CLASIFICAR_DESTINO_TRASLADO'`,
        [transferred],
      );
      await http()
        .post(`${base}/${transferred}/tasks/${task!.id}/complete`)
        .send({ note: 'Nota ficticia' })
        .expect((response) => expect(response.status).toBeLessThan(300));
    });

    it('el listado cumple el contrato en cada estado y pagina sin perder filas', async () => {
      const byStatus = new Map<string, string>();
      for (const status of requestStatusSchema.options) {
        const id = await insertClosedRequest();
        await q(`UPDATE {s}.data_subject_requests SET status = $2 WHERE id = $1`, [id, status]);
        byStatus.set(status, id);
      }
      const current = byStatus.get('RADICADA')!;
      await q(
        `UPDATE {s}.data_subject_requests
            SET due_at = '2999-01-10', extended_until = '2999-01-20',
                purpose = 'CONTACTO_COMERCIAL', "right" = 'REVOCAR'
          WHERE id = $1`,
        [current],
      );
      const overdue = byStatus.get('EN_TRAMITE')!;
      const transferred = byStatus.get('TRASLADADA')!;
      await q(
        `INSERT INTO {s}.data_subject_request_events
           (request_id, from_status, to_status, actor_id, occurred_at)
         VALUES ($1, 'EN_TRAMITE', 'TRASLADADA', $2, '2014-03-01T15:00:00Z')`,
        [transferred, actorId],
      );
      const erased = await insertClosedRequest({ right: 'SUPRIMIR' });
      await q(
        `UPDATE {s}.data_subject_requests
            SET erased_at = '2014-02-02T10:20:30Z', erasure_categories = '{CONTACTO,FISCAL}'
          WHERE id = $1`,
        [erased],
      );
      const minimized = await insertClosedRequest();
      await minimize(minimized);

      const expected = await q<{ id: string }>(
        `SELECT id::text AS id FROM {s}.data_subject_requests ORDER BY due_at, id`,
      );
      const items = new Map<string, RequestSummary>();
      let cursor: string | null = null;
      do {
        const response: { body: { data: unknown[]; meta: Record<string, unknown> } } = await http()
          .get(base)
          .query({ limit: 3, ...(cursor ? { cursor } : {}) })
          .expect(200);
        expect(response.body.meta).toMatchObject({ total: expected.length, limit: 3 });
        for (const item of response.body.data) {
          const summary = dataSubjectRequestSummarySchema.parse(item);
          items.set(summary.id, summary);
        }
        cursor = response.body.meta['nextCursor'] as string | null;
      } while (cursor);

      expect([...items.keys()]).toEqual(expected.map((row) => row.id));
      expect(items.get(current)).toMatchObject({
        isOverdue: false,
        extendedUntil: '2999-01-20',
        purpose: 'CONTACTO_COMERCIAL',
        transferredLate: null,
      });
      expect(items.get(overdue)).toMatchObject({ isOverdue: true, erasedAt: null });
      expect(items.get(transferred)).toMatchObject({ isOverdue: false, transferredLate: true });
      expect(items.get(erased)).toMatchObject({
        erasedAt: '2014-02-02T10:20:30.000Z',
        erasureCategories: ['CONTACTO', 'FISCAL'],
      });
      expect(items.has(minimized)).toBe(true);
      // El detalle de las mismas filas también cumple su contrato.
      for (const id of [...byStatus.values(), erased, minimized]) {
        dataSubjectRequestDetailSchema.parse(await detail(id));
      }
    });
  });
});
