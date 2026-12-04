// packages/ui/src/components/Textarea.tsx
'use client';

import * as React from 'react';
import { mergeAriaDescribedBy } from '../lib/aria';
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
  /** Contador `{n}/{maxLength} caracteres`; exige `maxLength`. */
  showCount?: boolean;
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  (
    {
      className,
      containerClassName,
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
    const inactive = props.disabled || props.readOnly;

    return (
      <div className={cn('flex flex-col gap-1.5 w-full', containerClassName)}>
        {label && (
          <label
            htmlFor={textareaId}
            className="text-sm font-medium text-gray-700 dark:text-gray-300"
          >
            {label}
            {requiredIndicator && (
              <span className="ml-1 text-red-500" aria-hidden="true">
                *
              </span>
            )}
          </label>
        )}
        <textarea
          id={textareaId}
          ref={ref}
          rows={rows}
          className={cn(
            'w-full min-h-24 resize-y rounded-xl border bg-white px-3 py-2 text-sm text-gray-900 dark:bg-dark-surface-3 dark:text-white dark:placeholder:text-gray-400',
            'transition-colors duration-200',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-iwana-primary focus-visible:border-transparent dark:focus-visible:ring-iwana-primary-300',
            'disabled:cursor-not-allowed disabled:border-gray-200 disabled:bg-gray-50 disabled:text-gray-500 disabled:placeholder:text-gray-400 dark:disabled:border-dark-border dark:disabled:bg-dark-surface-3 dark:disabled:text-gray-400 dark:disabled:placeholder:text-gray-400',
            'read-only:border-gray-200 read-only:bg-gray-50 dark:read-only:border-dark-border dark:read-only:bg-dark-surface-2 dark:read-only:text-white',
            error
              ? 'border-red-500 dark:border-red-500 focus-visible:ring-red-500'
              : cn(
                  'border-gray-300 dark:border-iwana-neutral-600',
                  !inactive && 'hover:border-gray-400 dark:hover:border-gray-500',
                ),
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
          <p
            id={`${textareaId}-error`}
            role="alert"
            className="flex items-center gap-1 text-xs text-iwana-error-700 dark:text-red-300"
          >
            <svg
              className="h-3 w-3 shrink-0"
              fill="currentColor"
              viewBox="0 0 20 20"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                clipRule="evenodd"
              />
            </svg>
            {error}
          </p>
        )}
        {helperText && !error && (
          <p id={`${textareaId}-helper`} className="text-xs text-gray-500 dark:text-gray-400">
            {helperText}
          </p>
        )}
        {limit !== undefined && (
          <p
            id={`${textareaId}-count`}
            aria-live="polite"
            className={cn(
              'text-right text-xs',
              count >= limit
                ? 'text-iwana-error-700 dark:text-red-300'
                : 'text-gray-500 dark:text-gray-400',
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
