import { TaskStatus } from '../../enums/tasks';
import {
  TASK_ASSIGNEE_TARGET_STATUSES,
  TASK_DUE_FILTERS,
  TASK_QUEUES,
  TASK_STATUS_TRANSITIONS,
  TASK_TERMINAL_STATUSES,
  TaskDueFilterSchema,
  TaskQueueSchema,
  foldTaskSearchText,
  TaskSearchTermSchema,
} from './tasks-list';
import * as shared from '../../index';

describe('tasks-list contrato (spec 2027-01-01 MOD11 bandeja de tareas §3 y §8)', () => {
  it('congela los literales de cola y de vencimiento', () => {
    expect(TASK_QUEUES).toEqual(['ACTIVE', 'MINE', 'OVERDUE', 'DUE_TODAY', 'BLOCKED', 'ALL']);
    expect(TASK_DUE_FILTERS).toEqual(['OVERDUE', 'TODAY', 'NEXT_7_DAYS', 'NONE']);
    for (const bad of ['active', 'TODAY', '', 'ALL ']) {
      expect(TaskQueueSchema.safeParse(bad).success).toBe(false);
    }
    for (const bad of ['today', 'DUE_TODAY', '']) {
      expect(TaskDueFilterSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('las transiciones conservan los valores del servicio', () => {
    const S = TaskStatus;
    expect(TASK_STATUS_TRANSITIONS).toEqual({
      [S.OPEN]: [
        S.READY,
        S.IN_PROGRESS,
        S.PENDING_INTERNAL,
        S.PENDING_EXTERNAL,
        S.BLOCKED,
        S.CANCELLED,
      ],
      [S.READY]: [S.SCHEDULED, S.IN_PROGRESS, S.BLOCKED, S.CANCELLED],
      [S.SCHEDULED]: [S.IN_PROGRESS, S.BLOCKED, S.CANCELLED],
      [S.IN_PROGRESS]: [S.PENDING_INTERNAL, S.PENDING_EXTERNAL, S.BLOCKED, S.RESOLVED, S.CANCELLED],
      [S.PENDING_INTERNAL]: [S.READY, S.IN_PROGRESS, S.BLOCKED, S.CANCELLED],
      [S.PENDING_EXTERNAL]: [S.READY, S.IN_PROGRESS, S.BLOCKED, S.CANCELLED],
      [S.BLOCKED]: [S.READY, S.IN_PROGRESS, S.CANCELLED],
      [S.RESOLVED]: [],
      [S.CANCELLED]: [],
    });
    expect(TASK_ASSIGNEE_TARGET_STATUSES).toEqual([
      S.IN_PROGRESS,
      S.PENDING_INTERNAL,
      S.PENDING_EXTERNAL,
      S.BLOCKED,
      S.RESOLVED,
    ]);
  });

  it('los estados terminales son justo los que no tienen destino', () => {
    const withoutTargets = Object.values(TaskStatus).filter(
      (status) => TASK_STATUS_TRANSITIONS[status].length === 0,
    );
    expect([...TASK_TERMINAL_STATUSES].sort()).toEqual(withoutTargets.sort());
  });

  it('se exporta desde el índice del paquete', () => {
    expect(shared.TASK_QUEUES).toBe(TASK_QUEUES);
    expect(shared.TASK_STATUS_TRANSITIONS).toBe(TASK_STATUS_TRANSITIONS);
  });
});

describe('Texto de búsqueda de tareas', () => {
  it('pliega tildes y eñe, y rechaza un texto que quedaría vacío', () => {
    expect(foldTaskSearchText('Núñez PÉREZ a_%\\')).toBe('Nunez PEREZ a_%\\');
    expect(foldTaskSearchText('Pérez'.normalize('NFD'))).toBe('Perez');
    for (const invalid of ['\u0301\u0301', 'a\u0301', 'é']) {
      expect(TaskSearchTermSchema.safeParse(invalid).success).toBe(false);
    }
    expect(TaskSearchTermSchema.parse('ñu')).toBe('ñu');
  });

  it('recorta y admite de 2 a 100 caracteres sin controles', () => {
    expect(TaskSearchTermSchema.parse('  ñu  ')).toBe('ñu');
    expect(TaskSearchTermSchema.parse('x'.repeat(100))).toHaveLength(100);
    for (const invalid of [' a ', 'x'.repeat(101), 'a\u0000b', 'a\tb']) {
      expect(TaskSearchTermSchema.safeParse(invalid).success).toBe(false);
    }
  });
});
