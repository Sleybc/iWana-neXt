// packages/ui/src/components/Input.tsx
'use client';

import * as React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { mergeAriaDescribedBy } from '../lib/aria';
import {
  fieldBoxClassName,
  fieldErrorClassName,
  fieldReadOnlyClassName,
  fieldSizeClassName,
  type FieldSize,
} from '../lib/field';
import {
  FieldError,
  FieldHint,
  FieldLabel,
  fieldContainerClassName,
  type FieldErrorOrigin,
} from '../lib/field-parts';
import { cn } from '../lib/utils';
import { Button } from './Button';

/**
 * Componente Input del sistema de diseño iWana neXt.
 * Con soporte para label, helper text, error message y password toggle.
 */
export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> {
  /** Alto del campo: `md` 40 px (defecto), `sm` 32 px para tablas y filtros, `lg` 44 px solo si un CA lo exige (§2.5). */
  size?: FieldSize;
  /** Origen del error (§3.2): `blur` anuncia con `role="alert"`; `submit` no lleva `role`. */
  errorOrigin?: FieldErrorOrigin;
  /** Valor técnico (SKU, IP, serial): `font-mono tabular-nums` en el control (§3.2). */
  mono?: boolean;
  label?: React.ReactNode;
  helperText?: React.ReactNode;
  error?: React.ReactNode | undefined;
  requiredIndicator?: boolean;
  containerClassName?: string;
  startIcon?: React.ReactNode;
  startIconClassName?: string;
  /** Contenido absoluto a la derecha del control (p. ej. limpiar, acción secundaria). */
  endAdornment?: React.ReactNode;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      containerClassName,
      size = 'md',
      errorOrigin,
      mono = false,
      label,
      helperText,
      error,
      id,
      type,
      requiredIndicator = false,
      startIcon,
      startIconClassName,
      endAdornment,
      'aria-describedby': ariaDescribedByProp,
      ...props
    },
    ref,
  ) => {
    const [showPassword, setShowPassword] = React.useState(false);
    const generatedId = React.useId();
    const inputId = id || generatedId;
    const isPassword = type === 'password';
    const inputType = isPassword ? (showPassword ? 'text' : 'password') : type;

    const internalDescribedBy = error
      ? `${inputId}-error`
      : helperText
        ? `${inputId}-helper`
        : undefined;
    const mergedDescribedBy = mergeAriaDescribedBy(internalDescribedBy, ariaDescribedByProp);

    return (
      <div className={cn(fieldContainerClassName, containerClassName)}>
        {label && (
          <FieldLabel htmlFor={inputId} required={requiredIndicator}>
            {label}
          </FieldLabel>
        )}
        <div className="relative">
          {startIcon && (
            <span
              className={cn(
                'pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-iwana-neutral-600',
                startIconClassName,
              )}
              aria-hidden="true"
            >
              {startIcon}
            </span>
          )}
          <input
            id={inputId}
            type={inputType}
            ref={ref}
            className={cn(
              fieldBoxClassName,
              fieldReadOnlyClassName,
              fieldSizeClassName[size],
              mono && 'font-mono tabular-nums',
              error && fieldErrorClassName,
              startIcon && 'pl-9',
              endAdornment ? 'pr-16' : isPassword ? 'pr-10' : undefined,
              className,
            )}
            aria-invalid={error ? true : undefined}
            aria-describedby={mergedDescribedBy}
            {...props}
          />
          {endAdornment ? (
            <div className="absolute right-3 top-1/2 z-10 flex -translate-y-1/2 items-center gap-1">
              {endAdornment}
            </div>
          ) : null}
          {isPassword && !endAdornment && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-1 top-1/2 -translate-y-1/2"
              aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              disabled={props.disabled}
            >
              {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </Button>
          )}
        </div>
        {error && (
          <FieldError id={`${inputId}-error`} origin={errorOrigin}>
            {error}
          </FieldError>
        )}
        {helperText && !error && <FieldHint id={`${inputId}-helper`}>{helperText}</FieldHint>}
      </div>
    );
  },
);
Input.displayName = 'Input';

export { Input };
