// Historial único de la tarea (spec 2027-01-01 §6.3): línea de tiempo y reasignaciones, sin
// repetir la reasignación, que registran las dos fuentes.
import { TaskStatus, TaskTimelineEventType } from '@iwana/shared';
import type {
  OperationalTaskAssignmentHistoryRecord,
  OperationalTaskTimelineEvent,
} from '@/lib/api-client';
import { getTaskStatusLabel, TASK_TIMELINE_EVENT_LABELS } from './operations-labels';

/** Ambos registros se escriben en la misma transacción; el margen cubre relojes distintos. */
const SAME_REASSIGNMENT_MS = 5_000;

export interface TaskHistoryEntry {
  id: string;
  type: TaskTimelineEventType;
  title: string;
  reason: string | null;
  at: string;
}

const STATUS_VALUES = new Set<string>(Object.values(TaskStatus));

function titleOf(event: OperationalTaskTimelineEvent): string {
  const label = TASK_TIMELINE_EVENT_LABELS[event.eventType] ?? 'Cambio en la tarea';
  const to = event.payload?.['to'];
  return event.eventType === TaskTimelineEventType.STATUS_CHANGED &&
    typeof to === 'string' &&
    STATUS_VALUES.has(to)
    ? `${label}: ${getTaskStatusLabel(to as TaskStatus)}`
    : label;
}

export function buildTaskHistory(
  events: OperationalTaskTimelineEvent[],
  assignments: OperationalTaskAssignmentHistoryRecord[],
): TaskHistoryEntry[] {
  const unmatched = new Set(assignments);
  const entries: TaskHistoryEntry[] = events.map((event) => {
    let reason: string | null = null;
    if (event.eventType === TaskTimelineEventType.REASSIGNED) {
      const record = [...unmatched].find(
        (candidate) =>
          candidate.newResponsibleRefId === event.payload?.['newResponsibleRefId'] &&
          Math.abs(Date.parse(candidate.createdAt) - Date.parse(event.occurredAt)) <=
            SAME_REASSIGNMENT_MS,
      );
      if (record) {
        unmatched.delete(record);
        reason = record.reason;
      }
    }
    return {
      id: event.id,
      type: event.eventType,
      title: titleOf(event),
      reason,
      at: event.occurredAt,
    };
  });

  for (const record of unmatched) {
    entries.push({
      id: record.id,
      type: TaskTimelineEventType.REASSIGNED,
      title: TASK_TIMELINE_EVENT_LABELS[TaskTimelineEventType.REASSIGNED],
      reason: record.reason,
      at: record.createdAt,
    });
  }

  return entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
