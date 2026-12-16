'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  FormStatus,
  SegmentedControl,
} from '@iwana/ui';
import { Info } from 'lucide-react';
import {
  TaskExecutionMode,
  TaskOriginContext,
  TaskResponsibleType,
  TaskType,
  TaskPriority,
  TaskRecipientType,
} from '@iwana/shared';
import { useCompanyTimeZone } from '@/components/shared/company-zone';
import { dateTimeLocalToExactZonedIso, NONEXISTENT_TIME_MESSAGE } from '@/lib/agenda-time';
import type { CreateOperationalTaskDto } from '@/lib/api-client';
import { TaskCoreFields } from './TaskCoreFields';
import type { TaskIntakeValues } from './task-intake-schema';
import { taskIntakeSchema, INTERNAL_RECIPIENT_TYPES } from './task-intake-schema';
import type { VisitRequestNextAction } from '@/components/scheduling/visit-request-origin-orchestration';

export type TaskSchedulingFollowUpAction = VisitRequestNextAction;

export interface TaskFormSubmitOptions {
  followUpAction?: TaskSchedulingFollowUpAction | null;
}

export interface TaskFormProps {
  internalAreaOptions: Array<{ value: string; label: string }>;
  initialTicketId?: string | null;
  initialOriginContext?: TaskOriginContext;
  onSubmit: (payload: CreateOperationalTaskDto, options?: TaskFormSubmitOptions) => Promise<void>;
  /** Salida secundaria del pie de creación (UX spec §4.6/§5.4.3). */
  onCancel: () => void;
  isSubmitting: boolean;
  error: string | null;
}

function getScheduledRequired(executionMode: TaskExecutionMode): boolean {
  return [TaskExecutionMode.SCHEDULED, TaskExecutionMode.FIELD_SERVICE].includes(executionMode);
}

function buildDefaultValues() {
  return {
    title: '',
    type: TaskType.INTERNAL_OPERATION,
    priority: TaskPriority.NORMAL,
    executionMode: TaskExecutionMode.IMMEDIATE,
    dueAt: '',
    responsibleRefId: '',
    recipientType: TaskRecipientType.INTERNAL_AREA,
    recipientRefId: '',
    recipientLabel: '',
  };
}

export function TaskForm({
  internalAreaOptions,
  initialTicketId,
  initialOriginContext,
  onSubmit,
  onCancel,
  isSubmitting,
  error,
}: TaskFormProps) {
  // La fecha objetivo se escribe y se guarda en la hora de la empresa, no en la del navegador.
  const timeZone = useCompanyTimeZone();
  const [followUpAction, setFollowUpAction] = useState<TaskSchedulingFollowUpAction | null>(null);
  const {
    control,
    register,
    handleSubmit,
    reset,
    setError,
    setValue,
    watch,
    formState: { errors },
  } = useForm<TaskIntakeValues>({
    resolver: zodResolver(taskIntakeSchema),
    defaultValues: buildDefaultValues(),
  });

  const executionMode = watch('executionMode');

  const submit = handleSubmit(async (values) => {
    // Una fecha y hora inexistentes (p. ej. el salto del cambio de horario) se avisan en el campo y no se envían.
    const dueAt = values.dueAt?.trim()
      ? dateTimeLocalToExactZonedIso(values.dueAt, timeZone)
      : null;
    if (dueAt === undefined) {
      setError('dueAt', { type: 'validate', message: NONEXISTENT_TIME_MESSAGE });
      return;
    }

    // El destinatario interno de área mantiene el catálogo estático; el de
    // usuario interno fija su etiqueta en el picker (TaskCoreFields).
    const recipientLabel = INTERNAL_RECIPIENT_TYPES.includes(values.recipientType)
      ? values.recipientType === TaskRecipientType.INTERNAL_USER
        ? values.recipientLabel?.trim() || null
        : (internalAreaOptions.find((option) => option.value === values.recipientRefId)?.label ??
          null)
      : values.recipientLabel?.trim() || null;

    await onSubmit(
      {
        type: values.type,
        priority: values.priority,
        title: values.title.trim(),
        originContext:
          initialTicketId && initialOriginContext ? initialOriginContext : TaskOriginContext.MANUAL,
        ticketId: initialTicketId ?? null,
        responsibleType: TaskResponsibleType.USER,
        responsibleRefId: values.responsibleRefId,
        recipientType: values.recipientType,
        recipientRefId: values.recipientRefId?.trim() ? values.recipientRefId.trim() : null,
        recipientLabel,
        executionMode: values.executionMode,
        dueAt,
        scheduledRequired: getScheduledRequired(values.executionMode),
      },
      getScheduledRequired(values.executionMode) ? { followUpAction } : undefined,
    );

    setFollowUpAction(null);
    reset(buildDefaultValues());
  });

  return (
    <form className="space-y-5" onSubmit={(event) => void submit(event)}>
      <TaskCoreFields
        control={control}
        register={register}
        watch={watch}
        setValue={setValue}
        errors={errors}
        internalAreaOptions={internalAreaOptions}
        disabled={isSubmitting}
      />

      {getScheduledRequired(executionMode) && (
        <Alert variant="primary" icon={<Info />} live="off">
          <AlertTitle>Esta tarea requiere coordinación de visita.</AlertTitle>
          <AlertDescription>
            Después de crearla, elige si deseas agendar de una vez o dejarla en pendientes.
          </AlertDescription>
          <SegmentedControl
            aria-label="Cómo seguir después de crear la tarea"
            className="mt-3"
            value={followUpAction ?? ''}
            onValueChange={(value) => setFollowUpAction(value as TaskSchedulingFollowUpAction)}
            options={[
              { value: 'schedule-now', label: 'Agendar ahora' },
              { value: 'send-to-pending', label: 'Enviar a pendientes' },
            ]}
          />
        </Alert>
      )}

      <FormStatus
        status={error ? 'error' : 'idle'}
        message={
          error ? (
            <>
              <span>No fue posible crear la tarea.</span> <span>{error}</span>
            </>
          ) : undefined
        }
      />

      {/* Pie de creación: dos acciones visibles — «Cancelar» (secundaria) y
          «Crear tarea» (primaria, con estado de envío) — (UX spec §4.6). */}
      <div className="flex justify-end gap-3">
        <Button type="button" variant="secondary" disabled={isSubmitting} onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Creando...' : 'Crear tarea'}
        </Button>
      </div>
    </form>
  );
}
