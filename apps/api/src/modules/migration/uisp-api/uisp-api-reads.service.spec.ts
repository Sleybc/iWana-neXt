import { Logger } from '@nestjs/common';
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
} from '../test/fake-uisp-server';
import { UispApiClient } from './uisp-api.client';
import { UispApiReadsService } from './uisp-api-reads.service';
import { UISP_READS_TIME_BUDGET_MS } from './uisp-client-reads';

const SCOPE = { tenantId: '00000000-0000-4000-8000-0000000000a1', schemaName: 'tenant_demo' };

describe('UispApiReadsService (ola D)', () => {
  let server: FakeUispServer;
  const logs: string[] = [];

  beforeAll(async () => {
    server = await startFakeUisp();
  });
  afterAll(async () => {
    await server.close();
  });
  beforeEach(() => {
    server.routes.clear();
    server.requests.length = 0;
    logs.length = 0;
    const capture = (message: unknown) => void logs.push(String(message));
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(capture);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(capture);
  });
  afterEach(() => jest.restoreAllMocks());

  const client = () =>
    new UispApiClient({
      timeoutMs: 2_000,
      retries: 0,
      retryDelayMs: 1,
      allowedPrivateHosts: ['127.0.0.1'],
    });
  const connections = () => ({
    load: jest.fn().mockResolvedValue({
      id: 'c1',
      connection: {
        baseUrl: server.baseUrl,
        appKey: FAKE_UISP_APP_KEY,
        trustedCertificateSha256: server.sha256,
      },
    }),
  });

  it('con conexión lee tareas y actividad por id, solo con GET, sin filtrar texto libre', async () => {
    server.routes.set(FAKE_UISP_JOB_PATH(71), { status: 200, body: fakeUispJob(71) });
    server.routes.set(FAKE_UISP_TICKET_PATH(1), {
      status: 200,
      body: fakeUispTicket(1, [
        fakeUispActivity('comment', 'c1'),
        fakeUispActivity('assignment_job', 'a1'),
      ]),
    });
    const service = new UispApiReadsService(connections() as never, client());
    const reads = await service.load(SCOPE, { ticketIds: ['1'], jobIds: ['71', '72'] });
    expect(reads).not.toBeNull();
    expect([...reads!.jobs.keys()]).toEqual(['71']);
    expect(reads!.activity.get('1')).toHaveLength(1);
    expect(reads!.truncated).toBe(0);
    expect(server.requests.every((request) => request.method === 'GET')).toBe(true);
    expect(JSON.stringify([...reads!.jobs, ...reads!.activity])).not.toContain(
      FAKE_UISP_FREE_TEXT_MARKER,
    );
    expect(logs.join('\n')).not.toContain(FAKE_UISP_FREE_TEXT_MARKER);
  });

  it('sin conexión guardada devuelve null y no llama a UISP', async () => {
    const getJson = jest.fn();
    const service = new UispApiReadsService(
      { load: jest.fn().mockResolvedValue(null) } as never,
      { getJson } as never,
    );
    await expect(service.load(SCOPE, { ticketIds: ['1'], jobIds: ['2'] })).resolves.toBeNull();
    expect(getJson).not.toHaveBeenCalled();
  });

  it('si leer la conexión falla, devuelve null sin romper la simulación y sin filtrar valores', async () => {
    const service = new UispApiReadsService(
      { load: jest.fn().mockRejectedValue(new Error(FAKE_UISP_FREE_TEXT_MARKER)) } as never,
      { getJson: jest.fn() } as never,
    );
    await expect(service.load(SCOPE, { ticketIds: [], jobIds: [] })).resolves.toBeNull();
  });

  it('aplica el tope de 500 tareas y 500 tickets y suma lo no leído a truncated', async () => {
    const getJson = jest.fn().mockImplementation((_connection: unknown, path: string) => {
      const id = Number(path.slice(path.lastIndexOf('/') + 1));
      return Promise.resolve(
        path.includes('/scheduling/jobs/') ? fakeUispJob(id) : fakeUispTicket(id),
      );
    });
    const service = new UispApiReadsService(connections() as never, { getJson } as never);
    const ids = (count: number) => Array.from({ length: count }, (_, index) => String(index + 1));
    const reads = await service.load(SCOPE, { ticketIds: ids(503), jobIds: ids(502) });
    expect(reads!.jobs.size).toBe(500);
    expect(reads!.activity.size).toBe(500);
    expect(reads!.truncated).toBe(2 + 3);
    expect(getJson).toHaveBeenCalledTimes(1_000);
  });

  it('el registro de la lectura trae solo conteos', async () => {
    server.routes.set(FAKE_UISP_JOB_PATH(71), { status: 404 });
    const service = new UispApiReadsService(connections() as never, client());
    await service.load(SCOPE, { ticketIds: [], jobIds: ['71', '../x'] });
    const summary = logs.filter((line) => line.includes('tareas'));
    expect(summary.length).toBeGreaterThan(0);
    for (const line of summary) expect(line).not.toMatch(/\.\.\/x|71/u);
  });
  it('el presupuesto de tiempo es uno solo para tareas y tickets del lote (M-1)', async () => {
    let now = 0;
    const getJson = jest.fn().mockImplementation((_connection: unknown, path: string) => {
      now += 300;
      const id = Number(path.slice(path.lastIndexOf('/') + 1));
      return Promise.resolve(
        path.includes('/scheduling/jobs/') ? fakeUispJob(id) : fakeUispTicket(id),
      );
    });
    const service = new UispApiReadsService(connections() as never, { getJson } as never, {
      timeBudgetMs: 1_000,
      now: () => now,
    });
    const reads = await service.load(SCOPE, { ticketIds: ['1', '2'], jobIds: ['71', '72'] });
    // 4 ids a 300 ms: tras 4 lecturas (1200 ms) se pasó, pero el corte se evalúa antes de cada id.
    expect(getJson).toHaveBeenCalledTimes(4);
    expect(reads!.jobs.size + reads!.activity.size).toBe(4);
    expect(reads!.truncated).toBe(0);

    now = 0;
    getJson.mockClear();
    const slow = new UispApiReadsService(connections() as never, { getJson } as never, {
      timeBudgetMs: 700,
      now: () => now,
    });
    const cut = await slow.load(SCOPE, { ticketIds: ['1', '2'], jobIds: ['71', '72'] });
    // 700 ms: 3 lecturas (900 ms); la cuarta (un ticket) ya no se pide y queda truncada.
    expect(getJson).toHaveBeenCalledTimes(3);
    expect(cut!.truncated).toBe(1);
  });

  it('por defecto el presupuesto es el de la constante exportada', () => {
    expect(UISP_READS_TIME_BUDGET_MS).toBe(600_000);
  });
});
