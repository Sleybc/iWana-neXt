import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';
import { UserRole } from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { SettingsPriorityTenantReadPort } from '../../tenant/ports/settings-priority-tenant-read.port';
import { UsersService } from '../../users/users.service';
import { ListTaskQuerySchema, type ListTaskQueryInput } from '../dto';
import { TaskTimelineService } from '../services/task-timeline.service';
import { TasksService } from '../services/tasks.service';

jest.mock('../../users/users.service', () => ({ UsersService: class UsersService {} }));

jest.mock('@iwana/db', () => ({
  TenantContext: {
    getOrThrow: () => ({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
  OperationalTask: class OperationalTask {},
  OperationalTaskIdempotencyRecord: class OperationalTaskIdempotencyRecord {},
}));

const actor = { sub: 'user-1', role: UserRole.ADMIN, type: 'tenant' } as JwtPayload;

describe('TasksService.list con colas', () => {
  const getSnapshot = jest.fn();
  const counts = { clone: jest.fn() };
  let qb: Record<string, jest.Mock>;

  const buildService = (port: unknown = { getSnapshot }) =>
    new TasksService(
      {} as DataSource,
      {} as TaskTimelineService,
      { findDisplayNamesByIds: jest.fn() } as unknown as UsersService,
      { getOrThrow: () => 'x'.repeat(32) } as unknown as ConfigService,
      port as SettingsPriorityTenantReadPort | undefined,
    );

  beforeEach(() => {
    getSnapshot.mockReset().mockResolvedValue({ timezone: 'America/Bogota' });
    const countsQb: Record<string, jest.Mock> = {};
    for (const method of ['orderBy', 'select', 'addSelect', 'setParameters']) {
      countsQb[method] = jest.fn(() => countsQb);
    }
    countsQb['getRawOne'] = jest.fn().mockResolvedValue({ ALL: 3, ACTIVE: 2 });
    counts.clone = jest.fn(() => countsQb);
    qb = { clone: counts.clone, getManyAndCount: jest.fn().mockResolvedValue([[], 0]) };
    for (const method of ['where', 'andWhere', 'orderBy', 'addOrderBy', 'skip', 'take']) {
      qb[method] = jest.fn(() => qb);
    }
    (qb as unknown as { alias: string }).alias = 'task';
    jest
      .mocked(runInTenantSchema)
      .mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager: { createQueryBuilder: () => qb } } as never),
      );
  });

  const list = (query: ListTaskQueryInput, service = buildService()) =>
    service.list(query, actor, 'ALL');

  it.each<ListTaskQueryInput>([{}, { priority: 'HIGH' as never }, { due: 'NONE' }])(
    'no lee la zona ni cuenta sin cola ni vencimiento con fecha (%o)',
    async (query) => {
      const result = await list(query);
      expect(getSnapshot).not.toHaveBeenCalled();
      expect(counts.clone).not.toHaveBeenCalled();
      expect(Object.keys(result)).toEqual(['data', 'total', 'page', 'limit', 'meta']);
      expect(result.meta.capabilities.sortableFields).toEqual([]);
    },
  );

  it('con cola publica dueAt, cuenta una sola vez y rellena con cero', async () => {
    const result = await list({ queue: 'ALL' });
    expect(counts.clone).toHaveBeenCalledTimes(1);
    expect(result.meta.capabilities.sortableFields).toEqual(['dueAt']);
    expect(result.queueCounts).toEqual({
      ACTIVE: 2,
      MINE: 0,
      OVERDUE: 0,
      DUE_TODAY: 0,
      BLOCKED: 0,
      ALL: 3,
    });
  });

  it.each(['asc', 'desc'] as const)(
    'C4-1: dueAt %s con NULLS LAST y desempate por id',
    async (dir) => {
      const result = await list({ sortBy: 'dueAt', sortDir: dir });
      const sqlDir = dir.toUpperCase();
      expect(qb['orderBy']).toHaveBeenLastCalledWith('task.due_at', sqlDir, 'NULLS LAST');
      expect(qb['addOrderBy']).toHaveBeenLastCalledWith('task.id', sqlDir);
      expect(result.meta.sort).toEqual({ by: 'dueAt', dir });
    },
  );

  it('C4-1: un sortBy desconocido se ignora', async () => {
    const result = await list({ sortBy: 'title; DROP TABLE x' });
    expect(qb['orderBy']).toHaveBeenCalledTimes(1);
    expect(qb['orderBy']).toHaveBeenCalledWith('task.created_at', 'DESC');
    expect(result.meta.sort).toBeNull();
  });

  it.each([
    ['sin puerto', undefined],
    ['sin zona', { getSnapshot: () => Promise.resolve({}) }],
    ['con zona vacía', { getSnapshot: () => Promise.resolve({ timezone: '' }) }],
    ['con zona no IANA', { getSnapshot: () => Promise.resolve({ timezone: 'Marte/Olympus' }) }],
  ])('C3-1: 503 %s, sin consultar tareas', async (_case, port) => {
    jest.mocked(runInTenantSchema).mockClear();
    for (const query of [{ queue: 'ACTIVE' }, { due: 'TODAY' }] as ListTaskQueryInput[]) {
      const rejected = list(query, buildService(port ?? null));
      await expect(rejected).rejects.toThrow(ServiceUnavailableException);
      await expect(rejected).rejects.toMatchObject({
        response: { code: 'TASK_TIMEZONE_UNAVAILABLE' },
      });
    }
    expect(runInTenantSchema).not.toHaveBeenCalled();
  });

  it('C5-1: queue, priority y due fuera de su enumeración se rechazan', () => {
    for (const query of [{ queue: 'TODAY' }, { priority: 'MAX' }, { due: 'DUE_TODAY' }]) {
      expect(ListTaskQuerySchema.safeParse(query).success).toBe(false);
    }
  });

  it('C5-2: conserva el máximo de 100 por página y clampPage', async () => {
    await expect(list({ limit: 101 })).rejects.toThrow();
    await expect(list({ page: 101, limit: 100 })).rejects.toThrow('excede el límite');
  });

  it('usa la zona de la empresa del contexto, no una fija', async () => {
    getSnapshot.mockResolvedValue({ timezone: 'Europe/Madrid' });
    await list({ queue: 'OVERDUE' });
    expect(getSnapshot).toHaveBeenCalledWith({ tenantId: 'tenant-001' });
    expect(qb['andWhere']).toHaveBeenCalledWith(
      expect.stringContaining('queueTimezone'),
      expect.objectContaining({ queueTimezone: 'Europe/Madrid' }),
    );
  });
});
