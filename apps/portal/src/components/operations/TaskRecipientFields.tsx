// Tipo de destinatario y destinatario: los comparten «Nueva tarea», «Nueva visita» (a través de
// `TaskCoreFields`) y la edición desde el detalle.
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
import { Info } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle, FormField, Input, Select } from '@iwana/ui';
import { formatFullName, TaskRecipientType, type SubscriberListItem } from '@iwana/shared';
import type { ExpedienteRecord } from '@/lib/api-client';
import { crmApi, subscribersApi } from '@/lib/api-client';
import { SearchablePicker, type SearchablePickerItem } from '@/components/shared/SearchablePicker';
import { OperationsUserPicker } from './OperationsUserPicker';
import { TASK_RECIPIENT_TYPE_LABELS } from './operations-labels';
import type { TaskIntakeValues } from './task-intake-schema';
import { CATALOG_RECIPIENT_TYPES, INTERNAL_RECIPIENT_TYPES } from './task-intake-schema';

export interface TaskRecipientFieldsProps {
  control: Control<TaskIntakeValues>;
  register: UseFormRegister<TaskIntakeValues>;
  watch: UseFormWatch<TaskIntakeValues>;
  setValue: UseFormSetValue<TaskIntakeValues>;
  errors: FieldErrors<TaskIntakeValues>;
  internalAreaOptions: Array<{ value: string; label: string }>;
  disabled?: boolean;
  /** Tipos cuyo buscador no se puede usar; el guardado (`kept`) se conserva y se ve como texto. */
  restriction?: {
    types: readonly TaskRecipientType[];
    kept: Pick<TaskIntakeValues, 'recipientType' | 'recipientRefId' | 'recipientLabel'>;
  };
}

const RECIPIENT_TYPE_OPTIONS = Object.values(TaskRecipientType).map((value) => ({
  value,
  label: TASK_RECIPIENT_TYPE_LABELS[value],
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

export function TaskRecipientFields({
  control,
  register,
  watch,
  setValue,
  errors,
  internalAreaOptions,
  disabled = false,
  restriction,
}: TaskRecipientFieldsProps) {
  const recipientType = watch('recipientType');
  const selectedRecipientRefId = watch('recipientRefId');
  const selectedRecipientLabel = watch('recipientLabel');

  const [selectedRecipientItem, setSelectedRecipientItem] = useState<Pick<
    SearchablePickerItem,
    'label' | 'sublabel'
  > | null>(
    selectedRecipientRefId && selectedRecipientLabel ? { label: selectedRecipientLabel } : null,
  );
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
    <>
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
              const kept = restriction?.kept;
              if (kept && event.target.value === kept.recipientType) {
                setValue('recipientRefId', kept.recipientRefId, { shouldDirty: true });
                setValue('recipientLabel', kept.recipientLabel, { shouldDirty: true });
              }
            }}
            options={RECIPIENT_TYPE_OPTIONS.filter(
              ({ value }) =>
                value === restriction?.kept.recipientType ||
                !restriction?.types.includes(value as TaskRecipientType),
            )}
            disabled={disabled}
          />
        )}
      />

      {restriction?.types.includes(recipientType) ? (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Destinatario: {restriction.kept.recipientLabel || '—'}
        </p>
      ) : INTERNAL_RECIPIENT_TYPES.includes(recipientType) ? (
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
            {...(errors.recipientRefId?.message ? { error: errors.recipientRefId.message } : {})}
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
  );
}
