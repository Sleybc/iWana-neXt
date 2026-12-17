'use client';

import { useCallback, useMemo, useState } from 'react';
import type {
  Control,
  FieldErrors,
  UseFormRegister,
  UseFormSetValue,
  UseFormWatch,
} from 'react-hook-form';
import { Controller } from 'react-hook-form';
import { Alert, AlertDescription, AlertTitle, FormField, Input, Select } from '@iwana/ui';
import {
  formatFullName,
  TaskExecutionMode,
  TaskPriority,
  TaskRecipientType,
  TaskType,
  type SubscriberListItem,
} from '@iwana/shared';
import type { ExpedienteRecord } from '@/lib/api-client';
import { crmApi, subscribersApi } from '@/lib/api-client';

import { SearchablePicker, type SearchablePickerItem } from '@/components/shared/SearchablePicker';
import { OperationsUserPicker } from './OperationsUserPicker';
import {
  TASK_EXECUTION_MODE_LABELS,
  TASK_PRIORITY_LABELS,
  TASK_RECIPIENT_TYPE_LABELS,
  TASK_TYPE_LABELS,
} from './operations-labels';
import type { TaskIntakeValues } from './task-intake-schema';
import { CATALOG_RECIPIENT_TYPES, INTERNAL_RECIPIENT_TYPES } from './task-intake-schema';
import { Info } from 'lucide-react';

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

const RECIPIENT_TYPE_OPTIONS = Object.values(TaskRecipientType).map((value) => ({
  value,
  label: TASK_RECIPIENT_TYPE_LABELS[value],
}));

const EXECUTION_MODE_OPTIONS = Object.values(TaskExecutionMode).map((value) => ({
  value,
  label: TASK_EXECUTION_MODE_LABELS[value],
}));

/** Límite canónico E-4 typeahead (máx. dominio ≤20); no soft-cap silencioso de 6. */
const RECIPIENT_PICKER_LIMIT = 20;

/** CA-TR-06: nombre y, debajo, municipio o tipo; nunca documento, teléfono, dirección ni correo. */
function formatProspectOption(expediente: ExpedienteRecord): SearchablePickerItem {
  return {
    id: expediente.id,
    label: expediente.fullName?.trim() || 'Prospecto',
    sublabel: expediente.municipality?.trim() || 'Prospecto',
  };
}

