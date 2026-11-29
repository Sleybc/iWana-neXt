import {
  activityTypeKey,
  jobLinkEntries,
  mergedActivity,
  ticketHistoryEntries,
} from './uisp-promotion-mapping';
import { referencedUserNumbers, ticketAttribution } from './uisp-user-attribution';
import { STAGED_ENTITIES_WITH_UISP_USERS, stagedUispUserRefs } from './uisp-staged-user-refs';

/**
 * Actividad del ticket leída por API (ola D, anexo ola 0 §9): tipos snake_case y camelCase,
 * unión con la actividad del ZIP sin duplicar, y los datos del futuro `WORK_ORDER_LINKED`.
 */
const T1 = '2026-03-10T15:00:00-05:00';
const T2 = '2026-03-10T16:00:00-05:00';
const T3 = '2026-03-10T17:00:00-05:00';

const zipComment = {
  id: 'c1',
  createdAt: '2026-03-10T14:00:00-05:00',
  userId: 7,
  type: 'comment',
  comment: { body: 'Texto del comentario' },
  statusChange: null,
  assignment: null,
  jobAssignment: null,
};
const statusChange = {
  id: 'a1',
  createdAt: T1,
  userId: 8,
  type: 'status_change',
  statusChange: { previousStatus: 0, status: 3 },
};
const assignment = {
  id: 'a2',
  createdAt: T2,
  userId: 7,
  type: 'assignment',
  assignment: { assignedUserId: 9, type: 'add' },
};
const jobLink = {
  id: 'a3',
  createdAt: T3,
  userId: 12,
  type: 'assignment_job',
  jobAssignment: { assignedJobId: '71', type: 'add' },
};

describe('activityTypeKey', () => {
  it.each([
    ['status_change', 'status_change'],
    ['statusChange', 'status_change'],
    ['assignment_job', 'assignment_job'],
    ['assignmentJob', 'assignment_job'],
    ['COMMENT', 'comment'],
    [null, null],
    [7, null],
    ['', null],
  ])('%p → %p', (input, expected) => {
    expect(activityTypeKey(input)).toBe(expected);
  });
});

describe('mergedActivity', () => {
  it('une la del ZIP y la de la API sin repetir por id', () => {
    const merged = mergedActivity({ activity: [zipComment, statusChange] }, [
      statusChange,
      jobLink,
    ]);
    expect(merged.map((entry) => entry?.['id'])).toEqual(['c1', 'a1', 'a3']);
  });

  it('sin id deduplica por fecha, tipo y usuario', () => {
    const bare = { createdAt: T1, userId: 8, type: 'status_change', statusChange: { status: 3 } };
    const merged = mergedActivity({ activity: [bare] }, [{ ...bare }, { ...bare, userId: 9 }]);
    expect(merged).toHaveLength(2);
  });

  it('si la entrada del ZIP trae el cambio nulo, toma el de la API', () => {
    const zip = { ...statusChange, statusChange: null };
    const [merged] = mergedActivity({ activity: [zip] }, [statusChange]);
    expect(merged?.['statusChange']).toEqual({ previousStatus: 0, status: 3 });
  });

  it('tolera actividad ausente o malformada', () => {
    expect(mergedActivity(null, undefined)).toEqual([]);
    expect(mergedActivity({ activity: 'x' }, 'y')).toEqual([]);
    expect(mergedActivity({ activity: [null, 3] }, [null])).toEqual([]);
  });
});

