import { z } from 'zod';
import {
  TaskExecutionMode,
  TaskPriority,
  TaskRecipientType,
  TaskType,
  WfmWorkType,
  WorkOrderPriority,
  WorkOrderSourceContext,
} from '@iwana/shared';
import { refineTaskIntake, taskIntakeShape } from '../operations/task-intake-schema';

const coordinatesField = z
  .string()
  .trim()
  .optional()
  .or(z.literal(''))
  .refine((value) => {
    if (!value) return true;
    const parts = value.split(',').map((s) => s.trim());
    if (parts.length !== 2) return false;
    const lat = Number(parts[0]);
    const lng = Number(parts[1]);
    return (
      Number.isFinite(lat) &&
      lat >= -90 &&
      lat <= 90 &&
      Number.isFinite(lng) &&
      lng >= -180 &&
      lng <= 180
    );
  }, 'Escribe latitud y longitud válidas, por ejemplo 4.7110, -74.0721.');

/**
 * «Nueva visita»: los 9 campos de la tarea (`taskIntakeShape` y sus reglas, sin copiarlos), más los
 * de la visita y los de la orden de trabajo.
 */
const visitCreateSchema = z
  .object({
    ...taskIntakeShape,

    scheduleWorkType: z.nativeEnum(WfmWorkType),
    scheduledDateLocal: z.string().optional().or(z.literal('')),
    scheduledStartTimeLocal: z.string().optional().or(z.literal('')),
    durationMinutes: z.coerce.number<number>().int().min(15).max(720).optional(),
    agendaResponsibleRefId: z.string().optional().or(z.literal('')),
    address: z.string().trim().max(255).optional().or(z.literal('')),
    municipality: z.string().trim().max(120).optional().or(z.literal('')),
    sector: z.string().trim().max(120).optional().or(z.literal('')),
    coordinates: coordinatesField,

    createWorkOrder: z.boolean(),
    workOrderSummary: z.string().trim().max(200).optional().or(z.literal('')),
    workOrderNotes: z.string().trim().max(500).optional().or(z.literal('')),
    workOrderPriority: z.nativeEnum(WorkOrderPriority),
    workOrderType: z.union([z.nativeEnum(WfmWorkType), z.literal('')]),
    workOrderSourceContext: z.nativeEnum(WorkOrderSourceContext),
    workOrderSourceRef: z.string().trim().max(160).optional().or(z.literal('')),
  })
  .superRefine((value, ctx) => {
    refineTaskIntake(value, ctx);

    if (visitRequiresSchedule(value.executionMode)) {
      if (!value.scheduledDateLocal) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['scheduledDateLocal'],
          message: 'Elige la fecha de la visita.',
        });
      }
      if (!value.scheduledStartTimeLocal) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['scheduledStartTimeLocal'],
          message: 'Elige la hora de llegada.',
        });
      }
      if (!value.durationMinutes || value.durationMinutes < 15) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['durationMinutes'],
          message: 'La duración mínima es de 15 minutos.',
        });
      }
    }

    // La OT solo existe en trabajo de campo; con el interruptor activo exige su resumen.
    if (
      value.executionMode === TaskExecutionMode.FIELD_SERVICE &&
      value.createWorkOrder &&
      !value.workOrderSummary?.trim()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['workOrderSummary'],
        message: 'Resume la orden de trabajo.',
      });
    }
  });

export { visitCreateSchema };
export type CreateTaskSchedulingValues = z.infer<typeof visitCreateSchema>;

/** La visita (y su agenda) existe en «Programada» y en «Trabajo de campo». */
export function visitRequiresSchedule(mode: TaskExecutionMode): boolean {
  return mode === TaskExecutionMode.SCHEDULED || mode === TaskExecutionMode.FIELD_SERVICE;
}

/** Datos que la página recibe del enlace y de la verificación de CRM para arrancar el formulario. */
export interface VisitCreateInitial {
  title?: string;
  taskType?: TaskType;
  priority?: TaskPriority;
  executionMode?: TaskExecutionMode;
  responsibleRefId?: string;
  recipientType?: TaskRecipientType;
  recipientRefId?: string;
  recipientLabel?: string;
  scheduleWorkType?: WfmWorkType;
  scheduledDateLocal?: string;
  scheduledStartTimeLocal?: string;
  durationMinutes?: number;
  agendaResponsibleRefId?: string;
  address?: string;
  municipality?: string;
  sector?: string;
  coordinates?: string;
  createWorkOrder?: boolean;
  workOrderSummary?: string;
  workOrderNotes?: string;
  workOrderType?: WfmWorkType | '';
  workOrderSourceContext?: WorkOrderSourceContext;
  workOrderSourceRef?: string;
}

export function buildVisitDefaultValues(initial?: VisitCreateInitial): CreateTaskSchedulingValues {
  // La OT solo existe en trabajo de campo: una sugerencia con OT arranca en ese modo.
  const executionMode =
    initial?.executionMode ??
    (initial?.createWorkOrder ? TaskExecutionMode.FIELD_SERVICE : TaskExecutionMode.SCHEDULED);

  return {
    title: initial?.title ?? '',
    type: initial?.taskType ?? TaskType.INTERNAL_OPERATION,
    priority: initial?.priority ?? TaskPriority.NORMAL,
    executionMode,
    dueAt: '',
    responsibleRefId: initial?.responsibleRefId ?? '',
    recipientType: initial?.recipientType ?? TaskRecipientType.INTERNAL_AREA,
    recipientRefId: initial?.recipientRefId ?? '',
    recipientLabel: initial?.recipientLabel ?? '',

    scheduleWorkType: initial?.scheduleWorkType ?? WfmWorkType.TECHNICAL_VISIT,
    scheduledDateLocal: initial?.scheduledDateLocal ?? '',
    scheduledStartTimeLocal: initial?.scheduledStartTimeLocal ?? '',
    durationMinutes: initial?.durationMinutes ?? 60,
    agendaResponsibleRefId: initial?.agendaResponsibleRefId ?? '',
    address: initial?.address ?? '',
    municipality: initial?.municipality ?? '',
    sector: initial?.sector ?? '',
    coordinates: initial?.coordinates ?? '',

    createWorkOrder:
      executionMode === TaskExecutionMode.FIELD_SERVICE && Boolean(initial?.createWorkOrder),
    workOrderSummary: initial?.workOrderSummary ?? '',
    workOrderNotes: initial?.workOrderNotes ?? '',
    workOrderPriority: WorkOrderPriority.NORMAL,
    workOrderType: initial?.workOrderType ?? '',
    workOrderSourceContext: initial?.workOrderSourceContext ?? WorkOrderSourceContext.MANUAL,
    workOrderSourceRef: initial?.workOrderSourceRef ?? '',
  };
}
