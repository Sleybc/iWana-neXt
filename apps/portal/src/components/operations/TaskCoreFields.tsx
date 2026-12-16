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
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Input,
  Select,
  cn,
  toneTextVariants,
} from '@iwana/ui';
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

export interface TaskCoreFieldsProps {
  control: Control<TaskIntakeValues>;
  register: UseFormRegister<TaskIntakeValues>;
  watch: UseFormWatch<TaskIntakeValues>;
  setValue: UseFormSetValue<TaskIntakeValues>;
  errors: FieldErrors<TaskIntakeValues>;
  internalAreaOptions: Array<{ value: string; label: string }>;
  /**
   * Etiquetas conocidas de responsables (opcional): solo alimenta la etiqueta
   * del valor precargado (p. ej. el wizard de Programación con el técnico de
   * la franja); NO es un directorio y no dispara ninguna carga (CA-08).
   */
  responsibleLabelById?: Map<string, string> | undefined;
  disabled?: boolean;
}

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

function formatProspectOption(expediente: ExpedienteRecord): SearchablePickerItem {
  return {
    id: expediente.id,
    label: expediente.fullName,
    sublabel:
      expediente.municipality ?? expediente.emailPrimary ?? expediente.documentNumber ?? null,
  };
}

function formatSubscriberOption(subscriber: SubscriberListItem): SearchablePickerItem {
  const label =
    subscriber.commercialName?.trim() ||
    subscriber.businessName?.trim() ||
    formatFullName(subscriber.firstName, subscriber.lastName).trim() ||
    subscriber.email?.trim() ||
    subscriber.documentNumber?.trim() ||
    `Suscriptor ${subscriber.id.slice(0, 8)}`;

  return {
    id: subscriber.id,
    label,
    sublabel: subscriber.city ?? subscriber.email ?? subscriber.documentNumber ?? null,
  };
}

export function TaskCoreFields({
  control,
  register,
  watch,
  setValue,
  errors,
  internalAreaOptions,
  responsibleLabelById,
  disabled = false,
}: TaskCoreFieldsProps) {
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

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Input
        id="task-title"
        label="Título"
        placeholder="Describe la tarea operativa"
        helperText="Usa un verbo de acción y el resultado esperado."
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
            value={field.value}
            onChange={field.onChange}
            options={EXECUTION_MODE_OPTIONS}
            disabled={disabled}
          />
        )}
      />

      <Controller
        control={control}
        name="responsibleRefId"
        render={({ field }) => (
          <OperationsUserPicker
            id="task-responsible"
            label="Responsable"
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
            error={errors.responsibleRefId?.message}
          />
        )}
      />

      {executionMode === TaskExecutionMode.DUE_DATE && (
        <Input
          id="task-due-at"
          type="datetime-local"
          label="Fecha objetivo"
          error={errors.dueAt?.message}
          disabled={disabled}
          {...register('dueAt')}
        />
      )}

      <Controller
        control={control}
        name="recipientType"
        render={({ field }) => (
          <Select
            id="task-recipient-type"
            label="Tipo de destinatario"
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
              <OperationsUserPicker
                id="task-recipient"
                label="Destinatario"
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
                  setSelectedRecipientItem({ label: item.label, sublabel: item.sublabel ?? null });
                }}
                disabled={disabled}
                placeholder="Busca por nombre o correo"
                unavailableTitle="No puedes buscar personas"
                unavailableDescription="Tu perfil no tiene acceso al buscador de personas. Pide a un administrador de tu empresa que registre esta tarea con el destinatario interno correspondiente."
                error={errors.recipientRefId?.message}
              />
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
          <SearchablePicker
            id="task-recipient-search"
            label={
              recipientType === TaskRecipientType.PROSPECT
                ? 'Buscar prospecto'
                : 'Buscar suscriptor'
            }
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

          <Alert variant="primary" icon={<Info />} live="polite">
            <AlertTitle>Se usan registros ya creados</AlertTitle>
            <AlertDescription>
              {recipientType === TaskRecipientType.PROSPECT
                ? 'Las tareas dirigidas a prospectos se vinculan con expedientes existentes del CRM.'
                : 'Las tareas dirigidas a suscriptores se vinculan con registros comerciales existentes. La búsqueda por documento exacto usa otro flujo; aquí se busca por nombre.'}
            </AlertDescription>
          </Alert>

          {errors.recipientRefId?.message && (
            <p className={cn('text-sm', toneTextVariants({ tone: 'error' }))}>
              {errors.recipientRefId.message}
            </p>
          )}
        </div>
      ) : (
        <>
          <Input
            id="task-recipient-label"
            label="Nombre del destinatario"
            placeholder="Nombre del contratista o tercero"
            helperText="Visible para la operación en la tabla y el detalle."
            error={errors.recipientLabel?.message}
            disabled={disabled}
            {...register('recipientLabel')}
          />
          <Input
            id="task-recipient-ref"
            label="Referencia del destinatario"
            placeholder="Contrato, código o referencia externa"
            helperText="Opcional si solo necesitas una etiqueta visible."
            disabled={disabled}
            {...register('recipientRefId')}
          />
        </>
      )}
    </div>
  );
}
