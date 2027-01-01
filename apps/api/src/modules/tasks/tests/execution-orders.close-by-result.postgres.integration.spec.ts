import { createHmac, randomUUID } from 'node:crypto';
import { ExecutionContext, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { from, lastValueFrom } from 'rxjs';
import { DataSource, EntityManager, In } from 'typeorm';
import {
  AuditLog,
  dataSourceOptions,
  ExecutionOrder,
  ExecutionOrderActivity,
  ExecutionOrderAuditIntent,
  ExecutionOrderEvidence,
  ExecutionOrderEvidenceUploadIntent,
  ExecutionOrderIdempotencyRecord,
  ExecutionOrderItemUsage,
  ExecutionOrderItemUsageReversal,
  ExecutionOrderOutboxEvent,
  ExecutionOrderStatusTransition,
  ExecutionOrderTemplate,
  ExecutionOrderTemplateRequirement,
  ExecutionOrderTemplateVersion,
  NonRealizationCause,
  OperationalTask,
  SupportTicket,
  TaskTimelineEvent,
  TenantContext,
  TicketTimelineEvent,
  runInTenantSchema,
} from '@iwana/db';
import {
  ExecutionOrderItemAction,
  ExecutionOrderResult,
  ExecutionOrderStatus,
  InventoryDisposition,
  NON_REALIZATION_EVIDENCE_REQUIREMENT_KEY,
  NonRealizationCauseCategory,
  TaskExecutionMode,
  TaskOriginContext,
  TaskPriority,
  TaskRecipientType,
  TaskResponsibleType,
  TaskStatus,
  TaskType,
  UserRole,
  WfmWorkType,
} from '@iwana/shared';
import { AuditInterceptor } from '../../audit/audit.interceptor';
import { AuditService } from '../../audit/audit.service';
import { ExecutionOrdersController } from '../execution-orders.controller';
import { AssuranceExecutionOrderNotifierAdapter } from '../../assurance/ports/assurance-execution-order-notifier.adapter';
import { SlaService } from '../../assurance/services/sla.service';
import { TimelineService } from '../../assurance/services/timeline.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ClosureGateEvaluatorService } from '../services/closure-gate-evaluator.service';
import { ExecutionOrderReliabilityService } from '../services/execution-order-reliability.service';
import { ExecutionOrderTemplatesService } from '../services/execution-order-templates.service';
import { ExecutionOrdersService } from '../services/execution-orders.service';
import { TaskTimelineService } from '../services/task-timeline.service';
import { TasksService } from '../services/tasks.service';
import { WfmNonRealizationCauseReadAdapter } from '../../wfm/ports/wfm-non-realization-cause-read.adapter';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const integrationTenantSlug = process.env['E2E_TENANT_SLUG'];
const describeWithDb = dbAvailable && integrationTenantSlug ? describe : describe.skip;
const idempotencySecret = 'mod11-close-by-result-integration-only';

if (dbAvailable && !integrationTenantSlug) {
  console.warn(
    '[MOD11-close-by-result] Suite omitida: defina E2E_TENANT_SLUG para seleccionar un tenant de pruebas.',
  );
}

describeWithDb('Execution Orders — cierre por resultado PostgreSQL real', () => {
  let dataSource: DataSource;
  let tenantId: string;
  let schemaName: string;
  let templatesService: ExecutionOrderTemplatesService;
  let executionOrdersService: ExecutionOrdersService;
  const createdOrderIds: string[] = [];
  const createdTaskIds: string[] = [];
  const createdCauseIds: string[] = [];
  let causeId: string;
  const assuranceNotifier = {
    notifyClosed: jest.fn(),
    notifyClosedWithManager: jest.fn(),
  };

  const tenantContext = () => ({
    tenantId,
    schemaName,
    tenantSlug: integrationTenantSlug!,
  });

  const actor: JwtPayload = {
    sub: '00000000-0000-4000-8000-000000000991',
    email: 'mod11-close-result@example.test',
    role: UserRole.NOC,
    tenantId: '',
    schemaName: '',
    jti: '00000000-0000-4000-8000-000000000992',
    type: 'tenant',
  };

  beforeAll(async () => {
    if (integrationTenantSlug === 'tenant_iwana') {
      throw new Error('La integración MOD11 requiere E2E_TENANT_SLUG de pruebas.');
    }

    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        ExecutionOrder,
        ExecutionOrderActivity,
        ExecutionOrderAuditIntent,
        ExecutionOrderEvidence,
        ExecutionOrderEvidenceUploadIntent,
        ExecutionOrderIdempotencyRecord,
        ExecutionOrderItemUsage,
        ExecutionOrderItemUsageReversal,
        ExecutionOrderOutboxEvent,
        ExecutionOrderStatusTransition,
        ExecutionOrderTemplate,
        ExecutionOrderTemplateRequirement,
        ExecutionOrderTemplateVersion,
        NonRealizationCause,
        OperationalTask,
        TaskTimelineEvent,
        SupportTicket,
        TicketTimelineEvent,
        AuditLog,
      ],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 4, min: 1 },
    });
    await dataSource.initialize();

    const tenants = (await dataSource.query(
      'SELECT id, schema_name FROM public.tenants WHERE slug = $1 LIMIT 1',
      [integrationTenantSlug],
    )) as Array<{ id: string; schema_name: string }>;
    if (!tenants[0]) {
      throw new Error('No existe el tenant indicado para integración MOD11.');
    }

    tenantId = tenants[0].id;
    schemaName = tenants[0].schema_name;
    actor.tenantId = tenantId;
    actor.schemaName = schemaName;

    templatesService = new ExecutionOrderTemplatesService(dataSource);
    const tasksService = new TasksService(
      dataSource,
      new TaskTimelineService(dataSource),
      undefined as never,
      { getOrThrow: () => idempotencySecret } as never,
    );
    const reliabilityService = new ExecutionOrderReliabilityService({
      getOrThrow: () => idempotencySecret,
    } as never);
    executionOrdersService = new ExecutionOrdersService(
      dataSource,
      { getItemCategoryReceipt: async () => ({ categoryCode: 'CPE' }) } as never,
      tasksService,
      assuranceNotifier,
      reliabilityService,
      templatesService,
      new ClosureGateEvaluatorService(),
      // Media ya analizó el archivo: `registerEvidence` solo acepta assets AVAILABLE.
      {
        getAssetStatus: jest
          .fn()
          .mockResolvedValue({ status: 'AVAILABLE', mimeType: 'image/jpeg' }),
        claimAsset: jest.fn().mockResolvedValue(undefined),
      } as never,
      undefined,
      undefined,
      { getGateStatus: jest.fn().mockResolvedValue({ enforced: false, status: null }) } as never,
      undefined,
      undefined,
      new WfmNonRealizationCauseReadAdapter(),
    );
    causeId = await createCause();
  });

  const createCause = async (overrides: Partial<NonRealizationCause> = {}): Promise<string> => {
    const id = randomUUID();
    await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, (qr) =>
        qr.manager.insert(NonRealizationCause, {
          id,
          tenantId,
          code: `IT_${id.slice(0, 13)}`,
          label: 'Causa sintética',
          category: NonRealizationCauseCategory.OPERATIONAL,
          requiresEvidence: false,
          ...overrides,
        }),
      ),
    );
    createdCauseIds.push(id);
    return id;
  };

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    if (tenantId && schemaName) {
      await TenantContext.run(tenantContext(), () =>
        runInTenantSchema(dataSource, schemaName, async (qr) => {
          await qr.query('DELETE FROM non_realization_causes WHERE id = ANY($1::uuid[])', [
            createdCauseIds,
          ]);
          if (createdOrderIds.length > 0) {
            const intents = (await qr.query(
              `SELECT DISTINCT payload->>'intentId' AS intent
                 FROM execution_order_outbox_events
                WHERE tenant_id = $1 AND aggregate_id = ANY($2::uuid[])
                  AND payload->>'intentId' IS NOT NULL`,
              [tenantId, createdOrderIds],
            )) as Array<{ intent: string }>;
            const intentIds = intents.map((row) => row.intent).filter(Boolean);
            if (intentIds.length > 0) {
              await qr.query(
                'DELETE FROM execution_order_audit_intents WHERE tenant_id = $1 AND intent_id = ANY($2)',
                [tenantId, intentIds],
              );
              await qr.query(
                'DELETE FROM execution_order_idempotency_records WHERE tenant_id = $1 AND intent_id = ANY($2)',
                [tenantId, intentIds],
              );
            }
            await qr.query(
              `DELETE FROM execution_order_item_usage_reversals
                WHERE tenant_id = $1 AND execution_order_id = ANY($2::uuid[])`,
              [tenantId, createdOrderIds],
            );
            await qr.query(
              'DELETE FROM execution_order_status_transitions WHERE tenant_id = $1 AND execution_order_id = ANY($2::uuid[])',
              [tenantId, createdOrderIds],
            );
            await qr.query(
              'DELETE FROM execution_order_item_usage WHERE tenant_id = $1 AND execution_order_id = ANY($2::uuid[])',
              [tenantId, createdOrderIds],
            );
            await qr.query(
              'DELETE FROM execution_order_evidence WHERE tenant_id = $1 AND execution_order_id = ANY($2::uuid[])',
              [tenantId, createdOrderIds],
            );
            await qr.query(
              'DELETE FROM execution_order_evidence_upload_intents WHERE tenant_id = $1 AND execution_order_id = ANY($2::uuid[])',
              [tenantId, createdOrderIds],
            );
            await qr.query(
              'DELETE FROM execution_order_activities WHERE tenant_id = $1 AND execution_order_id = ANY($2::uuid[])',
              [tenantId, createdOrderIds],
            );
            await qr.query(
              'DELETE FROM execution_order_outbox_events WHERE tenant_id = $1 AND aggregate_id = ANY($2::uuid[])',
              [tenantId, createdOrderIds],
            );
            await qr.manager.delete(ExecutionOrder, { id: In(createdOrderIds), tenantId });
          }
          if (createdTaskIds.length > 0) {
            await qr.query(
              'DELETE FROM task_timeline_events WHERE tenant_id = $1 AND task_id = ANY($2::uuid[])',
              [tenantId, createdTaskIds],
            );
            await qr.manager.delete(OperationalTask, { id: In(createdTaskIds), tenantId });
          }
        }),
      );
    }
    await dataSource.destroy();
  });

  const createStartedInstallation = async ({
    assignedTechnicianId = null,
    // Estado real al cerrar: el worker ya proyectó el inicio de la OT.
    taskStatus = TaskStatus.IN_PROGRESS,
    responsibleRefId = actor.sub,
    linkedTaskId,
    ticketId,
  }: {
    assignedTechnicianId?: string | null;
    taskStatus?: TaskStatus;
    responsibleRefId?: string;
    /** Referencia que guarda la OT; por defecto, la tarea creada. */
    linkedTaskId?: string;
    ticketId?: string;
  } = {}): Promise<{
    order: ExecutionOrder;
    taskId: string;
  }> => {
    const taskId = randomUUID();
    await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        const task = qr.manager.create(OperationalTask, {
          id: taskId,
          tenantId,
          taskNumber: `MOD11-RESULT-${taskId.slice(0, 8)}`,
          type: TaskType.INSTALLATION,
          status: taskStatus,
          priority: TaskPriority.NORMAL,
          title: 'Tarea sintética para cierre MOD11',
          description: null,
          originContext: TaskOriginContext.MANUAL,
          originRefId: null,
          ticketId: null,
          responsibleType: TaskResponsibleType.USER,
          responsibleRefId,
          recipientType: TaskRecipientType.SUBSCRIBER,
          recipientRefId: null,
          recipientLabel: null,
          queueName: null,
          executionMode: TaskExecutionMode.FIELD_SERVICE,
          dueAt: null,
          scheduledRequired: false,
          scheduleEventId: null,
          workOrderId: null,
          createdByUserId: actor.sub,
          resolvedAt: taskStatus === TaskStatus.RESOLVED ? new Date() : null,
          closedAt: taskStatus === TaskStatus.CANCELLED ? new Date() : null,
        });
        await qr.manager.save(OperationalTask, task);
      }),
    );
    createdTaskIds.push(taskId);

    const order = await TenantContext.run(tenantContext(), async () => {
      const activeVersion = await runInTenantSchema(dataSource, schemaName, (qr) =>
        templatesService.getActiveVersionForWorkType(qr.manager, WfmWorkType.INSTALLATION),
      );
      if (
        !activeVersion ||
        activeVersion.templateKey !== 'INSTALACION_ESTANDAR' ||
        activeVersion.version !== 3
      ) {
        throw new Error('El tenant de pruebas no tiene INSTALACION_ESTANDAR v3 publicada.');
      }

      return executionOrdersService.createFromScheduling(
        {
          scheduleEventId: randomUUID(),
          assignedTechnicianId,
          assignedCrewId: null,
          originContext: 'MOD11_CLOSE_RESULT_TEST',
          originRefId: `close-result-${randomUUID()}`,
          taskId,
          ticketId: ticketId ?? null,
          organizationSiteId: randomUUID(),
          customerDisplayLabel: 'Cliente de prueba MOD11',
          workType: WfmWorkType.INSTALLATION,
          workSummary: 'Instalación de prueba para cierre por resultado',
          plannedWindowStartAt: new Date(Date.now() + 60_000).toISOString(),
          plannedWindowEndAt: new Date(Date.now() + 3_660_000).toISOString(),
        },
        actor,
      );
    });
    createdOrderIds.push(order.id);
    // Dato ya guardado: el alta no admite una referencia que no sea tarea, así que se escribe después.
    if (linkedTaskId !== undefined) {
      await dataSource.query(
        `UPDATE "${schemaName}".execution_orders SET task_id = $2 WHERE id = $1`,
        [order.id, linkedTaskId],
      );
    }
    await TenantContext.run(tenantContext(), () =>
      executionOrdersService.start(order.id, {}, actor),
    );
    return { order, taskId };
  };

  const closeNotExecuted = (orderId: string, reasonCode = causeId) =>
    TenantContext.run(tenantContext(), () =>
      executionOrdersService.close(
        orderId,
        {
          result: ExecutionOrderResult.NOT_EXECUTED,
          reasonCode,
          summary: 'No fue posible realizar la instalación.',
        },
        actor,
      ),
    );

  const readTask = (taskId: string) =>
    TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, (qr) =>
        qr.manager.findOneOrFail(OperationalTask, { where: { id: taskId, tenantId } }),
      ),
    );

  const readTaskTimeline = (taskId: string) =>
    TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, (qr) =>
        qr.manager.find(TaskTimelineEvent, { where: { taskId, tenantId } }),
      ),
    );

  const readOrder = (orderId: string) =>
    TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, (qr) =>
        qr.manager.findOne(ExecutionOrder, { where: { id: orderId, tenantId } }),
      ),
    );

  const registerEvidence = async (
    orderId: string,
    evidenceType: string,
    requirementKey: string,
  ): Promise<string> => {
    const mediaAssetId = randomUUID();
    const expiresAt = new Date(Date.now() + 3_600_000);
    await TenantContext.run(tenantContext(), async () => {
      await runInTenantSchema(dataSource, schemaName, (qr) =>
        qr.manager.insert(ExecutionOrderEvidenceUploadIntent, {
          tenantId,
          executionOrderId: orderId,
          mediaAssetId,
          status: 'AVAILABLE',
          expiresAt,
        }),
      );
      await executionOrdersService.registerEvidence(
        orderId,
        { mediaAssetId, evidenceType, requirementKey, expiresAt: expiresAt.toISOString() },
        actor,
      );
    });
    return mediaAssetId;
  };

  it('cierra como NOT_EXECUTED una instalación v3 sin CPE ni evidencias y deja su tarea READY', async () => {
    const { order, taskId } = await createStartedInstallation();
    expect(order.templateKey).toBe('INSTALACION_ESTANDAR');
    expect(order.templateVersionNumber).toBe(3);

    const beforeCloseCounts = await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        const usage = (await qr.query(
          'SELECT COUNT(*)::integer AS count FROM execution_order_item_usage WHERE tenant_id = $1 AND execution_order_id = $2',
          [tenantId, order.id],
        )) as Array<{ count: number }>;
        const evidence = (await qr.query(
          'SELECT COUNT(*)::integer AS count FROM execution_order_evidence WHERE tenant_id = $1 AND execution_order_id = $2',
          [tenantId, order.id],
        )) as Array<{ count: number }>;
        return { usage: usage[0]?.count, evidence: evidence[0]?.count };
      }),
    );
    expect(beforeCloseCounts).toEqual({ usage: 0, evidence: 0 });

    const closed = await closeNotExecuted(order.id);
    expect(closed.status).toBe(ExecutionOrderStatus.NOT_EXECUTED);
    expect(closed.result).toBe(ExecutionOrderResult.NOT_EXECUTED);
    const transitions = await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, (qr) =>
        qr.manager.find(ExecutionOrderStatusTransition, {
          where: { executionOrderId: order.id, tenantId },
          order: { changedAt: 'ASC' },
        }),
      ),
    );
    expect(transitions.map((transition) => transition.toStatus)).toEqual([
      ExecutionOrderStatus.IN_PROGRESS,
      ExecutionOrderStatus.NOT_EXECUTED,
    ]);
    const task = await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, (qr) =>
        qr.manager.findOne(OperationalTask, { where: { id: taskId, tenantId } }),
      ),
    );
    expect(task?.status).toBe(TaskStatus.READY);
  });

  it.each([
    ['en progreso y de otro responsable', TaskStatus.IN_PROGRESS, randomUUID()],
    ['que el worker aún no movió de abierta', TaskStatus.OPEN, actor.sub],
  ])(
    'cierra como EXECUTED una orden con la tarea %s y la deja RESOLVED (ADR-068 §2)',
    async (_name, taskStatus, responsibleRefId) => {
      const { order, taskId } = await createStartedInstallation({
        assignedTechnicianId: actor.sub,
        taskStatus,
        responsibleRefId,
      });
      const usage = await registerInstalled(order.id, 'SN-ACEPTADO');
      await project(usage.id, 'CONFIRMED');
      const signature = await registerClosureEvidence(order.id);

      await expect(closeExecuted(order.id, signature)).resolves.toMatchObject({
        status: ExecutionOrderStatus.COMPLETED,
      });

      const task = await readTask(taskId);
      expect(task.status).toBe(TaskStatus.RESOLVED);
      expect(task.resolvedAt).toBeInstanceOf(Date);
      expect(task.closedAt).toBeNull();
      expect((await readTaskTimeline(taskId)).map((event) => event.payload)).toEqual([
        { to: TaskStatus.RESOLVED, executionOrderId: order.id },
      ]);
    },
  );

  it.each([
    ['cancelada', TaskStatus.CANCELLED],
    ['resuelta', TaskStatus.RESOLVED],
  ])(
    'cierra como NOT_EXECUTED con la tarea %s y la devuelve a READY sin fechas de cierre',
    async (_name, taskStatus) => {
      const { order, taskId } = await createStartedInstallation({ taskStatus });

      await closeNotExecuted(order.id);

      const task = await readTask(taskId);
      expect(task.status).toBe(TaskStatus.READY);
      expect(task.resolvedAt).toBeNull();
      expect(task.closedAt).toBeNull();
      expect((await readTaskTimeline(taskId)).map((event) => event.payload)).toEqual([
        { to: TaskStatus.READY, executionOrderId: order.id },
      ]);
    },
  );

  it.each([
    ['que no es un UUID', 'referencia libre sintética'],
    ['a una tarea que no existe', randomUUID()],
  ])(
    'cierra aunque la OT guarde una referencia %s y avisa sin volcarla',
    async (_name, linkedTaskId) => {
      const { order } = await createStartedInstallation({ linkedTaskId });
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        await expect(closeNotExecuted(order.id)).resolves.toMatchObject({
          status: ExecutionOrderStatus.NOT_EXECUTED,
        });
        expect((await readOrder(order.id))?.status).toBe(ExecutionOrderStatus.NOT_EXECUTED);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(order.id));
        expect(warn.mock.calls.flat().join(' ')).not.toContain(linkedTaskId);
      } finally {
        warn.mockRestore();
      }
    },
  );

  it('si el cierre falla después de proyectar, revierte la orden, la tarea y su línea de tiempo', async () => {
    const { order, taskId } = await createStartedInstallation({ ticketId: randomUUID() });
    assuranceNotifier.notifyClosedWithManager.mockImplementationOnce(
      async (manager: EntityManager) => {
        // Dentro de la transacción la proyección ya está escrita.
        const projected = await manager.findOneByOrFail(OperationalTask, { id: taskId, tenantId });
        expect(projected.status).toBe(TaskStatus.READY);
        expect(await manager.countBy(TaskTimelineEvent, { taskId, tenantId })).toBe(1);
        throw new Error('Mesa de ayuda no disponible');
      },
    );

    await expect(closeNotExecuted(order.id)).rejects.toThrow('Mesa de ayuda no disponible');

    expect(await readOrder(order.id)).toMatchObject({
      status: ExecutionOrderStatus.IN_PROGRESS,
      result: null,
      closedAt: null,
    });
    expect((await readTask(taskId)).status).toBe(TaskStatus.IN_PROGRESS);
    expect(await readTaskTimeline(taskId)).toEqual([]);
  });

  it.each([
    ['no es un UUID', 'TCK-sintético-0001'],
    ['no corresponde a ningún ticket', randomUUID()],
  ])(
    'cierra con el notificador real una orden cuya referencia de ticket %s, sin historial',
    async (_name, ticketId) => {
      const real = new AssuranceExecutionOrderNotifierAdapter(
        dataSource,
        new TimelineService(dataSource),
        new SlaService(dataSource, {} as never),
      );
      assuranceNotifier.notifyClosedWithManager.mockImplementationOnce((manager, input) =>
        real.notifyClosedWithManager(manager, input),
      );
      const { order } = await createStartedInstallation({ ticketId });
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        const closed = await closeNotExecuted(order.id);

        expect(closed.closedAt).not.toBeNull();
        expect(closed.result).toBe(ExecutionOrderResult.NOT_EXECUTED);
        expect(
          await dataSource.query(
            `SELECT id FROM "${schemaName}".ticket_timeline_events
              WHERE payload->>'executionOrderId' = $1`,
            [order.id],
          ),
        ).toEqual([]);
        const messages = warn.mock.calls.flat().join(' ');
        expect(messages).toContain(order.id);
        expect(messages).not.toContain(ticketId);
      } finally {
        warn.mockRestore();
      }
    },
  );

  it('cierra una orden CRM con un ticket de la empresa: deja historial y entrega tipo y oportunidad', async () => {
    const real = new AssuranceExecutionOrderNotifierAdapter(
      dataSource,
      new TimelineService(dataSource),
      new SlaService(dataSource, {} as never),
    );
    assuranceNotifier.notifyClosedWithManager.mockImplementationOnce((manager, input) =>
      real.notifyClosedWithManager(manager, input),
    );
    const ticketId = randomUUID();
    const expedienteId = randomUUID();
    const table = `"${schemaName}".support_tickets`;
    await dataSource.query(
      `INSERT INTO ${table} (
         id, tenant_id, ticket_number, type, status, priority, source, subject,
         requester_type, subject_type, subject_ref_id,
         sla_breach_status, field_decision, created_by_user_id
       ) VALUES ($1, $2, $3, 'CUSTOMER_INCIDENT', 'OPEN', 'NORMAL', 'INTERNAL',
                 'Ticket sintético', 'INTERNAL_USER', 'SUBSCRIBER', $4, 'OK', 'NOT_REQUIRED', $5)`,
      [ticketId, tenantId, `IT-${ticketId.slice(0, 8)}`, randomUUID(), actor.sub],
    );
    try {
      const { order } = await createStartedInstallation({ ticketId });
      await dataSource.query(
        `UPDATE "${schemaName}".execution_orders
            SET origin_context = 'CRM', origin_ref_id = $2 WHERE id = $1`,
        [order.id, expedienteId],
      );

      await closeNotExecuted(order.id);

      expect(assuranceNotifier.notifyClosedWithManager).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ workType: WfmWorkType.INSTALLATION, expedienteId }),
      );
      expect(
        await dataSource.query(
          `SELECT ticket_id::text AS ticket_id FROM "${schemaName}".ticket_timeline_events
            WHERE payload->>'executionOrderId' = $1`,
          [order.id],
        ),
      ).toEqual([{ ticket_id: ticketId }]);
    } finally {
      await dataSource.query(
        `DELETE FROM "${schemaName}".ticket_timeline_events WHERE ticket_id = $1`,
        [ticketId],
      );
      await dataSource.query(`DELETE FROM ${table} WHERE id = $1`, [ticketId]);
    }
  });

  it('el cierre auditado por el interceptor no guarda cliente ni texto libre en audit_logs', async () => {
    const { order } = await createStartedInstallation();
    const [{ version }] = (await dataSource.query(
      `SELECT version FROM "${schemaName}".execution_orders WHERE id = $1`,
      [order.id],
    )) as [{ version: number }];
    // `audit_logs` es inmutable: se escribe en una copia efímera para no dejar filas en el tenant.
    const auditSchema = `tenant_audit_d13_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    await dataSource.query(`CREATE SCHEMA "${auditSchema}"`);
    try {
      await dataSource.query(
        `CREATE TABLE "${auditSchema}".audit_logs (LIKE "${schemaName}".audit_logs INCLUDING DEFAULTS)`,
      );
      const auditService = new AuditService(dataSource, {} as never);
      const written = jest.spyOn(auditService, 'log');
      const interceptor = new AuditInterceptor(auditService, {} as never, new Reflector());
      const controller = new ExecutionOrdersController(executionOrdersService, {} as never);
      const context = {
        getType: () => 'http',
        getClass: () => ExecutionOrdersController,
        getHandler: () => ExecutionOrdersController.prototype.close,
        switchToHttp: () => ({
          getRequest: () => ({
            method: 'POST',
            user: actor,
            params: { id: order.id },
            headers: {},
            body: {},
            socket: {},
          }),
        }),
      } as unknown as ExecutionContext;

      const response = await TenantContext.run(
        { ...tenantContext(), schemaName: auditSchema },
        () =>
          lastValueFrom(
            interceptor.intercept(context, {
              handle: () =>
                from(
                  TenantContext.run(tenantContext(), () =>
                    Promise.resolve(
                      controller.close(
                        order.id,
                        {
                          result: ExecutionOrderResult.NOT_EXECUTED,
                          reasonCode: causeId,
                          summary: 'SINTETICO-resumen del cierre',
                        },
                        actor,
                        String(version),
                        randomUUID(),
                      ),
                    ),
                  ),
                ),
            }),
          ),
      );
      await Promise.all(written.mock.results.map((result) => result.value as Promise<void>));

      expect(response).toMatchObject({
        customerDisplayLabel: 'Cliente de prueba MOD11',
        closeNotes: 'SINTETICO-resumen del cierre',
      });
      const rows = (await dataSource.query(
        `SELECT new_value FROM "${auditSchema}".audit_logs`,
      )) as Array<{ new_value: Record<string, unknown> }>;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.new_value).toMatchObject({
        id: order.id,
        status: ExecutionOrderStatus.NOT_EXECUTED,
        result: ExecutionOrderResult.NOT_EXECUTED,
      });
      const stored = JSON.stringify(rows[0]!.new_value);
      for (const value of [
        'Cliente de prueba MOD11',
        'Instalación de prueba para cierre por resultado',
        'SINTETICO-resumen del cierre',
      ]) {
        expect(stored).not.toContain(value);
      }
    } finally {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${auditSchema}" CASCADE`);
    }
  });

  it('rechaza NOT_EXECUTED sin causa antes de cambiar la orden o crear un recibo', async () => {
    const { order, taskId } = await createStartedInstallation();
    const idempotencyKey = `mod11-no-reason-${randomUUID()}`;
    const keyHmac = createHmac('sha256', idempotencySecret)
      .update(idempotencyKey, 'utf8')
      .digest('hex');

    await expect(
      TenantContext.run(tenantContext(), () =>
        executionOrdersService.close(
          order.id,
          { result: ExecutionOrderResult.NOT_EXECUTED, summary: 'Cierre sin causa' },
          actor,
          {
            idempotencyKey,
            correlationId: randomUUID(),
            requireIdempotency: true,
            requireIfMatch: false,
          },
        ),
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'CLOSE_NOT_EXECUTED_REASON_REQUIRED',
        message: 'Elige una causa para cerrar como no ejecutada.',
      },
    });

    const unchanged = await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, async (qr) => ({
        order: await qr.manager.findOne(ExecutionOrder, { where: { id: order.id, tenantId } }),
        task: await qr.manager.findOne(OperationalTask, { where: { id: taskId, tenantId } }),
        receipt: await qr.manager.findOne(ExecutionOrderIdempotencyRecord, {
          where: { tenantId, operation: 'execution_order.close', keyHmac },
        }),
      })),
    );
    expect(unchanged.order).toMatchObject({
      status: ExecutionOrderStatus.IN_PROGRESS,
      result: null,
      version: order.version + 1,
    });
    expect(unchanged.task?.status).toBe(TaskStatus.IN_PROGRESS);
    expect(unchanged.receipt).toBeNull();
  });

  it('rechaza equipo vigente y permite el cierre después de confirmar su reverso', async () => {
    const { order } = await createStartedInstallation();
    const usage = await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        const entity = qr.manager.create(ExecutionOrderItemUsage, {
          executionOrderId: order.id,
          tenantId,
          itemId: `MOD11-RESULT-CPE-${randomUUID()}`,
          requirementKey: 'installed-equipment',
          technicianCustodyId: actor.sub,
          quantity: 1,
          action: ExecutionOrderItemAction.INSTALL,
          finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
          stockMovementId: null,
          inventoryRequestId: null,
          movementStatus: null,
          rejectionReasonCode: null,
          lastRequestedAt: null,
          requestAttempts: 1,
          actorUserId: actor.sub,
        });
        return qr.manager.save(ExecutionOrderItemUsage, entity);
      }),
    );

    await expect(closeNotExecuted(order.id)).rejects.toMatchObject({
      response: {
        code: 'CLOSE_NOT_EXECUTED_HAS_INSTALLED_EQUIPMENT',
        message:
          'Hay equipos registrados como instalados en el cliente. Revierte esos consumos antes de cerrar como no ejecutada.',
      },
    });

    await TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, (qr) =>
        qr.query(
          `INSERT INTO execution_order_item_usage_reversals (
             id, tenant_id, execution_order_id, item_usage_id, reversal_request_id,
             reason, requested_by, status, decided_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'CONFIRMED', NOW())`,
          [
            randomUUID(),
            tenantId,
            order.id,
            usage.id,
            randomUUID(),
            'Reverso confirmado para la prueba de cierre.',
            actor.sub,
          ],
        ),
      ),
    );

    const closed = await closeNotExecuted(order.id);
    expect(closed.status).toBe(ExecutionOrderStatus.NOT_EXECUTED);
  });

  const registerInstalled = (orderId: string, serialNumber: string) =>
    TenantContext.run(tenantContext(), () =>
      executionOrdersService.registerItemUsage(
        orderId,
        {
          itemId: randomUUID(),
          requirementKey: 'installed-equipment',
          technicianCustodyId: actor.sub,
          quantity: 1,
          serialNumber,
          action: ExecutionOrderItemAction.INSTALL,
          finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
        },
        actor,
      ),
    );
  /** Lo que el worker proyecta al llegar la respuesta de Inventario. */
  const project = (usageId: string, status: string, reasonCode: string | null = null) =>
    TenantContext.run(tenantContext(), () =>
      runInTenantSchema(dataSource, schemaName, (qr) =>
        qr.query(
          `UPDATE execution_order_item_usage
              SET movement_status = $2, rejection_reason_code = $3 WHERE id = $1`,
          [usageId, status, reasonCode],
        ),
      ),
    );
  const registerClosureEvidence = async (orderId: string): Promise<string> => {
    await registerEvidence(orderId, 'PHOTO', 'service-test');
    await registerEvidence(orderId, 'PHOTO', 'work-photo');
    return registerEvidence(orderId, 'SIGNATURE', 'CUSTOMER_SIGNATURE');
  };

  const closeExecuted = (orderId: string, customerSignatureRef: string) =>
    TenantContext.run(tenantContext(), () =>
      executionOrdersService.close(
        orderId,
        {
          result: ExecutionOrderResult.EXECUTED,
          summary: 'Instalación terminada',
          customerSignatureRef,
        },
        actor,
      ),
    );

  describe('consumo que Inventario rechazó', () => {
    const equipmentSatisfied = async (orderId: string) =>
      (
        await TenantContext.run(tenantContext(), () =>
          executionOrdersService.getCompletion(orderId),
        )
      ).requirements?.find(({ requirementId }) => requirementId === 'installed-equipment')
        ?.satisfied;

    it('se registra de nuevo y la orden cierra; la línea rechazada sigue a la vista', async () => {
      const { order } = await createStartedInstallation({ assignedTechnicianId: actor.sub });
      const rejected = await registerInstalled(order.id, 'SN-RECHAZADO');
      await project(rejected.id, 'REJECTED', 'SUBSCRIBER_REQUIRED');
      expect(await equipmentSatisfied(order.id)).toBe(false);

      const customerSignatureRef = await registerClosureEvidence(order.id);
      await expect(closeExecuted(order.id, customerSignatureRef)).rejects.toMatchObject({
        response: {
          code: 'CLOSURE_GATE_INCOMPLETE',
          missingRequirements: ['Equipos instalados en el sitio del cliente'],
        },
      });

      const accepted = await registerInstalled(order.id, 'SN-ACEPTADO');
      await project(accepted.id, 'CONFIRMED');
      expect(await equipmentSatisfied(order.id)).toBe(true);
      const { data } = await TenantContext.run(tenantContext(), () =>
        executionOrdersService.listItemUsage(order.id, {}),
      );
      expect(
        data.map(({ id, movementStatus, rejectionReasonCode }) => [
          id,
          movementStatus,
          rejectionReasonCode,
        ]),
      ).toEqual([
        [rejected.id, 'REJECTED', 'SUBSCRIBER_REQUIRED'],
        [accepted.id, 'CONFIRMED', null],
      ]);

      await expect(closeExecuted(order.id, customerSignatureRef)).resolves.toMatchObject({
        status: ExecutionOrderStatus.COMPLETED,
      });
    });

    it('no impide cerrar como no ejecutada; uno confirmado sí', async () => {
      const { order } = await createStartedInstallation({ assignedTechnicianId: actor.sub });
      const rejected = await registerInstalled(order.id, 'SN-RECHAZADO');
      await project(rejected.id, 'REJECTED', 'SUBSCRIBER_REQUIRED');
      const confirmed = await registerInstalled(order.id, 'SN-ACEPTADO');
      await project(confirmed.id, 'CONFIRMED');
      await expect(closeNotExecuted(order.id)).rejects.toMatchObject({
        status: 422,
        response: { code: 'CLOSE_NOT_EXECUTED_HAS_INSTALLED_EQUIPMENT' },
      });

      await project(confirmed.id, 'REJECTED', 'SUBSCRIBER_REQUIRED');
      await expect(closeNotExecuted(order.id)).resolves.toMatchObject({
        status: ExecutionOrderStatus.NOT_EXECUTED,
      });
    });
  });

  it.each([
    ['inexistente', async () => randomUUID()],
    ['inactiva', () => createCause({ isActive: false })],
    ['eliminada', () => createCause({ deletedAt: new Date() })],
    ['de otra empresa', () => createCause({ tenantId: randomUUID() })],
    ['que no es un id', async () => 'CAUSA_INVENTADA'],
  ])('rechaza una causa %s y la orden sigue en progreso', async (_name, invalidCause) => {
    const { order } = await createStartedInstallation();
    await expect(closeNotExecuted(order.id, await invalidCause())).rejects.toMatchObject({
      status: 422,
      response: { code: 'CLOSE_NOT_EXECUTED_REASON_INVALID' },
    });
    expect((await readOrder(order.id))?.status).toBe(ExecutionOrderStatus.IN_PROGRESS);
  });

  it('exige la foto de la causa y cierra en cuanto el flujo normal la registra', async () => {
    const withEvidence = await createCause({ requiresEvidence: true });
    const { order } = await createStartedInstallation();
    const withoutPhoto = {
      status: 422,
      response: { code: 'CLOSE_NOT_EXECUTED_EVIDENCE_REQUIRED' },
    };
    await expect(closeNotExecuted(order.id, withEvidence)).rejects.toMatchObject(withoutPhoto);

    // Ni una foto de otro requisito ni un documento con la clave sustituyen la foto del intento.
    await registerEvidence(order.id, 'PHOTO', 'work-photo');
    await registerEvidence(order.id, 'DOCUMENT', NON_REALIZATION_EVIDENCE_REQUIREMENT_KEY);
    await expect(closeNotExecuted(order.id, withEvidence)).rejects.toMatchObject(withoutPhoto);

    await registerEvidence(order.id, 'PHOTO', NON_REALIZATION_EVIDENCE_REQUIREMENT_KEY);
    const closed = await closeNotExecuted(order.id, withEvidence);
    expect(closed.status).toBe(ExecutionOrderStatus.NOT_EXECUTED);
  });

  it('rechaza cerrar una orden bloqueada y permite el cierre al desbloquearla', async () => {
    const { order } = await createStartedInstallation();
    await TenantContext.run(tenantContext(), () =>
      executionOrdersService.block(order.id, { reasonCode: 'SIN_ACCESO' }, actor),
    );
    await expect(closeNotExecuted(order.id)).rejects.toMatchObject({
      status: 409,
      response: { code: 'EXECUTION_ORDER_NOT_IN_PROGRESS' },
    });
    await TenantContext.run(tenantContext(), () =>
      executionOrdersService.unblock(order.id, { resolutionCode: 'ACCESO_OK' }, actor),
    );
    await expect(closeNotExecuted(order.id)).resolves.toMatchObject({
      status: ExecutionOrderStatus.NOT_EXECUTED,
    });
  });

  it('mantiene el gate de EXECUTED cuando faltan equipo y evidencias', async () => {
    const { order } = await createStartedInstallation();
    await expect(
      TenantContext.run(tenantContext(), () =>
        executionOrdersService.close(
          order.id,
          { result: ExecutionOrderResult.EXECUTED, summary: 'Intento ejecutado sin evidencias' },
          actor,
        ),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'CLOSURE_GATE_INCOMPLETE',
        missingRequirements: expect.arrayContaining([
          'Equipos instalados en el sitio del cliente',
          'Prueba de servicio en el sitio',
          'Fotos del trabajo realizado',
          'Acta de conformidad firmada por el cliente',
        ]),
      }),
    });
  });
});
