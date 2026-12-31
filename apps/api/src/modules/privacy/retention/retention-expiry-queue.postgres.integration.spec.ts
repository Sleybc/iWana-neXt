import { randomBytes, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { DataSource } from 'typeorm';
import { TenantContext, resolveMigrationDbCredentials, runInTenantSchema } from '@iwana/db';
import { MAINTENANCE_JOB_RETENTION } from '@iwana/shared';
import { CrmContractStandingReadAdapter } from '../../crm/privacy-adapters/crm-contract-standing-read.adapter';
import { CrmPersonalDataErasureAdapter } from '../../crm/privacy-adapters/crm-personal-data-erasure.adapter';
import { CrmTitularErasureParticipant } from '../../crm/privacy-adapters/titular-erasure/crm-titular-erasure.participant';
import { TitularPartyReadAdapter } from '../../parties/privacy/titular-party-read.adapter';
import { PartyTitularErasureParticipant } from '../../parties/privacy/party-titular-erasure.participant';
import { UserAccountErasureParticipant } from '../../users/privacy/user-account-erasure.participant';
import { WfmTitularErasureParticipant } from '../../wfm/privacy/wfm-titular-erasure.participant';
import { ExecutionOrderTitularErasureParticipant } from '../../tasks/privacy/execution-order-titular-erasure.participant';
import { OperationalTaskTitularErasureParticipant } from '../../tasks/privacy/operational-task-titular-erasure.participant';
import { MediaTitularErasureParticipant } from '../../media/privacy/media-titular-erasure.participant';
import { BillingTitularErasureParticipant } from '../../billing/privacy/billing-titular-erasure.participant';
import { BillingStandingReadAdapter } from '../../billing/privacy/billing-standing-read.adapter';
import { IBillingStandingReadPort } from '../requests/ports/billing-standing-read.port';
import { AssuranceTitularErasureParticipant } from '../../assurance/privacy/assurance-titular-erasure.participant';
import { NetworkTitularErasureParticipant } from '../../network/privacy/network-titular-erasure.participant';
import { SupplierProfileReadAdapter } from '../../inventory/privacy/supplier-profile-read.adapter';
import { InventoryTitularErasureParticipant } from '../../inventory/privacy/inventory-titular-erasure.participant';
import { PqrRetentionReadAdapter } from '../../assurance/privacy/pqr-retention-read.adapter';
import { IPqrRetentionReadPort } from '../requests/ports/pqr-retention-read.port';
import { IContractStandingReadPort } from '../requests/ports/contract-standing-read.port';
import { IPersonalDataErasurePort } from '../ports/personal-data-erasure.port';
import { AuditService } from '../../audit/audit.service';
import { ConservationDutyService } from './conservation-duty.service';
import { bogotaCivilDate } from '../ports/privacy-tenant-query';
import { RetentionAuditPort } from './retention-audit.port';
import {
  RETENTION_EXPIRY_ATTEMPTS,
  RETENTION_EXPIRY_BACKOFF_MS,
  RETENTION_EXPIRY_CRON_PATTERN,
  RETENTION_EXPIRY_QUEUE,
  RETENTION_EXPIRY_REPEATABLE_JOB_ID,
  RETENTION_EXPIRY_SWEEP_JOB,
  RETENTION_EXPIRY_TENANT_JOB,
  RETENTION_EXPIRY_TIME_ZONE,
} from './retention-expiry.constants';
import {
  makeRetentionExpiryTenantJobId,
  RetentionExpiryProcessor,
} from './retention-expiry.processor';
import { RetentionExpiryService } from './retention-expiry.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { MigrationTitularErasureParticipant } from '../../migration/privacy/migration-titular-erasure.participant';

/**
 * Vencimiento de retención con PostgreSQL y Redis reales: BullMQ valida el `jobId` y hereda las
 * opciones del repetible solo contra una cola real. Schema y prefijo de Redis propios. Sin PII.
 */
const redisTestUrl = process.env['REDIS_TEST_URL'];
const servicesAvailable =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' && Boolean(redisTestUrl);
const describeWithServices = servicesAvailable ? describe : describe.skip;
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;

jest.setTimeout(300_000);

describeWithServices('RetentionExpiryProcessor — cola real sobre PostgreSQL y Redis', () => {
  const schemaName = ephemeralSchemaName('tenant_hexp_cola_');
  const tenantId = randomUUID();
  const tenantSlug = `hexp-cola-${randomUUID().slice(0, 8)}`;
  const s = `"${schemaName}"`;

  let dataSource: DataSource;
  let service: RetentionExpiryService;
  let processor: RetentionExpiryProcessor;
  let queue: Queue | undefined;
  let queueOptions: ConstructorParameters<typeof Queue>[1] & object;

  beforeAll(async () => {
    const databaseName = process.env['DB_NAME'] ?? '';
    if (!allowedDatabaseName.test(databaseName)) {
      throw new Error(
        'Integración H-EXP cola: DB_NAME debe ser test o iwana_it_*; nunca desarrollo.',
      );
    }
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? 'localhost',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5432', 10),
      username: credentials.username,
      password: credentials.password,
      database: databaseName,
      entities: [],
      migrations: [],
      synchronize: false,
      logging: false,
      extra: { max: 3, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(`CREATE SCHEMA ${s}`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'H-EXP cola sintético', $2, $3, 'ACTIVE', 'hexp-cola@invalid.example')`,
      [tenantId, tenantSlug, schemaName],
    );
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    const moduleRef = await Test.createTestingModule({
      providers: [
        { provide: getDataSourceToken(), useValue: dataSource },
        { provide: DataSource, useValue: dataSource },
        {
          provide: ConfigService,
          useValue: new ConfigService({
            ...process.env,
            PII_HASH_KEY: randomBytes(32).toString('hex'),
          }),
        },
        { provide: AuditService, useValue: { logWithin: jest.fn(async () => undefined) } },
        CrmContractStandingReadAdapter,
        { provide: IContractStandingReadPort, useExisting: CrmContractStandingReadAdapter },
        BillingStandingReadAdapter,
        { provide: IBillingStandingReadPort, useExisting: BillingStandingReadAdapter },
        PqrRetentionReadAdapter,
        { provide: IPqrRetentionReadPort, useExisting: PqrRetentionReadAdapter },
        { provide: RetentionAuditPort, useExisting: AuditService },
        CrmTitularErasureParticipant,
        PartyTitularErasureParticipant,
        UserAccountErasureParticipant,
        WfmTitularErasureParticipant,
        ExecutionOrderTitularErasureParticipant,
        OperationalTaskTitularErasureParticipant,
        MediaTitularErasureParticipant,
        BillingTitularErasureParticipant,
        AssuranceTitularErasureParticipant,
        NetworkTitularErasureParticipant,
        SupplierProfileReadAdapter,
        InventoryTitularErasureParticipant,
        MigrationTitularErasureParticipant,
        CrmPersonalDataErasureAdapter,
        { provide: IPersonalDataErasurePort, useExisting: CrmPersonalDataErasureAdapter },
        ConservationDutyService,
        {
          provide: RetentionExpiryService,
          inject: [
            ConservationDutyService,
            IContractStandingReadPort,
            IPersonalDataErasurePort,
            RetentionAuditPort,
            IPqrRetentionReadPort,
          ],
          useFactory: (...deps: ConstructorParameters<typeof RetentionExpiryService>) => {
            deps[5] = new TitularPartyReadAdapter();
            return new RetentionExpiryService(...deps);
          },
        },
      ],
    }).compile();
    service = moduleRef.get(RetentionExpiryService);

    const redisUrl = new URL(redisTestUrl!);
    queueOptions = {
      connection: {
        host: redisUrl.hostname,
        port: Number(redisUrl.port || 6379),
        db: Number(redisUrl.pathname.slice(1) || 0),
        ...(redisUrl.password ? { password: decodeURIComponent(redisUrl.password) } : {}),
      },
      prefix: `hexpcola${randomUUID().replaceAll('-', '')}`,
    };
    queue = new Queue(RETENTION_EXPIRY_QUEUE, queueOptions);
    processor = new RetentionExpiryProcessor(dataSource, queue, service);
  }, 180_000);

  // Nada se minimiza: las vencidas de un caso seguirían pendientes en el siguiente.
  afterEach(async () => {
    await queue?.obliterate({ force: true });
    await dataSource?.query(
      `DELETE FROM ${s}.data_subject_request_tasks; DELETE FROM ${s}.data_subject_requests;
       DELETE FROM ${s}.privacy_retention_expiry_runs`,
    );
  });

  afterAll(async () => {
    await queue?.close();
    if (!dataSource?.isInitialized) return;
    if (!/^tenant_hexp_cola_itx[0-9a-z]{8}[a-f0-9]{8}$/u.test(schemaName)) {
      throw new Error('Schema de limpieza inválido.');
    }
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  async function insertExpiredRequests(count: number, resolvedAt: string): Promise<string[]> {
    const rows = (await dataSource.query(
      `INSERT INTO ${s}.data_subject_requests
         (id, requester_kind, kind, "right", status, received_at, due_at,
          identity_verification_method, identity_verified_at, identity_verified_by,
          requester_name_encrypted, response_text, resolved_at, resolved_by)
       SELECT gen_random_uuid(), 'TITULAR', 'CONSULTA', 'CONOCER', 'RESUELTA', '2018-01-10',
         '2018-01-24', 'DOCUMENTO_PRESENCIAL', '2018-01-11T12:00:00Z', $1::uuid,
         'sintetico', 'Texto sintético', $2::timestamptz, $1::uuid
         FROM generate_series(1, $3::int)
       RETURNING id::text`,
      [randomUUID(), resolvedAt, count],
    )) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }

  /** Encola el job del día y procesa la cola hasta vaciarla. */
  async function runQueue(): Promise<void> {
    await queue!.add(
      RETENTION_EXPIRY_TENANT_JOB,
      { version: 1, tenantId, runId: randomUUID() },
      {
        jobId: makeRetentionExpiryTenantJobId(tenantId, bogotaCivilDate(new Date())),
        attempts: RETENTION_EXPIRY_ATTEMPTS,
        backoff: { type: 'exponential', delay: RETENTION_EXPIRY_BACKOFF_MS },
      },
    );
    const worker = new Worker(RETENTION_EXPIRY_QUEUE, (job) => processor.process(job), {
      ...queueOptions,
      concurrency: 1,
    });
    try {
      // Rechaza al primer fallo: el backoff de 30 s no se agota.
      await new Promise<void>((resolve, reject) => {
        worker.on('drained', () => resolve());
        worker.on('failed', (_job, error) => reject(error));
        worker.on('error', reject);
      });
    } finally {
      await worker.close();
    }
  }

  it('CA-EXP-13: 205 solicitudes vencidas quedan clasificadas en tres lotes sin saltar ninguna', async () => {
    await insertExpiredRequests(205, '2019-06-01T12:00:00Z');
    await runQueue();

    const [totals] = (await dataSource.query(
      `SELECT (SELECT COUNT(*)::int FROM ${s}.data_subject_requests
                  WHERE minimized_at IS NOT NULL) AS minimizadas,
                (SELECT COUNT(*)::int FROM ${s}.privacy_retention_expiry_runs
                  WHERE tipo = 'REQUEST' AND estado = 'PENDING') AS pendientes`,
    )) as Array<{ minimizadas: number; pendientes: number }>;
    expect(totals).toEqual({ minimizadas: 0, pendientes: 205 });
    expect(await queue!.getJobCounts()).toMatchObject({
      active: 0,
      waiting: 0,
      delayed: 0,
      failed: 0,
      completed: 3,
    });
    const completed = await queue!.getCompleted();
    expect(new Set(completed.map((job) => job.id)).size).toBe(3);
    const verification = await runInTenantSchema(dataSource, schemaName, (queryRunner) =>
      TenantContext.run({ tenantId, schemaName, tenantSlug }, () =>
        service.verifyTenant(queryRunner.manager),
      ),
    );
    expect(verification).toMatchObject({
      solicitudesVencidasSinMinimizar: 205,
      esperanDecision: { titulares: 0, prospectos: 0, solicitudes: 205, total: 205 },
      requierenRevision: 0,
      tenantConciliado: true,
    });
  });

  it('CA-EXP-13: 100 solicitudes retenidas al frente no detienen las vencidas de detrás', async () => {
    const held = await insertExpiredRequests(100, '2018-06-01T12:00:00Z');
    await dataSource.query(
      `INSERT INTO ${s}.data_subject_request_tasks (request_id, kind, due_at)
       SELECT unnest($1::uuid[]), 'SUSPENDER_COBRO_EXTERNO', '2018-02-01'`,
      [held],
    );
    const expired = await insertExpiredRequests(5, '2019-06-01T12:00:00Z');
    await runQueue();

    const [totals] = (await dataSource.query(
      `SELECT (SELECT COUNT(*)::int FROM ${s}.data_subject_requests
                WHERE minimized_at IS NOT NULL) AS minimizadas,
              (SELECT COUNT(*)::int FROM ${s}.privacy_retention_expiry_runs
                WHERE target_id = ANY($1::uuid[]) AND estado = 'PENDING') AS pendientes,
              (SELECT COUNT(*)::int FROM ${s}.privacy_retention_expiry_runs
                WHERE target_id = ANY($2::uuid[]) AND estado = 'ATTENTION_REQUIRED'
                  AND reason_code = 'REQUEST_ACTIVE_HOLD') AS retenidas`,
      [expired, held],
    )) as Array<Record<string, number>>;
    expect(totals).toEqual({ minimizadas: 0, pendientes: 5, retenidas: 100 });
    expect(await queue!.getJobCounts()).toMatchObject({
      active: 0,
      waiting: 0,
      delayed: 0,
      failed: 0,
      completed: 2,
    });
  });

  it('el repetible ya programado sin retención queda único y con la familia M', async () => {
    await queue!.add(
      RETENTION_EXPIRY_SWEEP_JOB,
      {},
      {
        repeat: { pattern: RETENTION_EXPIRY_CRON_PATTERN, tz: RETENTION_EXPIRY_TIME_ZONE },
        jobId: RETENTION_EXPIRY_REPEATABLE_JOB_ID,
      },
    );
    expect((await queue!.getDelayed())[0]?.opts.removeOnFail).toBeUndefined();

    await processor.onApplicationBootstrap();

    expect(await queue!.getRepeatableJobs()).toHaveLength(1);
    const scheduled = await queue!.getDelayed();
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]?.opts).toMatchObject(MAINTENANCE_JOB_RETENTION);
  });
});
