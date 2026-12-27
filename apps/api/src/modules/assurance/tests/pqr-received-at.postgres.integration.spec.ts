import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  resolveMigrationDbCredentials,
  SupportTicket,
  TenantContext,
  TicketPqrRecord,
  TicketSlaPolicy,
  TicketTimelineEvent,
} from '@iwana/db';
import {
  SlaBreachStatus,
  TicketRequesterType,
  TicketSource,
  TicketStatus,
  TicketTimelineEventType,
  TicketType,
  UserRole,
} from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import type { AssuranceFieldServicePort } from '../ports/assurance-field-service.port';
import { PqrCunService } from '../services/pqr-cun.service';
import { PqrService } from '../services/pqr.service';
import { AT_RISK_THRESHOLD_RATIO, SlaService } from '../services/sla.service';
import { TicketsService } from '../services/tickets.service';
import { TimelineService } from '../services/timeline.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

/**
 * MOD10 D-2 — fecha de presentación de la PQR y plazo visible (spec 2026-11-29 §3.2) contra
 * PostgreSQL real. Reales: PostgreSQL, `TicketsService`, `SlaService`, `PqrService`,
 * `PqrCunService` y `TimelineService`. Dobles: CRM, la cola de campo y el puerto del IO.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const databaseName = process.env['DB_NAME'] ?? '';
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const schemaName = ephemeralSchemaName('tenant_assurance_pqr_received_');
const q = `"${schemaName}"`;
const tenantId = randomUUID();
const actorId = randomUUID();
const DAY_MS = 86_400_000;
// El doble del puerto de la empresa responde sábado cerrado (spec §3.7).
const NO_SATURDAY = { saturdayIsBusinessDay: false };

if (dbAvailable && !allowedDatabaseName.test(databaseName)) {
  throw new Error(
    'Integración D-2: DB_NAME debe ser test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

describeWithDb('Assurance PQR — fecha de presentación en PostgreSQL real', () => {
  let dataSource: DataSource;
  let service: TicketsService;
  const sla = new SlaService({} as never, {} as never);

  const actor: JwtPayload = {
    sub: actorId,
    email: 'pqr-received-it@example.invalid',
    role: UserRole.SUPPORT,
    tenantId,
    schemaName,
    jti: randomUUID(),
    type: 'tenant',
  };
  const admin: JwtPayload = { ...actor, role: UserRole.ADMIN, jti: randomUUID() };

  const inTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug: 'assurance-pqr-received-it' }, operation);

  async function createPqr(
    extra: { pqrReceivedAt?: string; pqrReceivedAtReason?: string } = {},
  ): Promise<string> {
    const ticket = await inTenant(() =>
      service.create(
        {
          type: TicketType.PQR,
          source: TicketSource.MANUAL,
          subject: 'PQR sintética',
          requesterType: TicketRequesterType.INTERNAL_USER,
          ...extra,
        },
        actor,
      ),
    );
    return ticket.id;
  }

  async function deadlines(id: string): Promise<{ ticket: Date; record: Date }> {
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

  /** Presentación con el plazo en su último tramo, pero registrada hoy. */
  function receivedAtInRiskWindow(): string {
    const now = Date.now();
    for (let daysBack = 10; daysBack <= 30; daysBack += 1) {
      const receivedAt = new Date(now - daysBack * DAY_MS);
      const deadline = sla.calculatePqrDeadline(receivedAt, NO_SATURDAY).getTime();
      const remaining = deadline - now;
      if (
        remaining > 3_600_000 &&
        remaining <= (deadline - receivedAt.getTime()) * AT_RISK_THRESHOLD_RATIO * 0.9
      ) {
        return receivedAt.toISOString();
      }
    }
    throw new Error('Sin fecha de presentación en la ventana de riesgo.');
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
      entities: [SupportTicket, TicketPqrRecord, TicketTimelineEvent, TicketSlaPolicy],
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
        'Assurance fecha de presentación sintética',
        `assurance-pqr-received-${tenantId.slice(0, 8)}`,
        schemaName,
        'assurance-pqr-received@example.invalid',
      ],
    );
    await dataSource.query(`CREATE SCHEMA ${q}`);
    const tenantDataSource = createTenantDataSource(
      dataSource,
      schemaName,
      `assurance-pqr-received-${schemaName}`,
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
    service = new TicketsService(
      dataSource,
      new SlaService(dataSource, {} as never),
      new PqrService(dataSource),
      new PqrCunService({ getPqrOperatorCode: jest.fn().mockResolvedValue('0042') }),
      new TimelineService(dataSource),
      fieldService,
      crm,
      { isSaturdayBusinessDay: async () => false } as never,
      {} as never,
    );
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

  it('guarda la presentación aparte de la creación y copia el plazo legal al ticket', async () => {
    const receivedAt = new Date(Date.now() - 3 * DAY_MS).toISOString();
    const id = await createPqr({
      pqrReceivedAt: receivedAt,
      pqrReceivedAtReason: 'Radicado físico',
    });

    const [row] = (await dataSource.query(
      `SELECT pqr_received_at, created_at FROM ${q}.support_tickets WHERE id = $1`,
      [id],
    )) as Array<{ pqr_received_at: Date; created_at: Date }>;
    expect(row!.pqr_received_at.toISOString()).toBe(receivedAt);
    expect(row!.created_at.getTime()).toBeGreaterThan(row!.pqr_received_at.getTime());
    const { ticket, record } = await deadlines(id);
    expect(ticket).toEqual(sla.calculatePqrDeadline(new Date(receivedAt), NO_SATURDAY));
    expect(record).toEqual(ticket);
  });

  it('la bandeja marca vencida una PQR presentada hace más de 15 días hábiles aunque se registre hoy', async () => {
    const receivedAt = new Date(Date.now() - 30 * DAY_MS).toISOString();
    const id = await createPqr({
      pqrReceivedAt: receivedAt,
      pqrReceivedAtReason: 'Radicado físico tardío',
    });

    const page = await inTenant(() =>
      service.list(
        { type: TicketType.PQR, slaBreachStatus: SlaBreachStatus.RESOLUTION_BREACHED },
        actor,
        'ALL',
        undefined,
      ),
    );

    expect((page.data as Array<{ id: string }>).map((t) => t.id)).toContain(id);
  });

  it('la bandeja mide el riesgo desde la presentación, no desde el registro', async () => {
    const id = await createPqr({
      pqrReceivedAt: receivedAtInRiskWindow(),
      pqrReceivedAtReason: 'Radicado físico tardío',
    });

    const page = await inTenant(() =>
      service.list(
        { type: TicketType.PQR, slaBreachStatus: SlaBreachStatus.AT_RISK },
        actor,
        'ALL',
        undefined,
      ),
    );

    expect((page.data as Array<{ id: string }>).map((t) => t.id)).toContain(id);
  });

  it('la corrección mueve el plazo del ticket y del registro PQR y deja la justificación en el historial', async () => {
    const id = await createPqr();
    const previousDeadline = (await deadlines(id)).ticket;
    const receivedAt = new Date(Date.now() - 2 * DAY_MS).toISOString();

    await inTenant(() =>
      service.correctPqrReceivedAt(id, { receivedAt, reason: 'Fecha del radicado físico' }, admin),
    );

    const { ticket, record } = await deadlines(id);
    expect(ticket).toEqual(sla.calculatePqrDeadline(new Date(receivedAt), NO_SATURDAY));
    expect(record).toEqual(ticket);
    const events = (await dataSource.query(
      `SELECT payload FROM ${q}.ticket_timeline_events
        WHERE ticket_id = $1 AND event_type::text = $2
        ORDER BY occurred_at`,
      [id, TicketTimelineEventType.PQR_DEADLINE_SET],
    )) as Array<{ payload: Record<string, unknown> }>;
    expect(events.at(-1)?.payload).toMatchObject({
      receivedAt,
      reason: 'Fecha del radicado físico',
      previousReceivedAt: expect.any(String),
      previousDeadlineAt: previousDeadline.toISOString(),
    });
  });

  it('no corrige a una fecha posterior al registro', async () => {
    const id = await createPqr();
    const before = await deadlines(id);
    // «Ahora» ya no es futuro para el esquema, pero sí posterior al registro de la PQR.
    await new Promise((resolve) => setTimeout(resolve, 50));

    await expect(
      inTenant(() =>
        service.correctPqrReceivedAt(
          id,
          { receivedAt: new Date().toISOString(), reason: 'Fecha del radicado' },
          admin,
        ),
      ),
    ).rejects.toThrow('La fecha de presentación no puede ser posterior al registro.');
    expect(await deadlines(id)).toEqual(before);
  });

  it('no corrige a la misma fecha', async () => {
    const id = await createPqr({
      pqrReceivedAt: new Date(Date.now() - 2 * DAY_MS).toISOString(),
      pqrReceivedAtReason: 'Radicado físico tardío',
    });
    const [stored] = (await dataSource.query(
      `SELECT pqr_received_at AS received FROM ${q}.support_tickets WHERE id = $1`,
      [id],
    )) as Array<{ received: Date }>;
    const before = await deadlines(id);

    await expect(
      inTenant(() =>
        service.correctPqrReceivedAt(
          id,
          { receivedAt: stored!.received.toISOString(), reason: 'Mismo valor' },
          admin,
        ),
      ),
    ).rejects.toThrow('Es la fecha que ya tiene la PQR.');
    expect(await deadlines(id)).toEqual(before);
  });

  it('la corrección de una PQR resuelta mueve el plazo de su registro sin tocar su resolución', async () => {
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
    const resolvedAtOf = async () =>
      (
        (await dataSource.query(
          `SELECT resolved_at FROM ${q}.ticket_pqr_records
            WHERE ticket_id = $1 AND deadline_type::text = 'INITIAL_RESPONSE'`,
          [id],
        )) as Array<{ resolved_at: Date | null }>
      )[0]!.resolved_at;
    const resolvedBefore = await resolvedAtOf();
    expect(resolvedBefore).toBeInstanceOf(Date);
    const receivedAt = new Date(Date.now() - 4 * DAY_MS).toISOString();

    await inTenant(() =>
      service.correctPqrReceivedAt(id, { receivedAt, reason: 'Fecha del radicado físico' }, admin),
    );

    const { ticket, record } = await deadlines(id);
    expect(ticket).toEqual(sla.calculatePqrDeadline(new Date(receivedAt), NO_SATURDAY));
    expect(record).toEqual(ticket);
    expect(await resolvedAtOf()).toEqual(resolvedBefore);
  });

  it('otro tenant no corrige la fecha', async () => {
    const id = await createPqr();
    const before = await deadlines(id);

    await expect(
      TenantContext.run({ tenantId: randomUUID(), schemaName, tenantSlug: 'otro' }, () =>
        service.correctPqrReceivedAt(
          id,
          { receivedAt: new Date(Date.now() - DAY_MS).toISOString(), reason: 'Intento ajeno' },
          admin,
        ),
      ),
    ).rejects.toThrow(/no encontrado/u);
    expect(await deadlines(id)).toEqual(before);
  });
});
