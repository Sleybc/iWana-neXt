'use client';

import * as React from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cn } from '../lib/utils';

/** Un solo proveedor por shell: fija los retrasos de todos los tooltips (spec 2026-11-30 §3). */
function TooltipProvider({
  delayDuration = 500,
  skipDelayDuration = 300,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      delayDuration={delayDuration}
      skipDelayDuration={skipDelayDuration}
      {...props}
    />
  );
}

export interface TooltipProps extends Pick<TooltipPrimitive.TooltipProps, 'open' | 'onOpenChange'> {
  /** Texto corto, sin contenido interactivo. */
  label: string;
  side?: TooltipPrimitive.TooltipContentProps['side'];
  align?: TooltipPrimitive.TooltipContentProps['align'];
  /** Separación al control en px. El menú contraído la mide hasta el borde de la barra (§3.6). */
  sideOffset?: number;
  /** Atajo de teclado en un `kbd` tras el texto («Ctrl B»; en el botón de contraer, §3.6). */
  shortcut?: string;
  /** Un único elemento focoable; recibe el foco y el hover. */
  children: React.ReactElement<{ 'aria-describedby'?: string | undefined }>;
}

/**
 * Etiqueta visual de un control cuyo nombre accesible ya es `label` (p. ej. un ítem del menú
 * colapsado). Conserva la descripción accesible del control cuando ya la tiene.
 */
function Tooltip({
  label,
  side = 'right',
  align = 'center',
  sideOffset = 8,
  shortcut,
  children,
  ...control
}: TooltipProps) {
  return (
    <TooltipPrimitive.Root {...control}>
      <TooltipPrimitive.Trigger asChild>
        {React.cloneElement(children, { 'aria-describedby': children.props['aria-describedby'] })}
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          align={align}
          sideOffset={sideOffset}
          collisionPadding={8}
          className={cn(
            'z-(--z-popover) max-w-[min(20rem,var(--radix-tooltip-content-available-width))] rounded-xl bg-iwana-primary px-3 py-1.5 text-xs font-medium text-white shadow-iwana-overlay dark:bg-iwana-neutral-50 dark:text-iwana-primary',
            'data-[state=delayed-open]:animate-in data-[state=instant-open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=delayed-open]:fade-in-0 data-[state=instant-open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=delayed-open]:zoom-in-95 data-[state=instant-open]:zoom-in-95 data-[side=right]:slide-in-from-left-2 data-[side=left]:slide-in-from-right-2 data-[side=top]:slide-in-from-bottom-2 data-[side=bottom]:slide-in-from-top-2',
          )}
        >
          {label}
          {shortcut ? (
            <kbd className="ml-2 rounded-sm border border-white/40 px-1 font-mono text-xs dark:border-iwana-primary/40">
              {shortcut}
            </kbd>
          ) : null}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export { Tooltip, TooltipProvider };
