// packages/ui/src/components/FilterChip.tsx
'use client';

import * as React from 'react';
import { X } from 'lucide-react';
import { interactiveFocusClassName } from '../focus';
import { cn } from '../lib/utils';

/**
 * Chip de filtro del sistema iWana neXt (contrato DS 2026-12-08 §3.15 «FilterChip»).
 * - Interruptor (por defecto): `button` con `aria-pressed`. Cada chip es independiente, así que
 *   varios pulsados a la vez son multiselección; el «exactamente uno» de los estados del listado
 *   lo impone quien lo usa. Con `count`, el `aria-label` debe empezar por el texto visible (2.5.3).
 * - `removable`: chip de un filtro activo, sin borde y sin `aria-pressed`, con un botón «×».
 *   Al quitarlo, quien lo usa mueve el foco (`removeButtonRef`).
 */
interface FilterChipBaseProps {
  children: React.ReactNode;
  /** `lg` (v2.39): 44 px con cualquier puntero (el «×» de `removable`, `size-11`); solo si la spec exige 44 con ratón. */
  size?: 'md' | 'lg';
}

export interface FilterChipToggleProps
  extends
    FilterChipBaseProps,
    Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'type' | 'aria-pressed'> {
  removable?: false;
  pressed?: boolean;
  /** Conteo del estado, con cifras tabulares. */
  count?: React.ReactNode;
}

export interface FilterChipRemovableProps
  extends FilterChipBaseProps, Omit<React.HTMLAttributes<HTMLSpanElement>, 'children'> {
  removable: true;
  onRemove: () => void;
  /** Por defecto «Quitar filtro: {texto}» cuando el contenido es texto. */
  removeLabel?: string;
  removeButtonRef?: React.Ref<HTMLButtonElement>;
  disabled?: boolean;
}

export type FilterChipProps = FilterChipToggleProps | FilterChipRemovableProps;

const removableChipClassName =
  'inline-flex items-center gap-1 rounded-full bg-iwana-primary-100 pl-3 pr-1 text-sm font-medium text-iwana-primary dark:bg-iwana-primary-800/50 dark:text-white';

function FilterChip(props: FilterChipProps) {
  if (props.removable) {
    const {
      removable: _removable,
      size = 'md',
      children,
      onRemove,
      removeLabel,
      removeButtonRef,
      disabled,
      className,
      ...rest
    } = props;
    return (
      <span
        className={cn(
          removableChipClassName,
          size === 'lg' ? 'h-11' : 'h-8 pointer-coarse:h-11',
          disabled && 'opacity-50',
          className,
        )}
        {...rest}
      >
        {children}
        <button
          ref={removeButtonRef}
          type="button"
          disabled={disabled}
          aria-label={
            removeLabel ??
            (typeof children === 'string' ? `Quitar filtro: ${children}` : 'Quitar filtro')
          }
          onClick={onRemove}
          className={cn(
            'grid place-items-center rounded-full',
            size === 'lg' ? 'size-11' : 'size-6 pointer-coarse:size-11',
            'hover:bg-iwana-primary-200 dark:hover:bg-iwana-primary-700/60',
            'disabled:cursor-not-allowed',
            interactiveFocusClassName,
          )}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </span>
    );
  }

  const {
    removable: _removable,
    size = 'md',
    children,
    pressed = false,
    count,
    className,
    ...rest
  } = props;
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cn(
        'inline-flex items-center gap-2 whitespace-nowrap rounded-full border px-3 text-sm font-medium transition-colors',
        size === 'lg' ? 'h-11' : 'h-8 pointer-coarse:h-11',
        'disabled:cursor-not-allowed disabled:opacity-50',
        interactiveFocusClassName,
        pressed
          ? 'border-iwana-primary bg-iwana-primary-100 text-iwana-primary dark:border-iwana-primary-300 dark:bg-iwana-primary-800/50 dark:text-white'
          : 'border-line-control bg-white text-iwana-neutral-800 hover:border-iwana-neutral-700 hover:text-iwana-primary dark:bg-dark-surface-2 dark:text-iwana-neutral-300 dark:hover:border-iwana-neutral-400 dark:hover:text-white',
        className,
      )}
      {...rest}
    >
      {children}
      {count !== undefined ? <span className="tabular-nums">{count}</span> : null}
    </button>
  );
}
FilterChip.displayName = 'FilterChip';

export { FilterChip };
