'use client';

import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { interactiveFocusClassName } from '../focus';
import { cn } from '../lib/utils';

/**
 * Bloque desplegable del sistema iWana neXt (contrato DS 2026-12-08 §3.41.4). Es el `<details>` y
 * el `<summary>` nativos (Enter y Espacio abren y cierran sin código). `boxed` lleva caja; `plain`
 * es un enlace de texto con el mismo chevron. Sin `open` controlado: ningún consumidor lo necesita.
 */
export interface DisclosureProps {
  summary: React.ReactNode;
  description?: React.ReactNode;
  variant?: 'boxed' | 'plain';
  defaultOpen?: boolean;
  children: React.ReactNode;
}

export function Disclosure({
  summary,
  description,
  variant = 'boxed',
  defaultOpen = false,
  children,
}: DisclosureProps) {
  const boxed = variant === 'boxed';

  return (
    <details
      {...(defaultOpen ? { open: true } : {})}
      className={cn('group', boxed && 'rounded-2xl border border-line p-4')}
    >
      <summary
        className={cn(
          'flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden',
          interactiveFocusClassName,
        )}
      >
        <span className="min-w-0">
          <span
            className={cn(
              'block text-sm',
              boxed
                ? 'font-semibold text-iwana-neutral-800 dark:text-iwana-neutral-300'
                : 'font-medium text-iwana-primary underline-offset-4 hover:underline dark:text-iwana-primary-300',
            )}
          >
            {summary}
          </span>
          {description ? (
            <span className="mt-1 block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
              {description}
            </span>
          ) : null}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="size-4 shrink-0 text-iwana-neutral-700 transition-transform group-open:rotate-180 motion-reduce:transition-none dark:text-iwana-neutral-400"
        />
      </summary>
      <div className="mt-4">{children}</div>
    </details>
  );
}
