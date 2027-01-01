import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Allow } from 'class-validator';
import { z } from 'zod';
import type { ListMeta, TaskDueFilter, TaskQueue, TaskQueueCounts } from '@iwana/shared';
import {
  TASK_BLOCK_REASON_MAX_LENGTH,
  TASK_DUE_FILTERS,
  TASK_QUEUES,
  TASK_SEARCH_MAX_LENGTH,
  TASK_SEARCH_MIN_LENGTH,
  TaskDueFilterSchema,
  TaskQueueSchema,
  TaskSearchTermSchema,
  TaskExecutionMode,
  TaskOriginContext,
  TaskPriority,
  TaskRecipientType,
  TaskResponsibleType,
  TaskStatus,
  TaskType,
  type OperationalTaskRecord,
} from '@iwana/shared';
import { safeTextField } from './execution-orders.dto';

/** Lo que exige cada tipo de destinatario, al crear y al editar. */
function refineRecipient(
  value: {
    recipientType: TaskRecipientType;
    recipientRefId?: string | null | undefined;
    recipientLabel?: string | null | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  const add = (path: string, message: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });

  if (value.recipientType === TaskRecipientType.INTERNAL_USER) {
    if (!value.recipientRefId) add('recipientRefId', 'Selecciona el usuario destinatario.');
    return;
  }
  if (value.recipientRefId || value.recipientLabel) return;
  if (value.recipientType === TaskRecipientType.INTERNAL_AREA) {
    add('recipientRefId', 'Selecciona o etiqueta el área destinataria.');
  } else {
    add('recipientLabel', 'Identifica el destinatario externo o cliente de la tarea.');
  }
}

/** El destinatario que quedaría tras una edición. */
export const TaskRecipientSchema = z
  .object({
    recipientType: z.nativeEnum(TaskRecipientType),
    recipientRefId: z.string().nullable(),
    recipientLabel: z.string().nullable(),
  })
  .superRefine(refineRecipient);

export const CreateTaskSchema = z
  .object({
    type: z.nativeEnum(TaskType),
    priority: z.nativeEnum(TaskPriority).default(TaskPriority.NORMAL),
    title: z.string().trim().min(3).max(200),
    description: safeTextField(4000).optional().nullable(),
    originContext: z.nativeEnum(TaskOriginContext),
    originRefId: z.string().trim().max(160).optional().nullable(),
    ticketId: z.string().trim().max(160).optional().nullable(),
    responsibleType: z.nativeEnum(TaskResponsibleType),
    responsibleRefId: z.string().trim().min(1).max(160),
    recipientType: z.nativeEnum(TaskRecipientType),
    recipientRefId: z.string().trim().max(160).optional().nullable(),
    recipientLabel: z.string().trim().max(160).optional().nullable(),
    queueName: z.string().trim().max(80).optional().nullable(),
    executionMode: z.nativeEnum(TaskExecutionMode),
    dueAt: z.string().datetime().optional().nullable(),
    scheduledRequired: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (value.executionMode === TaskExecutionMode.DUE_DATE && !value.dueAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dueAt'],
        message:
          'La fecha objetivo es obligatoria cuando el modo de ejecución es con fecha límite.',
      });
    }

    if (
      [TaskExecutionMode.SCHEDULED, TaskExecutionMode.FIELD_SERVICE].includes(
        value.executionMode,
      ) &&
      !value.scheduledRequired
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['scheduledRequired'],
        message: 'Las tareas programadas o de campo deben marcarse como pendientes de agenda.',
      });
    }

    refineRecipient(value, ctx);
  });

export type CreateTaskInput = z.input<typeof CreateTaskSchema>;

export class CreateTaskDto {
  @ApiProperty({ enum: TaskType })
  @Allow()
  type!: TaskType;

  @ApiPropertyOptional({ enum: TaskPriority })
  @Allow()
  priority?: TaskPriority;

  @ApiProperty()
  @Allow()
  title!: string;

  @ApiPropertyOptional()
  @Allow()
  description?: string | null;

  @ApiProperty({ enum: TaskOriginContext })
  @Allow()
  originContext!: TaskOriginContext;

  @ApiPropertyOptional()
  @Allow()
  originRefId?: string | null;

