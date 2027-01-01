import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';
import { UserRole } from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import { UsersService } from '../../users/users.service';
import { TASK_SEARCH_MAX_TITULARS } from '../services/task-search';
import { TaskTimelineService } from '../services/task-timeline.service';
import { TasksService } from '../services/tasks.service';

jest.mock('../../users/users.service', () => ({ UsersService: class UsersService {} }));

jest.mock('@iwana/db', () => ({
  summarizeErrorForLog: jest.requireActual('@iwana/db').summarizeErrorForLog,
  TenantContext: {
    getOrThrow: () => ({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
  OperationalTask: class OperationalTask {},
  OperationalTaskIdempotencyRecord: class OperationalTaskIdempotencyRecord {},
}));

const actor = { sub: 'user-1', role: UserRole.ADMIN, type: 'tenant' } as JwtPayload;
const TERM = 'TERMINO-SECRETO';
const uuid = (index: number) => `00000000-0000-4000-8000-${index.toString().padStart(12, '0')}`;
const recipients = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ type: 'SUBSCRIBER', id: uuid(index) }));

describe('TasksService.search', () => {
  const resolveTicketParties = jest.fn();
  const query = jest.fn();
  const candidates = jest.fn();
  const getManyAndCount = jest.fn();
  const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  let qb: Record<string, jest.Mock>;

  const buildService = (crm: unknown = { resolveTicketParties }) =>
    new TasksService(
      {} as DataSource,
      {} as TaskTimelineService,
      { findDisplayNamesByIds: jest.fn() } as unknown as UsersService,
      { getOrThrow: () => 'x'.repeat(32) } as unknown as ConfigService,
      undefined,
      crm as CrmSubscriberReadPort | undefined,
    );

  /** El error que ve el cliente, y que ni él ni el log repiten el texto. */
  const failure = async (service = buildService()) => {
    const error = (await service.search({ search: TERM }, actor, 'ALL').catch((e) => e)) as {
      status: number;
      response: { code: string };
    };
    expect(JSON.stringify([error.response, String(error), logged.mock.calls])).not.toContain(TERM);
    return [error.status, error.response.code];
  };

  beforeEach(() => {
    jest.clearAllMocks();
    resolveTicketParties.mockImplementation(async (references: object[]) =>
      references.map((reference) => ({ ...reference, state: 'AVAILABLE' })),
    );
    candidates.mockResolvedValue([]);
    getManyAndCount.mockResolvedValue([[], 0]);
    qb = { getManyAndCount, getRawMany: candidates };
    for (const method of [
      'clone',
      'select',
      'addSelect',
      'distinct',
      'limit',
      'where',
      'andWhere',
      'orderBy',
      'addOrderBy',
      'skip',
      'take',
      'setParameters',
    ]) {
      qb[method] = jest.fn(() => qb);
    }
    (qb as unknown as { alias: string }).alias = 'task';
    jest
      .mocked(runInTenantSchema)
      .mockImplementation(async (_ds, _schema, fn) =>
        fn({ query, manager: { createQueryBuilder: () => qb } } as never),
      );
  });

  it('fija el corte por tiempo antes de consultar y responde sin el texto', async () => {
    const result = await buildService().search({ search: TERM }, actor, 'ALL');

    expect(query).toHaveBeenCalledWith('SET LOCAL statement_timeout = 3000');
    expect(query.mock.invocationCallOrder[0]!).toBeLessThan(
      candidates.mock.invocationCallOrder[0]!,
    );
    expect(Object.keys(result)).toEqual(['data', 'total', 'page', 'limit', 'meta']);
    expect(JSON.stringify(result)).not.toContain(TERM);
  });

  it('un texto de solo tildes sueltas se rechaza sin consultar', async () => {
    await expect(
      buildService().search({ search: '\u0301\u0301' }, actor, 'ALL'),
    ).rejects.toMatchObject({ name: 'ZodError' });
    expect(runInTenantSchema).not.toHaveBeenCalled();
  });

  it('el listado sin texto no fija el corte ni consulta titulares', async () => {
    await buildService().list({}, actor, 'ALL');

    expect(query).not.toHaveBeenCalled();
    expect(candidates).not.toHaveBeenCalled();
  });

  it.each([
    ['el CRM falla', () => resolveTicketParties.mockRejectedValue(new Error(TERM))],
    ['el CRM responde de menos', () => resolveTicketParties.mockResolvedValue([])],
  ])('503 sin resultados cuando %s', async (_case, arrange) => {
    candidates.mockResolvedValue(recipients(1));
    arrange();

    await expect(failure()).resolves.toEqual([503, 'TASK_SEARCH_HOLDER_CHECK_UNAVAILABLE']);
    expect(getManyAndCount).not.toHaveBeenCalled();
  });

  it('503 sin puerto de CRM', async () => {
    candidates.mockResolvedValue(recipients(1));

    await expect(failure(buildService(null))).resolves.toEqual([
      503,
      'TASK_SEARCH_HOLDER_CHECK_UNAVAILABLE',
    ]);
  });

  it('422 al superar el tope de titulares, sin consultar el CRM', async () => {
    candidates.mockResolvedValueOnce(recipients(TASK_SEARCH_MAX_TITULARS + 1));

    await expect(failure()).resolves.toEqual([422, 'TASK_SEARCH_TOO_BROAD']);
    expect(resolveTicketParties).not.toHaveBeenCalled();
    expect(getManyAndCount).not.toHaveBeenCalled();
  });

  it('en el tope justo sí busca', async () => {
    candidates.mockResolvedValueOnce(recipients(TASK_SEARCH_MAX_TITULARS));

    await buildService().search({ search: TERM }, actor, 'ALL');

    expect(getManyAndCount).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['57014', 503, 'TASK_SEARCH_TIMEOUT'],
    ['22021', 500, 'TASK_SEARCH_FAILED'],
  ])('un fallo de la base (%s) sale con código y sin el texto', async (code, status, expected) => {
    getManyAndCount.mockRejectedValue(
      Object.assign(new Error(TERM), { parameters: [TERM], driverError: { code } }),
    );

    await expect(failure()).resolves.toEqual([status, expected]);
  });

  it.each([
    ['con driverError', { driverError: { code: '57014' } }],
    ['sin driverError', { code: '57014' }],
  ])('el corte por tiempo se reconoce %s', async (_case, shape) => {
    getManyAndCount.mockRejectedValue(Object.assign(new Error('x'), shape));

    await expect(failure()).resolves.toEqual([503, 'TASK_SEARCH_TIMEOUT']);
  });

  it.each([
    ['el mensaje', new Error(`syntax error near "${TERM}"`)],
    ['los parámetros', Object.assign(new Error('x'), { parameters: [`%${TERM}%`] })],
    [
      'el error del driver',
      Object.assign(new Error('x'), {
        query: TERM,
        driverError: { code: '22021', detail: TERM, message: TERM },
      }),
    ],
  ])('el log no repite el texto cuando viene en %s', async (_case, error) => {
    getManyAndCount.mockRejectedValue(error);

    await expect(failure()).resolves.toEqual([500, 'TASK_SEARCH_FAILED']);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.mock.calls)).not.toContain(TERM);
  });
});
