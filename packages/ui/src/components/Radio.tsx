'use client';

import * as React from 'react';
import { interactiveFocusClassName } from '../focus';
import { fieldLabelClassName } from '../lib/field-parts';
import { cn } from '../lib/utils';

/**
 * Radio y grupo del sistema iWana neXt (contrato DS 2026-12-08 §3.41.3). `Radio` envuelve el
 * `<input type="radio">` nativo (teclado, flechas y formularios del navegador intactos) sin
 * apariencia propia: marcado = disco lleno y libre = vacío, también en oscuro. Dentro de un
 * `RadioGroup` toma `name`, `checked` y el cambio del grupo; fuera de uno (la fila de una tabla que
 * ya es `role="radiogroup"`) acepta los atributos nativos del `input`, como `Checkbox`.
 */
interface RadioGroupContextValue {
  name: string;
  value: string | undefined;
  onValueChange: (value: string) => void;
  disabled: boolean;
  invalid: boolean;
  appearance: 'default' | 'chip';
}

const RadioGroupContext = React.createContext<RadioGroupContextValue | null>(null);

export interface RadioProps extends Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'type' | 'children' | 'size' | 'value' | 'className'
> {
  value: string;
  /** Texto visible a la derecha, dentro de la misma etiqueta (clic y zona táctil incluidos). */
  label?: React.ReactNode;
  /** Texto de apoyo bajo la etiqueta; forma parte del mismo `label`. */
  description?: React.ReactNode;
  /** Obligatorio si no hay `label` (la celda de una tabla). */
  'aria-label'?: string;
}

const Radio = React.forwardRef<HTMLInputElement, RadioProps>(
  ({ value, label, description, disabled, onChange, checked, name, ...props }, ref) => {
    const group = React.useContext(RadioGroupContext);
    const isDisabled = Boolean(group?.disabled || disabled);
    const groupProps = group
      ? {
          name: group.name,
          checked: group.value === value,
          onChange: () => group.onValueChange(value),
          ...(group.invalid ? { 'aria-invalid': true } : {}),
        }
      : { name, checked, onChange };

    // Píldora: el `input` nativo cubre la etiqueta sin verse; teclado y flechas siguen intactos.
    if (group?.appearance === 'chip') {
      return (
        <label
          className={cn(
            'relative inline-flex min-h-9 items-center rounded-full border px-3.5 text-sm transition-colors pointer-coarse:min-h-11',
            'border-line-control bg-white text-iwana-neutral-800 dark:bg-dark-surface-2 dark:text-iwana-neutral-300',
            'has-checked:border-iwana-primary has-checked:bg-iwana-primary has-checked:font-semibold has-checked:text-white',
            'dark:has-checked:border-iwana-primary-300 dark:has-checked:bg-iwana-primary-500 dark:has-checked:text-white',
            'has-focus-visible:ring-2 has-focus-visible:ring-focus has-focus-visible:ring-offset-2',
            group.invalid && 'border-error-600 dark:border-error-400',
            isDisabled
              ? 'cursor-not-allowed opacity-50'
              : 'cursor-pointer hover:border-iwana-neutral-700 dark:hover:border-iwana-neutral-400',
          )}
        >
          <input
            ref={ref}
            type="radio"
            value={value}
            disabled={isDisabled}
            className="absolute inset-0 m-0 size-full cursor-pointer appearance-none rounded-full outline-none disabled:cursor-not-allowed"
            {...props}
            {...groupProps}
          />
          {label}
        </label>
      );
    }

    return (
      <label
        className={cn(
          'inline-flex items-start rounded-lg transition-colors',
          isDisabled
            ? 'cursor-not-allowed'
            : 'cursor-pointer hover:bg-iwana-surface-soft dark:hover:bg-dark-surface-3',
        )}
      >
        {/* Zona de 32 px (44 con puntero grueso) alrededor del círculo de 20 px. */}
        <span className="relative grid size-8 shrink-0 place-items-center pointer-coarse:size-11">
          <input
            ref={ref}
            type="radio"
            value={value}
            disabled={isDisabled}
            className={cn(
              'peer size-5 shrink-0 cursor-pointer appearance-none rounded-full border border-line-control bg-white transition-colors',
              'disabled:cursor-not-allowed disabled:opacity-50',
              'dark:bg-dark-surface-3',
              'checked:border-iwana-primary dark:checked:border-iwana-primary-300',
              'aria-invalid:border-error-600 dark:aria-invalid:border-error-400',
              interactiveFocusClassName,
            )}
            {...props}
            {...groupProps}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute hidden size-2.5 rounded-full bg-iwana-primary peer-checked:block peer-disabled:opacity-50 dark:bg-iwana-primary-300"
          />
        </span>
        {label || description ? (
          <span
            className={cn('min-w-0 py-1.5 pr-2 pointer-coarse:py-3', isDisabled && 'opacity-50')}
          >
            {label ? (
              <span className="block text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                {label}
              </span>
            ) : null}
            {description ? (
              <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {description}
              </span>
            ) : null}
          </span>
        ) : null}
      </label>
    );
  },
);
Radio.displayName = 'Radio';

export interface RadioGroupProps {
  /** Título visible del grupo: es su nombre accesible. Sin él, `aria-label`. */
  legend?: React.ReactNode;
  'aria-label'?: string;
  /** Un `name` por grupo; sin él se genera uno. */
  name?: string;
  value: string | undefined;
  onValueChange: (value: string) => void;
  orientation?: 'vertical' | 'horizontal';
  disabled?: boolean;
  invalid?: boolean;
  'aria-describedby'?: string;
  /** `chip`: opciones como píldoras en filas (sin círculo ni `description`). */
  appearance?: 'default' | 'chip';
  children: React.ReactNode;
}

function RadioGroup({
  legend,
  'aria-label': ariaLabel,
  name,
  value,
  onValueChange,
  orientation = 'vertical',
  disabled = false,
  invalid = false,
  'aria-describedby': ariaDescribedBy,
  appearance = 'default',
  children,
}: RadioGroupProps) {
  const id = React.useId();
  const context = React.useMemo(
    () => ({ name: name ?? `${id}-group`, value, onValueChange, disabled, invalid, appearance }),
    [name, id, value, onValueChange, disabled, invalid, appearance],
  );

  return (
    <fieldset
      role="radiogroup"
      disabled={disabled}
      aria-label={legend ? undefined : ariaLabel}
      aria-labelledby={legend ? `${id}-legend` : undefined}
      aria-describedby={ariaDescribedBy}
      aria-invalid={invalid ? true : undefined}
      className="m-0 min-w-0 border-0 p-0"
    >
      {legend ? (
        <legend id={`${id}-legend`} className={cn('float-left w-full p-0', fieldLabelClassName)}>
          {legend}
        </legend>
      ) : null}
      <RadioGroupContext.Provider value={context}>
        <div
          className={cn(
            'clear-both flex',
            appearance === 'chip'
              ? 'flex-row flex-wrap gap-2 pt-1.5'
              : orientation === 'horizontal'
                ? 'flex-row flex-wrap gap-x-4'
                : 'flex-col',
          )}
        >
          {children}
        </div>
      </RadioGroupContext.Provider>
    </fieldset>
  );
}
RadioGroup.displayName = 'RadioGroup';

export { Radio, RadioGroup };
