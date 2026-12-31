import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource, type QueryRunner } from 'typeorm';
import {
  AuditLog,
  ExecutionOrder,
  ExecutionOrderActivity,
  ExecutionOrderAuditIntent,
  ExecutionOrderIdempotencyRecord,
  ExecutionOrderItemUsage,
  ExecutionOrderOutboxEvent,
  ExecutionOrderStatusTransition,
  resolveMigrationDbCredentials,
  runInTenantSchema,
  ScheduleEvent,
  TenantContext,
  VisitRequest,
} from '@iwana/db';
import {
  AccessPermissionKey,
  UserRole,
  WfmWorkType,
  WorkOrderPriority,
  WorkOrderSourceContext,
} from '@iwana/shared';
import { verifyAnonymizedTenant } from '../../../cli/anonymize-titular';
import { AuditService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { AssuranceTitularErasureParticipant } from '../../assurance/privacy/assurance-titular-erasure.participant';
import { PqrRetentionReadAdapter } from '../../assurance/privacy/pqr-retention-read.adapter';
import { TitularPartyReadAdapter } from '../../parties/privacy/titular-party-read.adapter';
import { BillingStandingReadAdapter } from '../../billing/privacy/billing-standing-read.adapter';
import { BillingTitularErasureParticipant } from '../../billing/privacy/billing-titular-erasure.participant';
import { CrmContractStandingReadAdapter } from '../../crm/privacy-adapters/crm-contract-standing-read.adapter';
import { CrmPersonalDataErasureAdapter } from '../../crm/privacy-adapters/crm-personal-data-erasure.adapter';
import { CrmTitularErasureParticipant } from '../../crm/privacy-adapters/titular-erasure/crm-titular-erasure.participant';
import { SupplierProfileReadAdapter } from '../../inventory/privacy/supplier-profile-read.adapter';
import { InventoryTitularErasureParticipant } from '../../inventory/privacy/inventory-titular-erasure.participant';
import { MediaTitularErasureParticipant } from '../../media/privacy/media-titular-erasure.participant';
import { NetworkTitularErasureParticipant } from '../../network/privacy/network-titular-erasure.participant';
import { PartyTitularErasureParticipant } from '../../parties/privacy/party-titular-erasure.participant';
import { ConservationDutyService } from '../../privacy/retention/conservation-duty.service';
import { RetentionExpiryService } from '../../privacy/retention/retention-expiry.service';
import { ExecutionOrderTitularErasureParticipant } from '../../tasks/privacy/execution-order-titular-erasure.participant';
import { OperationalTaskTitularErasureParticipant } from '../../tasks/privacy/operational-task-titular-erasure.participant';
import { ExecutionOrdersService } from '../../tasks/services/execution-orders.service';
import { UserAccountErasureParticipant } from '../../users/privacy/user-account-erasure.participant';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { VisitRequestsService } from '../services/visit-requests.service';
import { readTenantColumns } from '../../crm/privacy-adapters/titular-erasure/titular-erasure-sql';
import { originExpedienteId, visitRequestOriginPredicate } from './visit-request-titular-link';
import { WfmTitularErasureParticipant } from './wfm-titular-erasure.participant';
import { MigrationTitularErasureParticipant } from '../../migration/privacy/migration-titular-erasure.participant';

/**
 * Una solicitud creada por API puede declarar a su titular solo en `origin_ref` (el expediente en
 * origen CRM, el ticket en origen Mesa de ayuda) y quedar sin los cuatro vínculos estructurales
 * hasta que se agenda. La supresión debe alcanzarla igual, y solo con un vínculo inequívoco.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;

jest.setTimeout(900_000);

const CLI_KEYS = {
  hashKey: Buffer.from('26'.repeat(32), 'hex'),
  activeEncryptionKey: Buffer.from('37'.repeat(32), 'hex'),
  previousEncryptionKey: null,
};

const VISIT_TEXT = {
  title: 'Visita ficticia de Titular Inventado',
  description: 'Descripción ficticia',
  origin_label: 'Oportunidad ficticia',
  address: 'Calle Ficticia 000',
  municipality: 'Municipio Ficticio',
  sector: 'Sector Ficticio',
  latitude: '1.2345678',
  longitude: '-70.1234567',
};
const ERASED_VISIT = {
  title: 'ANONIMIZADO',
  description: null,
  origin_label: null,
  address: null,
  municipality: null,
  sector: null,
  latitude: null,
  longitude: null,
};

describeWithDb('Supresión de visitas ligadas al titular solo por su origen (PostgreSQL)', () => {
  const schemaName = ephemeralSchemaName('tenant_wfm_origin_');
  const tenantId = randomUUID();
  const tenantSlug = `wfm-origin-${randomUUID().slice(0, 8)}`;
  const actorId = randomUUID();
  const actor = {
    sub: actorId,
    role: UserRole.ADMIN,
    type: 'tenant',
    tenantId,
    schemaName,
    jti: randomUUID(),
  } as JwtPayload;

  let dataSource: DataSource | undefined;
  let adapter: CrmPersonalDataErasureAdapter;
  let visitRequests: VisitRequestsService;
  let executionOrders: ExecutionOrdersService;
  let retention: RetentionExpiryService;

  const inTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug }, operation);

  const inSchema = <T>(operation: (qr: QueryRunner) => Promise<T>): Promise<T> =>
    inTenant(() => runInTenantSchema(dataSource!, schemaName, operation));

  const q = async <T>(sql: string, params: unknown[] = []): Promise<T[]> =>
    (await dataSource!.query(sql.replaceAll('{s}', `"${schemaName}"`), params)) as T[];

  async function makeProspect(id: string = randomUUID()): Promise<{ id: string; hmac: string }> {
    const hmac = randomBytes(32).toString('hex');
    await q(
      `INSERT INTO {s}.expediente_records
         (id, tenant_id, full_name, document_number_hmac, status, status_changed_at, created_by)
       VALUES ($1, $2, 'Titular Inventado', $3, 'DESCARTADO', '2024-01-01T12:00:00Z', $4)`,
      [id, tenantId, hmac, actorId],
    );
    return { id, hmac };
  }

  /** Forma persistida de una solicitud nunca agendada; por defecto sin ningún vínculo. */
  async function insertVisit(row: {
    originContext: WorkOrderSourceContext;
    originRef: string | null;
    originLabel?: string;
    expedienteId?: string;
    deleted?: boolean;
  }): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO {s}.visit_requests
         (id, tenant_id, status, origin_context, origin_ref, origin_label, work_type, priority,
          title, description, address, municipality, sector, latitude, longitude, expediente_id,
          requested_by_user_id, deleted_at)
       VALUES ($1, $2, 'READY_TO_SCHEDULE', $3, $4, $5, 'INSTALLATION', 'NORMAL',
               $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        id,
        tenantId,
        row.originContext,
        row.originRef,
        row.originLabel ?? VISIT_TEXT.origin_label,
        VISIT_TEXT.title,
        VISIT_TEXT.description,
        VISIT_TEXT.address,
        VISIT_TEXT.municipality,
        VISIT_TEXT.sector,
        VISIT_TEXT.latitude,
        VISIT_TEXT.longitude,
        row.expedienteId ?? null,
        actorId,
        row.deleted ? new Date() : null,
      ],
    );
    return id;
  }

  async function makeTicket(expedienteRef: string, requesterId?: string): Promise<string> {
    const id = randomUUID();
    await q(
      `INSERT INTO {s}.support_tickets
         (id, tenant_id, ticket_number, type, subject, requester_type, subject_type,
          subject_ref_id, created_by_user_id, requester_ref_id)
       VALUES ($1, $2, $3, 'CUSTOMER_INCIDENT', 'Asunto ficticio', $6, 'EXPEDIENTE', $4, $5, $7)`,
      [
        id,
        tenantId,
        `T-${id.slice(0, 8)}`,
        expedienteRef,
        actorId,
        requesterId ? 'SUBSCRIBER' : 'EXTERNAL',
        requesterId ?? null,
      ],
    );
    return id;
  }

  async function insertRow(table: string, row: Record<string, unknown>): Promise<void> {
    const values = Object.keys(row).map((_, index) => `$${index + 1}`);
    await q(
      `INSERT INTO {s}.${table} (${Object.keys(row).join(', ')}) VALUES (${values.join(', ')})`,
      Object.values(row),
    );
  }

  async function insertOrder(links: Record<string, string>): Promise<string> {
    const id = randomUUID();
    const row: Record<string, unknown> = {
      id,
      tenant_id: tenantId,
      execution_order_number: `OT-${id.slice(0, 8)}`,
      origin_context: 'MANUAL',
      customer_display_label: 'Titular Inventado',
      work_type: 'INSTALLATION',
      work_summary: 'Resumen ficticio',
      ...links,
    };
    await insertRow('execution_orders', row);
    return id;
  }

  const orderLabel = async (id: string) =>
    (
      await q<{ label: string }>(
        'SELECT customer_display_label AS label FROM {s}.execution_orders WHERE id = $1',
        [id],
      )
    )[0]?.label;

  async function insertTask(links: Record<string, string> = {}): Promise<string> {
    const id = randomUUID();
    const row: Record<string, unknown> = {
      id,
      tenant_id: tenantId,
      task_number: `TK-${id.slice(0, 8)}`,
      type: 'INSTALLATION',
      title: 'Tarea ficticia',
      origin_context: 'MANUAL',
      responsible_type: 'USER',
      responsible_ref_id: actorId,
      recipient_type: 'INTERNAL_AREA',
      execution_mode: 'FIELD_SERVICE',
      ...links,
    };
    await insertRow('operational_tasks', row);
    return id;
  }

  const taskTitle = async (id: string) =>
    (await q<{ title: string }>('SELECT title FROM {s}.operational_tasks WHERE id = $1', [id]))[0]
      ?.title;

  const createVisitByApi = async (originRef: string): Promise<string> =>
    (
      await inTenant(() =>
        visitRequests.createVisitRequest(
          {
            originContext: WorkOrderSourceContext.CRM,
            originRef,
            originLabel: VISIT_TEXT.origin_label,
            workType: WfmWorkType.INSTALLATION,
            priority: WorkOrderPriority.NORMAL,
            title: VISIT_TEXT.title,
            description: VISIT_TEXT.description,
            address: VISIT_TEXT.address,
            municipality: VISIT_TEXT.municipality,
            sector: VISIT_TEXT.sector,
            latitude: Number(VISIT_TEXT.latitude),
            longitude: Number(VISIT_TEXT.longitude),
          },
          actor,
          [AccessPermissionKey.WFM_DISPATCH_READ],
        ),
      )
    ).id;

  const visitText = async (id: string) =>
    (
      await q<Record<string, unknown>>(
        `SELECT title, description, origin_label, address, municipality, sector,
                latitude::text AS latitude, longitude::text AS longitude
           FROM {s}.visit_requests WHERE id = $1`,
        [id],
      )
    )[0];

  /** Camino de la solicitud: sin Party, por HMAC del documento. */
  const byDocument = (titular: { id: string; hmac: string }) => ({
    requestId: randomUUID(),
    partyId: null,
    requesterDocumentHmac: titular.hmac,
  });
  async function erase(target: ReturnType<typeof byDocument>, expedienteId: string): Promise<void> {
    await inSchema((qr) =>
      adapter.anonymize(
        { ...target, expedienteIds: [expedienteId], actorId },
        { manager: qr.manager },
      ),
    );
    const [marked] = await q<{ marked: boolean }>(
      `SELECT anonymized_at IS NOT NULL AS marked FROM {s}.expediente_records WHERE id = $1`,
      [expedienteId],
    );
    expect(marked?.marked).toBe(true);
  }

  async function provision(schema: string, id: string): Promise<void> {
    const slug = schema === schemaName ? tenantSlug : `wfm-origin-${randomUUID().slice(0, 8)}`;
    await dataSource!.query(`CREATE SCHEMA "${schema}"`);
    await dataSource!.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Supresión por origen ficticia', $2, $3, 'ACTIVE', 'wfm-origin@example.invalid')`,
      [id, slug, schema],
    );
    const tenantDataSource = createTenantDataSource(dataSource!, schema, slug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
  }

  async function deprovision(schema: string): Promise<void> {
    await dataSource!.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await dataSource!.query('DELETE FROM public.tenants WHERE schema_name = $1', [schema]);
  }

  beforeAll(async () => {
    const databaseName = process.env['DB_NAME'] ?? '';
    if (!allowedDatabaseName.test(databaseName)) {
      throw new Error(
        'Supresión por origen: DB_NAME debe ser test o iwana_it_*; nunca desarrollo.',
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
      entities: [
        AuditLog,
        ExecutionOrder,
        ExecutionOrderActivity,
        ExecutionOrderAuditIntent,
        ExecutionOrderIdempotencyRecord,
        ExecutionOrderItemUsage,
        ExecutionOrderOutboxEvent,
        ExecutionOrderStatusTransition,
        ScheduleEvent,
        VisitRequest,
      ],
      migrations: [],
      synchronize: false,
      logging: false,
      extra: { max: 2, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await provision(schemaName, tenantId);

    const moduleRef = await Test.createTestingModule({
      providers: [
        {
          provide: ConfigService,
          useValue: new ConfigService({
            ...process.env,
            PII_HASH_KEY: randomBytes(32).toString('hex'),
          }),
        },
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
        CrmContractStandingReadAdapter,
        BillingStandingReadAdapter,
        PqrRetentionReadAdapter,
      ],
    }).compile();
    adapter = moduleRef.get(CrmPersonalDataErasureAdapter);

    const audit = new AuditService(dataSource, {} as never);
    const standing = moduleRef.get(CrmContractStandingReadAdapter);
    const pqr = moduleRef.get(PqrRetentionReadAdapter);
    retention = new RetentionExpiryService(
      new ConservationDutyService(standing, moduleRef.get(BillingStandingReadAdapter), pqr),
      standing,
      adapter,
      audit,
      pqr,
      new TitularPartyReadAdapter(),
    );
    // Crear solo usa la base, la auditoría y el nombre del expediente para la respuesta.
    const unused = undefined as never;
    visitRequests = new VisitRequestsService(
      dataSource,
      unused,
      unused,
      unused,
      unused,
      { findDisplayNamesByIds: async () => new Map() } as never,
      unused,
      unused,
      audit,
      unused,
      unused,
      {} as never,
    );
    executionOrders = new ExecutionOrdersService(
      dataSource,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { canSuperviseExecutionOrder: async () => true } as never,
    );
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await deprovision(schemaName);
    } finally {
      await dataSource.destroy();
    }
  });

  describe('expediente solo en origin_ref, con origen CRM', () => {
    it('solicitud del titular: suprime la visita creada por API y nunca agendada', async () => {
      const titular = await makeProspect();
      const visitId = await createVisitByApi(titular.id);
      const [links] = await q(
        `SELECT expediente_id, subscriber_id, contract_id, ticket_id, schedule_event_id
           FROM {s}.visit_requests WHERE id = $1`,
        [visitId],
      );
      expect(links).toEqual({
        expediente_id: null,
        subscriber_id: null,
        contract_id: null,
        ticket_id: null,
        schedule_event_id: null,
      });

      await erase(byDocument(titular), titular.id);

      expect(await visitText(visitId)).toEqual(ERASED_VISIT);
    });

    it('vencimiento automático del prospecto descartado: suprime su visita nunca agendada', async () => {
      const titular = await makeProspect();
      const visitId = await createVisitByApi(titular.id);

      await inSchema((qr) =>
        retention.runTenantBatch(qr.manager, { mode: 'apply', actorId, runId: randomUUID() }),
      );

      expect(
        await q('SELECT estado FROM {s}.privacy_retention_expiry_runs WHERE target_id = $1', [
          titular.id,
        ]),
      ).toEqual([{ estado: 'COMPLETE' }]);
      expect(await visitText(visitId)).toEqual(ERASED_VISIT);
    });

    it('--verify-only delata la visita que conserva datos de un titular ya suprimido', async () => {
      const titular = await makeProspect();
      await erase(byDocument(titular), titular.id);
      await insertVisit({ originContext: WorkOrderSourceContext.CRM, originRef: titular.id });

      const report = await verifyAnonymizedTenant(dataSource!, schemaName, CLI_KEYS);

      const finding = report.findings.find((item) => item.titularIds.includes(titular.id));
      expect(finding?.tables.map((item) => item.table)).toEqual(['visit_requests']);
    });

    it('la vista previa cuenta la visita que la supresión debe cambiar', async () => {
      const titular = await makeProspect();
      await createVisitByApi(titular.id);

      const plan = await inSchema((qr) =>
        adapter.plan(byDocument(titular), { manager: qr.manager }),
      );

      expect(plan.counts.OPERACION_CAMPO).toBe(1);
    });

    it('alcanza la referencia en mayúsculas, como la guarda la API', async () => {
      const titular = await makeProspect();
      const visitId = await createVisitByApi(titular.id.toUpperCase());

      await erase(byDocument(titular), titular.id);

      expect(await visitText(visitId)).toEqual(ERASED_VISIT);
    });

    it('alcanza la referencia sin guiones, como la guarda la API', async () => {
      const titular = await makeProspect();
      const visitId = await createVisitByApi(titular.id.replaceAll('-', ''));

      await erase(byDocument(titular), titular.id);

      expect(await visitText(visitId)).toEqual(ERASED_VISIT);
    });

    it('alcanza la referencia con espacios alrededor', async () => {
      const titular = await makeProspect();
      const visitId = await insertVisit({
        originContext: WorkOrderSourceContext.CRM,
        originRef: `  ${titular.id} `,
      });

      await erase(byDocument(titular), titular.id);

      expect(await visitText(visitId)).toEqual(ERASED_VISIT);
    });

    it('alcanza la visita borrada lógicamente', async () => {
      const titular = await makeProspect();
      const visitId = await insertVisit({
        originContext: WorkOrderSourceContext.CRM,
        originRef: titular.id,
        deleted: true,
      });

      await erase(byDocument(titular), titular.id);

      expect(await visitText(visitId)).toEqual(ERASED_VISIT);
    });
  });

  // Hueco conocido: RUNBOOK-PRIVACY-BLOQUEO-SUPRESION-MANUAL v1.1 §A.1 bis, «Huecos que siguen
  // abiertos». El ticket del titular puede tener otro solicitante, y la visita u orden ser suya.
  describe.each([
    ['sin otro solicitante', undefined],
    ['con otro solicitante', randomUUID()],
  ])('ligadas solo por un ticket del titular %s: se conservan', (_case, requesterId) => {
    it('la visita de origen Mesa de ayuda', async () => {
      const titular = await makeProspect();
      const ticketId = await makeTicket(titular.id, requesterId);
      const visitId = await insertVisit({
        originContext: WorkOrderSourceContext.ASSURANCE,
        originRef: ticketId,
      });

      await erase(byDocument(titular), titular.id);

      const [ticket] = await q<{ subject: string }>(
        'SELECT subject FROM {s}.support_tickets WHERE id = $1',
        [ticketId],
      );
      expect(ticket?.subject).toBe('ANONIMIZADO');
      expect(await visitText(visitId)).toEqual(VISIT_TEXT);
    });

    it('la orden directa, por su origen Mesa de ayuda o por ticket_id', async () => {
      const titular = await makeProspect();
      const ticketId = await makeTicket(titular.id, requesterId);
      const byOrigin = await insertOrder({ origin_context: 'ASSURANCE', origin_ref_id: ticketId });
      const byTicket = await insertOrder({ ticket_id: ticketId });

      await erase(byDocument(titular), titular.id);

      expect(await orderLabel(byOrigin)).toBe('Titular Inventado');
      expect(await orderLabel(byTicket)).toBe('Titular Inventado');
    });
  });

  const upper = (id: string) => id.toUpperCase();
  const withoutHyphens = (id: string) => id.replaceAll('-', '');

  it.each([
    ['origen CRM, en mayúsculas', 'CRM', 'INTERNAL_AREA', 'origin_ref_id', upper],
    ['origen CRM, sin guiones', 'CRM', 'INTERNAL_AREA', 'origin_ref_id', withoutHyphens],
    ['destinatario, en mayúsculas', 'MANUAL', 'PROSPECT', 'recipient_ref_id', upper],
    ['destinatario, sin guiones', 'MANUAL', 'PROSPECT', 'recipient_ref_id', withoutHyphens],
  ])(
    'tarea operativa con el expediente en otra forma (%s): la suprime',
    async (_case, originContext, recipientType, refColumn, form) => {
      const titular = await makeProspect();
      const taskId = randomUUID();
      await q(
        `INSERT INTO {s}.operational_tasks
           (id, tenant_id, task_number, type, title, description, origin_context, responsible_type,
            responsible_ref_id, recipient_type, recipient_label, execution_mode, ${refColumn})
         VALUES ($1, $2, $3, 'INSTALLATION', 'Tarea ficticia', 'Detalle ficticio', $4, 'USER', $5,
                 $6, 'Titular Inventado', 'IMMEDIATE', $7)`,
        [
          taskId,
          tenantId,
          `TK-${taskId.slice(0, 8)}`,
          originContext,
          actorId,
          recipientType,
          form(titular.id),
        ],
      );

      await erase(byDocument(titular), titular.id);

      const [task] = await q(
        'SELECT title, description, recipient_label FROM {s}.operational_tasks WHERE id = $1',
        [taskId],
      );
      expect(task).toEqual({ title: 'ANONIMIZADO', description: null, recipient_label: null });
    },
  );

  it.each([
    ['en mayúsculas', upper],
    ['sin guiones', withoutHyphens],
  ])('orden de trabajo con el expediente %s en source_ref: la suprime', async (_case, form) => {
    const titular = await makeProspect();
    const workOrderId = randomUUID();
    await q(
      `INSERT INTO {s}.work_orders
         (id, tenant_id, code, type, source_context, source_ref, summary, notes, created_by,
          assigned_user_id)
       VALUES ($1, $2, $3, 'INSTALLATION', 'CRM', $4, 'Resumen ficticio', 'Nota ficticia', $5, $5)`,
      [workOrderId, tenantId, `W-${workOrderId.slice(0, 8)}`, form(titular.id), actorId],
    );

    await erase(byDocument(titular), titular.id);

    const [workOrder] = await q('SELECT summary, notes FROM {s}.work_orders WHERE id = $1', [
      workOrderId,
    ]);
    expect(workOrder).toEqual({ summary: 'ANONIMIZADO', notes: null });
  });

  it.each([
    ['canónica', (id: string) => id],
    ['sin guiones', withoutHyphens],
  ])('OT de despacho directo con origen CRM (referencia %s): la suprime', async (_case, form) => {
    const titular = await makeProspect();
    const { id } = await inTenant(() =>
      executionOrders.dispatchFromCoordination(
        {
          originContext: WorkOrderSourceContext.CRM,
          originRefId: form(titular.id),
          workType: WfmWorkType.INSTALLATION,
          organizationSiteId: randomUUID(),
          customerDisplayLabel: 'Titular Inventado',
          serviceAddress: 'Calle Ficticia 000',
          workSummary: 'Resumen ficticio',
        },
        actor,
      ),
    );

    await erase(byDocument(titular), titular.id);

    const [order] = await q(
      `SELECT customer_display_label, service_address, work_summary
         FROM {s}.execution_orders WHERE id = $1`,
      [id],
    );
    expect(order).toEqual({
      customer_display_label: 'ANONIMIZADO',
      service_address: null,
      work_summary: 'ANONIMIZADO',
    });
  });

  describe('sin vínculo inequívoco no se toca la visita', () => {
    it('conserva la de otro expediente aunque comparta el código corto de la etiqueta', async () => {
      const titular = await makeProspect();
      const code = titular.id.slice(0, 8);
      const other = await makeProspect(`${code}${randomUUID().slice(8)}`);
      const originLabel = `Oportunidad ${code.toUpperCase()}`;
      const visitId = await insertVisit({
        originContext: WorkOrderSourceContext.CRM,
        originRef: other.id,
        originLabel,
      });

      await erase(byDocument(titular), titular.id);

      expect(await visitText(visitId)).toEqual({ ...VISIT_TEXT, origin_label: originLabel });
    });

    it('conserva la que tiene como expediente propio el de otro titular', async () => {
      const titular = await makeProspect();
      const other = await makeProspect();
      const visitId = await insertVisit({
        originContext: WorkOrderSourceContext.CRM,
        originRef: titular.id,
        expedienteId: other.id,
      });

      await erase(byDocument(titular), titular.id);

      expect(await visitText(visitId)).toEqual(VISIT_TEXT);
    });

    it.each(['subscriber_id', 'contract_id', 'ticket_id'])(
      'conserva la que además apunta a otro registro por %s',
      async (column) => {
        const titular = await makeProspect();
        const visitId = await insertVisit({
          originContext: WorkOrderSourceContext.CRM,
          originRef: titular.id,
        });
        await q(`UPDATE {s}.visit_requests SET ${column} = $1 WHERE id = $2`, [
          randomUUID(),
          visitId,
        ]);

        await erase(byDocument(titular), titular.id);

        expect(await visitText(visitId)).toEqual(VISIT_TEXT);
      },
    );

    it('conserva la de un origen que no declara expediente en su referencia', async () => {
      const titular = await makeProspect();
      const visitId = await insertVisit({
        originContext: WorkOrderSourceContext.MANUAL,
        originRef: titular.id,
      });

      await erase(byDocument(titular), titular.id);

      expect(await visitText(visitId)).toEqual(VISIT_TEXT);
    });
  });

  describe('órdenes de ejecución de despacho directo', () => {
    it.each(['subscriber_id', 'ticket_id', 'visit_request_id', 'schedule_event_id', 'task_id'])(
      'conserva la que declara al titular en su origen pero apunta a otro registro por %s',
      async (column) => {
        const titular = await makeProspect();
        const orderId = await insertOrder({
          origin_context: 'CRM',
          origin_ref_id: titular.id,
          [column]: column === 'task_id' ? await insertTask() : randomUUID(),
        });

        await erase(byDocument(titular), titular.id);

        expect(await orderLabel(orderId)).toBe('Titular Inventado');
      },
    );

    it('conserva la de origen CRM del titular si declara un ticket, aunque sea suyo', async () => {
      const titular = await makeProspect();
      const orderId = await insertOrder({
        origin_context: 'CRM',
        origin_ref_id: titular.id,
        ticket_id: await makeTicket(titular.id),
      });

      await erase(byDocument(titular), titular.id);

      expect(await orderLabel(orderId)).toBe('Titular Inventado');
    });

    it.each(['MANUAL', 'PROVISIONING'])(
      'conserva la que usa el mismo identificador con origen %s, que no declara titular',
      async (originContext) => {
        const titular = await makeProspect();
        const orderId = await insertOrder({
          origin_context: originContext,
          origin_ref_id: titular.id,
        });

        await erase(byDocument(titular), titular.id);

        expect(await orderLabel(orderId)).toBe('Titular Inventado');
      },
    );
  });

  describe('tareas ligadas solo por execution_orders.task_id: no se tocan', () => {
    async function titularWithOrder(taskId: string) {
      const titular = await makeProspect();
      const visitId = await insertVisit({
        originContext: WorkOrderSourceContext.CRM,
        originRef: titular.id,
      });
      const orderId = await insertOrder({ visit_request_id: visitId, task_id: taskId });
      return { titular, orderId };
    }

    it.each([
      ['no declara a nadie', {}],
      ['destinatario externo', { recipient_type: 'EXTERNAL_PARTY', recipient_label: 'Otro' }],
      ['destinatario contratista', { recipient_type: 'CONTRACTOR', recipient_label: 'Otro' }],
      ['origen agenda', { origin_context: 'WFM', origin_ref_id: randomUUID() }],
      ['origen cobro', { origin_context: 'BILLING', origin_ref_id: randomUUID() }],
      ['origen CRM de otro', { origin_context: 'CRM', origin_ref_id: randomUUID() }],
      ['ticket de otro', { ticket_id: randomUUID() }],
    ])('%s', async (_case, links) => {
      const taskId = await insertTask(links);
      const { titular, orderId } = await titularWithOrder(taskId);

      await erase(byDocument(titular), titular.id);

      expect(await orderLabel(orderId)).toBe('ANONIMIZADO');
      expect(await taskTitle(taskId)).toBe('Tarea ficticia');
    });

    it('la usa también una visita de origen Tareas de otro titular', async () => {
      const other = await makeProspect();
      const taskId = await insertTask();
      const otherVisit = await insertVisit({
        originContext: WorkOrderSourceContext.TASKS,
        originRef: taskId,
        expedienteId: other.id,
      });
      const { titular } = await titularWithOrder(taskId);

      await erase(byDocument(titular), titular.id);

      expect(await taskTitle(taskId)).toBe('Tarea ficticia');
      expect(await visitText(otherVisit)).toEqual(VISIT_TEXT);
    });
  });

  it('tickets: el que guarda el expediente en mayúsculas también se alcanza', async () => {
    const titular = await makeProspect();
    const exact = await makeTicket(titular.id);
    const upperCase = await makeTicket(titular.id.toUpperCase());

    await erase(byDocument(titular), titular.id);

    expect(
      await q('SELECT subject FROM {s}.support_tickets WHERE id = ANY($1)', [[exact, upperCase]]),
    ).toEqual([{ subject: 'ANONIMIZADO' }, { subject: 'ANONIMIZADO' }]);
  });

  it('un texto libre en origin_ref no aborta la supresión ni se toca', async () => {
    const titular = await makeProspect();
    const freeText = await insertVisit({
      originContext: WorkOrderSourceContext.CRM,
      originRef: `Oportunidad ${titular.id.slice(0, 8)} (texto libre)`,
    });
    const own = await createVisitByApi(titular.id);

    await erase(byDocument(titular), titular.id);

    expect(await visitText(own)).toEqual(ERASED_VISIT);
    expect(await visitText(freeText)).toEqual(VISIT_TEXT);
  });

  it('una segunda ejecución no cambia nada', async () => {
    const titular = await makeProspect();
    await createVisitByApi(titular.id);
    await insertOrder({ origin_context: 'CRM', origin_ref_id: titular.id });
    const target = {
      requestId: randomUUID(),
      partyId: null,
      requesterDocumentHmac: null,
      prospectExpedienteId: titular.id,
      expedienteIds: [titular.id],
      actorId,
    };
    const run = () => inSchema((qr) => adapter.anonymize(target, { manager: qr.manager }));

    expect((await run()).changedRows).toBe(3);
    expect((await run()).changedRows).toBe(0);
  });

  it('no altera la auditoría existente y el vencimiento registra solo conteos', async () => {
    const titular = await makeProspect();
    await createVisitByApi(titular.id);
    const auditRows = () => q<{ id: string }>('SELECT * FROM {s}.audit_logs ORDER BY id');
    const before = await auditRows();
    expect(before.length).toBeGreaterThan(0);

    await inSchema((qr) =>
      retention.runTenantBatch(qr.manager, { mode: 'apply', actorId, runId: randomUUID() }),
    );

    const after = await auditRows();
    const known = new Set(before.map((row) => row.id));
    expect(after.filter((row) => known.has(row.id))).toEqual(before);
    expect(
      await q(
        `SELECT new_value FROM {s}.audit_logs
          WHERE entity_type = 'RetentionExpiryRun' AND entity_id = $1`,
        [titular.id],
      ),
    ).toEqual([{ new_value: { operation: 'RETENTION_EXPIRY_PROSPECTO', changedRows: 2 } }]);
  });

  it('no sale de la empresa: otra con el mismo UUID de expediente queda intacta', async () => {
    const otherSchema = ephemeralSchemaName('tenant_wfm_origin_');
    const titular = await makeProspect();
    const visitId = await createVisitByApi(titular.id);
    const orderId = await insertOrder({ origin_context: 'CRM', origin_ref_id: titular.id });
    await provision(otherSchema, randomUUID());
    try {
      for (const [table, id] of [
        ['expediente_records', titular.id],
        ['visit_requests', visitId],
        ['execution_orders', orderId],
      ]) {
        // Cada schema tiene sus propios tipos enum: la copia pasa por JSON.
        await q(
          `INSERT INTO "${otherSchema}".${table}
           SELECT copy.* FROM {s}.${table} original_row,
                  jsonb_populate_record(NULL::"${otherSchema}".${table}, to_jsonb(original_row)) copy
            WHERE original_row.id = $1`,
          [id],
        );
      }

      await erase(byDocument(titular), titular.id);

      expect(await visitText(visitId)).toEqual(ERASED_VISIT);
      expect(await orderLabel(orderId)).toBe('ANONIMIZADO');
      expect(
        await q(
          `SELECT e.full_name, v.title, v.address, o.customer_display_label
             FROM "${otherSchema}".expediente_records e, "${otherSchema}".visit_requests v,
                  "${otherSchema}".execution_orders o`,
        ),
      ).toEqual([
        {
          full_name: 'Titular Inventado',
          title: VISIT_TEXT.title,
          address: VISIT_TEXT.address,
          customer_display_label: 'Titular Inventado',
        },
      ]);
    } finally {
      await deprovision(otherSchema);
    }
  });

  it('la regla en SQL y en TypeScript eligen las mismas solicitudes', async () => {
    const id = randomUUID();
    const references = [
      id,
      id.toUpperCase(),
      `  ${id} `,
      `\t${id}`,
      ` ${id}`,
      `${id}0`,
      id.slice(0, 8),
      `Oportunidad ${id.slice(0, 8)}`,
      id.replaceAll('-', ''),
      `{${id}}`,
      randomUUID(),
      'texto libre',
      '',
      null,
    ];
    const rows = Object.values(WorkOrderSourceContext).flatMap((originContext) =>
      references.map((originRef) => ({ originContext, originRef })),
    );
    const selected = await inSchema(async (qr) => {
      const parameters: unknown[] = [JSON.stringify(rows)];
      const predicate = visitRequestOriginPredicate([id], await readTenantColumns(qr), parameters);
      return (await qr.query(
        `SELECT (position - 1)::int AS index
           FROM (
             SELECT position, item->>'originContext' AS origin_context,
                    item->>'originRef' AS origin_ref, NULL::uuid AS expediente_id,
                    NULL::uuid AS subscriber_id, NULL::uuid AS contract_id,
                    NULL::varchar AS ticket_id
               FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS t(item, position)
           ) AS visit_requests
          WHERE ${predicate} ORDER BY position`,
        parameters,
      )) as Array<{ index: number }>;
    });
    const expected = rows.flatMap((row, index) => (originExpedienteId(row) === id ? [index] : []));

    expect(expected).toHaveLength(6);
    expect(selected.map((row) => row.index)).toEqual(expected);
  });
});
