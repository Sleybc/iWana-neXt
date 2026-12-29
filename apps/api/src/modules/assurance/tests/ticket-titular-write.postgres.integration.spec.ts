import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  resolveMigrationDbCredentials,
  SupportTicket,
  TenantContext,
  TicketComment,
  TicketPqrRecord,
  TicketSlaPolicy,
  TicketTimelineEvent,
} from '@iwana/db';
import {
  TicketRequesterType,
  TicketStatus,
  TicketSubjectType,
  TicketType,
  UserRole,
} from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import { assertTitularWritable } from '../../crm/subscribers/guards/assert-titular-writable';
import { CommentsService } from '../services/comments.service';
import { PqrService } from '../services/pqr.service';
import { PqrCunService } from '../services/pqr-cun.service';
import { SlaService } from '../services/sla.service';
import { TicketsService } from '../services/tickets.service';
import { TimelineService } from '../services/timeline.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

/**
 * Escrituras sobre un ticket y titular anonimizado, con el guard real del CRM: `update` valida el
 * titular anterior y el nuevo, aunque la referencia venga sin normalizar; comentar, cambiar de
 * estado y asignar siguen como antes. PostgreSQL real, schema efímero, sin datos personales.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const databaseName = process.env['DB_NAME'] ?? '';
if (dbAvailable && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(databaseName)) {
  throw new Error('Escritura de ticket: DB_NAME debe ser test o iwana_it_*.');
}

const schemaName = ephemeralSchemaName('tenant_ticket_titular_');
const q = `"${schemaName}"`;
const tenantId = randomUUID();
const actorId = randomUUID();
const ids = {
  liveSubscriber: randomUUID(),
  otherLiveSubscriber: randomUUID(),
  anonSubscriber: randomUUID(),
  liveExpediente: randomUUID(),
  anonExpediente: randomUUID(),
};
const CONFLICT = { response: { code: 'PRIVACY_TITULAR_ANONYMIZED' } };

describeWithDb('Tickets — escrituras y titular anonimizado (PostgreSQL real)', () => {
  let dataSource: DataSource;
  let tickets: TicketsService;
  let comments: CommentsService;
  let counter = 0;

  const actor: JwtPayload = {
    sub: actorId,
    email: 'ticket-titular-it@example.invalid',
    role: UserRole.SUPPORT,
    tenantId,
    schemaName,
    jti: randomUUID(),
    type: 'tenant',
  };
  const inTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug: 'ticket-titular-it' }, operation);

  async function insertTicket(row: {
    requester?: { type: string; id: string | null };
    subject?: { type: TicketSubjectType; id: string };
    type?: string;
    status?: TicketStatus;
  }): Promise<string> {
    const id = randomUUID();
    counter += 1;
    await dataSource.query(
      `INSERT INTO ${q}.support_tickets (
         id, tenant_id, ticket_number, type, subject, requester_type, requester_ref_id,
         subject_type, subject_ref_id, created_by_user_id, status
       ) VALUES ($1, $2, $3, $4, 'Asunto sintético', $5, $6, $7, $8, $9, $10)`,
      [
        id,
        tenantId,
        `TK-20261217-${String(counter).padStart(3, '0')}`,
        row.type ?? 'CUSTOMER_INCIDENT',
        row.requester?.type ?? 'EXTERNAL',
        row.requester?.id ?? null,
        row.subject?.type ?? null,
        row.subject?.id ?? null,
        actorId,
        row.status ?? 'OPEN',
      ],
    );
    return id;
  }

  const stored = async (ticketId: string) =>
    (
      (await dataSource.query(
        `SELECT requester_ref_id, subject_type::text AS subject_type, subject_ref_id, subject,
                assigned_user_id, status::text AS status
           FROM ${q}.support_tickets WHERE id = $1`,
        [ticketId],
      )) as Array<Record<string, string | null>>
    )[0]!;

  const subscriberTicket = (refId: string, extra: Parameters<typeof insertTicket>[0] = {}) =>
    insertTicket({ requester: { type: 'SUBSCRIBER', id: refId }, ...extra });

  async function insertSubscriber(id: string, anonymized: boolean): Promise<void> {
    await dataSource.query(
      `INSERT INTO ${q}.subscribers (
         id, tenant_id, person_type, customer_segment, document_type, document_number_encrypted,
         first_name, last_name, stratum, vat_treatment, tax_regime, address, created_by, status,
         vat_responsibility, rut_responsibilities, activated_at, anonymized_at, anonymized_request_id
       ) VALUES ($1, $2, 'NATURAL', 'RESIDENTIAL', 'CC', $3, 'Titular', 'Sintético', 2,
         'EXCLUDED', 'SIMPLIFIED', 'Dirección sintética', $4, 'ACTIVE', 'RESPONSABLE',
         ARRAY['O-13']::text[], now(), $5, $6)`,
      [
        id,
        tenantId,
        anonymized ? null : 'cifrado-sintetico',
        actorId,
        anonymized ? new Date() : null,
        anonymized ? randomUUID() : null,
      ],
    );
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
      entities: [
        SupportTicket,
        TicketPqrRecord,
        TicketTimelineEvent,
        TicketSlaPolicy,
        TicketComment,
      ],
      migrations: [],
      synchronize: false,
      logging: false,
      extra: { max: 3, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Escritura de ticket sintética', $2, $3, 'ACTIVE', 'ticket-titular@example.invalid')`,
      [tenantId, `ticket-titular-${tenantId.slice(0, 8)}`, schemaName],
    );
    await dataSource.query(`CREATE SCHEMA ${q}`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, 'ticket-titular');
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    await insertSubscriber(ids.liveSubscriber, false);
    await insertSubscriber(ids.otherLiveSubscriber, false);
    await insertSubscriber(ids.anonSubscriber, true);
    await dataSource.query(
      `INSERT INTO ${q}.expediente_records (id, tenant_id, full_name, created_by, anonymized_at, anonymized_request_id)
       VALUES ($1, $3, 'Prospecto Sintético Vivo', $4, NULL, NULL),
              ($2, $3, 'Prospecto Sintético Suprimido', $4, now(), $5)`,
      [ids.liveExpediente, ids.anonExpediente, tenantId, actorId, randomUUID()],
    );

    // CRM real solo en el guard de escritura: el resto del puerto no interviene en estas rutas.
    const crm = {
      assertWritableReferences: (...args: Parameters<typeof assertTitularWritable>) =>
        assertTitularWritable(...args),
    } as unknown as CrmSubscriberReadPort;
    const timeline = new TimelineService(dataSource);
    tickets = new TicketsService(
      dataSource,
      new SlaService(dataSource, {} as never),
      new PqrService(dataSource),
      new PqrCunService({ getPqrOperatorCode: async () => null } as never),
      timeline,
      { requestFieldService: jest.fn() } as never,
      crm,
      { isSaturdayBusinessDay: async () => false } as never,
      {} as never,
    );
    comments = new CommentsService(dataSource, timeline, crm);
  }, 180_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      try {
        await dataSource.query(`DROP SCHEMA IF EXISTS ${q} CASCADE`);
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      } finally {
        await dataSource.destroy();
      }
    }
  });

  describe('update: valida el titular anterior y el nuevo', () => {
    it.each([
      ['canónico', (id: string) => id],
      ['en mayúsculas', (id: string) => id.toUpperCase()],
      ['con espacios', (id: string) => ` ${id} `],
      ['sin guiones', (id: string) => id.replaceAll('-', '')],
    ])('no deja enlazar un solicitante anonimizado (%s) y no escribe', async (_name, form) => {
      const ticketId = await subscriberTicket(ids.liveSubscriber);

      await expect(
        inTenant(() =>
          tickets.update(ticketId, { requesterRefId: form(ids.anonSubscriber) }, actor, 'ALL'),
        ),
      ).rejects.toMatchObject(CONFLICT);

      expect(await stored(ticketId)).toMatchObject({ requester_ref_id: ids.liveSubscriber });
    });

    it('no deja enlazar un expediente anonimizado como asunto de un ticket sin titular', async () => {
      const ticketId = await insertTicket({});

      await expect(
        inTenant(() =>
          tickets.update(
            ticketId,
            {
              subjectType: TicketSubjectType.EXPEDIENTE,
              subjectRefId: ` ${ids.anonExpediente.toUpperCase()}`,
            },
            actor,
            'ALL',
          ),
        ),
      ).rejects.toMatchObject(CONFLICT);

      expect(await stored(ticketId)).toMatchObject({ subject_type: null, subject_ref_id: null });
    });

    it('cambiar solo el tipo del asunto hacia el de una referencia anonimizada se rechaza', async () => {
      // Servicio no es un titular CRM: el ticket no tiene referencias que validar hoy.
      const ticketId = await insertTicket({
        subject: { type: TicketSubjectType.SERVICE, id: ids.anonExpediente },
      });

      await expect(
        inTenant(() =>
          tickets.update(ticketId, { subjectType: TicketSubjectType.EXPEDIENTE }, actor, 'ALL'),
        ),
      ).rejects.toMatchObject(CONFLICT);
      expect(await stored(ticketId)).toMatchObject({ subject_type: 'SERVICE' });
    });

    it('cambiar tipo y referencia del asunto a un suscriptor anonimizado se rechaza', async () => {
      const ticketId = await insertTicket({
        subject: { type: TicketSubjectType.EXPEDIENTE, id: ids.liveExpediente },
      });

      await expect(
        inTenant(() =>
          tickets.update(
            ticketId,
            { subjectType: TicketSubjectType.SUBSCRIBER, subjectRefId: ids.anonSubscriber },
            actor,
            'ALL',
          ),
        ),
      ).rejects.toMatchObject(CONFLICT);
      expect(await stored(ticketId)).toMatchObject({ subject_type: 'EXPEDIENTE' });
    });

    it('el titular anterior sigue validado: no se puede reenlazar a uno visible', async () => {
      const ticketId = await subscriberTicket(ids.anonSubscriber);

      await expect(
        inTenant(() =>
          tickets.update(ticketId, { requesterRefId: ids.liveSubscriber }, actor, 'ALL'),
        ),
      ).rejects.toMatchObject(CONFLICT);
      expect(await stored(ticketId)).toMatchObject({ requester_ref_id: ids.anonSubscriber });
    });

    it('enlazar a otro titular no anonimizado, con su id en mayúsculas, se permite', async () => {
      const ticketId = await subscriberTicket(ids.liveSubscriber);

      await inTenant(() =>
        tickets.update(
          ticketId,
          {
            requesterRefId: ids.otherLiveSubscriber.toUpperCase(),
            subjectType: TicketSubjectType.EXPEDIENTE,
            subjectRefId: ids.liveExpediente,
          },
          actor,
          'ALL',
        ),
      );

      expect(await stored(ticketId)).toMatchObject({
        requester_ref_id: ids.otherLiveSubscriber,
        subject_ref_id: ids.liveExpediente,
      });
    });

    it('cambiar solo el asunto de un ticket con titular visible se permite', async () => {
      const ticketId = await subscriberTicket(ids.liveSubscriber);
      await inTenant(() => tickets.update(ticketId, { subject: 'Asunto nuevo' }, actor, 'ALL'));
      expect(await stored(ticketId)).toMatchObject({ subject: 'Asunto nuevo' });
    });

    it('limpiar la referencia del asunto de un ticket visible se permite', async () => {
      const ticketId = await insertTicket({
        subject: { type: TicketSubjectType.EXPEDIENTE, id: ids.liveExpediente },
      });
      await inTenant(() =>
        tickets.update(ticketId, { subjectType: null, subjectRefId: null }, actor, 'ALL'),
      );
      expect(await stored(ticketId)).toMatchObject({ subject_type: null, subject_ref_id: null });
    });
  });

  describe('la referencia a un titular se guarda normalizada', () => {
    const forms: Array<[string, (id: string) => string]> = [
      ['en mayúsculas', (id) => id.toUpperCase()],
      ['con espacios', (id) => ` ${id} `],
      ['sin guiones', (id) => id.replaceAll('-', '')],
    ];
    const create = (input: Partial<Parameters<TicketsService['create']>[0]>) =>
      inTenant(() =>
        tickets.create(
          {
            type: TicketType.CUSTOMER_INCIDENT,
            subject: 'Asunto sintético',
            requesterType: TicketRequesterType.SUBSCRIBER,
            ...input,
          } as Parameters<TicketsService['create']>[0],
          actor,
        ),
      );

    it.each(forms)('al crear (%s)', async (_name, form) => {
      const ticket = await create({
        requesterRefId: form(ids.liveSubscriber),
        subjectType: TicketSubjectType.EXPEDIENTE,
        subjectRefId: form(ids.liveExpediente),
      });
      expect(await stored(ticket.id)).toMatchObject({
        requester_ref_id: ids.liveSubscriber,
        subject_ref_id: ids.liveExpediente,
      });
    });

    it.each(forms)('al editar (%s)', async (_name, form) => {
      const ticketId = await subscriberTicket(ids.liveSubscriber);
      await inTenant(() =>
        tickets.update(
          ticketId,
          {
            requesterRefId: form(ids.otherLiveSubscriber),
            subjectType: TicketSubjectType.EXPEDIENTE,
            subjectRefId: form(ids.liveExpediente),
          },
          actor,
          'ALL',
        ),
      );
      expect(await stored(ticketId)).toMatchObject({
        requester_ref_id: ids.otherLiveSubscriber,
        subject_ref_id: ids.liveExpediente,
      });
    });

    it('al cambiar solo el tipo del asunto', async () => {
      const ticketId = await insertTicket({
        subject: { type: TicketSubjectType.GENERAL, id: ids.liveExpediente.toUpperCase() },
      });
      await inTenant(() =>
        tickets.update(ticketId, { subjectType: TicketSubjectType.EXPEDIENTE }, actor, 'ALL'),
      );
      expect(await stored(ticketId)).toMatchObject({ subject_ref_id: ids.liveExpediente });
    });

    it('un texto que no es un id, o de un tipo que no es titular, se guarda igual', async () => {
      const free = await create({
        requesterRefId: ' Cliente 001 ',
        subjectType: TicketSubjectType.SERVICE,
        subjectRefId: ids.liveExpediente.toUpperCase(),
      });
      expect(await stored(free.id)).toMatchObject({
        requester_ref_id: ' Cliente 001 ',
        subject_ref_id: ids.liveExpediente.toUpperCase(),
      });
      const ticketId = await subscriberTicket(ids.liveSubscriber);
      await inTenant(() =>
        tickets.update(ticketId, { requesterRefId: ' Cliente 002 ' }, actor, 'ALL'),
      );
      expect(await stored(ticketId)).toMatchObject({ requester_ref_id: ' Cliente 002 ' });
    });

    it('el ticket de instalación se guarda normalizado y no se duplica por la forma del id', async () => {
      const open = (expedienteId: string) =>
        inTenant(() =>
          tickets.findOrCreateInstallationTicket(
            { expedienteId, expedienteFullName: 'Prospecto Sintético Vivo' },
            actorId,
          ),
        );
      const first = await open(ids.liveExpediente.toUpperCase());
      expect(first.created).toBe(true);
      expect(await stored(first.ticket.id)).toMatchObject({ subject_ref_id: ids.liveExpediente });
      const second = await open(ids.liveExpediente);
      expect(second).toMatchObject({ created: false, ticket: { id: first.ticket.id } });
    });
  });

  describe('asignar: no cambia de conducta', () => {
    it('asigna un ticket de titular no anonimizado con su id en mayúsculas', async () => {
      const ticketId = await subscriberTicket(ids.liveSubscriber.toUpperCase());
      await inTenant(() => tickets.assign(ticketId, { assignedUserId: actorId }, actor));
      expect(await stored(ticketId)).toMatchObject({ assigned_user_id: actorId });
    });

    it('un ticket de titular anonimizado sigue sin poder asignarse (409, como antes)', async () => {
      const ticketId = await subscriberTicket(ids.anonSubscriber);
      await expect(
        inTenant(() => tickets.assign(ticketId, { assignedUserId: actorId }, actor)),
      ).rejects.toMatchObject(CONFLICT);
      expect(await stored(ticketId)).toMatchObject({ assigned_user_id: null });
    });
  });

  describe('comentar, responder y cambiar de estado', () => {
    it('comenta una PQR de titular no anonimizado con su id en mayúsculas', async () => {
      const ticketId = await subscriberTicket(ids.liveSubscriber.toUpperCase(), { type: 'PQR' });
      const comment = await inTenant(() =>
        comments.addComment(
          ticketId,
          { body: 'Respuesta sintética', isInternal: false } as never,
          actor,
          'ALL',
        ),
      );
      expect(comment.ticketId).toBe(ticketId);
    });

    it('comentar sobre un titular anonimizado, con su id en mayúsculas o sin guiones, da 409', async () => {
      for (const form of [
        ids.anonSubscriber.toUpperCase(),
        ids.anonSubscriber.replaceAll('-', ''),
      ]) {
        const ticketId = await subscriberTicket(form, { type: 'PQR' });
        await expect(
          inTenant(() =>
            comments.addComment(
              ticketId,
              { body: 'Texto tardío', isInternal: false } as never,
              actor,
              'ALL',
            ),
          ),
        ).rejects.toMatchObject(CONFLICT);
      }
    });

    it('D-BT-7: cambia de estado un ticket con titular suprimido', async () => {
      const ticketId = await subscriberTicket(ids.anonSubscriber, {
        status: TicketStatus.IN_PROGRESS,
      });
      const resolved = await inTenant(() =>
        tickets.transitionStatus(
          ticketId,
          { status: TicketStatus.RESOLVED, notes: 'Servicio restablecido' },
          actor,
          'ALL',
        ),
      );
      expect(resolved.status).toBe(TicketStatus.RESOLVED);
      await inTenant(() =>
        tickets.transitionStatus(ticketId, { status: TicketStatus.CLOSED }, actor, 'ALL'),
      );
      expect(await stored(ticketId)).toMatchObject({ status: 'CLOSED' });
    });
  });
});
