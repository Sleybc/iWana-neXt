'use client';

import { useState } from 'react';
import type {
  Control,
  FieldErrors,
  UseFormRegister,
  UseFormSetValue,
  UseFormWatch,
} from 'react-hook-form';
import { Controller } from 'react-hook-form';
import { FormField, Input, Select } from '@iwana/ui';
import { TaskExecutionMode, TaskPriority, TaskType } from '@iwana/shared';

import type { SearchablePickerItem } from '@/components/shared/SearchablePicker';
import { OperationsUserPicker } from './OperationsUserPicker';
import {
  TASK_EXECUTION_MODE_LABELS,
  TASK_PRIORITY_LABELS,
  TASK_TYPE_LABELS,
} from './operations-labels';
import type { TaskIntakeValues } from './task-intake-schema';
import { TaskRecipientFields } from './TaskRecipientFields';

export interface TaskCoreFieldsProps<T extends TaskIntakeValues = TaskIntakeValues> {
  control: Control<T>;
  register: UseFormRegister<T>;
  watch: UseFormWatch<T>;
  setValue: UseFormSetValue<T>;
  errors: FieldErrors<T>;
  /**
   * Qué grupo de campos pinta, para repartirlos en las tarjetas de la página: «Nueva tarea» separa
   * «Datos de la tarea» y «Responsable y destinatario»; «Nueva visita» pinta los 9 en «Tarea».
   */
  parts?: 'all' | 'task' | 'responsible';
  internalAreaOptions: Array<{ value: string; label: string }>;
  /**
   * Etiquetas conocidas de responsables (opcional): solo alimenta la etiqueta
   * del valor precargado (p. ej. el wizard de Programación con el técnico de
   * la franja); NO es un directorio y no dispara ninguna carga (CA-08).
   */
  responsibleLabelById?: Map<string, string> | undefined;
  disabled?: boolean;
}

/** La ayuda del modo dice qué cambia al elegirlo. */
const EXECUTION_MODE_HELP: Record<TaskExecutionMode, string> = {
  [TaskExecutionMode.IMMEDIATE]: 'Se trabaja de inmediato, sin fecha ni visita.',
  [TaskExecutionMode.DUE_DATE]: 'Se trabaja antes de la fecha de vencimiento que elijas.',
  [TaskExecutionMode.SCHEDULED]: 'Se coordina una visita con día y hora.',
  [TaskExecutionMode.FIELD_SERVICE]:
    'Se atiende en el sitio del cliente; puede llevar una orden de trabajo.',
};

const TYPE_OPTIONS = Object.values(TaskType).map((value) => ({
  value,
  label: TASK_TYPE_LABELS[value],
}));

const PRIORITY_OPTIONS = Object.values(TaskPriority).map((value) => ({
  value,
  label: TASK_PRIORITY_LABELS[value],
}));

const EXECUTION_MODE_OPTIONS = Object.values(TaskExecutionMode).map((value) => ({
  value,
  label: TASK_EXECUTION_MODE_LABELS[value],
}));

export function TaskCoreFields<T extends TaskIntakeValues = TaskIntakeValues>({
  control: formControl,
  register: formRegister,
  watch: formWatch,
  setValue: formSetValue,
  errors: formErrors,
  parts = 'all',
  internalAreaOptions,
  responsibleLabelById,
  disabled = false,
}: TaskCoreFieldsProps<T>) {
  // Los 9 campos son los mismos en «Nueva tarea» y «Nueva visita»; el formulario de la visita solo
  // añade campos propios. Esta es la única vista de ese subconjunto (los nombres no cambian).
  const control = formControl as unknown as Control<TaskIntakeValues>;
  const register = formRegister as unknown as UseFormRegister<TaskIntakeValues>;
  const watch = formWatch as unknown as UseFormWatch<TaskIntakeValues>;
  const setValue = formSetValue as unknown as UseFormSetValue<TaskIntakeValues>;
  const errors = formErrors as unknown as FieldErrors<TaskIntakeValues>;

  const executionMode = watch('executionMode');
  const initialResponsibleRefId = watch('responsibleRefId');
  const [selectedResponsibleItem, setSelectedResponsibleItem] = useState<Pick<
    SearchablePickerItem,
    'label' | 'sublabel'
  > | null>(() => {
    if (!initialResponsibleRefId) {
      return null;
    }
    return {
      label: responsibleLabelById?.get(initialResponsibleRefId) ?? initialResponsibleRefId,
    };
  });

  const showTask = parts !== 'responsible';
  const showResponsible = parts !== 'task';

  return (
    <>
      {showTask ? (
        <>
          <Input
            id="task-title"
            label="Título"
            required
            requiredIndicator
            placeholder="Describe la tarea operativa"
            helperText="Usa un verbo y el resultado esperado."
            error={errors.title?.message}
            containerClassName="md:col-span-2"
            disabled={disabled}
            {...register('title')}
          />

          <Controller
            control={control}
            name="type"
            render={({ field }) => (
              <Select
                id="task-type"
                label="Tipo"
                required
                requiredIndicator
                value={field.value}
                onChange={field.onChange}
                options={TYPE_OPTIONS}
                disabled={disabled}
              />
            )}
          />

          <Controller
            control={control}
            name="priority"
            render={({ field }) => (
              <Select
                id="task-priority"
                label="Prioridad"
                required
                requiredIndicator
                value={field.value}
                onChange={field.onChange}
                options={PRIORITY_OPTIONS}
                disabled={disabled}
              />
            )}
          />

          <Controller
            control={control}
            name="executionMode"
            render={({ field }) => (
              <Select
                id="task-execution-mode"
                label="Modo de ejecución"
                required
                requiredIndicator
                helperText={EXECUTION_MODE_HELP[field.value]}
                value={field.value}
                onChange={field.onChange}
                options={EXECUTION_MODE_OPTIONS}
                disabled={disabled}
              />
            )}
          />

          {executionMode === TaskExecutionMode.DUE_DATE && (
            <Input
              id="task-due-at"
              type="datetime-local"
              label="Vence"
              required
              requiredIndicator
              error={errors.dueAt?.message}
              disabled={disabled}
              {...register('dueAt')}
            />
          )}
        </>
      ) : null}

      {showResponsible ? (
        <>
          <Controller
            control={control}
            name="responsibleRefId"
            render={({ field }) => (
              <FormField
                label="Responsable"
                required
                {...(errors.responsibleRefId?.message
                  ? { error: errors.responsibleRefId.message }
                  : {})}
              >
                <OperationsUserPicker
                  id="task-responsible"
                  value={field.value || null}
                  selectedItem={selectedResponsibleItem}
                  onChange={(item) => {
                    field.onChange(item ? item.id : '');
                    setSelectedResponsibleItem(
                      item ? { label: item.label, sublabel: item.sublabel ?? null } : null,
                    );
                  }}
                  disabled={disabled}
                  placeholder="Busca por nombre o correo"
                  unavailableTitle="No puedes buscar personas"
                  unavailableDescription="Tu perfil no tiene acceso al buscador de personas. Pide a un administrador de tu empresa que cree o asigne esta tarea."
                />
              </FormField>
            )}
          />

          <TaskRecipientFields
            control={control}
            register={register}
            watch={watch}
            setValue={setValue}
            errors={errors}
            internalAreaOptions={internalAreaOptions}
            disabled={disabled}
          />
        </>
      ) : null}
    </>
  );
}
