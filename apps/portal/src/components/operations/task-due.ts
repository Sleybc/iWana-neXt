// Gramática de «Vence» (UX spec 2026-09-13 §7.3), compartida por la bandeja y el detalle: vencida
// en escala de error con texto e icono; hoy en escala de atención; mañana y futuro neutros; tarea
// resuelta o cancelada sin señal de vencimiento.
import { addCivilDays, TaskStatus } from '@iwana/shared';
import {
  dayKeyOf,
  formatCivilDayRange,
  formatInstant,
  TIME_UNAVAILABLE_LABEL,
  todayKey,
} from '@/lib/agenda-time';
import type { OperationalTaskRecord } from '@/lib/api-client';
import { formatTaskDateTime } from './operations-labels';
import { isTerminalTaskStatus } from './task-detail-actions';

const SHORT_TIME = { hour: 'numeric', minute: '2-digit', hour12: true } as const;

export type TaskDueTone = 'neutral' | 'attention' | 'overdue';

export interface TaskDue {
  text: string;
  tone: TaskDueTone;
  withIcon: boolean;
  /** Fecha y hora completas para el texto accesible. */
  fullLabel: string;
}

const NO_DUE: TaskDue = { text: 'Sin fecha', tone: 'neutral', withIcon: false, fullLabel: '' };

/** `now` nulo (antes de montar) pinta la fecha neutra, sin comparar. */
export function buildTaskDue(
  task: Pick<OperationalTaskRecord, 'dueAt'> & { status: TaskStatus },
  now: Date | null,
  timeZone: string | null,
): TaskDue {
  if (!task.dueAt) return NO_DUE;
  const due = new Date(task.dueAt);
  if (Number.isNaN(due.getTime())) return NO_DUE;
  // Sin la zona de la empresa no se pinta ni se compara con la hora del navegador.
  if (!timeZone) {
    return { text: TIME_UNAVAILABLE_LABEL, tone: 'neutral', withIcon: false, fullLabel: '' };
  }
  const dueDay = dayKeyOf(due, timeZone);
  const plainDate = formatCivilDayRange(dueDay);
  const fullLabel = formatTaskDateTime(task.dueAt, timeZone);
  // Resuelta o cancelada: la fecha, sin énfasis — ya no ordena trabajo.
  if (isTerminalTaskStatus(task.status) || !now) {
    return { text: plainDate, tone: 'neutral', withIcon: false, fullLabel };
  }

  // «Hoy» y «Mañana» son los de la empresa, no los del navegador.
  const today = todayKey(timeZone, now);
  if (dueDay < today) {
    return { text: `Vencida · ${plainDate}`, tone: 'overdue', withIcon: true, fullLabel };
  }
  if (dueDay === today) {
    return {
      text: `Hoy · ${formatInstant(due, timeZone, SHORT_TIME)}`,
      tone: 'attention',
      withIcon: false,
      fullLabel,
    };
  }
  if (dueDay === addCivilDays(today, 1)) {
    return {
      text: `Mañana · ${formatInstant(due, timeZone, SHORT_TIME)}`,
      tone: 'neutral',
      withIcon: false,
      fullLabel,
    };
  }
  return { text: plainDate, tone: 'neutral', withIcon: false, fullLabel };
}
