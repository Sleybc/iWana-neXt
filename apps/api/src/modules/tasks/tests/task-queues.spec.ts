import { TASK_DUE_FILTERS } from '@iwana/shared';
import {
  buildTaskDuePredicate,
  buildTaskQueuePredicate,
  type TaskQueueContext,
} from '../services/task-queues';

const context: TaskQueueContext = {
  actorSub: 'actor-1',
  timezone: 'America/Bogota',
  now: new Date('2026-11-20T04:45:00.000Z'),
};

describe('predicados de colas de tareas (spec 2027-01-01 §3)', () => {
  it('OVERDUE y DUE_TODAY son el mismo predicado como cola y como filtro de vencimiento', () => {
    expect(buildTaskQueuePredicate('OVERDUE', context)).toEqual(
      buildTaskDuePredicate('OVERDUE', context),
    );
    expect(buildTaskQueuePredicate('DUE_TODAY', context)).toEqual(
      buildTaskDuePredicate('TODAY', context),
    );
  });

  it('C1-1: MINE exige responsable usuario y el sub del token', () => {
    const predicate = buildTaskQueuePredicate('MINE', context);
    expect(predicate.sql).toContain('task.responsible_type = :queueResponsibleType');
    expect(predicate.sql).toContain('task.responsible_ref_id = :queueActorSub');
    expect(predicate.sql).toContain('task.status NOT IN');
    expect(predicate.params).toMatchObject({
      queueResponsibleType: 'USER',
      queueActorSub: 'actor-1',
    });
  });

  it('C5-1: ni la zona ni el instante ni el usuario se interpolan en el SQL', () => {
    const predicates = [
      ...TASK_DUE_FILTERS.map((due) => buildTaskDuePredicate(due, context)),
      ...(['ACTIVE', 'MINE', 'OVERDUE', 'DUE_TODAY', 'BLOCKED'] as const).map((queue) =>
        buildTaskQueuePredicate(queue, context),
      ),
    ];
    for (const { sql } of predicates) {
      expect(sql).not.toMatch(/America|2026|actor-1/u);
    }
  });

  it('un predicado con fecha sin zona falla; NONE no la necesita', () => {
    const withoutZone = { ...context, timezone: undefined };
    for (const due of ['OVERDUE', 'TODAY', 'NEXT_7_DAYS'] as const) {
      expect(() => buildTaskDuePredicate(due, withoutZone)).toThrow('zona de la empresa');
    }
    expect(buildTaskDuePredicate('NONE', withoutZone)).toEqual({
      sql: '(task.due_at IS NULL)',
      params: {},
    });
  });
});
