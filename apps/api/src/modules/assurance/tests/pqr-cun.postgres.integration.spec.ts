import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  resolveMigrationDbCredentials,
  runInTenantSchema,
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
import { PqrOperatorCodeListener } from '../listeners/pqr-operator-code.listener';
import type { AssuranceFieldServicePort } from '../ports/assurance-field-service.port';
import { PqrCunService } from '../services/pqr-cun.service';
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
 * MOD10 D-6 — CUN de la PQR (spec 2026-11-29 §3.1) contra PostgreSQL real.
 * Reales: PostgreSQL, `TicketsService`, `PqrCunService`, el oyente del IO, `PqrService`,
 * `SlaService` y `TimelineService`. Dobles: CRM, la cola de campo y el puerto del IO.
 *
 * La concurrencia y la reversión se prueban sobre `reserve` en transacciones propias: la
 * creación concurrente de tickets choca antes en `generateTicketNumber` (conteo por día), que
 * no es parte de este encargo. Usan un año fijo para no compartir contador con `create`.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const databaseName = process.env['DB_NAME'] ?? '';
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const schemaName = ephemeralSchemaName('tenant_assurance_cun_');
const q = `"${schemaName}"`;
const tenantId = randomUUID();
const otherTenantId = randomUUID();
const actorId = randomUUID();
const FIXED_RADICADA_AT = new Date('2024-06-03T15:00:00Z');

