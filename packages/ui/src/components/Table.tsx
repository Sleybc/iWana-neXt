// packages/ui/src/components/Table.tsx
'use client';

import * as React from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { cn } from '../lib/utils';
import { SkeletonBlock } from '../skeleton';

/**
 * Tabla del sistema iWana neXt (contrato DS 2026-12-08 §3.12; la composición de listado está en §3.15).
 * Un solo primitive para el listado de entidades y la tabla de cifras. El contenedor (borde, radio
 * y sombra) es una `Card padding="none"` que pone la pantalla: con `BulkActionBar` sin
 * `overflow-hidden` (§2.12 regla a); tabla sola o matriz, con `overflow-hidden`. El pie
 * (`TablePager`) es hermano del scroller, nunca hijo. El estado en URL llega por callbacks.
 */
export type TableDensity = 'comfy' | 'compact';
/** Columna fija: `wide` 18 rem (identidad del listado) · `narrow` 10 rem (primera columna de una matriz). */
export type TableFixedColumn = 'wide' | 'narrow';
export type TableSortDirection = 'asc' | 'desc';
export interface TableSort {
  by: string;
  dir: TableSortDirection;
}
/** Sustantivo del recurso: alimenta conteos y anuncios. `feminine` concuerda «seleccionadas». */
export interface TableResource {
  singular: string;
  plural: string;
  feminine?: boolean;
}

type TableSection = 'head' | 'body' | 'foot';
const TableSectionContext = React.createContext<TableSection>('body');
interface TableContextValue {
  fixedColumn: TableFixedColumn | undefined;
  fixedHead: boolean;
  busy: boolean;
}
const TableContext = React.createContext<TableContextValue>({
  fixedColumn: undefined,
  fixedHead: false,
  busy: false,
});

// Cadenas literales completas: Tailwind las detecta por escaneo, no por interpolación.
const fixedWidthClassName: Record<TableFixedColumn, string> = {
  wide: 'min-w-72 max-w-72',
  narrow: 'min-w-40 max-w-40',
};
const scrollPaddingClassName: Record<TableFixedColumn, string> = {
  wide: 'scroll-pl-72',
  narrow: 'scroll-pl-40',
};
// Sombra de la columna fija solo con contenido desplazado bajo ella (§3.12 «Columna fija»).
const fixedShadowClassName =
  'group-data-[scrolled=true]/scroller:[box-shadow:8px_0_8px_-6px_var(--sticky-shadow),inset_-1px_0_0_var(--color-line)]';
const focusInsetClassName =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus';

export type TableProps = (
  | { fixedHead?: false; regionLabelledBy?: string | undefined }
  | { fixedHead: true; regionLabelledBy: string }
) & {
  /** Nombre accesible de la tabla (sr-only). Sin `caption` no se publica. */
  caption: string;
  density?: TableDensity;
  fixedColumn?: TableFixedColumn | undefined;
  /** Matriz de cifras: ancho mínimo de 64 rem y scroll horizontal (§3.12 «Tabla de cifras»). */
  wide?: boolean;
  /** Carga: cuerpo `aria-busy` + `cursor-progress`, cabeceras de orden deshabilitadas, sin opacidad. */
  busy?: boolean;
  /** Anuncio de carga («Cargando suscriptores…»), `role="status"` siempre en el árbol. */
  busyLabel?: string;
  /** Clases del scroller (p. ej. `max-md:hidden` cuando bajo `md` el listado pasa a `DataList`). */
  className?: string | undefined;
  children: React.ReactNode;
};

function Table({
  caption,
  density = 'comfy',
  fixedHead = false,
  regionLabelledBy,
  fixedColumn,
  wide = false,
  busy = false,
  busyLabel,
  className,
  children,
}: TableProps) {
  const [scrolled, setScrolled] = React.useState(false);
  const scrollerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const node = scrollerRef.current;
    if (!node) return;
    const update = () => setScrolled(node.scrollLeft > 0);
    node.addEventListener('scroll', update, { passive: true });
    return () => node.removeEventListener('scroll', update);
  }, []);

  const context = React.useMemo(
    () => ({ fixedColumn, fixedHead, busy }),
    [fixedColumn, fixedHead, busy],
  );
  const isRegion = regionLabelledBy !== undefined;

  return (
    <TableContext.Provider value={context}>
      <div
        ref={scrollerRef}
        data-scrolled={scrolled}
        {...(isRegion ? { role: 'region', 'aria-labelledby': regionLabelledBy, tabIndex: 0 } : {})}
        className={cn(
          'group/scroller relative',
          fixedHead ? 'max-h-80 overflow-auto' : 'overflow-x-auto',
          fixedColumn && scrollPaddingClassName[fixedColumn],
          isRegion && focusInsetClassName,
          className,
        )}
      >
        <table
          data-density={density}
          data-fixed-head={fixedHead || undefined}
          className={cn(
            'group/table w-full border-separate border-spacing-0 text-sm',
            wide && 'min-w-256',
          )}
        >
          <caption className="sr-only">{caption}</caption>
          {children}
        </table>
        <p role="status" className="sr-only">
          {busy ? busyLabel : ''}
        </p>
      </div>
    </TableContext.Provider>
  );
}
Table.displayName = 'Table';