  @ApiPropertyOptional()
  @Allow()
  ticketId?: string | null;

  @ApiProperty({ enum: TaskResponsibleType })
  @Allow()
  responsibleType!: TaskResponsibleType;

  @ApiProperty()
  @Allow()
  responsibleRefId!: string;

  @ApiProperty({ enum: TaskRecipientType })
  @Allow()
  recipientType!: TaskRecipientType;

  @ApiPropertyOptional()
  @Allow()
  recipientRefId?: string | null;

  @ApiPropertyOptional()
  @Allow()
  recipientLabel?: string | null;

  @ApiPropertyOptional()
  @Allow()
  queueName?: string | null;

  @ApiProperty({ enum: TaskExecutionMode })
  @Allow()
  executionMode!: TaskExecutionMode;

  @ApiPropertyOptional()
  @Allow()
  dueAt?: string | null;

  @ApiProperty()
  @Allow()
  scheduledRequired!: boolean;
}

export const UpdateTaskSchema = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  description: safeTextField(4000).optional().nullable(),
  priority: z.nativeEnum(TaskPriority).optional(),
  recipientType: z.nativeEnum(TaskRecipientType).optional(),
  recipientRefId: z.string().trim().max(160).optional().nullable(),
  recipientLabel: z.string().trim().max(160).optional().nullable(),
  queueName: z.string().trim().max(80).optional().nullable(),
  dueAt: z.string().datetime().optional().nullable(),
  scheduledRequired: z.boolean().optional(),
});

export type UpdateTaskInput = z.infer<typeof UpdateTaskSchema>;

export class UpdateTaskDto {
  @ApiPropertyOptional()
  @Allow()
  title?: string;

  @ApiPropertyOptional()
  @Allow()
  description?: string | null;

  @ApiPropertyOptional({ enum: TaskPriority })
  @Allow()
  priority?: TaskPriority;

  @ApiPropertyOptional({ enum: TaskRecipientType })
  @Allow()
  recipientType?: TaskRecipientType;

  @ApiPropertyOptional()
  @Allow()
  recipientRefId?: string | null;

  @ApiPropertyOptional()
  @Allow()
  recipientLabel?: string | null;

  @ApiPropertyOptional()
  @Allow()
  queueName?: string | null;

  @ApiPropertyOptional()
  @Allow()
  dueAt?: string | null;

  @ApiPropertyOptional()
  @Allow()
  scheduledRequired?: boolean;
}

export const ListTaskQuerySchema = z.object({
  status: z.nativeEnum(TaskStatus).optional(),
  type: z.nativeEnum(TaskType).optional(),
  responsibleRefId: z.string().trim().max(160).optional(),
  ticketId: z.string().trim().max(160).optional(),
  queue: TaskQueueSchema.optional(),
  priority: z.nativeEnum(TaskPriority).optional(),
  due: TaskDueFilterSchema.optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  sortBy: z.string().optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
});

export type ListTaskQueryInput = z.input<typeof ListTaskQuerySchema>;

export class ListTaskQueryDto {
  @ApiPropertyOptional({ enum: TaskStatus })
  @Allow()
  status?: TaskStatus;

  @ApiPropertyOptional({ enum: TaskType })
  @Allow()
  type?: TaskType;

  @ApiPropertyOptional()
  @Allow()
  responsibleRefId?: string;

  @ApiPropertyOptional()
  @Allow()
  ticketId?: string;

  @ApiPropertyOptional({
    enum: TASK_QUEUES,
    description:
      'Cola de la bandeja. Añade `queueCounts` a la respuesta. `MINE`, `OVERDUE`, `DUE_TODAY` y `BLOCKED` solo traen tareas activas; los días son los de la empresa.',
  })
  @Allow()
  queue?: TaskQueue;

  @ApiPropertyOptional({ enum: TaskPriority })
  @Allow()
  priority?: TaskPriority;

  @ApiPropertyOptional({
    enum: TASK_DUE_FILTERS,
    description:
      'Vencimiento en días de la empresa. Con fecha, solo tareas activas; `NEXT_7_DAYS` es hoy y los siete días siguientes; `NONE`, sin fecha.',
  })
  @Allow()
  due?: TaskDueFilter;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @Allow()
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @Allow()
  limit?: number;

