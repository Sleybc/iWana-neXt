import { randomInt, randomUUID } from 'node:crypto';
import { ExecutionContext, INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AuditLog, resolveMigrationDbCredentials, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  CreateDataSubjectRequest,
  DocumentTypeParty,
  RequestStatus,
} from '@iwana/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { hmacPii } from '../../../common/crypto/pii-hash-key.util';
import { AssuranceTitularErasureParticipant } from '../../assurance/privacy/assurance-titular-erasure.participant';
import { PqrRetentionReadAdapter } from '../../assurance/privacy/pqr-retention-read.adapter';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { AuditService } from '../../audit/audit.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { BillingStandingReadAdapter } from '../../billing/privacy/billing-standing-read.adapter';
import { BillingTitularErasureParticipant } from '../../billing/privacy/billing-titular-erasure.participant';
import { CrmContractStandingReadAdapter } from '../../crm/privacy-adapters/crm-contract-standing-read.adapter';
import { CrmPersonalDataErasureAdapter } from '../../crm/privacy-adapters/crm-personal-data-erasure.adapter';
import { CrmTitularErasureParticipant } from '../../crm/privacy-adapters/titular-erasure/crm-titular-erasure.participant';
import { SupplierProfileReadAdapter } from '../../inventory/privacy/supplier-profile-read.adapter';
import { MediaTitularErasureParticipant } from '../../media/privacy/media-titular-erasure.participant';
import { NetworkTitularErasureParticipant } from '../../network/privacy/network-titular-erasure.participant';
import { PartyTitularErasureParticipant } from '../../parties/privacy/party-titular-erasure.participant';
import { PrivacyRequestsReadAdapter } from './ports/privacy-requests-read.adapter';
import { TitularPartyReadAdapter } from '../../parties/privacy/titular-party-read.adapter';
import { ExecutionOrderTitularErasureParticipant } from '../../tasks/privacy/execution-order-titular-erasure.participant';
import { OperationalTaskTitularErasureParticipant } from '../../tasks/privacy/operational-task-titular-erasure.participant';
import { UserAccountErasureParticipant } from '../../users/privacy/user-account-erasure.participant';
import { WfmTitularErasureParticipant } from '../../wfm/privacy/wfm-titular-erasure.participant';
import { PartyPrivacyMarkEntity } from '../entities/party-privacy-mark.entity';
import { PrivacyMarksAdapter } from '../marks/privacy-marks.adapter';
import * as tenantQuery from '../ports/privacy-tenant-query';
import { PrivacyRequestsController } from './requests.controller';
import { PrivacyRequestsService } from './requests.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

