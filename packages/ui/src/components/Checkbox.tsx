// packages/ui/src/components/Checkbox.tsx
'use client';

import * as React from 'react';
import { Check, Minus } from 'lucide-react';
import { interactiveFocusClassName } from '../focus';
import { mergeAriaDescribedBy } from '../lib/aria';
import {
  FieldError,
  FieldHint,
  fieldLabelClassName,
  type FieldErrorOrigin,
} from '../lib/field-parts';
import { cn } from '../lib/utils';

/**
 * Casilla del sistema iWana neXt (contrato DS 2026-12-08 §3.15 «Checkbox»; grupo en §3.13 y §3.30).
 * Es el `<input type="checkbox">` nativo (teclado, Espacio, formularios) sin apariencia propia; la
 * marca es un icono hermano. El nombre accesible lo pone quien la usa: `label` visible,
 * `aria-label` o `aria-labelledby`. `indeterminate` se asigna por propiedad, nunca por atributo.
 */
export type CheckboxSize = 'md' | 'lg';

export interface CheckboxProps extends Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'type' | 'children' | 'size'
> {
  /** Estado mixto (casilla maestra con algunas hijas marcadas): guion en lugar de visto. */
  indeterminate?: boolean;
  /** Texto visible a la derecha, dentro de la misma etiqueta (clic y zona táctil incluidos). */
  label?: React.ReactNode;
  labelClassName?: string;
  /** `lg` (v2.39): zona de toque `size-11` con cualquier puntero, solo si un CA exige 44; la casilla sigue en 20 px. */
  size?: CheckboxSize | undefined;
}

const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  (
    { indeterminate = false, label, className, labelClassName, disabled, size = 'md', ...props },
    ref,
  ) => {
    const inputRef = React.useRef<HTMLInputElement | null>(null);
    const setRef = React.useCallback(
      (node: HTMLInputElement | null) => {
        inputRef.current = node;
        if (typeof ref === 'function') ref(node);
        else if (ref) ref.current = node;
      },
      [ref],
    );

    // Sin dependencias: un clic nativo borra `indeterminate` del DOM aunque la prop no cambie.
    React.useEffect(() => {
      if (inputRef.current) inputRef.current.indeterminate = indeterminate;
    });

    const Mark = indeterminate ? Minus : Check;

    return (
      <label
        className={cn(
          'inline-flex items-center rounded-lg',
          disabled ? 'cursor-not-allowed' : 'cursor-pointer',
          className,
        )}
      >
        {/* Zona de 32 px (44 táctil; `lg`, 44 siempre) alrededor de la casilla de 20 px. */}
        <span
          className={cn(
            'relative grid shrink-0 place-items-center',
            size === 'lg' ? 'size-11' : 'size-8 pointer-coarse:size-11',
          )}
        >
          <input
            ref={setRef}
            type="checkbox"
            disabled={disabled}
            className={cn(
              'peer size-5 shrink-0 cursor-pointer appearance-none rounded-sm border border-line-control bg-white transition-colors',
              'hover:border-iwana-neutral-700 disabled:cursor-not-allowed disabled:opacity-50',
              'dark:bg-dark-surface-3 dark:hover:border-iwana-neutral-400',
              'checked:border-iwana-primary checked:bg-iwana-primary checked:hover:border-iwana-primary',
              'indeterminate:border-iwana-primary indeterminate:bg-iwana-primary indeterminate:hover:border-iwana-primary',
              'dark:checked:border-iwana-primary-300 dark:checked:bg-iwana-primary-300 dark:checked:hover:border-iwana-primary-300',
              'dark:indeterminate:border-iwana-primary-300 dark:indeterminate:bg-iwana-primary-300 dark:indeterminate:hover:border-iwana-primary-300',
              'aria-invalid:border-error-600 aria-invalid:hover:border-error-600 dark:aria-invalid:border-error-400 dark:aria-invalid:hover:border-error-400',
              interactiveFocusClassName,
            )}
            {...props}
          />
          <Mark
            strokeWidth={3.5}
            aria-hidden="true"
            className="pointer-events-none absolute hidden size-3.5 text-white peer-checked:block peer-indeterminate:block peer-disabled:opacity-50 dark:text-iwana-primary"
          />
        </span>
        {label ? (
          <span
            className={cn(
              'pr-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300',
              disabled && 'opacity-50',
              labelClassName,
            )}
          >
            {label}
          </span>
        ) : null}
      </label>
    );
  },
);
Checkbox.displayName = 'Checkbox';

const noop = () => undefined;

export interface CheckboxGroupOption {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
}

export interface CheckboxGroupProps {
  /** Título del grupo: es el nombre accesible del `fieldset`. */
  legend: React.ReactNode;
  options: readonly CheckboxGroupOption[];
  value: readonly string[];
  onValueChange: (next: string[]) => void;
  /** Con `required` el grupo no valida vacío (control `.sr-only`); el `*` lo pinta la leyenda. */
  required?: boolean;
  /** `name` del control único de validación (valores unidos por coma). */
  name?: string;
  helperText?: React.ReactNode;
  error?: React.ReactNode;
  errorOrigin?: FieldErrorOrigin;
  disabled?: boolean;
  className?: string;
  /** Vale para todas sus casillas (v2.39). */
  size?: CheckboxSize | undefined;
}

/**
 * Grupo de casillas (§3.13, §3.30). Lleva un control `.sr-only` de validación (valor único para
 * validar, vaciar y comparar el grupo) que vive dentro del `fieldset` posicionado (`relative`):
 * sin eso, el control absoluto se ancla a `body` y desborda la página (riesgo 149).
 */
function CheckboxGroup({
  legend,
  options,
  value,
  onValueChange,
  required,
  name,
  helperText,
  error,
  errorOrigin,
  disabled,
  className,
  size,
}: CheckboxGroupProps) {
  const id = React.useId();
  const describedBy = mergeAriaDescribedBy(
    error ? `${id}-error` : helperText ? `${id}-helper` : undefined,
  );

  const toggle = (optionValue: string, checked: boolean) =>
    onValueChange(
      checked
        ? [...value.filter((item) => item !== optionValue), optionValue]
        : value.filter((item) => item !== optionValue),
    );

  return (
    <fieldset
      disabled={disabled}
      aria-describedby={describedBy}
      aria-invalid={error ? true : undefined}
      className={cn('relative m-0 flex min-w-0 flex-col gap-1 border-0 p-0', className)}
    >
      <legend className={cn('float-left w-full p-0', fieldLabelClassName)}>
        {legend}
        {required ? (
          <span className="ml-1 text-error-700 dark:text-error-400" aria-hidden="true">
            *
          </span>
        ) : null}
      </legend>
      <div className="clear-both flex flex-col">
        {options.map((option) => (
          <Checkbox
            key={option.value}
            label={option.label}
            size={size}
            checked={value.includes(option.value)}
            disabled={option.disabled}
            aria-invalid={error ? true : undefined}
            onChange={(event) => toggle(option.value, event.target.checked)}
          />
        ))}
      </div>
      <input
        type="text"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        // Sin `readOnly`: un campo de solo lectura queda fuera de la validación y `required` no actuaría.
        onChange={noop}
        name={name}
        required={required}
        value={value.join(',')}
      />
      {error ? (
        <FieldError id={`${id}-error`} origin={errorOrigin}>
          {error}
        </FieldError>
      ) : helperText ? (
        <FieldHint id={`${id}-helper`}>{helperText}</FieldHint>
      ) : null}
    </fieldset>
  );
}
CheckboxGroup.displayName = 'CheckboxGroup';

export { Checkbox, CheckboxGroup };