describe('ticketHistoryEntries con actividad de la API', () => {
  it('sin API es idéntico al historial del ZIP', () => {
    const raw = { activity: [zipComment, statusChange] };
    expect(ticketHistoryEntries(raw, undefined)).toEqual(ticketHistoryEntries(raw));
  });

  it('suma cambios de estado y reasignaciones de la API en orden cronológico', () => {
    const history = ticketHistoryEntries({ activity: [zipComment] }, [assignment, statusChange]);
    expect(history).toEqual([
      {
        kind: 'STATUS',
        type: 'CLOSED',
        occurredAt: '2026-03-10T20:00:00.000Z',
        userId: 8,
        from: null,
        to: 'CLOSED',
      },
      {
        kind: 'ASSIGNMENT',
        type: 'ASSIGNED',
        occurredAt: '2026-03-10T21:00:00.000Z',
        userId: 7,
        previousAssignee: undefined,
        assignee: 9,
      },
    ]);
  });

  it('una asignación de tipo distinto de add no se toma como asignación', () => {
    const removed = { ...assignment, assignment: { assignedUserId: 9, type: 'remove' } };
    expect(ticketHistoryEntries({ activity: [] }, [removed])).toEqual([]);
  });

  it('decisión de ejecución: un retiro no emite evento pero limpia al asignado previo (add → remove → add)', () => {
    const at = (hour: number) => `2026-03-10T${String(hour).padStart(2, '0')}:00:00-05:00`;
    const entry = (hour: number, assignedUserId: number, type?: string) => ({
      id: `e${hour}`,
      createdAt: at(hour),
      userId: 1,
      type: 'assignment',
      assignment: { assignedUserId, ...(type === undefined ? {} : { type }) },
    });
    const history = ticketHistoryEntries({ activity: [] }, [
      entry(10, 11, 'add'),
      entry(11, 11, 'remove'),
      entry(12, 12, 'add'),
    ]);
    expect(history.map((item) => item.type)).toEqual(['ASSIGNED', 'ASSIGNED']);
    expect(history[1]).toMatchObject({ previousAssignee: undefined, assignee: 12 });
    // Cualquier texto distinto de `add` se trata como retiro.
    const other = ticketHistoryEntries({ activity: [] }, [
      entry(10, 11, 'add'),
      entry(11, 11, 'unassign'),
      entry(12, 12, 'add'),
    ]);
    expect(other.map((item) => item.type)).toEqual(['ASSIGNED', 'ASSIGNED']);
  });

  it('un retiro sin asignación previa tampoco emite nada y el add siguiente es ASSIGNED', () => {
    const base = { userId: 1, type: 'assignment' };
    const history = ticketHistoryEntries({ activity: [] }, [
      {
        ...base,
        id: 'r',
        createdAt: '2026-03-10T10:00:00-05:00',
        assignment: { assignedUserId: 5, type: 'remove' },
      },
      {
        ...base,
        id: 'a',
        createdAt: '2026-03-10T11:00:00-05:00',
        assignment: { assignedUserId: 6, type: 'add' },
      },
    ]);
    expect(history.map((item) => item.type)).toEqual(['ASSIGNED']);
  });

  it('las entradas del ZIP sin type se comportan como antes de la ola D (add implícito)', () => {
    const zip = [11, 12].map((assignedUserId, index) => ({
      id: index,
      userId: 1,
      createdAt: `2026-03-10T1${index}:00:00-05:00`,
      assignment: { assignedUserId },
    }));
    const history = ticketHistoryEntries({ activity: zip });
    expect(history.map((item) => item.type)).toEqual(['ASSIGNED', 'REASSIGNED']);
    expect(history[1]).toMatchObject({ previousAssignee: 11, assignee: 12 });
  });

  it('un jobAssignment no produce evento de estado ni de asignación', () => {
    expect(ticketHistoryEntries({ activity: [] }, [jobLink])).toEqual([]);
  });
});

