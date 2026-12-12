// packages/ui/src/components/Textarea.tsx
'use client';

import * as React from 'react';
import { mergeAriaDescribedBy } from '../lib/aria';
import { fieldBoxClassName, fieldErrorClassName, fieldReadOnlyClassName } from '../lib/field';
import {
  FieldError,
  FieldHint,
  FieldLabel,
  fieldContainerClassName,
  type FieldErrorOrigin,
} from '../lib/field-parts';
import { cn } from '../lib/utils';

/**
 * Textarea del sistema de diseño iWana neXt (contrato docs/specs/2026-12-04-ui-textarea-contrato.md).
 * Hermano de `Input`: mismo label, ayuda, error y estados.
 */
export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: React.ReactNode;
  helperText?: React.ReactNode;
  error?: React.ReactNode | undefined;
  requiredIndicator?: boolean;
  containerClassName?: string;
  /** Origen del error (§3.2): `blur` anuncia con `role="alert"`; `submit` no lleva `role`. */
  errorOrigin?: FieldErrorOrigin;
  /** Contador `{n}/{maxLength} caracteres`; exige `maxLength`. */
  showCount?: boolean;
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  (
    {
      className,
      containerClassName,
      errorOrigin,
      label,
      helperText,
      error,
      id,
      rows = 3,
      requiredIndicator = false,
      showCount = false,
      'aria-describedby': ariaDescribedByProp,
      onInput,
      ...props
    },
    ref,
  ) => {
    const generatedId = React.useId();
    const textareaId = id || generatedId;
    const { maxLength, value, defaultValue } = props;
    const [uncontrolledLength, setUncontrolledLength] = React.useState(
      () => String(defaultValue ?? '').length,
    );
    const limit = showCount ? maxLength : undefined;
    const count = value !== undefined ? String(value).length : uncontrolledLength;

    const internalDescribedBy = error
      ? `${textareaId}-error`
      : helperText
        ? `${textareaId}-helper`
        : undefined;
    const mergedDescribedBy = mergeAriaDescribedBy(
      internalDescribedBy,
      limit !== undefined ? `${textareaId}-count` : undefined,
      ariaDescribedByProp,
    );
    return (
      <div className={cn(fieldContainerClassName, containerClassName)}>
        {label && (
          <FieldLabel htmlFor={textareaId} required={requiredIndicator}>
            {label}
          </FieldLabel>
        )}
        <textarea
          id={textareaId}
          ref={ref}
          rows={rows}
          className={cn(
            fieldBoxClassName,
            fieldReadOnlyClassName,
            'min-h-24 resize-y py-2',
            error && fieldErrorClassName,
            className,
          )}
          aria-invalid={error ? true : undefined}
          aria-describedby={mergedDescribedBy}
          onInput={(event) => {
            if (limit !== undefined && value === undefined) {
              setUncontrolledLength(event.currentTarget.value.length);
            }
            onInput?.(event);
          }}
          {...props}
        />
        {error && (
          <FieldError id={`${textareaId}-error`} origin={errorOrigin}>
            {error}
          </FieldError>
        )}
        {helperText && !error && <FieldHint id={`${textareaId}-helper`}>{helperText}</FieldHint>}
        {limit !== undefined && (
          <p
            id={`${textareaId}-count`}
            aria-live="polite"
            className={cn(
              'text-right text-xs',
              count >= limit
                ? 'text-error-700 dark:text-error-400'
                : 'text-iwana-neutral-700 dark:text-iwana-neutral-400',
            )}
          >
            {count}/{limit} caracteres
          </p>
        )}
      </div>
    );
  },
);
Textarea.displayName = 'Textarea';

export { Textarea };
