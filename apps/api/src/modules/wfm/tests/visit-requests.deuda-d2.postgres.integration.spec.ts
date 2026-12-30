import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  resolveMigrationDbCredentials,
  ScheduleEvent,
  TenantContext,
  VisitRequest,
} from '@iwana/db';
import {
  AccessPermissionKey,
  ScheduleEventStatus,
  UserRole,
  VisitRequestStatus,
  WfmWorkType,
  WorkOrderPriority,
  WorkOrderSourceContext,
} from '@iwana/shared';
import { AuditService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { ScheduleConflictService } from '../services/schedule-conflict.service';
import { ScheduleEventsService } from '../services/schedule-events.service';
import { VisitRequestsService } from '../services/visit-requests.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const schemaName = ephemeralSchemaName('tenant_wfm_deuda_d2_');
const tenantId = randomUUID();

const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;

/** ADR-120 deuda D2 (B-06, B-07, B-08) contra PostgreSQL real, sobre un schema tenant efímero. */
describeWithDb('WFM deuda D2 — alcance de sede, sede nula y auditoría (PostgreSQL real)', () => {
  let dataSource: DataSource;
  const actorId = randomUUID();
  const siteA = randomUUID();
  const siteB = randomUUID();
  const inactiveSite = randomUUID();
  const actor = {
    sub: actorId,
    role: UserRole.SALES,
    type: 'tenant',
    tenantId,
    schemaName,
    jti: randomUUID(),
  } as JwtPayload;
  const q = (table: string) => `${quote(schemaName)}.${quote(table)}`;
  const inTenant = <T>(operation: () => Promise<T>) =>
    TenantContext.run({ tenantId, schemaName, tenantSlug: 'wfm-deuda-d2-it' }, operation);

  const knownSites = new Map<string, boolean>([
    [siteA, true],
    [siteB, true],
    [inactiveSite, false],
  ]);
  /** Solo la sede A la cubre el perfil de sede del actor. */
  const evaluateSite = jest.fn(async ({ siteId }: { siteId: string }) =>
    siteId === siteA ? 'ALLOWED' : 'OUT_OF_SCOPE',
  );
  const sitePort = {
    findReferenceById: async (id: string) =>
      knownSites.has(id) ? { id, isActive: knownSites.get(id)! } : null,
  };

  let visitRequests: VisitRequestsService;
  let scheduleEvents: ScheduleEventsService;

  const auditRows = async (entityType: string, entityId: string) =>
    (await dataSource.query(
      `SELECT action, old_value, new_value FROM ${q('audit_logs')}
        WHERE entity_type = $1 AND entity_id = $2 ORDER BY created_at`,
      [entityType, entityId],
    )) as Array<{
      action: string;
      old_value: Record<string, unknown> | null;
      new_value: Record<string, unknown> | null;
    }>;

  const siteOf = async (table: string, id: string) =>
    (
      (await dataSource.query(
        `SELECT organization_site_id AS site FROM ${q(table)} WHERE id = $1`,
        [id],
      )) as Array<{ site: string | null }>
    )[0]?.site;

  const insertVisitRequest = async (siteId: string | null) => {
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO ${q('visit_requests')}
        (id, tenant_id, status, origin_context, work_type, priority, title,
         requested_by_user_id, origin_ref, organization_site_id)
       VALUES ($1, $2, $3, $4, $5, $6, 'Solicitud de integración D2', $7, $8, $9)`,
      [
        id,
        tenantId,
        VisitRequestStatus.PENDING,
        WorkOrderSourceContext.MANUAL,
        WfmWorkType.SUPPORT,
        WorkOrderPriority.NORMAL,
        actorId,
        `d2-${randomUUID()}`,
        siteId,
      ],
    );
    return id;
  };

  const insertEvent = async (siteId: string | null) => {
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO ${q('schedule_events')}
        (id, tenant_id, type, status, title, scheduled_start_at, scheduled_end_at,
         assigned_user_id, created_by, organization_site_id)
       VALUES ($1, $2, $3, $4, 'Evento de integración D2', '2099-10-20T15:00:00Z',
               '2099-10-20T16:00:00Z', $5, $5, $6)`,
      [id, tenantId, WfmWorkType.SUPPORT, ScheduleEventStatus.DRAFT, actorId, siteId],
    );
    return id;
  };

  beforeAll(async () => {
    const databaseName = process.env['DB_NAME'] ?? 'iwana';
    if (!allowedDatabaseName.test(databaseName)) {
      throw new Error('Integración WFM D2: DB_NAME debe ser test o iwana_it_*.');
    }
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? '127.0.0.1',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5433', 10),
      username: credentials.username,
      password: credentials.password,
      database: databaseName,
      schema: schemaName,
      entities: [AuditLog, VisitRequest, ScheduleEvent],
      migrations: [],
      synchronize: false,
      logging: false,
      extra: { max: 3, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'WFM deuda D2 sintético', $2, $3, 'ACTIVE', 'wfm-d2@example.invalid')`,
      [tenantId, `wfm-d2-${tenantId.slice(0, 8)}`, schemaName],
    );
    await dataSource.query(`CREATE SCHEMA ${quote(schemaName)}`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, `wfm-d2-${schemaName}`);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    const audit = new AuditService(dataSource, {} as never);
    visitRequests = new VisitRequestsService(
      dataSource,
      { getTimezone: async () => 'UTC' } as never,
      {} as never,
      {} as never,
      {} as never,
      {
        findDisplayNameByShortCode: async () => null,
        findDisplayNamesByIds: async () => new Map(),
      } as never,
      {} as never,
      { findExpedienteId: async () => null } as never,
      audit,
      { evaluateSite } as never,
      sitePort as never,
      {} as never,
    );
    scheduleEvents = new ScheduleEventsService(
      dataSource,
      { getTimezone: async () => 'UTC' } as never,
      {} as never,
      new ScheduleConflictService(dataSource),
      {} as never,
      { findExpedienteId: async () => null } as never,
      audit,
      undefined,
      {
        findAccountStateWithManager: async () => ({
          status: 'ACTIVE',
          role: 'TECHNICIAN',
          deletedAt: null,
        }),
      } as never,
      {} as never,
    );
  }, 180_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${quote(schemaName)} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  describe('B-06: PATCH del contexto', () => {
    const SITE_ONLY = [AccessPermissionKey.WFM_DISPATCH_READ];

    it('niega mover una solicitud a una sede fuera del alcance y no toca la fila', async () => {
      const id = await insertVisitRequest(siteA);
      await expect(
        inTenant(() =>
          visitRequests.updateVisitRequestContext(
            id,
            { organizationSiteId: siteB },
            actor,
            SITE_ONLY,
          ),
        ),
      ).rejects.toThrow(/sede actual y la nueva/u);
      expect(await siteOf('visit_requests', id)).toBe(siteA);
      expect(await auditRows('VisitRequest', id)).toEqual([]);
    });

    it('niega editar una solicitud cuya sede actual está fuera del alcance', async () => {
      const id = await insertVisitRequest(siteB);
      await expect(
        inTenant(() =>
          visitRequests.updateVisitRequestContext(id, { description: 'x' }, actor, SITE_ONLY),
        ),
      ).rejects.toThrow(/sede actual y la nueva/u);
      expect(await siteOf('visit_requests', id)).toBe(siteB);
    });

    it('con alcance sobre la sede edita y audita solo los nombres de los campos', async () => {
      const id = await insertVisitRequest(siteA);
      await inTenant(() =>
        visitRequests.updateVisitRequestContext(
          id,
          { description: 'Detalle con datos del cliente' },
          actor,
          SITE_ONLY,
        ),
      );
      const rows = await auditRows('VisitRequest', id);
      expect(rows.map((row) => row.action)).toEqual(['UPDATE']);
      expect(rows[0]!.new_value?.['fields']).toEqual(['description']);
      expect(JSON.stringify(rows)).not.toContain('Detalle con datos del cliente');
    });

    it('con manage de empresa mueve a otra sede activa; una inexistente o inactiva da 400', async () => {
      const manage = [
        AccessPermissionKey.WFM_DISPATCH_READ,
        AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
      ];
      const id = await insertVisitRequest(siteA);
      await inTenant(() =>
        visitRequests.updateVisitRequestContext(id, { organizationSiteId: siteB }, actor, manage),
      );
      expect(await siteOf('visit_requests', id)).toBe(siteB);
      for (const bad of [randomUUID(), inactiveSite]) {
        await expect(
          inTenant(() =>
            visitRequests.updateVisitRequestContext(id, { organizationSiteId: bad }, actor, manage),
          ),
        ).rejects.toThrow(/no existe o no está activa/u);
      }
      expect(await siteOf('visit_requests', id)).toBe(siteB);
    });
  });

  describe('B-08: auditoría de solicitudes', () => {
    it('cancelar audita UPDATE con el largo del motivo y no su texto', async () => {
      const id = await insertVisitRequest(siteA);
      const reason = 'El cliente pidió cancelar por teléfono';
      await inTenant(() =>
        visitRequests.cancelVisitRequest(id, { cancelReason: reason }, actor, [
          AccessPermissionKey.WFM_DISPATCH_READ,
        ]),
      );
      const rows = await auditRows('VisitRequest', id);
      expect(rows.map((row) => row.action)).toEqual(['UPDATE']);
      expect(rows[0]!.new_value?.['cancelReasonLength']).toBe(reason.length);
      expect(JSON.stringify(rows)).not.toContain(reason);
    });
  });

  describe('B-07 y B-08: eventos de agenda', () => {
    it('undefined conserva la sede y null la quita; cada cambio y la baja quedan auditados', async () => {
      const id = await insertEvent(siteA);
      await inTenant(() => scheduleEvents.update(id, { title: 'Solo el título' }, actor));
      expect(await siteOf('schedule_events', id)).toBe(siteA);
      await inTenant(() => scheduleEvents.update(id, { organizationSiteId: null }, actor));
      expect(await siteOf('schedule_events', id)).toBeNull();
      await inTenant(() => scheduleEvents.cancel(id, actor));
      const rows = await auditRows('ScheduleEvent', id);
      expect(rows.map((row) => row.action)).toEqual(['UPDATE', 'UPDATE', 'DELETE']);
      expect(JSON.stringify(rows)).not.toContain('Solo el título');
    });
  });
});
