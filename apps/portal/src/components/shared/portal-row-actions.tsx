'use client';

import { useId, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { Button, cn, Tooltip } from '@iwana/ui';
import { PortalActionToolbar } from './portal-ui';

/**
 * Acciones de fila del portal (tablas y listas de la ficha): botones de ícono con nombre accesible
 * y tooltip, sobre la barra compacta (patrón de la tabla de Usuarios), para que las filas no
 * necesiten desplazamiento horizontal ni dependan de enlaces de texto sueltos.
 */
export function PortalRowActions({ children }: { children: ReactNode }) {
  return (
    <PortalActionToolbar compact align="end" className="!inline-flex !w-fit !flex-row sm:!w-fit">
      {children}
    </PortalActionToolbar>
  );
}

const ICON_CLASS = 'min-h-11 min-w-11';
const DANGER_CLASS =
  'min-h-11 min-w-11 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/20 dark:hover:text-red-400';

interface RowIconProps {
  /** Nombre accesible: la acción y a qué fila aplica. */
  label: string;
  /** Tooltip corto con el nombre de la acción. */
  hint: string;
  children: ReactNode;
}

export function PortalRowIconButton({
  label,
  hint,
  onClick,
  disabled = false,
  busy = false,
  tone,
  className,
  blockedReason,
  children,
}: RowIconProps & {
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  blockedReason?: string | null;
  className?: string;
  /** Acciones destructivas (anular): resaltan en rojo al pasar el cursor. */
  tone?: 'danger';
}) {
  const reasonId = useId();
  const button = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn(
        blockedReason
          ? 'min-h-11 min-w-11 cursor-not-allowed text-gray-500 dark:text-gray-400'
          : tone === 'danger'
            ? DANGER_CLASS
            : ICON_CLASS,
        !blockedReason && className,
      )}
      aria-label={label}
      aria-busy={busy || undefined}
      aria-disabled={Boolean(blockedReason) || undefined}
      aria-describedby={blockedReason ? reasonId : undefined}
      disabled={disabled && !blockedReason}
      onClick={(event) => {
        if (disabled || blockedReason) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        onClick();
      }}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : children}
    </Button>
  );

  return (
    <>
      <Tooltip label={blockedReason ?? hint} side="top">
        {button}
      </Tooltip>
      {blockedReason && (
        <span id={reasonId} className="sr-only">
          {blockedReason}
        </span>
      )}
    </>
  );
}

/** Variante enlace (abre en otra pestaña) con el mismo aspecto que `PortalRowIconButton`. */
export function PortalRowIconLink({
  label,
  hint,
  href,
  children,
}: RowIconProps & { href: string }) {
  return (
    <Tooltip label={hint} side="top">
      <Button asChild variant="ghost" size="icon" className={ICON_CLASS}>
        <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label}>
          {children}
        </a>
      </Button>
    </Tooltip>
  );
}
