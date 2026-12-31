import { randomInt, randomUUID } from 'node:crypto';
import { ExecutionContext, INestApplication, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { AuditLog, resolveMigrationDbCredentials, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  calculateNitVerificationDigit,
  CreateDataSubjectRequest,
  DocumentTypeParty,
  RequestStatus,
} from '@iwana/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { encryptAes256Gcm } from '../../../common/crypto/aes-gcm.util';
import { hmacPii } from '../../../common/crypto/pii-hash-key.util';
import { AssuranceTitularErasureParticipant } from '../../assurance/privacy/assurance-titular-erasure.participant';
import { PqrRetentionReadAdapter } from '../../assurance/privacy/pqr-retention-read.adapter';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { AuditService } from '../../audit/audit.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { BillingStandingReadAdapter } from '../../billing/privacy/billing-standing-read.adapter';
import { BillingTitularErasureParticipant } from '../../billing/privacy/billing-titular-erasure.participant';
import { CrmContractImpersonationAdapter } from '../../crm/privacy-adapters/crm-contract-impersonation.adapter';
import { CrmContractStandingReadAdapter } from '../../crm/privacy-adapters/crm-contract-standing-read.adapter';
import { CrmPersonalDataErasureAdapter } from '../../crm/privacy-adapters/crm-personal-data-erasure.adapter';
import { CrmTitularErasureParticipant } from '../../crm/privacy-adapters/titular-erasure/crm-titular-erasure.participant';
import { SupplierProfileReadAdapter } from '../../inventory/privacy/supplier-profile-read.adapter';
import { InventoryTitularErasureParticipant } from '../../inventory/privacy/inventory-titular-erasure.participant';
import { MediaTitularErasureParticipant } from '../../media/privacy/media-titular-erasure.participant';
import { NetworkTitularErasureParticipant } from '../../network/privacy/network-titular-erasure.participant';
import { PartyTitularErasureParticipant } from '../../parties/privacy/party-titular-erasure.participant';
import { TitularPartyReadAdapter } from '../../parties/privacy/titular-party-read.adapter';
import { ExecutionOrderTitularErasureParticipant } from '../../tasks/privacy/execution-order-titular-erasure.participant';
import { OperationalTaskTitularErasureParticipant } from '../../tasks/privacy/operational-task-titular-erasure.participant';
import { UserAccountErasureParticipant } from '../../users/privacy/user-account-erasure.participant';
import { WfmTitularErasureParticipant } from '../../wfm/privacy/wfm-titular-erasure.participant';
import { PartyPrivacyMarkEntity } from '../entities/party-privacy-mark.entity';
import { PrivacyMarksAdapter } from '../marks/privacy-marks.adapter';
import * as tenantQuery from '../ports/privacy-tenant-query';
import { PrivacyRequestsReadAdapter } from './ports/privacy-requests-read.adapter';
import { PrivacyRequestsController } from './requests.controller';
import { PrivacyRequestsService } from './requests.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { MigrationTitularErasureParticipant } from '../../migration/privacy/migration-titular-erasure.participant';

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

  async function insertExpediente(document: string, type: string | null = null): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO ${s}.expediente_records (id, tenant_id, full_name, created_by, document_number_hmac,
         document_type)
       VALUES ($1, $2, 'Expediente ficticio', $3, $4, $5)`,
      [id, tenantId, actorId, hmac(document), type],
    );
    return id;
  }

  /** Expediente del documento, con suscriptor y contrato terminado de la ficha. */
  async function insertCustomer(
    document: string,
    partyId: string,
    terminatedAt: string,
    type: string | null = null,
  ): Promise<{ expedienteId: string; subscriberId: string }> {
    const expedienteId = await insertExpediente(document, type);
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
      .body.data as {
      eligible: boolean;
      blockers: string[];
      candidateExpedienteIds: string[];
      additionalPartyIds: string[];
    };
  const reject = (id: string, legalBasis = 'DEBER_LEGAL_CONSERVACION') =>
    post(id, 'reject', {
      responseText: 'Respuesta ficticia.',
      responseChannel: 'EMAIL',
      legalBasis,
    });
  const resolve = (
    id: string,
    expedienteIds?: string[],
    extra: object = {},
    additionalPartyIds?: string[],
  ) =>
    post(id, 'resolve', {
      ...extra,
      responseText: 'Respuesta ficticia.',
      responseChannel: 'EMAIL',
      ...(expedienteIds ? { erasure: { confirm: true, expedienteIds, additionalPartyIds } } : {}),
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
  const partyRow = async (id: string) =>
    (await q(`SELECT * FROM ${s}.party WHERE id = $1`, [id]))[0];
  const resolutionAudits = async (id: string) =>
    (
      await q<{ new_value: Record<string, unknown> }>(
        `SELECT new_value FROM ${s}.audit_logs
          WHERE entity_id = $1 AND new_value->>'action' = 'resolve'`,
        [id],
      )
    ).map((row) => row.new_value);
  const reviewed = { otherDocumentTypeReviewed: true };
  const confirmed = { documentMismatchConfirmed: true } as const;
  const duplicated = {
    code: 'PRIVACY_REQUEST_TITULAR_DUPLICATED',
    message:
      'Hay otra ficha con el mismo documento de la persona titular. Escala el caso antes de resolver.',
  };
  const changed = {
    code: 'PRIVACY_ERASURE_CANDIDATES_CHANGED',
    message:
      'Los datos del titular cambiaron desde la vista previa; ' +
      'revisa la vista previa antes de resolver la supresión.',
  };
  const mismatch = {
    code: 'PRIVACY_REQUEST_TITULAR_MISMATCH',
    message:
      'El documento de la ficha asignada falta o no es el de la solicitud. La presentó el propio ' +
      'titular, así que debe ser el mismo; revisa la ficha antes de continuar.',
  };
  const sorted = (ids: string[]) => [...ids].sort();
  /** Sin la lista exacta no cambia nada; con ella se anonimizan la ficha asignada y las demás. */
  async function expectErasesAll(
    id: string,
    expedienteIds: string[],
    assignedId: string,
    additional: string[],
  ): Promise<void> {
    const parties = [assignedId, ...additional];
    const before = await Promise.all(parties.map(partyRow));
    expect(await preview(id)).toMatchObject({
      eligible: true,
      blockers: [],
      candidateExpedienteIds: sorted(expedienteIds),
      additionalPartyIds: sorted(additional),
    });
    for (const list of [undefined, additional.slice(1), [...additional, randomUUID()]]) {
      const response = await resolve(id, expedienteIds, {}, list);
      expect(response.status).toBe(409);
      expect(response.body).toMatchObject(changed);
    }
    expect(await statusOf(id)).toBe('EN_TRAMITE');
    expect(await Promise.all(parties.map(partyRow))).toEqual(before);

    const response = await resolve(id, expedienteIds, {}, additional);
    expect(response.body.data.request.status).toBe('RESUELTA');
    for (const partyId of parties) {
      expect(await partyRow(partyId)).toMatchObject({
        document_number_hmac: null,
        display_name: 'ANONIMIZADO',
        anonymized_request_id: id,
      });
    }
    expect((await resolutionAudits(id))[0]?.['erasure']).toMatchObject({
      additionalParties: additional.length,
    });
  }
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
        InventoryTitularErasureParticipant,
        MigrationTitularErasureParticipant,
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
      new CrmContractImpersonationAdapter(dataSource, new EventEmitter2(), audit),
      new CrmContractStandingReadAdapter(participants.get(CrmTitularErasureParticipant)),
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

  beforeEach(() => {
    permissions.mockResolvedValue([
      AccessPermissionKey.PRIVACY_READ,
      AccessPermissionKey.PRIVACY_MANAGE,
      AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ,
    ]);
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

  it('REVOCAR con dos fichas vigentes bloquea y no deja asignar', async () => {
    const document = newDocument();
    const id = await openRequest(document, revocation);
    // El índice único impide sembrar dos fichas vigentes con el mismo tipo y documento.
    jest
      .spyOn(TitularPartyReadAdapter.prototype, 'findByDocument')
      .mockResolvedValue(
        [1, 2].map(() => ({ id: randomUUID(), state: 'CURRENT', sameType: true })),
      );

    await expectTitularRequired(id);
    expect((await assign(id, document)).body.code).toBe('PRIVACY_REQUEST_TITULAR_DUPLICATED');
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
    ['no tiene ficha', undefined],
    ['ya fue anonimizado', CC],
    ['ya fue anonimizado con otro tipo de documento', CE],
  ])('si el titular %s, se resuelve como hasta ahora', async (_caso, type) => {
    const document = newDocument();
    if (type) await insertParty(document, { type, state: 'ANONYMIZED' });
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

  it('una ficha creada después de la vista previa también bloquea', async () => {
    const document = newDocument();
    const expedienteId = await insertExpediente(document);
    const id = await openRequest(document, { complete: true });
    expect((await preview(id)).eligible).toBe(true);
    await insertParty(document);
    await expectTitularRequired(id, [expedienteId]);
  });

  it.each([
    ['borrada', ['DELETED']],
    ['fusionada', ['MERGED']],
  ] as const)('con la ficha %s bloquea hasta asignarla', async (_caso, states) => {
    const document = newDocument();
    for (const state of states) await insertParty(document, { state });
    const expedienteId = await insertExpediente(document);
    await expectTitularRequired(await openRequest(document, { complete: true }), [expedienteId]);
    await expectTitularRequired(await openRequest(document, revocation));
  });

  it('la única ficha borrada se asigna sin restaurarla y se anonimiza con su suscriptor', async () => {
    const document = newDocument();
    const partyId = await insertParty(document, { state: 'DELETED' });
    const { deleted_at: deletedAt } = (await partyRow(partyId))!;
    const { expedienteId, subscriberId } = await insertCustomer(
      document,
      partyId,
      '2015-03-01T12:00:00Z',
    );
    const id = await openRequest(document, { complete: true });
    const withdrawal = await openRequest(document, revocation);
    await expectTitularRequired(id, [expedienteId]);

    const response = await assign(id, document).expect(200);
    await assign(withdrawal, document).expect(200);

    expect(response.body.data.request.partyId).toBe(partyId);
    expect(JSON.stringify(response.body)).not.toMatch(/delet|borrad/iu);
    expect((await assignmentAudits(id))[0]?.['new_value']).toEqual({
      operation: 'REQUEST_TITULAR_ASSIGNED',
      requestId: id,
      deletedParty: true,
    });
    expect((await partyRow(partyId))?.['deleted_at']).toEqual(deletedAt);

    expect((await resolve(withdrawal)).body.data.request.status).toBe('RESUELTA');
    expect(await revocations(withdrawal)).toEqual([
      { party_id: partyId, purpose: 'CONTACTO_COMERCIAL', granted: false },
    ]);
    expect(await preview(id)).toMatchObject({ eligible: true, blockers: [] });
    expect((await resolve(id, [expedienteId])).body.data.request.status).toBe('RESUELTA');
    expect(await anonymized(partyId, subscriberId, expedienteId)).toEqual([true, true, true]);
    expect((await partyRow(partyId))?.['deleted_at']).toEqual(deletedAt);
  });

  it('con deber legal vigente, la ficha borrada queda bloqueada al rechazar', async () => {
    const document = newDocument();
    const partyId = await insertParty(document, { state: 'DELETED' });
    await insertCustomer(document, partyId, new Date().toISOString());
    const id = await openRequest(document, { complete: true });
    await assign(id, document).expect(200);

    expect((await preview(id)).blockers).toEqual(['CONSERVATION_DUTY']);
    expect((await reject(id)).body.data.request.status).toBe('NO_PROCEDENTE');
    expect(await marksOf(partyId)).toEqual(['DATOS_BLOQUEADOS:OPEN']);
  });

  it('con una vigente, una borrada y una fusionada asigna la vigente y anonimiza todas', async () => {
    const document = newDocument();
    const others = [
      await insertParty(document, { state: 'DELETED' }),
      await insertParty(document, { state: 'MERGED' }),
    ];
    const partyId = await insertParty(document);
    const id = await openRequest(document, { complete: true });
    await expectTitularRequired(id, []);
    expect((await preview(id)).additionalPartyIds).toEqual(sorted(others));

    await assign(id, document).expect(200);

    expect(await partyOf(id)).toBe(partyId);
    expect((await assignmentAudits(id))[0]?.['new_value']).not.toHaveProperty('deletedParty');
    await expectErasesAll(id, [], partyId, others);
  });

  it('con varias borradas y ninguna vigente asigna la primera y anonimiza todas', async () => {
    const document = newDocument();
    const [first, ...others] = sorted([
      await insertParty(document, { state: 'DELETED' }),
      await insertParty(document, { state: 'DELETED' }),
      await insertParty(document, { state: 'DELETED' }),
    ]);
    const id = await openRequest(document, { complete: true });
    await expectTitularRequired(id, []);
    expect((await preview(id)).additionalPartyIds).toEqual(others);

    await assign(id, document).expect(200);

    expect(await partyOf(id)).toBe(first);
    expect((await assignmentAudits(id))[0]?.['new_value']).toMatchObject({ deletedParty: true });
    await expectErasesAll(id, [], first!, others);
  });

  it('anonimiza también contactos, usuario, suscriptor y expediente de la ficha adicional', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const otherId = await insertParty(document, { state: 'DELETED' });
    const own = await insertCustomer(document, partyId, '2015-03-01T12:00:00Z');
    // El tipo del expediente es otro, pero lo enlaza un suscriptor de la ficha adicional.
    const other = await insertCustomer(document, otherId, '2015-03-01T12:00:00Z', CE);
    const userId = await insertUser(otherId, new Date());
    await q(
      `INSERT INTO ${s}.party_contact (party_id, type, value)
       VALUES ($1, 'EMAIL', 'ficticio@example.invalid')`,
      [otherId],
    );
    const foreignId = await insertParty(newDocument());
    const foreign = await partyRow(foreignId);
    const id = await openRequest(document, { partyId, complete: true });

    await expectErasesAll(id, [own.expedienteId, other.expedienteId], partyId, [otherId]);

    expect(await anonymized(otherId, other.subscriberId, other.expedienteId)).toEqual([
      true,
      true,
      true,
    ]);
    expect(await q(`SELECT email FROM ${s}.users WHERE id = $1`, [userId])).toEqual([
      { email: `anon+${userId}@anon.invalid` },
    ]);
    expect(await q(`SELECT value FROM ${s}.party_contact WHERE party_id = $1`, [otherId])).toEqual([
      { value: null },
    ]);
    expect(await partyRow(foreignId)).toEqual(foreign);
  });

  async function insertUser(partyId: string, deletedAt: Date | null): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO ${s}.users (id, tenant_id, email, email_hmac, password_hash, role, party_id,
         deleted_at)
       VALUES ($1, $2, $3, $4, 'sintetico', 'SUBSCRIBER', $5, $6)`,
      [id, tenantId, `${id}@example.invalid`, hmac(id), partyId, deletedAt],
    );
    return id;
  }

  async function insertInvoice(subscriberId: string): Promise<void> {
    const period = randomUUID();
    await q(
      `INSERT INTO ${s}.billing_periods
         (id, tenant_id, contract_id, subscriber_id, period_start, period_end, covered_start,
          generation_date, due_date, effective_policy)
       SELECT $1, tenant_id, id, subscriber_id, current_date, current_date + 30, current_date,
              current_date, current_date + 13, '{}'::jsonb
         FROM ${s}.contracts WHERE subscriber_id = $2`,
      [period, subscriberId],
    );
    await q(
      `INSERT INTO ${s}.billing_documents
         (id, tenant_id, period_id, contract_id, subscriber_id, status, number, issue_date,
          due_date, subtotal, tax_total, total, created_by)
       SELECT $1, tenant_id, id, contract_id, subscriber_id, 'EMITIDO', $3, current_date,
              due_date, 10000, 1900, 11900, $4
         FROM ${s}.billing_periods WHERE id = $2`,
      [randomUUID(), period, `DC-${period.slice(0, 8)}`, actorId],
    );
  }

  const insertPqr = (subscriberId: string) =>
    q(
      `INSERT INTO ${s}.support_tickets (id, tenant_id, ticket_number, type, subject,
         requester_type, requester_ref_id, subject_type, subject_ref_id, created_by_user_id)
       VALUES ($1, $2, $3, 'PQR', 'PQR ficticia', 'SUBSCRIBER', $4, 'SUBSCRIBER', $4, $5)`,
      [randomUUID(), tenantId, `PQR-${subscriberId.slice(0, 8)}`, subscriberId, actorId],
    );

  it.each<[string, string, string | null, (partyId: string, subscriberId: string) => unknown]>([
    [
      'contrato abierto',
      'CONSERVATION_DUTY',
      null,
      (_partyId, subscriberId) =>
        q(
          `INSERT INTO ${s}.contracts (id, tenant_id, subscriber_id, plan_id, plan_snapshot_json,
             status, additional_product_ids, additional_service_ids)
           VALUES ($1, $2, $3, 'plan-sintetico', '{}'::jsonb, 'ACTIVE', '{}', '{}')`,
          [randomUUID(), tenantId, subscriberId],
        ),
    ],
    [
      'factura reciente',
      'CONSERVATION_DUTY',
      null,
      (_partyId, subscriberId) => insertInvoice(subscriberId),
    ],
    [
      'PQR sin respuesta',
      'CONSERVATION_DUTY',
      null,
      (_partyId, subscriberId) => insertPqr(subscriberId),
    ],
    [
      'cuenta activa',
      'ACTIVE_USER_ACCOUNT',
      'PRIVACY_ERASURE_ACTIVE_ACCOUNT',
      (partyId) => insertUser(partyId, null),
    ],
    [
      'perfil de proveedor',
      'SUPPLIER_PROFILE_LINKED',
      'PRIVACY_ERASURE_SUPPLIER_PROFILE',
      (partyId) =>
        q(
          `INSERT INTO ${s}.supplier_profiles (id, tenant_id, party_ref_id, party_role_id,
             supplier_code)
           VALUES ($1, $2, $3, $1, 'SUP-FICTICIO')`,
          [randomUUID(), tenantId, partyId],
        ),
    ],
    [
      'expediente con otro documento',
      'UNRECONCILED_TITULAR',
      'PRIVACY_ERASURE_UNRECONCILED_TITULAR',
      (partyId) => insertCustomer(newDocument(), partyId, '2015-03-01T12:00:00Z'),
    ],
  ])('%s solo en la ficha adicional bloquea toda la supresión', async (_, blocker, code, seed) => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const otherId = await insertParty(document, { state: 'DELETED' });
    const { expedienteId, subscriberId } = await insertCustomer(
      document,
      otherId,
      '2015-03-01T12:00:00Z',
    );
    await seed(otherId, subscriberId);
    const id = await openRequest(document, { partyId, complete: true });
    const before = await Promise.all([partyId, otherId].map(partyRow));

    expect(await preview(id)).toMatchObject({
      eligible: false,
      blockers: [blocker],
      additionalPartyIds: [otherId],
    });
    const response = await resolve(id, [expedienteId], {}, [otherId]);

    expect(response.status).toBe(409);
    if (code) expect(response.body.code).toBe(code);
    else expect(response.body.message).toContain('deber de conservación');
    expect(await statusOf(id)).toBe('EN_TRAMITE');
    expect(await Promise.all([partyId, otherId].map(partyRow))).toEqual(before);
    expect((await expedienteRow(expedienteId))?.['anonymized_at']).toBeNull();
  });

  /** Un trigger impide cambiar la fecha o dejarla vacía; las filas anteriores a él pueden no tenerla. */
  async function setTerminatedAt(subscriberId: string, value: string | null): Promise<void> {
    await q(`ALTER TABLE ${s}.contracts DISABLE TRIGGER USER`);
    try {
      await q(`UPDATE ${s}.contracts SET terminated_at = $2 WHERE subscriber_id = $1`, [
        subscriberId,
        value,
      ]);
    } finally {
      await q(`ALTER TABLE ${s}.contracts ENABLE TRIGGER USER`);
    }
  }

  it('un deber que solo tiene la ficha adicional permite declarar no procedente', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const otherId = await insertParty(document, { state: 'DELETED' });
    const { expedienteId, subscriberId } = await insertCustomer(
      document,
      otherId,
      new Date().toISOString(),
    );
    const id = await openRequest(document, { partyId, complete: true });

    expect((await preview(id)).blockers).toEqual(['CONSERVATION_DUTY']);
    expect((await reject(id)).body.data.request.status).toBe('NO_PROCEDENTE');
    // La restricción alcanza también a la ficha que tiene el deber.
    for (const blockedId of [partyId, otherId]) {
      expect(await marksOf(blockedId)).toEqual(['DATOS_BLOQUEADOS:OPEN']);
    }

    await setTerminatedAt(subscriberId, '2015-03-01T12:00:00Z');
    const later = await openRequest(document, { partyId, complete: true });
    expect((await resolve(later, [expedienteId], {}, [otherId])).status).toBe(201);
    for (const blockedId of [partyId, otherId]) {
      expect(await marksOf(blockedId)).toEqual(['DATOS_BLOQUEADOS:OPEN', 'DATOS_BLOQUEADOS:CLOSE']);
    }
  });

  it.each([true, false])(
    'un contrato sin fecha en la ficha asignada, con deber en la adicional: %s',
    async (hasDuty) => {
      const document = newDocument();
      const partyId = await insertParty(document);
      const otherId = await insertParty(document, { state: 'DELETED' });
      const own = await insertCustomer(document, partyId, '2015-03-01T12:00:00Z');
      await setTerminatedAt(own.subscriberId, null);
      await insertCustomer(
        document,
        otherId,
        hasDuty ? new Date().toISOString() : '2015-03-01T12:00:00Z',
      );
      const id = await openRequest(document, { partyId, complete: true });

      const response = await reject(id);

      if (hasDuty) {
        expect(response.body.data.request.status).toBe('NO_PROCEDENTE');
      } else {
        expect(response.status).toBe(409);
        expect(response.body.code).toBe('CONTRACT_UNRECONCILED');
        expect(await statusOf(id)).toBe('EN_TRAMITE');
      }
      for (const blockedId of [partyId, otherId]) {
        expect(await marksOf(blockedId)).toEqual(hasDuty ? ['DATOS_BLOQUEADOS:OPEN'] : []);
      }
    },
  );

  const setDocument = (partyId: string, document: string | null) =>
    q(`UPDATE ${s}.party SET document_number_hmac = $2 WHERE id = $1`, [
      partyId,
      document && hmac(document),
    ]);
  /** Todo lo que una supresión podría tocar de una persona. */
  const everythingOf = async (partyId: string, subscriberId: string, expedienteId: string) => [
    await partyRow(partyId),
    await expedienteRow(expedienteId),
    await q(`SELECT * FROM ${s}.subscribers WHERE id = $1`, [subscriberId]),
    await q(`SELECT * FROM ${s}.party_contact WHERE party_id = $1`, [partyId]),
    await q(`SELECT * FROM ${s}.users WHERE party_id = $1`, [partyId]),
    await marksOf(partyId),
  ];

  it.each<[string, (typed: string) => Promise<{ id: string; partyId: string }>]>([
    [
      'mal digitado al radicar',
      async (typed) => {
        const partyId = await insertParty(newDocument());
        return { partyId, id: await openRequest(typed, { partyId, complete: true, ...confirmed }) };
      },
    ],
    [
      'corregido después en la ficha',
      async (typed) => {
        const partyId = await insertParty(typed);
        const id = await openRequest(typed, { partyId, complete: true });
        await setDocument(partyId, newDocument());
        return { partyId, id };
      },
    ],
    [
      'de una heredada sin tipo',
      async (typed) => {
        const partyId = await insertParty(newDocument());
        const [, missing] = missingDocuments[1];
        return {
          partyId,
          id: await openLegacyRequest(typed, partyId, missing, { complete: true, ...confirmed }),
        };
      },
    ],
    [
      'que la ficha no tiene',
      async (typed) => {
        const partyId = await insertParty(newDocument());
        await setDocument(partyId, null);
        return { partyId, id: await openRequest(typed, { partyId, complete: true }) };
      },
    ],
  ])('número %s: no toca a la persona que hoy lo tiene', async (_caso, open) => {
    const typed = newDocument();
    const { id, partyId } = await open(typed);
    const foreignId = await insertParty(typed);
    const { subscriberId, expedienteId } = await insertCustomer(
      typed,
      foreignId,
      '2015-03-01T12:00:00Z',
    );
    await insertUser(foreignId, new Date());
    await q(
      `INSERT INTO ${s}.party_contact (party_id, type, value)
       VALUES ($1, 'EMAIL', 'ficticio@example.invalid')`,
      [foreignId],
    );
    const before = await everythingOf(foreignId, subscriberId, expedienteId);
    // El deber de la ficha asignada tampoco se evalúa: puede ser de otra persona.
    await insertCustomer(newDocument(), partyId, new Date().toISOString());
    const own = await partyRow(partyId);

    expect(await preview(id)).toMatchObject({
      eligible: false,
      blockers: ['UNRECONCILED_TITULAR'],
      candidateExpedienteIds: [],
      additionalPartyIds: [],
    });
    for (const [expedienteIds, parties] of [
      [[], []],
      [[expedienteId], [foreignId]],
    ]) {
      const response = await resolve(id, expedienteIds, reviewed, parties);
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('PRIVACY_ERASURE_UNRECONCILED_TITULAR');
    }
    expect(await statusOf(id)).toBe('EN_TRAMITE');

    // Ningún deber sustenta el rechazo; con otro fundamento, se puede cerrar.
    await setTerminatedAt(subscriberId, new Date().toISOString());
    for (const basis of ['DEBER_LEGAL_CONSERVACION', 'DEBER_CONTRACTUAL']) {
      const response = await reject(id, basis);
      expect(response.status).toBe(409);
      expect(response.body).toMatchObject(mismatch);
    }
    expect(await statusOf(id)).toBe('EN_TRAMITE');
    expect((await reject(id, 'SOLICITANTE_NO_LEGITIMADO')).body.data.request.status).toBe(
      'NO_PROCEDENTE',
    );
    expect(await marksOf(partyId)).toEqual([]);
    expect(await partyRow(partyId)).toEqual(own);
    expect(await everythingOf(foreignId, subscriberId, expedienteId)).toEqual(before);
  });

  it('corregir el documento de la ficha destraba la solicitud', async () => {
    const document = newDocument();
    const partyId = await insertParty(newDocument());
    const id = await openRequest(document, { partyId, complete: true, ...confirmed });
    expect((await preview(id)).blockers).toEqual(['UNRECONCILED_TITULAR']);
    await setDocument(partyId, document);
    expect((await resolve(id, [])).body.data.request.status).toBe('RESUELTA');
    expect((await partyRow(partyId))?.['anonymized_request_id']).toBe(id);
  });

  it('mismo número y otro tipo: manda el tipo de la ficha', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const deletedId = await insertParty(document, { state: 'DELETED' });
    const foreignId = await insertParty(document, { type: CE });
    const own = await insertExpediente(document, CC);
    const foreign = await insertCustomer(document, foreignId, '2015-03-01T12:00:00Z', CE);
    const before = await everythingOf(foreignId, foreign.subscriberId, foreign.expedienteId);
    const id = await openRequest(document, {
      requesterDocumentType: CE,
      partyId,
      complete: true,
    });

    expect(await preview(id)).toMatchObject({
      blockers: ['TITULAR_DOCUMENT_REVIEW'],
      candidateExpedienteIds: [own],
      additionalPartyIds: [deletedId],
    });
    expect((await resolve(id, [own], {}, [deletedId])).body.code).toBe(
      'PRIVACY_REQUEST_TITULAR_REVIEW_REQUIRED',
    );
    expect((await resolve(id, [own], reviewed, [deletedId])).status).toBe(201);
    expect((await partyRow(partyId))?.['anonymized_request_id']).toBe(id);
    expect(await everythingOf(foreignId, foreign.subscriberId, foreign.expedienteId)).toEqual(
      before,
    );
  });

  it.each([true, false])(
    'REVOCAR con otro número no registra el retiro en la ficha; otra lo tiene: %s',
    async (taken) => {
      const typed = newDocument();
      const partyId = await insertParty(newDocument());
      const id = await openRequest(typed, { ...revocation, partyId, ...confirmed });
      if (taken) await insertParty(typed);
      const response = await resolve(id);
      expect(response.status).toBe(409);
      expect(response.body).toMatchObject(mismatch);
      expect(await statusOf(id)).toBe('EN_TRAMITE');
      expect(await revocations(id)).toEqual([]);

      if (taken) return;
      await setDocument(partyId, typed);
      expect((await resolve(id)).body.data.request.status).toBe('RESUELTA');
    },
  );

  it('REVOCAR contractual con otro número: el deber de la ficha no sustenta el rechazo', async () => {
    const partyId = await insertParty(newDocument());
    await insertCustomer(newDocument(), partyId, new Date().toISOString());
    const id = await openRequest(newDocument(), {
      ...revocation,
      ...confirmed,
      purpose: 'TRATAMIENTO_CONTRACTUAL',
      partyId,
    });
    expect((await reject(id)).body).toMatchObject(mismatch);
    expect((await reject(id, 'OTRO')).body.data.request.status).toBe('NO_PROCEDENTE');
  });

  /** Dos supresiones de la misma ficha, con la primera ya resuelta. */
  async function afterFirstErasure(document: string) {
    const partyId = await insertParty(document);
    const customer = await insertCustomer(document, partyId, '2015-03-01T12:00:00Z');
    const first = await openRequest(document, { partyId, complete: true });
    const id = await openRequest(document, { partyId, complete: true });
    expect((await resolve(first, [customer.expedienteId])).status).toBe(201);
    return { id, partyId, ...customer };
  }

  it('una segunda supresión del mismo titular se resuelve después de la primera', async () => {
    const { id } = await afterFirstErasure(newDocument());
    const { eligible, candidateExpedienteIds } = await preview(id);
    expect(eligible).toBe(true);
    expect((await resolve(id, candidateExpedienteIds)).body.data.request.status).toBe('RESUELTA');
  });

  it.each([undefined, 'DELETED'] as const)(
    'con la ficha ya anonimizada, otra con el número no entra como adicional (%s)',
    async (state) => {
      const document = newDocument();
      const { id } = await afterFirstErasure(document);
      const otherId = await insertParty(document, state ? { state } : {});
      const other = await insertCustomer(document, otherId, '2015-03-01T12:00:00Z');
      const before = await everythingOf(otherId, other.subscriberId, other.expedienteId);

      const seen = await preview(id);
      expect(seen).toMatchObject({ blockers: ['UNRECONCILED_TITULAR'], additionalPartyIds: [] });
      for (const parties of [[], [otherId]]) {
        const response = await resolve(id, seen.candidateExpedienteIds, reviewed, parties);
        expect(response.body.code).toBe('PRIVACY_ERASURE_UNRECONCILED_TITULAR');
      }
      expect((await reject(id)).body).toMatchObject(mismatch);
      expect(await everythingOf(otherId, other.subscriberId, other.expedienteId)).toEqual(before);
    },
  );

  it('con la ficha ya anonimizada, un expediente suelto con el número no se anonimiza', async () => {
    const document = newDocument();
    const { id } = await afterFirstErasure(document);
    const looseId = await insertExpediente(document, CC);
    const seen = await preview(id);
    expect(seen.blockers).toEqual(['UNRECONCILED_TITULAR']);
    expect((await resolve(id, seen.candidateExpedienteIds, reviewed)).body.code).toBe(
      'PRIVACY_ERASURE_UNRECONCILED_TITULAR',
    );
    expect((await expedienteRow(looseId))?.['anonymized_at']).toBeNull();
  });

  it.each(['con tipo', 'sin tipo'])(
    'con la ficha ya anonimizada, una solicitud %s revisa la ficha de otro tipo',
    async (caso) => {
      const document = newDocument();
      const { id } = await afterFirstErasure(document);
      if (caso === 'sin tipo') {
        await q(`UPDATE ${s}.data_subject_requests SET ${missingDocuments[1][1]} WHERE id = $1`, [
          id,
        ]);
      }
      const otherId = await insertParty(document, { type: CE });
      const before = await partyRow(otherId);
      const { blockers, candidateExpedienteIds } = await preview(id);
      expect(blockers).toEqual(['TITULAR_DOCUMENT_REVIEW']);
      expect((await resolve(id, candidateExpedienteIds, reviewed)).status).toBe(201);
      expect(await partyRow(otherId)).toEqual(before);
    },
  );

  it('una ficha adicional aparecida después de la vista previa exige revisarla', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const id = await openRequest(document, { partyId, complete: true });
    expect((await preview(id)).additionalPartyIds).toEqual([]);
    const otherId = await insertParty(document, { state: 'DELETED' });

    expect((await resolve(id, [], {}, [])).body).toMatchObject(changed);

    await expectErasesAll(id, [], partyId, [otherId]);
  });

  it('un fallo a mitad de la supresión no deja ninguna ficha anonimizada', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const otherId = await insertParty(document, { state: 'DELETED' });
    const { expedienteId } = await insertCustomer(document, otherId, '2015-03-01T12:00:00Z');
    const id = await openRequest(document, { partyId, complete: true });
    const before = await Promise.all([partyId, otherId].map(partyRow));
    // Archivos se procesa después de fichas, contactos, suscriptores y usuarios.
    jest
      .spyOn(MediaTitularErasureParticipant.prototype, 'apply')
      .mockRejectedValueOnce(new Error('Fallo ficticio.'));

    expect((await resolve(id, [expedienteId], {}, [otherId])).status).toBe(500);

    expect(await statusOf(id)).toBe('EN_TRAMITE');
    expect(await Promise.all([partyId, otherId].map(partyRow))).toEqual(before);
    expect((await expedienteRow(expedienteId))?.['anonymized_at']).toBeNull();
    expect((await resolve(id, [expedienteId], {}, [otherId])).status).toBe(201);
  });

  it('cierra los datos bloqueados de cada ficha y el reclamo solo en la asignada', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const otherId = await insertParty(document, { state: 'DELETED' });
    const id = await openRequest(document, { kind: 'RECLAMO', partyId, complete: true });
    for (const blockedId of [partyId, otherId]) {
      await q(
        `INSERT INTO ${s}.party_privacy_marks (party_id, mark, event, request_id, actor_id)
         VALUES ($1, 'DATOS_BLOQUEADOS', 'OPEN', $2, $3)`,
        [blockedId, id, actorId],
      );
    }

    expect((await resolve(id, [], {}, [otherId])).status).toBe(201);

    expect(await marksOf(partyId)).toEqual([
      'RECLAMO_EN_TRAMITE:OPEN',
      'DATOS_BLOQUEADOS:OPEN',
      'RECLAMO_EN_TRAMITE:CLOSE',
      'DATOS_BLOQUEADOS:CLOSE',
    ]);
    expect(await marksOf(otherId)).toEqual(['DATOS_BLOQUEADOS:OPEN', 'DATOS_BLOQUEADOS:CLOSE']);
  });

  it('otra ficha del mismo tipo no evita revisar la de otro tipo, que queda intacta', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const sameId = await insertParty(document, { state: 'DELETED' });
    const otherId = await insertParty(document, { type: CE });
    const other = await partyRow(otherId);
    const id = await openRequest(document, { partyId, complete: true });

    expect(await preview(id)).toMatchObject({
      blockers: ['TITULAR_DOCUMENT_REVIEW'],
      additionalPartyIds: [sameId],
    });
    expect((await resolve(id, [], {}, [sameId])).body.code).toBe(
      'PRIVACY_REQUEST_TITULAR_REVIEW_REQUIRED',
    );
    expect((await resolve(id, [], reviewed, [sameId])).status).toBe(201);

    expect((await partyRow(sameId))?.['anonymized_request_id']).toBe(id);
    expect(await partyRow(otherId)).toEqual(other);
  });

  it('REVOCAR con dos fichas borradas: no se puede asignar ni resolver', async () => {
    const document = newDocument();
    const parties = [
      await insertParty(document, { state: 'DELETED' }),
      await insertParty(document, { state: 'DELETED' }),
    ];
    const before = await Promise.all(parties.map(partyRow));
    const id = await openRequest(document, revocation);
    await expectTitularRequired(id);

    const response = await assign(id, document);

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject(duplicated);
    await expectUntouched(id);
    expect(
      await q(
        `SELECT new_value FROM ${s}.audit_logs
          WHERE entity_id = $1 AND new_value->>'operation' = 'REQUEST_TITULAR_ASSIGN_FAILED'`,
        [id],
      ),
    ).toEqual([
      {
        new_value: {
          operation: 'REQUEST_TITULAR_ASSIGN_FAILED',
          requestId: id,
          code: duplicated.code,
        },
      },
    ]);
    expect(await Promise.all(parties.map(partyRow))).toEqual(before);
  });

  it('borrada asignada y después otra vigente: anonimiza las dos', async () => {
    const document = newDocument();
    const assigned = await insertParty(document, { state: 'DELETED' });
    const expedienteId = await insertExpediente(document);
    const id = await openRequest(document, { complete: true });
    await assign(id, document).expect(200);
    const later = await insertParty(document);

    await expectErasesAll(id, [expedienteId], assigned, [later]);
  });

  it('si presenta un tercero también mira las demás fichas del titular', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const deletedId = await insertParty(document, { state: 'DELETED' });
    const byAttorney = {
      requesterKind: 'APODERADO',
      identityVerificationMethod: 'PODER_O_REPRESENTACION',
      partyId,
      complete: true,
    } as const;
    await expectErasesAll(await openRequest(newDocument(), byAttorney), [], partyId, [deletedId]);

    const other = newDocument();
    const otherPartyId = await insertParty(other);
    await insertParty(other, { type: CE });
    const id = await openRequest(newDocument(), { ...byAttorney, partyId: otherPartyId });
    expect((await preview(id)).blockers).toEqual(['TITULAR_DOCUMENT_REVIEW']);
    await expectReviewRequired(id, []);
  });

  it('REVOCAR con ficha asignada: revisa la de otro tipo e ignora la borrada del mismo', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    await insertParty(document, { state: 'DELETED' });
    const first = await openRequest(document, { ...revocation, partyId });
    expect((await resolve(first)).body.data.request.status).toBe('RESUELTA');

    await insertParty(document, { type: CE });
    const second = await openRequest(document, { ...revocation, partyId });
    await expectReviewRequired(second);
    expect((await resolve(second, undefined, reviewed)).body.data.request.status).toBe('RESUELTA');
    expect(await revocations(second)).toHaveLength(1);
  });

  it('REVOCAR de una ficha borrada con otra vigente del mismo documento: bloquea', async () => {
    const document = newDocument();
    const partyId = await insertParty(document, { state: 'DELETED' });
    await insertParty(document);
    const id = await openRequest(document, { ...revocation, partyId });
    const response = await resolve(id, undefined, reviewed);
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject(duplicated);
    expect(await revocations(id)).toEqual([]);
  });

  it('otra ficha ya anonimizada no bloquea, y una declaración que sobra no se audita', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    await insertParty(document, { type: CE, state: 'ANONYMIZED' });
    const expedienteId = await insertExpediente(document);
    const id = await openRequest(document, { partyId, complete: true });
    expect(await preview(id)).toMatchObject({ eligible: true, blockers: [] });
    expect((await resolve(id, [expedienteId], reviewed)).body.data.request.status).toBe('RESUELTA');
    expect((await resolutionAudits(id))[0]).not.toHaveProperty('otherDocumentTypeReviewed');
  });

  it('la vista previa no espera por otra ficha bloqueada', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const otherId = await insertParty(document, { type: CE });
    const id = await openRequest(document, { partyId, complete: true });
    const other = dataSource.createQueryRunner();
    await other.connect();
    try {
      await other.startTransaction();
      await other.query(`SELECT id FROM ${s}.party WHERE id = $1 FOR UPDATE`, [otherId]);
      const waited = new Promise((done) => setTimeout(done, 5_000, 'esperó').unref());
      expect(await Promise.race([preview(id), waited])).toMatchObject({
        blockers: ['TITULAR_DOCUMENT_REVIEW'],
      });
    } finally {
      await other.rollbackTransaction();
      await other.release();
    }
  });

  it('la vista previa no se traba con quien bloquea el suscriptor y luego la ficha', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const { subscriberId } = await insertCustomer(document, partyId, '2015-03-01T12:00:00Z');
    const id = await openRequest(document, { partyId, complete: true });
    const other = dataSource.createQueryRunner();
    await other.connect();
    try {
      await other.startTransaction();
      const [{ pid }] = (await other.query('SELECT pg_backend_pid() AS pid')) as [{ pid: number }];
      await other.query(`SELECT id FROM ${s}.subscribers WHERE id = $1 FOR UPDATE`, [subscriberId]);
      const pending = request(app.getHttpServer())
        .get(`/privacy/requests/${id}/erasure-preview`)
        .then(({ status }) => status);
      const deadline = Date.now() + 15_000;
      let waiting = 0;
      while (!waiting && Date.now() < deadline) {
        waiting = (
          await q('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid])
        ).length;
      }
      expect(waiting).toBe(1);
      await other.query(`SELECT id FROM ${s}.party WHERE id = $1 FOR UPDATE`, [partyId]);
      await other.commitTransaction();
      expect(await pending).toBe(200);
    } finally {
      if (other.isTransactionActive) await other.rollbackTransaction();
      await other.release();
    }
  });

  /** Solicitud anterior a que se guardara el documento de quien la presenta. */
  async function openLegacyRequest(
    document: string,
    partyId: string,
    missing: string,
    input: Partial<CreateDataSubjectRequest> & { complete?: boolean } = { complete: true },
  ): Promise<string> {
    const id = await openRequest(document, { ...input, partyId });
    await q(`UPDATE ${s}.data_subject_requests SET ${missing} WHERE id = $1`, [id]);
    return id;
  }
  const missingDocuments = [
    ['número', 'requester_document_hmac = NULL'],
    ['tipo', 'requester_document_type = NULL'],
    ['tipo ni número', 'requester_document_hmac = NULL, requester_document_type = NULL'],
  ] as const;

  it.each(missingDocuments)('heredada sin %s: usa el documento de su ficha', async (_, missing) => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const deletedId = await insertParty(document, { state: 'DELETED' });
    await expectErasesAll(await openLegacyRequest(document, partyId, missing), [], partyId, [
      deletedId,
    ]);

    const single = newDocument();
    const own = await insertExpediente(single, CC);
    const id = await openLegacyRequest(single, await insertParty(single), missing);
    expect(await preview(id)).toMatchObject({ blockers: [], candidateExpedienteIds: [own] });
    const foreign = await insertExpediente(single, CE);
    expect(await preview(id)).toMatchObject({
      blockers: ['TITULAR_DOCUMENT_REVIEW'],
      candidateExpedienteIds: [own],
    });
    expect((await resolve(id, [own], reviewed)).body.data.request.status).toBe('RESUELTA');
    expect((await expedienteRow(own))?.['anonymized_at']).not.toBeNull();
    expect((await expedienteRow(foreign))?.['anonymized_at']).toBeNull();
  });

  it('heredada de REVOCAR: revisa la ficha de otro tipo con el documento de la asignada', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    await insertParty(document, { type: CE });
    const [, missing] = missingDocuments[2];
    const id = await openLegacyRequest(document, partyId, missing, revocation);
    await expectReviewRequired(id);
  });

  it('heredada cuya ficha tampoco tiene documento: se resuelve como antes', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    await q(`UPDATE ${s}.party SET document_number_hmac = NULL WHERE id = $1`, [partyId]);
    const [, missing] = missingDocuments[2];
    const id = await openLegacyRequest(document, partyId, missing);
    expect((await resolve(id, [])).body.data.request.status).toBe('RESUELTA');
  });

  /**
   * Detiene a la primera operación cuando ya bloqueó expedientes y suscriptores, lanza la segunda,
   * espera a que quede bloqueada por la primera y entonces la deja seguir.
   */
  async function whileHoldingRows<A, B>(
    first: () => Promise<A>,
    second: () => Promise<B>,
  ): Promise<[A, B]> {
    const original = UserAccountErasureParticipant.prototype.findUserIds;
    let holding!: (pid: number) => void;
    let resume!: () => void;
    const held = new Promise<number>((done) => (holding = done));
    const resumed = new Promise<void>((done) => (resume = done));
    jest
      .spyOn(UserAccountErasureParticipant.prototype, 'findUserIds')
      .mockImplementationOnce(async function (this: UserAccountErasureParticipant, scope, qr) {
        const [{ pid }] = (await qr.query('SELECT pg_backend_pid() AS pid')) as [{ pid: number }];
        holding(pid);
        await resumed;
        return original.call(this, scope, qr);
      });
    const firstResult = first();
    const pid = await held;
    const secondResult = second();
    let waiting = 0;
    try {
      for (const deadline = Date.now() + 15_000; !waiting && Date.now() < deadline; ) {
        waiting = (
          await q('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid])
        ).length;
      }
    } finally {
      resume();
    }
    const results = await Promise.all([firstResult, secondResult]);
    expect(waiting).toBe(1);
    return results;
  }
  const previewStatus = (id: string) =>
    request(app.getHttpServer())
      .get(`/privacy/requests/${id}/erasure-preview`)
      .then(({ status }) => status);

  it.each<[string, (document: string, partyId: string, id: string) => Promise<string>]>([
    ['la misma solicitud', async (_document, _partyId, id) => id],
    ['otra solicitud sin ficha asignada', (document) => openRequest(document, { complete: true })],
    [
      'la de un apoderado',
      (_document, partyId) =>
        openRequest(newDocument(), {
          requesterKind: 'APODERADO',
          identityVerificationMethod: 'PODER_O_REPRESENTACION',
          partyId,
          complete: true,
        }),
    ],
    [
      'una heredada sin documento',
      (document, partyId) => openLegacyRequest(document, partyId, missingDocuments[2][1]),
    ],
    [
      'una con otro número y la misma ficha',
      (_document, partyId) => openRequest(newDocument(), { partyId, complete: true, ...confirmed }),
    ],
  ])('la vista previa de %s y la resolución no se traban', async (_caso, previewed) => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const { expedienteId } = await insertCustomer(document, partyId, '2015-03-01T12:00:00Z');
    const id = await openRequest(document, { partyId, complete: true });
    const previewId = await previewed(document, partyId, id);

    const [seen, resolved] = await whileHoldingRows(
      () => previewStatus(previewId),
      () => resolve(id, [expedienteId]).then(({ status }) => status),
    );

    expect([seen, resolved]).toEqual([200, 201]);
  });

  it('un rechazo durante la supresión espera y no bloquea la ficha ya anonimizada', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const { expedienteId, subscriberId } = await insertCustomer(
      document,
      partyId,
      '2015-03-01T12:00:00Z',
    );
    const ids = [
      await openRequest(document, { partyId, complete: true }),
      await openRequest(document, { partyId, complete: true }),
    ];
    // La primera llamada es la del plan; se detiene en la siguiente, ya comprobado el deber.
    const { findUserIds } = UserAccountErasureParticipant.prototype;
    jest
      .spyOn(UserAccountErasureParticipant.prototype, 'findUserIds')
      .mockImplementationOnce(findUserIds);
    const [resolved, rejected] = await whileHoldingRows(
      () => resolve(ids[0]!, [expedienteId]).then(({ status }) => status),
      async () => {
        // El deber nace cuando la supresión ya comprobó que no lo había.
        await insertPqr(subscriberId);
        return reject(ids[1]!).then(({ status }) => status);
      },
    );
    expect([resolved, rejected]).toEqual([201, 201]);
    expect((await partyRow(partyId))?.['anonymized_request_id']).toBe(ids[0]);
    expect(await marksOf(partyId)).toEqual([]);
  });

  it('dos solicitudes sin ficha del mismo documento no se traban al resolverse', async () => {
    const document = newDocument();
    const expedienteId = await insertExpediente(document);
    const ids = [
      await openRequest(document, { complete: true }),
      await openRequest(document, { complete: true }),
    ];
    const [first, second] = await whileHoldingRows(
      () => resolve(ids[0]!, [expedienteId]).then(({ status }) => status),
      () => resolve(ids[1]!, [expedienteId]).then(({ body }) => body as { code?: string }),
    );
    expect(first).toBe(201);
    expect(second.code).toBe('PRIVACY_ERASURE_CANDIDATES_CHANGED');
  });

  it('dos supresiones del mismo titular resueltas a la vez no se bloquean entre sí', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const otherId = await insertParty(document, { state: 'DELETED' });
    const expedienteIds = [
      (await insertCustomer(document, partyId, '2015-03-01T12:00:00Z')).expedienteId,
      (await insertCustomer(document, otherId, '2015-03-01T12:00:00Z')).expedienteId,
    ];
    const ids = [
      await openRequest(document, { partyId, complete: true }),
      await openRequest(document, { partyId: otherId, complete: true }),
    ];
    const statuses = (
      await Promise.all([
        resolve(ids[0]!, expedienteIds, {}, [otherId]),
        resolve(ids[1]!, expedienteIds, {}, [partyId]),
      ])
    ).map(({ status }) => status);
    expect(statuses).toContain(201);
    expect(statuses.every((status) => status < 500)).toBe(true);
  });

  it('un tercero también puede asignar la ficha borrada del titular', async () => {
    const document = newDocument();
    const partyId = await insertParty(document, { state: 'DELETED' });
    const id = await openRequest(newDocument(), {
      ...revocation,
      requesterKind: 'APODERADO',
      identityVerificationMethod: 'PODER_O_REPRESENTACION',
    });

    await assign(id, document).expect(200);

    expect((await assignmentAudits(id))[0]?.['new_value']).toMatchObject({ deletedParty: true });
    expect((await resolve(id)).body.data.request.status).toBe('RESUELTA');
    expect(await revocations(id)).toHaveLength(1);
    expect(await partyOf(id)).toBe(partyId);
  });

  async function expectReviewRequired(id: string, expedienteIds?: string[]): Promise<void> {
    const response = await resolve(id, expedienteIds);
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({
      code: 'PRIVACY_REQUEST_TITULAR_REVIEW_REQUIRED',
      message:
        'Hay datos que pueden ser de esta persona, pero su documento no basta para confirmarlo. Revísalos antes de resolver.',
    });
    expect(await statusOf(id)).toBe('EN_TRAMITE');
  }

  it.each([undefined, 'DELETED'] as const)(
    'ficha con otro tipo de documento (estado: %s): exige revisarla y la deja intacta',
    async (state) => {
      const document = newDocument();
      const otherId = await insertParty(document, { type: CE, ...(state ? { state } : {}) });
      const other = await partyRow(otherId);
      const expedienteId = await insertExpediente(document);
      const erasure = await openRequest(document, { complete: true });
      const withdrawal = await openRequest(document, revocation);

      const seen = await preview(erasure);
      expect(seen).toMatchObject({ eligible: false, blockers: ['TITULAR_DOCUMENT_REVIEW'] });
      expect(JSON.stringify(seen)).not.toContain(otherId);
      await expectReviewRequired(erasure, [expedienteId]);
      await expectReviewRequired(withdrawal);
      for (const [id, expedienteIds] of [[erasure, [expedienteId]], [withdrawal]] as const) {
        const invalid = { otherDocumentTypeReviewed: false };
        expect((await resolve(id, expedienteIds && [...expedienteIds], invalid)).status).toBe(400);
        const response = await resolve(id, expedienteIds && [...expedienteIds], reviewed);
        expect(response.body.data.request.status).toBe('RESUELTA');
        const audits = await resolutionAudits(id);
        expect(audits).toEqual([expect.objectContaining(reviewed)]);
        for (const value of [document, hmac(document), otherId]) {
          expect(JSON.stringify(audits)).not.toContain(value);
        }
      }
      expect(await partyRow(otherId)).toEqual(other);
      expect(await revocations(withdrawal)).toEqual([]);
    },
  );

  it.each([
    [CE, undefined],
    [DocumentTypeParty.NIT, undefined],
    [CE, 'DELETED'],
  ] as const)(
    'con ficha propia y otra %s primero exige asignar y luego revisar',
    async (type, state) => {
      const document = newDocument();
      await insertParty(document);
      const otherId = await insertParty(document, { type, ...(state ? { state } : {}) });
      const other = await partyRow(otherId);
      const expedienteId = await insertExpediente(document);
      const id = await openRequest(document, { complete: true });
      expect((await preview(id)).blockers).toEqual([
        'TITULAR_NOT_ASSIGNED',
        'TITULAR_DOCUMENT_REVIEW',
      ]);
      expect((await resolve(id, [expedienteId], reviewed)).body.code).toBe(
        'PRIVACY_REQUEST_TITULAR_REQUIRED',
      );

      await assign(id, document).expect(200);

      expect((await preview(id)).blockers).toEqual(['TITULAR_DOCUMENT_REVIEW']);
      await expectReviewRequired(id, [expedienteId]);
      expect((await resolve(id, [expedienteId], reviewed)).body.data.request.status).toBe(
        'RESUELTA',
      );
      expect((await resolutionAudits(id))[0]).toMatchObject(reviewed);
      expect(await partyRow(otherId)).toEqual(other);
    },
  );

  const expedienteRow = async (id: string) =>
    (await q(`SELECT * FROM ${s}.expediente_records WHERE id = $1`, [id]))[0];
  /** Resuelve tras declarar la revisión: anonimiza lo propio y no toca el expediente ajeno. */
  async function expectForeignUntouched(id: string, own: string[], foreignId: string) {
    const foreign = await expedienteRow(foreignId);
    const seen = await preview(id);
    expect(seen).toMatchObject({ eligible: false, blockers: ['TITULAR_DOCUMENT_REVIEW'] });
    expect(seen.candidateExpedienteIds).toEqual([...own].sort());
    await expectReviewRequired(id, own);
    expect((await resolve(id, own, reviewed)).body.data.request.status).toBe('RESUELTA');
    for (const expedienteId of own) {
      expect((await expedienteRow(expedienteId))?.['anonymized_at']).not.toBeNull();
    }
    expect(await expedienteRow(foreignId)).toEqual(foreign);
    expect((await resolutionAudits(id))[0]).toMatchObject(reviewed);
  }

  it.each(['con ficha', 'sin ficha'])(
    'expediente ajeno con otro tipo, titular %s: exige revisión y no lo toca',
    async (caso) => {
      const document = newDocument();
      if (caso === 'con ficha') await insertParty(document);
      const own = [await insertExpediente(document, CC), await insertExpediente(document)];
      const foreignId = await insertExpediente(document, CE);
      const id = await openRequest(document, { complete: true });
      const withdrawal = await openRequest(document, revocation);
      if (caso === 'con ficha') {
        await assign(id, document).expect(200);
        await assign(withdrawal, document).expect(200);
      }
      // Revocar no usa expedientes: no pide la revisión.
      expect((await resolve(withdrawal)).body.data.request.status).toBe('RESUELTA');
      await expectForeignUntouched(id, own, foreignId);
    },
  );

  it('si presenta un tercero, el tipo es el de la ficha y no el del tercero', async () => {
    const document = newDocument();
    const partyId = await insertParty(document, { type: CE });
    const own = [await insertExpediente(document, CE)];
    const foreignId = await insertExpediente(document, CC);
    const id = await openRequest(newDocument(), {
      partyId,
      requesterKind: 'APODERADO',
      identityVerificationMethod: 'PODER_O_REPRESENTACION',
      complete: true,
    });
    await expectForeignUntouched(id, own, foreignId);
  });

  it.each([
    ['PPT', DocumentTypeParty.OTHER],
    ['NIT_PERSONA', DocumentTypeParty.NIT],
  ])('un expediente %s es del mismo tipo que un titular %s', async (stored, type) => {
    const document = newDocument();
    const expedienteId = await insertExpediente(document, stored);
    const id = await openRequest(document, { requesterDocumentType: type, complete: true });
    expect(await preview(id)).toMatchObject({
      eligible: true,
      candidateExpedienteIds: [expedienteId],
    });
  });

  it('un expediente de otro tipo enlazado a la ficha del titular es suyo', async () => {
    const document = newDocument();
    const partyId = await insertParty(document);
    const { expedienteId, subscriberId } = await insertCustomer(
      document,
      partyId,
      '2015-03-01T12:00:00Z',
      CE,
    );
    const id = await openRequest(document, { partyId, complete: true });
    expect(await preview(id)).toMatchObject({
      eligible: true,
      blockers: [],
      candidateExpedienteIds: [expedienteId],
    });
    expect((await resolve(id, [expedienteId])).body.data.request.status).toBe('RESUELTA');
    expect(await anonymized(partyId, subscriberId, expedienteId)).toEqual([true, true, true]);
  });

  it('un expediente ajeno ya anonimizado no pide revisión', async () => {
    const document = newDocument();
    const own = await insertExpediente(document, CC);
    const foreignId = await insertExpediente(document, CE);
    await q(
      `UPDATE ${s}.expediente_records SET anonymized_at = now(), anonymized_request_id = $2
        WHERE id = $1`,
      [foreignId, randomUUID()],
    );
    const id = await openRequest(document, { complete: true });
    expect(await preview(id)).toMatchObject({
      eligible: true,
      blockers: [],
      candidateExpedienteIds: [own],
    });
  });

  it('declarar la revisión no salta otro bloqueo', async () => {
    const document = newDocument();
    const { expedienteId, subscriberId } = await insertCustomer(
      document,
      await insertParty(document, { type: CE }),
      '2015-03-01T12:00:00Z',
    );
    const id = await openRequest(document, { complete: true });
    expect((await preview(id)).blockers).toEqual([
      'TITULAR_DOCUMENT_REVIEW',
      'UNRECONCILED_TITULAR',
    ]);
    expect((await resolve(id, [expedienteId], reviewed)).body.code).toBe(
      'PRIVACY_ERASURE_UNRECONCILED_TITULAR',
    );
    expect(
      await q(`SELECT anonymized_at FROM ${s}.subscribers WHERE id = $1`, [subscriberId]),
    ).toEqual([{ anonymized_at: null }]);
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
    const find = jest.spyOn(TitularPartyReadAdapter.prototype, 'findByDocument');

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

  it.each([undefined, 'ANONYMIZED', 'MERGED'] as const)(
    'sin una ficha que asignar responde 404 (estado: %s)',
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
    const find = TitularPartyReadAdapter.prototype.findByDocument;
    jest
      .spyOn(TitularPartyReadAdapter.prototype, 'findByDocument')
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

  describe('radicar con un número que no es el de la ficha', () => {
    const file = (partyId: string | undefined, document: string, extra: object = {}) =>
      request(app.getHttpServer())
        .post('/privacy/requests')
        .send({
          kind: 'CONSULTA',
          right: 'CONOCER',
          requesterKind: 'TITULAR',
          requesterName: 'Solicitante ficticio',
          requesterDocumentType: CC,
          requesterDocument: document,
          requesterContact: 'solicitante@example.invalid',
          partyId,
          ...extra,
        });
    const impersonation = (contractId: string) => ({
      kind: 'SUPLANTACION',
      identityVerificationMethod: 'DOCUMENTO_PRESENCIAL',
      disputedContractIds: [contractId],
    });
    const auditsOf = (entityId: string) =>
      q(
        `SELECT action, entity_type, user_id, old_value, new_value FROM ${s}.audit_logs
          WHERE entity_id = $1`,
        [entityId],
      );
    async function insertActiveContract(partyId: string): Promise<string> {
      const { subscriberId } = await insertCustomer(newDocument(), partyId, '2015-03-01T12:00:00Z');
      const id = randomUUID();
      await q(
        `INSERT INTO ${s}.contracts (id, tenant_id, subscriber_id, plan_id, plan_snapshot_json,
           status, additional_product_ids, additional_service_ids)
         VALUES ($1, $2, $3, 'plan-sintetico', '{}'::jsonb, 'ACTIVE', '{}', '{}')`,
        [id, tenantId, subscriberId],
      );
      return id;
    }
    const contract = async (id: string) =>
      (await q(`SELECT * FROM ${s}.contracts WHERE id = $1`, [id]))[0];
    const totals = () =>
      q(`SELECT (SELECT count(*) FROM ${s}.data_subject_requests) AS requests,
                (SELECT count(*) FROM ${s}.data_subject_request_events) AS events,
                (SELECT count(*) FROM ${s}.data_subject_request_tasks) AS tasks,
                (SELECT count(*) FROM ${s}.party_privacy_marks) AS marks`);

    it.each<[string, (contractId: string) => object]>([
      ['CONOCER', () => ({})],
      ['ACTUALIZAR', () => ({ kind: 'RECLAMO', right: 'ACTUALIZAR' })],
      ['SUPRIMIR', () => ({ right: 'SUPRIMIR' })],
      ['REVOCAR', () => ({ right: 'REVOCAR', purpose: 'CONTACTO_COMERCIAL' })],
      ['suplantación', impersonation],
    ])('%s: avisa sin escribir nada y con la confirmación radica', async (_caso, extra) => {
      const typed = newDocument();
      const own = newDocument();
      const partyId = await insertParty(own);
      const contractId = await insertActiveContract(partyId);
      const body = extra(contractId);
      const before = [await totals(), await contract(contractId)];

      const response = await file(partyId, typed, body);

      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({
        code: 'PRIVACY_REQUEST_DOCUMENT_MISMATCH',
        message:
          'El número de documento no es el de la ficha. Corrígelo o confirma que quieres ' +
          'registrar la solicitud así.',
      });
      expect([await totals(), await contract(contractId)]).toEqual(before);
      const attempts = await auditsOf(partyId);
      expect(attempts).toEqual([
        {
          action: 'UPDATE',
          entity_type: 'Party',
          user_id: actorId,
          old_value: null,
          new_value: {
            operation: 'REQUEST_FILE_FAILED',
            code: 'PRIVACY_REQUEST_DOCUMENT_MISMATCH',
          },
        },
      ]);
      for (const value of [typed, own]) {
        for (const trace of [value, hmac(value)]) {
          expect(JSON.stringify([response.body, attempts])).not.toContain(trace);
        }
      }

      const filed = await file(partyId, typed, { ...body, ...confirmed }).expect(201);
      const { id } = filed.body.data.request as { id: string };
      expect(await partyOf(id)).toBe(partyId);
      expect(await statusOf(id)).toBe('RADICADA');
      expect((await contract(contractId))?.['status']).toBe(
        extra === impersonation ? 'SUSPENDED' : 'ACTIVE',
      );
      expect((await auditsOf(id))[0]?.['new_value']).toMatchObject({
        operation: 'REQUEST_FILED',
        documentMismatchConfirmed: true,
      });
    });

    it('si el registro del intento falla, el usuario recibe igual el aviso', async () => {
      const partyId = await insertParty(newDocument());
      const log = jest.spyOn(audit, 'log').mockRejectedValueOnce(new Error('sin auditoría'));
      const response = await file(partyId, newDocument());
      expect(response.body.code).toBe('PRIVACY_REQUEST_DOCUMENT_MISMATCH');
      expect(log).toHaveBeenCalledTimes(1);
    });

    it.each<[string, (document: string) => Promise<[string | undefined, object?]>]>([
      ['el mismo número', async (document) => [await insertParty(document)]],
      [
        'el mismo número con otro formato',
        async (document) => [
          await insertParty(document),
          { requesterDocument: `${document.slice(0, 3)}.${document.slice(3)}` },
        ],
      ],
      [
        'el mismo número y otro tipo',
        async (document) => [await insertParty(document, { type: CE })],
      ],
      [
        'un tercero',
        async () => [await insertParty(newDocument()), { requesterKind: 'APODERADO' }],
      ],
      ['sin ficha', async () => [undefined]],
      [
        'la ficha sin número',
        async (document) => {
          const partyId = await insertParty(document);
          await setDocument(partyId, null);
          return [partyId];
        },
      ],
      [
        'la ficha ya anonimizada',
        async () => [await insertParty(newDocument(), { state: 'ANONYMIZED' })],
      ],
    ])('%s: radica sin avisar, y una confirmación que sobra no se audita', async (_caso, seed) => {
      const document = newDocument();
      const [partyId, extra] = await seed(document);
      for (const confirmation of [{}, confirmed]) {
        const response = await file(partyId, document, { ...extra, ...confirmation });
        expect(response.status).toBe(201);
        const { id } = response.body.data.request as { id: string };
        const [entry] = await auditsOf(id);
        expect(entry?.['new_value']).toEqual({
          operation: 'REQUEST_FILED',
          kind: 'CONSULTA',
          status: 'RADICADA',
        });
      }
    });

    it('una ficha inexistente falla como antes y la confirmación solo admite true', async () => {
      const missing = await file(randomUUID(), newDocument());
      expect(missing.status).toBe(500);
      const partyId = await insertParty(newDocument());
      for (const value of [false, 'true', null]) {
        const response = await file(partyId, newDocument(), { documentMismatchConfirmed: value });
        expect(response.status).toBe(400);
      }
    });
  });

  describe('suscriptor sin ficha con el número del titular', () => {
    const key = Buffer.from(keyHex, 'hex');
    const dotted = (document: string) => document.replace(/(\d{3})(?=\d)/gu, '$1.');
    interface Unlinked {
      number: string;
      type?: string;
      nit?: boolean;
      digit?: string;
      encryptedWith?: Buffer;
      terminatedAt?: string | null;
      anonymized?: boolean;
    }

    async function insertUnlinked(input: Unlinked): Promise<string> {
      const id = randomUUID();
      const { number, nit = false, anonymized: erased = false, terminatedAt = null } = input;
      await q(
        `INSERT INTO ${s}.subscribers
           (id, tenant_id, person_type, customer_segment, document_type, document_number_encrypted,
            document_number_hmac, nit, business_name, first_name, last_name, stratum,
            email_encrypted, phone_encrypted, vat_treatment, tax_regime, vat_responsibility,
            address, created_by, anonymized_at, anonymized_request_id, nit_verification_digit)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Empresa ficticia', 'Suelto ficticio',
           'Apellido ficticio', 3, 'sintetico', 'sintetico', 'STANDARD', 'SIMPLIFIED',
           'RESPONSABLE', 'Dirección ficticia', $9, $10, $11, $12)`,
        [
          id,
          tenantId,
          nit ? 'JURIDICA' : 'NATURAL',
          nit ? 'PYME' : 'RESIDENTIAL',
          nit ? null : (input.type ?? CC),
          nit || erased ? null : encryptAes256Gcm(number, input.encryptedWith ?? key),
          nit || erased || input.encryptedWith ? null : hmac(number),
          nit ? number : null,
          actorId,
          erased ? new Date() : null,
          erased ? randomUUID() : null,
          input.digit ?? null,
        ],
      );
      await q(
        `INSERT INTO ${s}.contracts (id, tenant_id, subscriber_id, plan_id, plan_snapshot_json,
           status, terminated_at, additional_product_ids, additional_service_ids)
         VALUES ($1, $2, $3, 'plan-sintetico', '{}'::jsonb, $4, $5, '{}', '{}')`,
        [randomUUID(), tenantId, id, terminatedAt ? 'TERMINATED' : 'ACTIVE', terminatedAt],
      );
      return id;
    }
    // El que no se puede leer detendría a los titulares de los demás casos.
    afterEach(async () => {
      await q(
        `DELETE FROM ${s}.contracts c USING ${s}.subscribers x
          WHERE x.id = c.subscriber_id AND x.party_id IS NULL AND x.anonymized_at IS NULL`,
      );
      await q(`DELETE FROM ${s}.subscribers WHERE party_id IS NULL AND anonymized_at IS NULL`);
    });

    const duty = { message: expect.stringContaining('no procedencia por deber de conservación') };
    const unreconciled = { code: 'PRIVACY_ERASURE_UNRECONCILED_TITULAR' };
    const review = { code: 'PRIVACY_REQUEST_TITULAR_REVIEW_REQUIRED' };
    const vencido = '2015-03-01T12:00:00Z';

    it.each<
      [string, DocumentTypeParty, (document: string) => Unlinked, string[], Record<string, unknown>]
    >([
      [
        'con contrato abierto',
        CC,
        (number) => ({ number }),
        ['CONSERVATION_DUTY', 'UNRECONCILED_TITULAR'],
        duty,
      ],
      [
        'con el plazo vigente',
        CC,
        (number) => ({ number, terminatedAt: new Date().toISOString() }),
        ['CONSERVATION_DUTY', 'UNRECONCILED_TITULAR'],
        duty,
      ],
      [
        'terminado y vencido',
        CC,
        (number) => ({ number, terminatedAt: vencido }),
        ['UNRECONCILED_TITULAR'],
        unreconciled,
      ],
      [
        'con contrato abierto y el número con puntos',
        CC,
        (number) => ({ number: dotted(number) }),
        ['CONSERVATION_DUTY', 'UNRECONCILED_TITULAR'],
        duty,
      ],
      [
        'vencido y el número con puntos',
        CC,
        (number) => ({ number: dotted(number), terminatedAt: vencido }),
        ['UNRECONCILED_TITULAR'],
        unreconciled,
      ],
      [
        'jurídico, con el número en nit',
        DocumentTypeParty.NIT,
        (number) => ({ number, nit: true }),
        ['CONSERVATION_DUTY', 'UNRECONCILED_TITULAR'],
        duty,
      ],
      [
        'jurídico, con el dígito de verificación aparte',
        DocumentTypeParty.NIT,
        (number) => ({ number: number.slice(0, -1), digit: number.slice(-1), nit: true }),
        ['CONSERVATION_DUTY', 'UNRECONCILED_TITULAR'],
        duty,
      ],
    ])('%s: no se anonimiza ni revisándolo', async (_caso, type, unlinked, blockers, error) => {
      const document = newDocument();
      const partyId = await insertParty(document, { type });
      const id = await openRequest(document, {
        partyId,
        requesterDocumentType: type,
        complete: true,
      });
      expect(await preview(id)).toMatchObject({ eligible: true, blockers: [] });
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      await insertUnlinked(unlinked(document));

      expect(await preview(id)).toMatchObject({ eligible: false, blockers });
      for (const extra of [{}, reviewed]) {
        const response = await resolve(id, [], extra);
        expect(response.status).toBe(409);
        expect(response.body).toMatchObject(error);
      }
      expect((await partyRow(partyId))?.['anonymized_at']).toBeNull();
      expect(JSON.stringify(warn.mock.calls)).not.toContain(document);
    });

    const withDigit = (nit: string) => `${nit}${calculateNitVerificationDigit(nit)}`;
    it.each<[string, DocumentTypeParty, (number: string) => string, (number: string) => Unlinked]>([
      ['con otro tipo de documento', CC, String, (number) => ({ number, type: CE })],
      [
        'jurídico, sin el dígito que la ficha tiene pegado',
        DocumentTypeParty.NIT,
        withDigit,
        (number) => ({ number, nit: true }),
      ],
      [
        'con cédula, sin el dígito que la ficha NIT tiene pegado',
        DocumentTypeParty.NIT,
        withDigit,
        (number) => ({ number }),
      ],
      [
        'jurídico, con el dígito pegado que la ficha no tiene',
        DocumentTypeParty.NIT,
        String,
        (number) => ({ number: withDigit(number), nit: true }),
      ],
      [
        'con un número que no se puede leer',
        CC,
        String,
        () => ({ number: newDocument(), encryptedWith: Buffer.alloc(32, 7) }),
      ],
    ])('%s, se anonimiza solo tras revisarlo', async (_caso, type, written, unlinked) => {
      const number = newDocument();
      const document = written(number);
      const partyId = await insertParty(document, { type });
      const id = await openRequest(document, {
        partyId,
        requesterDocumentType: type,
        complete: true,
      });
      const other = await insertUnlinked(unlinked(number));

      expect(await preview(id)).toMatchObject({
        eligible: false,
        blockers: ['TITULAR_DOCUMENT_REVIEW'],
      });
      expect((await resolve(id, [])).body).toMatchObject(review);
      expect((await resolve(id, [], reviewed)).body.data.request.status).toBe('RESUELTA');
      expect((await partyRow(partyId))?.['anonymized_at']).not.toBeNull();
      expect(await q(`SELECT first_name FROM ${s}.subscribers WHERE id = $1`, [other])).toEqual([
        { first_name: 'Suelto ficticio' },
      ]);
    });

    it('con otro número o ya anonimizado no bloquea', async () => {
      const document = newDocument();
      const partyId = await insertParty(document);
      const id = await openRequest(document, { partyId, complete: true });
      await insertUnlinked({ number: newDocument() });
      await insertUnlinked({ number: newDocument(), nit: true });
      await insertUnlinked({ number: document, anonymized: true });

      expect(await preview(id)).toMatchObject({ eligible: true, blockers: [] });
      expect((await resolve(id, [])).body.data.request.status).toBe('RESUELTA');
    });

    it.each<[string, string | null, string, (document: string) => string]>([
      ['abierto', null, 'DEBER_CONTRACTUAL', String],
      ['con el plazo vigente', new Date().toISOString(), 'DEBER_LEGAL_CONSERVACION', String],
      ['abierto y número con puntos', null, 'DEBER_CONTRACTUAL', dotted],
    ])('su contrato %s sustenta el rechazo', async (_caso, terminatedAt, basis, written) => {
      for (const withdrawal of [false, true]) {
        const document = newDocument();
        const partyId = await insertParty(document);
        const id = await openRequest(document, {
          partyId,
          complete: !withdrawal,
          ...(withdrawal ? { ...revocation, purpose: 'TRATAMIENTO_CONTRACTUAL' as const } : {}),
        });
        expect((await reject(id, basis)).body.message).toContain('No se encontró un deber vigente');
        await insertUnlinked({ number: written(document), terminatedAt });

        if (withdrawal) {
          const response = await resolve(id);
          expect(response.status).toBe(409);
          expect(response.body).toMatchObject(duty);
        }
        expect((await reject(id, 'OTRO')).status).toBe(409);
        expect((await reject(id, basis)).body.data.request.status).toBe('NO_PROCEDENTE');
        expect(await marksOf(partyId)).toEqual(
          !withdrawal && basis === 'DEBER_LEGAL_CONSERVACION' ? ['DATOS_BLOQUEADOS:OPEN'] : [],
        );
      }
    });

    it('vencido o de otro tipo no sustenta el rechazo por deber', async () => {
      const document = newDocument();
      const partyId = await insertParty(document);
      const id = await openRequest(document, { partyId, complete: true });
      await insertUnlinked({ number: document, terminatedAt: vencido });
      await insertUnlinked({ number: document, type: CE });
      for (const basis of ['DEBER_CONTRACTUAL', 'DEBER_LEGAL_CONSERVACION']) {
        expect((await reject(id, basis)).body.message).toContain('No se encontró un deber vigente');
      }
    });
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

    // Con otro filtro y el cursor: el orden de los parámetros no se cruza.
    const response = await list('REVISAR_SUPRESION_NEGADA&kind=CONSULTA&dueWithinDays=365').expect(
      200,
    );
    expect(response.body.data.map((item: { id: string }) => item.id)).toEqual([id]);
    expect(response.body.meta.total).toBe(1);
    expect((await list(`REVISAR_SUPRESION_NEGADA&cursor=${id}`).expect(200)).body.data).toEqual([]);
    expect((await pending()).pendingReviews).toBe(1);
    await list('OTRA').expect(400);

    await q(
      `UPDATE ${s}.data_subject_request_tasks SET done_at = now(), done_by = $2 WHERE request_id = $1`,
      [id, actorId],
    );
    expect((await list('REVISAR_SUPRESION_NEGADA').expect(200)).body.data).toEqual([]);
    expect((await pending()).pendingReviews).toBe(0);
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
