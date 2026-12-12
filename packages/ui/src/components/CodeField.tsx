// packages/ui/src/components/CodeField.tsx
'use client';

import * as React from 'react';
import { cn } from '../lib/utils';
import { Input, type InputProps } from './Input';

/**
 * Campo del código de la aplicación de autenticación (contrato DS 2026-12-08 §3.31 «CodeField»):
 * un solo campo numérico con `autocomplete="one-time-code"`. Limpia lo pegado a solo dígitos
 * («123 456» y «123-456» dan «123456»). Sin cuenta atrás. Sustituye a `OtpInput` al adoptarse en
 * la verificación al entrar; `OtpInput` sigue exportado hasta migrar sus usos.
 */
export interface CodeFieldProps extends Omit<
  InputProps,
  | 'type'
  | 'inputMode'
  | 'autoComplete'
  | 'maxLength'
  | 'pattern'
  | 'enterKeyHint'
  | 'onChange'
  | 'value'
  | 'defaultValue'
  | 'startIcon'
  | 'endAdornment'
> {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Dígitos del código; 6 por defecto. */
  length?: number;
}

const CodeField = React.forwardRef<HTMLInputElement, CodeFieldProps>(
  (
    {
      value,
      defaultValue = '',
      onValueChange,
      length = 6,
      helperText,
      className,
      onPaste,
      ...props
    },
    ref,
  ) => {
    const [inner, setInner] = React.useState(defaultValue);
    const current = value ?? inner;
    const clean = (text: string) => text.replace(/\D/g, '').slice(0, length);
    const update = (next: string) => {
      setInner(next);
      onValueChange?.(next);
    };

    return (
      <Input
        ref={ref}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={length}
        pattern="[0-9]*"
        enterKeyHint="done"
        spellCheck={false}
        value={current}
        helperText={helperText ?? `Son ${length} dígitos. Puedes pegarlos con espacios o guiones.`}
        onChange={(event) => update(clean(event.target.value))}
        onPaste={(event) => {
          onPaste?.(event);
          if (event.defaultPrevented) return;
          // `maxlength` recortaría «123 456» antes de limpiarlo: se resuelve aquí, con la selección.
          event.preventDefault();
          const field = event.currentTarget;
          const start = field.selectionStart ?? current.length;
          const end = field.selectionEnd ?? start;
          update(
            clean(
              current.slice(0, start) + event.clipboardData.getData('text') + current.slice(end),
            ),
          );
        }}
        // El espaciado deja un hueco tras el último dígito; la sangría lo compensa y centra el texto.
        className={cn(
          'text-center font-mono tracking-[0.5em] indent-[0.5em] tabular-nums',
          className,
        )}
        {...props}
      />
    );
  },
);
CodeField.displayName = 'CodeField';

export { CodeField };
