/**
 * scheduling-task-orchestration.ts
 *
 * Orquesta Tarea → Evento de agenda → vínculo del evento → vínculo de la OT.
 *
 * Son cuatro llamadas HTTP independientes; NO existe una transacción que las cubra. Lo que sí
 * garantiza este módulo es que un reintento no duplica nada:
 *  - La creación de la tarea viaja con `Idempotency-Key`: reenviar la misma llave devuelve la
 *    tarea ya creada, aunque la respuesta original se haya perdido.
 *  - Cuando un paso falla se lanza `TaskSchedulingStepError` con el progreso alcanzado. El
 *    llamador lo conserva y lo devuelve en el reintento (`progress`): los pasos hechos se
 *    saltan y se sigue desde el que falló.
 *
 * Reglas de negocio:
 *  1. La Task se crea siempre.
 *  2. El evento WFM se crea solo cuando executionMode exige agenda
 *     (SCHEDULED o FIELD_SERVICE) y hay una fecha/hora válida.
 *  3. Tras crear el evento se vincula a la Task via linkScheduleEvent.
 *  4. La OT solo se envía en FIELD_SERVICE; si el evento la creó, se vincula via linkWorkOrder.
 */

import { toZonedIso } from '@/lib/agenda-time';
import {
  TaskExecutionMode,
  TaskOriginContext,
  TaskRecipientType,
  TaskResponsibleType,
  WorkOrderSourceContext,
} from '@iwana/shared';
import { tasksApi, wfmApi } from '@/lib/api-client';
import type {
  CreateOperationalTaskDto,
  CreateWfmScheduleEventDto,
  OperationalTaskRecord,
  WfmScheduleEvent,
} from '@/lib/api-client';
import type { CreateTaskSchedulingValues } from './CreateTaskSchedulingDialog';

function parseCoordinates(value: string | undefined): {
  latitude: number | null;
  longitude: number | null;
} {
  if (!value?.trim()) {
    return { latitude: null, longitude: null };
  }

  const parts = value.split(',').map((s) => s.trim());
  if (parts.length !== 2) {
    return { latitude: null, longitude: null };
  }

  const lat = Number(parts[0]);
  const lng = Number(parts[1]);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { latitude: null, longitude: null };
  }

  return { latitude: lat, longitude: lng };
}

const SCHEDULING_MODES: string[] = [TaskExecutionMode.SCHEDULED, TaskExecutionMode.FIELD_SERVICE];

/**
 * Vencimiento de la tarea (`TaskCoreFields`, compartido con `TaskForm`): sigue en la hora del
 * navegador, como hoy.
 * atajo: fuera de BZ2 (TaskForm.tsx y TaskCoreFields); pasa a la zona de la empresa con ese cambio.
 */
