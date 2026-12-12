import * as React from 'react';
import { cn } from '../lib/utils';

/**
 * Vacío de un bloque (U-3, contrato DS 2026-11-21 §5.3; recetas de 2026-12-08 §3.17 y §3.15).
 * Sin `variant` conserva el modo heredado (frase y acción sueltas). // atajo: el modo heredado
 * sostiene los usos que aún no declaran variante; se retira cuando la ola 6 los migre a `block`.
 * `block` va dentro de una `Card`; `embedded` va en el cuerpo de un listado, sin borde propio.
 */
export interface EmptyStateProps {
  message: React.ReactNode;
  action?: React.ReactNode;
  className?: string | undefined;
  variant?: 'block' | 'embedded';
  /** Icono decorativo (`aria-hidden`); lo dimensiona la variante. */
  icon?: React.ReactNode;
  title?: React.ReactNode;
}

export function EmptyState({ message, action, className, variant, icon, title }: EmptyStateProps) {
  if (!variant) {
    return (
      <div className={className}>
        <p className="text-sm leading-6 text-gray-600 dark:text-gray-300">{message}</p>
        {action ? <div className="mt-3">{action}</div> : null}
      </div>
    );
  }

  const embedded = variant === 'embedded';
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-3 px-6 text-center',
        embedded ? 'border-t border-line-subtle py-12' : 'py-10',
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
              : 'text-iwana-neutral-600 dark:text-iwana-neutral-400 [&_svg]:size-10 [&_svg]:[stroke-width:1.5]',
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
