import * as React from 'react';
import { cn } from '../lib/utils';
import { SkeletonBlock } from '../skeleton';

/**
 * Pares etiqueta sobre valor de lectura (contrato DS 2026-12-08 §3.14 «DescriptionList»). No es
 * interactivo ni enmascara datos sensibles: pinta tal cual lo que llega. Las dos columnas dependen
 * de una container query: el ancestro con `@container` (`EditableCard` lo es) decide; fuera de uno,
 * `columns={1}`.
 */
export interface DescriptionListProps {
  children?: React.ReactNode;
  /** `auto` (defecto): una columna y dos desde `@md` del ancestro `@container`. `1` la fija. */
  columns?: 'auto' | 1;
  /** Skeleton con la forma de `skeletonPairs` pares (`h-4` etiqueta y `h-5` valor). */
  loading?: boolean;
  skeletonPairs?: number;
  className?: string;
}

export function DescriptionList({
  children,
  columns = 'auto',
  loading = false,
  skeletonPairs = 4,
  className,
}: DescriptionListProps) {
  const gridClassName = cn('grid gap-x-6 gap-y-4', columns === 'auto' && '@md:grid-cols-2');

  if (loading) {
    return (
      <div role="status" className={className}>
        <span className="sr-only">Cargando…</span>
        <div aria-hidden="true" className={gridClassName}>
          {Array.from({ length: skeletonPairs }, (_, index) => (
            <div key={index} className="space-y-1">
              <SkeletonBlock className="h-4 w-24 rounded-md" />
              <SkeletonBlock className="h-5 w-40 rounded-md" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return <dl className={cn(gridClassName, className)}>{children}</dl>;
}

export interface DescriptionItemProps {
  label: string;
  children?: React.ReactNode;
  /** Dato ausente: pinta `emptyLabel` atenuado (`data-empty`); nunca se omite ni se pinta `0` o «—». */
  empty?: boolean;
  /** Copy del vacío; el texto final lo unifica `system-vocabulary-review`. */
  emptyLabel?: string;
  /** Cifra o documento: `tabular-nums`. */
  numeric?: boolean;
  /** Línea secundaria bajo el valor (una hora bajo una fecha); atenuada y `text-xs` siempre. */
  secondary?: React.ReactNode;
  /** Ocupa las dos columnas (`@md:col-span-2`). */
  wide?: boolean;
  className?: string;
}

export function DescriptionItem({
  label,
  children,
  empty = false,
  emptyLabel = 'Sin registrar',
  numeric = false,
  secondary,
  wide = false,
  className,
}: DescriptionItemProps) {
  return (
    <div className={cn(wide && '@md:col-span-2', className)}>
      <dt className="text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {label}
      </dt>
      <dd
        className={cn(
          'mt-1 text-sm font-medium break-words text-iwana-primary dark:text-white/90',
          numeric && 'tabular-nums',
        )}
      >
        {empty ? (
          <span
            data-empty=""
            className="font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400"
          >
            {emptyLabel}
          </span>
        ) : (
          children
        )}
        {secondary != null ? (
          <p className="text-xs font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {secondary}
          </p>
        ) : null}
      </dd>
    </div>
  );
}
