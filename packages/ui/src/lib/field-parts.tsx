import * as React from 'react';
import { CircleAlert } from 'lucide-react';
import { cn } from './utils';

/**
 * Piezas internas de la anatomía de campo (contrato DS 2026-12-08 §3.2) que comparten FormField,
 * Input, Textarea, Select, DatePicker y MultiSelect. No salen del barrel: son plomería, no API.
 */

/** Contenedor de campo: etiqueta, control, ayuda o error. */
export const fieldContainerClassName = 'flex w-full flex-col gap-1';

/**
 * Origen del error, para el `role` (contrato §3.2, precisión v1.7): el que nace al salir del campo
 * (`blur`) se anuncia con `role="alert"`; el que nace al enviar (`submit`) no lleva `role`, porque
 * el foco va al primer campo inválido o al resumen y el lector ya lo lee por `aria-describedby`.
 */
export type FieldErrorOrigin = 'blur' | 'submit';

/** Texto de la etiqueta de campo; lo reutiliza la `legend` de un grupo de casillas. */
export const fieldLabelClassName = 'pb-1 text-sm font-medium text-iwana-primary dark:text-white/90';

interface FieldLabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  required?: boolean | undefined;
  optional?: boolean | undefined;
}

/** Etiqueta única de campo: `pb-1` + 4 px de `gap` dan los 8 px etiqueta → control de §2.6. */
export function FieldLabel({ required, optional, className, children, ...props }: FieldLabelProps) {
  return (
    <label className={cn(fieldLabelClassName, className)} {...props}>
      {children}
      {required ? (
        <span className="ml-1 text-error-700 dark:text-error-400" aria-hidden="true">
          *
        </span>
      ) : null}
      {optional ? (
        <span className="ml-1 font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400">
          (opcional)
        </span>
      ) : null}
    </label>
  );
}

export function FieldHint({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={cn('text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400', className)}
      {...props}
    />
  );
}

interface FieldErrorProps extends React.HTMLAttributes<HTMLParagraphElement> {
  origin?: FieldErrorOrigin | undefined;
}

export function FieldError({ origin = 'blur', className, children, ...props }: FieldErrorProps) {
  return (
    <p
      {...(origin === 'blur' ? { role: 'alert' } : {})}
      className={cn(
        'flex items-center gap-1 text-xs text-error-700 dark:text-error-400',
        className,
      )}
      {...props}
    >
      <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
      {children}
    </p>
  );
}