  @ApiPropertyOptional({
    description:
      'Campo de orden (ADR-065). Solo `dueAt`, con las tareas sin fecha al final; otro valor se ignora.',
  })
  @Allow()
  sortBy?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], description: 'Dirección de ordenamiento' })
  @Allow()
  sortDir?: 'asc' | 'desc';
}

/** Cuerpo de `POST /tasks/search`: los parámetros del listado más el texto. */
export const SearchTasksSchema = ListTaskQuerySchema.extend({
  search: TaskSearchTermSchema,
}).strict();

export type SearchTasksInput = z.input<typeof SearchTasksSchema>;

export class SearchTasksDto extends ListTaskQueryDto {
  @ApiProperty({
    minLength: TASK_SEARCH_MIN_LENGTH,
    maxLength: TASK_SEARCH_MAX_LENGTH,
    description:
      'Texto a buscar en número, título y destinatario (se recorta). Sin caracteres de control.',
  })
  @Allow()
  search!: string;
}

/** La fila del contrato antes de serializar: las fechas aún son `Date`. */
type TaskListRow = Omit<
  OperationalTaskRecord,
  'dueAt' | 'resolvedAt' | 'closedAt' | 'createdAt' | 'updatedAt'
> &
  Record<'dueAt' | 'resolvedAt' | 'closedAt', Date | null> &
  Record<'createdAt' | 'updatedAt', Date>;

export interface ListTasksResponseDto {
  data: TaskListRow[];
  /** @deprecated Usar meta.total */
  total: number;
  /** @deprecated Usar meta.page */
  page: number;
  /** @deprecated Usar meta.limit */
  limit: number;
  meta: ListMeta;
  /** Solo si la petición trae `queue`. */
  queueCounts?: TaskQueueCounts;
}

export const AssignTaskSchema = z.object({
  responsibleType: z.nativeEnum(TaskResponsibleType),
  responsibleRefId: z.string().trim().min(1).max(160),
  reason: safeTextField(500).optional().nullable(),
});

export type AssignTaskInput = z.infer<typeof AssignTaskSchema>;

export class AssignTaskDto {
  @ApiProperty({ enum: TaskResponsibleType })
  @Allow()
  responsibleType!: TaskResponsibleType;

  @ApiProperty()
  @Allow()
  responsibleRefId!: string;

  @ApiPropertyOptional()
  @Allow()
  reason?: string | null;
}

export const TransitionTaskSchema = z
  .object({
    status: z.nativeEnum(TaskStatus),
    notes: safeTextField(2000).optional().nullable(),
  })
  .superRefine((value, ctx) => {
    if (
      value.status === TaskStatus.BLOCKED &&
      (value.notes?.length ?? 0) > TASK_BLOCK_REASON_MAX_LENGTH
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['notes'],
        message: `El motivo del bloqueo admite máximo ${TASK_BLOCK_REASON_MAX_LENGTH} caracteres.`,
      });
    }
  });

export type TransitionTaskInput = z.infer<typeof TransitionTaskSchema>;

export class TransitionTaskDto {
  @ApiProperty({ enum: TaskStatus })
  @Allow()
  status!: TaskStatus;

  @ApiPropertyOptional({
    description: `Con destino \`BLOCKED\`, motivo del bloqueo (máximo ${TASK_BLOCK_REASON_MAX_LENGTH}); se devuelve solo en el historial. Con otro destino no se guarda.`,
  })
  @Allow()
  notes?: string | null;
}

export const LinkScheduleEventSchema = z.object({
  scheduleEventId: z.string().guid(),
});

export type LinkScheduleEventInput = z.infer<typeof LinkScheduleEventSchema>;

export class LinkScheduleEventDto {
  @ApiProperty()
  @Allow()
  scheduleEventId!: string;
}

export const LinkTaskWorkOrderSchema = z.object({
  workOrderId: z.string().guid(),
});

export type LinkTaskWorkOrderInput = z.infer<typeof LinkTaskWorkOrderSchema>;

export class LinkTaskWorkOrderDto {
  @ApiProperty()
  @Allow()
  workOrderId!: string;
}
