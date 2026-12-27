import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  OrganizationCompanyBusinessHours,
  resolveMigrationDbCredentials,
  SupportTicket,
  TenantContext,
  TicketPqrRecord,
  TicketSlaPolicy,
  TicketTimelineEvent,
} from '@iwana/db';
import {
  TicketRequesterType,
  TicketSource,
  TicketStatus,
  TicketTimelineEventType,
  TicketType,
  UserRole,
} from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import { PqrBusinessDaysReadAdapter } from '../../organization/ports/pqr-business-days-read.adapter';
import { PqrBusinessDaysListener } from '../listeners/pqr-business-days.listener';
import type { AssuranceFieldServicePort } from '../ports/assurance-field-service.port';
import { PqrCunService } from '../services/pqr-cun.service';
import { PqrDeadlineShortenService } from '../services/pqr-deadline-shorten.service';
import { PqrService } from '../services/pqr.service';
import { SlaService } from '../services/sla.service';
import { TicketsService } from '../services/tickets.service';
import { TimelineService } from '../services/timeline.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

/**
 * MOD10 D-5 — el sábado hábil sale del horario de la empresa y, al cambiar, las PQR abiertas se
 * quedan con el menor plazo (spec 2026-11-29 §3.7) contra PostgreSQL real. Reales: PostgreSQL,
 * el adaptador de `organization`, el listener, `TicketsService`, `SlaService`, `PqrService` y
 * `TimelineService`. Dobles: CRM, la cola de campo y el puerto del IO.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const databaseName = process.env['DB_NAME'] ?? '';
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const schemaName = ephemeralSchemaName('tenant_assurance_pqr_business_days_');
const q = `"${schemaName}"`;
const tenantId = randomUUID();
const actorId = randomUUID();

if (dbAvailable && !allowedDatabaseName.test(databaseName)) {
  throw new Error(
    'Integración D-5: DB_NAME debe ser test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

describeWithDb(
  'Assurance PQR — sábado hábil según el horario de la empresa en PostgreSQL real',
  () => {
    let dataSource: DataSource;
    let service: TicketsService;
    let listener: PqrBusinessDaysListener;
    let racingService: TicketsService;
    let deadlineShorten: PqrDeadlineShortenService;

    const actor: JwtPayload = {
      sub: actorId,
      email: 'pqr-business-days-it@example.invalid',
      role: UserRole.SUPPORT,
      tenantId,
      schemaName,
      jti: randomUUID(),
      type: 'tenant',
    };

    const inTenant = <T>(operation: () => Promise<T>): Promise<T> =>
      TenantContext.run(
        { tenantId, schemaName, tenantSlug: 'assurance-pqr-business-days-it' },
        operation,
      );

    // Presentación fija en el pasado: el plazo esperado no depende del día en que corre la prueba.
    const fixedReceived = {
      pqrReceivedAt: '2026-11-27T15:00:00Z',
      pqrReceivedAtReason: 'Presentación fija de la prueba',
    };
    // Viernes 27-nov-2026, 15 días hábiles contados a mano (festivo: 8-dic). Sin sábado, el día 15
    // es el lunes 21-dic; con sábado, el miércoles 16-dic. Fin del día en Bogotá = 04:59:59.999Z.
    const FIXED_DEADLINE_WITHOUT_SATURDAY = new Date('2026-12-22T04:59:59.999Z');
    const FIXED_DEADLINE_WITH_SATURDAY = new Date('2026-12-17T04:59:59.999Z');

    async function createPqr(
      overrides: { pqrReceivedAt?: string; pqrReceivedAtReason?: string } = {},
    ): Promise<string> {
      const ticket = await inTenant(() =>
        service.create(
          {
            type: TicketType.PQR,
            source: TicketSource.MANUAL,
            subject: 'PQR sintética',
            requesterType: TicketRequesterType.INTERNAL_USER,
            ...overrides,
          },
          actor,
        ),
      );
      return ticket.id;
    }

    async function createResolvedPqr(): Promise<string> {
      const id = await createPqr();
      await inTenant(() =>
        service.transitionStatus(id, { status: TicketStatus.IN_PROGRESS }, actor, 'ALL'),
      );
      await inTenant(() =>
        service.transitionStatus(
          id,
          { status: TicketStatus.RESOLVED, notes: 'Respuesta dada al usuario' },
          actor,
          'ALL',
        ),
      );
      return id;
    }

    async function deadlineOf(id: string): Promise<{ ticket: Date; record: Date }> {
      const rows = (await dataSource.query(
        `SELECT st.sla_resolve_by_at AS ticket, p.deadline_at AS record
         FROM ${q}.support_tickets st
         JOIN ${q}.ticket_pqr_records p
           ON p.ticket_id = st.id AND p.deadline_type::text = 'INITIAL_RESPONSE'
        WHERE st.id = $1`,
        [id],
      )) as Array<{ ticket: Date; record: Date }>;
      return rows[0]!;
    }

    async function timelineTypes(id: string): Promise<string[]> {
      const rows = (await dataSource.query(
        `SELECT event_type::text AS type FROM ${q}.ticket_timeline_events WHERE ticket_id = $1`,
        [id],
      )) as Array<{ type: string }>;
      return rows.map((row) => row.type);
    }

    async function setSaturday(hours: {
      isOpen: boolean;
      opensAt: string | null;
      closesAt: string | null;
    }): Promise<void> {
      await dataSource.query(
        `INSERT INTO ${q}.organization_company_business_hours
         (tenant_id, weekday, is_open, opens_at, closes_at)
       VALUES ($1, 'SATURDAY', $2, $3, $4)
       ON CONFLICT (tenant_id, weekday)
       DO UPDATE SET is_open = EXCLUDED.is_open, opens_at = EXCLUDED.opens_at,
                     closes_at = EXCLUDED.closes_at`,
        [tenantId, hours.isOpen, hours.opensAt, hours.closesAt],
      );
    }

    const saturdayOpen = { isOpen: true, opensAt: '08:00', closesAt: '12:00' };
    const saturdayClosed = { isOpen: false, opensAt: null, closesAt: null };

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
          OrganizationCompanyBusinessHours,
        ],
        migrations: [],
        synchronize: false,
        logging: false,
        extra: { max: 4, min: 1, connectionTimeoutMillis: 5_000 },
      });
      await dataSource.initialize();
      await dataSource.query(
        `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
        [
          tenantId,
          'Assurance días hábiles sintética',
          `assurance-pqr-business-days-${tenantId.slice(0, 8)}`,
          schemaName,
          'assurance-pqr-business-days@example.invalid',
        ],
      );
      await dataSource.query(`CREATE SCHEMA ${q}`);
      const tenantDataSource = createTenantDataSource(
        dataSource,
        schemaName,
        `assurance-pqr-business-days-${schemaName}`,
      );
      await tenantDataSource.initialize();
      try {
        await applyTenantMigrationsInOrder(tenantDataSource);
      } finally {
        await tenantDataSource.destroy();
      }

      const crm = {
        assertWritableReferences: jest.fn().mockResolvedValue(undefined),
        listContractIds: jest.fn().mockResolvedValue([]),
        findExpedienteId: jest.fn().mockResolvedValue(null),
        resolveTicketParties: jest.fn().mockResolvedValue(new Map()),
        findTicketRequesterIdsByName: jest.fn().mockResolvedValue([]),
      } as unknown as CrmSubscriberReadPort;
      const fieldService = {
        requestFieldService: jest.fn().mockResolvedValue(undefined),
      } as unknown as AssuranceFieldServicePort;
      const businessDays = new PqrBusinessDaysReadAdapter(dataSource);
      const sla = new SlaService(dataSource, {} as never);
      const pqr = new PqrService(dataSource);
      const timeline = new TimelineService(dataSource);
      deadlineShorten = new PqrDeadlineShortenService(dataSource, sla, pqr, timeline);
      racingService = new TicketsService(
        dataSource,
        sla,
        pqr,
        new PqrCunService({ getPqrOperatorCode: jest.fn().mockResolvedValue('0042') }),
        timeline,
        fieldService,
        crm,
        // Lee «cerrado» antes de guardar y el horario real después: el sábado se abrió en medio.
        {
          isSaturdayBusinessDay: jest
            .fn()
            .mockResolvedValueOnce(false)
            .mockImplementation((input: { tenantId: string; schemaName: string }) =>
              businessDays.isSaturdayBusinessDay(input),
            ),
        },
        deadlineShorten,
      );
      service = new TicketsService(
        dataSource,
        sla,
        pqr,
        new PqrCunService({ getPqrOperatorCode: jest.fn().mockResolvedValue('0042') }),
        timeline,
        fieldService,
        crm,
        businessDays,
        deadlineShorten,
      );
      listener = new PqrBusinessDaysListener(dataSource, businessDays, deadlineShorten);
    }, 180_000);

    beforeEach(async () => {
      await setSaturday(saturdayClosed);
    });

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

    it('abrir los sábados adelanta el plazo de las PQR abiertas y deja evento en el historial', async () => {
      const id = await createPqr();
      const before = await deadlineOf(id);
      const eventsBefore = (await timelineTypes(id)).length;

      await setSaturday(saturdayOpen);
      await listener.onSaturdayChanged({ tenantId, schemaName });

      const after = await deadlineOf(id);
      expect(after.ticket.getTime()).toBeLessThan(before.ticket.getTime());
      expect(after.record).toEqual(after.ticket);
      const types = await timelineTypes(id);
      expect(types).toHaveLength(eventsBefore + 1);
      expect(types).toContain(TicketTimelineEventType.PQR_DEADLINE_SET);
    });

    it('con el sábado abierto, la PQR nueva nace con el plazo corto', async () => {
      const closedId = await createPqr();
      await setSaturday(saturdayOpen);
      const openId = await createPqr();

      expect((await deadlineOf(openId)).ticket.getTime()).toBeLessThan(
        (await deadlineOf(closedId)).ticket.getTime(),
      );
    });

    it('una PQR guardada mientras se abre el sábado queda con el plazo corto', async () => {
      const reference = await createPqr(fixedReceived);
      await setSaturday(saturdayOpen);
      const shortReference = await createPqr(fixedReceived);
      await setSaturday(saturdayClosed);

      await setSaturday(saturdayOpen);
      const racing = await inTenant(() =>
        racingService.create(
          {
            type: TicketType.PQR,
            source: TicketSource.MANUAL,
            subject: 'PQR sintética',
            requesterType: TicketRequesterType.INTERNAL_USER,
            ...fixedReceived,
          },
          actor,
        ),
      );

      const stored = await deadlineOf(racing.id);
      expect((await deadlineOf(reference)).ticket).toEqual(FIXED_DEADLINE_WITHOUT_SATURDAY);
      expect((await deadlineOf(shortReference)).ticket).toEqual(FIXED_DEADLINE_WITH_SATURDAY);
      expect(stored.ticket).toEqual(FIXED_DEADLINE_WITH_SATURDAY);
      expect(stored.record).toEqual(stored.ticket);
      expect(racing.slaResolveByAt).toEqual(stored.ticket);
      expect(await timelineTypes(racing.id)).toContain(TicketTimelineEventType.PQR_DEADLINE_SET);
    });

    it('cerrar los sábados no alarga un plazo en curso', async () => {
      await setSaturday(saturdayOpen);
      const id = await createPqr();
      const before = await deadlineOf(id);

      await setSaturday(saturdayClosed);
      await listener.onSaturdayChanged({ tenantId, schemaName });

      expect(await deadlineOf(id)).toEqual(before);
    });

    it('no toca PQR resueltas ni cerradas', async () => {
      const resolvedId = await createResolvedPqr();
      const closedId = await createResolvedPqr();
      await inTenant(() =>
        service.transitionStatus(closedId, { status: TicketStatus.CLOSED }, actor, 'ALL'),
      );
      const resolvedBefore = await deadlineOf(resolvedId);
      const closedBefore = await deadlineOf(closedId);

      await setSaturday(saturdayOpen);
      await listener.onSaturdayChanged({ tenantId, schemaName });

      expect(await deadlineOf(resolvedId)).toEqual(resolvedBefore);
      expect(await deadlineOf(closedId)).toEqual(closedBefore);
    });
  },
);
