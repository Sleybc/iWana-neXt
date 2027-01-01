// Edición de la tarea desde el detalle (spec 2027-01-01 §6.3): valores del formulario y cuerpo del
// PATCH con solo lo que cambió. No edita tipo, modo ni responsable.
import { z } from 'zod';
import { TaskExecutionMode, TaskRecipientType } from '@iwana/shared';
import type { OperationalTaskRecord, UpdateOperationalTaskDto } from '@/lib/api-client';
import { dateTimeLocalToExactZonedIso, zonedIsoToDateTimeLocal } from '@/lib/agenda-time';
import {
  INTERNAL_AREA_OPTIONS,
  INTERNAL_RECIPIENT_TYPES,
  refineTaskIntake,
  taskIntakeShape,
} from './task-intake-schema';
import type { TaskIntakeValues } from './task-intake-schema';
import { getTaskRecipientLabel } from './task-recipient-label';

export type TaskEditValues = TaskIntakeValues & { description: string };

const RECIPIENT_FIELDS: ReadonlyArray<keyof TaskEditValues> = [
  'recipientType',
  'recipientRefId',
  'recipientLabel',
];

/** Un tipo de destinatario que la pantalla no conoce se conserva tal cual. */
export function canEditRecipient(task: Pick<OperationalTaskRecord, 'recipientType'>): boolean {
  return Object.values(TaskRecipientType).includes(task.recipientType);
}

export function toTaskEditValues(
  task: OperationalTaskRecord,
  timeZone: string | null,
): TaskEditValues {
  const label = getTaskRecipientLabel(task);
  return {
    title: task.title,
    description: task.description ?? '',
    type: task.type,
    priority: task.priority,
    executionMode: task.executionMode,
    dueAt: task.dueAt && timeZone ? zonedIsoToDateTimeLocal(task.dueAt, timeZone) : '',
    responsibleRefId: task.responsibleRefId,
    recipientType: canEditRecipient(task) ? task.recipientType : TaskRecipientType.EXTERNAL_PARTY,
    recipientRefId: task.recipientRefId ?? '',
    recipientLabel: label === '—' ? '' : label,
  };
}

function recipientChanged(values: TaskEditValues, initial: TaskEditValues): boolean {
  return RECIPIENT_FIELDS.some((field) => values[field] !== initial[field]);
}

/** Reglas de «Nueva tarea»; las del destinatario solo si se cambió. */
export function buildTaskEditSchema(initial: TaskEditValues) {
  return z
    .object({
      ...taskIntakeShape,
      title: z.string().trim().min(3, 'El título necesita al menos 3 caracteres.').max(200),
      description: z.string().max(4000, 'La descripción admite hasta 4000 caracteres.'),
    })
    .superRefine((values, ctx) => {
      const keepsRecipient = !recipientChanged(values, initial);
      refineTaskIntake(values, {
        ...ctx,
        addIssue: (issue: Parameters<typeof ctx.addIssue>[0]) => {
          const field = typeof issue === 'string' ? undefined : issue.path?.[0];
          if (keepsRecipient && RECIPIENT_FIELDS.includes(field as keyof TaskEditValues)) return;
          ctx.addIssue(issue);
        },
      });
    });
}

/** `undefined` en `dueAt` = hora que no existe en la zona de la empresa. */
export function buildTaskUpdate(
  values: TaskEditValues,
  initial: TaskEditValues,
  timeZone: string | null,
): { dto: UpdateOperationalTaskDto; invalidDueAt: boolean } {
  const dto: UpdateOperationalTaskDto = {};
  let invalidDueAt = false;

  if (values.title.trim() !== initial.title) dto.title = values.title.trim();
  if (values.description.trim() !== initial.description.trim()) {
    dto.description = values.description.trim() || null;
  }
  if (values.priority !== initial.priority) dto.priority = values.priority;

  if (
    values.executionMode === TaskExecutionMode.DUE_DATE &&
    timeZone &&
    values.dueAt &&
    values.dueAt !== initial.dueAt
  ) {
    const dueAt = dateTimeLocalToExactZonedIso(values.dueAt, timeZone);
    if (dueAt === undefined) invalidDueAt = true;
    else dto.dueAt = dueAt;
  }

  if (recipientChanged(values, initial)) {
    const internal = INTERNAL_RECIPIENT_TYPES.includes(values.recipientType);
    dto.recipientType = values.recipientType;
    dto.recipientRefId = values.recipientRefId?.trim() || null;
    dto.recipientLabel =
      (internal && values.recipientType === TaskRecipientType.INTERNAL_AREA
        ? INTERNAL_AREA_OPTIONS.find((option) => option.value === values.recipientRefId)?.label
        : values.recipientLabel?.trim()) || null;
  }

  return { dto, invalidDueAt };
}
