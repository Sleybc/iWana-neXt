import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import {
  dataSourceOptions,
  OperationalTask,
  OperationalTaskIdempotencyRecord,
  TaskTimelineEvent,
  TenantContext,
  runInTenantSchema,
} from '@iwana/db';
import {
  TaskExecutionMode,
  TaskOriginContext,
  TaskPriority,
  TaskRecipientType,
  TaskResponsibleType,
  TaskType,
  UserRole,
  UserStatus,
} from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { UsersService } from '../../users/users.service';
import { CreateOperationalTaskIdempotencyRecords2390000000239 } from '../../../../../../packages/database/src/migrations/tenant/239_create_operational_task_idempotency_records';
import { TaskTimelineService } from '../services/task-timeline.service';
import { TasksService } from '../services/tasks.service';

/**
 * `POST /tasks` con `Idempotency-Key` contra PostgreSQL real (migración 239).
 * Un mock de `manager` no distingue la carrera real: el lock y el índice único solo se
 * prueban con dos transacciones concurrentes sobre la misma base.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const integrationTenantSlug = process.env['E2E_TENANT_SLUG'];
const describeWithDb = dbAvailable && integrationTenantSlug ? describe : describe.skip;

describeWithDb('TasksService.create idempotente (PostgreSQL real)', () => {
  let dataSource: DataSource;
  let service: TasksService;
  let tenantId: string;
  let schemaName: string;
  const createdTaskIds: string[] = [];

  const actor: JwtPayload = {
    sub: '00000000-0000-4000-8000-000000000771',
    email: 'task-idempotency@example.test',
    role: UserRole.ADMIN,
    tenantId: '',
    schemaName: '',
    jti: '00000000-0000-4000-8000-000000000772',
    type: 'tenant',
  };

  const body = (title: string) => ({
    type: TaskType.INTERNAL_OPERATION,
    priority: TaskPriority.NORMAL,
    title,
    originContext: TaskOriginContext.MANUAL,
    responsibleType: TaskResponsibleType.USER,
    responsibleRefId: actor.sub,
    recipientType: TaskRecipientType.INTERNAL_AREA,
    recipientRefId: 'operaciones',
    executionMode: TaskExecutionMode.IMMEDIATE,
    scheduledRequired: false,
  });

  const create = (title: string, key?: string) =>
    TenantContext.run({ tenantId, schemaName, tenantSlug: integrationTenantSlug! }, () =>
      service.create(body(title), actor, 'ALL', key),
    );

  const countByTitle = async (title: string): Promise<number> => {
    const rows = await runInTenantSchema(
      dataSource,
      schemaName,
      (qr) =>
        qr.query('SELECT id FROM operational_tasks WHERE tenant_id = $1 AND title = $2', [
          tenantId,
          title,
        ]) as Promise<Array<{ id: string }>>,
    );
    rows.forEach((row) => createdTaskIds.push(row.id));
    return rows.length;
  };

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [OperationalTask, OperationalTaskIdempotencyRecord, TaskTimelineEvent],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 6, min: 1 },
    });
    await dataSource.initialize();
    const tenants = (await dataSource.query(
      'SELECT id, schema_name FROM public.tenants WHERE slug = $1 LIMIT 1',
      [integrationTenantSlug],
    )) as Array<{ id: string; schema_name: string }>;
    if (!tenants[0]) throw new Error('No existe el tenant indicado para la integración de tareas.');
    tenantId = tenants[0].id;
    schemaName = tenants[0].schema_name;
    actor.tenantId = tenantId;
    actor.schemaName = schemaName;

    service = new TasksService(
      dataSource,
      new TaskTimelineService(dataSource),
      {
        findOne: () =>
          Promise.resolve({
            id: actor.sub,
            role: UserRole.ADMIN,
            status: UserStatus.ACTIVE,
            isOperationalResource: false,
          }),
      } as unknown as UsersService,
      { getOrThrow: () => 'integration-secret-'.padEnd(40, 'x') } as unknown as ConfigService,
    );
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    if (tenantId && createdTaskIds.length > 0) {
      // El registro de llave cae por ON DELETE CASCADE al borrar la tarea.
      await runInTenantSchema(dataSource, schemaName, async (qr) => {
        await qr.query('DELETE FROM task_timeline_events WHERE task_id = ANY($1::uuid[])', [
          createdTaskIds,
        ]);
        await qr.query('DELETE FROM operational_tasks WHERE id = ANY($1::uuid[])', [
          createdTaskIds,
        ]);
      });
    }
    await dataSource.destroy();
  });

  it('misma llave y mismo cuerpo: una sola fila y el mismo id', async () => {
    const title = `idem-same-${randomUUID()}`;
    const key = randomUUID();
    const first = await create(title, key);
    const second = await create(title, key);
    expect(second.id).toBe(first.id);
    expect(await countByTitle(title)).toBe(1);
  });

  it('misma llave y otro cuerpo: 409 IDEMPOTENCY_CONFLICT y sin tarea nueva', async () => {
    const title = `idem-body-${randomUUID()}`;
    const key = randomUUID();
    await create(title, key);
    await expect(create(`${title}-otro`, key)).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_CONFLICT' },
    });
    expect(await countByTitle(`${title}-otro`)).toBe(0);
    expect(await countByTitle(title)).toBe(1);
  });

  it('dos peticiones concurrentes con la misma llave: una sola tarea', async () => {
    const title = `idem-race-${randomUUID()}`;
    const key = randomUUID();
    const results = await Promise.all([create(title, key), create(title, key), create(title, key)]);
    expect(new Set(results.map((task) => task.id)).size).toBe(1);
    expect(await countByTitle(title)).toBe(1);
  });

  it('sin cabecera cada petición crea su tarea', async () => {
    const title = `idem-none-${randomUUID()}`;
    await create(title);
    await create(title);
    expect(await countByTitle(title)).toBe(2);
  });

  it('migración 239: up→down→up; sin tabla ni índice tras el down y con idempotencia tras el up', async () => {
    const migration = () => new CreateOperationalTaskIdempotencyRecords2390000000239();
    const objects = () =>
      runInTenantSchema(
        dataSource,
        schemaName,
        (qr) =>
          qr.query(
            `SELECT to_regclass('operational_task_idempotency_records') IS NOT NULL AS tabla,
                    to_regclass('uq_operational_task_idempotency_key') IS NOT NULL AS indice_unico`,
          ) as Promise<Array<{ tabla: boolean; indice_unico: boolean }>>,
      );
    expect(await objects()).toEqual([{ tabla: true, indice_unico: true }]);

    await runInTenantSchema(dataSource, schemaName, (qr) => migration().down(qr));
    expect(await objects()).toEqual([{ tabla: false, indice_unico: false }]);

    await runInTenantSchema(dataSource, schemaName, (qr) => migration().up(qr));
    expect(await objects()).toEqual([{ tabla: true, indice_unico: true }]);

    const title = `idem-updownup-${randomUUID()}`;
    const key = randomUUID();
    const first = await create(title, key);
    const second = await create(title, key);
    expect(second.id).toBe(first.id);
    expect(await countByTitle(title)).toBe(1);
  });
});
