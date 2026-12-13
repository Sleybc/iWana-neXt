import * as React from 'react';
import { cn } from '../lib/utils';
import {
  FieldError,
  FieldHint,
  FieldLabel,
  fieldContainerClassName,
  type FieldErrorOrigin,
} from '../lib/field-parts';

interface FormFieldProps {
  label: string;
  error?: string;
  hint?: string;
  required?: boolean;
  /** Muestra «(opcional)» junto a la etiqueta. */
  optional?: boolean;
  /** Origen del error; ver `FieldErrorOrigin`. Por defecto `blur`. */
  errorOrigin?: FieldErrorOrigin;
  /**
   * Adorno de ayuda junto a la etiqueta (v2.38, d.5), p. ej. un botón de información. Va fuera del
   * `<label>`, así que el nombre accesible del control no cambia.
   */
  labelAdornment?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

/**
 * Envoltorio de campo de formulario del sistema iWana neXt (anatomía única, contrato §3.2).
 * Provee etiqueta accesible + mensaje de error o ayuda.
 * El id del control hijo se vincula automáticamente: se usa el suyo o uno generado.
 */
function FormField({
  label,
  error,
  hint,
  required,
  optional,
  errorOrigin,
  labelAdornment,
  className,
  children,
}: FormFieldProps) {
  const fieldId = React.useId();

  // Inyectar id y aria-describedby al primer hijo si es un elemento React
  const child = React.Children.only(children);
  const describedBy = error ? `${fieldId}-error` : hint ? `${fieldId}-hint` : undefined;

  const enrichedChild = React.isValidElement(child)
    ? React.cloneElement(child as React.ReactElement<Record<string, unknown>>, {
        id: (child.props as Record<string, unknown>).id ?? fieldId,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
      })
    : child;

  const labelNode = (
    <FieldLabel
      htmlFor={(children as React.ReactElement<{ id?: string }>).props?.id ?? fieldId}
      required={required}
      optional={optional}
    >
      {label}
    </FieldLabel>
  );

  return (
    <div className={cn(fieldContainerClassName, className)}>
      {labelAdornment ? (
        <div className="inline-flex items-center gap-1">
          {labelNode}
          {labelAdornment}
        </div>
      ) : (
        labelNode
      )}
      {enrichedChild}
      {error && (
        <FieldError id={`${fieldId}-error`} origin={errorOrigin}>
          {error}
        </FieldError>
      )}
      {!error && hint && <FieldHint id={`${fieldId}-hint`}>{hint}</FieldHint>}
    </div>
  );
}

export { FormField };
export type { FieldErrorOrigin };
