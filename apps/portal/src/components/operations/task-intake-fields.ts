import { TaskExecutionMode, TaskRecipientType } from '@iwana/shared';
import { CATALOG_RECIPIENT_TYPES, INTERNAL_RECIPIENT_TYPES } from './task-intake-schema';

/**
 * Los 9 campos de la tarea tal como los ve el resumen de errores (R4): el orden de la pantalla, su
 * etiqueta y el `id` del control que recibe el foco. Los comparten «Nueva tarea» y «Nueva visita».
 */
export const TASK_FIELD_ORDER = [
  'title',
  'type',
  'priority',
  'executionMode',
  'dueAt',
  'responsibleRefId',
  'recipientType',
  'recipientRefId',
  'recipientLabel',
] as const;
export type TaskFieldKey = (typeof TASK_FIELD_ORDER)[number];

export const TASK_FIELD_LABELS: Record<TaskFieldKey, string> = {
  title: 'Título',
  type: 'Tipo',
  priority: 'Prioridad',
  executionMode: 'Modo de ejecución',
  dueAt: 'Vence',
  responsibleRefId: 'Responsable',
  recipientType: 'Tipo de destinatario',
  recipientRefId: 'Destinatario',
  recipientLabel: 'Nombre del destinatario',
};

export const TASK_FIELD_IDS: Record<TaskFieldKey, string> = {
  title: 'task-title',
  type: 'task-type',
  priority: 'task-priority',
  executionMode: 'task-execution-mode',
  dueAt: 'task-due-at',
  responsibleRefId: 'task-responsible',
  recipientType: 'task-recipient-type',
  recipientRefId: 'task-recipient',
  recipientLabel: 'task-recipient-label',
};

/** Campos que hoy se ven: un campo oculto no entra en el resumen de errores. */
export function visibleTaskFields(
  executionMode: TaskExecutionMode,
  recipientType: TaskRecipientType,
): TaskFieldKey[] {
  return TASK_FIELD_ORDER.filter((field) => {
    if (field === 'dueAt') return executionMode === TaskExecutionMode.DUE_DATE;
    if (field === 'recipientRefId') {
      return (
        INTERNAL_RECIPIENT_TYPES.includes(recipientType) ||
        CATALOG_RECIPIENT_TYPES.includes(recipientType)
      );
    }
    if (field === 'recipientLabel') {
      return (
        !INTERNAL_RECIPIENT_TYPES.includes(recipientType) &&
        !CATALOG_RECIPIENT_TYPES.includes(recipientType)
      );
    }
    return true;
  });
}

export interface ErrorSummaryItem {
  fieldId: string;
  label: string;
  message: string;
}

/** Arma los elementos del `FormErrorSummary` solo con los campos visibles que tienen error. */
export function collectErrorItems(
  errors: Partial<Record<string, { message?: unknown } | undefined>>,
  fields: ReadonlyArray<{ key: string; id: string; label: string }>,
): ErrorSummaryItem[] {
  return fields.flatMap(({ key, id, label }) => {
    const message = errors[key]?.message;
    return typeof message === 'string' ? [{ fieldId: id, label, message }] : [];
  });
}

export function taskErrorFields(
  executionMode: TaskExecutionMode,
  recipientType: TaskRecipientType,
): Array<{ key: string; id: string; label: string }> {
  return visibleTaskFields(executionMode, recipientType).map((key) => ({
    key,
    id: TASK_FIELD_IDS[key],
    label: TASK_FIELD_LABELS[key],
  }));
}
