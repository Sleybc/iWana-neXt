import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { AuditLog, TenantContext, dataSourceOptions, runInTenantSchema } from '@iwana/db';
import type { MigrationBatchStatus } from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../packages/database/test/ephemeral-schema';
import { AuditService } from '../audit/audit.service';
import { MigrationBatchesService } from './migration-batches.service';
import { MigrationPromotionService } from './migration-promotion.service';
import { MigrationPurgeService } from './migration-purge.service';
import { initialBatchCounts } from './migration.constants';
import { createHangingStorage } from './test/hanging-storage';
import { MigrationTitularErasureParticipant } from './privacy/migration-titular-erasure.participant';

/**
 * Retención de los archivos del lote contra PostgreSQL real (ADR-110 v1.6 D10; spec 2026-11-10
 * §3.4, CA-7): dos schemas efímeros con la cadena de migraciones real y la auditoría real.
 *
 * Las carreras son deterministas: una operación se detiene con la fila bloqueada (en el storage
 * o en la auditoría), la otra arranca y la prueba espera a que PostgreSQL la reporte bloqueada.
 */
const describeDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;

const DAY = 86_400_000;
const FILES = 2;

function gate() {
  let open!: () => void;
  let reached!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  const arrived = new Promise<void>((resolve) => (reached = resolve));
  return { open, arrived, pause: () => (reached(), opened) };
}

