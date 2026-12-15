'use client';

import type { ReactElement, ReactNode } from 'react';
import { Info } from 'lucide-react';
import { cn } from '../lib/utils';
import { Button } from './Button';
import { Popover, PopoverContent, PopoverTrigger } from './Popover';

export interface InfoHintProps {
  /** Nombre accesible del disparador y del panel. */
  label: string;
  /** Texto visible junto al icono; sin él, el disparador es solo el icono. */
  text?: string;
  /** Disparador propio (`asChild`); sin él, un `Button ghost` con el icono de información. */
  trigger?: ReactElement;
  children: ReactNode;
}

/**
 * Ayuda contextual que abre con clic o toque (contrato DS §3.41.11, `labelAdornment` de §3.2). No es
 * `Tooltip`: el tooltip es hover y foco y no interactivo; esto es un `Popover` con foco y
 * desplazamiento propios. Dentro de una capa modal el contenido se monta en la capa (`Popover` lee
 * el contenedor de `PortalContainerProvider`), no en `body`.
 */
export function InfoHint({ label, text, trigger, children }: InfoHintProps) {
  return (
    <Popover>
      <PopoverTrigger asChild onClick={(event) => event.stopPropagation()} aria-label={label}>
        {trigger ?? (
          <Button
            type="button"
            variant="ghost"
            size={text ? 'sm' : 'icon'}
            className={cn('min-h-11 min-w-11 shrink-0', text && 'px-2')}
          >
            <Info className="h-4 w-4" aria-hidden />
            {text}
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        aria-label={label}
        tabIndex={0}
        onClick={(event) => event.stopPropagation()}
        side="top"
        sideOffset={8}
        collisionPadding={8}
        className="max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-1rem)] touch-pan-y overflow-y-auto overscroll-y-contain [overflow-wrap:anywhere] border-transparent bg-iwana-primary p-3 text-sm text-white shadow-(--shadow-iwana-lg) dark:bg-iwana-neutral-50 dark:text-iwana-primary"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
