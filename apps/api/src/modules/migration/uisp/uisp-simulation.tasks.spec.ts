import { createHmac } from 'node:crypto';
import { SYNTHETIC_METHOD_ID, buildSyntheticUispZip } from '../test/uisp-zip.fixture';
import { readZipEntries } from '../zip/safe-zip-reader';
import type { UispActivityEntry, UispApiReads, UispJobRead } from '../uisp-api/uisp-client-reads';
import { collectApiReadTargets } from './uisp-job-mapping';
import { parseUispPackage, type ParseUispResult } from './uisp-parser';
import { buildMappingIndex, simulateBatch, type SimulationContext } from './uisp-simulation';

/**
 * Tareas y actividad leídas por API dentro de la simulación pura (ola D, plan Tarea 4; anexo
 * ola 0 §9). La fixture sintética trae el ticket 90010001 con `assignedJobIds` [71, 72, 73]
 * del cliente 9001 y `jobs.json` vacío.
 */
const hmacKey = Buffer.alloc(32, 7);
const hmacOf = (value: string) => createHmac('sha256', hmacKey).update(value).digest('hex');

const MAPPINGS = buildMappingIndex([
  { kind: 'PLAN', externalValue: '501', action: 'EQUIVALE' },
  { kind: 'PLAN', externalValue: '502', action: 'EQUIVALE' },
  { kind: 'CICLO', externalValue: '5', action: 'EQUIVALE' },
  { kind: 'METODO_PAGO', externalValue: SYNTHETIC_METHOD_ID, action: 'EQUIVALE' },
  { kind: 'ETIQUETA', externalValue: '11', action: 'DESCARTAR' },
]);

function context(overrides: Partial<SimulationContext> = {}): SimulationContext {
  return {
    mappings: MAPPINGS,
    hmacOf,
    existingHmacs: new Set(),
    anonymizedExternalIds: new Set(),
    suppressedHmacs: new Set(),
    importedExternalIds: new Set(),
    ...overrides,
  };
}

async function parsed(): Promise<ParseUispResult> {
  return parseUispPackage(await readZipEntries(await buildSyntheticUispZip({})));
}

const job = (id: number, overrides: Partial<UispJobRead> = {}): UispJobRead => ({
  id: String(id),
  status: 2,
  date: '2026-03-10T14:00:00-05:00',
  duration: 90,
  assignedUserId: 7,
  clientId: 9001,
  ...overrides,
});

const statusChange: UispActivityEntry = {
  id: 'a1',
  createdAt: '2026-03-10T15:00:00-05:00',
  userId: 8,
  type: 'status_change',
  statusChange: { previousStatus: 0, status: 1 },
};
const jobLink: UispActivityEntry = {
  id: 'a2',
  createdAt: '2026-03-10T15:30:00-05:00',
  userId: 9,
  type: 'assignment_job',
  jobAssignment: { assignedJobId: '71', type: 'add' },
};

function reads(overrides: Partial<UispApiReads> = {}): UispApiReads {
  return {
    jobs: new Map([
      ['71', job(71)],
      ['72', job(72, { status: 1 })],
      ['73', job(73, { clientId: 9999 })],
    ]),
    activity: new Map([['90010001', [statusChange, jobLink]]]),
    truncated: 0,
    ...overrides,
  };
}

