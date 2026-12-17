// Sección «Orden de trabajo (opcional)» de «Nueva visita» (spec 2026-12-13 §5.4). La orden existe
// solo en «Trabajo de campo» (CA-TR-15): el interruptor no se pinta en otro modo.
'use client';

import { useId } from 'react';
import { Controller } from 'react-hook-form';
import type { UseFormReturn } from 'react-hook-form';
import { Input, Select, Switch, Textarea } from '@iwana/ui';
import type { WorkOrderPriority, WorkOrderSourceContext } from '@iwana/shared';
import { WORK_ORDER_PRIORITY_OPTIONS, WORK_ORDER_SOURCE_CONTEXT_OPTIONS } from './scheduling-ui';
import type { CreateTaskSchedulingValues } from './visit-create-schema';

export interface WorkOrderFieldsProps {
  form: UseFormReturn<CreateTaskSchedulingValues>;
  disabled?: boolean;
  /** Instalación de CRM: no se pinta «Referencia externa» (su valor es un identificador interno). */
  hideSourceRef?: boolean;
}

export function WorkOrderFields({
  form,
  disabled = false,
  hideSourceRef = false,
}: WorkOrderFieldsProps) {
  const {
    register,
    control,
    watch,
    setValue,
    formState: { errors },
  } = form;
  const createWorkOrder = watch('createWorkOrder');
  const baseId = useId();

  return (
    <>
      <div className="flex items-start justify-between gap-4 md:col-span-2">
        <div className="min-w-0">
          <p
            id={`${baseId}-label`}
            className="text-sm font-medium text-iwana-primary dark:text-white/90"
          >
            Crear orden de trabajo
          </p>
          <p
            id={`${baseId}-help`}
            className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400"
          >
            Genera una orden asociada a esta visita para que el equipo de campo la atienda.
          </p>
        </div>
        <Switch
          checked={createWorkOrder}
          aria-labelledby={`${baseId}-label`}
          aria-describedby={`${baseId}-help`}
          disabled={disabled}
          onCheckedChange={(next) =>
            setValue('createWorkOrder', next, { shouldDirty: true, shouldValidate: true })
          }
        />
      </div>

      {createWorkOrder ? (
        <>
          <Input
            id="work-order-summary"
            label="Resumen de la orden"
            required
            requiredIndicator
            placeholder="Por ejemplo: instalar fibra en la fachada"
            containerClassName="md:col-span-2"
            disabled={disabled}
            {...(errors.workOrderSummary?.message
              ? { error: errors.workOrderSummary.message }
              : {})}
            {...register('workOrderSummary')}
          />

          <Controller
            name="workOrderPriority"
            control={control}
            render={({ field }) => (
              <Select
                id="work-order-priority"
                label="Prioridad"
                value={field.value}
                options={WORK_ORDER_PRIORITY_OPTIONS}
                disabled={disabled}
                onChange={(event) => field.onChange(event.target.value as WorkOrderPriority)}
              />
            )}
          />

          <Controller
            name="workOrderSourceContext"
            control={control}
            render={({ field }) => (
              <Select
                id="work-order-source-context"
                label="Contexto de origen"
                value={field.value}
                options={WORK_ORDER_SOURCE_CONTEXT_OPTIONS}
                disabled={disabled}
                onChange={(event) => field.onChange(event.target.value as WorkOrderSourceContext)}
              />
            )}
          />

          {hideSourceRef ? (
            // Instalación de CRM: el contexto ya dice para quién es; el valor enviado sigue en el formulario.
            <input type="hidden" {...register('workOrderSourceRef')} />
          ) : (
            <Input
              id="work-order-source-ref"
              label="Referencia externa (opcional)"
              placeholder="Por ejemplo: TKT-12345"
              containerClassName="md:col-span-2"
              disabled={disabled}
              {...(errors.workOrderSourceRef?.message
                ? { error: errors.workOrderSourceRef.message }
                : {})}
              {...register('workOrderSourceRef')}
            />
          )}

          <Textarea
            id="work-order-notes"
            label="Notas para campo"
            rows={3}
            containerClassName="md:col-span-2"
            disabled={disabled}
            {...(errors.workOrderNotes?.message ? { error: errors.workOrderNotes.message } : {})}
            {...register('workOrderNotes')}
          />
        </>
      ) : null}
    </>
  );
}
