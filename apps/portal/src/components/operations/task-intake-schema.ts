import { z } from 'zod';
import { TaskExecutionMode, TaskPriority, TaskRecipientType, TaskType } from '@iwana/shared';

export const INTERNAL_RECIPIENT_TYPES: readonly TaskRecipientType[] = [
  TaskRecipientType.INTERNAL_USER,
  TaskRecipientType.INTERNAL_AREA,
];

export const CATALOG_RECIPIENT_TYPES: readonly TaskRecipientType[] = [
  TaskRecipientType.PROSPECT,
  TaskRecipientType.SUBSCRIBER,
];

// Deuda registrada (spec 2026-09-13 §10.2): catálogo de negocio fijo en el cliente; lo comparten
// «Nueva tarea» y «Nueva visita» hasta que el servidor lo entregue.
export const INTERNAL_AREA_OPTIONS = [
  { value: 'operations-area', label: 'Operaciones' },
  { value: 'noc-area', label: 'Monitoreo operativo' },
  { value: 'support-area', label: 'Soporte' },
];

/** Los 9 campos de la tarea: los comparten «Nueva tarea» y «Nueva visita» (`TaskCoreFields`). */
export const taskIntakeShape = {
  title: z.string().trim().min(1, 'El título es obligatorio.').max(200),
  type: z.nativeEnum(TaskType),
  priority: z.nativeEnum(TaskPriority),
  executionMode: z.nativeEnum(TaskExecutionMode),
  dueAt: z.string().optional().or(z.literal('')),
  responsibleRefId: z.string().min(1, 'Selecciona un responsable.'),
  recipientType: z.nativeEnum(TaskRecipientType),
  recipientRefId: z.string().optional().or(z.literal('')),
  recipientLabel: z.string().trim().max(160).optional().or(z.literal('')),
};

type TaskIntakeCore = z.infer<z.ZodObject<typeof taskIntakeShape>>;

/** Reglas cruzadas de la tarea; el esquema de la visita las reutiliza y añade las suyas. */
export function refineTaskIntake(value: TaskIntakeCore, ctx: z.RefinementCtx): void {
  if (value.executionMode === TaskExecutionMode.DUE_DATE && !value.dueAt) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['dueAt'],
      message: 'Elige cuándo vence la tarea.',
    });
  }

  if (INTERNAL_RECIPIENT_TYPES.includes(value.recipientType) && !value.recipientRefId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['recipientRefId'],
      message: 'Selecciona un destinatario.',
    });
  }

  if (CATALOG_RECIPIENT_TYPES.includes(value.recipientType) && !value.recipientRefId?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['recipientRefId'],
      message: 'Selecciona un registro existente del sistema.',
    });
  }

  if (
    !INTERNAL_RECIPIENT_TYPES.includes(value.recipientType) &&
    !CATALOG_RECIPIENT_TYPES.includes(value.recipientType) &&
    !value.recipientLabel?.trim()
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['recipientLabel'],
      message: 'Identifica el destinatario cliente o externo.',
    });
  }
}

export const taskIntakeSchema = z.object(taskIntakeShape).superRefine(refineTaskIntake);

export type TaskIntakeValues = z.infer<typeof taskIntakeSchema>;
