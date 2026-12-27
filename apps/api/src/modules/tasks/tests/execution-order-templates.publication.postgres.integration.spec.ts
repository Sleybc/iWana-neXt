import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';
import {
  AuditLog,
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
  OperationalTask,
  resolveMigrationDbCredentials,
  TaskTimelineEvent,
  TenantContext,
} from '@iwana/db';
import {
  ExecutionOrderResult,
  ExecutionOrderStatus,
  TaskExecutionMode,
  TaskOriginContext,
  TaskPriority,
  TaskRecipientType,
  TaskResponsibleType,
  TaskStatus,
  TaskType,
  UserRole,
  PublishExecutionOrderTemplateSchema,
  WfmWorkType,
  type ExecutionOrderTemplateRequirement as TemplateRequirement,
  type PublishExecutionOrderTemplateInput,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { AuditService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ClosureGateEvaluatorService } from '../services/closure-gate-evaluator.service';
import { ExecutionOrderReliabilityService } from '../services/execution-order-reliability.service';
import { ExecutionOrderTemplatePublicationService } from '../services/execution-order-template-publication.service';
import { ExecutionOrderTemplatesService } from '../services/execution-order-templates.service';
import { ExecutionOrdersService } from '../services/execution-orders.service';
import { TaskTimelineService } from '../services/task-timeline.service';
import { TasksService } from '../services/tasks.service';

/**
 * MOD00 §14.3/§14.6 — publicación de plantillas contra PostgreSQL real: versión en uso, 409,
 * carreras con dos conexiones, copia de lo no editable y cierre de una orden nueva.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const databaseName = process.env['DB_NAME'] ?? '';
const schemaName = ephemeralSchemaName('tenant_tasks_templates_');
const q = `"${schemaName}"`;
// Fijo a propósito: con él, la plantilla de instalación sembrada (id `md5`) no cumple RFC 4122.
const tenantId = '00000000-0000-4000-8000-000000000002';
const actorId = randomUUID();

if (dbAvailable && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(databaseName)) {
  throw new Error(
    'Integración de plantillas: DB_NAME debe ser test o iwana_it_*; solo usa un schema efímero.',
  );
}

describeWithDb('Plantillas de órdenes de trabajo — publicación en PostgreSQL real', () => {
  let dataSource: DataSource;
  let publication: ExecutionOrderTemplatePublicationService;
  let templates: ExecutionOrderTemplatesService;
  let orders: ExecutionOrdersService;

  const actor: JwtPayload = {
    sub: actorId,
    email: 'templates-it@example.invalid',
    role: UserRole.NOC,
    tenantId,
    schemaName,
    jti: randomUUID(),
    type: 'tenant',
  };
  const inTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug: 'templates-it' }, operation);

  const photo = { key: 'foto', label: 'Foto', required: true, kind: 'EVIDENCE' as const };
  const editable: PublishExecutionOrderTemplateInput['requirements'] = [
    { key: 'prueba', label: 'Prueba', required: true, kind: 'ACTIVITY', activityType: 'TESTING' },
    { ...photo, evidenceType: 'PHOTO' },
    {
      key: 'CUSTOMER_SIGNATURE',
      label: 'Firma',
      required: true,
      kind: 'EVIDENCE',
      evidenceType: 'SIGNATURE',
    },
  ];
  const publish = (over: Partial<PublishExecutionOrderTemplateInput>) =>
    inTenant(async () =>
      publication.publish(
        PublishExecutionOrderTemplateSchema.parse({
          workType: WfmWorkType.SUPPORT,
          name: 'Soporte',
          requirements: editable,
          basedOnVersionId: null,
          ...over,
        }),
        { userId: actorId },
      ),
    );
  // Rutas antiguas: borrador, publicar y retirar.
  const legacy = () => ({
    publish: (versionId: string) =>
      inTenant(() => publication.publishVersion(versionId, { userId: actorId })),
    retire: (versionId: string) =>
      inTenant(() => publication.retireVersion(versionId, { userId: actorId })),
  });
  const draft = (templateId: string, requirements: TemplateRequirement[]) =>
    inTenant(() => templates.createVersion(templateId, { label: 'Borrador', requirements }));
  const auditOf = async (templateId: string) =>
    (await dataSource.query(
      `SELECT action::text AS action, old_value, new_value FROM ${q}.audit_logs
        WHERE entity_id = $1 ORDER BY created_at`,
      [templateId],
    )) as Array<{
      action: string;
      old_value: Record<string, unknown> | null;
      new_value: Record<string, unknown>;
    }>;
  const inUse = async (workType: WfmWorkType) =>
    (await inTenant(() => publication.listInUse())).find((row) => row.workType === workType)!
      .current;
  const changed = { response: { code: 'EXECUTION_ORDER_TEMPLATE_CHANGED' } };
  const count = async (table: string) =>
    (
      (await dataSource.query(`SELECT count(*)::int AS n FROM ${q}.${table}`)) as Array<{
        n: number;
      }>
    )[0]!.n;

  const createOrder = async (workType: WfmWorkType): Promise<ExecutionOrder> => {
    const taskId = randomUUID();
    await dataSource.getRepository(OperationalTask).manager.transaction(async (manager) => {
      await manager.query(`SET LOCAL search_path TO ${q}, public`);
      await manager.save(
        OperationalTask,
        manager.create(OperationalTask, {
          id: taskId,
          tenantId,
          taskNumber: `TPL-${taskId.slice(0, 8)}`,
          type: TaskType.INSTALLATION,
          status: TaskStatus.IN_PROGRESS,
          priority: TaskPriority.NORMAL,
          title: 'Tarea sintética',
          description: null,
          originContext: TaskOriginContext.MANUAL,
          originRefId: null,
          ticketId: null,
          responsibleType: TaskResponsibleType.USER,
          responsibleRefId: actorId,
          recipientType: TaskRecipientType.SUBSCRIBER,
          recipientRefId: null,
          recipientLabel: null,
          queueName: null,
          executionMode: TaskExecutionMode.FIELD_SERVICE,
          dueAt: null,
          scheduledRequired: false,
          scheduleEventId: null,
          workOrderId: null,
          createdByUserId: actorId,
          resolvedAt: null,
          closedAt: null,
        }),
      );
    });
    return inTenant(() =>
      orders.createFromScheduling(
        {
          scheduleEventId: randomUUID(),
          assignedTechnicianId: actorId,
          assignedCrewId: null,
          originContext: 'TEMPLATES_IT',
          originRefId: `templates-${randomUUID()}`,
          taskId,
          organizationSiteId: randomUUID(),
          customerDisplayLabel: 'Cliente sintético',
          workType,
          workSummary: 'Trabajo sintético',
          plannedWindowStartAt: new Date(Date.now() + 60_000).toISOString(),
          plannedWindowEndAt: new Date(Date.now() + 3_660_000).toISOString(),
        },
        actor,
      ),
    );
  };

  const registerEvidence = (orderId: string, evidenceType: string, requirementKey: string) => {
    const mediaAssetId = randomUUID();
    const expiresAt = new Date(Date.now() + 3_600_000);
    return inTenant(async () => {
      await dataSource.query(
        `INSERT INTO ${q}.execution_order_evidence_upload_intents
           (tenant_id, execution_order_id, media_asset_id, status, expires_at)
         VALUES ($1, $2, $3, 'AVAILABLE', $4)`,
        [tenantId, orderId, mediaAssetId, expiresAt],
      );
      await orders.registerEvidence(
        orderId,
        { mediaAssetId, evidenceType, requirementKey, expiresAt: expiresAt.toISOString() },
        actor,
      );
      return mediaAssetId;
    });
  };

  const close = (orderId: string, customerSignatureRef: string) =>
    inTenant(() =>
      orders.close(
        orderId,
        {
          result: ExecutionOrderResult.EXECUTED,
          summary: 'Trabajo terminado',
          customerSignatureRef,
        },
        actor,
      ),
    );

  /**
   * Retiene el bloqueo del tipo de trabajo desde otra conexión, lanza los competidores y lo
   * suelta cuando todos están esperando: así compiten de verdad.
   */
  async function race(workType: WfmWorkType, contenders: Array<() => Promise<unknown>>) {
    const holder: QueryRunner = dataSource.createQueryRunner();
    await holder.connect();
    try {
      await holder.startTransaction();
      await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `execution_order_template:${tenantId}:${workType}`,
      ]);
      const pending = Promise.allSettled(contenders.map((contender) => contender()));
      for (let attempt = 0; ; attempt += 1) {
        const [row] = (await dataSource.query(
          `SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event = 'advisory'`,
        )) as Array<{ n: number }>;
        if ((row?.n ?? 0) >= contenders.length) break;
        if (attempt > 200) throw new Error('Los competidores no llegaron a esperar el bloqueo');
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      await holder.commitTransaction();
      return await pending;
    } finally {
      if (holder.isTransactionActive) await holder.rollbackTransaction();
      await holder.release();
    }
  }

  const dropTenant = async () => {
    await dataSource.query(`DROP SCHEMA IF EXISTS ${q} CASCADE`);
    await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
  };

  beforeAll(async () => {
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? '127.0.0.1',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5432', 10),
      username: credentials.username,
      password: credentials.password,
      database: databaseName,
      entities: [
        AuditLog,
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
        OperationalTask,
        TaskTimelineEvent,
      ],
      migrations: [],
      synchronize: false,
      logging: false,
      extra: { max: 6, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    // Una corrida interrumpida puede haber dejado la fila de la empresa fija.
    await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [
        tenantId,
        'Plantillas sintéticas',
        `templates-${tenantId.slice(0, 8)}`,
        schemaName,
        'templates@example.invalid',
      ],
    );
    await dataSource.query(`CREATE SCHEMA ${q}`);
    const tenantDataSource = createTenantDataSource(
      dataSource,
      schemaName,
      `templates-${schemaName}`,
    );
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    templates = new ExecutionOrderTemplatesService(dataSource);
    publication = new ExecutionOrderTemplatePublicationService(
      dataSource,
      templates,
      new AuditService(dataSource, {} as never),
    );
    const config = { getOrThrow: () => 'templates-integration-only' } as never;
    orders = new ExecutionOrdersService(
      dataSource,
      {} as never,
      new TasksService(dataSource, new TaskTimelineService(dataSource), undefined as never, config),
      undefined,
      new ExecutionOrderReliabilityService(config),
      templates,
      new ClosureGateEvaluatorService(),
      {
        getAssetStatus: jest
          .fn()
          .mockResolvedValue({ status: 'AVAILABLE', mimeType: 'image/jpeg' }),
        claimAsset: jest.fn().mockResolvedValue(undefined),
      } as never,
      undefined,
      undefined,
      { getGateStatus: jest.fn().mockResolvedValue({ enforced: false, status: null }) } as never,
    );
  }, 180_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      try {
        await dropTenant();
      } finally {
        await dataSource.destroy();
      }
    }
  });

  it('entrega los cinco tipos con la versión que tomaría una orden nueva', async () => {
    const rows = await inTenant(() => publication.listInUse());
    expect(rows.map((row) => row.workType)).toEqual([
      'INSTALLATION',
      'SUPPORT',
      'TECHNICAL_VISIT',
      'MAINTENANCE',
      'RETIREMENT',
    ]);
    const installation = rows[0]!.current!;
    expect((await createOrder(WfmWorkType.INSTALLATION)).templateVersionId).toBe(
      installation.versionId,
    );
    expect(installation.requirements.map((r) => r.kind)).toContain('MATERIAL');
    expect(rows[2]!.current).toBeNull();
  });

  it('copia intacto lo no editable en su sitio y no toca las órdenes existentes', async () => {
    const before = (await inUse(WfmWorkType.INSTALLATION))!;
    expect(before.versionId).not.toMatch(/^.{14}[1-8].{4}[89ab]/);
    const order = await createOrder(WfmWorkType.INSTALLATION);
    const kept = before.requirements.filter((r) => !['ACTIVITY', 'EVIDENCE'].includes(r.kind));
    const sent = before.requirements.filter((r) =>
      ['ACTIVITY', 'EVIDENCE'].includes(r.kind),
    ) as PublishExecutionOrderTemplateInput['requirements'];

    const result = await publish({
      workType: WfmWorkType.INSTALLATION,
      name: 'Instalación revisada',
      requirements: sent,
      basedOnVersionId: before.versionId,
    });

    expect(result.madeOptionalKeys).toEqual([]);
    expect(result.current).toMatchObject({
      templateId: before.templateId,
      version: before.version + 1,
      name: 'Instalación revisada',
    });
    expect(result.current!.requirements).toEqual(before.requirements);
    expect(kept.length).toBeGreaterThan(0);
    expect((await inUse(WfmWorkType.INSTALLATION))!.versionId).toBe(result.current!.versionId);

    const stored = await dataSource.query(
      `SELECT template_version_id, template_label, template_requirements_snapshot, updated_at
         FROM ${q}.execution_orders WHERE id = $1`,
      [order.id],
    );
    expect(stored[0]).toMatchObject({
      template_version_id: before.versionId,
      template_label: order.templateLabel,
      template_requirements_snapshot: order.templateRequirementsSnapshot,
      updated_at: order.updatedAt,
    });

    const logs = await auditOf(before.templateId);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: 'UPDATE',
      old_value: { versionId: before.versionId, version: before.version },
      new_value: { versionId: result.current!.versionId, version: before.version + 1 },
    });
    // El historial no se borra: sin nombre ni etiquetas, el texto ya vive en la versión.
    expect(logs[0]!.new_value['requirements']).toEqual(
      before.requirements.map(({ key, kind, required }) => ({ key, kind, required })),
    );
    expect(JSON.stringify(logs)).not.toContain('Instalación revisada');
    expect(JSON.stringify(logs)).not.toContain(before.requirements[0]!.label);
  });

  it('409 si la versión en uso cambió o si la versión base es de otra empresa', async () => {
    const current = (await inUse(WfmWorkType.INSTALLATION))!;
    const versions = await count('execution_order_template_versions');
    for (const basedOnVersionId of [randomUUID(), null]) {
      await expect(
        publish({ workType: WfmWorkType.INSTALLATION, basedOnVersionId }),
      ).rejects.toMatchObject(changed);
    }
    // Una versión publicada de otra empresa no existe para esta.
    const foreignId = randomUUID();
    await dataSource.query(
      `INSERT INTO ${q}.execution_order_template_versions
         (id, tenant_id, template_id, template_key, version, label, status, published_at)
       VALUES ($1, $2, $3, 'ajena', 1, 'Ajena', 'PUBLISHED', NOW())`,
      [foreignId, randomUUID(), current.templateId],
    );
    await expect(
      publish({ workType: WfmWorkType.INSTALLATION, basedOnVersionId: foreignId }),
    ).rejects.toMatchObject(changed);
    await expect(legacy().publish(foreignId)).rejects.toMatchObject({ status: 404 });
    await expect(legacy().retire(foreignId)).rejects.toMatchObject({ status: 404 });
    expect(await count('execution_order_template_versions')).toBe(versions + 1);
    expect((await inUse(WfmWorkType.INSTALLATION))!.versionId).toBe(current.versionId);
  });

  it('sin ningún obligatorio no publica ni deja restos', async () => {
    const versions = await count('execution_order_template_versions');
    await expect(
      publish({
        workType: WfmWorkType.RETIREMENT,
        requirements: [{ ...photo, evidenceType: 'PHOTO', required: false }],
      }),
    ).rejects.toMatchObject({ response: { code: 'EXECUTION_ORDER_TEMPLATE_INVALID' } });
    expect(await count('execution_order_template_versions')).toBe(versions);
    expect(await inUse(WfmWorkType.RETIREMENT)).toBeNull();
  });

  it('de dos primeras publicaciones simultáneas solo entra una', async () => {
    const results = await race(WfmWorkType.SUPPORT, [
      () => publish({ name: 'Primera A' }),
      () => publish({ name: 'Primera B' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: changed });
    const [{ n }] = await dataSource.query(
      `SELECT count(*)::int AS n FROM ${q}.execution_order_templates WHERE work_type = 'SUPPORT'`,
    );
    expect(n).toBe(1);

    const base = (await inUse(WfmWorkType.SUPPORT))!;
    expect(base.version).toBe(1);
    const second = await race(WfmWorkType.SUPPORT, [
      () => publish({ basedOnVersionId: base.versionId, name: 'Segunda A' }),
      () => publish({ basedOnVersionId: base.versionId, name: 'Segunda B' }),
    ]);
    expect(second.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((await inUse(WfmWorkType.SUPPORT))!.version).toBe(2);
  });

  it('una orden nueva con la plantilla publicada se cierra al cumplir los requisitos', async () => {
    const current = (await inUse(WfmWorkType.SUPPORT))!;
    const order = await createOrder(WfmWorkType.SUPPORT);
    expect(order.templateVersionId).toBe(current.versionId);
    await inTenant(() => orders.start(order.id, {}, actor));

    const signature = await registerEvidence(order.id, 'SIGNATURE', 'CUSTOMER_SIGNATURE');
    await expect(close(order.id, signature)).rejects.toMatchObject({
      response: { code: 'CLOSURE_GATE_INCOMPLETE', missingRequirements: ['Prueba', 'Foto'] },
    });
    await inTenant(() =>
      orders.registerFieldWork(
        order.id,
        { activityType: 'TESTING', description: 'Prueba sintética' },
        actor,
      ),
    );
    await registerEvidence(order.id, 'PHOTO', 'foto');
    await expect(close(order.id, signature)).resolves.toMatchObject({
      status: ExecutionOrderStatus.COMPLETED,
    });
  });

  it('un dato obligatorio heredado pasa a opcional, se informa y deja cerrar', async () => {
    const base = await publish({ workType: WfmWorkType.MAINTENANCE });
    await dataSource.query(
      `INSERT INTO ${q}.execution_order_template_requirements
         (tenant_id, version_id, key, label, required, kind, config, sort_order)
       VALUES ($1, $2, 'potencia', 'Potencia', TRUE, 'FIELD', '{"fieldType":"NUMBER"}', 9)`,
      [tenantId, base.current!.versionId],
    );

    const result = await publish({
      workType: WfmWorkType.MAINTENANCE,
      basedOnVersionId: base.current!.versionId,
    });

    expect(result.madeOptionalKeys).toEqual(['potencia']);
    expect(result.current!.requirements).toContainEqual({
      key: 'potencia',
      label: 'Potencia',
      required: false,
      kind: 'FIELD',
      fieldType: 'NUMBER',
    });
    const order = await createOrder(WfmWorkType.MAINTENANCE);
    await inTenant(() => orders.start(order.id, {}, actor));
    const signature = await registerEvidence(order.id, 'SIGNATURE', 'CUSTOMER_SIGNATURE');
    await registerEvidence(order.id, 'PHOTO', 'foto');
    await inTenant(() =>
      orders.registerFieldWork(
        order.id,
        { activityType: 'TESTING', description: 'Prueba sintética' },
        actor,
      ),
    );
    await expect(close(order.id, signature)).resolves.toMatchObject({
      status: ExecutionOrderStatus.COMPLETED,
    });
  });

  it('las rutas antiguas no dejan quitar lo que la pantalla no edita', async () => {
    const before = (await inUse(WfmWorkType.INSTALLATION))!;
    const onlyPhoto = await draft(before.templateId, [{ ...photo, evidenceType: 'PHOTO' }]);
    await expect(legacy().publish(onlyPhoto.id)).rejects.toMatchObject({
      status: 400,
      response: { code: 'EXECUTION_ORDER_TEMPLATE_REQUIREMENTS_REMOVED' },
    });
    expect((await inUse(WfmWorkType.INSTALLATION))!.versionId).toBe(before.versionId);

    const logsBefore = (await auditOf(before.templateId)).length;
    const complete = await draft(before.templateId, [
      ...before.requirements,
      { key: 'otra', label: 'Otra foto', required: false, kind: 'EVIDENCE', evidenceType: 'PHOTO' },
    ]);
    await expect(legacy().publish(complete.id)).resolves.toMatchObject({ status: 'PUBLISHED' });
    const logs = await auditOf(before.templateId);
    expect(logs).toHaveLength(logsBefore + 1);
    expect(logs.at(-1)).toMatchObject({
      action: 'UPDATE',
      old_value: { versionId: before.versionId },
      new_value: { versionId: complete.id },
    });

    await legacy().retire(complete.id);
    expect((await inUse(WfmWorkType.INSTALLATION))!.versionId).toBe(before.versionId);
    expect((await auditOf(before.templateId)).at(-1)).toMatchObject({
      old_value: { retiredVersionId: complete.id, inUse: { versionId: complete.id } },
      new_value: { retiredVersionId: complete.id, inUse: { versionId: before.versionId } },
    });
  });

  it('no deja retirar la única versión en uso de un tipo de trabajo', async () => {
    const result = await publish({ workType: WfmWorkType.TECHNICAL_VISIT });
    const { templateId, versionId } = result.current!;
    await expect(legacy().retire(versionId)).rejects.toMatchObject({
      status: 409,
      response: { code: 'EXECUTION_ORDER_TEMPLATE_REQUIRED_IN_USE' },
    });
    expect((await inUse(WfmWorkType.TECHNICAL_VISIT))!.versionId).toBe(versionId);
    expect(await auditOf(templateId)).toHaveLength(1);
  });
});