const TableHeader = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>((props, ref) => (
  <TableSectionContext.Provider value="head">
    <thead ref={ref} {...props} />
  </TableSectionContext.Provider>
));
TableHeader.displayName = 'TableHeader';

const TableBody = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => {
  const { busy } = React.useContext(TableContext);
  return (
    <TableSectionContext.Provider value="body">
      <tbody
        ref={ref}
        aria-busy={busy || undefined}
        className={cn(busy && 'cursor-progress', className)}
        {...props}
      />
    </TableSectionContext.Provider>
  );
});
TableBody.displayName = 'TableBody';

/** Pie de totales: sus celdas toman fondo y borde propios (el `tr` no los hereda). */
const TableFooter = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>((props, ref) => (
  <TableSectionContext.Provider value="foot">
    <tfoot ref={ref} {...props} />
  </TableSectionContext.Provider>
));
TableFooter.displayName = 'TableFooter';

export interface TableRowProps extends React.HTMLAttributes<HTMLTableRowElement> {
  /** `aria-selected`; con `true` el fondo es opaco (`--color-row-selected`) y el hover no lo cambia. */
  selected?: boolean | undefined;
  /** Retirado o anulado: atenúa las celdas con escalón de token, nunca con opacidad (§3.12). */
  inactive?: boolean;
  /**
   * Fila clicable (un solo patrón, §3.12): el clic del ratón fuera de `a, button, input, label,
   * select` abre el detalle. La fila no lleva `role` ni es un tab stop: el teclado usa el enlace
   * real de la primera celda. Si la pantalla la enfoca por código (`tabIndex`, p. ej. `-1` con
   * flechas entre filas), lleva el contorno `focus-visible` del token `focus` (v2.41, §3.41.12).
   */
  onActivate?: () => void;
}

const TableRow = React.forwardRef<HTMLTableRowElement, TableRowProps>(
  ({ selected, inactive, onActivate, onClick, className, tabIndex, ...props }, ref) => (
    <tr
      ref={ref}
      aria-selected={selected}
      tabIndex={tabIndex}
      onClick={(event) => {
        onClick?.(event);
        // Lo que se pulsa en un portal (menú de la fila) sube por React hasta aquí sin estar en la fila.
        const inside = event.currentTarget.contains(event.target as Node);
        if (!onActivate || event.defaultPrevented || !inside) return;
        const interactive = (event.target as Element).closest('a, button, input, label, select');
        if (interactive && event.currentTarget.contains(interactive)) return;
        onActivate();
      }}
      className={cn(
        'group/row h-14 group-data-[density=compact]/table:h-10',
        selected
          ? 'bg-(--color-row-selected)'
          : 'bg-white hover:bg-iwana-surface-soft focus-within:bg-iwana-surface-soft dark:bg-dark-surface-2 dark:hover:bg-dark-surface-3 dark:focus-within:bg-dark-surface-3',
        inactive && '[&_td]:text-iwana-neutral-700 dark:[&_td]:text-iwana-neutral-400',
        onActivate && 'cursor-pointer',
        onActivate && tabIndex !== undefined && focusInsetClassName,
        className,
      )}
      {...props}
    />
  ),
);
TableRow.displayName = 'TableRow';

export interface TableHeadProps extends React.ThHTMLAttributes<HTMLTableCellElement> {
  /** Cifras a la derecha. */
  align?: 'left' | 'right';
  /** Celda de la columna fija (cabecera de la primera columna). */
  fixed?: boolean;
}

function headClassName(
  { fixedColumn, fixedHead }: TableContextValue,
  align: 'left' | 'right',
  fixed: boolean,
) {
  return cn(
    'h-10 whitespace-nowrap border-b border-line bg-iwana-surface-soft px-3 text-xs font-medium uppercase tracking-wide text-iwana-neutral-800 dark:bg-dark-surface-3 dark:text-iwana-neutral-300',
    align === 'right' ? 'text-right' : 'text-left',
    fixedHead && 'sticky top-0 z-20',
    fixed && [
      'sticky left-0 truncate',
      fixedHead ? 'z-30' : 'z-10',
      fixedColumn && fixedWidthClassName[fixedColumn],
      fixedShadowClassName,
    ],
  );
}