describeDb('Retención de los archivos del lote sobre PostgreSQL real', () => {
  let ds: DataSource;
  const scopeA = {
    tenantId: randomUUID(),
    schemaName: ephemeralSchemaName('tenant_migr_purge_a_'),
  };
  const scopeB = {
    tenantId: randomUUID(),
    schemaName: ephemeralSchemaName('tenant_migr_purge_b_'),
  };
  const actorId = randomUUID();
  const objects = new Set<string>();
  const storage = { deleteObject: jest.fn(), listObjects: jest.fn() };
  let audit: AuditService;
  let logWithin: jest.SpyInstance;
  let purge: MigrationPurgeService;
  let batches: MigrationBatchesService;
  let promotion: MigrationPromotionService;

  type Scope = typeof scopeA;
  const sql = <T = Record<string, unknown>>(
    query: string,
    params: unknown[] = [],
    scope: Scope = scopeA,
  ) => runInTenantSchema(ds, scope.schemaName, (qr) => qr.query(query, params) as Promise<T[]>);

  /** Lote con 2 ZIP y 2 titulares; `dueInDays` negativo = vencido. */
  async function seed(
    dueInDays: number,
    status: MigrationBatchStatus = 'PROMOVIDO',
    scope: Scope = scopeA,
  ): Promise<string> {
    const id = randomUUID();
    const prefix = `${scope.schemaName}/migration/${id}/`;
    const counts = {
      ...initialBatchCounts(FILES),
      procesamiento: 'COMPLETADO',
      entidades: { SUSCRIPTOR: { leidos: 2, validos: 2, rechazados: 0 } },
    };
    await sql(
      `INSERT INTO migration_batches (id, tenant_id, source, status, counts, source_object_key,
         created_by, created_at, purge_after, reverted_at)
       VALUES ($1, $2, 'UISP_ZIP', $3::varchar, $4::jsonb, $5, $6, now() - interval '40 days',
         now() + $7::float8 * interval '1 day', CASE WHEN $3 = 'REVERTIDO' THEN now() END)`,
      [id, scope.tenantId, status, JSON.stringify(counts), prefix, actorId, dueInDays],
      scope,
    );
    await sql(
      `INSERT INTO migration_staging_records
         (tenant_id, batch_id, entity, external_id, payload_encrypted, status, promoted_entity_id)
       SELECT $1, $2, 'SUSCRIPTOR', 'uisp:client:' || n, 'cifrado', 'PROMOVIDO', gen_random_uuid()
         FROM generate_series(1, 2) AS n`,
      [scope.tenantId, id],
      scope,
    );
    for (let index = 0; index < FILES; index += 1) objects.add(`${prefix}${index}.zip.enc`);
    return id;
  }

  async function state(id: string, scope: Scope = scopeA) {
    const [row] = await sql<{ purged: boolean; due: Date; staged: number }>(
      `SELECT purged_at IS NOT NULL AS purged, purge_after AS due,
              (SELECT COUNT(*) FROM migration_staging_records WHERE batch_id = b.id)::int AS staged
         FROM migration_batches b WHERE id = $1`,
      [id],
      scope,
    );
    const files = [...objects].filter((key) => key.includes(`/migration/${id}/`)).length;
    return { ...row!, files };
  }

  const auditRows = (id: string) =>
    sql<{ user_id: string | null; old_value: unknown; new_value: Record<string, unknown> }>(
      `SELECT user_id::text, old_value, new_value FROM audit_logs
        WHERE entity_id = $1 ORDER BY created_at`,
      [id],
    );

  /** Espera a que otra sesión quede bloqueada por la fila de un lote. */
  async function untilBlocked(): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const rows = (await ds.query(
        `SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0
            AND query LIKE '%migration_batches%'`,
      )) as unknown[];
      if (rows.length > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('Ninguna sesión quedó esperando el bloqueo del lote.');
  }

  /** Detiene el próximo borrado de objeto con la fila del lote bloqueada. */
  function holdStorage() {
    const held = gate();
    storage.deleteObject.mockImplementationOnce(async (key: string) => {
      await held.pause();
      objects.delete(key);
    });
    return held;
  }

  const postpone = (id: string, days: 7 | 15 | 30 = 7, scope: Scope = scopeA) =>
    purge.postponePurge(scope, id, { days, reason: 'REVISION_PENDIENTE' }, actorId);

  beforeAll(async () => {
    ds = new DataSource({
      ...dataSourceOptions,
      entities: [AuditLog],
      migrations: [],
      logging: false,
      extra: { max: 5, connectionTimeoutMillis: 5000 },
    });
    await ds.initialize();
    for (const scope of [scopeA, scopeB]) {
      await ds.query(
        `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
         VALUES ($1, 'Retención sintética', $2, $3, 'ACTIVE', 'retencion@example.invalid')`,
        [scope.tenantId, `migr-purge-${scope.tenantId.slice(0, 8)}`, scope.schemaName],
      );
      await ds.query(`CREATE SCHEMA "${scope.schemaName}"`);
      const tenantDs = createTenantDataSource(ds, scope.schemaName, scope.schemaName);
      await tenantDs.initialize();
      try {
        await applyTenantMigrationsInOrder(tenantDs);
      } finally {
        await tenantDs.destroy();
      }
    }
    audit = new AuditService(ds, { log: jest.fn() } as never);
    logWithin = jest.spyOn(audit, 'logWithin');
    purge = new MigrationPurgeService(ds, storage as never, audit, {
      encryptPayload: () => 'vacio',
    } as never);
    batches = new MigrationBatchesService(
      ds,
      storage as never,
      {} as never,
      {} as never,
      audit,
      {} as never,
    );
    // Conciliar y «Actualizar autores» se detienen en el bloqueo: no llegan a sus puertos.
    const unused = {} as never;
    promotion = new MigrationPromotionService(
      ds,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      audit,
      unused,
      unused,
    );
  }, 180_000);

  beforeEach(async () => {
    storage.deleteObject.mockReset().mockImplementation(async (key: string) => {
      objects.delete(key);
    });
    storage.listObjects
      .mockReset()
      .mockImplementation(async (prefix: string) =>
        [...objects].filter((key) => key.startsWith(prefix)).map((key) => ({ key })),
      );
    logWithin.mockClear();
    objects.clear();
    for (const scope of [scopeA, scopeB]) await sql(`DELETE FROM migration_batches`, [], scope);
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    try {
      for (const { schemaName, tenantId } of [scopeA, scopeB]) {
        await ds.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
        await ds.query(`DELETE FROM public.tenants WHERE id = $1`, [tenantId]);
      }
    } finally {
      await ds.destroy();
    }
  });

  it('un lote vencido y aplazado no se purga; el otro vencido sí, con actor nulo', async () => {
    const postponed = await seed(-1);
    const expired = await seed(-1);
    const summary = await postpone(postponed, 15);
    // Ya vencido: los días cuentan desde hoy.
    expect(Math.abs(Date.parse(summary.purgeAfter) - (Date.now() + 15 * DAY))).toBeLessThan(60_000);

    await expect(purge.purgeTenant(scopeA)).resolves.toBe(1);

    expect(await state(postponed)).toMatchObject({ purged: false, staged: 2, files: FILES });
    expect(await state(expired)).toMatchObject({ purged: true, staged: 0, files: 0 });
    expect(await auditRows(expired)).toEqual([
      {
        user_id: null,
        old_value: null,
        new_value: { purged: true, stagingRowsDeleted: 2, stagingRowsKept: 0 },
      },
    ]);
  });

  it('solo conserva, vaciadas, las filas de titular que la reversión usa', async () => {
    const id = await seed(-1);
    await sql(`DELETE FROM migration_staging_records WHERE batch_id = $1`, [id]);
    const rows: Array<[string, string, string, Record<string, unknown>]> = [
      ['uisp:client:11', 'SUSCRIPTOR', 'PROMOVIDO', { partyCreated: true, partyId: 'p', tags: 1 }],
      ['uisp:client:12', 'SUSCRIPTOR', 'PROMOVIDO', { mode: 'COMPLEMENTO', differing: ['phone'] }],
      ['uisp:client:13', 'SUSCRIPTOR', 'PROMOVIDO', { existing: true, partyCreated: false }],
      ['uisp:client:14', 'SUSCRIPTOR', 'RECHAZADO', { fase: 'PROMOCION' }],
      ['uisp:client:15', 'SUSCRIPTOR', 'REVERTIDO', { partyCreated: true }],
      ['uisp:ticket:16', 'TICKET', 'PROMOVIDO', { mode: 'COMPLEMENTO' }],
    ];
    for (const [externalId, entity, status, meta] of rows) {
      await sql(
        `INSERT INTO migration_staging_records
           (tenant_id, batch_id, entity, external_id, payload_encrypted, status, rejection_reason,
            promoted_entity_id, promotion_meta)
         VALUES ($1, $2, $3, $4, 'cifrado', $5::varchar,
           CASE WHEN $5 = 'RECHAZADO' THEN 'PLAN_SIN_EQUIVALENCIA' END, gen_random_uuid(), $6::jsonb)`,
        [scopeA.tenantId, id, entity, externalId, status, JSON.stringify(meta)],
      );
    }

    await expect(purge.purgeTenant(scopeA)).resolves.toBe(1);

    expect(
      await sql(
        `SELECT external_id, payload_encrypted, promotion_meta FROM migration_staging_records
          WHERE batch_id = $1 ORDER BY external_id`,
        [id],
      ),
    ).toEqual([
      {
        external_id: 'uisp:client:11',
        payload_encrypted: 'vacio',
        promotion_meta: { partyCreated: true, partyId: 'p' },
      },
      {
        external_id: 'uisp:client:12',
        payload_encrypted: 'vacio',
        promotion_meta: { mode: 'COMPLEMENTO' },
      },
    ]);
    expect(await auditRows(id)).toEqual([
      expect.objectContaining({
        new_value: { purged: true, stagingRowsDeleted: 4, stagingRowsKept: 2 },
      }),
    ]);
  });

  it('aplazar suma a la fecha vigente, se repite y audita fechas y motivo', async () => {
    const id = await seed(3);
    const before = (await state(id)).due.toISOString();
    const first = await postpone(id, 7);
    const second = await postpone(id, 30);
    expect(Date.parse(first.purgeAfter)).toBe(Date.parse(before) + 7 * DAY);
    expect(Date.parse(second.purgeAfter)).toBe(Date.parse(before) + 37 * DAY);
    expect(await auditRows(id)).toEqual([
      {
        user_id: actorId,
        old_value: { purgeAfter: before },
        new_value: expect.objectContaining({
          action: 'APLAZAR_BORRADO',
          purgeAfter: first.purgeAfter,
          motivo: 'REVISION_PENDIENTE',
        }),
      },
      expect.objectContaining({ old_value: { purgeAfter: first.purgeAfter } }),
    ]);
  });

  it('carrera: un aplazamiento en curso gana a la purga que ya lo había elegido', async () => {
    const id = await seed(-1);
    const held = gate();
    const real = AuditService.prototype.logWithin;
    logWithin.mockImplementationOnce(async function (this: AuditService, ...args) {
      await held.pause();
      return real.apply(audit, args as Parameters<typeof real>);
    });
    const postponing = postpone(id);
    await held.arrived;
    const purging = purge.purgeTenant(scopeA);
    await untilBlocked();
    held.open();

    await expect(postponing).resolves.toMatchObject({ purgedAt: null });
    await expect(purging).resolves.toBe(0);
    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(await state(id)).toMatchObject({ purged: false, staged: 2, files: FILES });
  });

  it('carrera: con la purga en curso, aplazar espera y responde MIGRATION_BATCH_PURGED', async () => {
    const id = await seed(-1);
    const held = holdStorage();
    const purging = purge.purgeTenant(scopeA);
    await held.arrived;
    const postponing = postpone(id).catch((error: unknown) => error);
    await untilBlocked();
    held.open();

    await expect(purging).resolves.toBe(1);
    expect(await postponing).toMatchObject({
      status: 409,
      response: { code: 'MIGRATION_BATCH_PURGED' },
    });
    expect(await state(id)).toMatchObject({ purged: true, staged: 0, files: 0 });
  });

  it('carrera: el borrado manual y la purga no se cruzan; solo uno borra y audita', async () => {
    const id = await seed(-1);
    const held = holdStorage();
    const manual = purge.purgeFiles(scopeA, id, actorId);
    await held.arrived;
    const purging = purge.purgeTenant(scopeA);
    await untilBlocked();
    held.open();

    await expect(manual).resolves.toMatchObject({ id });
    await expect(purging).resolves.toBe(0);
    expect(storage.deleteObject).toHaveBeenCalledTimes(FILES);
    expect(await auditRows(id)).toEqual([
      {
        user_id: actorId,
        old_value: null,
        new_value: {
          action: 'BORRAR_ARCHIVOS',
          purged: true,
          stagingRowsDeleted: 2,
          stagingRowsKept: 0,
        },
      },
    ]);
  });

  it.each([
    ['conciliar', () => (id: string) => promotion.reconcile(scopeA, id, actorId)],
    ['«Actualizar autores»', () => (id: string) => promotion.refreshAuthors(scopeA, id, actorId)],
  ])('carrera: %s durante el borrado espera y no pisa el informe', async (_name, action) => {
    const id = await seed(5);
    const held = holdStorage();
    const manual = purge.purgeFiles(scopeA, id, actorId);
    await held.arrived;
    const running = action()(id).catch((error: unknown) => error);
    await untilBlocked();
    held.open();

    await manual;
    expect(await running).toMatchObject({ response: { code: 'MIGRATION_BATCH_PURGED' } });
    const [row] = await sql(`SELECT status, reconciliation FROM migration_batches WHERE id = $1`, [
      id,
    ]);
    expect(row).toEqual({ status: 'PROMOVIDO', reconciliation: null });
  });

  it('si falla el storage, ese lote queda pendiente y se reintenta; el otro se purga', async () => {
    const failing = await seed(-2);
    const healthy = await seed(-1);
    storage.deleteObject.mockRejectedValueOnce(new Error('storage caído'));

    await expect(purge.purgeTenant(scopeA)).rejects.toThrow('storage caído');
    expect(await state(failing)).toMatchObject({ purged: false, staged: 2, files: FILES });
    expect(await state(healthy)).toMatchObject({ purged: true, staged: 0, files: 0 });

    await expect(purge.purgeTenant(scopeA)).resolves.toBe(1);
    expect(await state(failing)).toMatchObject({ purged: true, staged: 0, files: 0 });
  });

  it('con el lote bloqueado por otra operación, responde reintentable en un tiempo acotado', async () => {
    const id = await seed(-1);
    const before = await state(id);
    const holder = ds.createQueryRunner();
    await holder.connect();
    await holder.startTransaction();
    try {
      await holder.query(
        `SELECT 1 FROM "${scopeA.schemaName}".migration_batches WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const started = Date.now();
      const busy = { status: 409, response: { code: 'MIGRATION_BATCH_BUSY' } };
      await Promise.all([
        expect(postpone(id)).rejects.toMatchObject(busy),
        expect(purge.purgeFiles(scopeA, id, actorId)).rejects.toMatchObject(busy),
        expect(purge.purgeTenant(scopeA)).rejects.toMatchObject(busy),
      ]);
      // El tope de 5 s rige cada bloqueo: en cola se esperan hasta dos (la fila y su transacción).
      expect(Date.now() - started).toBeLessThan(12_000);
    } finally {
      await holder.rollbackTransaction();
      await holder.release();
    }
    expect(await state(id)).toEqual(before);
    await expect(purge.purgeTenant(scopeA)).resolves.toBe(1);
  });

  it('con el storage colgado, suelta el bloqueo al vencer el tope y el lote sigue pendiente', async () => {
    const id = await seed(5);
    const before = await state(id);
    const hanging = createHangingStorage(200);
    storage.deleteObject.mockImplementationOnce(hanging.hang);
    try {
      await expect(purge.purgeFiles(scopeA, id, actorId)).rejects.toMatchObject({
        status: 409,
        response: { code: 'MIGRATION_BATCH_BUSY' },
      });
    } finally {
      hanging.restore();
    }
    expect(await state(id)).toEqual(before);
    await expect(postpone(id)).resolves.toMatchObject({ purgedAt: null });
  }, 10_000);

  it.each(['purga', 'a mano'])(
    'con conteos ilegibles (%s) no se aplaza y sus ZIP se borran por el prefijo del lote',
    async (path) => {
      const id = await seed(-1);
      const other = await seed(5);
      await sql(`UPDATE migration_batches SET counts = counts || '{"futuro":1}' WHERE id = $1`, [
        id,
      ]);
      const before = await state(id);
      await expect(postpone(id)).rejects.toMatchObject({
        status: 409,
        response: { code: 'MIGRATION_BATCH_FILES_NOT_PURGEABLE' },
      });
      storage.listObjects.mockRejectedValueOnce(new Error('storage caído'));
      const run = () =>
        path === 'purga' ? purge.purgeTenant(scopeA) : purge.purgeFiles(scopeA, id, actorId);
      await expect(run()).rejects.toThrow('storage caído');
      expect(await state(id)).toEqual(before);
      await run();
      expect(await state(id)).toMatchObject({ purged: true, staged: 0, files: 0 });
      expect(await state(other)).toMatchObject({ purged: false, staged: 2, files: FILES });
    },
  );

  describe('tope de 90 días desde la creación del lote', () => {
    const LIMIT = { status: 409, response: { code: 'MIGRATION_BATCH_POSTPONE_LIMIT' } };
    /** Lote creado hace `age` días cuyo borrado vence `dueAt` días después de crearse. */
    async function seedAged(age: number, dueAt: number): Promise<string> {
      const id = await seed(1);
      await sql(
        `UPDATE migration_batches
            SET created_at = now() - make_interval(days => $2::int),
                purge_after = now() - make_interval(days => $2::int) + make_interval(days => $3::int)
          WHERE id = $1`,
        [id, age, dueAt],
      );
      return id;
    }
    const daysFromCreation = async (id: string) => {
      const [row] = await sql<{ days: number }>(
        `SELECT (extract(epoch FROM purge_after - created_at) / 86400)::float8 AS days
           FROM migration_batches WHERE id = $1`,
        [id],
      );
      return row!.days;
    };
    async function expectRejected(id: string, days: 7 | 15 | 30): Promise<void> {
      const [before, audited] = [await state(id), (await auditRows(id)).length];
      await expect(postpone(id, days)).rejects.toMatchObject(LIMIT);
      expect(await state(id)).toEqual(before);
      expect(await auditRows(id)).toHaveLength(audited);
    }

    it('exactamente 90 sí; un día más no, sin recortar ni auditar', async () => {
      const exact = await seedAged(40, 75);
      await postpone(exact, 15);
      expect(await daysFromCreation(exact)).toBe(90);

      const over = await seedAged(40, 76);
      await expectRejected(over, 15);
      await postpone(over, 7);
      expect(await daysFromCreation(over)).toBe(83);
    });

    it('un lote ya vencido cuenta desde hoy', async () => {
      // 30 + 30 cabría desde su fecha; desde hoy serían 91.
      const id = await seedAged(61, 30);
      await expectRejected(id, 30);
      await postpone(id, 15);
      expect(await daysFromCreation(id)).toBeCloseTo(76, 2);
      await expectRejected(await seedAged(84, 30), 7);
    });

    it('aplazamientos repetidos: 30 + 30 llega a 90 y el siguiente se rechaza', async () => {
      const id = await seedAged(0, 30);
      await postpone(id, 30);
      await postpone(id, 30);
      expect(await daysFromCreation(id)).toBe(90);
      await expectRejected(id, 7);
    });

    it('dos aplazamientos a la vez no lo superan entre los dos', async () => {
      const id = await seedAged(0, 45);
      const results = await Promise.allSettled([postpone(id, 30), postpone(id, 30)]);
      expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(results.find(({ status }) => status === 'rejected')).toMatchObject({ reason: LIMIT });
      expect(await daysFromCreation(id)).toBe(75);
    });
  });

  it('si falla la auditoría, el aplazamiento se revierte', async () => {
    const id = await seed(3);
    const before = await state(id);
    logWithin.mockRejectedValueOnce(new Error('auditoría caída'));
    await expect(postpone(id)).rejects.toThrow('auditoría caída');
    expect(await state(id)).toEqual(before);
  });

  it.each(['SIMULADO', 'CARGADO', 'REVERTIDO'] as const)(
    'no borra a mano un lote %s',
    async (status) => {
      const id = await seed(5, status);
      await expect(purge.purgeFiles(scopeA, id, actorId)).rejects.toMatchObject({
        status: 409,
        response: { code: 'MIGRATION_BATCH_FILES_NOT_PURGEABLE' },
      });
      expect(await state(id)).toMatchObject({ purged: false, staged: 2, files: FILES });
    },
  );

  it('ya purgado: borrar y aplazar responden MIGRATION_BATCH_PURGED', async () => {
    const id = await seed(5, 'CONCILIADO');
    await purge.purgeFiles(scopeA, id, actorId);
    for (const action of [() => purge.purgeFiles(scopeA, id, actorId), () => postpone(id)]) {
      await expect(action()).rejects.toMatchObject({
        status: 409,
        response: { code: 'MIGRATION_BATCH_PURGED' },
      });
    }
  });

  it('purgeWithinDays: solo sin purgar dentro del plazo, el más próximo primero', async () => {
    const inSix = await seed(6);
    const overdue = await seed(-1);
    const inTwo = await seed(2);
    await seed(8);
    await purge.purgeFiles(scopeA, await seed(1), actorId);

    const page = await batches.list(scopeA, 1, 2, 7);
    expect(page.data.map(({ id }) => id)).toEqual([overdue, inTwo]);
    expect(page.total).toBe(3);
    const next = await batches.list(scopeA, 2, 2, 7);
    expect(next.data.map(({ id }) => id)).toEqual([inSix]);
    expect((await batches.list(scopeA, 1, 20)).total).toBe(5);

    // CA-7: aplazarlo quita el aviso.
    await postpone(inTwo);
    expect((await batches.list(scopeA, 1, 20, 7)).data.map(({ id }) => id)).toEqual([
      overdue,
      inSix,
    ]);
  });

  it('aislamiento: ni otro schema ni otro tenant_id ven, aplazan, borran o purgan el lote', async () => {
    const id = await seed(-1);
    const own = await seed(-1, 'PROMOVIDO', scopeB);
    for (const scope of [scopeB, { ...scopeA, tenantId: scopeB.tenantId }]) {
      for (const action of [
        () => purge.purgeFiles(scope, id, actorId),
        () => postpone(id, 7, scope),
      ]) {
        await expect(action()).rejects.toMatchObject({ status: 404 });
      }
    }
    await expect(purge.purgeTenant(scopeB)).resolves.toBe(1);
    expect(await state(own, scopeB)).toMatchObject({ purged: true });
    expect(await state(id)).toMatchObject({ purged: false, staged: 2, files: FILES });
    expect((await batches.list(scopeB, 1, 20, 7)).total).toBe(0);
  });

  describe('supresión de un titular del lote (H2)', () => {
    const participant = new MigrationTitularErasureParticipant(
      new ConfigService({
        PII_ENCRYPTION_KEY: '9a'.repeat(32),
        MFA_ENCRYPTION_KEY: '8b'.repeat(32),
        PII_HASH_KEY: '7c'.repeat(32),
        NODE_ENV: 'test',
      }),
    );
    const erase = async (id: string) => {
      const [row] = await sql<{ subscriber: string }>(
        `SELECT promoted_entity_id::text AS subscriber FROM migration_staging_records
          WHERE batch_id = $1 LIMIT 1`,
        [id],
      );
      return TenantContext.run({ ...scopeA, tenantSlug: 'migr-purge' }, () =>
        runInTenantSchema(ds, scopeA.schemaName, (qr) =>
          participant.apply(
            { partyId: null, subscriberIds: [row!.subscriber], expedienteIds: [], userIds: [] },
            qr,
            'apply',
          ),
        ),
      );
    };

    it('el borrado adelantado no se puede aplazar, tampoco si el lote ya se había aplazado', async () => {
      const id = await seed(5);
      await postpone(id, 30);
      await erase(id);
      await expect(postpone(id)).rejects.toMatchObject({
        status: 409,
        response: { code: 'MIGRATION_BATCH_ERASURE_PENDING' },
      });
      await expect(purge.purgeTenant(scopeA, new Date(Date.now() + 5_000))).resolves.toBe(1);
      expect(await state(id)).toMatchObject({ purged: true, staged: 0, files: 0 });
    });

    it('carrera: suprimir durante el borrado manual espera sin interbloqueo', async () => {
      const id = await seed(5);
      const held = holdStorage();
      const manual = purge.purgeFiles(scopeA, id, actorId);
      await held.arrived;
      const erasing = erase(id);
      await untilBlocked();
      held.open();
      await expect(manual).resolves.toMatchObject({ id });
      expect((await erasing).every(({ residual }) => residual === 0)).toBe(true);
      expect(await state(id)).toMatchObject({ purged: true, staged: 0, files: 0 });
    });
  });
});
