// Historial único de la tarea (spec 2027-01-01 §6.3): línea de tiempo y reasignaciones, sin
// repetir la reasignación, que registran las dos fuentes.
import { TaskStatus, TaskTimelineEventType } from '@iwana/shared';
import type { TaskAssignmentHistoryEntry, TaskTimelineEntry } from '@/lib/api-client';
import { getTaskStatusLabel, TASK_TIMELINE_EVENT_LABELS } from './operations-labels';

/** Ambos registros se escriben en la misma transacción; el margen cubre relojes distintos. */
const SAME_REASSIGNMENT_MS = 5_000;

export interface TaskHistoryEntry {
  id: string;
  type: TaskTimelineEventType;
  title: string;
  /** Quien hizo el cambio; `null` sin nombre: no se pinta. */
  actor: string | null;
  responsibles: { previous: string; next: string } | null;
  reason: string | null;
  blockReason: string | null;
  at: string;
}

const STATUS_VALUES = new Set<string>(Object.values(TaskStatus));

function titleOf(event: TaskTimelineEntry): string {
  const label = TASK_TIMELINE_EVENT_LABELS[event.eventType] ?? 'Cambio en la tarea';
  const to = event.payload?.['to'];
  return event.eventType === TaskTimelineEventType.STATUS_CHANGED &&
    typeof to === 'string' &&
    STATUS_VALUES.has(to)
    ? `${label}: ${getTaskStatusLabel(to as TaskStatus)}`
    : label;
}

function responsiblesOf(record: TaskAssignmentHistoryEntry): TaskHistoryEntry['responsibles'] {
  return {
    previous: record.previousResponsibleLabel || 'Responsable asignado',
    next: record.newResponsibleLabel || 'Responsable asignado',
  };
}

function blockReasonOf(event: TaskTimelineEntry): string | null {
  const notes = event.payload?.['notes'];
  return event.eventType === TaskTimelineEventType.BLOCKED && typeof notes === 'string'
    ? notes.trim() || null
    : null;
}

export function buildTaskHistory(
  events: TaskTimelineEntry[],
  assignments: TaskAssignmentHistoryEntry[],
): TaskHistoryEntry[] {
  const unmatched = new Set(assignments);
  const entries: TaskHistoryEntry[] = events.map((event) => {
    let record: TaskAssignmentHistoryEntry | undefined;
    if (event.eventType === TaskTimelineEventType.REASSIGNED) {
      record = [...unmatched].find(
        (candidate) =>
          candidate.newResponsibleRefId === event.payload?.['newResponsibleRefId'] &&
          Math.abs(Date.parse(candidate.createdAt) - Date.parse(event.occurredAt)) <=
            SAME_REASSIGNMENT_MS,
      );
      if (record) unmatched.delete(record);
    }
    return {
      id: event.id,
      type: event.eventType,
      title: titleOf(event),
      actor: event.actorLabel || null,
      responsibles: record ? responsiblesOf(record) : null,
      reason: record?.reason ?? null,
      blockReason: blockReasonOf(event),
      at: event.occurredAt,
    };
  });

  for (const record of unmatched) {
    entries.push({
      id: record.id,
      type: TaskTimelineEventType.REASSIGNED,
      title: TASK_TIMELINE_EVENT_LABELS[TaskTimelineEventType.REASSIGNED],
      actor: record.actorLabel || null,
      responsibles: responsiblesOf(record),
      reason: record.reason,
      blockReason: null,
      at: record.createdAt,
    });
  }

  return entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