describe('jobLinkEntries', () => {
  it('da fecha, autor y tarea de cada assignment_job, de la API y del ZIP, ordenados', () => {
    const earlier = {
      id: 'z9',
      createdAt: T1,
      userId: 3,
      type: 'assignmentJob',
      jobAssignment: { assignedJobId: 72, type: 'add' },
    };
    expect(
      jobLinkEntries({
        raw: { activity: [earlier, zipComment] },
        derived: { apiActivity: [jobLink] },
      }),
    ).toEqual([
      { occurredAt: '2026-03-10T20:00:00.000Z', userId: 3, jobId: '72' },
      { occurredAt: '2026-03-10T22:00:00.000Z', userId: 12, jobId: '71' },
    ]);
  });

  it('se queda con la primera vinculación de cada tarea y descarta lo no válido', () => {
    const again = { ...jobLink, id: 'a9', createdAt: '2026-03-11T00:00:00-05:00' };
    const removed = { ...jobLink, id: 'a8', jobAssignment: { assignedJobId: '5', type: 'remove' } };
    const badId = { ...jobLink, id: 'a7', jobAssignment: { assignedJobId: '../x', type: 'add' } };
    const noDate = { ...jobLink, id: 'a6', createdAt: null };
    const wrongType = {
      ...jobLink,
      id: 'a5',
      type: 'comment',
      jobAssignment: { assignedJobId: '6' },
    };
    expect(
      jobLinkEntries({
        raw: null,
        derived: { apiActivity: [again, jobLink, removed, badId, noDate, wrongType] },
      }),
    ).toEqual([{ occurredAt: '2026-03-10T22:00:00.000Z', userId: 12, jobId: '71' }]);
  });

  it('una carga sin actividad da una lista vacía', () => {
    expect(jobLinkEntries(null)).toEqual([]);
    expect(jobLinkEntries({ raw: {}, derived: {} })).toEqual([]);
  });
});

describe('atribución con actividad de la API', () => {
  const resolve = (number: string) => ({ '7': 'u-7', '8': 'u-8', '9': 'u-9' })[number] ?? null;

  it('el historial resuelve actor y asignado de las entradas de la API', () => {
    const attribution = ticketAttribution({ activity: [zipComment] }, resolve, [
      statusChange,
      assignment,
    ]);
    expect(attribution.history.map((event) => [event.type, event.actorUserId])).toEqual([
      ['CLOSED', 'u-8'],
      ['ASSIGNED', 'u-7'],
    ]);
    expect(attribution.history[1]?.payload).toEqual({ assignedUserId: 'u-9' });
  });

  it('referencedUserNumbers suma autores, asignados y el autor de la vinculación de tarea', () => {
    expect(
      referencedUserNumbers('TICKET', { activity: [zipComment] }, [
        statusChange,
        assignment,
        jobLink,
      ]).sort(),
    ).toEqual(['12', '7', '8', '9']);
  });

  it('referencedUserNumbers de una TAREA es su técnico', () => {
    expect(referencedUserNumbers('TAREA', { assignedUserId: 7 })).toEqual(['7']);
    expect(referencedUserNumbers('TAREA', { assignedUserId: null })).toEqual([]);
  });
});

describe('stagedUispUserRefs con la ola D', () => {
  it('TAREA entra a las entidades con usuarios de UISP', () => {
    expect([...STAGED_ENTITIES_WITH_UISP_USERS]).toEqual(['TICKET', 'PAGO', 'TAREA']);
  });

  it('el técnico de la tarea es una referencia', () => {
    expect([...stagedUispUserRefs('TAREA', { raw: { assignedUserId: 7 } })]).toEqual([7]);
  });

  it('el ticket suma autores y asignados de su actividad por API', () => {
    const refs = stagedUispUserRefs('TICKET', {
      raw: { assignedUserId: 1, activity: [{ userId: 2 }] },
      derived: { apiActivity: [statusChange, assignment, jobLink] },
    });
    expect([...refs].sort((a, b) => a - b)).toEqual([1, 2, 7, 8, 9, 12]);
  });

  it('una actividad por API malformada se ignora', () => {
    expect(stagedUispUserRefs('TICKET', { raw: {}, derived: { apiActivity: 'x' } }).size).toBe(0);
    expect(
      stagedUispUserRefs('TICKET', { raw: {}, derived: { apiActivity: [null, 4] } }).size,
    ).toBe(0);
  });
});
