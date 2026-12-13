// packages/ui/src/components/Switch.tsx
'use client';

import * as React from 'react';
import { Check, LoaderCircle } from 'lucide-react';
import { cn } from '../lib/utils';
import { useMarkTouched } from '../lib/touched-fields';

/**
 * Interruptor del sistema iWana neXt (contrato DS 2026-12-08 §3.18 «Switch»).
 * `<button role="switch">`: Espacio y Enter alternan. El nombre accesible lo pone quien lo usa
 * (`aria-labelledby` a la fila, `aria-label`), igual que su ayuda (`aria-describedby`).
 * - `busy`: aplicación optimista; conserva el color del nuevo valor, muestra spinner y un clic se ignora.
 * - `readOnly`: sin atenuar y sin respuesta al clic (`aria-readonly`); la fila dice por qué.
 * - `disabled`: `opacity-50`; la fila dice por qué.
 * Un solo anillo de foco, en la pista (la zona de 44 px no pinta contorno).
 */
export interface SwitchProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'role' | 'type' | 'children' | 'value'
> {
  checked: boolean;
  onCheckedChange?: (checked: boolean) => void;
  busy?: boolean;
  readOnly?: boolean;
}

const Switch = React.forwardRef<HTMLButtonElement, SwitchProps>(
  (
    {
      checked,
      onCheckedChange,
      busy = false,
      readOnly = false,
      disabled,
      className,
      onClick,
      ...props
    },
    ref,
  ) => {
    const markTouched = useMarkTouched();
    return (
      <button
        ref={ref}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-busy={busy || undefined}
        aria-readonly={readOnly || undefined}
        disabled={disabled}
        className={cn(
          'group inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full outline-none',
          disabled && 'cursor-not-allowed opacity-50',
          busy && 'cursor-progress',
          readOnly && 'cursor-default',
          className,
        )}
        onClick={(event) => {
          onClick?.(event);
          if (event.defaultPrevented || busy || readOnly) return;
          markTouched();
          onCheckedChange?.(!checked);
        }}
        {...props}
      >
        <span
          aria-hidden="true"
          className={cn(
            'relative block h-6 w-11 rounded-full transition-colors motion-reduce:transition-none',
            'group-focus-visible:ring-2 group-focus-visible:ring-focus group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-white dark:group-focus-visible:ring-offset-dark-surface-2',
            checked
              ? 'bg-iwana-primary group-hover:bg-iwana-primary-600 dark:bg-iwana-primary-300 dark:group-hover:bg-iwana-primary-200'
              : 'bg-iwana-neutral-600 group-hover:bg-iwana-neutral-700 dark:bg-iwana-neutral-500 dark:group-hover:bg-iwana-neutral-400',
          )}
        >
          <span
            className={cn(
              'absolute left-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-white transition-transform motion-reduce:transition-none',
              checked
                ? 'translate-x-5 text-iwana-primary dark:bg-iwana-primary dark:text-iwana-primary-300'
                : 'text-iwana-neutral-700 dark:bg-dark-surface dark:text-iwana-neutral-300',
            )}
          >
            {busy ? (
              <LoaderCircle className="size-3 animate-spin motion-reduce:animate-none" />
            ) : checked ? (
              <Check className="size-3" strokeWidth={3.5} />
            ) : null}
          </span>
        </span>
      </button>
    );
  },
);
Switch.displayName = 'Switch';

export { Switch };
