import * as React from 'react';
import { cn } from '../lib/utils';

/**
 * DragHandle — asa de redimensionar del borrador de una visita nueva (contrato DS 2026-12-08
 * §3.19 y §3.41.14). Mide 8 px, se pinta y opera solo con puntero fino (`pointer-fine`: con tacto
 * no se pinta y no es un objetivo táctil) y es decorativa: `aria-hidden` y `tabIndex={-1}`. El
 * nombre y la operación por teclado van en el borrador (`DraftEventBlock`), no en el asa.
 */
export interface DragHandleProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'children' | 'role' | 'tabIndex'
> {
  /** Borde que mueve: el inicio o el fin del borrador. */
  edge: 'start' | 'end';
  /** Día estira el borde derecho (`horizontal`); Semana, el inferior (`vertical`). */
  orientation?: 'horizontal' | 'vertical' | undefined;
}

const DragHandle = React.forwardRef<HTMLDivElement, DragHandleProps>(
  ({ edge, orientation = 'horizontal', className, ...rest }, ref) => (
    <div
      ref={ref}
      aria-hidden="true"
      tabIndex={-1}
      data-edge={edge}
      className={cn(
        'absolute z-10 hidden touch-none pointer-fine:block',
        orientation === 'horizontal'
          ? cn('inset-y-0 w-2 cursor-ew-resize', edge === 'start' ? 'left-0' : 'right-0')
          : cn('inset-x-0 h-2 cursor-ns-resize', edge === 'start' ? 'top-0' : 'bottom-0'),
        className,
      )}
      {...rest}
    />
  ),
);
DragHandle.displayName = 'DragHandle';

export { DragHandle };
