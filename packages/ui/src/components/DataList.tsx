// packages/ui/src/components/DataList.tsx
'use client';

import * as React from 'react';
import { cn } from '../lib/utils';
import { SkeletonBlock } from '../skeleton';
import { Checkbox } from './Checkbox';

export interface DataListSelectAll {
  checked: boolean;
  indeterminate: boolean;
  onChange: (checked: boolean) => void;
  /** Rótulo visible de la fila: «Seleccionar todos los de esta página». */
  label: string;
  disabled?: boolean;
}

export interface DataListProps {
  /** Nombre accesible de la lista («Suscriptores»). */
  label: string;
  /** Casilla maestra de la página visible; sin ella (sin permiso de acción masiva) no hay fila. */
  selectAll?: DataListSelectAll;
  /** Carga: 4 tarjetas skeleton y lista `aria-busy`, sin `opacity`. */
  loading?: boolean;
  /** Anuncio de carga («Cargando suscriptores…»), `role="status"` siempre en el árbol. */
  loadingLabel?: string;
  skeletonCount?: number;
  /** `DataListItem`; vacío, sin resultados y error los pinta la pantalla en lugar de la lista. */
  children?: React.ReactNode;
  className?: string;
}

/**
 * Listado en tarjetas bajo `md` (contrato DS 2026-12-08 §3.15 «DataList»). Se oculta por CSS desde
 * `md` (`md:hidden`); la tabla del mismo listado lleva `max-md:hidden` en su `className`, así una
 * sola vista está en el árbol de accesibilidad y no hay dos casillas maestras visibles. Misma
 * selección y mismos menús que la tabla: un solo estado en la pantalla.
 */
function DataList({
  label,
  selectAll,
  loading = false,
  loadingLabel,
  skeletonCount = 4,
  children,
  className,
}: DataListProps) {
  return (
    <div className={cn('md:hidden', className)}>
      <p role="status" className="sr-only">
        {loading ? loadingLabel : ''}
      </p>
      {selectAll ? (
        <div className="flex items-center gap-2 border-t border-line-subtle px-4 py-1">
          <Checkbox
            checked={selectAll.checked}
            indeterminate={selectAll.indeterminate}
            disabled={selectAll.disabled || loading}
            label={selectAll.label}
            onChange={(event) => selectAll.onChange(event.target.checked)}
          />
        </div>
      ) : null}
      <ul
        aria-label={label}
        aria-busy={loading || undefined}
        className="flex flex-col gap-3 border-t border-line-subtle p-4"
      >
        {loading
          ? Array.from({ length: skeletonCount }, (_, index) => (
              <li key={index} aria-hidden="true">
                <SkeletonBlock className="h-40" />
              </li>
            ))
          : children}
      </ul>
    </div>
  );
}
DataList.displayName = 'DataList';

export interface DataListField {
  label: string;
  value: React.ReactNode;
  /** Cifra: mono y tabular. */
  numeric?: boolean;
}

export interface DataListItemProps {
  /** Casilla de la fila (`Checkbox` con «Seleccionar <nombre>»); sin permiso no se pasa. */
  select?: React.ReactNode;
  /** Avatar decorativo (`aria-hidden`), p. ej. `Avatar shape="tile" size="md"`. */
  avatar?: React.ReactNode;
  /** Nombre como enlace real al detalle (`row-link`: `text-sm font-semibold`). */
  title: React.ReactNode;
  /** Línea secundaria `text-xs`: «Documento ••••0000 · teléfono». */
  subtitle?: React.ReactNode;
  /** `TableRowActions` sin acción visible: toda acción de la fila está también en el «⋯». */
  actions?: React.ReactNode;
  /** Fila 2: `Badge` de estado y texto del plan. */
  meta?: React.ReactNode;
  /** Pares etiqueta-valor en dos columnas (saldo, próximo corte); una si el contenido es angosto. */
  fields?: readonly DataListField[];
  selected?: boolean;
  /** Mismo patrón de fila clicable que `TableRow`: el clic fuera de controles abre el detalle. */
  onActivate?: () => void;
  className?: string;
}

function DataListItem({
  select,
  avatar,
  title,
  subtitle,
  actions,
  meta,
  fields,
  selected,
  onActivate,
  className,
}: DataListItemProps) {
  return (
    <li>
      <article
        data-selected={selected || undefined}
        onClick={(event) => {
          if (!onActivate || event.defaultPrevented) return;
          const interactive = (event.target as Element).closest('a, button, input, label, select');
          if (interactive && event.currentTarget.contains(interactive)) return;
          onActivate();
        }}
        className={cn(
          'group/row rounded-2xl border bg-white p-4 shadow-iwana-soft dark:bg-dark-surface-2',
          selected
            ? 'border-iwana-primary bg-iwana-primary-50 dark:border-iwana-primary-300 dark:bg-iwana-primary-800/30'
            : 'border-line',
          onActivate && 'cursor-pointer',
          className,
        )}
      >
        {/* Si las acciones dejan menos de 9rem al título, bajan a su propia línea: un par de iconos
            cabe al lado en la tarjeta de un celular. */}
        <div className="flex flex-wrap items-start gap-2">
          <div className="flex min-w-0 flex-1 basis-36 items-start gap-2">
            {select}
            {avatar ? <span aria-hidden="true">{avatar}</span> : null}
            <div className="min-w-0 flex-1">
              {/* El título se lee completo, también si es un enlace o un botón (`nowrap` de base). */}
              <div className="text-sm font-semibold wrap-anywhere text-iwana-primary dark:text-white/90 [&_a]:text-left [&_a]:whitespace-normal [&_button]:text-left [&_button]:whitespace-normal">
                {title}
              </div>
              {subtitle ? (
                <div className="text-xs wrap-anywhere text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {subtitle}
                </div>
              ) : null}
            </div>
          </div>
          {actions ? <div className="ml-auto">{actions}</div> : null}
        </div>
        {meta ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {meta}
          </div>
        ) : null}
        {fields?.length ? (
          // Dos columnas, salvo en un contenido muy angosto (menos de 13rem). Contenedor y no
          // ventana: depende de cuánto anida la pantalla la tarjeta. Flex y no rejilla: una cifra
          // que no cabe en media tarjeta ocupa más ancho o baja a su propia línea.
          <div className="@container">
            <dl className="mt-3 flex flex-wrap gap-3 border-t border-line-subtle pt-3">
              {fields.map((field) => (
                <div
                  key={field.label}
                  className="grow basis-full @min-[13rem]:basis-[calc(50%-0.375rem)]"
                >
                  <dt className="text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {field.label}
                  </dt>
                  <dd
                    className={cn(
                      'text-sm text-iwana-primary dark:text-white/90',
                      // Una cifra nunca se parte; un texto más largo que su columna, sí.
                      field.numeric ? 'font-mono whitespace-nowrap tabular-nums' : 'wrap-anywhere',
                    )}
                  >
                    {field.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}
      </article>
    </li>
  );
}
DataListItem.displayName = 'DataListItem';

export { DataList, DataListItem };