if (dbAvailable && !allowedDatabaseName.test(databaseName)) {
  throw new Error(
    'Integración CUN: DB_NAME debe ser test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

describeWithDb('Assurance PQR — CUN en PostgreSQL real', () => {
  let dataSource: DataSource;
  let service: TicketsService;
  let pqrCunService: PqrCunService;
  let listener: PqrOperatorCodeListener;
  const settings = { getPqrOperatorCode: jest.fn<Promise<string | null>, [string]>() };

  const actor: JwtPayload = {
    sub: actorId,
    email: 'cun-it@example.invalid',
    role: UserRole.SUPPORT,
    tenantId,
    schemaName,
    jti: randomUUID(),
    type: 'tenant',
  };

  const inTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug: 'assurance-cun-it' }, operation);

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

  /** Inserta un ticket PQR mínimo y reserva su CUN en la misma transacción. */
  async function reserveInOwnTransaction(
    forTenant: string,
    fail = false,
  ): Promise<{ id: string; seq: number }> {
    // El IO se lee antes de abrir la transacción, como hace TicketsService.create.
    const operatorCode = await pqrCunService.operatorCode(forTenant);
    return runInTenantSchema(dataSource, schemaName, async (qr) => {
      const rows = (await qr.manager.query(
        `INSERT INTO support_tickets
           (tenant_id, ticket_number, type, subject, requester_type, created_by_user_id)
         VALUES ($1, $2, 'PQR', 'PQR ficticia', 'INTERNAL_USER', $3)
         RETURNING id::text AS id`,
        [forTenant, `TK-CUN-${randomUUID().slice(0, 8)}`, actorId],
      )) as Array<{ id: string }>;
      const id = rows[0]!.id;
      const reserved = await pqrCunService.reserve(
        qr.manager,
        forTenant,
        id,
        FIXED_RADICADA_AT,
        operatorCode,
      );
      if (fail) throw new Error('fallo sintético después de reservar');
      return { id, seq: reserved.seq };
    });
  }

  async function cunOf(id: string): Promise<{ pqr_cun: string | null; seq: number | null }> {
    const rows = (await dataSource.query(
      `SELECT pqr_cun, pqr_cun_seq::int AS seq FROM ${q}.support_tickets WHERE id = $1`,
      [id],
    )) as Array<{ pqr_cun: string | null; seq: number | null }>;
    return rows[0]!;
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
        'Assurance CUN sintética',
        `assurance-cun-${tenantId.slice(0, 8)}`,
        schemaName,
        'assurance-cun@example.invalid',
      ],
    );
    await dataSource.query(`CREATE SCHEMA ${q}`);
    const tenantDataSource = createTenantDataSource(
      dataSource,
      schemaName,
      `assurance-cun-${schemaName}`,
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
    pqrCunService = new PqrCunService(settings);
    listener = new PqrOperatorCodeListener(dataSource, pqrCunService);
    service = new TicketsService(
      dataSource,
      new SlaService(dataSource, {} as never),
      new PqrService(dataSource),
      pqrCunService,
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

  beforeEach(() => {
    settings.getPqrOperatorCode.mockReset();
  });

  it('diez reservas simultáneas reciben consecutivos 1..10 sin huecos ni repetidos', async () => {
    settings.getPqrOperatorCode.mockResolvedValue('0042');

    const reserved = await Promise.all(
      Array.from({ length: 10 }, () => reserveInOwnTransaction(tenantId)),
    );

    expect(reserved.map((r) => r.seq).sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    for (const { id, seq } of reserved) {
      expect((await cunOf(id)).pqr_cun).toBe(`004224${String(seq).padStart(10, '0')}`);
    }
  });

  // Depende de la anterior: el contador de 2024 quedó en 10.
  it('si la transacción que reserva se revierte, el consecutivo también', async () => {
    settings.getPqrOperatorCode.mockResolvedValue('0042');

    await expect(reserveInOwnTransaction(tenantId, true)).rejects.toThrow(/fallo sintético/u);
    const next = await reserveInOwnTransaction(tenantId);

    expect(next.seq).toBe(11);
  });

  it('el consecutivo es por empresa aunque compartan schema', async () => {
    settings.getPqrOperatorCode.mockResolvedValue('0042');

    expect((await reserveInOwnTransaction(otherTenantId)).seq).toBe(1);
  });

  it('crear una PQR reserva su CUN en la misma transacción y lo devuelve', async () => {
    settings.getPqrOperatorCode.mockResolvedValue('0042');

    const ticket = await inTenant(() =>
      service.create(
        {
          type: TicketType.PQR,
          source: TicketSource.MANUAL,
          subject: 'PQR sintética',
          requesterType: TicketRequesterType.INTERNAL_USER,
        },
        actor,
      ),
    );

    expect(ticket.pqrCun).toMatch(/^0042\d{2}\d{10}$/u);
    expect((await cunOf(ticket.id)).pqr_cun).toBe(ticket.pqrCun);
  });

  it('sin IO la PQR se crea con el CUN pendiente y se compone al fijar el IO', async () => {
    settings.getPqrOperatorCode.mockResolvedValue(null);
    const id = await createPqr();
    const pending = await cunOf(id);
    expect(pending.pqr_cun).toBeNull();
    expect(pending.seq).toEqual(expect.any(Number));

    settings.getPqrOperatorCode.mockResolvedValue('0042');
    await listener.onOperatorCodeSet({ tenantId, schemaName });

    expect((await cunOf(id)).pqr_cun).toMatch(
      new RegExp(`^0042\\d{2}${String(pending.seq).padStart(10, '0')}$`, 'u'),
    );
  });

  // §3.1.5: la PQR que leyó el IO vacío y confirmó después del oyente no queda pendiente.
  it('una PQR pendiente con el IO ya configurado se compone en la siguiente creación', async () => {
    settings.getPqrOperatorCode.mockResolvedValue(null);
    const stale = await createPqr();
    const pending = await cunOf(stale);
    expect(pending.pqr_cun).toBeNull();

    // Sin evento del oyente: solo la creación siguiente, ya con IO.
    settings.getPqrOperatorCode.mockResolvedValue('0042');
    await createPqr();

    expect((await cunOf(stale)).pqr_cun).toMatch(
      new RegExp(`^0042\\d{2}${String(pending.seq).padStart(10, '0')}$`, 'u'),
    );
  });

  it('cambiar el IO no recalcula los CUN emitidos', async () => {
    settings.getPqrOperatorCode.mockResolvedValue('0042');
    const id = await createPqr();
    const before = (await cunOf(id)).pqr_cun;

    settings.getPqrOperatorCode.mockResolvedValue('0099');
    await listener.onOperatorCodeSet({ tenantId, schemaName });

    expect((await cunOf(id)).pqr_cun).toBe(before);
  });

  it('cancelar el ticket conserva el CUN', async () => {
    settings.getPqrOperatorCode.mockResolvedValue('0042');
    const id = await createPqr();
    const before = (await cunOf(id)).pqr_cun;

    await inTenant(() =>
      service.transitionStatus(
        id,
        { status: TicketStatus.CANCELLED, notes: 'Duplicada' },
        actor,
        'ALL',
      ),
    );

    expect(before).not.toBeNull();
    expect((await cunOf(id)).pqr_cun).toBe(before);
  });
});