function formatSubscriberOption(subscriber: SubscriberListItem): SearchablePickerItem {
  const label =
    subscriber.commercialName?.trim() ||
    subscriber.businessName?.trim() ||
    formatFullName(subscriber.firstName, subscriber.lastName).trim() ||
    'Suscriptor';

  return { id: subscriber.id, label, sublabel: subscriber.city?.trim() || 'Suscriptor' };
}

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
  const recipientType = watch('recipientType');
  const selectedRecipientRefId = watch('recipientRefId');
  const selectedRecipientLabel = watch('recipientLabel');

  const [selectedRecipientItem, setSelectedRecipientItem] = useState<Pick<
    SearchablePickerItem,
    'label' | 'sublabel'
  > | null>(
    selectedRecipientRefId && selectedRecipientLabel ? { label: selectedRecipientLabel } : null,
  );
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

  const usesRemoteRecipientLookup = useMemo(
    () => CATALOG_RECIPIENT_TYPES.includes(recipientType),
    [recipientType],
  );

  const recipientResource =
    recipientType === TaskRecipientType.PROSPECT
      ? { singular: 'prospecto', plural: 'prospectos' }
      : { singular: 'suscriptor', plural: 'suscriptores' };

  const searchRecipients = useCallback(
    async (query: string, signal: AbortSignal) => {
      if (recipientType === TaskRecipientType.PROSPECT) {
        const response = await crmApi.listExpedientes(
          {
            search: query,
            limit: RECIPIENT_PICKER_LIMIT,
            view: 'all',
          },
          undefined,
          { signal },
        );
        return {
          items: response.data.map(formatProspectOption),
          total: response.total,
        };
      }

      // F4: el typeahead usa `search` del listado; el API compara nombres, apellidos,
      // razón social, NIT y nombre comercial con ILIKE.
      const response = await subscribersApi.list(
        { search: query, limit: RECIPIENT_PICKER_LIMIT, page: 1 },
        undefined,
        { signal },
      );
      return {
        items: response.data.map(formatSubscriberOption),
        total: response.total,
      };
    },
    [recipientType],
  );

  const clearRecipient = useCallback(() => {
    setValue('recipientRefId', '', { shouldDirty: true, shouldValidate: true });
    setValue('recipientLabel', '', { shouldDirty: true, shouldValidate: true });
    setSelectedRecipientItem(null);
  }, [setValue]);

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

          <Controller
            control={control}
            name="recipientType"
            render={({ field }) => (
              <Select
                id="task-recipient-type"
                label="Tipo de destinatario"
                required
                requiredIndicator
                value={field.value}
                onChange={(event) => {
                  field.onChange(event);
                  clearRecipient();
                }}
                options={RECIPIENT_TYPE_OPTIONS}
                disabled={disabled}
              />
            )}
          />

          {INTERNAL_RECIPIENT_TYPES.includes(recipientType) ? (
            recipientType === TaskRecipientType.INTERNAL_USER ? (
              <Controller
                control={control}
                name="recipientRefId"
                render={({ field }) => (
                  <FormField
                    label="Destinatario"
                    required
                    {...(errors.recipientRefId?.message
                      ? { error: errors.recipientRefId.message }
                      : {})}
                  >
                    <OperationsUserPicker
                      id="task-recipient"
                      value={field.value || null}
                      selectedItem={selectedRecipientItem}
                      onChange={(item) => {
                        if (!item) {
                          clearRecipient();
                          return;
                        }
                        setValue('recipientRefId', item.id, {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                        setValue('recipientLabel', item.label, {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                        setSelectedRecipientItem({
                          label: item.label,
                          sublabel: item.sublabel ?? null,
                        });
                      }}
                      disabled={disabled}
                      placeholder="Busca por nombre o correo"
                      unavailableTitle="No puedes buscar personas"
                      unavailableDescription="Tu perfil no tiene acceso al buscador de personas. Pide a un administrador de tu empresa que registre esta tarea con el destinatario interno correspondiente."
                    />
                  </FormField>
                )}
              />
            ) : (
              <Controller
                control={control}
                name="recipientRefId"
                render={({ field }) => (
                  <Select
                    id="task-recipient"
                    label="Destinatario"
                    required
                    requiredIndicator
                    value={field.value}
                    onChange={field.onChange}
                    options={internalAreaOptions}
                    placeholder="Selecciona destinatario"
                    disabled={disabled}
                    {...(errors.recipientRefId?.message
                      ? { error: errors.recipientRefId.message }
                      : {})}
                  />
                )}
              />
            )
          ) : usesRemoteRecipientLookup ? (
            <div className="space-y-3 md:col-span-2">
              <FormField
                label={
                  recipientType === TaskRecipientType.PROSPECT
                    ? 'Buscar prospecto'
                    : 'Buscar suscriptor'
                }
                required
                {...(errors.recipientRefId?.message
                  ? { error: errors.recipientRefId.message }
                  : {})}
              >
                <SearchablePicker
                  id="task-recipient-search"
                  resource={recipientResource}
                  value={selectedRecipientRefId || null}
                  selectedItem={selectedRecipientItem}
                  onChange={(item) => {
                    if (!item) {
                      clearRecipient();
                      return;
                    }
                    setValue('recipientRefId', item.id, {
                      shouldDirty: true,
                      shouldValidate: true,
                    });
                    setValue('recipientLabel', item.label, {
                      shouldDirty: true,
                      shouldValidate: true,
                    });
                    setSelectedRecipientItem({ label: item.label, sublabel: item.sublabel });
                  }}
                  onSearch={searchRecipients}
                  placeholder={
                    recipientType === TaskRecipientType.PROSPECT
                      ? 'Nombre, documento o correo del prospecto'
                      : 'Nombre o razón social del suscriptor'
                  }
                  disabled={disabled}
                  labels={{
                    empty: (resource) => `No hay ${resource.plural} que coincidan`,
                    error: (resource) =>
                      recipientType === TaskRecipientType.PROSPECT
                        ? 'No fue posible consultar prospectos del CRM.'
                        : `No fue posible cargar ${resource.plural}.`,
                  }}
                />
              </FormField>

              <Alert variant="primary" icon={<Info />} live="polite">
                <AlertTitle>Se usan registros ya creados</AlertTitle>
                <AlertDescription>
                  {recipientType === TaskRecipientType.PROSPECT
                    ? 'Las tareas dirigidas a prospectos se vinculan con expedientes existentes del CRM.'
                    : 'Las tareas dirigidas a suscriptores se vinculan con registros comerciales existentes. La búsqueda por documento exacto usa otro flujo; aquí se busca por nombre.'}
                </AlertDescription>
              </Alert>
            </div>
          ) : (
            <>
              <Input
                id="task-recipient-label"
                label="Nombre del destinatario"
                required
                requiredIndicator
                placeholder="Nombre del contratista o tercero"
                helperText="Se ve en la bandeja y en el detalle de la tarea."
                error={errors.recipientLabel?.message}
                disabled={disabled}
                {...register('recipientLabel')}
              />
              <Input
                id="task-recipient-ref"
                label="Referencia externa"
                placeholder="Contrato, código u otra referencia"
                helperText="Contrato, código u otra referencia del tercero."
                disabled={disabled}
                {...register('recipientRefId')}
              />
            </>
          )}
        </>
      ) : null}
    </>
  );
}
