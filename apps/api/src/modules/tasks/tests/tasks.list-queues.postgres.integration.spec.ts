import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { dataSourceOptions, OperationalTask, TenantContext, runInTenantSchema } from '@iwana/db';
import {
  TASK_QUEUES,
  TaskExecutionMode,
  TaskOriginContext,
  TaskPriority,
  TaskRecipientType,
  TaskResponsibleType,
  TaskStatus,
  TaskType,
  UserRole,
  type TaskQueue,
} from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { ReadAccessScope } from '../../access-control/decorators/read-scope-permissions.decorator';
import { UsersService } from '../../users/users.service';
import type { ListTaskQueryInput } from '../dto';
import { TaskTimelineService } from '../services/task-timeline.service';
import { TasksService } from '../services/tasks.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const integrationTenantSlug = process.env['E2E_TENANT_SLUG'];
const describeWithDb = dbAvailable && integrationTenantSlug ? describe : describe.skip;

/**
 * Colas de la bandeja de tareas (spec 2027-01-01 §3, CA-12 y CA-13) contra PostgreSQL real.
 *
 * Todas las filas comparten un `ticketId` de la corrida y cada consulta lo usa, así las demás
 * tareas del tenant no alteran los conteos. El reloj queda a las 23:45 de Bogotá (04:45Z del día
 * siguiente): una implementación con la zona del servidor cambiaría «Vencidas» y «Vencen hoy».
 */
