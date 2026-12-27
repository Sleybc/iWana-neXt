/**
 * Historial por tarjetas contra PostgreSQL real: el conteo del resumen es el total que recorre el
 * listado (y el de la exportación) con el mismo intervalo, en plataforma y por empresa.
 *
 * La auditoría de plataforma es append-only: su siembra corre en una transacción que se revierte.
 *
 * Ejecutar:
 *   IWANA_DB_INTEGRATION_AVAILABLE=true DB_NAME=test pnpm --filter @iwana/api exec jest \
 *     --config jest.integration.config.js audit-history
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { Body, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { DataSource, type QueryRunner } from 'typeorm';
import {
  AuditLog,
  dataSourceOptions,
  PlatformAuditLog,
  PlatformUser,
  User,
  runInTenantSchema,
  TenantContext,
} from '@iwana/db';
import {
  AccessPermissionKey,
  AUDIT_HISTORY_GROUPS,
  AUDIT_HISTORY_PARTS,
  AuditAction,
  deriveAuditSeverity,
  type AuditHistoryGroup,
  type AuditHistoryPart,
  type AuditHistorySummary,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../packages/database/test/ephemeral-schema';
import { AuditActorResolver } from './audit-actor.resolver';
import { declareAuditChanges } from './audit-changed-fields';
import { AUDIT_CHANGED_FIELDS_KEY, splitChangedFields } from './audit-changed-fields.storage';
import { AuditInterceptor } from './audit.interceptor';
import { AUDIT_ENTITY_KEY } from './decorators/audit-entity.decorator';
import { AuditQueryService } from './audit-query.service';
import { AuditService } from './audit.service';
import { sanitizeAuditPayload } from './audit-sanitize.policy';
import { PlatformAuditService } from './platform-audit.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;

type Json = Record<string, unknown> | null;
interface Event {
  action: AuditAction;
  old: Json;
  new: Json;
}

const update = (old: Json, next: Json): Event => ({ action: AuditAction.UPDATE, old, new: next });

function listed(changedFields: string[], next: Json): Event {
  return update(null, { ...next, [AUDIT_CHANGED_FIELDS_KEY]: changedFields });
}

/** `UPDATE` con y sin campo sensible, con nulos, ausentes y valores que el saneado retira. */
const UPDATES: Event[] = [
  update({ role: 'NOC' }, { role: 'ADMIN' }),
  update({ mfaEnabled: true }, { mfaEnabled: false }),
  update({ isActive: true }, { isActive: false }),
  update(null, { status: 'ACTIVE' }),
  update({ status: 'ACTIVE' }, null),
  update({}, { status: null }),
  update({ status: 'ACTIVE' }, { status: 'ACTIVE' }),
  update(null, { note: 'x' }),
  update(null, null),
  update({ name: 'a' }, { name: 'b' }),
  update({ plan: 'a' }, { plan: 'b', status: 'ACTIVE' }),
  update({ password: 'x' }, { password: 'y' }),
  update({ password: false }, { password: true }),
  update({ email: 'a@example.invalid' }, { email: 'b@example.invalid' }),
  update({ email: 'a@example.invalid' }, { email: null }),
  update({ note: 'a' }, { note: 'b' }),
  update({ mfaRequired: true }, { mfaRequired: false }),
  update({ mfa_required_all: true }, { mfa_required_all: false }),
  listed(['mfaRequired'], null),
  listed(['mfa_required_all'], { note: 'x' }),
  listed(['permissions'], { note: 'x' }),
  listed(['accessProfiles'], null),
  // Con lista guardada: manda la lista, no lo que traigan los valores.
  listed(['name'], { name: 'b', status: 'ACTIVE' }),
  listed([], { status: 'ACTIVE', isActive: true }),
  listed(['status'], { note: 'x' }),
  listed(['isActive'], null),
  listed(['password'], null),
  listed(['email'], { status: 'ACTIVE' }),
  listed(['firstName', 'lastName'], null),
  listed(['note'], { role: 'ADMIN' }),
];

