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
import { UispApiClient, UispApiError } from './uisp-api.client';
import {
  MAX_JOBS_READ_PER_BATCH,
  MAX_TICKETS_ACTIVITY_READ_PER_BATCH,
  normalizeActivityEntry,
  normalizeJob,
  readJobsById,
  readTicketActivity,
} from './uisp-client-reads';

/**
 * Lectura por id de tareas y actividad de tickets (ola D, ADR-110 v1.5 D18; plan Tarea 3)
 * contra el UISP falso: solo `GET`, ids validados antes de armar la ruta, tope por lote,
 * errores por id sin abortar y ningún texto libre en el resultado.
 */
describe('uisp-client-reads', () => {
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
  const connection = () => ({
    baseUrl: server.baseUrl,
    appKey: FAKE_UISP_APP_KEY,
    trustedCertificateSha256: server.sha256,
  });

  it('constantes de tope por lote (E5)', () => {
    expect(MAX_JOBS_READ_PER_BATCH).toBe(500);
    expect(MAX_TICKETS_ACTIVITY_READ_PER_BATCH).toBe(500);
  });

  describe('readJobsById', () => {
    it('lee cada tarea por id y copia solo los seis campos permitidos', async () => {
      server.routes.set(FAKE_UISP_JOB_PATH(501), { status: 200, body: fakeUispJob(501) });
      server.routes.set(FAKE_UISP_JOB_PATH(502), {
        status: 200,
        body: fakeUispJob(502, { status: 1, clientId: null, assignedUserId: 9 }),
      });
      const result = await readJobsById(client(), connection(), ['501', '502'], { max: 500 });
      expect([...result.jobs.keys()]).toEqual(['501', '502']);
      expect(result.jobs.get('501')).toEqual({
        id: '501',
        status: 2,
        date: '2026-03-10T14:00:00-05:00',
        duration: 90,
        assignedUserId: 7,
        clientId: 41,
      });
      expect(result.jobs.get('502')).toMatchObject({
        status: 1,
        clientId: null,
        assignedUserId: 9,
      });
      expect(result.failed).toEqual([]);
      expect(result.truncated).toEqual([]);
      // Nada del texto libre sembrado, ni siquiera en una cadena serializada.
      expect(JSON.stringify([...result.jobs.values()])).not.toContain(FAKE_UISP_FREE_TEXT_MARKER);
      expect(Object.keys(result.jobs.get('501')!).sort()).toEqual(
        ['assignedUserId', 'clientId', 'date', 'duration', 'id', 'status'].sort(),
      );
    });

    it('solo hace GET, por la ruta de la tarea, sin consulta', async () => {
      server.routes.set(FAKE_UISP_JOB_PATH(501), { status: 200, body: fakeUispJob(501) });
      await readJobsById(client(), connection(), ['501'], { max: 10 });
      expect(server.requests).toEqual([
        { method: 'GET', path: '/crm/api/v1.0/scheduling/jobs/501', appKey: FAKE_UISP_APP_KEY },
      ]);
    });

    it('respeta el tope: lo que excede no se pide y queda como truncado', async () => {
      for (const id of [1, 2, 3]) {
        server.routes.set(FAKE_UISP_JOB_PATH(id), { status: 200, body: fakeUispJob(id) });
      }
      const result = await readJobsById(client(), connection(), ['1', '2', '3'], { max: 2 });
      expect([...result.jobs.keys()]).toEqual(['1', '2']);
      expect(result.truncated).toEqual(['3']);
      expect(server.requests.map((request) => request.path)).toEqual([
        FAKE_UISP_JOB_PATH(1),
        FAKE_UISP_JOB_PATH(2),
      ]);
    });

    it('un 404 o un error de una tarea la deja en failed y sigue con las demás', async () => {
      server.routes.set(FAKE_UISP_JOB_PATH(1), { status: 404, body: { code: 404 } });
      server.routes.set(FAKE_UISP_JOB_PATH(2), { status: 500 });
      server.routes.set(FAKE_UISP_JOB_PATH(3), { status: 200, body: fakeUispJob(3) });
      const result = await readJobsById(client(), connection(), ['1', '2', '3'], { max: 10 });
      expect(result.failed).toEqual(['1', '2']);
      expect([...result.jobs.keys()]).toEqual(['3']);
    });

    it('un cuerpo con otro id o sin forma de tarea cuenta como fallido', async () => {
      server.routes.set(FAKE_UISP_JOB_PATH(1), { status: 200, body: fakeUispJob(99) });
      server.routes.set(FAKE_UISP_JOB_PATH(2), { status: 200, body: ['no es objeto'] });
      const result = await readJobsById(client(), connection(), ['1', '2'], { max: 10 });
      expect(result.failed).toEqual(['1', '2']);
      expect(result.jobs.size).toBe(0);
    });

    it('un id que no es numérico se descarta sin petición y cuenta como fallido', async () => {
      server.routes.set(FAKE_UISP_JOB_PATH(5), { status: 200, body: fakeUispJob(5) });
      const hostile = ['../../users/admins', '5?x=1', '1e3', '', '1234567890123456789', ' 7'];
      const result = await readJobsById(client(), connection(), [...hostile, '5'], { max: 10 });
      expect(result.failed).toEqual(hostile);
      expect([...result.jobs.keys()]).toEqual(['5']);
      expect(server.requests.map((request) => request.path)).toEqual([FAKE_UISP_JOB_PATH(5)]);
    });

    it('acepta ids numéricos, no repite ids y no pide dos veces el mismo', async () => {
      server.routes.set(FAKE_UISP_JOB_PATH(8), { status: 200, body: fakeUispJob(8) });
      const result = await readJobsById(client(), connection(), [8, '8', 8], { max: 10 });
      expect([...result.jobs.keys()]).toEqual(['8']);
      expect(server.requests).toHaveLength(1);
    });

    it('si la clave se rechaza, no insiste: el resto queda como fallido', async () => {
      server.routes.set(FAKE_UISP_JOB_PATH(1), { status: 401 });
      const result = await readJobsById(client(), connection(), ['1', '2', '3'], { max: 10 });
      expect(result.failed).toEqual(['1', '2', '3']);
      expect(server.requests).toHaveLength(1);
    });

    it('una respuesta mayor al tope de bytes se rechaza (fallido)', async () => {
      server.routes.set(FAKE_UISP_JOB_PATH(1), {
        status: 200,
        body: fakeUispJob(1, { description: 'x'.repeat(2_000) }),
      });
      const small = new UispApiClient({
        timeoutMs: 2_000,
        retries: 0,
        retryDelayMs: 1,
        maxResponseBytes: 512,
        allowedPrivateHosts: ['127.0.0.1'],
      });
      const result = await readJobsById(small, connection(), ['1'], { max: 10 });
      expect(result.failed).toEqual(['1']);
    });

    it('no registra valores de la respuesta (solo ruta y motivo)', async () => {
      server.routes.set(FAKE_UISP_JOB_PATH(1), {
        status: 404,
        body: { message: FAKE_UISP_FREE_TEXT_MARKER },
      });
      server.routes.set(FAKE_UISP_JOB_PATH(2), { status: 200, body: fakeUispJob(2) });
      await readJobsById(client(), connection(), ['1', '2'], { max: 10 });
      expect(logs.join('\n')).not.toContain(FAKE_UISP_FREE_TEXT_MARKER);
    });

    it('pasa por getJson del cliente existente (no abre otro camino)', async () => {
      const getJson = jest.fn().mockRejectedValue(new UispApiError('UNREACHABLE', 'RED', true));
      const result = await readJobsById({ getJson } as never, connection(), ['4'], { max: 10 });
      expect(getJson).toHaveBeenCalledWith(connection(), '/crm/api/v1.0/scheduling/jobs/4');
      expect(result.failed).toEqual(['4']);
    });
  });

  describe('readTicketActivity', () => {
    const activity = () => [
      fakeUispActivity('comment', 'a1'),
      fakeUispActivity('status_change', 'a2', { userId: 8 }),
      fakeUispActivity('assignment', 'a3'),
      fakeUispActivity('assignment_job', 'a4', { userId: 9 }),
    ];

    it('devuelve solo las entradas que no son comentario, sin texto libre', async () => {
      server.routes.set(FAKE_UISP_TICKET_PATH(1), {
        status: 200,
        body: fakeUispTicket(1, activity()),
      });
      const result = await readTicketActivity(client(), connection(), ['1'], { max: 500 });
      expect(result.activity.get('1')).toEqual([
        {
          id: 'a2',
          createdAt: '2026-03-10T15:00:00-05:00',
          userId: 8,
          type: 'status_change',
          statusChange: { previousStatus: 0, status: 1 },
        },
        {
          id: 'a3',
          createdAt: '2026-03-10T15:00:00-05:00',
          userId: 7,
          type: 'assignment',
          assignment: { assignedUserId: 9, type: 'add' },
        },
        {
          id: 'a4',
          createdAt: '2026-03-10T15:00:00-05:00',
          userId: 9,
          type: 'assignment_job',
          jobAssignment: { assignedJobId: '501', type: 'add' },
        },
      ]);
      expect(JSON.stringify([...result.activity.values()])).not.toContain(
        FAKE_UISP_FREE_TEXT_MARKER,
      );
      expect(server.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
        'GET /crm/api/v1.0/ticketing/tickets/1',
      ]);
    });

    it('un ticket sin actividad distinta de comentario queda con lista vacía', async () => {
      server.routes.set(FAKE_UISP_TICKET_PATH(2), {
        status: 200,
        body: fakeUispTicket(2, [fakeUispActivity('comment', 'c1')]),
      });
      const result = await readTicketActivity(client(), connection(), ['2'], { max: 5 });
      expect(result.activity.get('2')).toEqual([]);
    });

    it('respeta el tope, devuelve 404 como fallido y descarta ids hostiles sin petición', async () => {
      server.routes.set(FAKE_UISP_TICKET_PATH(1), { status: 404 });
      server.routes.set(FAKE_UISP_TICKET_PATH(2), { status: 200, body: fakeUispTicket(2) });
      server.routes.set(FAKE_UISP_TICKET_PATH(3), { status: 200, body: fakeUispTicket(3) });
      const result = await readTicketActivity(client(), connection(), ['1', '../x', '2', '3'], {
        max: 2,
      });
      expect(result.failed).toEqual(['../x', '1']);
      expect([...result.activity.keys()]).toEqual(['2']);
      expect(result.truncated).toEqual(['3']);
      expect(server.requests.map((request) => request.path)).toEqual([
        FAKE_UISP_TICKET_PATH(1),
        FAKE_UISP_TICKET_PATH(2),
      ]);
    });

    it('un cuerpo cuya actividad no es una lista cuenta como fallido', async () => {
      server.routes.set(FAKE_UISP_TICKET_PATH(1), {
        status: 200,
        body: fakeUispTicket(1, [], { activity: 'no es lista' }),
      });
      const result = await readTicketActivity(client(), connection(), ['1'], { max: 5 });
      expect(result.failed).toEqual(['1']);
    });
  });

  describe('normalización', () => {
    it('normalizeJob descarta valores con tipo inesperado en vez de copiarlos', () => {
      expect(
        normalizeJob(
          {
            id: 3,
            status: '2',
            date: 'no es fecha',
            duration: -4,
            assignedUserId: 'abc',
            clientId: '12',
          },
          '3',
        ),
      ).toEqual({
        id: '3',
        status: 2,
        date: null,
        duration: null,
        assignedUserId: null,
        clientId: 12,
      });
      expect(normalizeJob(null, '3')).toBeNull();
      expect(normalizeJob({ id: 4 }, '3')).toBeNull();
    });

    it('normalizeActivityEntry omite comentarios, ignora subobjetos nulos y recorta tipos', () => {
      expect(normalizeActivityEntry(fakeUispActivity('comment', 'c'))).toBeNull();
      expect(normalizeActivityEntry(null)).toBeNull();
      expect(
        normalizeActivityEntry({
          id: 77,
          createdAt: '2026-03-10T15:00:00Z',
          userId: null,
          type: 'tag_assignment',
          tagAssignment: { name: FAKE_UISP_FREE_TEXT_MARKER },
        }),
      ).toEqual({
        id: '77',
        createdAt: '2026-03-10T15:00:00Z',
        userId: null,
        type: 'tag_assignment',
      });
    });
  });
});