/**
 * `POST /privacy/requests/:id/titular` contra PostgreSQL real, con el guard de permisos, los
 * adaptadores de CRM, Parties, Billing y PQR y la auditoría reales. Datos ficticios.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const keyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const { CC, CE } = DocumentTypeParty;

jest.setTimeout(300_000);

describeWithDb('Asignar la ficha del titular a una solicitud abierta en PostgreSQL real', () => {
  const schemaName = ephemeralSchemaName('tenant_req_titular_');
  const s = `"${schemaName}"`;
  const tenantId = randomUUID();
  const tenantSlug = `req-titular-${schemaName.slice(-10)}`;
  const actorId = randomUUID();
  const permissions = jest.fn();

  let dataSource: DataSource;
  let audit: AuditService;
  let service: PrivacyRequestsService;
  let app: INestApplication;

  const inTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug }, operation);
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await dataSource.query(sql, params)) as T[];
  const newDocument = () => String(randomInt(100_000_000, 999_999_999));
  const hmac = (document: string) => hmacPii(document, Buffer.from(keyHex, 'hex'));

  async function insertParty(
    document: string,
    input: { type?: DocumentTypeParty; state?: 'DELETED' | 'ANONYMIZED' | 'MERGED' } = {},
  ): Promise<string> {
    const id = randomUUID();
    const { state } = input;
    await q(
      `INSERT INTO ${s}.party (id, party_type, document_type, document_number, display_name,
         document_number_hmac, status, deleted_at, anonymized_at, anonymized_request_id)
       VALUES ($1, 'NATURAL', $2, 'sintetico', 'Titular ficticio', $3, $4, $5, $6, $7)`,
      [
        id,
        input.type ?? CC,
        hmac(document),
        state === 'MERGED' ? 'MERGED' : 'ACTIVE',
        state === 'DELETED' ? new Date() : null,
        state === 'ANONYMIZED' ? new Date() : null,
        state === 'ANONYMIZED' ? randomUUID() : null,
      ],
    );
    return id;
  }

  async function insertExpediente(document: string): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO ${s}.expediente_records (id, tenant_id, full_name, created_by, document_number_hmac)
       VALUES ($1, $2, 'Expediente ficticio', $3, $4)`,
      [id, tenantId, actorId, hmac(document)],
    );
    return id;
  }

  /** Expediente del documento, con suscriptor y contrato terminado de la ficha. */
  async function insertCustomer(
    document: string,
    partyId: string,
    terminatedAt: string,
  ): Promise<{ expedienteId: string; subscriberId: string }> {
    const expedienteId = await insertExpediente(document);
    const subscriberId = randomUUID();
    await q(
      `INSERT INTO ${s}.subscribers
         (id, tenant_id, party_id, expediente_id, person_type, customer_segment, document_type,
          document_number_encrypted, first_name, last_name, stratum, email_encrypted,
          phone_encrypted, vat_treatment, tax_regime, vat_responsibility, address, created_by)
       VALUES ($1, $2, $3, $4, 'NATURAL', 'RESIDENTIAL', 'CC', 'sintetico', 'Nombre ficticio',
         'Apellido ficticio', 3, 'sintetico', 'sintetico', 'STANDARD', 'SIMPLIFIED', 'RESPONSABLE',
         'Dirección ficticia', $5)`,
      [subscriberId, tenantId, partyId, expedienteId, actorId],
    );
    await q(
      `INSERT INTO ${s}.contracts (id, tenant_id, subscriber_id, plan_id, plan_snapshot_json, status,
         terminated_at, additional_product_ids, additional_service_ids)
       VALUES ($1, $2, $3, 'plan-sintetico', '{}'::jsonb, 'TERMINATED', $4, '{}', '{}')`,
      [randomUUID(), tenantId, subscriberId, terminatedAt],
    );
    return { expedienteId, subscriberId };
  }

  /** Solicitud sin ficha; `complete` la deja en trámite. */
  async function openRequest(
    document: string,
    input: Partial<CreateDataSubjectRequest> & { complete?: boolean } = {},
  ): Promise<string> {
    const { complete = false, ...overrides } = input;
    const created = await inTenant(() =>
      service.create(
        {
          kind: 'CONSULTA',
          right: 'SUPRIMIR',
          requesterKind: 'TITULAR',
          requesterName: 'Solicitante ficticio',
          requesterDocumentType: CC,
          requesterDocument: document,
          requesterContact: 'solicitante@example.invalid',
          identityVerificationMethod: 'DOCUMENTO_PRESENCIAL',
          ...overrides,
        },
        actorId,
      ),
    );
    const { id } = created.request;
    if (complete) await inTenant(() => service.transition(id, 'complete', {}, actorId));
    return id;
  }

  const post = (id: string, action: string, body: object) =>
    request(app.getHttpServer()).post(`/privacy/requests/${id}/${action}`).send(body);
  const assign = (id: string, documentNumber: string, documentType: string = CC) =>
    post(id, 'titular', { documentType, documentNumber });
  const preview = async (id: string) =>
    (await request(app.getHttpServer()).get(`/privacy/requests/${id}/erasure-preview`).expect(200))
      .body.data as { eligible: boolean; blockers: string[]; candidateExpedienteIds: string[] };
  const reject = (id: string) =>
    post(id, 'reject', {
      responseText: 'Respuesta ficticia.',
      responseChannel: 'EMAIL',
      legalBasis: 'DEBER_LEGAL_CONSERVACION',
    });
  const resolve = (id: string, expedienteIds?: string[]) =>
    post(id, 'resolve', {
      responseText: 'Respuesta ficticia.',
      responseChannel: 'EMAIL',
      ...(expedienteIds ? { erasure: { confirm: true, expedienteIds } } : {}),
    });

  const partyOf = async (id: string) =>
    (
      await q<{ party_id: string | null }>(
        `SELECT party_id FROM ${s}.data_subject_requests WHERE id = $1`,
        [id],
      )
    )[0]?.party_id;
  const marksOf = async (partyId: string) =>
    (
      await q<{ mark: string }>(
        `SELECT mark || ':' || event AS mark FROM ${s}.party_privacy_marks
          WHERE party_id = $1 ORDER BY occurred_at, id`,
        [partyId],
      )
    ).map((row) => row.mark);
  const assignmentEvents = (id: string) =>
    q(
      `SELECT from_status, to_status, actor_id FROM ${s}.data_subject_request_events
        WHERE request_id = $1 AND reason = 'TITULAR_ASIGNADO'`,
      [id],
    );
  const assignmentAudits = (id: string) =>
    q(
      `SELECT action, user_id, old_value, new_value FROM ${s}.audit_logs
        WHERE entity_id = $1 AND new_value->>'operation' = 'REQUEST_TITULAR_ASSIGNED'`,
      [id],
    );
  /** Nada quedó escrito por el intento. */
  async function expectUntouched(id: string, partyId: string | null = null): Promise<void> {
    expect(await partyOf(id)).toBe(partyId);
    expect(await assignmentEvents(id)).toHaveLength(0);
    expect(await assignmentAudits(id)).toHaveLength(0);
  }

  const statusOf = async (id: string) =>
    (
      await q<{ status: string }>(`SELECT status FROM ${s}.data_subject_requests WHERE id = $1`, [
        id,
      ])
    )[0]?.status;
  const anonymized = async (partyId: string, subscriberId: string, expedienteId: string) =>
    Object.values(
      (
        await q(
          `SELECT (SELECT anonymized_at IS NOT NULL FROM ${s}.party WHERE id = $1) AS party,
                  (SELECT anonymized_at IS NOT NULL FROM ${s}.subscribers WHERE id = $2) AS subscriber,
                  (SELECT anonymized_at IS NOT NULL FROM ${s}.expediente_records WHERE id = $3) AS expediente`,
          [partyId, subscriberId, expedienteId],
        )
      )[0]!,
    );
  const revocations = (id: string) =>
    q(`SELECT party_id, purpose, granted FROM ${s}.data_authorizations WHERE source_ref = $1`, [
      `privacy-request:${id}:REVOCATION`,
    ]);
  /** Falta asignar la ficha: la vista previa lo dice y resolver no cambia nada. */
  async function expectTitularRequired(id: string, expedienteIds?: string[]): Promise<void> {
    if (expedienteIds) {
      expect(await preview(id)).toMatchObject({
        eligible: false,
        blockers: ['TITULAR_NOT_ASSIGNED'],
      });
    }
    const response = await resolve(id, expedienteIds);
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({
      code: 'PRIVACY_REQUEST_TITULAR_REQUIRED',
      message: 'Asigna la ficha del titular antes de resolver la solicitud.',
    });
    expect(await statusOf(id)).toBe('EN_TRAMITE');
    expect(await revocations(id)).toEqual([]);
  }

  beforeAll(async () => {
    const databaseName = process.env['DB_NAME'] ?? '';
    if (!allowedDatabaseName.test(databaseName)) {
      throw new Error(
        'Integración titular de la solicitud: DB_NAME debe ser test o iwana_it_*; nunca desarrollo.',
      );
    }
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? '127.0.0.1',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5432', 10),
      username: credentials.username,
      password: credentials.password,
      database: databaseName,
      entities: [AuditLog, PartyPrivacyMarkEntity],
      migrations: [],
      synchronize: false,
      logging: false,
      extra: { max: 4, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(`CREATE SCHEMA ${s}`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Titular de la solicitud sintético', $2, $3, 'ACTIVE', 'req-titular@example.invalid')`,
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
      MFA_ENCRYPTION_KEY: keyHex,
      PII_ENCRYPTION_KEY: keyHex,
      PII_HASH_KEY: keyHex,
    });
    audit = new AuditService(dataSource, {} as never);
    const participants = await Test.createTestingModule({
      providers: [
        { provide: ConfigService, useValue: config },
        { provide: AuditService, useValue: audit },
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
        CrmPersonalDataErasureAdapter,
      ],
    }).compile();
    const permissionsService = {
      getEffectivePermissionsForUser: permissions,
    } as unknown as EffectivePermissionsService;
    service = new PrivacyRequestsService(
      dataSource,
      config,
      audit,
      { suspendForImpersonation: jest.fn() } as never,
      new CrmContractStandingReadAdapter(),
      { findOne: jest.fn() } as never,
      permissionsService,
      participants.get(CrmPersonalDataErasureAdapter),
      new BillingStandingReadAdapter(),
      new PqrRetentionReadAdapter(),
      undefined,
      new TitularPartyReadAdapter(),
    );

    const moduleRef = await Test.createTestingModule({
      controllers: [PrivacyRequestsController],
      providers: [
        { provide: PrivacyRequestsService, useValue: service },
        { provide: EffectivePermissionsService, useValue: permissionsService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest().user = {
            sub: actorId,
            type: 'tenant',
            role: 'ADMIN',
          };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    // El tenant del JWT lo fija en producción el middleware de tenancy.
    app.use((_req: unknown, _res: unknown, next: () => void) =>
      TenantContext.run({ tenantId, schemaName, tenantSlug }, next),
    );
    await app.init();
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    if (!dataSource?.isInitialized) return;
    if (!/^tenant_req_titular_itx[0-9a-z]{8}[a-f0-9]{8}$/u.test(schemaName)) {
      throw new Error('Schema de limpieza inválido.');
    }
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  const allPermissions = [
    AccessPermissionKey.PRIVACY_READ,
    AccessPermissionKey.PRIVACY_MANAGE,
    AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ,
  ];
  beforeEach(() => {
    permissions.mockResolvedValue(allPermissions);
  });
  afterEach(() => jest.restoreAllMocks());

  it('sin ficha no se resuelve ni se rechaza; asignada, la supresión se resuelve', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const { expedienteId, subscriberId } = await insertCustomer(
      document,
      partyId,
      '2015-03-01T12:00:00Z',
    );
    const id = await openRequest(document, { complete: true });
    await expectTitularRequired(id, [expedienteId]);
    expect(await anonymized(partyId, subscriberId, expedienteId)).toEqual([false, false, false]);
    expect((await reject(id)).status).toBe(409);

    const response = await assign(id, document).expect(200);

    expect(response.body.data.request).toMatchObject({ id, partyId, status: 'EN_TRAMITE' });
    expect(await preview(id)).toMatchObject({
      eligible: true,
      blockers: [],
      candidateExpedienteIds: [expedienteId],
    });
    expect((await resolve(id, [expedienteId])).body.data.request.status).toBe('RESUELTA');
    expect(await anonymized(partyId, subscriberId, expedienteId)).toEqual([true, true, true]);
  });

  const revocation = { right: 'REVOCAR', purpose: 'CONTACTO_COMERCIAL', complete: true } as const;

  it('REVOCAR del titular con ficha: exige asignarla y entonces registra el retiro', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const id = await openRequest(document, revocation);
    await expectTitularRequired(id);

    await assign(id, document).expect(200);

    expect((await resolve(id)).body.data.request.status).toBe('RESUELTA');
    expect(await revocations(id)).toEqual([
      { party_id: partyId, purpose: 'CONTACTO_COMERCIAL', granted: false },
    ]);
  });

  it('REVOCAR presentada por un tercero sin ficha asignada: bloquea', async () => {
    const id = await openRequest(newDocument(), {
      ...revocation,
      requesterKind: 'APODERADO',
      identityVerificationMethod: 'PODER_O_REPRESENTACION',
    });
    await expectTitularRequired(id);
  });

  it('con dos fichas vigentes bloquea y no deja asignar', async () => {
    const document = newDocument();
    const expedienteId = await insertExpediente(document);
    const id = await openRequest(document, { complete: true });
    // El índice único impide sembrar dos fichas vigentes con el mismo tipo y documento.
    jest
      .spyOn(TitularPartyReadAdapter.prototype, 'findCurrentByDocument')
      .mockResolvedValue([randomUUID(), randomUUID()]);

    await expectTitularRequired(id, [expedienteId]);
    expect((await assign(id, document)).body.code).toBe('PRIVACY_REQUEST_TITULAR_NOT_FOUND');
  });

  it.each(['requester_document_type', 'requester_document_hmac'])(
    'sin %s no se puede descartar que tenga ficha: bloquea',
    async (column) => {
      const document = newDocument();
      const erasure = await openRequest(document, { complete: true });
      const withdrawal = await openRequest(document, revocation);
      await q(`UPDATE ${s}.data_subject_requests SET ${column} = NULL WHERE id = ANY($1::uuid[])`, [
        [erasure, withdrawal],
      ]);
      await expectTitularRequired(erasure, []);
      await expectTitularRequired(withdrawal);
    },
  );

  it.each([
    ['no tiene ficha', false],
    ['solo tiene una ficha ya anonimizada', true],
  ])('si el titular %s, se resuelve como hasta ahora', async (_caso, anonymizedParty) => {
    const document = newDocument();
    if (anonymizedParty) await insertParty(document, { state: 'ANONYMIZED' });
    const expedienteId = await insertExpediente(document);
    const erasure = await openRequest(document, { complete: true });
    const withdrawal = await openRequest(document, revocation);

    expect(await preview(erasure)).toMatchObject({ eligible: true, blockers: [] });
    expect((await resolve(erasure, [expedienteId])).body.data.request.status).toBe('RESUELTA');
    expect(
      await q(
        `SELECT anonymized_at IS NOT NULL AS done FROM ${s}.expediente_records WHERE id = $1`,
        [expedienteId],
      ),
    ).toEqual([{ done: true }]);
    expect((await resolve(withdrawal)).body.data.request.status).toBe('RESUELTA');
    expect(await revocations(withdrawal)).toEqual([]);
  });

  it.each([
    ['con otro tipo de documento', { type: CE }],
    ['borrada', { state: 'DELETED' }],
    ['borrada y con otro tipo de documento', { type: CE, state: 'DELETED' }],
    ['fusionada', { state: 'MERGED' }],
  ] as const)(
    'si su única ficha está %s, no se resuelve sin que una persona la revise',
    async (_caso, party) => {
      const document = newDocument();
      const partyId = await insertParty(document, party);
      const expedienteId = await insertExpediente(document);
      const erasure = await openRequest(document, { complete: true });
      const withdrawal = await openRequest(document, revocation);

      expect(await preview(erasure)).toMatchObject({
        eligible: false,
        blockers: ['TITULAR_REVIEW_REQUIRED'],
      });
      for (const [id, expedienteIds] of [
        [erasure, [expedienteId]],
        [withdrawal, undefined],
      ] as const) {
        const response = await resolve(id, expedienteIds && [...expedienteIds]);
        expect(response.status).toBe(409);
        expect(response.body.code).toBe('PRIVACY_REQUEST_TITULAR_REVIEW_REQUIRED');
        expect(JSON.stringify(response.body)).not.toContain(document);
        expect(await statusOf(id)).toBe('EN_TRAMITE');
        expect(await partyOf(id)).toBeNull();
      }
      expect(await revocations(withdrawal)).toEqual([]);
      expect(
        await q(
          `SELECT (SELECT anonymized_at FROM ${s}.party WHERE id = $1) AS party,
                  (SELECT anonymized_at FROM ${s}.expediente_records WHERE id = $2) AS expediente`,
          [partyId, expedienteId],
        ),
      ).toEqual([{ party: null, expediente: null }]);
    },
  );

  it('corregido el tipo de documento de la ficha, se asigna y la supresión la anonimiza', async () => {
    const document = newDocument();
    const partyId = await insertParty(document, { type: CE });
    const id = await openRequest(document, { complete: true });
    expect((await preview(id)).blockers).toEqual(['TITULAR_REVIEW_REQUIRED']);

    await q(`UPDATE ${s}.party SET document_type = $2 WHERE id = $1`, [partyId, CC]);
    expect((await preview(id)).blockers).toEqual(['TITULAR_NOT_ASSIGNED']);
    await assign(id, document).expect(200);

    expect((await resolve(id, [])).body.data.request.status).toBe('RESUELTA');
    expect(
      await q(`SELECT anonymized_at IS NOT NULL AS done FROM ${s}.party WHERE id = $1`, [partyId]),
    ).toEqual([{ done: true }]);
  });

  it('la bandeja filtra las supresiones por revisar y el aviso diario las cuenta', async () => {
    const [id] = [await openRequest(newDocument()), await openRequest(newDocument())];
    await q(
      `INSERT INTO ${s}.data_subject_request_tasks (request_id, kind, due_at)
       VALUES ($1, 'REVISAR_SUPRESION_NEGADA', '2026-12-09')`,
      [id],
    );
    const pending = () =>
      inTenant(() => new PrivacyRequestsReadAdapter(dataSource).dueCounts('2026-12-01'));
    const list = (query: string) =>
      request(app.getHttpServer()).get(`/privacy/requests?pendingTask=${query}`);

    const response = await list('REVISAR_SUPRESION_NEGADA').expect(200);
    expect(response.body.data.map((item: { id: string }) => item.id)).toEqual([id]);
    expect(response.body.meta.total).toBe(1);
    expect((await pending()).pendingReviews).toBe(1);
    await list('OTRA').expect(400);

    await q(
      `UPDATE ${s}.data_subject_request_tasks SET done_at = now(), done_by = $2 WHERE request_id = $1`,
      [id, actorId],
    );
    expect((await list('REVISAR_SUPRESION_NEGADA').expect(200)).body.data).toEqual([]);
    expect((await pending()).pendingReviews).toBe(0);
  });

  describe('certificar la revisión de las fichas', () => {
    const certify = (id: string, note = 'Revisado con el documento a la vista.') =>
      post(id, 'titular-review', { note });

    it.each([
      ['de otra persona', { type: CE }],
      ['borrada', { state: 'DELETED' }],
    ] as const)(
      'si la ficha hallada es %s, la nota permite cerrar sin tocar esa ficha',
      async (_caso, party) => {
        const document = newDocument();
        const partyId = await insertParty(document, party);
        const expedienteId = await insertExpediente(document);
        const erasure = await openRequest(document, { complete: true });
        const withdrawal = await openRequest(document, revocation);

        const response = await certify(erasure);
        expect(response.status).toBe(200);
        expect(response.body.data.tasks).toEqual([
          expect.objectContaining({
            kind: 'CERTIFICAR_REVISION_FICHAS',
            doneBy: actorId,
            doneAt: expect.any(String),
            note: 'Revisado con el documento a la vista.',
          }),
        ]);
        expect((await certify(withdrawal)).status).toBe(200);

        expect(await preview(erasure)).toMatchObject({ eligible: true, blockers: [] });
        expect((await resolve(erasure, [expedienteId])).body.data.request.status).toBe('RESUELTA');
        expect((await resolve(withdrawal)).body.data.request.status).toBe('RESUELTA');
        expect(await q(`SELECT anonymized_at FROM ${s}.party WHERE id = $1`, [partyId])).toEqual([
          { anonymized_at: null },
        ]);
        const audits = await q(
          `SELECT user_id, new_value FROM ${s}.audit_logs
            WHERE entity_id = $1 AND new_value->>'operation' = 'REQUEST_TITULAR_REVIEW_CERTIFIED'`,
          [erasure],
        );
        expect(audits).toEqual([
          {
            user_id: actorId,
            new_value: { operation: 'REQUEST_TITULAR_REVIEW_CERTIFIED', requestId: erasure },
          },
        ]);
      },
    );

    it('una revocación del tratamiento contractual certificada también se puede cerrar', async () => {
      const document = newDocument();
      await insertParty(document, { state: 'DELETED' });
      const id = await openRequest(document, {
        ...revocation,
        purpose: 'TRATAMIENTO_CONTRACTUAL',
      });
      await certify(id).expect(200);
      expect((await resolve(id)).body.data.request.status).toBe('RESUELTA');
    });

    it('no evita asignar una ficha vigente ni sirve si no hay nada que revisar', async () => {
      const document = newDocument();
      const without = await openRequest(document, { complete: true });
      expect((await certify(without)).body.code).toBe('PRIVACY_REQUEST_TITULAR_REVIEW_NOT_NEEDED');

      await insertParty(document, { state: 'DELETED' });
      await certify(without).expect(200);
      expect((await certify(without)).status).toBe(409);
      await insertParty(document);
      await expectTitularRequired(without, []);
      const current = await openRequest(document, { complete: true });
      expect((await certify(current)).body.code).toBe('PRIVACY_REQUEST_TITULAR_REVIEW_NOT_NEEDED');
    });

    it('exige privacy.manage, una nota y una solicitud abierta; si la auditoría falla, no certifica', async () => {
      const document = newDocument();
      await insertParty(document, { state: 'DELETED' });
      const id = await openRequest(document, { complete: true });

      for (const body of [{}, { note: '  ' }, { note: 'a'.repeat(1001) }, { note: 'a', otro: 1 }]) {
        expect((await post(id, 'titular-review', body)).status).toBe(400);
      }
      jest.spyOn(audit, 'logWithin').mockRejectedValueOnce(new Error('Fallo ficticio.'));
      expect((await certify(id)).status).toBe(500);
      expect((await preview(id)).blockers).toEqual(['TITULAR_REVIEW_REQUIRED']);

      permissions.mockResolvedValue([AccessPermissionKey.PRIVACY_READ]);
      expect((await certify(id)).status).toBe(403);
      permissions.mockResolvedValue(allPermissions);
      await q(`UPDATE ${s}.data_subject_requests SET status = 'NO_PROCEDENTE' WHERE id = $1`, [id]);
      expect((await certify(id)).body.code).toBe('PRIVACY_REQUEST_INVALID_TRANSITION');
    });
  });

  it('una ficha creada después de la vista previa también bloquea', async () => {
    const document = newDocument();
    const expedienteId = await insertExpediente(document);
    const id = await openRequest(document, { complete: true });
    expect((await preview(id)).eligible).toBe(true);
    await insertParty(document);
    await expectTitularRequired(id, [expedienteId]);
  });

  it('CONOCER sin asignar la ficha se resuelve como hasta ahora', async () => {
    const document = newDocument();
    await insertParty(document);
    const id = await openRequest(document, { right: 'CONOCER', complete: true });
    expect((await resolve(id)).body.data.request.status).toBe('RESUELTA');
  });

  it('asignar no oculta un expediente que es de otra ficha', async () => {
    const document = newDocument();
    await insertParty(document);
    const { expedienteId } = await insertCustomer(
      document,
      await insertParty(newDocument()),
      '2015-03-01T12:00:00Z',
    );
    const id = await openRequest(document, { complete: true });
    expect((await preview(id)).blockers).toEqual(['TITULAR_NOT_ASSIGNED', 'UNRECONCILED_TITULAR']);
    expect((await resolve(id, [expedienteId])).body.code).toBe('PRIVACY_REQUEST_TITULAR_REQUIRED');
  });

  it('con deber legal vigente, asignar permite rechazar y deja los datos bloqueados', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    await insertCustomer(document, partyId, new Date().toISOString());
    const id = await openRequest(document, { complete: true });
    expect((await reject(id)).status).toBe(409);

    await assign(id, document).expect(200);

    expect(await preview(id)).toMatchObject({ eligible: false, blockers: ['CONSERVATION_DUTY'] });
    expect((await reject(id)).body.data.request.status).toBe('NO_PROCEDENTE');
    expect(await marksOf(partyId)).toEqual(['DATOS_BLOQUEADOS:OPEN']);
  });

  it('el titular solo asigna su propio documento, sin buscar la otra ficha', async () => {
    const document = newDocument();
    const other = newDocument();
    await insertParty(other);
    await insertParty(document, { type: CE });
    const id = await openRequest(document);
    const find = jest.spyOn(TitularPartyReadAdapter.prototype, 'findCurrentByDocument');

    for (const response of [await assign(id, other), await assign(id, document, CE)]) {
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('PRIVACY_REQUEST_TITULAR_MISMATCH');
    }
    expect(find).not.toHaveBeenCalled();
    await expectUntouched(id);
  });

  it('con el mismo número en CC y CE elige la ficha del tipo indicado y tolera el formato', async () => {
    const document = newDocument();
    const cc = await insertParty(document);
    const ce = await insertParty(document, { type: CE });
    const asCc = await openRequest(document);
    const asCe = await openRequest(document, { requesterDocumentType: CE });

    await assign(asCc, ` ${document.slice(0, 3)}.${document.slice(3, 6)}.${document.slice(6)} `);
    await assign(asCe, document, CE);

    expect(await partyOf(asCc)).toBe(cc);
    expect(await partyOf(asCe)).toBe(ce);
  });

  it('el apoderado asigna al titular y no a sí mismo', async () => {
    const attorneyDocument = newDocument();
    const document = newDocument();
    const attorney = await insertParty(attorneyDocument);
    const partyId = await insertParty(document);
    const id = await openRequest(attorneyDocument, {
      requesterKind: 'APODERADO',
      identityVerificationMethod: undefined,
    });

    await assign(id, document).expect(200);

    expect(await partyOf(id)).toBe(partyId);
    expect(partyId).not.toBe(attorney);
  });

  it('una solicitud con ficha no admite otra', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const id = await openRequest(document, { partyId });

    const response = await assign(id, document);

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('PRIVACY_REQUEST_TITULAR_ALREADY_ASSIGNED');
    await expectUntouched(id, partyId);
  });

  it.each<RequestStatus>(['DESISTIDA', 'RESUELTA', 'NO_PROCEDENTE', 'TRASLADADA'])(
    'una solicitud %s no admite asignar al titular',
    async (status) => {
      const document = newDocument();
      await insertParty(document);
      const id = await openRequest(document, { complete: true });
      await q(`UPDATE ${s}.data_subject_requests SET status = $2 WHERE id = $1`, [id, status]);

      const response = await assign(id, document);

      expect(response.status).toBe(409);
      expect(response.body.code).toBe('PRIVACY_REQUEST_INVALID_TRANSITION');
      await expectUntouched(id);
    },
  );

  it.each([undefined, 'DELETED', 'ANONYMIZED', 'MERGED'] as const)(
    'sin una ficha vigente responde 404 (estado: %s)',
    async (state) => {
      const document = newDocument();
      if (state) await insertParty(document, { state });
      const id = await openRequest(document);

      const response = await assign(id, document);

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('PRIVACY_REQUEST_TITULAR_NOT_FOUND');
      expect(JSON.stringify(response.body)).not.toContain(document);
      await expectUntouched(id);
    },
  );

  it.each([
    ['RADICADA', []],
    ['INCOMPLETA', []],
    ['EN_TRAMITE', ['RECLAMO_EN_TRAMITE:OPEN']],
    ['PRORROGADA', ['RECLAMO_EN_TRAMITE:OPEN']],
  ] as const)('un reclamo en %s abre su marca una sola vez', async (status, marks) => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const open = status === 'RADICADA' || status === 'INCOMPLETA';
    const id = await openRequest(document, {
      kind: 'RECLAMO',
      right: 'RECTIFICAR',
      complete: !open,
    });
    await q(`UPDATE ${s}.data_subject_requests SET status = $2 WHERE id = $1`, [id, status]);

    await assign(id, document).expect(200);

    expect(await marksOf(partyId)).toEqual(marks);
    expect(await assignmentEvents(id)).toEqual([
      { from_status: status, to_status: status, actor_id: actorId },
    ]);
    if (open) {
      await post(id, 'complete', {}).expect(201);
      expect(await marksOf(partyId)).toEqual(['RECLAMO_EN_TRAMITE:OPEN']);
    }
  });

  it('una consulta en trámite no abre la marca de reclamo', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const id = await openRequest(document, { right: 'CONOCER', complete: true });

    await assign(id, document).expect(200);

    expect(await marksOf(partyId)).toEqual([]);
  });

  it('dos asignaciones a la vez: solo una gana', async () => {
    const first = newDocument();
    const second = newDocument();
    const parties = [await insertParty(first), await insertParty(second)];
    const id = await openRequest(newDocument(), {
      kind: 'RECLAMO',
      right: 'RECTIFICAR',
      requesterKind: 'CAUSAHABIENTE',
      identityVerificationMethod: undefined,
    });

    const responses = await Promise.all([assign(id, first), assign(id, second)]);

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(responses.find(({ status }) => status === 409)?.body.code).toBe(
      'PRIVACY_REQUEST_TITULAR_ALREADY_ASSIGNED',
    );
    const winner = responses.findIndex(({ status }) => status === 200);
    expect(await partyOf(id)).toBe(parties[winner]);
    expect(await assignmentEvents(id)).toHaveLength(1);
    expect(await assignmentAudits(id)).toHaveLength(1);
  });

  it('un rechazo que empezó antes y espera a la asignación deja la marca cerrada', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const id = await openRequest(document, {
      kind: 'RECLAMO',
      right: 'RECTIFICAR',
      complete: true,
    });
    let rejectionStarted!: () => void;
    let releaseRejection!: () => void;
    const started = new Promise<void>((done) => (rejectionStarted = done));
    const released = new Promise<void>((done) => (releaseRejection = done));
    const { withPrivacyTenant } = tenantQuery;
    // El rechazo abre su transacción y no pide la fila hasta que la asignación la tenga.
    jest.spyOn(tenantQuery, 'withPrivacyTenant').mockImplementationOnce((source, operation) =>
      withPrivacyTenant(source, async (manager) => {
        rejectionStarted();
        await released;
        return operation(manager);
      }),
    );
    const find = TitularPartyReadAdapter.prototype.findCurrentByDocument;
    jest
      .spyOn(TitularPartyReadAdapter.prototype, 'findCurrentByDocument')
      .mockImplementationOnce(async (type, documentHmac, ctx) => {
        const found = await find(type, documentHmac, ctx);
        const [self] = (await ctx.manager.query('SELECT pg_backend_pid() AS pid')) as Array<{
          pid: number;
        }>;
        releaseRejection();
        for (let attempt = 0; attempt < 400; attempt += 1) {
          const waiting = await q(
            'SELECT 1 FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))',
            [self!.pid],
          );
          if (waiting.length > 0) return found;
          await new Promise((next) => setTimeout(next, 25));
        }
        throw new Error('El rechazo no esperó a la asignación.');
      });

    const rejection = inTenant(() =>
      service.transition(
        id,
        'reject',
        {
          responseText: 'Respuesta ficticia.',
          responseChannel: 'EMAIL',
          legalBasis: 'SOLICITANTE_NO_LEGITIMADO',
        },
        actorId,
      ),
    );
    await started;
    await assign(id, document).expect(200);
    await rejection;

    expect(await marksOf(partyId)).toEqual(['RECLAMO_EN_TRAMITE:OPEN', 'RECLAMO_EN_TRAMITE:CLOSE']);
    expect(
      await inTenant(() => new PrivacyMarksAdapter(dataSource).activeMarks([partyId])),
    ).toEqual({ [partyId]: [] });
  });

  it.each([
    ['PRIVACY_REQUEST_TITULAR_MISMATCH', 'TITULAR', 409],
    ['PRIVACY_REQUEST_TITULAR_NOT_FOUND', 'APODERADO', 404],
  ] as const)('el intento fallido %s queda auditado', async (code, requesterKind, status) => {
    const missing = newDocument();
    const id = await openRequest(newDocument(), {
      requesterKind,
      identityVerificationMethod: undefined,
    });

    expect((await assign(id, missing)).status).toBe(status);

    expect(
      await q(
        `SELECT action, user_id, old_value, new_value FROM ${s}.audit_logs
          WHERE entity_id = $1 AND new_value->>'operation' = 'REQUEST_TITULAR_ASSIGN_FAILED'`,
        [id],
      ),
    ).toEqual([
      {
        action: 'UPDATE',
        user_id: actorId,
        old_value: null,
        new_value: { operation: 'REQUEST_TITULAR_ASSIGN_FAILED', requestId: id, code },
      },
    ]);
    await expectUntouched(id);

    const log = jest.spyOn(audit, 'log').mockRejectedValueOnce(new Error('Fallo ficticio.'));
    const response = await assign(id, missing);
    expect(log).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(status);
    expect(response.body.code).toBe(code);
  });

  it('si la auditoría falla se revierte todo', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const id = await openRequest(document, {
      kind: 'RECLAMO',
      right: 'RECTIFICAR',
      complete: true,
    });
    jest.spyOn(audit, 'logWithin').mockRejectedValueOnce(new Error('Fallo ficticio.'));

    expect((await assign(id, document)).status).toBe(500);

    await expectUntouched(id);
    expect(await marksOf(partyId)).toEqual([]);
  });

  it('ni el documento ni su huella quedan en errores, eventos o auditoría', async () => {
    const document = newDocument();
    const missing = newDocument();
    await insertParty(document);
    const id = await openRequest(document);
    const attorneyRequest = await openRequest(newDocument(), {
      requesterKind: 'APODERADO',
      identityVerificationMethod: undefined,
    });

    const errors = [await assign(id, missing), await assign(attorneyRequest, missing)];
    await assign(id, document).expect(200);
    errors.push(await assign(id, document));

    expect(errors.map(({ status }) => status)).toEqual([409, 404, 409]);
    const audits = await assignmentAudits(id);
    expect(audits).toEqual([
      {
        action: 'UPDATE',
        user_id: actorId,
        old_value: null,
        new_value: { operation: 'REQUEST_TITULAR_ASSIGNED', requestId: id },
      },
    ]);
    const traces = JSON.stringify([
      errors.map(({ body }) => body as unknown),
      await q(`SELECT * FROM ${s}.data_subject_request_events WHERE request_id = ANY($1::uuid[])`, [
        [id, attorneyRequest],
      ]),
      await q(`SELECT * FROM ${s}.audit_logs WHERE entity_id = ANY($1::text[])`, [
        [id, attorneyRequest],
      ]),
    ]);
    for (const value of [document, missing]) {
      expect(traces).not.toContain(value);
      expect(traces).not.toContain(hmac(value));
    }
  });

  it('exige privacy.manage y un cuerpo válido', async () => {
    const document = newDocument();
    await insertParty(document);
    const id = await openRequest(document);

    for (const body of [
      {},
      { documentType: 'XX', documentNumber: document },
      { documentType: CC, documentNumber: '   ' },
      { documentType: CC, documentNumber: '---' },
      { documentType: CC, documentNumber: '1'.repeat(101) },
      { documentType: CC, documentNumber: document, partyId: randomUUID() },
    ]) {
      expect((await post(id, 'titular', body)).status).toBe(400);
    }
    expect((await assign(randomUUID(), document)).status).toBe(404);

    permissions.mockResolvedValue([AccessPermissionKey.PRIVACY_READ]);
    expect((await assign(id, document)).status).toBe(403);
    await expectUntouched(id);
  });
});