describe('simulateBatch con lecturas por API (ola D)', () => {
  it('sin lecturas el resultado es el de hoy: sin TAREA, sin apiActivity y sin conteos nuevos', async () => {
    const result = simulateBatch([await parsed()], context());
    expect(result.records.some((record) => record.entity === 'TAREA')).toBe(false);
    expect(result.counts.entidades.TAREA).toBeUndefined();
    expect(result.counts.tareasSinFuente).toBe(3);
    expect(result.counts).not.toHaveProperty('tareasImportables');
    expect(result.counts).not.toHaveProperty('tareasAbiertas');
    expect(result.counts).not.toHaveProperty('actividadImportada');
    expect(result.counts.observaciones).toEqual({
      TAREAS_SIN_FUENTE: 1,
      ESTRATO_PENDIENTE_EVIDENCIA: 1,
      FACTURA_SIN_PDF: 1,
    });
    const ticket = result.records.find((record) => record.externalId === 'uisp:ticket:90010001');
    expect(ticket?.payload['derived']).toEqual({
      clientExternalId: 'uisp:client:9001',
      tasksWithoutSource: 3,
    });
  });

  it('cerrada válida, abierta omitida y tarea de otro cliente rechazada', async () => {
    const result = simulateBatch([await parsed()], context({ apiReads: reads() }));
    const tasks = result.records.filter((record) => record.entity === 'TAREA');
    expect(tasks.map((record) => [record.externalId, record.status, record.reason])).toEqual([
      ['uisp:job:71', 'VALIDO', null],
      ['uisp:job:72', 'RECHAZADO', 'TAREA_ABIERTA_EN_UISP'],
      ['uisp:job:73', 'RECHAZADO', 'DATOS_INVALIDOS'],
    ]);
    expect(result.counts.entidades.TAREA).toEqual({ leidos: 2, validos: 1, rechazados: 1 });
    expect(result.rejections.TAREA).toEqual({ DATOS_INVALIDOS: 1 });
    expect(result.counts).toMatchObject({
      tareasImportables: 1,
      tareasAbiertas: 1,
      tareasSinFuente: 0,
      actividadImportada: 2,
    });
    expect(result.counts.observaciones).toMatchObject({ TAREAS_ABIERTAS_EN_UISP: 1 });
    expect(result.counts.observaciones).not.toHaveProperty('TAREAS_SIN_FUENTE');
    expect(result.counts.observaciones).not.toHaveProperty('LECTURA_API_TRUNCADA');
  });

  it('la carga de la tarea cerrada lleva solo identificadores, estado y fechas', async () => {
    const result = simulateBatch([await parsed()], context({ apiReads: reads() }));
    const closed = result.records.find((record) => record.externalId === 'uisp:job:71')!;
    expect(closed.payload['derived']).toEqual({
      jobId: '71',
      ticketExternalId: 'uisp:ticket:90010001',
      clientExternalId: 'uisp:client:9001',
      status: 2,
      closed: true,
      startedAt: '2026-03-10T19:00:00.000Z',
      closedAt: '2026-03-10T20:30:00.000Z',
      assignedUserId: '7',
    });
    expect(closed.payload['raw']).toEqual(job(71));
    expect(closed.payload['source']).toEqual({ fileIndex: 0 });
  });

  it('la actividad de la API va dentro de la carga del TICKET', async () => {
    const result = simulateBatch([await parsed()], context({ apiReads: reads() }));
    const ticket = result.records.find((record) => record.externalId === 'uisp:ticket:90010001')!;
    expect(ticket.payload['derived']).toEqual({
      clientExternalId: 'uisp:client:9001',
      tasksWithoutSource: 0,
      apiActivity: [statusChange, jobLink],
    });
    const other = result.records.find((record) => record.externalId === 'uisp:ticket:90010002')!;
    expect(other.payload['derived']).not.toHaveProperty('apiActivity');
  });

  it('lo no leído (fallido o por el tope) cuenta como sin fuente y el tope se observa', async () => {
    const result = simulateBatch(
      [await parsed()],
      context({ apiReads: reads({ jobs: new Map([['71', job(71)]]), truncated: 2 }) }),
    );
    expect(result.counts.tareasSinFuente).toBe(2);
    expect(result.counts.observaciones).toMatchObject({
      TAREAS_SIN_FUENTE: 1,
      LECTURA_API_TRUNCADA: 2,
    });
    expect(result.counts).toMatchObject({ tareasImportables: 1, tareasAbiertas: 0 });
  });

  it('una tarea que ya viaja en jobs.json no se lee ni se cuenta como sin fuente', async () => {
    const pkg = await parsed();
    if (!pkg.ok) throw new Error('paquete inválido');
    pkg.value.jobIds.add('71');
    const result = simulateBatch(
      [pkg],
      context({
        apiReads: reads({
          jobs: new Map([
            ['72', job(72)],
            ['73', job(73)],
          ]),
        }),
      }),
    );
    expect(result.records.filter((r) => r.entity === 'TAREA').map((r) => r.externalId)).toEqual([
      'uisp:job:72',
      'uisp:job:73',
    ]);
    expect(result.counts.tareasSinFuente).toBe(0);
  });

  it('cerrada sin fecha utilizable se rechaza como datos inválidos', async () => {
    const result = simulateBatch(
      [await parsed()],
      context({ apiReads: reads({ jobs: new Map([['71', job(71, { date: null })]]) }) }),
    );
    const task = result.records.find((record) => record.externalId === 'uisp:job:71')!;
    expect([task.status, task.reason]).toEqual(['RECHAZADO', 'DATOS_INVALIDOS']);
    expect(result.counts.tareasImportables).toBe(0);
  });

  it('cerrada sin duración usa la fecha de inicio como cierre; sin cliente en UISP, se acepta', async () => {
    const result = simulateBatch(
      [await parsed()],
      context({
        apiReads: reads({
          jobs: new Map([['71', job(71, { duration: null, clientId: null })]]),
        }),
      }),
    );
    const task = result.records.find((record) => record.externalId === 'uisp:job:71')!;
    expect(task.status).toBe('VALIDO');
    expect(task.payload['derived']).toMatchObject({
      startedAt: '2026-03-10T19:00:00.000Z',
      closedAt: '2026-03-10T19:00:00.000Z',
    });
  });

  it('cuenta aparte las tareas aceptadas sin clientId (abierta o cerrada), no las de otro cliente', async () => {
    const result = simulateBatch(
      [await parsed()],
      context({
        apiReads: reads({
          jobs: new Map([
            ['71', job(71, { clientId: null })],
            ['72', job(72, { status: 1, clientId: null })],
            ['73', job(73, { clientId: 9999 })],
          ]),
        }),
      }),
    );
    // La cerrada (71) y la abierta (72) sin cliente; la de otro cliente (73) se rechaza y no cuenta.
    expect(result.counts.observaciones['TAREAS_SIN_CLIENTE_EN_UISP']).toBe(2);
  });

  it('sin tareas sin cliente la observación no aparece', async () => {
    const result = simulateBatch([await parsed()], context({ apiReads: reads() }));
    expect(result.counts.observaciones['TAREAS_SIN_CLIENTE_EN_UISP']).toBeUndefined();
  });

  it('si el titular se rechaza, sus tareas siguen su suerte y no cuentan como abiertas', async () => {
    const result = simulateBatch(
      [await parsed()],
      context({ apiReads: reads(), mappings: new Map() }),
    );
    const tasks = result.records.filter((record) => record.entity === 'TAREA');
    expect(tasks.map((record) => record.reason)).toEqual([
      'DEPENDE_DE_TITULAR_RECHAZADO',
      'DEPENDE_DE_TITULAR_RECHAZADO',
      'DEPENDE_DE_TITULAR_RECHAZADO',
    ]);
    expect(result.counts.tareasAbiertas).toBe(0);
    expect(result.counts.actividadImportada).toBe(0);
  });

  it('la misma tarea en dos tickets solo se importa una vez', async () => {
    const pkg = await parsed();
    if (!pkg.ok) throw new Error('paquete inválido');
    pkg.value.tickets[1]!.record!.assignedJobIds = ['71'];
    const result = simulateBatch([pkg], context({ apiReads: reads() }));
    expect(result.rejections.TAREA).toMatchObject({ EXTERNAL_ID_DUPLICADO: 1 });
    expect(result.records.filter((r) => r.externalId === 'uisp:job:71')).toHaveLength(1);
  });
});

describe('collectApiReadTargets', () => {
  it('reúne los tickets del ZIP y las tareas que no vienen en jobs.json, sin repetir', async () => {
    const pkg = await parsed();
    if (!pkg.ok) throw new Error('paquete inválido');
    pkg.value.jobIds.add('72');
    expect(collectApiReadTargets([pkg, { ok: false, reason: 'CLIENTE_AUSENTE' }, pkg])).toEqual({
      ticketIds: ['90010001', '90010002'],
      jobIds: ['71', '73'],
    });
  });
});
