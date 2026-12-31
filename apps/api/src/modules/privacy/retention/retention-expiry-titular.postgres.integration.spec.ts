import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { DataSource, type EntityManager } from 'typeorm';
import { TenantContext, resolveMigrationDbCredentials, runInTenantSchema } from '@iwana/db';
import { calculateNitVerificationDigit, DocumentTypeParty } from '@iwana/shared';
import { encryptAes256Gcm } from '../../../common/crypto/aes-gcm.util';
import { hmacPii } from '../../../common/crypto/pii-hash-key.util';
import { CrmContractStandingReadAdapter } from '../../crm/privacy-adapters/crm-contract-standing-read.adapter';
import { CrmPersonalDataErasureAdapter } from '../../crm/privacy-adapters/crm-personal-data-erasure.adapter';
import { CrmTitularErasureParticipant } from '../../crm/privacy-adapters/titular-erasure/crm-titular-erasure.participant';
import { TitularPartyReadAdapter } from '../../parties/privacy/titular-party-read.adapter';
import { PartyTitularErasureParticipant } from '../../parties/privacy/party-titular-erasure.participant';
import { UserAccountErasureParticipant } from '../../users/privacy/user-account-erasure.participant';
import { WfmTitularErasureParticipant } from '../../wfm/privacy/wfm-titular-erasure.participant';
import { ExecutionOrderTitularErasureParticipant } from '../../tasks/privacy/execution-order-titular-erasure.participant';
import { OperationalTaskTitularErasureParticipant } from '../../tasks/privacy/operational-task-titular-erasure.participant';
import { MediaTitularErasureParticipant } from '../../media/privacy/media-titular-erasure.participant';
import { BillingTitularErasureParticipant } from '../../billing/privacy/billing-titular-erasure.participant';
import { BillingStandingReadAdapter } from '../../billing/privacy/billing-standing-read.adapter';
import { IBillingStandingReadPort } from '../requests/ports/billing-standing-read.port';
import { AssuranceTitularErasureParticipant } from '../../assurance/privacy/assurance-titular-erasure.participant';
import { NetworkTitularErasureParticipant } from '../../network/privacy/network-titular-erasure.participant';
import { SupplierProfileReadAdapter } from '../../inventory/privacy/supplier-profile-read.adapter';
import { InventoryTitularErasureParticipant } from '../../inventory/privacy/inventory-titular-erasure.participant';
import { PqrRetentionReadAdapter } from '../../assurance/privacy/pqr-retention-read.adapter';
import { IPqrRetentionReadPort } from '../requests/ports/pqr-retention-read.port';
import { IContractStandingReadPort } from '../requests/ports/contract-standing-read.port';
import { IPersonalDataErasurePort } from '../ports/personal-data-erasure.port';
import { AuditService } from '../../audit/audit.service';
import { anonymizeTitularInTenantSchema } from '../../../cli/anonymize-titular';
import { ConservationDutyService } from './conservation-duty.service';
import {
  RetentionExpiryService,
  type RetentionExpiryBatchResult,
  type RetentionExpiryCursor,
} from './retention-expiry.service';
import { RetentionAuditPort } from './retention-audit.port';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { MigrationTitularErasureParticipant } from '../../migration/privacy/migration-titular-erasure.participant';

