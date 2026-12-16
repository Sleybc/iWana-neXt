'use client';

import type { UseFormReturn } from 'react-hook-form';
import { Controller } from 'react-hook-form';
import { Checkbox, Input, Select, Textarea } from '@iwana/ui';
import { WorkOrderPriority, WorkOrderSourceContext } from '@iwana/shared';
import { WORK_ORDER_PRIORITY_OPTIONS, WORK_ORDER_SOURCE_CONTEXT_OPTIONS } from './scheduling-ui';

export interface TaskOperationalFollowUpStepProps {
  form: UseFormReturn<any>;
}

export function TaskOperationalFollowUpStep({ form }: TaskOperationalFollowUpStepProps) {
  const {
    register,
    control,
    watch,
    formState: { errors },
  } = form;

  const createWorkOrder = watch('createWorkOrder');

  return (
    <div className="space-y-4">
      <section className="space-y-4 rounded-2xl border border-line bg-white p-4 dark:border-dark-border dark:bg-dark-surface-2">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-iwana-primary dark:text-white">
              Continuidad operativa
            </h3>
            <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              ¿Deseas generar una orden de trabajo asociada a esta tarea?
            </p>
          </div>
          <Checkbox
            id="create-work-order-checkbox"
            label="Crear orden de trabajo"
            {...register('createWorkOrder')}
          />
        </div>

        {createWorkOrder && (
          <div className="mt-4 space-y-4 border-t border-line-subtle pt-4 dark:border-dark-border-2">
            <Input
              id="work-order-summary"
              label="Resumen de la orden"
              requiredIndicator
              placeholder="Ej. Realizar instalación de fibra en fachada"
              {...(errors.workOrderSummary?.message
                ? { error: String(errors.workOrderSummary.message) }
                : {})}
              {...register('workOrderSummary')}
            />

            <div className="grid gap-4 md:grid-cols-2">
              <Controller
                name="workOrderPriority"
                control={control}
                render={({ field }) => (
                  <Select
                    id="work-order-priority"
                    label="Prioridad"
                    value={field.value}
                    options={WORK_ORDER_PRIORITY_OPTIONS}
                    onChange={(event) => field.onChange(event.target.value as WorkOrderPriority)}
                    {...(errors.workOrderPriority?.message
                      ? { error: String(errors.workOrderPriority.message) }
                      : {})}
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
                    onChange={(event) =>
                      field.onChange(event.target.value as WorkOrderSourceContext)
                    }
                    {...(errors.workOrderSourceContext?.message
                      ? { error: String(errors.workOrderSourceContext.message) }
                      : {})}
                  />
                )}
              />
            </div>

            <Input
              id="work-order-source-ref"
              label="Referencia externa de origen (Opcional)"
              placeholder="Ej. TKT-12345"
              {...(errors.workOrderSourceRef?.message
                ? { error: String(errors.workOrderSourceRef.message) }
                : {})}
              {...register('workOrderSourceRef')}
            />

            <Textarea
              id="work-order-notes"
              label="Notas / Instrucciones de campo"
              rows={3}
              {...(errors.workOrderNotes?.message
                ? { error: String(errors.workOrderNotes.message) }
                : {})}
              {...register('workOrderNotes')}
            />
          </div>
        )}
      </section>
    </div>
  );
}
