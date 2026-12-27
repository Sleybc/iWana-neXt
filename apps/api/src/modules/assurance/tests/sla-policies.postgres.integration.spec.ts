import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';
import {
  AuditLog,
  resolveMigrationDbCredentials,
  SupportTicket,
  TenantContext,
  TicketPqrRecord,
  TicketSlaPolicy,
  TicketTimelineEvent,
} from '@iwana/db';
import {
  TicketPriority,
  TicketRequesterType,
  TicketSource,
  TicketType,
  UserRole,
} from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { AuditService } from '../../audit/audit.service';
import type { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import type { AssuranceFieldServicePort } from '../ports/assurance-field-service.port';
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
 * MOD00 §14.6 — tiempos de atención contra PostgreSQL real: listado, 404, los dos 409,
 * carreras con dos conexiones, auditoría y efecto sobre casos ya abiertos.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const databaseName = process.env['DB_NAME'] ?? '';
const schemaName = ephemeralSchemaName('tenant_assurance_sla_');
const q = `"${schemaName}"`;
const tenantId = randomUUID();
const actorId = randomUUID();

if (dbAvailable && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(databaseName)) {
  throw new Error(
    'Integración SLA: DB_NAME debe ser test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

describeWithDb('Assurance — reglas de tiempos de atención en PostgreSQL real', () => {
  let dataSource: DataSource;
  let sla: SlaService;
  let tickets: TicketsService;

  const actor: JwtPayload = {
    sub: actorId,
    email: 'sla-it@example.invalid',
    role: UserRole.ADMIN,
    tenantId,
    schemaName,
    jti: randomUUID(),
    type: 'tenant',
  };
  const meta = { userId: actorId };
  const inTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug: 'assurance-sla-it' }, operation);

  const create = (over: Record<string, unknown> = {}) =>
    inTenant(() =>
      sla.createPolicy({ firstResponseMinutes: 60, resolutionMinutes: 480, ...over }, meta),
    );
  const update = (policy: { id: string; updatedAt: Date }, changes: Record<string, unknown>) =>
    inTenant(() =>
      sla.updatePolicy(
        policy.id,
        { expectedUpdatedAt: policy.updatedAt.toISOString(), ...changes },
        meta,
      ),
    );
  const list = () => inTenant(() => sla.listPolicies());
  const code = (value: string) => ({ response: expect.objectContaining({ code: value }) });

  /** Abre una segunda conexión con una transacción que retiene lo que haga `hold`. */
  async function raceAgainst<T>(
    hold: (qr: QueryRunner) => Promise<unknown>,
    contender: () => Promise<T>,
  ): Promise<PromiseSettledResult<T>> {
    const holder = dataSource.createQueryRunner();
    await holder.connect();
    try {
      await holder.startTransaction();
      await holder.query(`SET LOCAL search_path TO ${q}`);
      await hold(holder);
      const pending = Promise.allSettled([contender()]);
      for (let attempt = 0; ; attempt += 1) {
        const [row] = (await dataSource.query(
          `SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        )) as Array<{ n: number }>;
        if ((row?.n ?? 0) > 0) break;
        if (attempt > 200) throw new Error('La segunda conexión no llegó a esperar el bloqueo');
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      await holder.commitTransaction();
      return (await pending)[0];
    } finally {
      if (holder.isTransactionActive) await holder.rollbackTransaction();
      await holder.release();
    }
  }

  const insertRaw = (
    db: { query: (sql: string, params: unknown[]) => Promise<unknown> },
    tenant: string,
    table: string,
  ) =>
    db.query(
      `INSERT INTO ${table}
         (tenant_id, name, first_response_minutes, resolution_minutes)
       VALUES ($1, 'directa', 10, 20)
       RETURNING id, updated_at`,
      [tenant],
    ) as Promise<Array<{ id: string; updated_at: Date }>>;

  beforeAll(async () => {
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? '127.0.0.1',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5432', 10),
      username: credentials.username,
      password: credentials.password,
      database: databaseName,
      entities: [SupportTicket, TicketPqrRecord, TicketTimelineEvent, TicketSlaPolicy, AuditLog],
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
        'Assurance SLA sintética',
        `assurance-sla-${tenantId.slice(0, 8)}`,
        schemaName,
        'assurance-sla@example.invalid',
      ],
    );
    await dataSource.query(`CREATE SCHEMA ${q}`);
    const tenantDataSource = createTenantDataSource(
      dataSource,
      schemaName,
      `assurance-sla-${schemaName}`,
    );
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    sla = new SlaService(dataSource, new AuditService(dataSource, {} as never));
    tickets = new TicketsService(
      dataSource,
      sla,
      new PqrService(dataSource),
      {} as never,
      new TimelineService(dataSource),
      {} as unknown as AssuranceFieldServicePort,
      {
        assertWritableReferences: jest.fn().mockResolvedValue(undefined),
      } as unknown as CrmSubscriberReadPort,
      {} as never,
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

  beforeEach(async () => {
    await dataSource.query(`DELETE FROM ${q}.ticket_sla_policies`);
  });

  it('lista solo activas por precedencia, sin las que no pueden aplicar, y deriva el nombre', async () => {
    await create();
    await create({ appliesToPriority: TicketPriority.HIGH });
    await create({ appliesToType: TicketType.QUESTION });
    await create({
      appliesToType: TicketType.QUESTION,
      appliesToPriority: TicketPriority.HIGH,
    });
    await create({ appliesToType: TicketType.INQUIRY, isActive: false });
    await dataSource.query(
      `INSERT INTO ${q}.ticket_sla_policies
         (tenant_id, name, applies_to_type, first_response_minutes, resolution_minutes)
       VALUES ($1, 'antigua pqr', 'PQR', 1, 2), ($1, 'antigua libre', 'OTRO', 1, 2)`,
      [tenantId],
    );

    expect((await list()).map((p) => p.name)).toEqual([
      'Consulta · Prioridad alta',
      'Consulta',
      'Prioridad alta',
      'Todos los demás casos',
    ]);
  });

  it('cambia plazos, desactiva y audita con valor anterior y nuevo', async () => {
    const created = await create();
    const changed = await update(created, { resolutionMinutes: 600 });
    expect(changed.resolutionMinutes).toBe(600);
    expect(changed.updatedAt.getTime()).toBeGreaterThan(created.updatedAt.getTime());
    await update(changed, { isActive: false });
    expect(await list()).toEqual([]);

    const logs = (await dataSource.query(
      `SELECT action::text AS action, old_value, new_value FROM ${q}.audit_logs
        WHERE entity_id = $1 ORDER BY created_at`,
      [created.id],
    )) as Array<{ action: string; old_value: unknown; new_value: unknown }>;
    expect(logs.map((l) => l.action)).toEqual(['CREATE', 'UPDATE', 'UPDATE']);
    expect(logs[1]).toMatchObject({
      old_value: { resolutionMinutes: 480 },
      new_value: { resolutionMinutes: 600 },
    });
    expect(logs[2]).toMatchObject({
      old_value: { isActive: true },
      new_value: { isActive: false },
    });
  });

  it('valida la solución contra el resultado combinado y los límites', async () => {
    const created = await create();
    await expect(update(created, { firstResponseMinutes: 481 })).rejects.toMatchObject(
      code('SLA_POLICY_RESOLUTION_BEFORE_RESPONSE'),
    );
    await expect(update(created, { resolutionMinutes: 59 })).rejects.toMatchObject(
      code('SLA_POLICY_RESOLUTION_BEFORE_RESPONSE'),
    );
    await expect(create({ appliesToType: TicketType.PQR })).rejects.toThrow(
      'Las reglas no aplican a las PQR.',
    );
  });

  it('404 si la regla no existe o es de otra empresa', async () => {
    const [foreign] = await insertRaw(dataSource, randomUUID(), `${q}.ticket_sla_policies`);
    for (const id of [randomUUID(), foreign!.id]) {
      await expect(
        update({ id, updatedAt: foreign!.updated_at }, { isActive: false }),
      ).rejects.toMatchObject({ status: 404 });
    }
  });

  it('409 con marca vieja y 409 con combinación ya activa, al crear y al reactivar', async () => {
    const created = await create();
    await update(created, { resolutionMinutes: 600 });
    await expect(update(created, { isActive: false })).rejects.toMatchObject(
      code('SLA_POLICY_CHANGED'),
    );
    await expect(create()).rejects.toMatchObject(code('SLA_POLICY_SCOPE_TAKEN'));
    const inactive = await create({ isActive: false });
    await expect(update(inactive, { isActive: true })).rejects.toMatchObject(
      code('SLA_POLICY_SCOPE_TAKEN'),
    );
  });

  it('carrera al crear: la segunda conexión recibe 409', async () => {
    const result = await raceAgainst(
      (qr) => insertRaw(qr, tenantId, 'ticket_sla_policies'),
      () => create(),
    );
    expect(result).toMatchObject({
      status: 'rejected',
      reason: code('SLA_POLICY_SCOPE_TAKEN'),
    });
    expect(await list()).toHaveLength(1);
  });

  it('carrera al reactivar: la segunda conexión recibe 409', async () => {
    const inactive = await create({ isActive: false });
    const result = await raceAgainst(
      (qr) => insertRaw(qr, tenantId, 'ticket_sla_policies'),
      () => update(inactive, { isActive: true }),
    );
    expect(result).toMatchObject({
      status: 'rejected',
      reason: code('SLA_POLICY_SCOPE_TAKEN'),
    });
  });

  it('carrera al cambiar: espera el bloqueo de la fila y ve la marca nueva', async () => {
    const created = await create();
    const result = await raceAgainst(
      (qr) =>
        qr.query(
          `UPDATE ticket_sla_policies SET updated_at = now() + interval '1 second' WHERE id = $1`,
          [created.id],
        ),
      () => update(created, { isActive: false }),
    );
    expect(result).toMatchObject({ status: 'rejected', reason: code('SLA_POLICY_CHANGED') });
  });

  const insertStored = async (first: number, resolution: number) => {
    const [row] = (await dataSource.query(
      `INSERT INTO ${q}.ticket_sla_policies
         (tenant_id, name, first_response_minutes, resolution_minutes, is_active)
       VALUES ($1, 'antigua', $2, $3, FALSE) RETURNING id, updated_at`,
      [tenantId, first, resolution],
    )) as Array<{ id: string; updated_at: Date }>;
    return { id: row!.id, updatedAt: row!.updated_at };
  };
  const auditOf = (entityId: string) =>
    dataSource.query(
      `SELECT action::text AS action, old_value, new_value FROM ${q}.audit_logs
        WHERE entity_id = $1 ORDER BY created_at`,
      [entityId],
    ) as Promise<Array<{ action: string; old_value: object | null; new_value: object }>>;

  it.each([
    ['bajo el mínimo', 0, 10],
    ['sobre un año', 10, 525_601],
  ])('no reactiva una regla con plazos %s', async (_case, first, resolution) => {
    const stored = await insertStored(first, resolution);
    await expect(update(stored, { isActive: true })).rejects.toMatchObject({ status: 400 });
    expect(await list()).toEqual([]);
  });

  it('no registra un cambio que no cambia nada ni guarda el nombre en el historial', async () => {
    const created = await create({ name: 'Texto libre' });
    const same = await update(created, { resolutionMinutes: 480, isActive: true });
    expect(same.updatedAt.getTime()).toBe(created.updatedAt.getTime());
    await update(created, { isActive: false });

    const logs = await auditOf(created.id);
    expect(logs.map((l) => l.action)).toEqual(['CREATE', 'UPDATE']);
    expect(JSON.stringify(logs)).not.toContain('Texto libre');
  });

  describe('registrar un caso con una regla que no sirve', () => {
    const open = (slaPolicyId: string) =>
      inTenant(() =>
        tickets.create(
          {
            type: TicketType.QUESTION,
            source: TicketSource.MANUAL,
            subject: 'Consulta sintética',
            requesterType: TicketRequesterType.INTERNAL_USER,
            slaPolicyId,
          },
          actor,
        ),
      );
    const unusableIds = async () => {
      const inactive = await create({ appliesToType: TicketType.INQUIRY, isActive: false });
      const [foreign] = await insertRaw(dataSource, randomUUID(), `${q}.ticket_sla_policies`);
      return [inactive.id, foreign!.id, randomUUID()];
    };

    it('aplica la regla vigente y guarda su id', async () => {
      const general = await create();
      for (const id of await unusableIds()) {
        const ticket = await open(id);
        expect(ticket.slaPolicyId).toBe(general.id);
        expect(ticket.slaResolveByAt).toBeInstanceOf(Date);
      }
    });

    it('sin regla vigente queda sin plazos y sin id', async () => {
      for (const id of await unusableIds()) {
        const ticket = await open(id);
        expect(ticket.slaPolicyId).toBeNull();
        expect(ticket.slaResolveByAt).toBeNull();
      }
    });
  });

  it('un caso abierto conserva sus plazos y al cambiar la prioridad usa la regla vigente', async () => {
    const general = await create();
    const ticket = await inTenant(() =>
      tickets.create(
        {
          type: TicketType.QUESTION,
          source: TicketSource.MANUAL,
          subject: 'Consulta sintética',
          requesterType: TicketRequesterType.INTERNAL_USER,
        },
        actor,
      ),
    );
    const read = () =>
      dataSource.query(
        `SELECT sla_first_response_at, sla_resolve_by_at, created_at
           FROM ${q}.support_tickets WHERE id = $1`,
        [ticket.id],
      ) as Promise<
        Array<{ sla_first_response_at: Date; sla_resolve_by_at: Date; created_at: Date }>
      >;
    const minutesAfter = (row: { created_at: Date }, at: Date) =>
      Math.round((at.getTime() - row.created_at.getTime()) / 60_000);

    await update(general, { firstResponseMinutes: 30, resolutionMinutes: 90 });
    let [row] = await read();
    expect(minutesAfter(row!, row!.sla_resolve_by_at)).toBe(480);

    await inTenant(() =>
      tickets.update(ticket.id, { priority: TicketPriority.HIGH }, actor, 'ALL'),
    );
    [row] = await read();
    expect(minutesAfter(row!, row!.sla_first_response_at)).toBe(30);
    expect(minutesAfter(row!, row!.sla_resolve_by_at)).toBe(90);
  });
});
