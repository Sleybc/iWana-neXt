import * as React from 'react';
import { cn } from '../lib/utils';

/**
 * Vacío de un bloque (U-3, contrato DS 2026-11-21 §5.3; recetas de 2026-12-08 §3.17 y §3.15).
 * `variant` es obligatorio (§3.41.7): `block` va dentro de una `Card`; `embedded` va en el cuerpo de
 * un listado, sin borde propio.
 */
export interface EmptyStateProps {
  message: React.ReactNode;
  action?: React.ReactNode;
  className?: string | undefined;
  variant: 'block' | 'embedded';
  /** Icono decorativo (`aria-hidden`); lo dimensiona la variante. */
  icon?: React.ReactNode;
  title?: React.ReactNode;
  /** `compact` (§3.41.7): menos alto en `block` (`py-5`, `gap-2`, icono de 32 px); nada más cambia. */
  size?: 'default' | 'compact';
}

export function EmptyState({
  message,
  action,
  className,
  variant,
  icon,
  title,
  size = 'default',
}: EmptyStateProps) {
  const embedded = variant === 'embedded';
  const compact = size === 'compact' && !embedded;
  return (
    <div
      className={cn(
        'flex flex-col items-center px-6 text-center',
        compact ? 'gap-2' : 'gap-3',
        embedded ? 'border-t border-line-subtle py-12' : compact ? 'py-5' : 'py-10',
        className,
      )}
    >
      {icon ? (
        <span
          aria-hidden="true"
          className={cn(
            'grid place-items-center',
            embedded
              ? 'size-12 rounded-2xl bg-iwana-primary-100 text-iwana-primary dark:bg-dark-surface-4 dark:text-white [&_svg]:size-6'
              : cn(
                  'text-iwana-neutral-600 dark:text-iwana-neutral-400 [&_svg]:[stroke-width:1.5]',
                  compact ? '[&_svg]:size-8' : '[&_svg]:size-10',
                ),
          )}
        >
          {icon}
        </span>
      ) : null}
      {title ? (
        <p className="text-base font-semibold text-iwana-primary dark:text-white/90">{title}</p>
      ) : null}
      <p className="max-w-sm text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {message}
      </p>
      {action ? <div>{action}</div> : null}
    </div>
  );
}
