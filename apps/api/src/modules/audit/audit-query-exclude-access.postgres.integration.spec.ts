/**
 * Historial de la empresa con `excludeAccessEvents` contra PostgreSQL real (riesgo 100): la campana
 * y el Inicio del portal piden los últimos eventos sin consultas a datos personales.
 */
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { AuditAction } from '@iwana/shared';
import { AuditLog, dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import { AuditActorResolver } from './audit-actor.resolver';
import { AuditQueryService } from './audit-query.service';
import { AuditService } from './audit.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../packages/database/test/ephemeral-schema';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;

describeWithDb('AuditQueryService.excludeAccessEvents con PostgreSQL real', () => {
  let dataSource: DataSource;
  let service: AuditQueryService;
  const tenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_axs_');
  const tenantContext = { tenantId, schemaName, tenantSlug: 'audit-axs-test' };
  const qSchema = () => `"${schemaName}"`;
  // Más consultas que cambios, como en una empresa real: antes la campana se quedaba corta.
  const actions = [
    AuditAction.LIST_ACCESS,
    AuditAction.RECORD_ACCESS,
    AuditAction.UPDATE,
    AuditAction.LIST_ACCESS,
    AuditAction.CREATE,
    AuditAction.RECORD_ACCESS,
    AuditAction.DELETE,
  ];

  const exporter = () => ({
    id: randomUUID(),
    type: 'tenant' as const,
    ipAddress: null,
    userAgent: null,
  });

  const run = <T>(fn: () => Promise<T>) => TenantContext.run(tenantContext, fn);

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [AuditLog],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 4, min: 1 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [
        tenantId,
        'Audit AXS sintético',
        `audit-axs-${tenantId.slice(0, 8)}`,
        schemaName,
        'audit-axs@example.invalid',
      ],
    );
    await dataSource.query(`CREATE SCHEMA ${qSchema()}`);
    const tenantDataSource = createTenantDataSource(
      dataSource,
      schemaName,
      `audit-axs-${tenantId.slice(0, 8)}`,
    );
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    await runInTenantSchema(dataSource, schemaName, async (qr) => {
      for (const [index, action] of actions.entries()) {
        await qr.manager.insert(AuditLog, {
          tenantId,
          userId: null,
          action,
          entityType: 'Subscriber',
          entityId: randomUUID(),
          createdAt: new Date(Date.UTC(2026, 11, 1, 0, index)),
        });
      }
    });

    service = new AuditQueryService(
      dataSource,
      {
        resolveMany: async () => new Map(),
        systemActor: () => ({ id: null, type: 'system', displayName: 'Sistema' }),
        unknownActor: (id: string) => ({ id, type: 'unknown', displayName: id }),
      } as unknown as AuditActorResolver,
      new AuditService(dataSource, {} as never),
      {} as never,
    );
  }, 180_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${qSchema()} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  it('el listado llena el límite sin consultas y el total las descuenta', async () => {
    const result = await run(() => service.query({ limit: 3, excludeAccessEvents: true }));

    expect(result.data.map((entry) => entry.action)).toEqual([
      AuditAction.DELETE,
      AuditAction.CREATE,
      AuditAction.UPDATE,
    ]);
    expect(result.total).toBe(3);
    expect(result.nextCursor).toBeNull();
  });

  it('sin el parámetro el listado conserva las consultas', async () => {
    const result = await run(() => service.query({ limit: 10 }));

    expect(result.total).toBe(actions.length);
  });

  it('la exportación aplica la misma exclusión, también junto a un filtro de acción', async () => {
    const excluded = await run(() => service.exportCsv({ excludeAccessEvents: true }, exporter()));
    const accessOnly = await run(() =>
      service.exportCsv({ action: AuditAction.LIST_ACCESS, excludeAccessEvents: true }, exporter()),
    );
    const updateOnly = await run(() =>
      service.exportCsv({ action: AuditAction.UPDATE, excludeAccessEvents: true }, exporter()),
    );

    expect(excluded.rowCount).toBe(3);
    expect(accessOnly.rowCount).toBe(0);
    expect(updateOnly.rowCount).toBe(1);
  });
});