const EVENTS: Event[] = [
  ...Object.values(AuditAction)
    .filter((action) => action !== AuditAction.UPDATE)
    .map((action) => ({ action, old: null, new: null })),
  ...UPDATES,
];

/** Campos que `computeDiff` de la consola da por cambiados. */
function diffKeys(before: Json, after: Json): string[] {
  return Object.keys({ ...before, ...after }).filter(
    (key) => !before || !after || JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );
}

const severity = ({ action, old, new: next }: Event) => {
  const { newValue, changedFields } = splitChangedFields(sanitizeAuditPayload(next));
  return deriveAuditSeverity(
    action,
    changedFields ?? diffKeys(sanitizeAuditPayload(old), newValue),
  );
};

const FILTERS: Array<{ group?: AuditHistoryGroup; part?: AuditHistoryPart }> = [
  ...AUDIT_HISTORY_GROUPS.map((group) => ({ group })),
  ...AUDIT_HISTORY_GROUPS.flatMap((group) =>
    AUDIT_HISTORY_PARTS[group].map((part) => ({ group, part })),
  ),
  ...AUDIT_HISTORY_PARTS.total.map((part) => ({ part })),
];

const expected = (summary: AuditHistorySummary, group?: AuditHistoryGroup, part?: string) => {
  if (!part) return summary.groups[group!];
  return (summary.parts[group ?? 'total'] as Record<string, number>)[part];
};

const FROM = '2026-12-10T12:00:00.250Z';
const TO = '2026-12-11T12:00:00.250Z';
const PREVIOUS_FROM = '2026-12-09T12:00:00.250Z';

/** Marcas con microsegundos en los bordes del intervalo y del periodo anterior. */
const EDGES: Array<[at: string, where: 'current' | 'previous' | 'out']> = [
  ['2026-12-10T12:00:00.250000Z', 'current'],
  ['2026-12-11T12:00:00.250000Z', 'current'],
  ['2026-12-11T12:00:00.250001Z', 'out'],
  ['2026-12-10T12:00:00.249999Z', 'previous'],
  ['2026-12-09T12:00:00.250000Z', 'previous'],
  ['2026-12-09T12:00:00.249999Z', 'out'],
];

/** Cada evento dos veces dentro del intervalo, con empates de fecha; los bordes, con `DELETE`. */
function seedPlan(): Array<Event & { at: string; where: string }> {
  const inside = [...EVENTS, ...EVENTS].map((event, index) => ({
    ...event,
    at: `2026-12-10T13:00:${String(index % 30).padStart(2, '0')}.123456Z`,
    where: 'current',
  }));
  const before = EVENTS.slice(0, 15).map((event) => ({
    ...event,
    at: '2026-12-09T20:00:00.000Z',
    where: 'previous',
  }));
  const edges = EDGES.map(([at, where]) => ({
    action: AuditAction.DELETE,
    old: null,
    new: null,
    at,
    where,
  }));
  return [...inside, ...before, ...edges];
}

const SEED = seedPlan();
const CURRENT = SEED.filter((row) => row.where === 'current');
const PREVIOUS = SEED.filter((row) => row.where === 'previous');

const tenantActor = () => ({
  id: randomUUID(),
  type: 'tenant' as const,
  ipAddress: null,
  userAgent: null,
});

interface History {
  summary: (query: Record<string, unknown>) => Promise<AuditHistorySummary>;
  query: (
    query: Record<string, unknown>,
  ) => Promise<{ data: Array<{ id: string }>; nextCursor: string | null; total: number }>;
  exportCsv: (query: Record<string, unknown>) => Promise<{ rowCount: number; csv: string }>;
}

