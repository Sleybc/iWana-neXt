'use client';

import * as React from 'react';
import { Button, type ButtonProps } from './Button';
import { cn } from '../lib/utils';

/**
 * `ListRow` (contrato DS 2026-12-08 §3.15, v2.35 E5): fila de lista interactiva, multilínea y
 * seleccionable. Es `Button variant="bare"` con la receta de la fila: sustituye los botones de fila a
 * mano que anulaban `Button ghost` y pintaban el fondo y el borde de la seleccionada. El hover usa
 * `iwana-surface-soft` (n700 sobre él 4,78:1; con `neutral-100` serían 4,45 y falla). El indicador de
 * la seleccionada es el borde (≥ 3:1, 1.4.11) más `aria-current`, no solo el fondo.
 */
export interface ListRowProps extends Omit<
  ButtonProps,
  'variant' | 'size' | 'loading' | 'inline' | 'aria-current'
> {
  /** Fila actual: pone `aria-current="true"` y la receta de seleccionada. */
  selected?: boolean;
  /** `lg` (v2.39): `min-h-11` con cualquier puntero, solo si un CA exige 44; opt-in por sitio. */
  size?: 'lg';
}

const ListRow = React.forwardRef<HTMLButtonElement, ListRowProps>(
  ({ selected = false, asChild = false, className, type, size, ...props }, ref) => (
    <Button
      ref={ref}
      variant="bare"
      size={size}
      asChild={asChild}
      {...(asChild ? {} : { type: type ?? 'button' })}
      aria-current={selected ? 'true' : undefined}
      className={cn(
        'flex w-full min-w-0 flex-col items-stretch gap-1 rounded-xl border-l-2 border-transparent px-3 py-2 text-left hover:bg-iwana-surface-soft dark:hover:bg-dark-surface-3',
        selected &&
          'border-iwana-primary bg-iwana-surface-soft dark:border-iwana-primary-300 dark:bg-dark-surface-3',
        className,
      )}
      {...props}
    />
  ),
);
ListRow.displayName = 'ListRow';

export { ListRow };