const TableHead = React.forwardRef<HTMLTableCellElement, TableHeadProps>(
  ({ align = 'left', fixed = false, scope = 'col', className, ...props }, ref) => {
    const context = React.useContext(TableContext);
    return (
      <th
        ref={ref}
        scope={scope}
        className={cn(headClassName(context, align, fixed), className)}
        {...props}
      />
    );
  },
);
TableHead.displayName = 'TableHead';

export interface TableSortableHeadProps extends Omit<TableHeadProps, 'children' | 'onClick'> {
  /** Campo lógico de la columna; debe estar en `meta.capabilities.sortableFields` (ADR-065). */
  field: string;
  /** Rótulo visible; alimenta el nombre accesible del botón. */
  children: string;
  /** Orden vigente; `null` = orden por defecto del recurso. */
  activeSort: TableSort | null;
  /** Ciclo ascendente → descendente → `null` (orden por defecto). La pantalla vuelve a página 1. */
  onSortChange: (next: TableSort | null) => void;
  /** Orden en vuelo. Por defecto hereda `busy` de la tabla. */
  loading?: boolean;
  /** `lg` (v2.39): el botón mide `h-11 min-w-11` con cualquier puntero, solo si un CA exige 44 (CA-ORD-08). */
  size?: 'md' | 'lg';
}

function nextSort(field: string, active: TableSort | null): TableSort | null {
  if (active?.by !== field) return { by: field, dir: 'asc' };
  return active.dir === 'asc' ? { by: field, dir: 'desc' } : null;
}

/** El nombre enuncia la acción siguiente (ADR-065 §22). */
function sortButtonName(label: string, dir: TableSortDirection | null) {
  if (dir === 'asc') return `Ordenar por ${label}, descendente`;
  if (dir === 'desc') return `Quitar orden por ${label}`;
  return `Ordenar por ${label}, ascendente`;
}

/**
 * Cabecera ordenable (§3.12 «Orden por columna»). `aria-sort` `none` en las inactivas. Bajo `sm`
 * no hay botón (ADR-065 §21): el orden sale a la barra de filtros y queda el rótulo plano.
 */
const TableSortableHead = React.forwardRef<HTMLTableCellElement, TableSortableHeadProps>(
  (
    { field, children, activeSort, onSortChange, loading, size = 'md', align = 'left', ...props },
    ref,
  ) => {
    const { busy } = React.useContext(TableContext);
    const active = activeSort?.by === field;
    const dir = active ? activeSort.dir : null;
    const Icon = dir === 'asc' ? ArrowUp : dir === 'desc' ? ArrowDown : ChevronsUpDown;

    return (
      <TableHead
        ref={ref}
        align={align}
        aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}
        {...props}
      >
        <span className="sm:hidden">{children}</span>
        <button
          type="button"
          disabled={loading ?? busy}
          aria-label={sortButtonName(children, dir)}
          onClick={() => onSortChange(nextSort(field, activeSort))}
          className={cn(
            // El botón no hereda `text-transform` ni `letter-spacing`: la receta del encabezado (v2.53) se repite.
            'inline-flex items-center gap-1 rounded-sm uppercase tracking-wide transition-colors max-sm:hidden',
            size === 'lg' ? 'h-11 min-w-11' : 'pointer-coarse:h-11 pointer-coarse:min-w-11',
            'disabled:pointer-events-none disabled:opacity-50',
            focusInsetClassName,
            // Con el icono delante, `inline-flex` toma su línea base de él y sube el rótulo: en bloque
            // queda a la altura de las demás cabeceras.
            align === 'right' && 'ml-auto flex w-fit flex-row-reverse',
            // No solo color ni solo icono (1.4.1): el activo también sube a semibold.
            active
              ? 'font-semibold text-iwana-primary dark:text-white'
              : 'hover:text-iwana-primary dark:hover:text-white',
          )}
        >
          {children}
          <Icon
            aria-hidden="true"
            className={cn(
              'size-4 shrink-0',
              active
                ? 'text-iwana-primary dark:text-white'
                : 'text-iwana-neutral-700 dark:text-iwana-neutral-400',
            )}
          />
        </button>
      </TableHead>
    );
  },
);
TableSortableHead.displayName = 'TableSortableHead';

