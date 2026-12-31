import { randomInt, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { MediaAsset, dataSourceOptions, isValidSchemaName, runInTenantSchema } from '@iwana/db';
import {
  MigrationBatchReportSchema,
  MigrationRevertResultSchema,
  type MigrationPromoteJob,
} from '@iwana/shared';
import { AssuranceMigrationImportAdapter } from '../assurance/migration-adapters/assurance-migration-import.adapter';
import { BillingMigrationImportAdapter } from '../billing/migration-adapters/billing-migration-import.adapter';
import { CatalogItem } from '../commercial/entities/catalog-item.entity';
import { CatalogPriceHistory } from '../commercial/entities/catalog-price-history.entity';
import { PlanDetail } from '../commercial/entities/plan-detail.entity';
import { CrmMigrationImportAdapter } from '../crm/migration-adapters/crm-migration-import.adapter';
import { CrmMigrationTitularLookupAdapter } from '../crm/migration-adapters/crm-migration-titular-lookup.adapter';
import { SubscriberTagsService } from '../crm/subscribers/tags/subscriber-tags.service';
import { TicketAttachmentMediaProvider } from '../media/ticket-attachment-media.provider';
import { PartyWriteAdapter } from '../parties/adapters/party-write.adapter';
import { PrivacyMarksAdapter } from '../privacy/marks/privacy-marks.adapter';
import { Party } from '../parties/entities/party.entity';
import { PartyContact } from '../parties/entities/party-contact.entity';
import { PartyRole } from '../parties/entities/party-role.entity';
import { PartyPrivacyMarkEntity } from '../privacy/entities/party-privacy-mark.entity';
import { TasksMigrationReferencesAdapter } from '../tasks/migration-adapters/tasks-migration-references.adapter';
import { UsersMigrationDirectoryAdapter } from '../users/migration-adapters/users-migration-directory.adapter';
import { WfmMigrationWorkOrderImportAdapter } from '../wfm/migration-adapters/wfm-migration-work-order-import.adapter';
import { MigrationBatchesService } from './migration-batches.service';
import { MigrationCrypto } from './migration-crypto';
import { MigrationPromotionService } from './migration-promotion.service';
import { MigrationRevertService } from './migration-revert.service';
import { MigrationSimulationService } from './migration-simulation.service';
import { MigrationSourceConnectionService } from './migration-source-connection.service';
import {
  FAKE_UISP_APP_KEY,
  FAKE_UISP_FREE_TEXT_MARKER,
  FAKE_UISP_JOB_PATH,
  FAKE_UISP_TICKET_PATH,
  fakeUispActivity,
  fakeUispJob,
  fakeUispTicket,
  startFakeUisp,
  type FakeUispServer,
} from './test/fake-uisp-server';
import {
  SYNTHETIC_METHOD_ID,
  buildSyntheticUispZip,
  syntheticFirstTicketId,
} from './test/uisp-zip.fixture';
import { UispApiReadsService } from './uisp-api/uisp-api-reads.service';
import { UISP_VERSION_PATH, UispApiClient } from './uisp-api/uisp-api.client';

/**
 * Ola D contra PostgreSQL real y un UISP falso https local (plan 2026-11-28 Tarea 10; ADR-110
 * v1.5 D18; CA-D1..CA-D8): la cadena tenant completa (con la 222), los adaptadores reales de
 * CRM, Facturación, Soporte, WFM y Usuarios, la conexión cifrada, la lectura de tareas y
 * actividad por API (forma real del anexo ola 0 §9), la promoción a OT históricas, la
 * reversión y «Actualizar autores». Nunca se llama a una instancia real de UISP.
 *
 * El texto libre del falso (título, descripción, dirección, comentarios, nombres) lleva un
 * marcador que ninguna intermedia, fila, log, auditoría ni payload de cola puede contener.
 */
const integrationEnabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const tenantSlug = process.env['E2E_TENANT_SLUG'];
const describeDb = integrationEnabled && tenantSlug ? describe : describe.skip;

type Row = Record<string, unknown>;

describeDb('Importación UISP — tareas y actividad por API sobre PostgreSQL real', () => {
  let ds: DataSource;
  let uisp: FakeUispServer;
  let tenantId: string;
  let schemaName: string;
  const actorId = randomUUID();
  const technicianId = randomUUID();
  const otherStaffId = randomUUID();
  const objects = new Map<string, Buffer>();
  const storage = {
    putObject: jest.fn(async (key: string, body: Buffer) => {
      objects.set(key, Buffer.from(body));
    }),
    getObject: jest.fn(async (key: string) => {
      const value = objects.get(key);
      if (!value) throw new Error('objeto ausente');
      return value;
    }),
    deleteObject: jest.fn(async (key: string) => {
      objects.delete(key);
    }),
  };
  const promoteJobs: MigrationPromoteJob[] = [];
  const queue = {
    add: jest.fn(async (name: string, payload: MigrationPromoteJob) => {
      if (name === 'promote-batch') promoteJobs.push(payload);
    }),
  };
  const audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
  const logs: string[] = [];
  const config = new ConfigService({
    PII_ENCRYPTION_KEY: '9a'.repeat(32),
    MFA_ENCRYPTION_KEY: '8b'.repeat(32),
    PII_HASH_KEY: '7c'.repeat(32),
    NODE_ENV: 'test',
    STORAGE_DRIVER: 'minio',
  });
  const crypto = new MigrationCrypto(config);
  const planId = randomUUID();
  const catalog = {
    createSnapshot: jest.fn(async (_tenant: string, _schema: string, itemId: string) => {
      if (itemId !== planId) throw new Error('plan inexistente');
      return {
        planId,
        name: 'Plan sintético importado',
        downloadSpeed: 100,
        uploadSpeed: 50,
        technology: 'FTTH',
        monthlyPrice: 99,
        installationFee: 0,
        vatConcept: null,
        networkType: 'FTTH',
        snapshotAt: new Date('2026-11-12T00:00:00Z'),
      };
    }),
  };
  // Valores de UISP únicos por corrida: el tenant de pruebas es compartido.
  const run = randomInt(100_000, 900_000);
  const planA = run;
  const planB = run + 1;
  const tagExternal = run + 2;
  const methodId = randomUUID();
  const cycleDay = 15;
  /** Números de usuario de UISP del técnico y de un segundo asignado. */
  const technicianNumber = run + 10;
  const otherNumber = run + 11;
  let tagId: string;
  let connections: MigrationSourceConnectionService;
  let batches: MigrationBatchesService;
  let simulation: MigrationSimulationService;
  let promotion: MigrationPromotionService;
  let reversion: MigrationRevertService;
  const createdBatches: string[] = [];
  const realWorkOrderIds: string[] = [];

  const scope = () => ({ tenantId, schemaName });
  const sql = <T = Row>(query: string, params: unknown[] = []) =>
    runInTenantSchema(ds, schemaName, (qr) => qr.query(query, params) as Promise<T[]>);
  const zipFile = (buffer: Buffer, name: string) => ({
    originalname: name,
    mimetype: 'application/zip',
    size: buffer.length,
    buffer,
  });

  /** Cliente sintético n del run: ticket 1 con cuatro tareas (tres cerradas, una abierta). */
  interface ClientSeed {
    clientId: number;
    ticketId: number;
    secondTicketId: number;
    /** Ids de las tres tareas cerradas y de la abierta. */
    closed: number[];
    open: number;
  }
  const seedFor = (n: number): ClientSeed => {
    const clientId = run * 10 + n;
    const jobBase = run * 1000 + n * 10;
    return {
      clientId,
      ticketId: syntheticFirstTicketId(clientId),
      secondTicketId: syntheticFirstTicketId(clientId) + 1,
      closed: [jobBase + 1, jobBase + 2, jobBase + 3],
      open: jobBase + 4,
    };
  };
  /** Inicio de la tarea `index`: tres días seguidos de marzo desde `firstDay`, a las 14, 15 y 16 h (UTC-5). */
  const jobDate = (index: number, firstDay: number) =>
    `2026-03-${String(firstDay + index).padStart(2, '0')}T1${4 + index}:00:00-05:00`;
  const jobExternalId = (id: number) => `uisp:job:${id}`;

  /** Rutas del falso para un cliente: tareas con forma real, actividad con las cuatro clases. */
  function registerFakeClient(
    seed: ClientSeed,
    technician: number = technicianNumber,
    firstDay = 10,
  ): void {
    seed.closed.forEach((id, index) => {
      uisp.routes.set(FAKE_UISP_JOB_PATH(id), {
        status: 200,
        body: fakeUispJob(id, {
          clientId: seed.clientId,
          assignedUserId: technician,
          date: jobDate(index, firstDay),
          duration: 90,
          status: 2,
        }),
      });
    });
    uisp.routes.set(FAKE_UISP_JOB_PATH(seed.open), {
      status: 200,
      body: fakeUispJob(seed.open, {
        clientId: seed.clientId,
        assignedUserId: technician,
        status: 1,
      }),
    });
    const activity = [
      fakeUispActivity('comment', 'c1', { ticketId: seed.ticketId }),
      fakeUispActivity('status_change', 's1', {
        ticketId: seed.ticketId,
        userId: technician,
        createdAt: '2026-03-10T13:00:00-05:00',
        statusChange: { previousStatus: 1, status: 2 },
      }),
      fakeUispActivity('assignment', 'a1', {
        ticketId: seed.ticketId,
        userId: technician,
        createdAt: '2026-03-10T13:05:00-05:00',
        assignment: { assignedUserId: technician, type: 'add' },
      }),
      fakeUispActivity('assignment', 'a2', {
        ticketId: seed.ticketId,
        userId: technician,
        createdAt: '2026-03-10T13:10:00-05:00',
        assignment: { assignedUserId: otherNumber, type: 'add' },
      }),
      ...[...seed.closed, seed.open].map((jobId, index) =>
        fakeUispActivity('assignment_job', `j${index + 1}`, {
          ticketId: seed.ticketId,
          userId: technician,
          createdAt: `2026-03-10T1${4 + index}:30:00-05:00`,
          jobAssignment: { assignedJobId: jobId, type: 'add' },
        }),
      ),
      fakeUispActivity('status_change', 's2', {
        ticketId: seed.ticketId,
        userId: technician,
        createdAt: '2026-03-11T09:00:00-05:00',
        statusChange: { previousStatus: 2, status: 3 },
      }),
    ];
    uisp.routes.set(FAKE_UISP_TICKET_PATH(seed.ticketId), {
      status: 200,
      body: fakeUispTicket(seed.ticketId, activity, {
        clientId: seed.clientId,
        assignedJobIds: [...seed.closed, seed.open],
      }),
    });
    uisp.routes.set(FAKE_UISP_TICKET_PATH(seed.secondTicketId), {
      status: 200,
      body: fakeUispTicket(seed.secondTicketId, [], {
        clientId: seed.clientId,
        assignedJobIds: [],
      }),
    });
  }

  const zipFor = (seed: ClientSeed) =>
    buildSyntheticUispZip({
      clientId: seed.clientId,
      document: String(2_000_000_000 + (seed.clientId - run * 10) + run * 10),
      planIds: [planA, planB],
      tagIds: [tagExternal],
      cycleDay,
      methodId,
      ticketJobIds: [...seed.closed, seed.open],
    });

  async function simulatedBatch(seeds: ClientSeed[], names?: Buffer[]): Promise<string> {
    const files = [];
    for (const [index, seed] of seeds.entries()) {
      files.push(zipFile(names?.[index] ?? (await zipFor(seed)), `${seed.clientId}.zip`));
    }
    const summary = await batches.createBatch(scope(), files, actorId);
    createdBatches.push(summary.id);
    await expect(simulation.simulate(tenantId, summary.id)).resolves.toBe('SIMULADO');
    return summary.id;
  }

  async function promoteNow(batchId: string): Promise<string> {
    await promotion.requestPromotion(scope(), batchId, actorId);
    const job = promoteJobs.pop()!;
    expect(job).toEqual({ version: 1, tenantId, batchId, actorId });
    return promotion.promote(job.tenantId, job.batchId, job.actorId);
  }

  async function connect(): Promise<void> {
    uisp.routes.set(UISP_VERSION_PATH, { status: 200, body: { version: '2.4.0' } });
    await connections.upsert(
      scope(),
      { baseUrl: uisp.baseUrl, appKey: FAKE_UISP_APP_KEY, trustedCertificateSha256: uisp.sha256 },
      actorId,
    );
  }

  async function disconnect(): Promise<void> {
    if (await connections.get(scope())) await connections.remove(scope(), actorId);
  }

  async function mapTechnician(): Promise<void> {
    await sql(
      `INSERT INTO migration_mappings
         (tenant_id, source_system, kind, external_value, action, target_ref, created_by)
       VALUES ($1, 'UISP', 'USUARIO', $2, 'EQUIVALE', $3, $4)
       ON CONFLICT (tenant_id, source_system, kind, external_value) DO UPDATE
         SET action = 'EQUIVALE', target_ref = EXCLUDED.target_ref`,
      [tenantId, String(technicianNumber), technicianId, actorId],
    );
  }

  async function unmapTechnician(): Promise<void> {
    await sql(
      `DELETE FROM migration_mappings
        WHERE tenant_id = $1 AND source_system = 'UISP' AND kind = 'USUARIO'
          AND external_value = $2`,
      [tenantId, String(technicianNumber)],
    );
  }

  /** Conteos de lo que una OT importada NO debe tocar (CA-D2): totales del schema. */
  async function untouchedCounts(): Promise<Row> {
    const [row] = await sql(
      `SELECT
         (SELECT COUNT(*) FROM schedule_events)::int AS schedule_events,
         (SELECT COUNT(*) FROM execution_orders)::int AS execution_orders,
         (SELECT COUNT(*) FROM execution_order_outbox_events)::int AS outbox,
         (SELECT COUNT(*) FROM stock_movements)::int AS stock_movements,
         (SELECT COUNT(*) FROM work_order_tasks)::int AS work_order_tasks`,
    );
    return row!;
  }

  async function importedOrders(batchId: string): Promise<Row[]> {
    return sql(
      `SELECT id::text, code, external_id, status::text AS status, type::text AS type,
              source_context::text AS source_context, assigned_user_id::text AS assigned,
              closed_by::text AS closed_by, scheduled_event_id, closed_at, created_at,
              import_batch_id::text AS batch
         FROM work_orders WHERE import_batch_id = $1 ORDER BY external_id`,
      [batchId],
    );
  }

  async function importedLinks(batchId: string): Promise<Row[]> {
    return sql(
      `SELECT l.work_order_id::text AS work_order_id, l.import_batch_id::text AS batch,
              l.requested_at, l.requested_by_user_id::text AS requested_by
         FROM ticket_work_order_links l JOIN support_tickets t ON t.id = l.ticket_id
        WHERE t.import_batch_id = $1 AND l.import_batch_id = $1 ORDER BY l.requested_at`,
      [batchId],
    );
  }

  async function eventTypes(batchId: string): Promise<Record<string, number>> {
    const rows = await sql<{ event_type: string; total: number }>(
      `SELECT event_type::text, COUNT(*)::int AS total FROM ticket_timeline_events
        WHERE import_batch_id = $1 GROUP BY event_type`,
      [batchId],
    );
    return Object.fromEntries(rows.map((row) => [row.event_type, row.total]));
  }

  async function batchFootprint(batchId: string): Promise<Row> {
    const [row] = await sql(
      `SELECT
         (SELECT COUNT(*) FROM work_orders WHERE import_batch_id = $1)::int AS work_orders,
         (SELECT COUNT(*) FROM ticket_work_order_links WHERE import_batch_id = $1)::int AS links,
         (SELECT COUNT(*) FROM ticket_timeline_events WHERE import_batch_id = $1)::int AS events,
         (SELECT COUNT(*) FROM support_tickets WHERE import_batch_id = $1)::int AS tickets,
         (SELECT COUNT(*) FROM subscribers WHERE import_batch_id = $1)::int AS subscribers`,
      [batchId],
    );
    return row!;
  }

  async function createStaff(id: string, label: string): Promise<void> {
    const email = `ola-d-${label}-${id}@example.invalid`;
    await sql(
      `INSERT INTO users (
         id, email, email_hmac, password_hash, role, status, tenant_id,
         mfa_enabled, mfa_required, is_operational_resource,
         password_reset_required, failed_login_attempts, email_verified, first_name,
         created_at, updated_at
       ) VALUES ($1, $2, $3, $4, 'TECHNICIAN', 'ACTIVE', $5,
                 false, false, false, false, 0, true, 'Sintético', now(), now())`,
      [id, email, crypto.emailHmac(email), '!'.repeat(60), tenantId],
    );
  }

  beforeAll(async () => {
    uisp = await startFakeUisp();
    ds = new DataSource({
      ...dataSourceOptions,
      entities: [
        Party,
        PartyRole,
        PartyPrivacyMarkEntity,
        PartyContact,
        CatalogItem,
        PlanDetail,
        CatalogPriceHistory,
        MediaAsset,
      ],
      migrations: [],
      logging: false,
      extra: { max: 4, connectionTimeoutMillis: 5000 },
    });
    await ds.initialize();
    const [tenant] = (await ds.query(
      `SELECT id::text, schema_name FROM public.tenants WHERE slug = $1 AND status = 'ACTIVE'`,
      [tenantSlug],
    )) as Array<{ id: string; schema_name: string }>;
    if (!tenant || !isValidSchemaName(tenant.schema_name)) {
      throw new Error('El tenant de pruebas no existe o no está activo.');
    }
    tenantId = tenant.id;
    schemaName = tenant.schema_name;
    const [migrated] = (await ds.query(`SELECT to_regclass($1) IS NOT NULL AS ready`, [
      `"${schemaName}".ticket_work_order_links`,
    ])) as Array<{ ready: boolean }>;
    const [has222] = (await ds.query(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = $1 AND table_name = 'work_orders'
                         AND column_name = 'external_id') AS ready`,
      [schemaName],
    )) as Array<{ ready: boolean }>;
    if (!migrated?.ready || !has222?.ready) {
      throw new Error('El tenant de pruebas no tiene la migración 222.');
    }

    await createStaff(technicianId, 'tecnico');
    await createStaff(otherStaffId, 'otro');
    const [tag] = await sql<{ id: string }>(
      `INSERT INTO subscriber_tags (tenant_id, name, color, created_by)
       VALUES ($1, $2, '#123456', $3) RETURNING id::text`,
      [tenantId, `Importada ola D ${run}`, actorId],
    );
    tagId = tag!.id;
    const mapping = (kind: string, value: string, action: string, target: string | null) =>
      sql(
        `INSERT INTO migration_mappings
           (tenant_id, source_system, kind, external_value, action, target_ref, created_by)
         VALUES ($1, 'UISP', $2, $3, $4, $5, $6)
         ON CONFLICT (tenant_id, source_system, kind, external_value) DO NOTHING`,
        [tenantId, kind, value, action, target, actorId],
      );
    await mapping('PLAN', String(planA), 'EQUIVALE', planId);
    await mapping('PLAN', String(planB), 'EQUIVALE', planId);
    await mapping('CICLO', String(cycleDay), 'EQUIVALE', String(cycleDay));
    await mapping('METODO_PAGO', methodId, 'EQUIVALE', 'EFECTIVO');
    await mapping('METODO_PAGO', SYNTHETIC_METHOD_ID, 'EQUIVALE', 'EFECTIVO');
    await mapping('ETIQUETA', String(tagExternal), 'EQUIVALE', tagId);

    // El UISP falso escucha en 127.0.0.1: excepción SSRF explícita de pruebas (S-1).
    const client = new UispApiClient({
      timeoutMs: 2_000,
      retries: 1,
      retryDelayMs: 5,
      allowedPrivateHosts: ['127.0.0.1'],
    });
    connections = new MigrationSourceConnectionService(ds, crypto, audit as never, client);
    const apiReads = new UispApiReadsService(connections, client);

    const crm = new CrmMigrationImportAdapter(
      config,
      new PartyWriteAdapter(config, new PrivacyMarksAdapter(ds)),
      catalog as never,
      { activeMarks: async () => ({}) } as never,
      { partyIdsWithRequestNotIn: async () => [] } as never,
    );
    const billing = new BillingMigrationImportAdapter();
    const media = new TicketAttachmentMediaProvider(ds, storage as never, config, queue as never);
    const support = new AssuranceMigrationImportAdapter(media);
    const tags = new SubscriberTagsService(
      ds,
      audit as never,
      { activeMarks: jest.fn().mockResolvedValue({}) } as never,
    );
    const titularLookup = new CrmMigrationTitularLookupAdapter(
      {
        activeMarks: jest.fn().mockResolvedValue({}),
      } as never,
      { titularSuppressionRequests: async () => [] } as never,
    );
    batches = new MigrationBatchesService(
      ds,
      storage as never,
      queue as never,
      crypto,
      audit as never,
      {} as never,
    );
    simulation = new MigrationSimulationService(
      ds,
      storage as never,
      crypto,
      titularLookup,
      billing,
      undefined,
      apiReads,
    );
    const workOrderImport = new WfmMigrationWorkOrderImportAdapter();
    promotion = new MigrationPromotionService(
      ds,
      storage as never,
      queue as never,
      crypto,
      simulation,
      titularLookup,
      crm,
      billing,
      support,
      tags,
      audit as never,
      new UsersMigrationDirectoryAdapter(),
      workOrderImport,
    );
    reversion = new MigrationRevertService(
      ds,
      storage as never,
      crm,
      billing,
      support,
      new TasksMigrationReferencesAdapter(),
      tags,
      audit as never,
      workOrderImport,
    );
  });

  afterAll(async () => {
    try {
      await uisp?.close();
    } finally {
      if (ds?.isInitialized) {
        try {
          await unmapTechnician();
          // Primero las OT reales enlazadas a propósito: bloquearían la reversión de su lote.
          if (realWorkOrderIds.length > 0) {
            await sql(`DELETE FROM ticket_work_order_links WHERE work_order_id = ANY($1::uuid[])`, [
              realWorkOrderIds,
            ]);
            await sql(`DELETE FROM work_orders WHERE id = ANY($1::uuid[])`, [realWorkOrderIds]);
          }
          for (const batchId of [...createdBatches].reverse()) {
            await reversion.revert(scope(), batchId, actorId).catch(() => undefined);
          }
          await disconnect().catch(() => undefined);
          await sql(`DELETE FROM migration_batches WHERE id = ANY($1::uuid[])`, [createdBatches]);
          await sql(
            `DELETE FROM migration_mappings
              WHERE tenant_id = $1 AND source_system = 'UISP'
                AND external_value = ANY($2::varchar[])`,
            [
              tenantId,
              [String(planA), String(planB), methodId, String(tagExternal), SYNTHETIC_METHOD_ID],
            ],
          );
          await sql(`DELETE FROM subscriber_tags WHERE id = $1`, [tagId]);
          await sql(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[technicianId, otherStaffId]]);
        } finally {
          await ds.destroy();
        }
      }
    }
  });

  beforeEach(() => {
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => void logs.push(args.map(String).join(' ')));
    }
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await unmapTechnician();
  });

  it('CA-D1 + CA-D2 + CA-D4: con conexión, 3 tareas cerradas → 3 OT DONE con técnico, enlaces y eventos; sin agenda, ejecución, outbox ni inventario; solo GET y 0 peticiones al promover', async () => {
    await connect();
    await mapTechnician();
    const seed = seedFor(1);
    registerFakeClient(seed);
    const requestsBefore = uisp.requests.length;
    const untouchedBefore = await untouchedCounts();

    const batchId = await simulatedBatch([seed]);

    // La simulación lee cada ticket y cada tarea una vez (4 tareas + 2 tickets), solo por GET.
    const simulationRequests = uisp.requests.slice(requestsBefore);
    expect(simulationRequests.map((request) => request.path).sort()).toEqual(
      [
        ...seed.closed.map(FAKE_UISP_JOB_PATH),
        FAKE_UISP_JOB_PATH(seed.open),
        FAKE_UISP_TICKET_PATH(seed.ticketId),
        FAKE_UISP_TICKET_PATH(seed.secondTicketId),
      ].sort(),
    );
    const simulated = MigrationBatchReportSchema.parse(await batches.getReport(scope(), batchId));
    expect(simulated.counts).toMatchObject({
      tareasImportables: 3,
      tareasAbiertas: 1,
      tareasSinFuente: 0,
    });
    expect(simulated.counts.entidades.TAREA).toMatchObject({ validos: 3 });

    const requestsAfterSimulation = uisp.requests.length;
    await expect(promoteNow(batchId)).resolves.toMatch(/^(PROMOVIDO|CONCILIADO)$/u);

    // CA-D4: promover no llama a UISP; en toda la corrida solo hubo GET con la clave de la conexión.
    expect(uisp.requests.length).toBe(requestsAfterSimulation);
    expect(uisp.requests.every((request) => request.method === 'GET')).toBe(true);
    expect(simulationRequests.every((request) => request.appKey === FAKE_UISP_APP_KEY)).toBe(true);

    // CA-D1: 3 OT cerradas, a nombre del técnico por la equivalencia USUARIO.
    const orders = await importedOrders(batchId);
    expect(orders).toHaveLength(3);
    for (const [index, order] of orders.entries()) {
      expect(order).toMatchObject({
        external_id: jobExternalId(seed.closed[index]!),
        status: 'DONE',
        type: 'SUPPORT',
        source_context: 'MIGRATION',
        assigned: technicianId,
        closed_by: technicianId,
        scheduled_event_id: null,
        batch: batchId,
      });
      expect(new Date(order['closed_at'] as Date).getTime()).toBe(
        new Date(order['created_at'] as Date).getTime() + 90 * 60_000,
      );
    }
    // La tarea abierta no se importó: queda como intermedia rechazada por su motivo propio.
    expect(orders.map((order) => order['external_id'])).not.toContain(jobExternalId(seed.open));
    const staged = await sql<{ external_id: string; status: string; rejection_reason: string }>(
      `SELECT external_id, status, rejection_reason FROM migration_staging_records
        WHERE batch_id = $1 AND entity = 'TAREA' ORDER BY external_id`,
      [batchId],
    );
    expect(staged.map((row) => [row.external_id, row.status, row.rejection_reason])).toEqual([
      ...seed.closed.map((id) => [jobExternalId(id), 'PROMOVIDO', null]),
      [jobExternalId(seed.open), 'RECHAZADO', 'TAREA_ABIERTA_EN_UISP'],
    ]);
    const report = MigrationBatchReportSchema.parse(await batches.getReport(scope(), batchId));
    expect(report.promotion?.promovidos.TAREA).toBe(3);

    // 3 enlaces del lote, con la fecha y el autor del `assignment_job` de cada tarea.
    const links = await importedLinks(batchId);
    expect(links).toHaveLength(3);
    expect(links.map((link) => link['work_order_id']).sort()).toEqual(
      orders.map((order) => order['id']).sort(),
    );
    for (const link of links) {
      expect(link).toMatchObject({ batch: batchId, requested_by: technicianId });
    }
    // Eventos: 3 `WORK_ORDER_LINKED` + estado y reasignación de la actividad por API.
    const events = await eventTypes(batchId);
    expect(events).toMatchObject({
      WORK_ORDER_LINKED: 3,
      STATUS_CHANGED: 1,
      CLOSED: 1,
      ASSIGNED: 1,
      REASSIGNED: 1,
    });

    // CA-D2: nada de agenda, ejecución, outbox ni inventario; ni pasos de OT.
    expect(await untouchedCounts()).toEqual(untouchedBefore);
    const [ownTasks] = await sql<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM work_order_tasks t
         JOIN work_orders w ON w.id = t.work_order_id WHERE w.import_batch_id = $1`,
      [batchId],
    );
    expect(ownTasks!.total).toBe(0);
  });

  it('CA-D3: sin conexión el lote se simula y promueve como antes (sin tareas ni peticiones)', async () => {
    await disconnect();
    const withApi = seedFor(2);
    const without = seedFor(3);
    registerFakeClient(withApi);
    const requestsBefore = uisp.requests.length;

    // Sin conexión: el lote queda igual que hoy.
    const plainBatch = await simulatedBatch([without]);
    expect(uisp.requests.length).toBe(requestsBefore);
    const plain = MigrationBatchReportSchema.parse(await batches.getReport(scope(), plainBatch));
    expect(plain.counts.tareasSinFuente).toBe(4);
    expect(plain.counts.tareasImportables).toBeUndefined();
    expect(plain.counts.observaciones['TAREAS_SIN_FUENTE']).toBe(1);
    expect(plain.counts.entidades.TAREA).toBeUndefined();
    await promoteNow(plainBatch);
    expect(uisp.requests.length).toBe(requestsBefore);
    expect(await batchFootprint(plainBatch)).toEqual({
      work_orders: 0,
      links: 0,
      events: 0,
      tickets: 2,
      subscribers: 1,
    });

    // Con conexión, lo demás del lote no cambia: mismos titulares y tickets.
    await connect();
    await mapTechnician();
    const connectedBatch = await simulatedBatch([withApi]);
    await promoteNow(connectedBatch);
    const plainFootprint = await batchFootprint(plainBatch);
    const connectedFootprint = await batchFootprint(connectedBatch);
    expect(connectedFootprint).toMatchObject({
      tickets: plainFootprint['tickets'],
      subscribers: plainFootprint['subscribers'],
      work_orders: 3,
      links: 3,
    });
  });

  it('CA-D5: reimportar el mismo ZIP no duplica OT, enlaces ni eventos de vinculación', async () => {
    await connect();
    await mapTechnician();
    const seed = seedFor(4);
    registerFakeClient(seed);
    const zip = await zipFor(seed);

    const first = await simulatedBatch([seed], [zip]);
    await promoteNow(first);
    const [orders] = await sql<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM work_orders WHERE external_id = ANY($1::varchar[])`,
      [seed.closed.map(jobExternalId)],
    );
    expect(orders!.total).toBe(3);

    // Segundo lote con el mismo ZIP: las tareas ya existen y se reutilizan.
    const second = await simulatedBatch([seed], [zip]);
    await promoteNow(second);

    const [afterSecond] = await sql<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM work_orders WHERE external_id = ANY($1::varchar[])`,
      [seed.closed.map(jobExternalId)],
    );
    expect(afterSecond!.total).toBe(3);
    expect(await importedOrders(second)).toHaveLength(0);
    expect(await importedOrders(first)).toHaveLength(3);
    const report = MigrationBatchReportSchema.parse(await batches.getReport(scope(), second));
    expect(report.promotion?.promovidos.TAREA ?? 0).toBe(0);
    expect(report.promotion?.existentes.TAREA).toBe(3);
    const [linkTotals] = await sql<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM ticket_work_order_links l
         JOIN work_orders w ON w.id = l.work_order_id WHERE w.external_id = ANY($1::varchar[])`,
      [seed.closed.map(jobExternalId)],
    );
    expect(linkTotals!.total).toBe(3);

    // Repetir la promoción del mismo lote tampoco duplica.
    await promotion.promote(tenantId, first, actorId);
    expect(await importedOrders(first)).toHaveLength(3);
    expect((await importedLinks(first)).length).toBe(3);
  });

  it('CA-D6: revertir retira OT, enlaces y eventos; con una OT real enlazada después responde 409 MIGRATION_REVERT_BLOCKED', async () => {
    await connect();
    await mapTechnician();
    const seed = seedFor(5);
    registerFakeClient(seed);
    const batchId = await simulatedBatch([seed]);
    await promoteNow(batchId);
    const untouchedBefore = await untouchedCounts();
    expect(await importedOrders(batchId)).toHaveLength(3);

    // Una OT real (de WFM, no importada) enlazada al ticket importado después del lote.
    const [ticket] = await sql<{ id: string }>(
      `SELECT id::text FROM support_tickets WHERE import_batch_id = $1 ORDER BY created_at LIMIT 1`,
      [batchId],
    );
    const [real] = await sql<{ id: string }>(
      `INSERT INTO work_orders
         (tenant_id, code, type, assigned_user_id, source_context, source_ref, summary, created_by)
       VALUES ($1, $2, 'SUPPORT', $3, 'MANUAL', $4, 'Orden real ficticia', $3)
       RETURNING id::text`,
      [tenantId, `WO-OLAD-${run}`, actorId, randomUUID()],
    );
    realWorkOrderIds.push(real!.id);
    await sql(
      `INSERT INTO ticket_work_order_links
         (ticket_id, tenant_id, work_order_id, requested_at, requested_by_user_id)
       VALUES ($1, $2, $3, now(), $4)`,
      [ticket!.id, tenantId, real!.id, actorId],
    );

    await expect(reversion.revert(scope(), batchId, actorId)).rejects.toMatchObject({
      response: {
        code: 'MIGRATION_REVERT_BLOCKED',
        details: { blockers: [{ motivo: 'ORDEN_DE_TRABAJO', cantidad: 1 }] },
      },
    });
    // Nada se tocó: ni OT, ni enlaces, ni eventos.
    expect(await importedOrders(batchId)).toHaveLength(3);
    expect(await importedLinks(batchId)).toHaveLength(3);
    expect((await eventTypes(batchId))['WORK_ORDER_LINKED']).toBe(3);

    await sql(`DELETE FROM ticket_work_order_links WHERE work_order_id = $1`, [real!.id]);
    const result = MigrationRevertResultSchema.parse(
      await reversion.revert(scope(), batchId, actorId),
    );
    expect(result.retirados).toMatchObject({ TAREA: 3, TICKET: 2, SUSCRIPTOR: 1 });
    expect(await batchFootprint(batchId)).toEqual({
      work_orders: 0,
      links: 0,
      events: 0,
      tickets: 0,
      subscribers: 0,
    });
    const [left] = await sql<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM work_orders WHERE external_id = ANY($1::varchar[])`,
      [seed.closed.map(jobExternalId)],
    );
    expect(left!.total).toBe(0);
    // La OT real ajena al lote sigue ahí.
    const [stillReal] = await sql<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM work_orders WHERE id = $1`,
      [real!.id],
    );
    expect(stillReal!.total).toBe(1);
    expect(await untouchedCounts()).toEqual(untouchedBefore);
  });

  it('M-2: un registro posterior que apunta a una OT importada bloquea la reversión (una tabla a la vez, sin FK)', async () => {
    await connect();
    await mapTechnician();
    const seed = seedFor(7);
    registerFakeClient(seed);
    const batchId = await simulatedBatch([seed]);
    await promoteNow(batchId);
    const [order] = await importedOrders(batchId);
    const orderId = String(order!['id']);

    const references: Array<{ table: string; insert: string; params: unknown[] }> = [
      {
        table: 'schedule_events',
        insert: `INSERT INTO schedule_events
           (tenant_id, type, title, scheduled_start_at, scheduled_end_at, assigned_user_id,
            created_by, work_order_id)
         VALUES ($1, 'SUPPORT', 'Evento ficticio', now(), now() + interval '1 hour', $2, $2, $3)`,
        params: [tenantId, actorId, orderId],
      },
      {
        table: 'work_order_tasks',
        insert: `INSERT INTO work_order_tasks (tenant_id, work_order_id, title)
         VALUES ($1, $2, 'Tarea ficticia')`,
        params: [tenantId, orderId],
      },
      {
        table: 'visit_requests',
        insert: `INSERT INTO visit_requests
           (tenant_id, status, origin_context, work_type, priority, title, requested_by_user_id,
            work_order_id)
         VALUES ($1, 'PENDING', 'MANUAL', 'SUPPORT', 'NORMAL', 'Visita ficticia', $2, $3)`,
        params: [tenantId, actorId, orderId],
      },
      {
        table: 'support_tickets',
        insert: `INSERT INTO support_tickets
           (tenant_id, ticket_number, type, subject, requester_type, created_by_user_id,
            work_order_id)
         VALUES ($1, $4, 'INTERNAL', 'Ticket ficticio', 'INTERNAL_USER', $2, $3)`,
        params: [tenantId, actorId, orderId, `OLAD-${run}-M2`],
      },
      {
        table: 'operational_tasks',
        insert: `INSERT INTO operational_tasks
           (tenant_id, task_number, type, title, origin_context, responsible_type,
            responsible_ref_id, recipient_type, execution_mode, work_order_id)
         VALUES ($1, $4, 'BACKOFFICE', 'Tarea ficticia', 'MANUAL', 'USER', $2, 'INTERNAL_USER',
                 'IMMEDIATE', $3)`,
        params: [tenantId, actorId, orderId, `OLAD-${run}-M2T`],
      },
    ];
    const blocked = () =>
      expect(reversion.revert(scope(), batchId, actorId)).rejects.toMatchObject({
        response: {
          code: 'MIGRATION_REVERT_BLOCKED',
          details: { blockers: [{ motivo: 'ORDEN_DE_TRABAJO', cantidad: 1 }] },
        },
      });

    for (const reference of references) {
      const [created] = await sql<{ id: string }>(
        `${reference.insert} RETURNING id::text`,
        reference.params,
      );
      try {
        await blocked();
        // La reversión bloqueada no tocó nada: las OT del lote siguen ahí.
        expect(await importedOrders(batchId)).toHaveLength(3);
      } finally {
        await sql(`DELETE FROM ${reference.table} WHERE id = $1::uuid`, [created!.id]);
      }
    }

    // Un enlace de un ticket ajeno al lote hacia la OT importada también bloquea.
    const [stranger] = await sql<{ id: string }>(
      `INSERT INTO support_tickets
         (tenant_id, ticket_number, type, subject, requester_type, created_by_user_id)
       VALUES ($1, $2, 'INTERNAL', 'Ticket ficticio', 'INTERNAL_USER', $3) RETURNING id::text`,
      [tenantId, `OLAD-${run}-M2L`, actorId],
    );
    await sql(
      `INSERT INTO ticket_work_order_links
         (ticket_id, tenant_id, work_order_id, requested_at, requested_by_user_id)
       VALUES ($1, $2, $3, now(), $4)`,
      [stranger!.id, tenantId, orderId, actorId],
    );
    try {
      await blocked();
    } finally {
      await sql(`DELETE FROM ticket_work_order_links WHERE ticket_id = $1`, [stranger!.id]);
      await sql(`DELETE FROM support_tickets WHERE id = $1`, [stranger!.id]);
    }

    // Sin referencias posteriores, la reversión sigue funcionando (los enlaces importados del
    // propio lote no cuentan).
    const result = MigrationRevertResultSchema.parse(
      await reversion.revert(scope(), batchId, actorId),
    );
    expect(result.retirados).toMatchObject({ TAREA: 3 });
    expect(await importedOrders(batchId)).toHaveLength(0);
  });

  it('CA-D6 (código de OT): tras revertir un lote, otro lote del mismo día sigue importando sin colisión de código', async () => {
    await connect();
    await mapTechnician();
    // Días propios (20 a 22) para que el consecutivo `WO-AAAAMMDD-NNN` solo dependa de esta prueba.
    const [first, second, third] = [seedFor(9), seedFor(0), seedFor(5)].map((seed, index) => ({
      ...seed,
      clientId: seed.clientId + 100 * (index + 1),
      ticketId: syntheticFirstTicketId(seed.clientId + 100 * (index + 1)),
      secondTicketId: syntheticFirstTicketId(seed.clientId + 100 * (index + 1)) + 1,
      closed: seed.closed.map((id) => id + 10_000 * (index + 1)),
      open: seed.open + 10_000 * (index + 1),
    })) as [ClientSeed, ClientSeed, ClientSeed];
    for (const seed of [first, second, third]) registerFakeClient(seed, technicianNumber, 20);

    const batchA = await simulatedBatch([first]);
    await promoteNow(batchA);
    const batchB = await simulatedBatch([second]);
    await promoteNow(batchB);
    expect(await importedOrders(batchA)).toHaveLength(3);
    expect(await importedOrders(batchB)).toHaveLength(3);

    // Retirar el primer lote deja huecos al principio del consecutivo; el siguiente lote del
    // mismo día no puede reutilizar un código que el segundo lote conserva.
    await reversion.revert(scope(), batchA, actorId);
    const batchC = await simulatedBatch([third]);
    await promoteNow(batchC);

    expect(await importedOrders(batchC)).toHaveLength(3);
    const codes = await sql<{ code: string; total: number }>(
      `SELECT code, COUNT(*)::int AS total FROM work_orders
        WHERE import_batch_id = ANY($1::uuid[]) GROUP BY code`,
      [[batchB, batchC]],
    );
    expect(codes).toHaveLength(6);
    expect(codes.every((row) => row.total === 1)).toBe(true);
  });

  it('CA-D7: «Actualizar autores» pasa las OT de quien importó al técnico cuando aparece su equivalencia', async () => {
    await connect();
    await unmapTechnician();
    const seed = seedFor(6);
    registerFakeClient(seed);
    const batchId = await simulatedBatch([seed]);
    await promoteNow(batchId);

    // Sin equivalencia, las OT quedan a nombre de quien promovió (D-D3).
    let orders = await importedOrders(batchId);
    expect(orders).toHaveLength(3);
    expect(orders.map((order) => order['assigned'])).toEqual([actorId, actorId, actorId]);

    // Sin equivalencia nueva no cambia nada.
    const requestsBefore = uisp.requests.length;
    const none = await promotion.refreshAuthors(scope(), batchId, actorId);
    expect(JSON.stringify(none)).not.toContain(technicianId);
    orders = await importedOrders(batchId);
    expect(orders.map((order) => order['assigned'])).toEqual([actorId, actorId, actorId]);

    await mapTechnician();
    audit.logWithin.mockClear();
    await promotion.refreshAuthors(scope(), batchId, actorId);
    orders = await importedOrders(batchId);
    expect(orders.map((order) => order['assigned'])).toEqual([
      technicianId,
      technicianId,
      technicianId,
    ]);
    expect(orders.map((order) => order['closed_by'])).toEqual([
      technicianId,
      technicianId,
      technicianId,
    ]);
    // Cada cambio queda auditado con ids (y el conteo en el resumen del lote).
    const updates = audit.logWithin.mock.calls
      .map(([entry]) => entry as { entityType: string; newValue: Record<string, unknown> })
      .filter((entry) => entry.entityType === 'WorkOrder');
    expect(updates).toHaveLength(3);
    for (const update of updates) {
      expect(update.newValue).toMatchObject({
        assigned_user_id: technicianId,
        origen: 'ACTUALIZAR_AUTORES',
        batchId,
      });
    }
    // Idempotente y sin llamar a UISP.
    await promotion.refreshAuthors(scope(), batchId, actorId);
    orders = await importedOrders(batchId);
    expect(orders.map((order) => order['assigned'])).toEqual([
      technicianId,
      technicianId,
      technicianId,
    ]);
    expect(uisp.requests.length).toBe(requestsBefore);

    // Una OT reasignada a mano después se respeta: la reatribución solo toca lo de quien importó.
    await sql(`UPDATE work_orders SET assigned_user_id = $2 WHERE id = $1`, [
      orders[0]!['id'],
      otherStaffId,
    ]);
    await promotion.refreshAuthors(scope(), batchId, actorId);
    orders = await importedOrders(batchId);
    expect(orders[0]!['assigned']).toBe(otherStaffId);
  });

  it('CA-D8: el texto libre de UISP no llega a intermedias, filas, logs, auditoría ni colas', async () => {
    await connect();
    await mapTechnician();
    const seed = seedFor(7);
    registerFakeClient(seed);
    logs.length = 0;
    audit.logWithin.mockClear();
    queue.add.mockClear();

    const batchId = await simulatedBatch([seed]);
    await promoteNow(batchId);
    await mapTechnician();
    await promotion.refreshAuthors(scope(), batchId, actorId);
    await promotion.reconcile(scope(), batchId, actorId).catch(() => undefined);
    await connections.test(scope(), actorId).catch(() => undefined);
    await reversion.revert(scope(), batchId, actorId);

    // El falso sí lo entregó (la prueba no es vacua).
    const served = JSON.stringify(
      [...uisp.routes.entries()].filter(([path]) => path.includes(String(seed.ticketId))),
    );
    expect(served).toContain(FAKE_UISP_FREE_TEXT_MARKER);

    expect(logs.length).toBeGreaterThan(0);
    expect(logs.join('\n')).not.toContain(FAKE_UISP_FREE_TEXT_MARKER);
    // Solo el primer argumento (la entrada de auditoría); el segundo es el manager de la transacción.
    const auditEntries = audit.logWithin.mock.calls.map(([entry]) => entry as unknown);
    expect(JSON.stringify(auditEntries)).not.toContain(FAKE_UISP_FREE_TEXT_MARKER);
    expect(audit.logWithin.mock.calls.length).toBeGreaterThan(0);
    expect(JSON.stringify(queue.add.mock.calls)).not.toContain(FAKE_UISP_FREE_TEXT_MARKER);
    expect(queue.add.mock.calls.length).toBeGreaterThan(0);

    // Intermedias (descifradas), informe del lote y filas del tenant tampoco.
    const rows = await sql<{ payload_encrypted: string }>(
      `SELECT payload_encrypted FROM migration_staging_records WHERE batch_id = $1`,
      [batchId],
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(JSON.stringify(crypto.decryptPayload(row.payload_encrypted))).not.toContain(
        FAKE_UISP_FREE_TEXT_MARKER,
      );
    }
    const [batch] = await sql<Row>(
      `SELECT counts, rejections, promotion, reconciliation FROM migration_batches WHERE id = $1`,
      [batchId],
    );
    expect(JSON.stringify(batch)).not.toContain(FAKE_UISP_FREE_TEXT_MARKER);
    const [connection] = await sql<Row>(`SELECT * FROM migration_source_connections`);
    expect(JSON.stringify(connection)).not.toContain(FAKE_UISP_FREE_TEXT_MARKER);
  });

  it('CA-D8 (filas): lo importado a work_orders, enlaces y línea de tiempo no trae el marcador', async () => {
    await connect();
    await mapTechnician();
    const seed = seedFor(8);
    registerFakeClient(seed);
    const batchId = await simulatedBatch([seed]);
    await promoteNow(batchId);

    const dump = JSON.stringify({
      orders: await sql(`SELECT * FROM work_orders WHERE import_batch_id = $1`, [batchId]),
      links: await sql(`SELECT * FROM ticket_work_order_links WHERE import_batch_id = $1`, [
        batchId,
      ]),
      events: await sql(`SELECT * FROM ticket_timeline_events WHERE import_batch_id = $1`, [
        batchId,
      ]),
      comments: await sql(
        `SELECT c.* FROM ticket_comments c JOIN support_tickets t ON t.id = c.ticket_id
          WHERE t.import_batch_id = $1`,
        [batchId],
      ),
    });
    expect(dump.length).toBeGreaterThan(100);
    expect(dump).not.toContain(FAKE_UISP_FREE_TEXT_MARKER);
  });
});
