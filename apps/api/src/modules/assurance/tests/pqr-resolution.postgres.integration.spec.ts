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
  TicketRequesterType,
  TicketSource,
  TicketStatus,
  TicketType,
  UserRole,
} from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import type { AssuranceFieldServicePort } from '../ports/assurance-field-service.port';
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
 * MOD10 — un ticket PQR debe poder resolverse y cerrarse por la ruta de producción
 * (`transitionStatus`), con el registro PQR completado en la misma transacción.
 * Reales: PostgreSQL, `TicketsService`, `PqrService`, `SlaService` y `TimelineService`.
 * Dobles: CRM (el solicitante es interno, no hay titular) y la cola de campo (no se usa).
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const databaseName = process.env['DB_NAME'] ?? '';
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const schemaName = ephemeralSchemaName('tenant_assurance_pqr_');
const q = `"${schemaName}"`;
const tenantId = randomUUID();
const actorId = randomUUID();

if (dbAvailable && !allowedDatabaseName.test(databaseName)) {
  throw new Error(
    'Integración PQR: DB_NAME debe ser test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

describeWithDb('Assurance PQR — resolución por la ruta de producción en PostgreSQL real', () => {
  let dataSource: DataSource;
  let service: TicketsService;

  const actor: JwtPayload = {
    sub: actorId,
    email: 'pqr-it@example.invalid',
    role: UserRole.SUPPORT,
    tenantId,
    schemaName,
    jti: randomUUID(),
    type: 'tenant',
  };

  const inTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug: 'assurance-pqr-it' }, operation);

  async function createPqr(): Promise<string> {
    const ticket = await inTenant(() =>
      service.create(
        {
          type: TicketType.PQR,
          source: TicketSource.MANUAL,
          subject: 'PQR sintética de facturación',
          requesterType: TicketRequesterType.INTERNAL_USER,
        },
        actor,
      ),
    );
    return ticket.id;
  }

  async function pqrRecords(ticketId: string) {
    return (await dataSource.query(
      `SELECT deadline_type::text AS deadline_type, resolved_at, notes
         FROM ${q}.ticket_pqr_records WHERE ticket_id = $1 AND tenant_id = $2`,
      [ticketId, tenantId],
    )) as Array<{ deadline_type: string; resolved_at: Date | null; notes: string | null }>;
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
      extra: { max: 3, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [
        tenantId,
        'Assurance PQR sintética',
        `assurance-pqr-${tenantId.slice(0, 8)}`,
        schemaName,
        'assurance-pqr@example.invalid',
      ],
    );
    await dataSource.query(`CREATE SCHEMA ${q}`);
    const tenantDataSource = createTenantDataSource(
      dataSource,
      schemaName,
      `assurance-pqr-${schemaName}`,
    );
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    const crm = {
      assertWritableReferences: jest.fn().mockResolvedValue(undefined),
    } as unknown as CrmSubscriberReadPort;
    const fieldService = {
      requestFieldService: jest.fn().mockResolvedValue(undefined),
    } as unknown as AssuranceFieldServicePort;
    service = new TicketsService(
      dataSource,
      new SlaService(dataSource, {} as never),
      new PqrService(dataSource),
      new PqrCunService({ getPqrOperatorCode: async () => null } as never),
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

  it('crea la PQR con su registro de respuesta inicial abierto', async () => {
    const id = await createPqr();

    const records = await pqrRecords(id);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ deadline_type: 'INITIAL_RESPONSE', resolved_at: null });
  });

  it('resuelve la PQR con nota y completa su registro en la misma transacción', async () => {
    const id = await createPqr();
    await inTenant(() =>
      service.transitionStatus(id, { status: TicketStatus.IN_PROGRESS }, actor, 'ALL'),
    );

    const resolved = await inTenant(() =>
      service.transitionStatus(
        id,
        { status: TicketStatus.RESOLVED, notes: 'Se ajustó la factura y se informó al usuario' },
        actor,
        'ALL',
      ),
    );

    expect(resolved.status).toBe(TicketStatus.RESOLVED);
    const records = await pqrRecords(id);
    expect(records).toHaveLength(1);
    expect(records[0]!.resolved_at).toBeInstanceOf(Date);
    expect(records[0]!.notes).toBe('Se ajustó la factura y se informó al usuario');
  });

  it('al resolver solo completa el registro de respuesta inicial', async () => {
    const id = await createPqr();
    await dataSource.query(
      `INSERT INTO ${q}.ticket_pqr_records (ticket_id, tenant_id, deadline_type, deadline_at)
       VALUES ($1, $2, 'FINAL_RESOLUTION', now() + interval '15 days')`,
      [id, tenantId],
    );
    await inTenant(() =>
      service.transitionStatus(id, { status: TicketStatus.IN_PROGRESS }, actor, 'ALL'),
    );
    await inTenant(() =>
      service.transitionStatus(
        id,
        { status: TicketStatus.RESOLVED, notes: 'Respuesta dada' },
        actor,
        'ALL',
      ),
    );

    const records = await pqrRecords(id);
    const byType = Object.fromEntries(records.map((r) => [r.deadline_type, r.resolved_at]));
    expect(byType['INITIAL_RESPONSE']).toBeInstanceOf(Date);
    expect(byType['FINAL_RESOLUTION']).toBeNull();
  });

  it('cierra la PQR resuelta', async () => {
    const id = await createPqr();
    await inTenant(() =>
      service.transitionStatus(id, { status: TicketStatus.IN_PROGRESS }, actor, 'ALL'),
    );
    await inTenant(() =>
      service.transitionStatus(
        id,
        { status: TicketStatus.RESOLVED, notes: 'Respuesta dada' },
        actor,
        'ALL',
      ),
    );

    const closed = await inTenant(() =>
      service.transitionStatus(id, { status: TicketStatus.CLOSED }, actor, 'ALL'),
    );

    expect(closed.status).toBe(TicketStatus.CLOSED);
  });

  it('no deja a otro tenant tocar el registro PQR', async () => {
    const id = await createPqr();
    const otherTenant = randomUUID();

    await expect(
      TenantContext.run({ tenantId: otherTenant, schemaName, tenantSlug: 'otro' }, () =>
        service.transitionStatus(id, { status: TicketStatus.IN_PROGRESS }, actor, 'ALL'),
      ),
    ).rejects.toThrow(/no encontrado/u);
    expect((await pqrRecords(id))[0]!.resolved_at).toBeNull();
  });
});