describeWithDb('Bandeja de tareas — colas, vencimiento y orden contra PostgreSQL real', () => {
  let dataSource: DataSource;
  let service: TasksService;
  let tenantId: string;
  let schemaName: string;
  const runTicket = `TQ-${randomUUID()}`;
  const me = randomUUID();
  const other = randomUUID();
  const ids: Record<string, string> = {};
  const NOW = new Date('2026-11-20T04:45:00.000Z');

  interface Seed {
    key: string;
    status?: TaskStatus;
    due?: string;
    responsible?: string;
    responsibleType?: TaskResponsibleType;
    /** Instalación de origen CRM creada por el usuario: entra en el alcance `OWN`. */
    own?: boolean;
    /** Cumple dos de las tres condiciones de `OWN` y falla la indicada. */
    almostOwn?: 'origin' | 'type' | 'creator';
    priority?: TaskPriority;
    foreign?: boolean;
  }

  const seeds: Seed[] = [
    // Ayer local 23:59.
    { key: 'overdue', due: '2026-11-19T04:59:59Z', priority: TaskPriority.HIGH },
    // Hoy local 00:00 y 23:59: con el día de UTC serían vencida y de mañana.
    { key: 'todayStart', due: '2026-11-19T05:00:00Z' },
    { key: 'todayEnd', due: '2026-11-20T04:59:59Z', status: TaskStatus.IN_PROGRESS },
    // Mañana local 00:00, y los dos lados del fin de los siete días siguientes.
    { key: 'tomorrow', due: '2026-11-20T05:00:00Z' },
    { key: 'weekLast', due: '2026-11-27T04:59:59Z' },
    { key: 'weekOut', due: '2026-11-27T05:00:00Z' },
    // Empate de vencimiento para el desempate por id.
    { key: 'tieA', due: '2026-12-01T12:00:00Z', responsible: other },
    { key: 'tieB', due: '2026-12-01T12:00:00Z', responsible: other },
    { key: 'noDue' },
    { key: 'blocked', status: TaskStatus.BLOCKED },
    // Terminadas: fuera de toda cola salvo «Todas».
    { key: 'resolved', status: TaskStatus.RESOLVED, due: '2026-11-10T12:00:00Z' },
    { key: 'cancelled', status: TaskStatus.CANCELLED },
    // Alcance `OWN` con otro responsable.
    { key: 'ownOverdue', due: '2026-11-18T12:00:00Z', responsible: other, own: true },
    { key: 'ownBlocked', status: TaskStatus.BLOCKED, responsible: other, own: true },
    // Fuera de todo alcance reducido.
    { key: 'strangerOverdue', due: '2026-11-18T12:00:00Z', responsible: other },
    {
      key: 'strangerToday',
      status: TaskStatus.BLOCKED,
      due: '2026-11-19T12:00:00Z',
      responsible: other,
    },
    // Señuelos del alcance `OWN`.
    { key: 'notCrm', responsible: other, almostOwn: 'origin' },
    { key: 'notInstallation', responsible: other, almostOwn: 'type' },
    { key: 'notMineCreated', responsible: other, almostOwn: 'creator' },
    // Mismo identificador, pero no es un responsable de tipo usuario.
    { key: 'teamRef', responsibleType: TaskResponsibleType.TEAM },
    // Otro tenant en el mismo schema.
    { key: 'foreign', due: '2026-11-18T12:00:00Z', own: true, foreign: true },
  ];

  const everything = seeds.filter((seed) => !seed.foreign).map((seed) => seed.key);
  const expected: Record<TaskQueue, string[]> = {
    ALL: everything,
    ACTIVE: everything.filter((key) => key !== 'resolved' && key !== 'cancelled'),
    MINE: [
      'overdue',
      'todayStart',
      'todayEnd',
      'tomorrow',
      'weekLast',
      'weekOut',
      'noDue',
      'blocked',
    ],
    OVERDUE: ['overdue', 'ownOverdue', 'strangerOverdue'],
    DUE_TODAY: ['todayStart', 'todayEnd', 'strangerToday'],
    BLOCKED: ['blocked', 'ownBlocked', 'strangerToday'],
  };
  const ownKeys = ['ownOverdue', 'ownBlocked'];
  const assignedKeys = seeds
    .filter((seed) => !seed.foreign && !seed.responsible && !seed.responsibleType)
    .map((seed) => seed.key);
  const inScope: Record<ReadAccessScope, string[]> = {
    ALL: everything,
    ASSIGNED: assignedKeys,
    OWN: ownKeys,
    ASSIGNED_OR_OWN: [...assignedKeys, ...ownKeys],
  };
  const scopes = Object.keys(inScope) as ReadAccessScope[];

  const actor = (): JwtPayload => ({
    sub: me,
    email: 'colas-tareas@example.test',
    role: UserRole.ADMIN,
    tenantId,
    schemaName,
    jti: randomUUID(),
    type: 'tenant',
  });

  const list = (query: ListTaskQueryInput, scope: ReadAccessScope = 'ALL') =>
    TenantContext.run({ tenantId, schemaName, tenantSlug: integrationTenantSlug! }, () =>
      service.list({ ticketId: runTicket, limit: 100, ...query }, actor(), scope),
    );

  const keyOf = (row: unknown) =>
    Object.entries(ids).find(([, id]) => id === (row as { id: string }).id)![0];
  const keysOf = (rows: unknown[]) => rows.map(keyOf).sort();

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [OperationalTask],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 2, min: 1 },
    });
    await dataSource.initialize();
    const tenants = (await dataSource.query(
      'SELECT id, schema_name FROM public.tenants WHERE slug = $1 LIMIT 1',
      [integrationTenantSlug],
    )) as Array<{ id: string; schema_name: string }>;
    if (!tenants[0]) throw new Error('No existe el tenant indicado para la integración de tareas.');
    tenantId = tenants[0].id;
    schemaName = tenants[0].schema_name;

    service = new TasksService(
      dataSource,
      new TaskTimelineService(dataSource),
      {
        findDisplayNamesByIds: () => Promise.resolve(new Map()),
      } as unknown as UsersService,
      { getOrThrow: () => 'integration-secret-'.padEnd(40, 'x') } as unknown as ConfigService,
      { getSnapshot: () => Promise.resolve({ timezone: 'America/Bogota' }) } as never,
    );
    jest
      .spyOn(service as unknown as { currentInstant: () => Date }, 'currentInstant')
      .mockReturnValue(NOW);

    await runInTenantSchema(dataSource, schemaName, async (qr) => {
      for (const [index, seed] of seeds.entries()) {
        const id = randomUUID();
        await qr.manager.insert(OperationalTask, {
          id,
          tenantId: seed.foreign ? randomUUID() : tenantId,
          taskNumber: `TQ-${runTicket.slice(3, 11)}-${index}`,
          type:
            seed.own || (seed.almostOwn && seed.almostOwn !== 'type')
              ? TaskType.INSTALLATION
              : TaskType.INTERNAL_OPERATION,
          status: seed.status ?? TaskStatus.OPEN,
          priority: seed.priority ?? TaskPriority.NORMAL,
          title: `Prueba de colas ${seed.key}`,
          originContext:
            seed.own || (seed.almostOwn && seed.almostOwn !== 'origin')
              ? TaskOriginContext.CRM
              : TaskOriginContext.MANUAL,
          ticketId: runTicket,
          responsibleType: seed.responsibleType ?? TaskResponsibleType.USER,
          responsibleRefId: seed.responsible ?? me,
          recipientType: TaskRecipientType.INTERNAL_AREA,
          recipientRefId: 'operaciones',
          executionMode: TaskExecutionMode.IMMEDIATE,
          createdByUserId:
            seed.own || (seed.almostOwn && seed.almostOwn !== 'creator') ? me : other,
          // Fechas distintas: el orden por defecto no puede salir bien solo por el desempate.
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)),
          dueAt: seed.due ? new Date(seed.due) : null,
        });
        ids[seed.key] = id;
      }
    });
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    if (schemaName && Object.keys(ids).length > 0) {
      await runInTenantSchema(dataSource, schemaName, (qr) =>
        qr.query('DELETE FROM operational_tasks WHERE id = ANY($1::uuid[])', [Object.values(ids)]),
      );
    }
    await dataSource.destroy();
  });

  const cases = scopes.flatMap((scope) => TASK_QUEUES.map((queue) => [scope, queue] as const));

  it.each(cases)(
    'CA-12 alcance %s, cola %s: conteo = total = filas esperadas',
    async (scope, queue) => {
      const result = await list({ queue }, scope);
      const rows = expected[queue].filter((key) => inScope[scope].includes(key)).sort();
      expect(keysOf(result.data)).toEqual(rows);
      expect(result.meta.total).toBe(rows.length);
      expect(result.queueCounts?.[queue]).toBe(rows.length);
      for (const each of TASK_QUEUES) {
        expect(result.queueCounts?.[each]).toBe(
          expected[each].filter((key) => inScope[scope].includes(key)).length,
        );
      }
    },
  );

  it('los filtros sueltos se combinan con la cola y con los conteos', async () => {
    const result = await list({ queue: 'OVERDUE', priority: TaskPriority.HIGH });
    expect(keysOf(result.data)).toEqual(['overdue']);
    expect(result.queueCounts).toEqual({
      ACTIVE: 1,
      MINE: 1,
      OVERDUE: 1,
      DUE_TODAY: 0,
      BLOCKED: 0,
      ALL: 1,
    });
  });

  it.each([
    ['OVERDUE', ['overdue', 'ownOverdue', 'strangerOverdue']],
    ['TODAY', ['strangerToday', 'todayEnd', 'todayStart']],
    ['NEXT_7_DAYS', ['strangerToday', 'todayEnd', 'todayStart', 'tomorrow', 'weekLast']],
    [
      'NONE',
      [
        'blocked',
        'cancelled',
        'noDue',
        'notCrm',
        'notInstallation',
        'notMineCreated',
        'ownBlocked',
        'teamRef',
      ],
    ],
  ] as const)('filtro de vencimiento %s, con el día de la empresa', async (due, keys) => {
    const result = await list({ due });
    expect(keysOf(result.data)).toEqual(keys);
    expect(result.meta.total).toBe(keys.length);
  });

  it.each(['asc', 'desc'] as const)(
    'C4: dueAt %s, sin fecha al final y desempate por id',
    async (sortDir) => {
      const rows = (await list({ sortBy: 'dueAt', sortDir })).data as OperationalTask[];
      const sign = sortDir === 'asc' ? 1 : -1;
      const sorted = [...rows].sort((a, b) => {
        if (!a.dueAt !== !b.dueAt) return a.dueAt ? -1 : 1;
        const byDue = (a.dueAt?.getTime() ?? 0) - (b.dueAt?.getTime() ?? 0);
        return sign * (byDue || (a.id < b.id ? -1 : 1));
      });
      expect(rows.map(keyOf)).toEqual(sorted.map(keyOf));
      expect(rows.at(-1)!.dueAt).toBeNull();
      expect(rows[0]!.dueAt).not.toBeNull();
    },
  );

  it('la paginación con empates de vencimiento no repite ni salta filas', async () => {
    const query = { queue: 'ACTIVE', sortBy: 'dueAt', sortDir: 'asc' } as const;
    const whole = (await list(query)).data.map(keyOf);
    const paged: string[] = [];
    for (let page = 1; paged.length < whole.length; page += 1) {
      const result = await list({ ...query, page, limit: 3 });
      expect(result.data.length).toBeGreaterThan(0);
      paged.push(...result.data.map(keyOf));
    }
    expect(paged).toEqual(whole);
  });

  it('CA-13: sin parámetros nuevos responde con la forma y el orden de siempre', async () => {
    const result = await list({});
    expect(Object.keys(result)).toEqual(['data', 'total', 'page', 'limit', 'meta']);
    expect(result.meta.capabilities.sortableFields).toEqual([]);
    expect(result.meta.sort).toBeNull();
    const rows = result.data as OperationalTask[];
    expect(new Set(rows.map((row) => row.createdAt.getTime())).size).toBe(rows.length);
    const byDefault = [...rows].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1),
    );
    expect(rows.map(keyOf)).toEqual(byDefault.map(keyOf));
    expect(keysOf(rows)).toEqual([...everything].sort());
    expect((await list({ sortBy: 'title' })).data.map(keyOf)).toEqual(rows.map(keyOf));
  });

  it('«Mías» no se puede pedir para otro responsable', async () => {
    const result = await list({ queue: 'MINE', responsibleRefId: other });
    expect(result.data).toEqual([]);
    expect(result.meta.total).toBe(0);
    expect(result.queueCounts?.MINE).toBe(0);
    expect(result.queueCounts?.ALL).toBeGreaterThan(0);
  });
});
