import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { DataSource, type QueryRunner } from 'typeorm';
import { resolveMigrationDbCredentials, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  calculateNitVerificationDigit,
  DocumentTypeParty,
  normalizeDocumentNumber,
} from '@iwana/shared';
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
import { RetentionExpiryService } from './retention-expiry.service';

/**
 * Un prospecto descartado vence según lo que haya con su número: fichas y suscriptores.
 * PostgreSQL real, schema efímero, datos ficticios.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const databaseName = process.env['DB_NAME'] ?? '';
if (dbAvailable && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(databaseName)) {
  throw new Error('Vencimiento de prospectos: DB_NAME debe ser test o iwana_it_*.');
}

jest.setTimeout(300_000);

const { CC, CE, NIT, PASAPORTE, RUT } = DocumentTypeParty;
const VENCIDO = '2015-03-01T12:00:00Z';
const VIGENTE = '2025-03-01T12:00:00Z';
const newDocument = () => String(randomInt(100_000_000, 999_999_999));
const withDigit = (nit: string) => `${nit}${calculateNitVerificationDigit(nit)}`;

type Number_ = { type?: DocumentTypeParty | null; number?: string | null };
type Reach = 'VENCE' | 'SE CONSERVA' | string;

describeWithDb('Vencimiento de prospectos según lo que haya con su número (PostgreSQL)', () => {
  const schemaName = ephemeralSchemaName('tenant_prospect_expiry_');
  const s = `"${schemaName}"`;
  const tenantId = randomUUID();
  const tenantSlug = `prospect-expiry-${tenantId.slice(0, 8)}`;
  const actorId = randomUUID();
  const key = randomBytes(32);
  /** Cifrado con otra clave: no se puede leer. */
  const illegible = encryptAes256Gcm('900100200', randomBytes(32));
  let dataSource: DataSource;
  let engine: RetentionExpiryService;

  const inSchema = <T>(operation: (qr: QueryRunner) => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug }, () =>
      runInTenantSchema(dataSource, schemaName, operation),
    );
  const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    (await dataSource.query(text.replaceAll('{s}', s), params)) as T[];
  const hmac = (type: DocumentTypeParty, number: string) =>
    hmacPii(normalizeDocumentNumber(type, number), key);
  const encrypted = (number: string) =>
    number === illegible ? illegible : encryptAes256Gcm(number, key);

  async function insertProspect(
    { type = CC, number = null }: Number_ = {},
    options: { fiscal?: string; hmac?: string } = {},
  ): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO {s}.expediente_records
         (id, tenant_id, full_name, status, status_changed_at, created_by, document_type,
          document_number_encrypted, document_number_hmac, fiscal_document_encrypted)
       VALUES ($1, $2, 'Prospecto ficticio', 'DESCARTADO', '2020-01-10', $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        actorId,
        type,
        number && encrypted(number),
        options.hmac ??
          (number && number !== illegible ? hmac(type ?? DocumentTypeParty.OTHER, number) : null),
        options.fiscal ? encrypted(options.fiscal) : null,
      ],
    );
    return id;
  }

  async function insertParty(
    { type = CC, number = null }: Number_ = {},
    state: 'CURRENT' | 'DELETED' | 'MERGED' = 'CURRENT',
    withHmac = true,
  ): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO {s}.party (id, party_type, document_type, document_number, display_name,
         document_number_hmac, status, deleted_at)
       VALUES ($1, 'NATURAL', $2, $3, 'Titular ficticio', $4, $5, $6)`,
      [
        id,
        type,
        number === null ? '' : encrypted(number),
        withHmac && number && type ? hmac(type, number) : null,
        state === 'MERGED' ? 'MERGED' : 'ACTIVE',
        state === 'DELETED' ? new Date() : null,
      ],
    );
    return id;
  }

  async function insertSubscriber(
    partyId: string | null,
    { type = CC, number = null }: Number_ = {},
    expedienteId: string | null = null,
  ): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO {s}.subscribers
         (id, tenant_id, party_id, expediente_id, person_type, customer_segment, document_type,
          document_number_encrypted, first_name, last_name, stratum, vat_treatment, tax_regime,
          address, created_by)
       VALUES ($1, $2, $3, $4, 'NATURAL', 'RESIDENTIAL', $5, $6, 'Titular', 'Ficticio', 2,
         'STANDARD', 'SIMPLIFIED', 'Dirección ficticia', $7)`,
      [
        id,
        tenantId,
        partyId,
        expedienteId,
        type,
        number ? encrypted(number) : 'sin-cifras',
        actorId,
      ],
    );
    return id;
  }

  async function insertContract(
    subscriberId: string,
    status: 'ACTIVE' | 'TERMINATED',
    terminatedAt: string | null = null,
  ): Promise<string> {
    const id = randomUUID();
    // Un terminal sin fecha es un dato heredado: hoy el disparador no lo deja insertar.
    const legacy = status === 'TERMINATED' && !terminatedAt;
    if (legacy) await q('ALTER TABLE {s}.contracts DISABLE TRIGGER USER');
    await q(
      `INSERT INTO {s}.contracts (id, tenant_id, subscriber_id, plan_id, plan_snapshot_json, status,
         terminated_at, additional_product_ids, additional_service_ids)
       VALUES ($1, $2, $3, 'plan-ficticio', '{}'::jsonb, $4, $5, '{}', '{}')`,
      [id, tenantId, subscriberId, status, terminatedAt],
    );
    if (legacy) await q('ALTER TABLE {s}.contracts ENABLE TRIGGER USER');
    return id;
  }

  async function insertFiscalDocument(subscriberId: string, issuedAt: string | null) {
    const contractId = await insertContract(subscriberId, 'TERMINATED', VENCIDO);
    const periodId = randomUUID();
    await q(
      `INSERT INTO {s}.billing_periods
         (id, tenant_id, contract_id, subscriber_id, period_start, period_end, covered_start,
          generation_date, due_date, effective_policy)
       VALUES ($1, $2, $3, $4, '2020-11-01', '2020-11-30', '2020-11-01', '2020-11-01',
         '2020-11-14', '{}'::jsonb)`,
      [periodId, tenantId, contractId, subscriberId],
    );
    await q(
      `INSERT INTO {s}.billing_documents
         (id, tenant_id, period_id, contract_id, subscriber_id, status, number, issue_date,
          due_date, subtotal, tax_total, total, created_by)
       VALUES ($1, $2, $3, $4, $5, 'EMITIDO', $6, $7, '2020-11-14', 10000, 1900, 11900, $8)`,
      [
        randomUUID(),
        tenantId,
        periodId,
        contractId,
        subscriberId,
        `DC-${periodId.slice(0, 8)}`,
        issuedAt,
        actorId,
      ],
    );
  }

  /** PQR sin responder del suscriptor o de la oportunidad. */
  const insertPqr = (subjectId: string, subjectType: 'SUBSCRIBER' | 'EXPEDIENTE' = 'SUBSCRIBER') =>
    q(
      `INSERT INTO {s}.support_tickets
         (tenant_id, ticket_number, type, subject, requester_type, subject_type, subject_ref_id,
          created_by_user_id)
       VALUES ($1, $2, 'PQR', 'Asunto ficticio', 'EXTERNAL', $5, $3, $4)`,
      [tenantId, `PQR-${subjectId.slice(0, 8)}`, subjectId, actorId, subjectType],
    );

  const expire = (contractId: string) =>
    q(`UPDATE {s}.contracts SET status = 'TERMINATED', terminated_at = $2 WHERE id = $1`, [
      contractId,
      VENCIDO,
    ]);
  const setFingerprint = (subscriberId: string, value: string | null) =>
    q(`UPDATE {s}.subscribers SET document_number_hmac = $2 WHERE id = $1`, [subscriberId, value]);
  const insertAnotherParty = (type = CC) => insertParty({ type, number: newDocument() });
  /** Ficha de quien se dio de alta sin documento. */
  const insertPlaceholderParty = () =>
    insertParty({ type: DocumentTypeParty.OTHER, number: `NODATA-${randomUUID()}` });

  /** Ficha con un suscriptor cuyo contrato sigue abierto. */
  async function insertCustomer(
    document: Number_,
    state?: 'CURRENT' | 'DELETED' | 'MERGED',
    own: string | null = null,
  ) {
    const partyId = await insertParty(document, state);
    const subscriberId = await insertSubscriber(partyId, { number: own });
    return { partyId, subscriberId, contractId: await insertContract(subscriberId, 'ACTIVE') };
  }

  const run = () =>
    inSchema((qr) =>
      engine.runTenantBatch(qr.manager, { mode: 'apply', actorId, runId: randomUUID() }),
    );
  const preview = () => inSchema((qr) => engine.previewTenant(qr.manager));
  const verify = () => inSchema((qr) => engine.verifyTenant(qr.manager));
  const ledgerOf = async (id: string) =>
    (
      await q<{ estado: string; reason: string | null }>(
        `SELECT estado, reason_code AS reason FROM {s}.privacy_retention_expiry_runs
          WHERE tipo = 'TITULAR' AND target_id = $1`,
        [id],
      )
    )[0];
  const isErased = async (id: string) => {
    const [row] = await q<{ marked: boolean; full_name: string }>(
      `SELECT anonymized_at IS NOT NULL AS marked, full_name FROM {s}.expediente_records WHERE id = $1`,
      [id],
    );
    expect(row?.marked).toBe(row?.full_name !== 'Prospecto ficticio');
    return row?.marked;
  };
  const snapshot = async (exceptId: string) =>
    Object.fromEntries(
      await Promise.all(
        ['party', 'subscribers', 'contracts', 'expediente_records'].map(async (table) => [
          table,
          await q(`SELECT to_jsonb(t) AS row FROM {s}.${table} t WHERE id <> $1 ORDER BY id`, [
            exceptId,
          ]),
        ]),
      ),
    ) as Record<string, unknown>;

  /** Vista previa, conteos y dos corridas dicen lo mismo del prospecto. */
  async function expectReach(id: string, expected: Reach) {
    const seen = await preview();
    const attention = seen.unreconciled.prospectos.find((row) => row.expedienteId === id);
    const announced = seen.eligible.prospectos.some((row) => row.expedienteId === id)
      ? 'VENCE'
      : (attention?.reasonCode ?? 'SE CONSERVA');
    const pending = seen.eligible.prospectos.length + seen.unreconciled.prospectos.length;
    expect({ announced, pending: (await verify()).vencidosSinProcesar }).toEqual({
      announced: expected,
      pending,
    });
    const before = await snapshot(id);
    for (const round of [1, 2]) {
      await run();
      expect({ round, erased: await isErased(id), ledger: await ledgerOf(id) }).toEqual({
        round,
        erased: expected === 'VENCE',
        ledger:
          expected === 'VENCE'
            ? { estado: 'COMPLETE', reason: null }
            : expected === 'SE CONSERVA'
              ? undefined
              : { estado: 'ATTENTION_REQUIRED', reason: expected },
      });
    }
    expect(await snapshot(id)).toEqual(before);
    expect((await verify()).vencidosSinProcesar).toBe(attention ? 1 : 0);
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
       VALUES ($1, 'Vencimiento ficticio', $2, $3, 'ACTIVE', 'prospect-expiry@example.invalid')`,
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

  // Cada caso parte sin otros prospectos ni fichas que lo afecten.
  afterEach(async () => {
    await q(
      `DELETE FROM {s}.ticket_pqr_records; DELETE FROM {s}.support_tickets; DELETE FROM {s}.billing_documents;
       DELETE FROM {s}.billing_periods; DELETE FROM {s}.contracts; DELETE FROM {s}.subscribers;
       DELETE FROM {s}.party; DELETE FROM {s}.expediente_records WHERE anonymized_at IS NULL;
       DELETE FROM {s}.privacy_retention_expiry_runs WHERE estado <> 'COMPLETE'`,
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

  describe('un deber vigente lo conserva sin pedir revisión', () => {
    it.each<[string, (subscriberId: string) => Promise<unknown>]>([
      ['contrato abierto', (id) => insertContract(id, 'ACTIVE')],
      ['plazo del contrato', (id) => insertContract(id, 'TERMINATED', VIGENTE)],
      ['plazo fiscal', (id) => insertFiscalDocument(id, '2020-11-08')],
      ['PQR sin responder', insertPqr],
    ])('ficha con %s', async (_name, arrange) => {
      const number = newDocument();
      const id = await insertProspect({ number });
      await arrange(await insertSubscriber(await insertParty({ number })));
      await expectReach(id, 'SE CONSERVA');
    });

    it.each(['DELETED', 'MERGED'] as const)('ficha %s con contrato abierto', async (state) => {
      const number = newDocument();
      const id = await insertProspect({ number });
      await insertCustomer({ number }, state);
      await expectReach(id, 'SE CONSERVA');
    });

    it('varias fichas y el deber en una sola', async () => {
      const number = newDocument();
      const id = await insertProspect({ number });
      await insertParty({ number });
      await insertParty({ number }, 'DELETED');
      await insertCustomer({ number }, 'MERGED');
      await insertParty({ number }, 'MERGED');
      await expectReach(id, 'SE CONSERVA');
    });

    it('ficha del NIT fiscal, escrito con su dígito', async () => {
      const nit = newDocument();
      const id = await insertProspect(
        { number: newDocument() },
        { fiscal: `${nit}-${calculateNitVerificationDigit(nit)}` },
      );
      await insertCustomer({ type: NIT, number: nit });
      await expectReach(id, 'SE CONSERVA');
    });

    it('número guardado con otro formato', async () => {
      const number = newDocument();
      const id = await insertProspect(
        { number: `${number.slice(0, 3)}.${number.slice(3)}` },
        { hmac: hmacPii('huella-anterior', key) },
      );
      await insertCustomer({ number });
      await expectReach(id, 'SE CONSERVA');
    });

    it('ficha sin huella de búsqueda y con el mismo número', async () => {
      const number = newDocument();
      const id = await insertProspect({ number });
      const partyId = await insertParty({ number }, 'CURRENT', false);
      await insertContract(await insertSubscriber(partyId), 'ACTIVE');
      await expectReach(id, 'SE CONSERVA');
    });

    it('suscriptor sin ficha con su documento', async () => {
      const number = newDocument();
      const id = await insertProspect({ number });
      await insertContract(await insertSubscriber(null, { number }), 'ACTIVE');
      await expectReach(id, 'SE CONSERVA');
    });

    it.each([
      ['otro número sin tipo', null],
      ['una cédula que no coincide', CC],
    ])('suscriptor sin ficha con su NIT fiscal, y %s', async (_name, type) => {
      const nit = newDocument();
      const id = await insertProspect({ type, number: newDocument() }, { fiscal: nit });
      const contractId = await insertContract(
        await insertSubscriber(null, { type: NIT, number: nit }),
        'ACTIVE',
      );
      await expectReach(id, 'SE CONSERVA');
      await expire(contractId);
      await expectReach(id, 'VENCE');
    });

    it.each<[string, (nit: string, number: string) => Promise<unknown>]>([
      ['su NIT, sin ficha', (nit) => insertSubscriber(null, { type: NIT, number: nit })],
      ['su cédula, con ficha', (_nit, number) => insertParty({ number })],
    ])('PQR de otra oportunidad con su NIT, si es cliente con %s', async (_name, arrange) => {
      const [nit, number] = [newDocument(), newDocument()];
      const id = await insertProspect({ number }, { fiscal: nit });
      await arrange(nit, number);
      const other = await insertProspect({ type: NIT, number: nit });
      await q(`UPDATE {s}.expediente_records SET status = 'CONTACTADO' WHERE id = $1`, [other]);
      await insertPqr(other, 'EXPEDIENTE');
      await expectReach(id, 'SE CONSERVA');
      await q(`DELETE FROM {s}.support_tickets`);
      await expectReach(id, 'VENCE');
    });

    it('suscriptor identificado con cédula, sin ficha ni contrato: lo conserva su PQR', async () => {
      const number = newDocument();
      const id = await insertProspect({ number });
      await insertPqr(await insertSubscriber(null, { number }));
      await expectReach(id, 'SE CONSERVA');
      await q(`DELETE FROM {s}.support_tickets`);
      await expectReach(id, 'VENCE');
    });

    describe('suscriptor cuya ficha tiene otro número', () => {
      it.each<[string, (subscriberId: string) => Promise<unknown>]>([
        ['contrato abierto', (id) => insertContract(id, 'ACTIVE')],
        ['plazo del contrato', (id) => insertContract(id, 'TERMINATED', VIGENTE)],
        ['plazo fiscal', (id) => insertFiscalDocument(id, '2020-11-08')],
        ['PQR sin responder', insertPqr],
      ])('%s', async (_name, arrange) => {
        const number = newDocument();
        const id = await insertProspect({ number });
        await arrange(await insertSubscriber(await insertAnotherParty(), { number }));
        await expectReach(id, 'SE CONSERVA');
      });

      it.each<[string, (number: string) => Promise<string>]>([
        [
          'escrito con puntos',
          async (number) => {
            const written = `${number.slice(0, 3)}.${number.slice(3)}`;
            const id = await insertSubscriber(await insertAnotherParty(), { number: written });
            await setFingerprint(id, hmacPii(written, key));
            return id;
          },
        ],
        [
          'y la ficha nació sin número',
          async (number) => insertSubscriber(await insertPlaceholderParty(), { number }),
        ],
      ])('%s', async (_name, arrange) => {
        const number = newDocument();
        const id = await insertProspect({ number });
        const contractId = await insertContract(await arrange(number), 'ACTIVE');
        await expectReach(id, 'SE CONSERVA');
        await expire(contractId);
        await expectReach(id, 'VENCE');
      });

      it('y el deber es de otro suscriptor de esa ficha', async () => {
        const number = newDocument();
        const id = await insertProspect({ number });
        const { partyId, contractId } = await insertCustomer({ number: newDocument() });
        await insertContract(await insertSubscriber(partyId, { number }), 'TERMINATED', VENCIDO);
        await expectReach(id, 'SE CONSERVA');
        await expire(contractId);
        await expectReach(id, 'VENCE');
      });

      it('en el NIT de la empresa', async () => {
        const nit = newDocument();
        const id = await insertProspect({ type: NIT, number: nit });
        const subscriberId = await insertSubscriber(await insertAnotherParty(NIT), {
          type: NIT,
          number: newDocument(),
        });
        await q(`UPDATE {s}.subscribers SET nit = $2, nit_verification_digit = $3 WHERE id = $1`, [
          subscriberId,
          nit,
          calculateNitVerificationDigit(nit),
        ]);
        await insertContract(subscriberId, 'ACTIVE');
        await expectReach(id, 'SE CONSERVA');
      });
    });

    describe('PQR en otra oportunidad de quien nunca fue cliente', () => {
      async function insertOther(document: Number_, fingerprint?: string) {
        const id = await insertProspect(document, { ...(fingerprint && { hmac: fingerprint }) });
        await q(`UPDATE {s}.expediente_records SET status = 'CONTACTADO' WHERE id = $1`, [id]);
        await insertPqr(id, 'EXPEDIENTE');
      }

      it.each<[string, (number: string) => Promise<void>]>([
        ['con su número', (number) => insertOther({ number })],
        [
          'con su número escrito con puntos',
          (number) => {
            const written = `${number.slice(0, 3)}.${number.slice(3)}`;
            return insertOther({ number: written }, hmacPii(written, key));
          },
        ],
        ['con su número y sin tipo', (number) => insertOther({ type: null, number })],
      ])('sin responder y %s', async (_name, arrange) => {
        const number = newDocument();
        const id = await insertProspect({ number });
        await arrange(number);
        await expectReach(id, 'SE CONSERVA');
        await q('DELETE FROM {s}.support_tickets');
        await expectReach(id, 'VENCE');
      });

      it('sin responder en una con número ilegible lo deja en revisión', async () => {
        const id = await insertProspect({ number: newDocument() });
        await insertOther({ number: illegible });
        await expectReach(id, 'UNRECONCILED_SCOPE');
        await q('DELETE FROM {s}.support_tickets');
        await expectReach(id, 'VENCE');
      });

      it('sin responder y con otro número no lo conserva', async () => {
        const id = await insertProspect({ number: newDocument() });
        await insertOther({ number: newDocument() });
        await expectReach(id, 'VENCE');
      });

      // Plazo de la regla compartida (ADR-104): su alcance aquí está pendiente de decisión.
      it('ya respondida lo conserva durante el plazo de la PQR', async () => {
        const number = newDocument();
        const id = await insertProspect({ number });
        await insertOther({ number });
        const answer = (at: Date) =>
          q(
            `INSERT INTO {s}.ticket_pqr_records
               (tenant_id, ticket_id, deadline_type, deadline_at, resolved_at)
             SELECT tenant_id, id, 'FINAL_RESOLUTION', $1, $1 FROM {s}.support_tickets`,
            [at],
          );
        await answer(new Date());
        await expectReach(id, 'SE CONSERVA');
        await q('DELETE FROM {s}.ticket_pqr_records');
        await answer(new Date('2015-03-01T12:00:00Z'));
        await expectReach(id, 'VENCE');
      });
    });

    it('un deber probado prevalece sobre una duda', async () => {
      const number = newDocument();
      const id = await insertProspect({ number });
      await insertCustomer({ number });
      await insertParty({ type: CE, number });
      await insertParty({ number: illegible }, 'CURRENT', false);
      await expectReach(id, 'SE CONSERVA');
    });
  });

  describe('una duda de identidad queda para revisión', () => {
    const base = newDocument();
    const REVIEW = 'UNRECONCILED_SCOPE';

    it.each<[string, Number_, Number_]>([
      ['otro tipo de documento', { number: base }, { type: CE, number: base }],
      ['prospecto sin tipo', { type: null, number: base }, { number: base }],
      ['cédula y NIT con el mismo número', { number: base }, { type: NIT, number: base }],
      ['cédula y NIT con dígito', { number: base }, { type: NIT, number: withDigit(base) }],
      ['NIT con dígito y cédula', { type: NIT, number: withDigit(base) }, { number: base }],
      [
        'NIT con dígito y sin él',
        { type: NIT, number: withDigit(base) },
        { type: NIT, number: base },
      ],
      [
        'NIT sin dígito y con él',
        { type: NIT, number: base },
        { type: NIT, number: withDigit(base) },
      ],
      ['CE y NIT con dígito', { type: CE, number: base }, { type: NIT, number: withDigit(base) }],
      ['NIT con dígito y CE', { type: NIT, number: withDigit(base) }, { type: CE, number: base }],
      ['cédula y RUT con dígito', { number: base }, { type: RUT, number: withDigit(base) }],
      ['RUT con dígito y cédula', { type: RUT, number: withDigit(base) }, { number: base }],
      ['CE y RUT con dígito', { type: CE, number: base }, { type: RUT, number: withDigit(base) }],
      ['RUT con dígito y CE', { type: RUT, number: withDigit(base) }, { type: CE, number: base }],
      [
        'pasaporte y NIT con dígito',
        { type: PASAPORTE, number: base },
        { type: NIT, number: withDigit(base) },
      ],
      [
        'NIT con dígito y pasaporte',
        { type: NIT, number: withDigit(base) },
        { type: PASAPORTE, number: base },
      ],
      [
        'RUT con dígito y sin él',
        { type: RUT, number: withDigit(base) },
        { type: RUT, number: base },
      ],
      [
        'RUT sin dígito y con él',
        { type: RUT, number: base },
        { type: RUT, number: withDigit(base) },
      ],
      [
        'prospecto sin tipo y cédula con un dígito más',
        { type: null, number: base },
        { number: withDigit(base) },
      ],
      [
        'prospecto sin tipo y cédula con un dígito menos',
        { type: null, number: withDigit(base) },
        { number: base },
      ],
      ['prospecto con número ilegible', { number: illegible }, { number: base }],
    ])('%s', async (_name, prospect, other) => {
      const withParty = await insertProspect(prospect);
      await insertCustomer(other);
      await expectReach(withParty, REVIEW);
      await q('DELETE FROM {s}.contracts; DELETE FROM {s}.subscribers; DELETE FROM {s}.party');
      await insertContract(await insertSubscriber(null, other), 'ACTIVE');
      await expectReach(withParty, REVIEW);
      await q('DELETE FROM {s}.contracts; DELETE FROM {s}.subscribers');
      await insertContract(await insertSubscriber(await insertAnotherParty(), other), 'ACTIVE');
      await expectReach(withParty, REVIEW);
    });

    it('ficha con número ilegible y sin huella', async () => {
      const id = await insertProspect({ number: base });
      await insertParty({ number: illegible }, 'CURRENT', false);
      await expectReach(id, REVIEW);
    });

    it('suscriptor sin ficha con número ilegible', async () => {
      const id = await insertProspect({ number: base });
      await insertSubscriber(null, { number: illegible });
      await expectReach(id, REVIEW);
    });

    it.each<[string, () => string | null]>([
      ['falta', () => null],
      ['no es la de su ficha', () => hmac(CC, newDocument())],
    ])('suscriptor con número ilegible cuya huella %s', async (_name, fingerprint) => {
      const id = await insertProspect({ number: base });
      const subscriberId = await insertSubscriber(await insertAnotherParty(), {
        number: illegible,
      });
      await setFingerprint(subscriberId, fingerprint());
      await insertContract(subscriberId, 'ACTIVE');
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      await run();
      expect(warn.mock.calls).toEqual([
        [
          `1 suscriptor(es) con un número de documento ilegible dejan prospectos en revisión: corrígelos. Identificadores (máximo 20): ${subscriberId}.`,
        ],
      ]);
      warn.mockRestore();
      await expectReach(id, REVIEW);
    });

    it('suscriptor enlazado al expediente y sin contrato', async () => {
      const id = await insertProspect();
      await insertSubscriber(null, {}, id);
      await expectReach(id, REVIEW);
    });
  });

  it('un plazo sin conciliar de su ficha queda con su motivo', async () => {
    const [contract, fiscal] = [newDocument(), newDocument()];
    const id = await insertProspect({ number: contract });
    await insertContract(
      await insertSubscriber(await insertParty({ number: contract })),
      'TERMINATED',
    );
    await expectReach(id, 'CONTRACT_UNRECONCILED');
    await q('DELETE FROM {s}.expediente_records WHERE id = $1', [id]);
    const other = await insertProspect({ number: fiscal });
    await insertFiscalDocument(await insertSubscriber(await insertParty({ number: fiscal })), null);
    await expectReach(other, 'FISCAL_UNRECONCILED');
  });

  describe('sin deber ni dudas vence, y no cambia nada más', () => {
    const number = newDocument();
    it.each<[string, Number_, () => Promise<unknown>]>([
      ['sin ficha', { number }, async () => undefined],
      [
        'sin número, con una ficha ilegible',
        {},
        () => insertParty({ number: illegible }, 'CURRENT', false),
      ],
      ['con una ficha sin número alguno', { number }, () => insertParty()],
      ['ficha sin contratos', { number }, () => insertParty({ number })],
      [
        'ficha con el plazo vencido',
        { number },
        async () =>
          insertContract(
            await insertSubscriber(await insertParty({ number })),
            'TERMINATED',
            VENCIDO,
          ),
      ],
      [
        'suscriptor sin ficha con el plazo vencido',
        { number },
        async () => insertContract(await insertSubscriber(null, { number }), 'TERMINATED', VENCIDO),
      ],
      [
        'ficha y suscriptor con otro número',
        { number },
        async () => {
          await insertCustomer({ number: newDocument() });
          await insertContract(await insertSubscriber(null, { number: newDocument() }), 'ACTIVE');
        },
      ],
      [
        'suscriptor con su número, el plazo vencido y otra ficha',
        { number },
        async () =>
          insertContract(
            await insertSubscriber(await insertAnotherParty(), { number }),
            'TERMINATED',
            VENCIDO,
          ),
      ],
      [
        'suscriptor con número ilegible y la huella de su ficha, que es de otro número',
        { number },
        async () => {
          const other = newDocument();
          const { subscriberId } = await insertCustomer({ number: other }, undefined, illegible);
          await setFingerprint(subscriberId, hmac(CC, other));
        },
      ],
      [
        'suscriptor de su ficha con otro tipo de documento',
        { number },
        async () =>
          insertContract(
            await insertSubscriber(await insertParty({ number }), { type: CE, number }),
            'TERMINATED',
            VENCIDO,
          ),
      ],
      [
        'cédula y cédula de extranjería que difieren en un dígito',
        { number },
        () => insertCustomer({ type: CE, number: withDigit(number) }),
      ],
      [
        // Entre dos cédulas no hay dígito de verificación.
        'cédula que coincide con otra más un dígito',
        { number },
        () => insertCustomer({ number: withDigit(number) }),
      ],
      [
        'ficha con otro número y sin huella',
        { number },
        () => insertParty({ number: newDocument() }, 'CURRENT', false),
      ],
    ])('%s', async (_name, prospect, arrange) => {
      await arrange();
      await insertProspectOfAnotherState(number);
      await expectReach(await insertProspect(prospect), 'VENCE');
    });

    /** Otra oportunidad de la misma persona, todavía abierta. */
    const insertProspectOfAnotherState = async (document: string) => {
      const id = await insertProspect({ number: document });
      await q(`UPDATE {s}.expediente_records SET status = 'CONTACTADO' WHERE id = $1`, [id]);
    };
  });

  it('vuelve a vencer cuando termina el deber, y una revisión anterior no queda pendiente', async () => {
    const number = newDocument();
    const id = await insertProspect({ number });
    const doubt = await insertParty({ type: CE, number });
    await run();
    expect(await ledgerOf(id)).toMatchObject({ reason: 'UNRECONCILED_SCOPE' });

    await q('DELETE FROM {s}.party WHERE id = $1', [doubt]);
    const { contractId } = await insertCustomer({ number });
    await expectReach(id, 'SE CONSERVA');

    await q('DELETE FROM {s}.contracts WHERE id = $1', [contractId]);
    await expectReach(id, 'VENCE');
  });

  it('una revisión anterior se retira si el prospecto se reactivó o ya tiene contrato', async () => {
    const [reactivated, converted] = [
      await insertProspect({ type: null, number: newDocument() }),
      await insertProspect({ type: null, number: newDocument() }),
    ];
    await insertParty({ number: illegible }, 'CURRENT', false);
    await run();
    expect(await ledgerOf(reactivated)).toMatchObject({ reason: 'UNRECONCILED_SCOPE' });
    expect(await ledgerOf(converted)).toMatchObject({ reason: 'UNRECONCILED_SCOPE' });

    await q(`UPDATE {s}.expediente_records SET status = 'CONTACTADO' WHERE id = $1`, [reactivated]);
    await insertContract(await insertSubscriber(null, {}, converted), 'ACTIVE');
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    await run();
    expect(log.mock.calls).toEqual([
      ['Vencimiento de prospectos: 2 anotación(es) anterior(es) retirada(s), 0 con fallo.'],
    ]);
    log.mockRestore();
    expect(await ledgerOf(reactivated)).toBeUndefined();
    expect(await ledgerOf(converted)).toBeUndefined();
  });

  it('un lote pequeño recorre conservados, dudosos y vencidos sin saltarse ninguno', async () => {
    const expected = new Map<string, Reach>();
    for (let index = 0; index < 4; index += 1) {
      const [kept, doubtful] = [newDocument(), newDocument()];
      await insertCustomer({ number: kept });
      await insertParty({ type: CE, number: doubtful });
      expected.set(await insertProspect({ number: kept }), 'SE CONSERVA');
      expected.set(await insertProspect({ number: doubtful }), 'UNRECONCILED_SCOPE');
      expected.set(await insertProspect({ number: newDocument() }), 'VENCE');
    }
    const runId = randomUUID();
    let erased = 0;
    for (let lot = 0; ; lot += 1) {
      const result = await inSchema((qr) =>
        engine.runTenantBatch(qr.manager, { mode: 'apply', actorId, runId, limit: 1 }),
      );
      erased += result.counts.prospectos;
      if (!result.nextCursor) break;
      expect(lot).toBeLessThan(12);
    }
    expect(erased).toBe(4);
    for (const [id, reach] of expected) {
      expect(await isErased(id)).toBe(reach === 'VENCE');
      expect((await ledgerOf(id))?.reason ?? 'SE CONSERVA').toBe(
        reach === 'UNRECONCILED_SCOPE' ? reach : 'SE CONSERVA',
      );
    }
  });
});