export interface TableCellProps extends React.ThHTMLAttributes<HTMLTableCellElement> {
  /** `th scope="row"`: la primera celda de la fila (identidad). */
  rowHeader?: boolean;
  /** Celda de la columna fija. */
  fixed?: boolean;
  /** Cifra: a la derecha, mono y tabular (su cabecera lleva `align="right"`). */
  numeric?: boolean;
  /** Valor técnico que no es un monto (código, SKU, identificador): `font-mono tabular-nums` (v2.38, d.2). */
  mono?: boolean;
}

const TableCell = React.forwardRef<HTMLTableCellElement, TableCellProps>(
  (
    { rowHeader = false, fixed = false, numeric = false, mono = false, className, ...props },
    ref,
  ) => {
    const { fixedColumn } = React.useContext(TableContext);
    const foot = React.useContext(TableSectionContext) === 'foot';
    const classes = cn(
      'px-3 align-middle text-sm text-iwana-primary dark:text-white/90',
      foot
        ? 'h-10 border-t border-line bg-iwana-surface-soft font-semibold dark:bg-dark-surface-3'
        : 'border-b border-line-subtle py-2 group-data-[density=compact]/table:py-1',
      rowHeader ? 'text-left' : undefined,
      rowHeader && !foot && 'font-normal',
      numeric && 'text-right font-mono tabular-nums',
      numeric && !foot && 'font-medium',
      mono && 'font-mono tabular-nums',
      fixed && [
        'sticky left-0 z-10 truncate',
        !foot && 'bg-inherit',
        fixedColumn && fixedWidthClassName[fixedColumn],
        fixedShadowClassName,
      ],
      className,
    );
    return rowHeader ? (
      <th ref={ref} scope="row" className={classes} {...props} />
    ) : (
      <td ref={ref} className={classes} {...props} />
    );
  },
);
TableCell.displayName = 'TableCell';

export interface TableGroupRowProps {
  /** Total de columnas de la tabla. */
  colSpan: number;
  /** Nombre del grupo; el valor que agrupa no se repite como columna. */
  children: React.ReactNode;
  /** Conteo del grupo ya redactado («2 reportes»), de la lista filtrada. */
  count?: string;
}

/** Fila de encabezado de grupo (§3.12, variante aditiva `groupRow`, v2.18). */
function TableGroupRow({ colSpan, children, count }: TableGroupRowProps) {
  return (
    <tr>
      <th
        scope="colgroup"
        colSpan={colSpan}
        className="h-10 border-b border-line bg-iwana-surface-soft px-3 text-left text-xs font-semibold text-iwana-primary dark:bg-dark-surface-3 dark:text-white/90"
      >
        {children}
        {count ? (
          <span className="ml-2 font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {count}
          </span>
        ) : null}
      </th>
    </tr>
  );
}
TableGroupRow.displayName = 'TableGroupRow';

export interface TableSkeletonRowsProps {
  /** Columnas totales (la primera incluye casilla y avatar si se piden). */
  columns: number;
  rows?: number;
  /** Primera columna con la forma de identidad: `tile` y dos líneas, columna fija. */
  identity?: boolean;
  /** Casilla en la primera celda. */
  selectable?: boolean;
}

/** Filas skeleton con la forma de la fila (§3.12 «loading»): 6 por defecto, `aria-hidden`. */
function TableSkeletonRows({
  columns,
  rows = 6,
  identity = false,
  selectable = false,
}: TableSkeletonRowsProps) {
  return Array.from({ length: rows }, (_, row) => (
    <TableRow key={row} aria-hidden="true">
      {Array.from({ length: columns }, (_, column) =>
        column === 0 ? (
          <TableCell key={column} fixed={identity}>
            <div className="flex items-center gap-2">
              {selectable ? <SkeletonBlock className="size-8 shrink-0 rounded-lg" /> : null}
              {identity ? <SkeletonBlock className="size-9 shrink-0 rounded-xl" /> : null}
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <SkeletonBlock className="h-4 w-3/4 rounded-lg" />
                {identity ? <SkeletonBlock className="h-3 w-1/2 rounded-lg" /> : null}
              </div>
            </div>
          </TableCell>
        ) : (
          <TableCell key={column}>
            <SkeletonBlock className="h-4 w-full rounded-lg" />
          </TableCell>
        ),
      )}
    </TableRow>
  ));
}
TableSkeletonRows.displayName = 'TableSkeletonRows';

export {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableGroupRow,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeletonRows,
  TableSortableHead,
};