/**
 * Vencimiento por titular contra PostgreSQL real: retención de la supresión negada mientras el
 * titular siga bloqueado, varios documentos y solicitantes, y plazo ampliado durante el lote.
 * Schema propio: `verifyTenant` cuenta sobre todo el schema. Sin PII.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;

jest.setTimeout(300_000);

// Pasadas respecto a hoy: el motor reevalúa el deber con la hora real.
const FISCAL_VIGENTE = '2026-06-01';
const FISCAL_VENCIDO = '2026-12-01';

describeWithDb('RetentionExpiry por titular en PostgreSQL real', () => {
  const schemaName = ephemeralSchemaName('tenant_hexp_titular_');
  const tenantId = randomUUID();
  const tenantSlug = `hexp-titular-${randomUUID().slice(0, 8)}`;
  const actorId = randomUUID();
  const s = `"${schemaName}"`;
  const hashKey = randomBytes(32);
  const encryptionKey = randomBytes(32);

  let dataSource: DataSource;
  let service: RetentionExpiryService;

  interface Suppression {
    id?: string;
    requesterKind?: string;
    hmac?: string | null;
    type?: string;
    receivedAt?: string;
    legalBasis?: 'DEBER_LEGAL_CONSERVACION' | 'DEBER_CONTRACTUAL';
    resolvedAt?: string;
  }

  const inTenant = <T>(operation: (manager: EntityManager) => Promise<T>): Promise<T> =>
    runInTenantSchema(dataSource, schemaName, (queryRunner) =>
      TenantContext.run({ tenantId, schemaName, tenantSlug }, () => operation(queryRunner.manager)),
    );
  const runBatch = (today = FISCAL_VENCIDO) =>
    inTenant((manager) =>
      service.runTenantBatch(manager, { mode: 'apply', actorId, runId: randomUUID(), today }),
    );
  const verify = (today = FISCAL_VENCIDO) =>
    inTenant((manager) => service.verifyTenant(manager, today));

  async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await dataSource.query(sql, params)) as T[];
  }

  async function insertSuppression(partyId: string, input: Suppression = {}): Promise<string> {
    const id = input.id ?? randomUUID();
    await q(
      `INSERT INTO ${s}.data_subject_requests
           (id, requester_kind, kind, "right", status, received_at, due_at, party_id,
            identity_verification_method, identity_verified_at, identity_verified_by,
            legal_basis, requester_document_hmac, requester_document_type, resolved_at)
         VALUES ($1, $2, 'CONSULTA', 'SUPRIMIR', 'NO_PROCEDENTE', $3::timestamptz, '2020-05-30', $4,
           'DOCUMENTO_PRESENCIAL', '2020-05-20T12:00:00Z', $5, $8, $6,
           $7, $9::timestamptz)`,
      [
        id,
        input.requesterKind ?? 'TITULAR',
        input.receivedAt ?? '2020-05-10T12:00:00Z',
        partyId,
        actorId,
        input.hmac === undefined ? `sintetico-${id}` : input.hmac,
        input.type ?? null,
        input.legalBasis ?? 'DEBER_LEGAL_CONSERVACION',
        input.resolvedAt ?? '2020-06-01T12:00:00Z',
      ],
    );
    return id;
  }

  async function openMark(partyId: string, requestId: string | null): Promise<void> {
    await q(
      `INSERT INTO ${s}.party_privacy_marks (party_id, mark, event, request_id, actor_id)
         VALUES ($1, 'DATOS_BLOQUEADOS', 'OPEN', $2, $3)`,
      [partyId, requestId, actorId],
    );
  }

  async function insertParty(
    input: { hmac?: string | undefined; type?: string; deleted?: boolean } = {},
  ): Promise<string> {
    const partyId = randomUUID();
    await q(
      `INSERT INTO ${s}.party (id, party_type, document_type, document_number, display_name,
           document_number_hmac, deleted_at)
         VALUES ($1, 'NATURAL', $2, 'sintetico', 'Titular sintético', $3, $4)`,
      [partyId, input.type ?? 'CC', input.hmac ?? null, input.deleted ? new Date() : null],
    );
    return partyId;
  }

  async function insertSubscriber(
    partyId: string | null,
    expedienteId: string | null = null,
    contractStatus: 'TERMINATED' | 'ACTIVE' = 'TERMINATED',
  ) {
    const subscriberId = randomUUID();
    const contractId = randomUUID();
    await q(
      `INSERT INTO ${s}.subscribers
           (id, tenant_id, party_id, person_type, customer_segment, document_type,
            document_number_encrypted, first_name, last_name, stratum, email_encrypted,
            phone_encrypted, vat_treatment, tax_regime, vat_responsibility, address, created_by,
            expediente_id)
         VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', 'sintetico',
           'Nombre sintético', 'Apellido sintético', 3, 'sintetico',
           'sintetico', 'STANDARD', 'SIMPLIFIED', 'RESPONSABLE', 'Dirección sintética', $4, $5)`,
      [subscriberId, tenantId, partyId, actorId, expedienteId],
    );
    await q(
      `INSERT INTO ${s}.contracts
           (id, tenant_id, subscriber_id, plan_id, plan_snapshot_json, status, terminated_at,
            additional_product_ids, additional_service_ids)
         VALUES ($1, $2, $3, 'plan-sintetico', '{}'::jsonb, $4, $5, '{}', '{}')`,
      [
        contractId,
        tenantId,
        subscriberId,
        contractStatus,
        contractStatus === 'TERMINATED' ? '2020-06-01T12:00:00Z' : null,
      ],
    );
    return { subscriberId, contractId };
  }

  /** Titular bloqueado con contrato y solicitudes vencidos desde junio de 2025. */
  async function makeTitular(
    suppressions: Suppression[] = [{}],
    expedienteId: string | null = null,
    party: { hmac?: string | undefined; type?: string } = {},
  ) {
    // Salvo que el caso diga otra cosa, la ficha y las solicitudes tienen el mismo número.
    const own = suppressions.find((row) => row.hmac && row.requesterKind !== 'APODERADO');
    const hmac = own?.hmac ?? `sintetico-${randomUUID()}`;
    const partyId = await insertParty({ hmac, ...party });
    const { subscriberId, contractId } = await insertSubscriber(partyId, expedienteId);
    const requestIds: string[] = [];
    for (const suppression of suppressions) {
      requestIds.push(await insertSuppression(partyId, { hmac, ...suppression }));
    }
    await openMark(partyId, requestIds[0]!);
    return { partyId, subscriberId, contractId, requestIds };
  }

  async function insertFiscalDocument(
    item: { contractId: string; subscriberId: string },
    issueDate: string,
  ): Promise<void> {
    const period = randomUUID();
    await q(
      `INSERT INTO ${s}.billing_periods
           (id, tenant_id, contract_id, subscriber_id, period_start, period_end, covered_start,
            generation_date, due_date, effective_policy)
         VALUES ($1, $2, $3, $4, $5::date, $5::date + 30, $5::date, $5::date, $5::date + 13, '{}'::jsonb)`,
      [period, tenantId, item.contractId, item.subscriberId, issueDate],
    );
    await q(
      `INSERT INTO ${s}.billing_documents
           (id, tenant_id, period_id, contract_id, subscriber_id, status, number, issue_date,
            due_date, subtotal, tax_total, total, created_by)
         VALUES ($1, $2, $3, $4, $5, 'EMITIDO', $6, $7::date, $7::date + 13, 10000, 1900, 11900, $8)`,
      [
        randomUUID(),
        tenantId,
        period,
        item.contractId,
        item.subscriberId,
        `DC-${period.slice(0, 8)}`,
        issueDate,
        actorId,
      ],
    );
  }

  async function insertExpediente(
    input: { hmac?: string | null; type?: string; status?: string; changedAt?: string } = {},
  ): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO ${s}.expediente_records
           (id, tenant_id, full_name, status, status_changed_at, created_by, document_number_hmac,
            document_type)
         VALUES ($1, $2, 'Expediente sintético', $3, $4::timestamptz, $5, $6, $7)`,
      [
        id,
        tenantId,
        input.status ?? 'CONTACTADO',
        input.changedAt ?? '2020-01-10T12:00:00Z',
        actorId,
        input.hmac ?? null,
        input.type ?? null,
      ],
    );
    return id;
  }

  async function expedienteName(id: string): Promise<string | null | undefined> {
    const rows = await q<{ full_name: string | null }>(
      `SELECT full_name FROM ${s}.expediente_records WHERE id = $1`,
      [id],
    );
    return rows[0]?.full_name;
  }

  /** Nombre, última marca y registro del titular. */
  async function titularState(item: { partyId: string; subscriberId: string }) {
    const [subscriber] = await q<{ first_name: string; anonymized: boolean }>(
      `SELECT first_name, anonymized_at IS NOT NULL AS anonymized FROM ${s}.subscribers WHERE id = $1`,
      [item.subscriberId],
    );
    const [mark] = await q<{ event: string }>(
      `SELECT event FROM ${s}.party_privacy_marks WHERE party_id = $1
          ORDER BY occurred_at DESC, id DESC LIMIT 1`,
      [item.partyId],
    );
    const ledger = await q<{
      estado: string;
      changed_rows: number;
      reason_code: string | null;
      request_id: string | null;
    }>(
      `SELECT estado, changed_rows, reason_code, request_id
           FROM ${s}.privacy_retention_expiry_runs WHERE tipo = 'TITULAR' AND target_id = $1`,
      [item.partyId],
    );
    return { ...subscriber, mark: mark?.event, ledger };
  }

  async function requestState(id: string) {
    const [row] = await q(
      `SELECT party_id, requester_document_hmac AS hmac, minimized_at IS NOT NULL AS minimized
           FROM ${s}.data_subject_requests WHERE id = $1`,
      [id],
    );
    return row;
  }

  beforeAll(async () => {
    const databaseName = process.env['DB_NAME'] ?? '';
    if (!allowedDatabaseName.test(databaseName)) {
      throw new Error(
        'Integración H-EXP titular: DB_NAME debe ser test o iwana_it_*; nunca desarrollo.',
      );
    }
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? 'localhost',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5432', 10),
      username: credentials.username,
      password: credentials.password,
      database: databaseName,
      entities: [],
      migrations: [],
      synchronize: false,
      logging: false,
      extra: { max: 4, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(`CREATE SCHEMA ${s}`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'H-EXP titular sintético', $2, $3, 'ACTIVE', 'hexp-titular@invalid.example')`,
      [tenantId, tenantSlug, schemaName],
    );
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    const moduleRef = await Test.createTestingModule({
      providers: [
        { provide: getDataSourceToken(), useValue: dataSource },
        { provide: DataSource, useValue: dataSource },
        {
          provide: ConfigService,
          useValue: new ConfigService({
            ...process.env,
            PII_HASH_KEY: hashKey.toString('hex'),
            PII_ENCRYPTION_KEY: encryptionKey.toString('hex'),
          }),
        },
        { provide: AuditService, useValue: { logWithin: jest.fn(async () => undefined) } },
        CrmContractStandingReadAdapter,
        { provide: IContractStandingReadPort, useExisting: CrmContractStandingReadAdapter },
        BillingStandingReadAdapter,
        { provide: IBillingStandingReadPort, useExisting: BillingStandingReadAdapter },
        PqrRetentionReadAdapter,
        { provide: IPqrRetentionReadPort, useExisting: PqrRetentionReadAdapter },
        { provide: RetentionAuditPort, useExisting: AuditService },
        CrmTitularErasureParticipant,
        PartyTitularErasureParticipant,
        UserAccountErasureParticipant,
        WfmTitularErasureParticipant,
        ExecutionOrderTitularErasureParticipant,
        OperationalTaskTitularErasureParticipant,
        MediaTitularErasureParticipant,
        BillingTitularErasureParticipant,
        AssuranceTitularErasureParticipant,
        NetworkTitularErasureParticipant,
        SupplierProfileReadAdapter,
        InventoryTitularErasureParticipant,
        MigrationTitularErasureParticipant,
        CrmPersonalDataErasureAdapter,
        { provide: IPersonalDataErasurePort, useExisting: CrmPersonalDataErasureAdapter },
        ConservationDutyService,
        {
          provide: RetentionExpiryService,
          inject: [
            ConservationDutyService,
            IContractStandingReadPort,
            IPersonalDataErasurePort,
            RetentionAuditPort,
            IPqrRetentionReadPort,
          ],
          useFactory: (...deps: ConstructorParameters<typeof RetentionExpiryService>) => {
            deps[5] = new TitularPartyReadAdapter();
            return new RetentionExpiryService(...deps);
          },
        },
      ],
    }).compile();
    service = moduleRef.get(RetentionExpiryService);
  }, 180_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    if (!/^tenant_hexp_titular_itx[0-9a-z]{8}[a-f0-9]{8}$/u.test(schemaName)) {
      throw new Error('Schema de limpieza inválido.');
    }
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  // Las marcas que un caso deja abiertas a propósito no pasan al siguiente.
  afterEach(async () => {
    await q(
      `INSERT INTO ${s}.party_privacy_marks (party_id, mark, event, actor_id)
         SELECT party_id, 'DATOS_BLOQUEADOS', 'CLOSE', $1::uuid
           FROM (SELECT DISTINCT ON (party_id) party_id, event FROM ${s}.party_privacy_marks
                  ORDER BY party_id, occurred_at DESC, id DESC) latest
          WHERE event = 'OPEN'`,
      [actorId],
    );
  });

  it('la supresión negada se conserva mientras el titular siga bloqueado y se minimiza al anonimizarlo', async () => {
    const item = await makeTitular([{ hmac: 'sintetico-fiscal' }]);
    const [requestId] = item.requestIds as [string];
    await insertFiscalDocument(item, '2016-08-01');

    const first = await runBatch(FISCAL_VIGENTE);
    expect(first).toMatchObject({
      status: 'COMPLETE',
      counts: { titulares: 0, prospectos: 0, solicitudes: 0, failed: 0 },
      reasonCounts: {},
    });
    expect(await requestState(requestId)).toEqual({
      party_id: item.partyId,
      hmac: 'sintetico-fiscal',
      minimized: false,
    });
    expect(await verify(FISCAL_VIGENTE)).toMatchObject({
      solicitudesVencidasSinMinimizar: 0,
      titularesBloqueadosSinSolicitud: 0,
      tenantConciliado: true,
    });

    const second = await runBatch();
    expect(second).toMatchObject({
      status: 'COMPLETE',
      counts: { titulares: 1, prospectos: 0, solicitudes: 1, failed: 0 },
    });
    expect(await titularState(item)).toMatchObject({
      first_name: 'ANONIMIZADO',
      anonymized: true,
      mark: 'CLOSE',
      ledger: [{ estado: 'COMPLETE' }],
    });
    expect(await requestState(requestId)).toEqual({
      party_id: null,
      hmac: null,
      minimized: true,
    });
    expect(await verify()).toMatchObject({
      titularesBloqueadosSinSolicitud: 0,
      tenantConciliado: true,
    });
  });

  it('cierra la marca que se abrió con el lote ya empezado', async () => {
    const item = await inTenant(async (manager) => {
      const blocked = await makeTitular();
      await service.runTenantBatch(manager, {
        mode: 'apply',
        actorId,
        runId: randomUUID(),
        today: FISCAL_VENCIDO,
      });
      return blocked;
    });
    expect(await titularState(item)).toMatchObject({ anonymized: true, mark: 'CLOSE' });
  });

  it('verifyTenant cuenta la marca abierta que el motor no puede procesar', async () => {
    await openMark(await insertParty(), null);
    expect(await verify()).toMatchObject({
      titularesBloqueadosSinSolicitud: 1,
      tenantConciliado: false,
    });

    // Con el acto ya COMPLETE, una marca reabierta tampoco se procesa.
    const item = await makeTitular();
    await runBatch();
    await openMark(item.partyId, await insertSuppression(item.partyId));
    expect(await verify()).toMatchObject({ titularesBloqueadosSinSolicitud: 2 });
  });

  it('dos supresiones negadas son un solo acto COMPLETE con la primera como referencia', async () => {
    const item = await makeTitular([
      { receivedAt: '2020-05-12T12:00:00Z' },
      { receivedAt: '2020-05-11T12:00:00Z' },
    ]);
    const result = await runBatch();
    expect(result.counts).toMatchObject({ titulares: 1, failed: 0 });
    expect(result.reasonCounts).toEqual({});
    const { ledger } = await titularState(item);
    expect(ledger).toEqual([
      {
        estado: 'COMPLETE',
        changed_rows: expect.any(Number),
        reason_code: null,
        request_id: item.requestIds[1],
      },
    ]);
    expect(ledger[0]!.changed_rows).toBeGreaterThan(0);
  });

  it('un fallo posterior no degrada un acto COMPLETE', async () => {
    const item = await makeTitular();
    await runBatch();
    const { ledger } = await titularState(item);
    expect(ledger).toMatchObject([{ estado: 'COMPLETE' }]);
    await inTenant((manager) =>
      service['writeLedger'](
        manager,
        'TITULAR',
        item.partyId,
        null,
        FISCAL_VENCIDO,
        'ATTENTION_REQUIRED',
        0,
        'MARK_NOT_ACTIVE',
      ),
    );
    expect((await titularState(item)).ledger).toEqual(ledger);
  });

  it('una segunda solicitud con otro número deja al titular pendiente', async () => {
    const item = await makeTitular([{ hmac: 'sintetico-doc-a' }, { hmac: 'sintetico-doc-b' }]);
    await expectUnreconciledScope(item, [
      await insertExpediente({ hmac: 'sintetico-doc-a' }),
      await insertExpediente({ hmac: 'sintetico-doc-b' }),
    ]);
  });

  it('un deber que solo se alcanza por el documento retiene al titular', async () => {
    const item = await makeTitular([{ hmac: 'sintetico-pqr' }]);
    const expediente = await insertExpediente({ hmac: 'sintetico-pqr' });
    const ticket = randomUUID();
    await q(
      `INSERT INTO ${s}.support_tickets
           (id, tenant_id, ticket_number, type, subject, requester_type, subject_type,
            subject_ref_id, created_by_user_id)
         VALUES ($1, $2, $3, 'PQR', 'Sonda sintética', 'EXTERNAL', 'EXPEDIENTE', $4, $5)`,
      [ticket, tenantId, `PQR-${ticket.slice(0, 8)}`, expediente, actorId],
    );
    await q(
      `INSERT INTO ${s}.ticket_pqr_records
           (ticket_id, tenant_id, deadline_type, deadline_at, notified_at, resolved_at)
         VALUES ($1, $2, 'INITIAL_RESPONSE', '2026-11-01', NULL, NULL)`,
      [ticket, tenantId],
    );
    await runBatch();
    expect(await titularState(item)).toMatchObject({
      first_name: 'Nombre sintético',
      anonymized: false,
      mark: 'OPEN',
      ledger: [],
    });
  });

  it('el documento del apoderado no amplía el alcance a sus expedientes', async () => {
    // El apoderado va primero por fecha y por id.
    const [apoderado, titular] = [randomUUID(), randomUUID()].sort() as [string, string];
    const item = await makeTitular([
      {
        id: apoderado,
        requesterKind: 'APODERADO',
        hmac: 'sintetico-apoderado',
        receivedAt: '2020-05-01T12:00:00Z',
      },
      { id: titular, hmac: 'sintetico-poderdante' },
    ]);
    const propio = await insertExpediente({ hmac: 'sintetico-poderdante' });
    const ajeno = await insertExpediente({ hmac: 'sintetico-apoderado' });
    await runBatch();
    expect(await expedienteName(ajeno)).toBe('Expediente sintético');
    expect(await expedienteName(propio)).not.toBe('Expediente sintético');
    expect(await titularState(item)).toMatchObject({
      anonymized: true,
      ledger: [{ estado: 'COMPLETE', request_id: apoderado }],
    });
  });

  it('solo con solicitudes de un apoderado falla cerrado con UNRECONCILED_SCOPE', async () => {
    const item = await makeTitular([
      { requesterKind: 'APODERADO', hmac: 'sintetico-solo-apoderado' },
    ]);
    const ajeno = await insertExpediente({ hmac: 'sintetico-solo-apoderado' });
    const preview = await inTenant((manager) => service.previewTenant(manager, FISCAL_VENCIDO));
    expect(preview.unreconciled.titulares).toEqual([
      {
        partyId: item.partyId,
        requestId: item.requestIds[0],
        reasonCode: 'UNRECONCILED_SCOPE',
      },
    ]);
    const result = await runBatch();
    expect(result.reasonCounts).toEqual({ UNRECONCILED_SCOPE: 1 });
    expect(await expedienteName(ajeno)).toBe('Expediente sintético');
    expect(await titularState(item)).toMatchObject({
      first_name: 'Nombre sintético',
      anonymized: false,
      mark: 'OPEN',
      ledger: [
        { estado: 'ATTENTION_REQUIRED', reason_code: 'UNRECONCILED_SCOPE', changed_rows: 0 },
      ],
    });
    expect(await requestState(item.requestIds[0]!)).toMatchObject({ minimized: false });
  });

  /** Fallo cerrado: nada anonimizado, marca abierta y el pendiente sigue visible. */
  async function expectUnreconciledScope(
    item: { partyId: string; subscriberId: string },
    expedientes: string[],
  ) {
    const result = await runBatch();
    for (const id of expedientes) {
      expect(await expedienteName(id)).toBe('Expediente sintético');
    }
    expect(await titularState(item)).toMatchObject({
      first_name: 'Nombre sintético',
      anonymized: false,
      mark: 'OPEN',
      ledger: [
        { estado: 'ATTENTION_REQUIRED', reason_code: 'UNRECONCILED_SCOPE', changed_rows: 0 },
      ],
    });
    expect(result.reasonCounts).toEqual({ UNRECONCILED_SCOPE: 1 });
    expect(await verify()).toMatchObject({ vencidosSinProcesar: 1, tenantConciliado: false });
  }

  it('un expediente con otro tipo de documento deja al titular pendiente', async () => {
    const hmac = 'sintetico-otro-tipo';
    const item = await makeTitular([{ hmac, type: 'CC' }]);
    await expectUnreconciledScope(item, [
      await insertExpediente({ hmac, type: 'CC' }),
      await insertExpediente({ hmac, type: 'CE' }),
    ]);
  });

  it.each([
    ['de otro tipo', { type: 'CE' }],
    ['borrada del mismo tipo', { type: 'CC', deleted: true }],
  ])('otra ficha %s con el mismo número deja al titular pendiente', async (caso, other) => {
    const hmac = `sintetico-otra-ficha-${caso}`;
    const item = await makeTitular([{ hmac, type: 'CC' }]);
    await insertParty({ hmac, ...other });
    await expectUnreconciledScope(item, [await insertExpediente({ hmac, type: 'CC' })]);
  });

  it.each([
    ['otro número en la ficha', 'sintetico-ficha-corregida'],
    ['la ficha sin número', undefined],
  ])('con %s el titular queda pendiente', async (caso, partyHmac) => {
    const hmac = `sintetico-digitado-${caso}`;
    const item = await makeTitular([{ hmac, type: 'CC' }], null, { hmac: partyHmac });
    await expectUnreconciledScope(item, [await insertExpediente({ hmac, type: 'CC' })]);
  });

  /** Anonimiza por el procedimiento de emergencia, que no cierra la marca. */
  const runCli = (requestId: string, expedienteIds: string[] = []) =>
    anonymizeTitularInTenantSchema(
      dataSource,
      schemaName,
      requestId,
      expedienteIds,
      false,
      { hashKey, activeEncryptionKey: randomBytes(32), previousEncryptionKey: null },
      'apply',
    );

  it('después del CLI el motor cierra la marca y el tenant queda conciliado', async () => {
    const hmac = 'sintetico-cli-motor';
    const item = await makeTitular([{ hmac, type: 'CC' }]);
    const [requestId] = item.requestIds as [string];
    const expedienteId = await insertExpediente({ hmac, type: 'CC' });
    // Repetida que bloqueó la misma solicitud y anonimizó otra ya cerrada por otro motivo.
    const otherId = await insertParty({ hmac, type: 'CC', deleted: true });
    const other = { partyId: otherId, ...(await insertSubscriber(otherId)) };
    await openMark(otherId, requestId);
    const otherRequestId = await insertSuppression(otherId, { hmac, type: 'CC' });
    await q(`UPDATE ${s}.data_subject_requests SET legal_basis = 'OTRO' WHERE id = $1`, [
      otherRequestId,
    ]);
    await runCli(requestId, [expedienteId]);
    await runCli(otherRequestId);
    expect(await titularState(item)).toMatchObject({ anonymized: true, mark: 'OPEN' });

    expect(await runBatch()).toMatchObject({ counts: { titulares: 2, failed: 0 } });

    for (const party of [item, other]) {
      expect(await titularState(party)).toMatchObject({
        mark: 'CLOSE',
        ledger: [{ estado: 'COMPLETE' }],
      });
    }
    expect(await verify()).toMatchObject({
      vencidosSinProcesar: 0,
      titularesBloqueadosSinSolicitud: 0,
      tenantConciliado: true,
    });
  });

  it.each<[string, (hmac: string, partyId: string) => Promise<unknown>]>([
    ['otra ficha con el número', (hmac) => insertParty({ hmac, type: 'CC' })],
    ['un expediente suelto con el número', (hmac) => insertExpediente({ hmac, type: 'CC' })],
    [
      'otra solicitud con otro número',
      (_hmac, partyId) => insertSuppression(partyId, { hmac: 'sintetico-cli-distinto' }),
    ],
  ])('después del CLI, %s deja la marca abierta', async (caso, arrange) => {
    const hmac = `sintetico-cli-${caso}`;
    const item = await makeTitular([{ hmac, type: 'CC' }]);
    await runCli(item.requestIds[0]!);
    await arrange(hmac, item.partyId);
    expect((await runBatch()).reasonCounts).toEqual({ UNRECONCILED_SCOPE: 1 });
    expect(await titularState(item)).toMatchObject({ mark: 'OPEN' });
  });

  it('una ficha bloqueada como repetida de otra queda pendiente y con su solicitud', async () => {
    const hmac = 'sintetico-repetida-bloqueada';
    const item = await makeTitular([{ hmac, type: 'CC' }], null, { hmac });
    const [requestId] = item.requestIds as [string];
    const otherId = await insertParty({ hmac, deleted: true });
    const { subscriberId } = await insertSubscriber(otherId);
    await openMark(otherId, requestId);
    const pending = {
      first_name: 'Nombre sintético',
      anonymized: false,
      mark: 'OPEN',
      ledger: [
        {
          estado: 'ATTENTION_REQUIRED',
          reason_code: 'UNRECONCILED_SCOPE',
          changed_rows: 0,
          request_id: requestId,
        },
      ],
    };

    // De una en una: las dos comparten solicitud y el cursor no puede repetir ni saltar ninguna.
    let cursor: RetentionExpiryCursor | null = null;
    for (let batch = 0; batch < 2; batch += 1) {
      const result: RetentionExpiryBatchResult = await inTenant((manager) =>
        service.runTenantBatch(manager, {
          mode: 'apply',
          actorId,
          runId: randomUUID(),
          today: FISCAL_VENCIDO,
          limit: 1,
          cursor,
        }),
      );
      cursor = result.nextCursor;
    }
    for (const party of [item, { partyId: otherId, subscriberId }]) {
      expect(await titularState(party)).toMatchObject(pending);
    }
    expect(await verify()).toMatchObject({
      vencidosSinProcesar: 2,
      titularesBloqueadosSinSolicitud: 0,
    });

    // Aunque deje de tener repetidas, sin una solicitud propia no se anonimiza ni pierde la suya.
    await q(`UPDATE ${s}.party SET document_number_hmac = 'sintetico-otra' WHERE id = $1`, [
      item.partyId,
    ]);
    await q(
      `INSERT INTO ${s}.party_privacy_marks (party_id, mark, event, actor_id)
       VALUES ($1, 'DATOS_BLOQUEADOS', 'CLOSE', $2)`,
      [item.partyId, actorId],
    );
    expect((await runBatch()).reasonCounts).toEqual({ UNRECONCILED_SCOPE: 1 });
    expect(await titularState({ partyId: otherId, subscriberId })).toMatchObject(pending);
    expect(await requestState(requestId)).toMatchObject({ minimized: false });
    expect(await verify()).toMatchObject({ titularesBloqueadosSinSolicitud: 0 });
  });

  it('sin documento en la solicitud usa el de la ficha para buscar otras fichas', async () => {
    const hmac = 'sintetico-heredada-duplicada';
    const item = await makeTitular([{ hmac: null }], null, { hmac });
    await insertParty({ hmac, deleted: true });
    await expectUnreconciledScope(item, [await insertExpediente({ hmac, type: 'CC' })]);
  });

  it('sin tipo en la solicitud usa el de la ficha para revisar los expedientes', async () => {
    const hmac = 'sintetico-heredada-sin-tipo';
    const item = await makeTitular([{ hmac }], null, { hmac });
    await expectUnreconciledScope(item, [await insertExpediente({ hmac, type: 'CE' })]);
  });

  it('sin documento en la solicitud cubre los expedientes del documento de la ficha', async () => {
    const hmac = 'sintetico-heredada-expediente';
    const item = await makeTitular([{ hmac: null }], null, { hmac });
    const expedienteId = await insertExpediente({ hmac, type: 'CC' });
    await runBatch();
    expect(await titularState(item)).toMatchObject({ anonymized: true, mark: 'CLOSE' });
    expect(await expedienteName(expedienteId)).not.toBe('Expediente sintético');
  });

  it('el mismo número presentado con dos tipos: manda el de la ficha', async () => {
    const item = await makeTitular([
      { hmac: 'sintetico-dos-tipos', type: 'CC' },
      { hmac: 'sintetico-dos-tipos', type: 'CE' },
    ]);
    await expectUnreconciledScope(item, [
      await insertExpediente({ hmac: 'sintetico-dos-tipos', type: 'CC' }),
      await insertExpediente({ hmac: 'sintetico-dos-tipos', type: 'CE' }),
    ]);
  });

  it.each(['otra ficha', 'un suscriptor sin ficha'])(
    'un expediente del titular enlazado a %s con contrato activo falla cerrado',
    async (caso) => {
      const hmac = `sintetico-${caso}`;
      const item = await makeTitular([{ hmac }]);
      const expediente = await insertExpediente({ hmac });
      const otraFicha = caso === 'otra ficha' ? await insertParty() : null;
      await insertSubscriber(otraFicha, expediente, 'ACTIVE');
      await expectUnreconciledScope(item, [expediente]);
    },
  );

  it.each([
    ['otro documento', 'sintetico-otro-documento'],
    ['documento nulo', null],
  ])(
    'un expediente enlazado al suscriptor del titular con %s falla cerrado',
    async (_caso, hmac) => {
      const expediente = await insertExpediente({ hmac });
      const item = await makeTitular([{}], expediente);
      await expectUnreconciledScope(item, [expediente]);
    },
  );

  it('un expediente enlazado ya anonimizado no bloquea al titular', async () => {
    const expediente = await insertExpediente();
    await q(
      `UPDATE ${s}.expediente_records
          SET full_name = 'ANONIMIZADO', anonymized_at = now(), anonymized_request_id = $2
        WHERE id = $1`,
      [expediente, randomUUID()],
    );
    const item = await makeTitular([{}], expediente);
    await runBatch();
    expect(await titularState(item)).toMatchObject({
      anonymized: true,
      mark: 'CLOSE',
      ledger: [{ estado: 'COMPLETE' }],
    });
  });

  describe('suscriptor sin ficha con el número del titular', () => {
    const hmac = (document: string) => hmacPii(document, hashKey);
    const newDocument = () => String(randomInt(100_000_000, 999_999_999));

    /** Sin ficha, con su número cifrado y un contrato terminado en 2020 salvo que se indique. */
    async function insertUnlinked(
      number: string,
      input: { type?: string; key?: Buffer; contractStatus?: 'TERMINATED' | 'ACTIVE' } = {},
    ) {
      const item = await insertSubscriber(null, null, input.contractStatus);
      await q(
        `UPDATE ${s}.subscribers SET document_type = $2, document_number_encrypted = $3,
           document_number_hmac = $4 WHERE id = $1`,
        [
          item.subscriberId,
          input.type ?? 'CC',
          encryptAes256Gcm(number, input.key ?? encryptionKey),
          hmac(number),
        ],
      );
      return item;
    }
    // El que no se puede leer dejaría pendientes a los titulares de los demás casos.
    afterEach(async () => {
      await q(
        `UPDATE ${s}.subscribers SET document_number_encrypted = 'sintetico'
          WHERE party_id IS NULL AND anonymized_at IS NULL AND document_number_encrypted IS NOT NULL`,
      );
    });
    const pendingScope = {
      first_name: 'Nombre sintético',
      anonymized: false,
      mark: 'OPEN',
      ledger: [expect.objectContaining({ reason_code: 'UNRECONCILED_SCOPE' })],
    };

    it.each<[string, (document: string) => string]>([
      ['', String],
      [' y el número con puntos', (document) => document.replace(/(\d{3})(?=\d)/gu, '$1.')],
    ])(
      'con contrato abierto%s retiene al titular; vencido, lo deja pendiente',
      async (_caso, written) => {
        const document = newDocument();
        const item = await makeTitular([{ hmac: hmac(document) }]);
        const { contractId } = await insertUnlinked(written(document), {
          contractStatus: 'ACTIVE',
        });

        await runBatch();
        expect(await titularState(item)).toMatchObject({ ...pendingScope, ledger: [] });
        expect(
          await inTenant((manager) =>
            service['processTitular'](manager, actorId, {
              partyId: item.partyId,
              requestId: item.requestIds[0]!,
              eligibleOn: FISCAL_VENCIDO,
            }),
          ),
        ).toBe('OPEN_CONTRACT');

        await q(
          `UPDATE ${s}.contracts SET status = 'TERMINATED', terminated_at = '2020-06-01' WHERE id = $1`,
          [contractId],
        );
        await runBatch();
        expect(await titularState(item)).toMatchObject(pendingScope);
      },
    );

    it.each<[string, (document: string) => [string, { type?: string; key?: Buffer }]]>([
      ['de otro tipo', (document) => [document, { type: 'CE' }]],
      ['con un número ilegible', () => [newDocument(), { key: randomBytes(32) }]],
    ])('%s y contrato abierto deja al titular pendiente', async (_caso, unlinked) => {
      const document = newDocument();
      const item = await makeTitular([{ hmac: hmac(document) }]);
      const [number, input] = unlinked(document);
      await insertUnlinked(number, { ...input, contractStatus: 'ACTIVE' });
      await runBatch();
      expect(await titularState(item)).toMatchObject(pendingScope);
    });

    it('con cédula, sin el dígito que la ficha NIT tiene pegado, deja al titular pendiente', async () => {
      const number = newDocument();
      const withDigit = hmac(`${number}${calculateNitVerificationDigit(number)}`);
      const item = await makeTitular([{ hmac: withDigit, type: 'NIT' }], null, { type: 'NIT' });
      await insertUnlinked(number, { contractStatus: 'ACTIVE' });
      await runBatch();
      expect(await titularState(item)).toMatchObject(pendingScope);
    });

    it('con otro número no impide anonimizar', async () => {
      const item = await makeTitular([{ hmac: hmac(newDocument()) }]);
      await insertUnlinked(newDocument(), { contractStatus: 'ACTIVE' });
      await runBatch();
      expect(await titularState(item)).toMatchObject({ anonymized: true, mark: 'CLOSE' });
    });

    it.each<[string, string, string, string | null]>([
      ['con puntos', 'document_number_encrypted', '1.', null],
      ['en el NIT', 'fiscal_document_encrypted', '', 'nit'],
    ])(
      'un prospecto con su número %s se conserva mientras tenga contrato',
      async (_caso, column, prefix, nit) => {
        const document = newDocument();
        const number = `${prefix}${document}`;
        const [prospect, control] = [
          await insertExpediente({ status: 'DESCARTADO', type: nit ? 'NIT' : 'CC' }),
          await insertExpediente({ status: 'DESCARTADO', type: 'CC' }),
        ];
        await q(
          `UPDATE ${s}.expediente_records SET ${column} = $2, document_number_hmac = $3
            WHERE id = $1`,
          [prospect, encryptAes256Gcm(number, encryptionKey), nit ? null : hmac(number)],
        );
        await q(
          `UPDATE ${s}.expediente_records SET document_number_encrypted = $2,
             document_number_hmac = $3 WHERE id = $1`,
          [control, encryptAes256Gcm(`9${document}`, encryptionKey), hmac(`9${document}`)],
        );
        const { subscriberId, contractId } = await insertUnlinked(number.replace(/\D/gu, ''), {
          contractStatus: 'ACTIVE',
        });
        if (nit) {
          await q(
            `UPDATE ${s}.subscribers SET person_type = 'JURIDICA', business_name = 'Sintética',
               document_type = NULL, document_number_encrypted = NULL, document_number_hmac = NULL,
               nit = $2 WHERE id = $1`,
            [subscriberId, document],
          );
        }
        await runBatch();
        expect(await expedienteName(prospect)).toBe('Expediente sintético');
        expect(await expedienteName(control)).toBe('ANONIMIZADO');

        await q(
          `UPDATE ${s}.contracts SET status = 'TERMINATED', terminated_at = '2010-06-01' WHERE id = $1`,
          [contractId],
        );
        await runBatch();
        expect(await expedienteName(prospect)).toBe('ANONIMIZADO');
      },
    );
  });

  describe('supresión negada por contrato vigente, con el contrato ya terminado', () => {
    /** Titular sin marca: con contrato vigente, la negativa no lo bloquea. */
    async function makeDenied(
      suppressions: Suppression[] = [{}],
      contractStatus: 'TERMINATED' | 'ACTIVE' = 'TERMINATED',
      party: { hmac?: string | undefined } = {},
      hmac = `sintetico-negada-${randomUUID()}`,
    ) {
      const partyId = await insertParty({ hmac, ...party });
      const { subscriberId, contractId } = await insertSubscriber(partyId, null, contractStatus);
      const requestIds: string[] = [];
      for (const suppression of suppressions) {
        requestIds.push(
          await insertSuppression(partyId, {
            hmac,
            legalBasis: 'DEBER_CONTRACTUAL',
            ...suppression,
          }),
        );
      }
      return { partyId, subscriberId, contractId, requestIds, hmac };
    }
    const reviewsOf = (requestIds: string[]) =>
      q<{ id: string; request_id: string; due_at: string; done: boolean }>(
        `SELECT id, request_id, due_at::text, done_at IS NOT NULL AS done
             FROM ${s}.data_subject_request_tasks
            WHERE kind = 'REVISAR_SUPRESION_NEGADA' AND request_id = ANY($1::uuid[])`,
        [requestIds],
      );
    const completeReview = (requestIds: string[]) =>
      q(
        `UPDATE ${s}.data_subject_request_tasks SET done_at = now(), done_by = $2, note = 'Revisado'
            WHERE request_id = ANY($1::uuid[])`,
        [requestIds, actorId],
      );
    const terminate = (contractId: string) =>
      q(
        `UPDATE ${s}.contracts SET status = 'TERMINATED', terminated_at = '2020-06-01T12:00:00Z'
          WHERE id = $1`,
        [contractId],
      );
    const untouched = { first_name: 'Nombre sintético', anonymized: false, ledger: [] };

    // Lo que dejó otro caso no vence ni queda pendiente en este.
    const settleRequests = () =>
      q(
        `UPDATE ${s}.data_subject_requests SET legal_basis = 'OTRO', resolved_at = '2026-06-01'
          WHERE minimized_at IS NULL AND status = 'NO_PROCEDENTE'`,
      );
    beforeEach(settleRequests);
    afterAll(settleRequests);

    it('queda pendiente de revisión, sin anonimizar ni minimizar, y el tenant no concilia', async () => {
      const item = await makeDenied();
      const preview = await inTenant((manager) => service.previewTenant(manager, FISCAL_VENCIDO));
      expect(preview.revisionManual).toEqual([
        { partyId: item.partyId, requestId: item.requestIds[0] },
      ]);

      const result = await runBatch();
      await runBatch();

      expect(result).toMatchObject({
        status: 'COMPLETE',
        counts: { titulares: 0, solicitudes: 0, failed: 0 },
      });
      expect(await reviewsOf(item.requestIds)).toEqual([
        expect.objectContaining({
          request_id: item.requestIds[0],
          due_at: '2026-12-09',
          done: false,
        }),
      ]);
      expect(await titularState(item)).toMatchObject(untouched);
      expect(await requestState(item.requestIds[0]!)).toMatchObject({
        party_id: item.partyId,
        minimized: false,
      });
      expect(await verify()).toMatchObject({
        supresionesPorRevisar: 1,
        tenantConciliado: false,
      });
    });

    it('completada la revisión sale de la lista y la solicitud se minimiza en su plazo', async () => {
      const item = await makeDenied([
        { receivedAt: '2020-05-01T12:00:00Z', resolvedAt: '2020-05-15T12:00:00Z' },
        {},
      ]);
      await runBatch();
      const reviews = await reviewsOf(item.requestIds);
      expect(reviews.map((review) => review.request_id)).toEqual([item.requestIds[1]]);
      await completeReview(item.requestIds);

      // La que lleva la decisión sale después de las que cubre.
      for (const id of item.requestIds) {
        expect((await runBatch()).counts).toMatchObject({
          titulares: 0,
          solicitudes: 1,
          failed: 0,
        });
        expect(await requestState(id)).toMatchObject({ minimized: true });
      }
      expect(await reviewsOf(item.requestIds)).toHaveLength(1);
      expect((await titularState(item)).anonymized).toBe(false);
      expect(await verify()).toMatchObject({ supresionesPorRevisar: 0, tenantConciliado: true });
    });

    it('con contrato abierto o un plazo vigente no se lista, y la solicitud se conserva', async () => {
      const open = await makeDenied([{}], 'ACTIVE');
      const fiscal = await makeDenied();
      await insertFiscalDocument(fiscal, '2020-08-01');

      await runBatch();

      const requestIds = [...open.requestIds, ...fiscal.requestIds];
      expect(await reviewsOf(requestIds)).toEqual([]);
      for (const id of requestIds) {
        expect(await requestState(id)).toMatchObject({ minimized: false });
      }
      expect(await verify()).toMatchObject({ supresionesPorRevisar: 0, tenantConciliado: true });
    });

    it('un contrato abierto solo en una ficha repetida también evita la revisión', async () => {
      const item = await makeDenied();
      const otherId = await insertParty({ hmac: item.hmac, deleted: true });
      const other = await insertSubscriber(otherId, null, 'ACTIVE');
      // Con otro tipo de documento puede ser otra persona: su contrato no cuenta.
      await insertSubscriber(await insertParty({ hmac: item.hmac, type: 'CE' }), null, 'ACTIVE');

      await runBatch();
      expect(await reviewsOf(item.requestIds)).toEqual([]);
      expect(await requestState(item.requestIds[0]!)).toMatchObject({ minimized: false });
      expect(await verify()).toMatchObject({ supresionesPorRevisar: 0 });

      await terminate(other.contractId);
      await runBatch();
      expect(await reviewsOf(item.requestIds)).toHaveLength(1);
      expect(await verify()).toMatchObject({ supresionesPorRevisar: 1 });
    });

    it('un contrato abierto solo en un suscriptor sin ficha también evita la revisión', async () => {
      const number = String(randomInt(100_000_000, 999_999_999));
      const item = await makeDenied([{}], 'TERMINATED', {}, hmacPii(number, hashKey));
      const written = encryptAes256Gcm(number.replace(/(\d{3})(?=\d)/gu, '$1.'), encryptionKey);
      const setDocument = (id: string, type: string) =>
        q(
          `UPDATE ${s}.subscribers SET document_type = $2, document_number_encrypted = $3
            WHERE id = $1`,
          [id, type, written],
        );
      const unlinked = await insertSubscriber(null, null, 'ACTIVE');
      await setDocument(unlinked.subscriberId, 'CC');
      // Con otro tipo de documento puede ser otra persona: su contrato no cuenta.
      await setDocument((await insertSubscriber(null, null, 'ACTIVE')).subscriberId, 'CE');

      await runBatch();
      expect(await reviewsOf(item.requestIds)).toEqual([]);
      expect(await requestState(item.requestIds[0]!)).toMatchObject({ minimized: false });

      await terminate(unlinked.contractId);
      await runBatch();
      expect(await reviewsOf(item.requestIds)).toHaveLength(1);
    });

    it('negada en dos fichas repetidas es un solo pendiente, en la negativa más reciente', async () => {
      const item = await makeDenied();
      const otherId = await insertParty({ hmac: item.hmac, deleted: true });
      const latest = await insertSuppression(otherId, {
        hmac: item.hmac,
        legalBasis: 'DEBER_CONTRACTUAL',
        resolvedAt: '2020-07-01T12:00:00Z',
      });
      const requestIds = [...item.requestIds, latest];

      await runBatch();
      expect((await reviewsOf(requestIds)).map((review) => review.request_id)).toEqual([latest]);
      expect(await verify()).toMatchObject({ supresionesPorRevisar: 1 });

      await completeReview([latest]);
      // La que lleva la decisión sale después de las que cubre.
      for (const id of requestIds) {
        expect((await runBatch()).counts).toMatchObject({ solicitudes: 1, failed: 0 });
        expect(await requestState(id)).toMatchObject({ minimized: true });
      }
      expect(await verify()).toMatchObject({ supresionesPorRevisar: 0, tenantConciliado: true });
    });

    it('la decisión cubre las negativas anteriores de otra ficha aunque venza antes', async () => {
      const item = await makeDenied();
      await runBatch();
      // Negada en la repetida antes de decidir la primera; vence años después.
      const otherId = await insertParty({ hmac: item.hmac, deleted: true });
      const later = await insertSuppression(otherId, {
        hmac: item.hmac,
        legalBasis: 'DEBER_CONTRACTUAL',
        resolvedAt: '2026-06-01T12:00:00Z',
      });
      const [first] = item.requestIds as [string];
      await completeReview([first]);

      for (let run = 0; run < 2; run += 1) {
        expect((await runBatch()).counts).toMatchObject({ solicitudes: 0, failed: 0 });
        expect(await verify()).toMatchObject({ supresionesPorRevisar: 0, tenantConciliado: true });
      }
      expect(await requestState(first)).toMatchObject({ minimized: false });
      expect(await reviewsOf([later])).toEqual([]);

      // Vencida también la otra, salen las dos y nada las reabre.
      await q(`UPDATE ${s}.data_subject_requests SET resolved_at = '2020-06-15' WHERE id = $1`, [
        later,
      ]);
      for (const id of [later, first]) {
        expect((await runBatch()).counts).toMatchObject({ solicitudes: 1, failed: 0 });
        expect(await requestState(id)).toMatchObject({ minimized: true });
      }
      expect(await reviewsOf([later])).toEqual([]);
    });

    it('un error SQL al evaluar una negativa se cuenta como fallo y no detiene a los demás', async () => {
      const broken = await makeDenied();
      const item = await makeDenied();
      const duty = service['duty'];
      const evaluate = duty.evaluate.bind(duty);
      const spy = jest.spyOn(duty, 'evaluate').mockImplementation(async (manager, ...args) => {
        if (args[0] === broken.partyId) await manager.query('SELECT columna_inexistente');
        return evaluate(manager, ...args);
      });
      try {
        const preview = await inTenant((manager) => service.previewTenant(manager, FISCAL_VENCIDO));
        expect(preview.revisionManual).toHaveLength(2);
        expect(await verify()).toMatchObject({ supresionesPorRevisar: 2, tenantConciliado: false });

        expect(await runBatch()).toMatchObject({
          status: 'ATTENTION_REQUIRED',
          counts: { failed: 1 },
          reasonCounts: { SCHEMA_INCOMPATIBLE: 1 },
        });
      } finally {
        spy.mockRestore();
      }
      expect(await reviewsOf(broken.requestIds)).toEqual([]);
      expect(await requestState(broken.requestIds[0]!)).toMatchObject({ minimized: false });
      expect(await reviewsOf(item.requestIds)).toHaveLength(1);
    });

    it('anonimizado desde la solicitud de otra ficha sale de pendientes y se minimiza', async () => {
      const item = await makeDenied();
      const otherId = await insertParty({ hmac: item.hmac, deleted: true });
      await runBatch();
      expect(await reviewsOf(item.requestIds)).toHaveLength(1);

      await inTenant((manager) =>
        service['erasurePort']!.anonymize(
          {
            requestId: randomUUID(),
            partyId: otherId,
            additionalPartyIds: [item.partyId],
            requesterDocumentHmac: item.hmac,
            requesterDocumentType: DocumentTypeParty.CC,
            expedienteIds: [],
            actorId,
          },
          { manager },
        ),
      );

      expect(await verify()).toMatchObject({ supresionesPorRevisar: 0 });
      // La tarea que quedó abierta ya no decide nada: no retiene la solicitud.
      expect((await runBatch()).counts).toMatchObject({ solicitudes: 1, failed: 0 });
      expect(await requestState(item.requestIds[0]!)).toMatchObject({ minimized: true });
      expect(await verify()).toMatchObject({ tenantConciliado: true });
    });

    it.each([
      ['la ficha tiene otro número', 'sintetico-ficha-distinta'],
      ['la ficha no tiene número', undefined],
    ])('si %s se revisa a mano sin mirar el deber de otra persona', async (_caso, partyHmac) => {
      const item = await makeDenied([{}], 'ACTIVE', { hmac: partyHmac });
      for (const hmac of [item.hmac, partyHmac]) {
        await insertSubscriber(await insertParty({ hmac, deleted: true }), null, 'ACTIVE');
      }

      await runBatch();
      expect(await reviewsOf(item.requestIds)).toEqual([]);

      await terminate(item.contractId);
      await runBatch();
      expect(await reviewsOf(item.requestIds)).toHaveLength(1);
    });

    it('una marca abierta solo con una negativa por contrato no anonimiza: se revisa a mano', async () => {
      const item = await makeDenied();
      const [requestId] = item.requestIds as [string];
      await openMark(item.partyId, requestId);
      // Repetida que bloqueó la misma solicitud.
      const otherId = await insertParty({ hmac: item.hmac, deleted: true });
      const other = { partyId: otherId, ...(await insertSubscriber(otherId)) };
      await openMark(otherId, requestId);

      expect((await runBatch()).counts).toMatchObject({ titulares: 0, failed: 0 });

      for (const party of [item, other]) {
        expect(await titularState(party)).toMatchObject({ ...untouched, mark: 'OPEN' });
      }
      expect(await reviewsOf([requestId])).toHaveLength(1);
      expect(await verify()).toMatchObject({ supresionesPorRevisar: 1, tenantConciliado: false });
    });

    it('procesada directamente, la marca solo con negativa por contrato tampoco anonimiza', async () => {
      const item = await makeDenied();
      await openMark(item.partyId, item.requestIds[0]!);
      const reason = await inTenant((manager) =>
        service['processTitular'](manager, actorId, {
          partyId: item.partyId,
          requestId: item.requestIds[0]!,
          eligibleOn: FISCAL_VENCIDO,
        }),
      );
      expect(reason).toBe('REQUEST_CHANGED');
      expect((await titularState(item)).anonymized).toBe(false);
    });

    it('si después se negó por deber legal, lo atiende el motor y no se lista', async () => {
      const item = await makeDenied([
        {},
        { legalBasis: 'DEBER_LEGAL_CONSERVACION', receivedAt: '2020-06-10T12:00:00Z' },
      ]);
      await openMark(item.partyId, item.requestIds[1]!);

      await runBatch();

      expect(await titularState(item)).toMatchObject({ anonymized: true, mark: 'CLOSE' });
      expect(await reviewsOf(item.requestIds)).toEqual([]);
      expect(await verify()).toMatchObject({ supresionesPorRevisar: 0, tenantConciliado: true });
    });

    it('un contrato terminado sin fecha también se revisa a mano', async () => {
      const item = await makeDenied();
      await q(`ALTER TABLE ${s}.contracts DISABLE TRIGGER USER`);
      await q(`UPDATE ${s}.contracts SET terminated_at = NULL WHERE id = $1`, [item.contractId]);
      await q(`ALTER TABLE ${s}.contracts ENABLE TRIGGER USER`);

      const result = await runBatch();

      expect(result.counts.failed).toBe(0);
      expect(await reviewsOf(item.requestIds)).toHaveLength(1);
    });
  });

  /** Amplía el plazo sin confirmar, lanza el lote, espera a verlo bloqueado y confirma. */
  async function runBatchDuringExtension(category: string) {
    const writer = dataSource.createQueryRunner();
    await writer.connect();
    try {
      await writer.startTransaction();
      await writer.query(`UPDATE ${s}.retention_policies SET years = 10 WHERE category = $1`, [
        category,
      ]);
      const [{ pid }] = (await writer.query('SELECT pg_backend_pid() AS pid')) as [{ pid: number }];
      let settled = false;
      const batch = runBatch().finally(() => {
        settled = true;
      });
      let waited = false;
      const deadline = Date.now() + 15_000;
      while (!waited && !settled && Date.now() < deadline) {
        const blocked = await q(
          `SELECT 1 FROM pg_stat_activity
              WHERE wait_event_type = 'Lock' AND $1 = ANY(pg_blocking_pids(pid))`,
          [pid],
        );
        waited = blocked.length > 0;
        if (!waited) await new Promise((resolve) => setTimeout(resolve, 25));
      }
      await writer.commitTransaction();
      await batch;
      return waited;
    } finally {
      if (writer.isTransactionActive) await writer.rollbackTransaction();
      await writer.release();
    }
  }

  // Los dos últimos dejan ampliado su plazo: el piso legal impide reducirlo.
  it('un plazo de prospecto ampliado durante el lote se respeta', async () => {
    const prospecto = await insertExpediente({ status: 'DESCARTADO' });
    expect(await runBatchDuringExtension('PROSPECTO_SIN_CONTRATO')).toBe(true);
    expect(await expedienteName(prospecto)).toBe('Expediente sintético');
  });

  it('un plazo de solicitudes ampliado durante el lote se respeta', async () => {
    const requestId = randomUUID();
    await q(
      `INSERT INTO ${s}.data_subject_requests
           (id, requester_kind, kind, "right", status, received_at, due_at,
            identity_verification_method, identity_verified_at, identity_verified_by,
            requester_document_hmac, resolved_at)
         VALUES ($1, 'TITULAR', 'CONSULTA', 'CONOCER', 'RESUELTA', '2020-05-10', '2020-05-30',
           'DOCUMENTO_PRESENCIAL', '2020-05-20T12:00:00Z', $2, 'sintetico', '2020-06-01T12:00:00Z')`,
      [requestId, actorId],
    );
    const waited = await runBatchDuringExtension('SOLICITUDES_TITULAR');
    expect(await requestState(requestId)).toMatchObject({ hmac: 'sintetico', minimized: false });
    expect(waited).toBe(true);
  });
});
