import { ConfigService } from '@nestjs/config';
import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource, type QueryRunner } from 'typeorm';
import { resolveMigrationDbCredentials, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  anonymizeTitularInTenantSchema,
  createErasureAdapter,
  verifyAnonymizedTenant,
} from '../../../cli/anonymize-titular';
import { BillingStandingReadAdapter } from '../../billing/privacy/billing-standing-read.adapter';
import { CrmContractStandingReadAdapter } from '../../crm/privacy-adapters/crm-contract-standing-read.adapter';
import { CrmTitularErasureParticipant } from '../../crm/privacy-adapters/titular-erasure/crm-titular-erasure.participant';
import { normalizeReference } from '../../crm/privacy-adapters/titular-erasure/titular-erasure-sql';
import { canonicalTitularIdSql } from '../../crm/ports/canonical-titular-id';
import { TitularPartyReadAdapter } from '../../parties/privacy/titular-party-read.adapter';
import { PrivacyRequestsService } from '../../privacy/requests/requests.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { PqrRetentionReadAdapter } from './pqr-retention-read.adapter';

/**
 * La referencia de un ticket a su titular es texto libre: se compara normalizada en la supresión
 * (API, motor y CLI) y en el plazo de conservación de las PQR. Schema efímero, datos ficticios.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const databaseName = process.env['DB_NAME'] ?? '';
if (dbAvailable && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(databaseName)) {
  throw new Error('Referencia de ticket: DB_NAME debe ser test o iwana_it_*.');
}

jest.setTimeout(300_000);

const bare = (id: string) => id.replaceAll('-', '');
const FORMS: Array<[string, (id: string) => string]> = [
  ['canónica', (id) => id],
  ['en mayúsculas', (id) => id.toUpperCase()],
  ['con mayúsculas y minúsculas', (id) => id.slice(0, 18).toUpperCase() + id.slice(18)],
  ['con espacios', (id) => `  ${id} `],
  ['con otros blancos', (id) => `\t\u00a0${id}\r\n`],
  ['sin guiones', bare],
  ['con un solo guion', (id) => `${bare(id).slice(0, 8)}-${bare(id).slice(8)}`],
  // Mide 36, como la forma canónica.
  ['sin guiones, con espacios y mayúsculas', (id) => `  ${bare(id).toUpperCase()}  `],
];
const NOT_AN_ID: Array<[string, (id: string) => string]> = [
  ['texto libre', () => 'Cliente ficticio 001'],
  ['id incompleto', (id) => id.slice(0, -1)],
  ['id con prefijo', (id) => `REF ${id}`],
  ['llaves', (id) => `{${id}}`],
  ['blancos', () => '   '],
];
type RefType = 'SOLICITANTE' | 'SUBSCRIBER' | 'CONTRACT' | 'EXPEDIENTE';
const REF_TYPES: RefType[] = ['SOLICITANTE', 'SUBSCRIBER', 'CONTRACT', 'EXPEDIENTE'];

interface Titular {
  party: string;
  hmac: string;
  subscriber: string;
  contract: string;
  expediente: string;
}

describeWithDb('Tickets: la referencia se compara normalizada (PostgreSQL)', () => {
  const schemaName = ephemeralSchemaName('tenant_ticket_ref_');
  const s = `"${schemaName}"`;
  const tenantId = randomUUID();
  const tenantSlug = `ticket-ref-${tenantId.slice(0, 8)}`;
  const actorId = randomUUID();
  const key = randomBytes(32);
  const cliKeys = { hashKey: key, activeEncryptionKey: key, previousEncryptionKey: null };
  const config = new ConfigService({
    MFA_ENCRYPTION_KEY: key.toString('hex'),
    PII_ENCRYPTION_KEY: key.toString('hex'),
    PII_HASH_KEY: key.toString('hex'),
  });
  const adapter = createErasureAdapter(config);
  let dataSource: DataSource | undefined;
  let privacy: PrivacyRequestsService;

  const inTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug }, operation);
  const inSchema = <T>(operation: (qr: QueryRunner) => Promise<T>): Promise<T> =>
    inTenant(() => runInTenantSchema(dataSource!, schemaName, operation));
  const sql = async <T>(text: string, params: unknown[] = []): Promise<T[]> =>
    (await dataSource!.query(text.replaceAll('{s}', s), params)) as T[];

  async function makeTitular(): Promise<Titular> {
    const titular: Titular = {
      party: randomUUID(),
      hmac: randomBytes(32).toString('hex'),
      subscriber: randomUUID(),
      contract: randomUUID(),
      expediente: randomUUID(),
    };
    await sql(
      `INSERT INTO {s}.party
         (id, party_type, document_type, document_number, display_name, document_number_hmac)
       VALUES ($1, 'NATURAL', 'CC', 'cifrado-ficticio', 'Titular ficticio', $2)`,
      [titular.party, titular.hmac],
    );
    await sql(
      `INSERT INTO {s}.expediente_records (id, tenant_id, full_name, document_number_hmac, created_by)
       VALUES ($1, $2, 'Titular ficticio', $3, $4)`,
      [titular.expediente, tenantId, titular.hmac, actorId],
    );
    await sql(
      `INSERT INTO {s}.subscribers
         (id, tenant_id, party_id, person_type, customer_segment, document_type,
          document_number_encrypted, first_name, last_name, stratum, vat_treatment, tax_regime,
          address, created_by)
       VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', 'cifrado-ficticio', 'Titular',
         'Ficticio', 2, 'STANDARD', 'SIMPLIFIED', 'Dirección ficticia', $4)`,
      [titular.subscriber, tenantId, titular.party, actorId],
    );
    await sql(
      `INSERT INTO {s}.contracts
         (id, tenant_id, subscriber_id, plan_id, plan_snapshot_json, status, terminated_at,
          service_usage, installation_stratum)
       VALUES ($1, $2, $3, 'plan-ficticio', '{}', 'TERMINATED', '2000-01-01', 'RESIDENTIAL', 3)`,
      [titular.contract, tenantId, titular.subscriber],
    );
    return titular;
  }

  /** Solicitud de supresión: en trámite para la API; ya resuelta para la herramienta de consola. */
  async function makeRequest(titular: Titular, status: 'EN_TRAMITE' | 'RESUELTA'): Promise<string> {
    const id = randomUUID();
    await sql(
      `INSERT INTO {s}.data_subject_requests
         (id, party_id, requester_kind, identity_verification_method, identity_verified_at,
          identity_verified_by, kind, "right", status, received_at, due_at, complete_at,
          requester_document_hmac, erased_at, erasure_categories)
       VALUES ($1, $2, 'TITULAR', 'DOCUMENTO_PRESENCIAL', now(), $3, 'CONSULTA', 'SUPRIMIR', $4,
         now(), CURRENT_DATE + 15, now(), $5,
         CASE WHEN $6 THEN now() END, CASE WHEN $6 THEN ARRAY['IDENTIFICACION'] ELSE '{}' END::text[])`,
      [id, titular.party, actorId, status, titular.hmac, status === 'RESUELTA'],
    );
    return id;
  }

  const idFor = (titular: Titular, type: RefType) =>
    ({
      SOLICITANTE: titular.subscriber,
      SUBSCRIBER: titular.subscriber,
      CONTRACT: titular.contract,
      EXPEDIENTE: titular.expediente,
    })[type];

  /** Guarda el ticket sin pasar por el servicio, como quedaron los anteriores. */
  async function insertTicket(type: RefType, ref: string, pqr = false): Promise<string> {
    const id = randomUUID();
    const requester = type === 'SOLICITANTE';
    await sql(
      `INSERT INTO {s}.support_tickets
         (id, tenant_id, ticket_number, type, subject, description, requester_type,
          requester_ref_id, subject_type, subject_ref_id, created_by_user_id)
       VALUES ($1, $2, $3, $4, 'Asunto ficticio', 'Detalle ficticio', $5, $6, $7, $8, $9)`,
      [
        id,
        tenantId,
        `T-${id.slice(0, 13)}`,
        pqr ? 'PQR' : 'CUSTOMER_INCIDENT',
        requester ? 'SUBSCRIBER' : 'EXTERNAL',
        requester ? ref : null,
        requester ? null : type,
        requester ? null : ref,
        actorId,
      ],
    );
    return id;
  }

  async function ticketTexts(ids: string[]) {
    const rows = await sql<{ id: string; subject: string; description: string | null }>(
      'SELECT id, subject, description FROM {s}.support_tickets WHERE id = ANY($1::uuid[])',
      [ids],
    );
    return ids.map((id) => {
      const row = rows.find((item) => item.id === id);
      return [row?.subject, row?.description];
    });
  }
  const ERASED = ['ANONIMIZADO', null];
  const KEPT = ['Asunto ficticio', 'Detalle ficticio'];

  /** Un ticket del titular en cada forma y tipo, y los que no deben tocarse. */
  async function seedTickets(titular: Titular) {
    const other = await makeTitular();
    const own: string[] = [];
    const foreign: string[] = [];
    for (const type of REF_TYPES) {
      for (const [, form] of FORMS) {
        own.push(await insertTicket(type, form(idFor(titular, type))));
        foreign.push(await insertTicket(type, form(idFor(other, type))));
      }
      for (const [, form] of NOT_AN_ID)
        foreign.push(await insertTicket(type, form(idFor(titular, type))));
    }
    // El mismo id con otro tipo no relaciona el ticket (D-BT-2).
    foreign.push(await insertTicket('CONTRACT', titular.subscriber.toUpperCase()));
    return { own, foreign };
  }
  async function expectOnlyOwnErased(tickets: { own: string[]; foreign: string[] }) {
    expect(await ticketTexts(tickets.own)).toEqual(tickets.own.map(() => ERASED));
    expect(await ticketTexts(tickets.foreign)).toEqual(tickets.foreign.map(() => KEPT));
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
      extra: { max: 3, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(`CREATE SCHEMA ${s}`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Referencia de ticket ficticia', $2, $3, 'ACTIVE', 'ticket-ref@example.invalid')`,
      [tenantId, tenantSlug, schemaName],
    );
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    privacy = new PrivacyRequestsService(
      dataSource,
      config,
      { log: jest.fn(), logWithin: jest.fn() } as never,
      {} as never,
      new CrmContractStandingReadAdapter(new CrmTitularErasureParticipant(config)),
      {} as never,
      { getEffectivePermissionsForUser: jest.fn().mockResolvedValue([]) } as never,
      adapter,
      new BillingStandingReadAdapter(),
      new PqrRetentionReadAdapter(),
      undefined,
      new TitularPartyReadAdapter(),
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

  const resolveByApi = (requestId: string, expedienteId: string) =>
    inTenant(() =>
      privacy.transition(
        requestId,
        'resolve',
        {
          responseText: 'Respuesta ficticia',
          responseChannel: 'EMAIL',
          erasure: { confirm: true, expedienteIds: [expedienteId] },
        },
        actorId,
      ),
    );

  describe('supresión completa con un ticket en cada forma', () => {
    it('por la API', async () => {
      const titular = await makeTitular();
      const tickets = await seedTickets(titular);
      await resolveByApi(await makeRequest(titular, 'EN_TRAMITE'), titular.expediente);
      await expectOnlyOwnErased(tickets);
    });

    it('por el motor', async () => {
      const titular = await makeTitular();
      const tickets = await seedTickets(titular);
      await inSchema((qr) =>
        adapter.anonymize(
          {
            requestId: randomUUID(),
            partyId: titular.party,
            requesterDocumentHmac: titular.hmac,
            expedienteIds: [titular.expediente],
            actorId,
          },
          { manager: qr.manager },
        ),
      );
      await expectOnlyOwnErased(tickets);
    });

    it('por la herramienta de consola, que además delata lo que quede', async () => {
      const titular = await makeTitular();
      const tickets = await seedTickets(titular);
      const requestId = await makeRequest(titular, 'RESUELTA');
      const run = () =>
        anonymizeTitularInTenantSchema(
          dataSource!,
          schemaName,
          requestId,
          [titular.expediente],
          false,
          cliKeys,
          'apply',
        );
      await run();
      await expectOnlyOwnErased(tickets);

      const late = await insertTicket('SOLICITANTE', bare(titular.subscriber));
      const report = await verifyAnonymizedTenant(dataSource!, schemaName, cliKeys);
      expect(
        report.findings
          .filter((finding) => finding.titularIds.includes(titular.subscriber))
          .flatMap((finding) => finding.tables.map((table) => table.table)),
      ).toEqual(['support_tickets']);
      await run();
      expect(await ticketTexts([late])).toEqual([ERASED]);
    });
  });

  it('la forma en SQL y en TypeScript es la misma, y un texto cualquiera no falla', async () => {
    const id = randomUUID();
    const values = [
      ...[...FORMS, ...NOT_AN_ID].map(([, form]) => form(id)),
      `\u3000${id}\ufeff`,
      `${id.slice(0, 8)}--${id.slice(9)}`,
      id.replace(/.$/u, 'g'),
      `${id}${id}`,
      "O'Ficticio \\1 100%",
      ' Texto Con Espacios ',
      'ÑANDÚ',
      '',
    ];
    const rows = await sql<{ value: string }>(
      `SELECT ${canonicalTitularIdSql('item')} AS value
         FROM unnest($1::text[]) WITH ORDINALITY AS t(item, position) ORDER BY position`,
      [values],
    );
    expect(rows.map((row) => row.value)).toEqual(values.map(normalizeReference));
    expect(rows.filter((row) => row.value === id)).toHaveLength(FORMS.length + 1);
  });

  describe('plazo de conservación de las PQR', () => {
    const standing = (titular: Titular) =>
      inSchema((qr) =>
        new PqrRetentionReadAdapter().read(
          {
            subscriberIds: [titular.subscriber],
            contractIds: [titular.contract],
            expedienteIds: [titular.expediente],
          },
          { manager: qr.manager },
        ),
      );

    it.each(REF_TYPES.flatMap((type) => FORMS.map(([name, form]) => ({ type, name, form }))))(
      'una PQR sin responder cuenta ($type, referencia $name)',
      async ({ type, form }) => {
        const titular = await makeTitular();
        await insertTicket(type, form(idFor(titular, type)), true);
        expect((await standing(titular)).hasUnanswered).toBe(true);
      },
    );

    it('retiene la supresión por la API', async () => {
      const titular = await makeTitular();
      const ticketId = await insertTicket('SOLICITANTE', bare(titular.subscriber), true);
      const requestId = await makeRequest(titular, 'EN_TRAMITE');
      expect((await inTenant(() => privacy.erasurePreview(requestId))).blockers).toContain(
        'CONSERVATION_DUTY',
      );
      await expect(resolveByApi(requestId, titular.expediente)).rejects.toThrow(
        'deber de conservación',
      );
      expect(await ticketTexts([ticketId])).toEqual([KEPT]);
    });

    it('un texto que no es un id o la PQR de otra persona no cuentan ni fallan', async () => {
      const titular = await makeTitular();
      const other = await makeTitular();
      for (const type of REF_TYPES) {
        for (const [, form] of NOT_AN_ID)
          await insertTicket(type, form(idFor(titular, type)), true);
        await insertTicket(type, idFor(other, type).toUpperCase(), true);
      }
      expect(await standing(titular)).toEqual({ hasUnanswered: false, lastResponseAt: null });
    });
  });
});
