// packages/ui/src/components/ListboxOption.tsx
'use client';

import * as React from 'react';
import { cn } from '../lib/utils';
import { Badge } from './Badge';
import { SearchHighlight } from './SearchHighlight';

/**
 * Fila de resultado de un `listbox` (contrato DS 2026-12-08 §3.38 «Fila de resultado»): pastilla de
 * icono, título con resaltado, estado a la derecha, detalle de hasta 2 líneas y chip de coincidencia.
 * Es un enlace `role="option"` sin botones ni enlaces dentro (permite Ctrl/⌘+clic). El foco del DOM
 * no entra: lo lleva el campo con `aria-activedescendant`, por eso `tabIndex={-1}` y `id` son de quien
 * la usa. Nombre accesible: «título, tipo, estado, detalle, coincidencia». El `status` es el `Badge`
 * del mapa de su módulo: la fila no tiene mapa propio.
 */
export interface ListboxOptionProps extends Omit<
  React.AnchorHTMLAttributes<HTMLAnchorElement>,
  'title' | 'children' | 'role'
> {
  /** Icono de la pastilla (`lucide-react`); se oculta a lectores. */
  icon: React.ReactNode;
  /** Título en texto plano: es el nombre accesible. */
  title: string;
  /** El mismo título con la coincidencia entre `<mark>` (lo interpreta `SearchHighlight`). */
  titleSnippet?: string | undefined;
  /** Tipo del registro («Suscriptor»): va en el nombre porque el lector no lee el grupo. */
  type: string;
  /** `Badge` de estado con el mapa de su módulo. */
  status?: React.ReactNode | undefined;
  /** Partes del detalle, separadas por « · » visible. Hasta 2 líneas. */
  detail?: readonly string[] | undefined;
  /** Qué coincidió cuando no es el título («Coincide el documento»); nunca el valor. */
  matchLabel?: string | undefined;
  /** Opción activa del combobox (`aria-selected`). */
  active?: boolean;
  disabled?: boolean;
}

/** Superficie de la opción y sus tres señales de activa; la reutiliza la opción «Reintentar» de la búsqueda. */
export const listboxOptionClassName = cn(
  'relative flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left no-underline outline-none',
  'aria-[selected=false]:hover:bg-iwana-neutral-100 dark:aria-[selected=false]:hover:bg-dark-surface-4',
  'aria-selected:bg-iwana-surface-soft aria-selected:ring-2 aria-selected:ring-inset aria-selected:ring-focus dark:aria-selected:bg-dark-surface-4',
);

/** Barra lima de 4 px de la opción activa (segunda señal, junto al fondo y al anillo). */
export function ListboxActiveBar() {
  return (
    <span
      aria-hidden="true"
      className="absolute left-0 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-iwana-secondary dark:bg-iwana-secondary-400"
    />
  );
}

const ListboxOption = React.forwardRef<HTMLAnchorElement, ListboxOptionProps>(
  (
    {
      icon,
      title,
      titleSnippet,
      type,
      status,
      detail,
      matchLabel,
      active = false,
      disabled = false,
      className,
      onClick,
      ...props
    },
    ref,
  ) => (
    <a
      ref={ref}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      aria-disabled={disabled || undefined}
      onClick={(event) => {
        if (disabled) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      className={cn(
        listboxOptionClassName,
        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
        className,
      )}
      {...props}
    >
      {active ? <ListboxActiveBar /> : null}
      <span
        aria-hidden="true"
        className="grid size-9 shrink-0 place-items-center rounded-xl bg-iwana-primary-100 text-iwana-primary dark:bg-iwana-primary-800/50 dark:text-iwana-primary-200 [&_svg]:size-5"
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="min-w-0 truncate text-sm font-semibold text-iwana-primary dark:text-white/90">
            {titleSnippet ? <SearchHighlight snippet={titleSnippet} /> : title}
          </span>
          <span className="sr-only">, {type}</span>
          {status ? (
            <span className="ml-auto shrink-0">
              <span className="sr-only">, </span>
              {status}
            </span>
          ) : null}
        </span>
        {detail && detail.length > 0 ? (
          <span className="mt-0.5 line-clamp-2 block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            <span className="sr-only">, </span>
            {detail.map((part, index) => (
              <React.Fragment key={`${index}-${part}`}>
                {index > 0 ? (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="sr-only">, </span>
                  </>
                ) : null}
                {part}
              </React.Fragment>
            ))}
          </span>
        ) : null}
        {matchLabel ? (
          <span className="mt-1 block">
            <span className="sr-only">, </span>
            <Badge variant="neutral">{matchLabel}</Badge>
          </span>
        ) : null}
      </span>
    </a>
  ),
);
ListboxOption.displayName = 'ListboxOption';

export { ListboxOption };
