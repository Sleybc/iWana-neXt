import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { resolveMigrationDbCredentials, TenantContext } from '@iwana/db';
import { ScheduleEventStatus, WfmWorkType } from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import type { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import { WfmDashboardService } from '../services/wfm-dashboard.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;

// Reloj fijo: 15:00 en Bogotá del 2026-12-15 (20:00Z). Bogotá no tiene horario de verano.
const NOW = new Date('2026-12-15T20:00:00.000Z');

/** Inicio de cada evento y si cuenta como «hoy» (día civil de Bogotá) y como «próximos 7 días». */
const EVENTS = [
  // Medianoche de Bogotá del 15 = 05:00Z. En UTC, antes de ella ya era el 15.
  // Cada visita dura una hora: la que empieza antes de medianoche toca «hoy».
  { key: 'beforeMidnight', start: '2026-12-15T04:59:59.999Z', today: true, upcoming: false },
  { key: 'midnight', start: '2026-12-15T05:00:00.000Z', today: true, upcoming: false },
  { key: 'atNow', start: '2026-12-15T20:00:00.000Z', today: true, upcoming: false },
  // 20:00 de Bogotá es ya el día siguiente en UTC.
  { key: 'evening20h', start: '2026-12-16T01:00:00.000Z', today: true, upcoming: true },
  { key: 'lastMs', start: '2026-12-16T04:59:59.999Z', today: true, upcoming: true },
  { key: 'nextMidnight', start: '2026-12-16T05:00:00.000Z', today: false, upcoming: true },
  // 00:30 de Bogotá del día siguiente.
  { key: 'nextHalfPast', start: '2026-12-16T05:30:00.000Z', today: false, upcoming: true },
  // Siete días civiles después, mismo tiempo desde la medianoche: 15:00 de Bogotá del 22.
  { key: 'plus7', start: '2026-12-22T20:00:00.000Z', today: false, upcoming: true },
  { key: 'plus7After', start: '2026-12-22T20:00:00.001Z', today: false, upcoming: false },
] as const;

/**
 * Riesgo 39 (BZ1): «hoy» y «próximos 7 días» del resumen de agenda son del día civil de la empresa.
 * Postgres real, schema de tenant efímero con la cadena de migraciones vigente, servicio real y
 * solo la zona simulada por su puerto. Se corre con TZ=UTC y TZ=America/Bogota con el mismo resultado.
 */
describeWithDb('Resumen de agenda: «hoy» en la zona de la empresa (PostgreSQL real)', () => {
  let dataSource: DataSource;
  const tenant = { id: randomUUID(), schema: ephemeralSchemaName('tenant_wfm_today_') };
  const actorId = randomUUID();

  async function createTenant(): Promise<void> {
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [
        tenant.id,
        'WFM resumen hoy sintético',
        `wfm-today-${tenant.id.slice(0, 8)}`,
        tenant.schema,
        'wfm-today@example.invalid',
      ],
    );
    await dataSource.query(`CREATE SCHEMA ${quote(tenant.schema)}`);
    const tenantDataSource = createTenantDataSource(
      dataSource,
      tenant.schema,
      `it-${tenant.schema}`,
    );
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
  }

  beforeAll(async () => {
    const databaseName = process.env['DB_NAME'] ?? 'iwana';
    if (!allowedDatabaseName.test(databaseName)) {
      throw new Error('Integración resumen de agenda: DB_NAME debe ser test o iwana_it_*.');
    }
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? '127.0.0.1',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5433', 10),
      username: credentials.username,
      password: credentials.password,
      database: databaseName,
      synchronize: false,
      logging: false,
      extra: { max: 3, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await createTenant();

    for (const event of EVENTS) {
      const end = new Date(new Date(event.start).getTime() + 3_600_000).toISOString();
      await dataSource.query(
        `INSERT INTO ${quote(tenant.schema)}.schedule_events
           (id, tenant_id, type, status, title, scheduled_start_at, scheduled_end_at,
            assigned_user_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
        [
          randomUUID(),
          tenant.id,
          WfmWorkType.SUPPORT,
          ScheduleEventStatus.SCHEDULED,
          `Evento sintético ${event.key}`,
          event.start,
          end,
          actorId,
        ],
      );
    }
  });

  afterAll(async () => {
    jest.useRealTimers();
    if (!dataSource?.isInitialized) return;
    try {
      try {
        await dataSource.query(`DROP SCHEMA IF EXISTS ${quote(tenant.schema)} CASCADE`);
      } finally {
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenant.id]);
      }
    } finally {
      await dataSource.destroy();
    }
  });

  async function summaryAt(now: Date) {
    const port = { getTimezone: async () => 'America/Bogota' } as WfmTenantSettingsReadPort;
    const service = new WfmDashboardService(dataSource, port);
    // Solo `Date` se simula: el pool de Postgres sigue con temporizadores reales.
    jest.useFakeTimers({
      now,
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
    try {
      return await TenantContext.run(
        {
          tenantId: tenant.id,
          schemaName: tenant.schema,
          tenantSlug: `it-${tenant.id.slice(0, 8)}`,
        },
        () => service.getSummary(),
      );
    } finally {
      jest.useRealTimers();
    }
  }

  it('«hoy» es el día de Bogotá: cuenta las 20:00, los bordes y la que viene de ayer, no las 00:30 siguientes', async () => {
    const summary = await summaryAt(NOW);

    // beforeMidnight, midnight, atNow, evening20h y lastMs; no nextMidnight ni nextHalfPast.
    expect(summary.todayCount).toBe(EVENTS.filter((event) => event.today).length);
    expect(summary.todayCount).toBe(5);
  });

  it('«próximos 7 días» incluye el borde de siete días civiles y excluye un milisegundo después', async () => {
    const summary = await summaryAt(NOW);

    // evening20h, lastMs, nextMidnight, nextHalfPast y plus7; atNow no es posterior a «ahora».
    expect(summary.upcomingCount).toBe(EVENTS.filter((event) => event.upcoming).length);
    expect(summary.upcomingCount).toBe(5);
  });
});