function itBehavesLikeHistory(history: () => History, scope: () => Record<string, unknown>) {
  const range = () => ({ ...scope(), fromDate: FROM, toDate: TO });

  async function walk(query: Record<string, unknown>) {
    const ids: string[] = [];
    let cursor: string | undefined;
    let total = -1;
    do {
      const page = await history().query({ ...query, limit: 7, ...(cursor ? { cursor } : {}) });
      ids.push(...page.data.map((entry) => entry.id));
      cursor = page.nextCursor ?? undefined;
      total = page.total;
    } while (cursor);
    expect(new Set(ids).size).toBe(ids.length);
    return { rows: ids.length, total };
  }

  it('cuenta el intervalo inclusivo y el periodo anterior, y clasifica como la consola', async () => {
    const summary = await history().summary(range());

    expect(summary).toMatchObject({ from: FROM, to: TO, previousFrom: PREVIOUS_FROM });
    expect(summary.total).toBe(CURRENT.length);
    for (const level of AUDIT_HISTORY_PARTS.total) {
      const wanted = level === 'normal' ? 'info' : level;
      expect([level, summary.parts.total[level]]).toEqual([
        level,
        CURRENT.filter((row) => severity(row) === wanted).length,
      ]);
    }
    expect(summary.parts.critical.sensitiveChanges).toBe(
      CURRENT.filter((row) => row.action === AuditAction.UPDATE && severity(row) === 'critical')
        .length,
    );
    expect(summary.previous?.total).toBe(PREVIOUS.length);
    expect(summary.previous?.critical).toBe(
      PREVIOUS.filter((row) => severity(row) === 'critical').length,
    );
  });

  it('la importancia calculada sobre lo que devuelve la fila coincide con el conteo SQL', async () => {
    const summary = await history().summary(range());
    const { data } = await history().query({ ...range(), limit: 100 });
    const painted = data.map((entry) => {
      const { action, oldValue, newValue, changedFields } = entry as unknown as {
        action: AuditAction;
        oldValue: Json;
        newValue: Json;
        changedFields: string[] | null;
      };
      return deriveAuditSeverity(action, changedFields ?? diffKeys(oldValue, newValue));
    });

    expect(data).toHaveLength(summary.total);
    // Las filas sembradas traen contraseñas y correos sin sanear: la lectura no los devuelve.
    expect(JSON.stringify(data)).not.toContain('example.invalid');
    expect(JSON.stringify(data)).not.toContain(AUDIT_CHANGED_FIELDS_KEY);
    for (const level of AUDIT_HISTORY_PARTS.total) {
      const wanted = level === 'normal' ? 'info' : level;
      expect([level, painted.filter((value) => value === wanted).length]).toEqual([
        level,
        summary.parts.total[level],
      ]);
    }
  });

  it('las partes suman su grupo y el reparto suma el total', async () => {
    const summary = await history().summary(range());
    const sum = (counts: object) => Object.values(counts).reduce((a, b) => a + (b as number), 0);

    for (const group of AUDIT_HISTORY_GROUPS) {
      expect([group, sum(summary.parts[group])]).toEqual([group, summary.groups[group]]);
    }
    expect(sum(summary.parts.total)).toBe(summary.total);
    expect(summary.groups.critical).toBe(summary.parts.total.critical);
  });

  it.each(FILTERS)('listado y exportación de %o coinciden con el resumen', async (filter) => {
    const summary = await history().summary(range());
    const count = expected(summary, filter.group, filter.part);
    const listed = await walk({ ...range(), ...filter });
    const exported = await history().exportCsv({ ...range(), ...filter });

    expect(count).toBeGreaterThan(0);
    expect(listed).toEqual({ rows: count, total: count });
    expect(exported.rowCount).toBe(count);
  });

  it('la exportación filtrada trae las mismas filas que el listado, y sin filtro todas', async () => {
    const filter = { ...range(), group: 'critical', part: 'sensitiveChanges' };
    const listed = await history().query({ ...filter, limit: 100 });
    const exported = await history().exportCsv(filter);
    const csvIds = exported.csv
      .split('\r\n')
      .slice(1)
      .map((line) => line.split('","')[3]);

    expect(csvIds).toEqual(
      listed.data.map((entry) => (entry as unknown as { entityId: string }).entityId),
    );
    expect((await history().exportCsv(range())).rowCount).toBe(CURRENT.length);
  });

  it('el intervalo que devuelve el resumen de 24h sirve tal cual en listado y exportación', async () => {
    const summary = await history().summary({ ...scope(), window: '24h' });
    const echoed = { ...scope(), fromDate: summary.from, toDate: summary.to };

    expect((await history().query(echoed)).total).toBe(summary.total);
    expect((await history().exportCsv(echoed)).rowCount).toBe(summary.total);
  });

  it('solo con toDate no hay periodo anterior', async () => {
    const summary = await history().summary({ ...scope(), toDate: TO });

    expect(summary).toMatchObject({ from: null, previousFrom: null, previous: null });
    expect((await history().query({ ...scope(), toDate: TO })).total).toBe(summary.total);
  });

  it('una parte fuera de su grupo se rechaza', async () => {
    await expect(history().query({ group: 'access', part: 'passwords' })).rejects.toThrow(
      'La parte no pertenece al grupo',
    );
  });
}

