/**
 * Ampliar el plazo del historial sobre PostgreSQL real (spec 2027-01-01, criterios 1 a 7): comando,
 * purga de la migración 258, supresión del titular, auditoría y filtro del listado, con conexiones
 * simultáneas de verdad en las carreras. Esquema propio y desechable.
 *
 * Ejecutar: IWANA_DB_INTEGRATION_AVAILABLE=true DB_NAME=test pnpm --filter @iwana/api
 *   test:integration -- execution-orders.history-retention
 */
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource, type EntityManager } from 'typeorm';
import {
  dataSourceOptions,
  ExecutionOrder,
  ExecutionOrderAuditIntent,
  ExecutionOrderIdempotencyRecord,
  ExecutionOrderItemUsage,
  ExecutionOrderItemUsageReversal,
  ExecutionOrderOutboxEvent,
  ExecutionOrderStatusTransition,
  resolveMigrationDbCredentials,
  runInTenantSchema,
  TenantContext,
  VisitRequest,
} from '@iwana/db';
import {
  AccessPermissionKey,
  ExecutionOrderStatus,
  UserRole,
  type ExecutionOrderRetentionExtensionMonths,
} from '@iwana/shared';
import { TRANSITION_RETENTION_ANONYMIZED_SENTINEL } from '../../../../../../packages/database/src/migrations/tenant/134_anonymize_execution_order_transition_retention';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { AuditService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ExecutionOrderTitularErasureParticipant } from '../privacy/execution-order-titular-erasure.participant';
import { ExecutionOrderReliabilityService } from '../services/execution-order-reliability.service';
import { ExecutionOrdersService } from '../services/execution-orders.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const schemaName = ephemeralSchemaName('tenant_eo_retention_');
const tenantId: string = randomUUID();
const siteId = randomUUID();
const ROUNDS = 8;
const NOTE = 'SINTETICO-nota-de-bloqueo';
const S = ExecutionOrderStatus;
const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
const q = (table: string) => `${quote(schemaName)}.${quote(table)}`;
/** Vence dentro de `days` días con los meses ya ampliados que se indiquen. */
const expiresIn = (days: number, months = 0) =>
  `now() + interval '${days} days' - interval '${24 + months} months'`;
