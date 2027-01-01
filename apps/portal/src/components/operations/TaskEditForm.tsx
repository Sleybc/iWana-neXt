'use client';

import { useEffect, useMemo, useState } from 'react';
import { useForm, type UseFormRegister } from 'react-hook-form';
import { Controller } from 'react-hook-form';
import type { Control, FieldErrors, UseFormSetValue, UseFormWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Alert, AlertDescription, AlertTitle, Input, Select, Textarea } from '@iwana/ui';
import {
  AccessPermissionKey,
  TaskExecutionMode,
  TaskPriority,
  TaskRecipientType,
} from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import { NONEXISTENT_TIME_MESSAGE } from '@/lib/agenda-time';
import { tasksApi, type OperationalTaskRecord } from '@/lib/api-client';
import { TASK_PRIORITY_LABELS } from './operations-labels';
import { TaskRecipientFields } from './TaskRecipientFields';
import {
  buildTaskEditSchema,
  buildTaskUpdate,
  canEditRecipient,
  toTaskEditValues,
  type TaskEditValues,
} from './task-edit';
import { mapTaskActionError } from './task-errors';
import { INTERNAL_AREA_OPTIONS, type TaskIntakeValues } from './task-intake-schema';
import { getTaskRecipientLabel } from './task-recipient-label';

const PRIORITY_OPTIONS = Object.values(TaskPriority).map((value) => ({
  value,
  label: TASK_PRIORITY_LABELS[value],
}));

/** Permiso que pide el buscador de cada tipo de destinatario. */
const SEARCH_PERMISSIONS: Partial<Record<TaskRecipientType, AccessPermissionKey>> = {
  [TaskRecipientType.SUBSCRIBER]: AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
  [TaskRecipientType.PROSPECT]: AccessPermissionKey.CRM_EXPEDIENTES_LIST,
  [TaskRecipientType.INTERNAL_USER]: AccessPermissionKey.USERS_READ,
};

export interface TaskEditFormProps {
  id: string;
  task: OperationalTaskRecord;
  onDirtyChange: (dirty: boolean) => void;
  onSavingChange: (saving: boolean) => void;
  /** `null`: no había nada que cambiar. */
  onSaved: (task: OperationalTaskRecord | null) => void;
}

export function TaskEditForm({
  id,
  task,
  onDirtyChange,
  onSavingChange,
  onSaved,
}: TaskEditFormProps) {
  const timeZone = useOptionalCompanyTimeZone();
  // La base de la comparación es la tarea con la que se abrió el formulario.
  const [initial] = useState(() => toTaskEditValues(task, timeZone));
  const { hasPermission } = usePermissions();
  // Sin permiso de búsqueda no se llama: ese tipo no se ofrece y el actual queda como texto.
  const unsearchable = Object.entries(SEARCH_PERMISSIONS)
    .filter(([, permission]) => !hasPermission(permission))
    .map(([type]) => type as TaskRecipientType);
  const schema = useMemo(() => buildTaskEditSchema(initial), [initial]);
  const [error, setError] = useState<string | null>(null);
  const {
    control,
    register,
    watch,
    setValue,
    setError: setFieldError,
    setFocus,
    handleSubmit,
    formState: { errors, isDirty },
  } = useForm<TaskEditValues>({ resolver: zodResolver(schema), defaultValues: initial });

  useEffect(() => setFocus('title'), [setFocus]);
  useEffect(() => onDirtyChange(isDirty), [isDirty, onDirtyChange]);

  const submit = handleSubmit(async (values) => {
    const { dto, invalidDueAt } = buildTaskUpdate(values, initial, timeZone);
    if (invalidDueAt) {
      setFieldError('dueAt', { type: 'validate', message: NONEXISTENT_TIME_MESSAGE });
      return;
    }
    if (Object.keys(dto).length === 0) {
      onSaved(null);
      return;
    }
    setError(null);
    onSavingChange(true);
    try {
      onSaved(await tasksApi.update(task.id, dto));
    } catch (saveError) {
      setError(
        mapTaskActionError(
          saveError,
          'Revisa los datos. Si la tarea ya está cerrada, no admite cambios.',
        ),
      );
    } finally {
      onSavingChange(false);
    }
  });

  return (
    <form id={id} noValidate className="space-y-4" onSubmit={(event) => void submit(event)}>
      <div role="alert">
        {error ? (
          <Alert variant="error" live="off">
            <AlertTitle as="p">No pudimos guardar los cambios</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </div>
      <Input
        id="task-title"
        label="Título"
        required
        requiredIndicator
        error={errors.title?.message}
        {...register('title')}
      />
      <Textarea
        id="task-description"
        label="Descripción"
        rows={4}
        error={errors.description?.message}
        {...register('description')}
      />
      <Controller
        control={control}
        name="priority"
        render={({ field }) => (
          <Select
            id="task-priority"
            label="Prioridad"
            value={field.value}
            onChange={field.onChange}
            options={PRIORITY_OPTIONS}
          />
        )}
      />
      {initial.executionMode === TaskExecutionMode.DUE_DATE ? (
        <Input
          id="task-due-at"
          type="datetime-local"
          label="Vence"
          required
          requiredIndicator
          disabled={!timeZone}
          error={errors.dueAt?.message}
          {...register('dueAt')}
        />
      ) : null}
      {canEditRecipient(task) ? (
        <TaskRecipientFields
          control={control as unknown as Control<TaskIntakeValues>}
          register={register as unknown as UseFormRegister<TaskIntakeValues>}
          watch={watch as unknown as UseFormWatch<TaskIntakeValues>}
          setValue={setValue as unknown as UseFormSetValue<TaskIntakeValues>}
          errors={errors as FieldErrors<TaskIntakeValues>}
          internalAreaOptions={INTERNAL_AREA_OPTIONS}
          restriction={{ types: unsearchable, kept: initial }}
        />
      ) : (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Destinatario: {getTaskRecipientLabel(task)}
        </p>
      )}
    </form>
  );
}
