import * as React from 'react';
import { cn } from '../lib/utils';

/**
 * Lista de datos con la etiqueta a la izquierda (contrato DS 2026-12-08 §3.14 y §4.4). Es la
 * disposición de `PortalFieldList`/`PortalFieldRow`, contrato congelado de MOD05 v1.0 y v1.1
 * (`docs/specs/2026-11-10-mod05-ficha-suscriptor-estilo-uisp-ux.md` §8): misma API y mismo
 * comportamiento con las clases pasadas a tokens. Convive con `DescriptionList` (etiqueta sobre el
 * valor): son dos disposiciones distintas.
 */
const listClassName = 'divide-y divide-line-subtle';

// Dos columnas desde `sm`, llenado por filas; sin `divide-y` porque cada columna arranca sin línea.
const twoColumnListClassName =
  'grid grid-cols-1 *:border-line-subtle [&>*+*]:border-t sm:grid-cols-2 sm:gap-x-6 sm:[&>*:nth-child(2)]:border-t-0';

export interface FieldListProps {
  children: React.ReactNode;
  /** `1` (defecto) una columna; `2` reparte las filas en dos columnas desde `sm`. */
  columns?: 1 | 2 | undefined;
  className?: string | undefined;
}

export function FieldList({ children, columns = 1, className }: FieldListProps) {
  return (
    <dl className={cn(columns === 2 ? twoColumnListClassName : listClassName, className)}>
      {children}
    </dl>
  );
}

export interface FieldRowProps {
  label: string;
  children?: React.ReactNode;
  /** Muestra «Sin dato» atenuado en lugar del valor. */
  empty?: boolean | undefined;
  /** Solo con `empty`: reemplaza «Sin dato» («Sin área», «No requiere»). Sin `empty` se ignora. */
  emptyLabel?: string | undefined;
  /** `font-mono` para ID visible, documento enmascarado o importes. */
  mono?: boolean | undefined;
  /** Enlace o botón de icono al final del `dd`; debe llevar `aria-label` que nombre el dato. */
  action?: React.ReactNode | undefined;
  className?: string | undefined;
}

export function FieldRow({
  label,
  children,
  empty = false,
  emptyLabel,
  mono = false,
  action,
  className,
}: FieldRowProps) {
  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-0.5 py-2 sm:grid-cols-[minmax(7rem,38%)_1fr] sm:gap-3',
        className,
      )}
    >
      <dt className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">{label}</dt>
      <dd className="flex min-w-0 items-center justify-between gap-2 text-sm break-words text-iwana-primary dark:text-white/90">
        {empty ? (
          <span className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {emptyLabel || 'Sin dato'}
          </span>
        ) : (
          <span className={cn('min-w-0', mono && 'font-mono')}>{children}</span>
        )}
        {action && <span className="shrink-0">{action}</span>}
      </dd>
    </div>
  );
}