const ago = (months: number) => `now() - interval '${months} months'`;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describeWithDb('Ampliar el plazo del historial (PostgreSQL real)', () => {
  let dataSource: DataSource;
  let orders: ExecutionOrdersService;
  let auditService: AuditService;

  const actorOf = (role: UserRole) =>
    ({ sub: randomUUID(), role, type: 'tenant', tenantId, schemaName }) as unknown as JwtPayload;
  const supervisor = actorOf(UserRole.NOC);
  const otherSiteSupervisor = actorOf(UserRole.NOC);
  const inTenant = <T>(operation: () => Promise<T>, tenant = tenantId) =>
    TenantContext.run({ tenantId: tenant, schemaName, tenantSlug: 'eo-retention-it' }, operation);
  const command = (version?: number, idempotencyKey: string = `k-${randomUUID()}`) => ({
    idempotencyKey,
    correlationId: randomUUID(),
    requireIdempotency: true,
    requireIfMatch: false,
    ...(version === undefined ? {} : { ifMatch: String(version) }),
  });
  const rows = async (sql: string, params: unknown[] = []) =>
    (await dataSource.query(sql, params)) as Array<Record<string, unknown>>;

  const buildService = (audit?: Pick<AuditService, 'logWithin'>) => {
    const unused = undefined;
    return new ExecutionOrdersService(
      dataSource,
      unused,
      unused,
      unused,
      new ExecutionOrderReliabilityService({ getOrThrow: () => 'retention-it-secret' } as never),
      unused,
      unused,
      unused,
      {
        canSuperviseExecutionOrder: async (
          _manager: unknown,
          input: { userId: string; organizationSiteId: string },
        ) => input.userId === supervisor.sub && input.organizationSiteId === siteId,
      } as never,
      unused,
      unused,
      { getSnapshot: async () => ({ timezone: 'America/Bogota' }) } as never,
      unused,
      unused,
      unused,
      audit as AuditService | undefined,
    );
  };

  /** Orden con un bloqueo anotado y, salvo que esté abierta, su cierre en `closedAt` (SQL). */
  const seed = async (
    closedAt: string,
    options: {
      months?: number;
      status?: ExecutionOrderStatus;
      annulled?: boolean;
      site?: string | null;
      technician?: string;
      subscriber?: string;
      tenant?: string;
    } = {},
  ) => {
    const id = randomUUID();
    const tenant = options.tenant ?? tenantId;
    const status = options.status ?? S.COMPLETED;
    const open = status === S.BLOCKED;
    await dataSource.query(
      `INSERT INTO ${q('execution_orders')}
        (id, tenant_id, execution_order_number, origin_context, origin_ref_id, customer_display_label,
         work_summary, work_type, status, is_annulled, closed_at, retention_extension_months,
         organization_site_id, assigned_technician_id, subscriber_id)
       VALUES ($1, $2, $3, 'MANUAL', $3, 'Cliente sintético', 'Trabajo sintético', 'SUPPORT', $4, $5,
               ${open ? 'NULL' : closedAt}, $6, $7, $8, $9)`,
      [
        id,
        tenant,
        `OT-${id.slice(0, 8)}`,
        status,
        options.annulled ?? false,
        options.months ?? 0,
        options.site === undefined ? siteId : options.site,
        options.technician ?? null,
        options.subscriber ?? null,
      ],
    );
    const seats = [['IN_PROGRESS', 'BLOCKED', `${closedAt} - interval '1 day'`, 'OTHER', NOTE]];
    if (!open) seats.push(['IN_PROGRESS', status, closedAt, null, null] as never);
    for (const [from, to, at, reason, note] of seats) {
      await dataSource.query(
        `INSERT INTO ${q('execution_order_status_transitions')}
          (tenant_id, execution_order_id, from_status, to_status, changed_at, changed_by, reason, note)
         VALUES ($1, $2, $3, $4, ${at}, $5, $6, $7)`,
        [tenant, id, from, to, randomUUID(), reason, note],
      );
    }
    return id;
  };
  /** El tiempo no se puede adelantar: se envejece la orden. */
  const age = async (id: string, interval: string) => {
    await dataSource.query(
      `UPDATE ${q('execution_orders')} SET closed_at = closed_at - $2::interval WHERE id = $1`,
      [id, interval],
    );
    await dataSource.query(
      `UPDATE ${q('execution_order_status_transitions')}
          SET changed_at = changed_at - $2::interval WHERE execution_order_id = $1`,
      [id, interval],
    );
  };

  const purge = () =>
    runInTenantSchema(dataSource, schemaName, (qr) =>
      qr.query('SELECT * FROM purge_execution_order_retention_batch(500)'),
    );
  const order = async (id: string) =>
    (await rows(`SELECT * FROM ${q('execution_orders')} WHERE id = $1`, [id]))[0]!;
  /** Asientos de la orden: cuántos conserva la nota y cuántos ya están purgados. */
  const history = async (id: string) =>
    (
      await rows(
        `SELECT count(note)::int AS notes,
                count(*) FILTER (WHERE changed_by = $2)::int AS purged
           FROM ${q('execution_order_status_transitions')} WHERE execution_order_id = $1`,
        [id, TRANSITION_RETENTION_ANONYMIZED_SENTINEL],
      )
    )[0];
  const kept = { notes: 1, purged: 0 };
  const erased = { notes: 0, purged: 2 };
  const audits = (id: string) =>
    rows(
      `SELECT user_id, action, old_value, new_value FROM ${q('audit_logs')}
        WHERE entity_type = 'ExecutionOrders' AND entity_id = $1`,
      [id],
    );

  const extend = (
    id: string,
    months: ExecutionOrderRetentionExtensionMonths = 6,
    options: {
      actor?: JwtPayload;
      context?: ReturnType<typeof command>;
      tenant?: string;
      service?: ExecutionOrdersService;
    } = {},
  ) =>
    inTenant(
      () =>
        (options.service ?? orders).extendRetention(
          id,
          { months, reason: 'CLAIM_IN_PROGRESS' },
          options.actor ?? supervisor,
          options.context ?? command(),
        ),
      options.tenant,
    );
  const outcome = async (operation: Promise<unknown>) =>
    operation.then(
      () => 'ok',
      (error: { getStatus?: () => number; getResponse?: () => unknown }) => {
        if (!error.getStatus) throw error;
        const { code } = error.getResponse!() as { code?: string };
        return code ?? error.getStatus();
      },
    );
  const offered = (id: string, actor = supervisor) =>
    inTenant(async () => {
      const found = await orders.getById(id);
      const retention = await orders.getHistoryRetention(found);
      const supervision = await orders.getSupervisionContext(found, actor);
      return {
        retention,
        offered: orders
          .computeAllowedActions(
            found,
            actor,
            new Set([AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE]),
            false,
            supervision,
            retention,
          )
          .includes('EXTEND_RETENTION'),
      };
    });

  beforeAll(async () => {
    const databaseName = process.env['DB_NAME'] ?? 'iwana';
    if (!allowedDatabaseName.test(databaseName)) {
      throw new Error('Integración de órdenes: DB_NAME debe ser test o iwana_it_*.');
    }
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? '127.0.0.1',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5433', 10),
      ...resolveMigrationDbCredentials(),
      database: databaseName,
      entities: [
        ...Object.values(dataSourceOptions.entities ?? {}),
        ExecutionOrder,
        ExecutionOrderAuditIntent,
        ExecutionOrderIdempotencyRecord,
        ExecutionOrderItemUsage,
        ExecutionOrderItemUsageReversal,
        ExecutionOrderOutboxEvent,
        ExecutionOrderStatusTransition,
        VisitRequest,
      ],
      migrations: [],
      synchronize: false,
      logging: false,
      extra: { max: 10, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Plazo del historial sintético', $2, $3, 'ACTIVE', 'eo-retention@example.invalid')`,
      [tenantId, `eo-retention-${tenantId.slice(0, 8)}`, schemaName],
    );
    await dataSource.query(`CREATE SCHEMA ${quote(schemaName)}`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, `it-${schemaName}`);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    auditService = new AuditService(dataSource, {} as never);
    orders = buildService(auditService);
  }, 180_000);

  afterEach(async () => {
    await dataSource.query(
      `TRUNCATE ${q('execution_order_status_transitions')}, ${q('execution_orders')} CASCADE`,
    );
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${quote(schemaName)} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  it('criterios 1 y 2: ampliada 6 meses conserva a los 25 y pierde a los 30; sin ampliar, a los 24', async () => {
    const extended = await seed(ago(23));
    const plain = await seed(ago(23));
    await extend(extended);
    await purge();
    expect([await history(extended), await history(plain)]).toEqual([kept, kept]);

    for (const id of [extended, plain]) await age(id, '2 months');
    await purge();
    expect([await history(extended), await history(plain)]).toEqual([kept, erased]);

    await age(extended, '5 months');
    await purge();
    expect(await history(extended)).toEqual(erased);
  });

  it('S4 y S8: cambia solo meses, versión y autor; audita código y fechas; no emite eventos', async () => {
    const id = await seed(ago(23));
    const before = await order(id);
    const offer = (await offered(id)).retention!;

    await expect(extend(id, 12)).resolves.toEqual({ id, status: S.COMPLETED, version: 2 });

    expect(await order(id)).toEqual({
      ...before,
      retention_extension_months: 12,
      version: 2,
      updated_by_user_id: supervisor.sub,
    });
    const after = (await offered(id)).retention!;
    // La fecha ofrecida es la que queda, y el tope no se mueve.
    expect(after.expiresAt).toBe(offer.options.find((o) => o.months === 12)!.expiresAt);
    expect(after.maxExpiresAt).toBe(offer.maxExpiresAt);
    expect(await audits(id)).toEqual([
      {
        user_id: supervisor.sub,
        action: 'UPDATE',
        old_value: { historyExpiresAt: offer.expiresAt },
        new_value: {
          _auditChangedFields: ['historyExpiresAt', 'months', 'reasonCode'],
          historyExpiresAt: after.expiresAt,
          months: 12,
          reasonCode: 'CLAIM_IN_PROGRESS',
        },
      },
    ]);
    expect(
      await rows(`SELECT 1 FROM ${q('execution_order_outbox_events')} WHERE aggregate_id = $1`, [
        id,
      ]),
    ).toEqual([]);
  });

  it('S8: si la auditoría falla o falta, se revierte todo y la clave queda libre', async () => {
    const id = await seed(ago(23));
    const before = await order(id);
    const broken = buildService({
      logWithin: async () => {
        throw new Error('auditoría caída');
      },
    });
    const context = command();
    await expect(extend(id, 6, { service: broken, context })).rejects.toThrow('auditoría caída');
    expect(await outcome(extend(id, 6, { service: buildService(), context }))).toBe(
      'SERVICE_UNAVAILABLE',
    );
    expect(await order(id)).toEqual(before);
    expect(await outcome(extend(id, 6, { context }))).toBe('ok');
  });

  it('repetir la misma clave no suma otra vez', async () => {
    const id = await seed(ago(23));
    const context = command(1);
    const first = await extend(id, 6, { context });
    await expect(extend(id, 6, { context })).resolves.toMatchObject(first);
    expect(await order(id)).toMatchObject({ retention_extension_months: 6, version: 2 });
    expect(await audits(id)).toHaveLength(1);
  });

  describe('criterio 3: tope de 24 meses', () => {
    it('solo ofrece lo que cabe y rechaza el resto', async () => {
      const id = await seed(ago(23), { months: 18 });
      expect((await offered(id)).retention!.options.map((o) => o.months)).toEqual([6]);
      expect(await outcome(extend(id, 12))).toBe('EXECUTION_ORDER_RETENTION_LIMIT_REACHED');
      await extend(id, 6);
      expect(await offered(id)).toMatchObject({
        offered: false,
        retention: { available: true, options: [] },
      });
      expect(await outcome(extend(id, 6))).toBe('EXECUTION_ORDER_RETENTION_LIMIT_REACHED');
      expect(await order(id)).toMatchObject({ retention_extension_months: 24, version: 2 });
    });

    it.each([
      ['con la misma versión', 1, 'VERSION_CONFLICT'],
      ['sin versión', undefined, 'EXECUTION_ORDER_RETENTION_LIMIT_REACHED'],
    ])('dos ampliaciones simultáneas %s: gana una', async (_name, version, code) => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const id = await seed(ago(23), { months: 18 });
        const results = await Promise.all(
          [0, 1].map(() => outcome(extend(id, 6, { context: command(version) }))),
        );
        expect(results.sort()).toEqual([code, 'ok'].sort());
        expect(await order(id)).toMatchObject({ retention_extension_months: 24, version: 2 });
        expect(await audits(id)).toHaveLength(1);
      }
    });
  });

  describe('criterio 4: cuándo no aparece y la API la rechaza', () => {
    const expectRejected = async (
      id: string,
      code: string | number,
      options: Parameters<typeof extend>[2] = {},
    ) => {
      const before = await order(id);
      expect(await outcome(extend(id, 6, options))).toBe(code);
      expect(await order(id)).toEqual(before);
      expect(await audits(id)).toEqual([]);
    };

    it('quien supervisa otra sede', async () => {
      const id = await seed(ago(23));
      expect((await offered(id)).offered).toBe(true);
      expect((await offered(id, otherSiteSupervisor)).offered).toBe(false);
      await expectRejected(id, 404, { actor: otherSiteSupervisor });
    });

    it('una orden sin sede', async () => {
      const id = await seed(ago(23), { site: null });
      expect((await offered(id)).offered).toBe(false);
      await expectRejected(id, 404);
    });

    it('otra empresa', async () => {
      await expectRejected(await seed(ago(23)), 404, { tenant: randomUUID() });
    });

    it('una orden abierta, y una terminada sin cierre calculable', async () => {
      const open = await seed(ago(1), { status: S.BLOCKED });
      const undated = await seed(ago(1));
      await dataSource.query(`UPDATE ${q('execution_orders')} SET closed_at = NULL WHERE id = $1`, [
        undated,
      ]);
      await dataSource.query(
        `DELETE FROM ${q('execution_order_status_transitions')} WHERE execution_order_id = $1`,
        [undated],
      );
      for (const id of [open, undated]) {
        expect(await offered(id)).toEqual({ retention: null, offered: false });
        await expectRejected(id, 'EXECUTION_ORDER_STATUS_NOT_ALLOWED');
      }
    });

    it('con el historial borrado, a medias, o vencido aunque la purga no haya corrido', async () => {
      const purged = await seed(ago(25));
      await purge();
      const expired = await seed(ago(25));
      const halfPurged = await seed(ago(23));
      await dataSource.query(
        `UPDATE ${q('execution_order_status_transitions')} SET changed_by = $2
          WHERE execution_order_id = $1 AND to_status = 'BLOCKED'`,
        [halfPurged, TRANSITION_RETENTION_ANONYMIZED_SENTINEL],
      );
      for (const id of [purged, expired, halfPurged]) {
        expect(await offered(id)).toMatchObject({
          offered: false,
          retention: { available: false, options: [] },
        });
        await expectRejected(id, 'EXECUTION_ORDER_HISTORY_PURGED');
      }
    });
  });

  describe('S10: la purga y la ampliación a la vez', () => {
    it('purga primero: la ampliación espera y ve el historial borrado', async () => {
      const id = await seed(ago(25));
      const purging = dataSource.createQueryRunner();
      try {
        await purging.startTransaction();
        await purging.query(`SET LOCAL search_path TO ${quote(schemaName)}`);
        await purging.query('SELECT * FROM purge_execution_order_retention_batch(500)');
        let settled = false;
        const extension = outcome(extend(id)).finally(() => {
          settled = true;
        });
        await wait(300);
        expect(settled).toBe(false);
        await purging.commitTransaction();
        expect(await extension).toBe('EXECUTION_ORDER_HISTORY_PURGED');
      } finally {
        if (purging.isTransactionActive) await purging.rollbackTransaction();
        await purging.release();
      }
      expect(await history(id)).toEqual(erased);
      expect(await order(id)).toMatchObject({ retention_extension_months: 0, version: 1 });
    });

    it('si el plazo vence mientras la ampliación espera el bloqueo, se rechaza', async () => {
      const id = await seed(`${ago(24)} + interval '600 milliseconds'`);
      const holder = dataSource.createQueryRunner();
      try {
        await holder.startTransaction();
        await holder.query(`SELECT 1 FROM ${q('execution_orders')} WHERE id = $1 FOR UPDATE`, [id]);
        // Su transacción empieza con el plazo vigente: con `now()` todavía se ampliaría.
        const extension = outcome(extend(id));
        await wait(900);
        await holder.commitTransaction();
        expect(await extension).toBe('EXECUTION_ORDER_HISTORY_PURGED');
      } finally {
        if (holder.isTransactionActive) await holder.rollbackTransaction();
        await holder.release();
      }
      expect(await order(id)).toMatchObject({ retention_extension_months: 0, version: 1 });
    });

    it('ampliación primero: la purga no espera por ella ni borra nada, tampoco después', async () => {
      const id = await seed(`${ago(24)} + interval '1500 milliseconds'`);
      const other = await seed(ago(25));
      // Vence con la ampliación a medio hacer, que retiene la orden mientras corre la purga.
      const slow = buildService({
        logWithin: async (entry, manager: EntityManager) => {
          await wait(1_700);
          await purge();
          expect(await history(other)).toEqual(erased);
          await auditService.logWithin(entry, manager);
        },
      });
      expect(await outcome(extend(id, 6, { service: slow }))).toBe('ok');
      expect(await history(id)).toEqual(kept);
      await purge();
      expect(await history(id)).toEqual(kept);
    });

    it('en el instante del vencimiento, o se amplía o se borra, nunca las dos', async () => {
      const seen = new Set<string | number>();
      for (let round = 0; round < ROUNDS * 2; round += 1) {
        const id = await seed(`${ago(24)} + interval '60 milliseconds'`);
        await wait(round * 5);
        const [result] = await Promise.all([
          outcome(extend(id)),
          ...Array.from({ length: 4 }, (_, turn) => wait(turn * 8).then(purge)),
        ]);
        await wait(60);
        await purge();
        seen.add(result);
        expect([result, await history(id)]).toEqual(
          result === 'ok' ? ['ok', kept] : ['EXECUTION_ORDER_HISTORY_PURGED', erased],
        );
      }
      // Sin los dos desenlaces, la carrera no estaría cerca del vencimiento.
      expect(seen.size).toBe(2);
    }, 60_000);
  });

  describe('criterio 5: la supresión del titular no depende del plazo', () => {
    const erase = (subscriberId: string) =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        await qr.query(`SELECT set_config('iwana.titular_erasure', 'on', true)`);
        const participant = new ExecutionOrderTitularErasureParticipant(new ConfigService());
        const scope = {
          partyId: null,
          subscriberIds: [subscriberId],
          expedienteIds: [],
          userIds: [],
          tenantSchema: schemaName,
          cryptoKeys: { pii: 'a'.repeat(64), hmac: 'b'.repeat(64) },
        } as never;
        await participant.resolveScope(scope, qr);
        await participant.apply(scope, qr, 'apply');
      });
    const withNotes = async (subscriber: string) => {
      const id = await seed(ago(23), { subscriber });
      await dataSource.query(
        `UPDATE ${q('execution_orders')} SET close_notes = 'SINTETICO-cierre' WHERE id = $1`,
        [id],
      );
      return id;
    };
    const expectErased = async (id: string) => {
      expect(await history(id)).toEqual({ notes: 0, purged: 0 });
      expect(await order(id)).toMatchObject({ close_notes: null, retention_extension_months: 6 });
    };

    it('después de ampliar: borra la nota', async () => {
      const subscriber = randomUUID();
      const id = await withNotes(subscriber);
      await extend(id);
      await erase(subscriber);
      await expectErased(id);
    });

    it('antes de ampliar: ampliar no la devuelve', async () => {
      const subscriber = randomUUID();
      const id = await withNotes(subscriber);
      await erase(subscriber);
      await extend(id);
      await expectErased(id);
    });
  });

  describe('criterio 7: filtro de historial por vencer', () => {
    const list = (
      query: Record<string, unknown> = {},
      actor = supervisor,
      scope: 'ALL' | 'ASSIGNED' = 'ALL',
    ) =>
      inTenant(() => orders.list({ historyRetention: 'EXPIRING_30_DAYS', ...query }, actor, scope));
    const ids = async (...args: Parameters<typeof list>) =>
      (await list(...args)).data.map((row) => row.id);

    it('solo lo que vence después de ahora y dentro de 30 días, contando ampliaciones y por fecha', async () => {
      const in29 = await seed(expiresIn(29));
      const in2Extended = await seed(expiresIn(2, 6), { months: 6 });
      const tie = `date_trunc('day', now()) + interval '10 days' - interval '24 months'`;
      const in10 = [await seed(tie), await seed(tie)].sort();
      const annulled = await seed(expiresIn(5), { status: S.CANCELLED, annulled: true });
      await seed(expiresIn(31));
      await seed(expiresIn(-1));
      await seed(expiresIn(10), { months: 6 });
      await seed(expiresIn(10), { status: S.BLOCKED });
      await seed(expiresIn(10), { tenant: randomUUID() });

      const page = await list();
      expect(page.data.map((row) => row.id)).toEqual([in2Extended, annulled, ...in10, in29]);
      expect(page.meta.total).toBe(5);
      expect(page.data.filter((row) => row.annulled).map((row) => row.id)).toEqual([annulled]);
      expect([
        ...(await ids({ page: 1, limit: 3 })),
        ...(await ids({ page: 2, limit: 3 })),
      ]).toEqual([in2Extended, annulled, ...in10, in29]);

      // Al ampliarla deja de estar por vencer.
      await extend(in29);
      expect(await ids()).not.toContain(in29);
      // Con una cola conserva su orden, y sin el filtro la bandeja sigue sin anuladas.
      expect(await ids({ queue: 'ALL' })).toEqual([in2Extended, annulled, ...in10]);
      expect(await ids({ historyRetention: undefined })).not.toContain(annulled);
    });

    it('respeta el alcance del actor', async () => {
      const technician = actorOf(UserRole.TECHNICIAN);
      const mine = await seed(expiresIn(5), { technician: technician.sub });
      await seed(expiresIn(6), { technician: randomUUID() });
      // Anulada y sin responsable: entra en el pool, pero solo la ve quien ve todas.
      const annulled = await seed(expiresIn(7), { status: S.CANCELLED, annulled: true });
      expect(await ids({}, technician, 'ASSIGNED')).toEqual([mine]);
      expect(await ids()).toContain(annulled);
    });
  });
});
