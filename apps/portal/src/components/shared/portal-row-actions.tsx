'use client';

import { useId, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { Button, cn, Tooltip } from '@iwana/ui';

/**
 * Acciones de fila del portal (tablas y listas de la ficha): botones de ícono con nombre accesible
 * y tooltip, en la fila de acciones del contrato (§3.12 «RowActions»: sin superficie propia), para
 * que las filas no necesiten desplazamiento horizontal ni dependan de enlaces de texto sueltos.
 */
/** `flex-wrap` en `className` cuando la tabla no tiene ancho para la fila completa de acciones. */
export function PortalRowActions({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('inline-flex items-center justify-end gap-1', className)}>{children}</div>
  );
}

const DANGER_CLASS =
  'hover:bg-error-50 hover:text-error-700 dark:hover:bg-error-500/10 dark:hover:text-error-400';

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
      size="icon-lg"
      className={cn(
        blockedReason
          ? 'cursor-not-allowed text-iwana-neutral-700 dark:text-iwana-neutral-400'
          : tone === 'danger' && DANGER_CLASS,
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
      <Button asChild variant="ghost" size="icon-lg">
        <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label}>
          {children}
        </a>
      </Button>
    </Tooltip>
  );
}