function dueAtToIso(datetimeLocal: string | undefined | null): string | null {
  if (!datetimeLocal?.trim()) return null;
  const date = new Date(datetimeLocal);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Convierte la fecha y hora de la pared de la empresa ("2026-06-24", "09:00") a ISO 8601 UTC.
 * Si falta alguna o es inválida devuelve null.
 */
function toIso(
  dateLocal: string | undefined | null,
  timeLocal: string | undefined | null,
  timeZone: string,
): string | null {
  return toZonedIso(dateLocal?.trim(), timeLocal?.trim(), timeZone) ?? null;
}

/**
 * Calcula scheduledEndAt sumando durationMinutes a scheduledStartAt.
 */
function calcEndAt(startIso: string, durationMinutes: number): string {
  return new Date(new Date(startIso).getTime() + durationMinutes * 60_000).toISOString();
}

/** Pasos ya completados; el llamador lo conserva entre reintentos de un mismo envío. */
export interface TaskSchedulingProgress {
  task?: OperationalTaskRecord;
  event?: WfmScheduleEvent;
  eventLinked?: boolean;
  workOrderLinked?: boolean;
}

/** Error de un paso con el progreso alcanzado; `cause` es el error original (p. ej. ApiError). */
export class TaskSchedulingStepError extends Error {
  constructor(
    public readonly cause: unknown,
    public readonly progress: TaskSchedulingProgress,
  ) {
    super(cause instanceof Error ? cause.message : 'No fue posible completar la operación.');
    this.name = 'TaskSchedulingStepError';
  }
}

export interface CreateTaskWithOptionalSchedulingArgs {
  /** Valores del formulario wizard CreateTaskSchedulingDialog. */
  values: CreateTaskSchedulingValues;
  /** Zona de la empresa: la fecha y hora del formulario son las de su pared. */
  timeZone: string;
  /** Contexto de origen de la tarea. Por defecto MANUAL. */
  sourceContext?: TaskOriginContext;
  /** ID de ticket de instalación a vincular. */
  linkedTicketId?: string | null;
  /** ID de expediente CRM a vincular al evento de agenda. */
  linkedExpedienteId?: string | null;
  /** Llave de este envío: la misma en todos los reintentos; nueva por cada envío distinto. */
  idempotencyKey?: string;
  /** Progreso devuelto por un intento fallido anterior del mismo envío. */
  progress?: TaskSchedulingProgress;
}

export interface CreateTaskWithOptionalSchedulingResult {
  task: OperationalTaskRecord;
  event: WfmScheduleEvent | null;
}

export async function createTaskWithOptionalScheduling({
  values,
  timeZone,
  sourceContext = TaskOriginContext.MANUAL,
  linkedTicketId = null,
  linkedExpedienteId = null,
  idempotencyKey,
  progress: previousProgress,
}: CreateTaskWithOptionalSchedulingArgs): Promise<CreateTaskWithOptionalSchedulingResult> {
  const progress: TaskSchedulingProgress = { ...previousProgress };

  try {
    return await runSteps();
  } catch (error) {
    throw new TaskSchedulingStepError(error, progress);
  }

  async function runSteps(): Promise<CreateTaskWithOptionalSchedulingResult> {
    // ——— 1. Construir y crear la Task (se salta si ya existe) ———
    const requiresSchedule = SCHEDULING_MODES.includes(values.executionMode);

    if (!progress.task) {
      const dueAtIso =
        values.executionMode === TaskExecutionMode.DUE_DATE ? dueAtToIso(values.dueAt) : null;

      const taskDto: CreateOperationalTaskDto = {
        type: values.type,
        priority: values.priority,
        title: values.title,
        description: null,
        originContext: sourceContext,
        originRefId: linkedExpedienteId ?? null,
        ticketId: linkedTicketId ?? null,
        responsibleType: TaskResponsibleType.USER,
        responsibleRefId: values.responsibleRefId,
        recipientType: values.recipientType,
        recipientRefId: values.recipientRefId?.trim() || null,
        recipientLabel: values.recipientLabel?.trim() || null,
        executionMode: values.executionMode,
        dueAt: dueAtIso,
        scheduledRequired: requiresSchedule,
      };

      progress.task = await tasksApi.create(taskDto, idempotencyKey);
    }
    const task = progress.task;

    // ——— 2. Si no requiere agenda, terminar ———
    if (!requiresSchedule) {
      return { task, event: null };
    }

    // ——— 3. Construir y crear el evento de agenda (se salta si ya existe) ———
    if (!progress.event) {
      const startIso = toIso(values.scheduledDateLocal, values.scheduledStartTimeLocal, timeZone);

      if (!startIso) {
        // No hay fecha válida: la Task ya existe, no se puede crear agenda.
        // El llamador decide si informar al usuario.
        return { task, event: null };
      }

      const endIso = calcEndAt(startIso, values.durationMinutes ?? 60);
      const assignedUserId = values.agendaResponsibleRefId?.trim() || values.responsibleRefId;

      // La OT solo existe en trabajo de campo: el backend rechaza vincularla a otros modos.
      const withWorkOrder =
        values.executionMode === TaskExecutionMode.FIELD_SERVICE &&
        values.createWorkOrder &&
        Boolean(values.workOrderSummary?.trim());

      const eventDto: CreateWfmScheduleEventDto = {
        type: values.scheduleWorkType,
        title: values.title,
        description: null,
        scheduledStartAt: startIso,
        scheduledEndAt: endIso,
        assignedUserId,
        address: values.address?.trim() || null,
        municipality: values.municipality?.trim() || null,
        sector: values.sector?.trim() || null,
        ...parseCoordinates(values.coordinates),
        expedienteId: linkedExpedienteId ?? null,
        ticketId: linkedTicketId ?? null,
        workOrder: withWorkOrder
          ? {
              summary: values.workOrderSummary!.trim(),
              notes: values.workOrderNotes?.trim() || null,
              priority: values.workOrderPriority,
              sourceContext: values.workOrderSourceContext ?? WorkOrderSourceContext.MANUAL,
              sourceRef: values.workOrderSourceRef?.trim() || null,
            }
          : undefined,
      };

      progress.event = await wfmApi.events.create(eventDto);
    }
    const event = progress.event;

    // ——— 4. Vincular evento a Task ———
    if (!progress.eventLinked) {
      await tasksApi.linkScheduleEvent(task.id, { scheduleEventId: event.id });
      progress.eventLinked = true;
    }

    // ——— 5. Vincular OT a Task si el evento creó una ———
    if (event.workOrderId && !progress.workOrderLinked) {
      await tasksApi.linkWorkOrder(task.id, { workOrderId: event.workOrderId });
      progress.workOrderLinked = true;
    }

    return { task, event };
  }
}

/** Intento de envío en curso: su llave y su progreso viven hasta el éxito o el cierre del diálogo. */
export interface TaskSubmitAttempt {
  key: string;
  progress: TaskSchedulingProgress;
}

/**
 * Envía reutilizando la llave y el progreso del intento guardado en `attemptRef`. Al fallar
 * conserva el progreso y relanza el error original; al terminar, descarta el intento.
 * El llamador también pone `attemptRef.current = null` al cerrar el diálogo.
 */
export async function submitTaskWithAttempt(
  attemptRef: { current: TaskSubmitAttempt | null },
  args: Omit<CreateTaskWithOptionalSchedulingArgs, 'idempotencyKey' | 'progress'>,
): Promise<CreateTaskWithOptionalSchedulingResult> {
  const attempt = (attemptRef.current ??= { key: crypto.randomUUID(), progress: {} });
  try {
    const result = await createTaskWithOptionalScheduling({
      ...args,
      idempotencyKey: attempt.key,
      progress: attempt.progress,
    });
    attemptRef.current = null;
    return result;
  } catch (error) {
    if (error instanceof TaskSchedulingStepError) {
      attempt.progress = error.progress;
      throw error.cause;
    }
    throw error;
  }
}

/**
 * Construye el mensaje de confirmación para el usuario.
 */
export function buildOrchestrationFeedback(result: CreateTaskWithOptionalSchedulingResult): string {
  const { task, event } = result;

  if (!event) {
    return `La tarea ${task.taskNumber} quedó creada sin agenda.`;
  }

  const withOt = event.workOrderId ? ' y la orden de trabajo vinculadas.' : ' vinculada.';
  return `La tarea ${task.taskNumber} quedó creada con la agenda${withOt}`;
}