const actors = {
  resolveMany: async () => new Map(),
  systemActor: () => ({ id: null, type: 'system', displayName: 'Sistema' }),
  unknownActor: (id: string) => ({ id, type: 'unknown', displayName: id }),
} as unknown as AuditActorResolver;

const buildDataSource = async () => {
  const dataSource = new DataSource({
    ...dataSourceOptions,
    entities: [AuditLog, PlatformAuditLog, PlatformUser, User],
    migrations: [],
    logging: false,
    extra: { ...dataSourceOptions.extra, max: 4, min: 1 },
  });
  return dataSource.initialize();
};

describeWithDb('Historial de plataforma por tarjetas, PostgreSQL real', () => {
  const entityType = `ItHist${randomBytes(4).toString('hex')}`;
  let dataSource: DataSource;
  let queryRunner: QueryRunner;
  let service: PlatformAuditService;

  beforeAll(async () => {
    dataSource = await buildDataSource();
    queryRunner = dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    service = new PlatformAuditService(queryRunner.manager as unknown as DataSource, actors);

    const insert = (action: AuditAction, old: Json, next: Json, at: string) =>
      queryRunner.query(
        `INSERT INTO public.platform_audit_logs
           (id, action, entity_type, entity_id, old_value, new_value, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [randomUUID(), action, entityType, randomUUID(), old, next, at],
      );
    for (const row of SEED) await insert(row.action, row.old, row.new, row.at);
    // Dentro de la ventana móvil de 24h.
    await insert(AuditAction.LOGIN, null, null, new Date(Date.now() - 3_600_000).toISOString());
  });

  afterAll(async () => {
    if (queryRunner?.isTransactionActive) await queryRunner.rollbackTransaction();
    await queryRunner?.release();
    await dataSource?.destroy();
  });

  itBehavesLikeHistory(
    () => service as unknown as History,
    () => ({ entityType }),
  );
});

describeWithDb('Historial por empresa por tarjetas, PostgreSQL real', () => {
  let dataSource: DataSource;
  let service: AuditQueryService;
  const companies = [0, 1].map(() => ({
    tenantId: randomUUID(),
    schemaName: ephemeralSchemaName('tenant_hist_'),
    tenantSlug: `audit-hist-${randomBytes(4).toString('hex')}`,
  }));
  const [own, other] = companies as [(typeof companies)[0], (typeof companies)[0]];

  beforeAll(async () => {
    dataSource = await buildDataSource();
    for (const company of companies) {
      await dataSource.query(
        `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
         VALUES ($1, 'Historial sintético', $2, $3, 'ACTIVE', 'audit-hist@example.invalid')`,
        [company.tenantId, company.tenantSlug, company.schemaName],
      );
      await dataSource.query(`CREATE SCHEMA "${company.schemaName}"`);
      const tenantDataSource = createTenantDataSource(
        dataSource,
        company.schemaName,
        company.tenantSlug,
      );
      await tenantDataSource.initialize();
      try {
        await applyTenantMigrationsInOrder(tenantDataSource);
      } finally {
        await tenantDataSource.destroy();
      }
      await runInTenantSchema(dataSource, company.schemaName, async (qr) => {
        const rows = [
          ...SEED,
          {
            action: AuditAction.LOGIN,
            old: null,
            new: null,
            at: new Date(Date.now() - 3_600_000).toISOString(),
          },
        ];
        for (const row of rows) {
          await qr.query(
            `INSERT INTO audit_logs
               (id, tenant_id, action, entity_type, entity_id, old_value, new_value, created_at)
             VALUES ($1, $2, $3, 'User', $4, $5, $6, $7)`,
            [randomUUID(), company.tenantId, row.action, randomUUID(), row.old, row.new, row.at],
          );
        }
      });
    }
    service = new AuditQueryService(
      dataSource,
      actors,
      new AuditService(dataSource, {} as never),
      new PlatformAuditService(dataSource, actors),
    );
  }, 180_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      for (const company of companies) {
        await dataSource.query(`DROP SCHEMA IF EXISTS "${company.schemaName}" CASCADE`);
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [company.tenantId]);
      }
    } finally {
      await dataSource.destroy();
    }
  });

  const scoped = (company: typeof own): History => ({
    summary: (query) => TenantContext.run(company, () => service.summary(query)),
    query: (query) => TenantContext.run(company, () => service.query(query)),
    exportCsv: (query) => TenantContext.run(company, () => service.exportCsv(query, tenantActor())),
  });

  itBehavesLikeHistory(
    () => scoped(own),
    () => ({}),
  );

  it('la otra empresa, con la misma siembra, no se cuela en los conteos', async () => {
    const query = { fromDate: FROM, toDate: TO };
    const mine = await scoped(own).query({ ...query, limit: 100 });
    const theirs = await scoped(other).query({ ...query, limit: 100 });

    expect((await scoped(own).summary(query)).total).toBe(CURRENT.length);
    const foreign = new Set(theirs.data.map((entry) => entry.id));
    expect(mine.data.some((entry) => foreign.has(entry.id))).toBe(false);
  });

  it('el archivo de una empresa no trae filas de otra y la descarga queda auditada', async () => {
    const [theirs] = await runInTenantSchema(dataSource, other.schemaName, (qr) =>
      qr.query(`SELECT entity_id FROM audit_logs WHERE entity_type = 'User' LIMIT 1`),
    );
    const actorId = randomUUID();
    const exports = (schemaName: string) =>
      runInTenantSchema(dataSource, schemaName, (qr) =>
        qr.query(
          `SELECT action, new_value FROM audit_logs
            WHERE entity_type = 'AuditExport' AND user_id = $1`,
          [actorId],
        ),
      );

    const exported = await TenantContext.run(own, () =>
      service.exportCsv({ entityId: theirs.entity_id }, { ...tenantActor(), id: actorId }),
    );

    expect(exported.rowCount).toBe(0);
    expect(await exports(own.schemaName)).toEqual([
      {
        action: 'LIST_ACCESS',
        new_value: expect.objectContaining({
          totalServed: 0,
          truncated: false,
          entityIdApplied: true,
        }),
      },
    ]);
    expect(await exports(other.schemaName)).toEqual([]);
  });

  it('la descarga desde plataforma queda en la empresa y en plataforma, o en ninguna', async () => {
    const actor = {
      id: randomUUID(),
      type: 'platform' as const,
      ipAddress: '203.0.113.7',
      userAgent: 'Navegador sintético',
    };
    const inTenantLog = () =>
      runInTenantSchema(dataSource, own.schemaName, (qr) =>
        qr.query(
          `SELECT ip_address, user_agent, new_value ->> 'actorType' AS actor_type
             FROM audit_logs WHERE entity_type = 'AuditExport' AND user_id = $1`,
          [actor.id],
        ),
      );
    const inPlatformLog = () =>
      dataSource.query(
        `SELECT entity_id, ip_address, new_value ->> 'actorType' AS actor_type
           FROM public.platform_audit_logs WHERE entity_type = 'AuditExport' AND user_id = $1`,
        [actor.id],
      );
    const failing = new AuditQueryService(
      dataSource,
      actors,
      new AuditService(dataSource, {} as never),
      { logWithin: () => Promise.reject(new Error('plataforma caída')) } as never,
    );

    await expect(TenantContext.run(own, () => failing.exportCsv({}, actor))).rejects.toThrow(
      'plataforma caída',
    );
    expect(await inTenantLog()).toEqual([]);

    await TenantContext.run(own, () => service.exportCsv({}, actor));

    expect(await inTenantLog()).toEqual([
      { ip_address: null, user_agent: null, actor_type: 'platform' },
    ]);
    expect(await inPlatformLog()).toEqual([
      { entity_id: own.tenantId, ip_address: '203.0.113.7', actor_type: 'platform' },
    ]);
  });

  it('el listado nombra por su categoría al personal de plataforma', async () => {
    const platformId = randomUUID();
    await dataSource.query(
      `INSERT INTO public.platform_users (id, email, email_hmac, password_hash, role, first_name)
       VALUES ($1, $2, $3, $4, 'IWANA_SUPPORT', 'Persona')`,
      [platformId, `${platformId}@example.invalid`, platformId.replace(/-/g, ''), 'x'.repeat(60)],
    );
    const reader = new AuditQueryService(
      dataSource,
      new AuditActorResolver(dataSource),
      new AuditService(dataSource, {} as never),
      new PlatformAuditService(dataSource, actors),
    );
    try {
      await TenantContext.run(own, () =>
        reader.exportCsv({}, { ...tenantActor(), id: platformId, type: 'platform' }),
      );
      const { data } = await TenantContext.run(own, () => reader.query({ userId: platformId }));

      expect(data.map((entry) => entry.actor)).toEqual([
        { id: platformId, type: 'platform', displayName: 'Soporte iWana' },
      ]);
    } finally {
      await dataSource.query('DELETE FROM public.platform_users WHERE id = $1', [platformId]);
    }
  });

  it('los registros guardados con costos se leen sin ellos si falta el permiso, y no cambian', async () => {
    const COST = '73.19';
    const line = { movementId: randomUUID(), quantity: '2.00', unitCost: COST };
    const taxes = [{ code: 'IVA', baseAmount: COST, taxAmount: COST }];
    const rows: Array<[string, Json, Json]> = [
      ['Inventory', { averageCost: COST }, { name: 'x', averageCost: COST, standardCost: COST }],
      ['Inventory', null, { lines: [line], taxes, payableAmount: COST }],
      ['Inventory', null, { movementResult: { lines: [line] } }],
      ['Purchasing', null, { amount: COST, lines: [{ unitCost: COST, lineAmount: COST }], taxes }],
      ['Purchasing', null, { receipt: { receiptNumber: 'REC-1' }, lines: [line] }],
      [
        'BillingDocuments',
        null,
        {
          installationBreakdown: {
            items: [
              { valueSource: 'COSTO_PROMEDIO', unitReferenceValue: COST, referenceValue: COST },
            ],
            realValue: COST,
          },
        },
      ],
      ['Plans', null, { amount: COST, unitCost: COST }],
    ];
    const entityId = randomUUID();
    const stored = () =>
      runInTenantSchema(dataSource, own.schemaName, (qr) =>
        qr.query(
          `SELECT id, old_value, new_value FROM audit_logs WHERE entity_id = $1 ORDER BY id`,
          [entityId],
        ),
      );
    await runInTenantSchema(dataSource, own.schemaName, async (qr) => {
      for (const [entityType, old, next] of rows) {
        await qr.query(
          `INSERT INTO audit_logs
             (id, tenant_id, action, entity_type, entity_id, old_value, new_value, created_at)
           VALUES ($1, $2, 'CREATE', $3, $4, $5, $6, '2020-01-01T00:00:00Z')`,
          [randomUUID(), own.tenantId, entityType, entityId, old, next],
        );
      }
    });
    const before = await stored();
    const read = async (permissions?: AccessPermissionKey[]) => {
      const { data } = await TenantContext.run(own, () => service.query({ entityId }, permissions));
      expect(data).toHaveLength(rows.length);
      return data.filter((entry) => JSON.stringify(entry).includes(COST));
    };

    expect((await read()).map((entry) => entry.entityType)).toEqual(['Plans']);
    const purchasing = await read([AccessPermissionKey.INVENTORY_PURCHASING_READ]);
    expect(purchasing.map((entry) => entry.entityType).sort()).toEqual(['Plans', 'Purchasing']);
    expect(purchasing.some((entry) => entry.newValue?.['receipt'])).toBe(false);
    expect(await read([AccessPermissionKey.INVENTORY_COSTS_READ])).toHaveLength(rows.length);

    const exported = await scoped(own).exportCsv({ entityId });
    expect(exported.rowCount).toBe(rows.length);
    expect(exported.csv).not.toContain(COST);
    expect(await stored()).toEqual(before);
  });
});

describeWithDb('Clasificación por campos cambiados, de la petición a la tarjeta', () => {
  let dataSource: DataSource;
  let queryRunner: QueryRunner;
  let service: PlatformAuditService;
  let interceptor: AuditInterceptor;
  let writes: Array<Promise<void>>;
  let entity: string;

  beforeAll(async () => {
    dataSource = await buildDataSource();
  });
  beforeEach(async () => {
    queryRunner = dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    service = new PlatformAuditService(queryRunner.manager as unknown as DataSource, actors);
    writes = [];
    interceptor = new AuditInterceptor(
      {} as AuditService,
      {
        log: (entry: Parameters<PlatformAuditService['log']>[0]) => {
          writes.push(service.log(entry));
          return Promise.resolve();
        },
      } as unknown as PlatformAuditService,
      {
        getAllAndOverride: (key: string) => (key === AUDIT_ENTITY_KEY ? entity : undefined),
      } as unknown as Reflector,
    );
  });
  afterEach(async () => {
    if (queryRunner?.isTransactionActive) await queryRunner.rollbackTransaction();
    await queryRunner?.release();
  });
  afterAll(async () => {
    await dataSource?.destroy();
  });

  const company = { name: 'Empresa sintética', status: 'ACTIVE', isActive: true };

  /** Pasa una petición por el interceptor y devuelve la fila guardada y su clasificación. */
  class WithBody {
    handler(@Body() _body: unknown) {}
  }
  class WithoutBody {
    handler() {}
  }

  async function patch(body: unknown, response: object = { ...company }, route = WithBody) {
    const entityType = `ItChg${randomBytes(4).toString('hex')}`;
    entity = entityType;
    const request = {
      method: 'PATCH',
      params: { id: randomUUID() },
      headers: {},
      user: { sub: randomUUID(), type: 'platform' },
      body,
    };
    const context = {
      getType: () => 'http',
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => route.prototype.handler,
      getClass: () => route,
    } as unknown as ExecutionContext;

    await lastValueFrom(interceptor.intercept(context, { handle: () => of({ data: response }) }));
    await Promise.all(writes);

    const rows: Array<{ new_value: Json }> = await queryRunner.query(
      `SELECT new_value FROM public.platform_audit_logs WHERE entity_type = $1`,
      [entityType],
    );
    expect(rows).toHaveLength(1);
    return read(entityType, rows[0]!.new_value);
  }

  async function read(entityType: string, stored: Json) {
    const filter = { entityType };
    const { data } = await service.query(filter);
    const summary = await service.summary(filter);
    const entry = data[0]!;
    const level = deriveAuditSeverity(
      entry.action,
      entry.changedFields ?? diffKeys(entry.oldValue, entry.newValue),
    );
    const part = level === 'info' ? 'normal' : level;

    // Tarjeta = filtro = exportación.
    expect(summary.parts.total[part]).toBe(1);
    expect((await service.query({ ...filter, part })).total).toBe(1);
    expect((await service.exportCsv({ ...filter, part })).rowCount).toBe(1);
    return { level, entry, stored };
  }

  it('renombrar una empresa es medio y no crítico', async () => {
    const { level, entry } = await patch({ name: 'Otro nombre' });

    expect(level).toBe('medium');
    expect(entry.changedFields).toEqual(['name']);
    expect(entry.newValue).toEqual(company);
  });

  it('suspender sin cuerpo, declarado por el servicio, es crítico', async () => {
    const before = { status: 'ACTIVE' };
    const response = declareAuditChanges({ ...company, status: 'SUSPENDED' }, before, {
      status: 'SUSPENDED',
    });

    const { level, entry } = await patch(undefined, response);

    expect(level).toBe('critical');
    expect(entry.changedFields).toEqual(['status']);
  });

  it('un formulario que reenvía el estado sin cambiarlo no es crítico', async () => {
    const response = declareAuditChanges(
      { ...company },
      { name: 'a', status: 'ACTIVE' },
      { name: 'b', status: 'ACTIVE' },
    );

    const { level, entry } = await patch({ name: 'b', status: 'ACTIVE' }, response);

    expect(level).toBe('medium');
    expect(entry.changedFields).toEqual(['name']);
  });

  it('una ruta sin @Body() no toma nombres del cuerpo que envía el cliente', async () => {
    const declared = declareAuditChanges(
      { ...company, status: 'INACTIVE' },
      { status: 'ACTIVE' },
      { status: 'INACTIVE' },
    );
    const withDeclaration = await patch({ x: 1 }, declared, WithoutBody);

    expect(withDeclaration.level).toBe('critical');
    expect(withDeclaration.entry.changedFields).toEqual(['status']);
  });

  it('sin @Body() ni declaración rige la regla anterior aunque llegue un cuerpo', async () => {
    const { level, entry, stored } = await patch({ x: 1 }, { ...company }, WithoutBody);

    expect(level).toBe('critical');
    expect(entry.changedFields).toBeNull();
    expect(stored).toEqual(company);
  });

  it.each(['mfaRequired', 'mfa_required_all'])('apagar %s es crítico', async (field) => {
    const response = declareAuditChanges({ id: 'x' }, { [field]: true }, { [field]: false });

    const { level } = await patch({ settings: {} }, response);

    expect(level).toBe('critical');
  });

  it('sin cuerpo ni declaración la fila se clasifica como antes', async () => {
    const { level, entry } = await patch({});

    expect(level).toBe('critical');
    expect(entry.changedFields).toBeNull();
  });

  it('acota las claves que escribe el cliente y nunca guarda sus valores', async () => {
    const body: Record<string, unknown> = {
      'clave rara@example.invalid': 1,
      [AUDIT_CHANGED_FIELDS_KEY]: ['status'],
      ['x'.repeat(61)]: 1,
    };
    for (let i = 0; i < 5000; i++) body[`campo${i}`] = 'valor-que-no-se-guarda';
    body['password'] = 'valor-que-no-se-guarda';

    const { level, entry, stored } = await patch(body);

    expect(level).toBe('critical');
    expect(entry.changedFields).toHaveLength(50);
    expect(entry.changedFields![0]).toBe('password');
    const row = JSON.stringify(stored);
    expect(row).not.toContain('valor-que-no-se-guarda');
    expect(row).not.toContain('example.invalid');
  });

  it.each([
    [['email'], 'medium'],
    [['firstName'], 'medium'],
    [['password'], 'critical'],
  ])('de oldValue y newValue sin sanear guarda solo los nombres %j (%s)', async (fields, level) => {
    const entityType = `ItChg${randomBytes(4).toString('hex')}`;
    const side = (value: string) =>
      Object.fromEntries(fields.map((field) => [field, `${value}@example.invalid`]));

    await service.log({
      action: AuditAction.UPDATE,
      entityType,
      entityId: randomUUID(),
      oldValue: side('antes'),
      newValue: side('despues'),
    });
    const rows: Array<{ old_value: Json; new_value: Json }> = await queryRunner.query(
      `SELECT old_value, new_value FROM public.platform_audit_logs WHERE entity_type = $1`,
      [entityType],
    );

    expect(rows[0]!.new_value).toEqual({ [AUDIT_CHANGED_FIELDS_KEY]: fields });
    expect(JSON.stringify(rows)).not.toContain('example.invalid');
    expect((await read(entityType, rows[0]!.new_value)).level).toBe(level);
  });
});
