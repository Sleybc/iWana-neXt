// packages/ui/src/components/ListToolbar.tsx
'use client';

import * as React from 'react';
import { Check, ChevronDown, Search, SlidersHorizontal } from 'lucide-react';
import { cn } from '../lib/utils';
import { Badge } from './Badge';
import { Button } from './Button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './DropdownMenu';
import { FilterChip } from './FilterChip';
import { Input } from './Input';
import { SegmentedControl } from './SegmentedControl';
import { Select } from './Select';
import type { TableDensity } from './Table';

const SEARCH_DEBOUNCE_MS = 200;

export interface ListToolbarSearch {
  /** Valor vigente en la URL. */
  value: string;
  /** Se llama tras 200 ms sin teclear (o al perder el foco antes); la pantalla vuelve a página 1 y limpia la selección. */
  onSearchChange: (value: string) => void;
  /** Nombre accesible del buscador: «Buscar suscriptor». */
  label: string;
  /** Lo que busca: «Nombre, documento, teléfono o correo». */
  placeholder?: string;
  /** Tope de caracteres del buscador, visible para quien teclea (v2.35, E7). Se pasa a `Input`. */
  maxLength?: number;
  /** Para devolverle el foco tras «Limpiar filtros». */
  inputRef?: React.Ref<HTMLInputElement>;
}

export interface ListToolbarStatusOption {
  value: string;
  label: string;
  /** Conteo del estado; se conserva mientras el listado carga. */
  count?: number;
  /** Debe empezar por el texto visible (2.5.3): «Activos, 14 suscriptores». */
  ariaLabel?: string;
}

interface ListToolbarStatusFilterBase {
  /** Nombre del grupo: «Filtrar por estado». */
  label: string;
  options: readonly ListToolbarStatusOption[];
}

/** Valor único (defecto): siempre hay exactamente un chip pulsado. */
export interface ListToolbarStatusFilterSingle extends ListToolbarStatusFilterBase {
  multiple?: false;
  value: string;
  onValueChange: (value: string) => void;
}

/**
 * Multiselección (v2.38, d.4): cada chip es un `aria-pressed` independiente; puede haber 0, 1 o
 * varios pulsados y sin ninguno el listado no filtra por estado.
 */
export interface ListToolbarStatusFilterMultiple extends ListToolbarStatusFilterBase {
  multiple: true;
  value: readonly string[];
  onValueChange: (value: string[]) => void;
}

export type ListToolbarStatusFilter =
  | ListToolbarStatusFilterSingle
  | ListToolbarStatusFilterMultiple;

/**
 * Marcas independientes (v2.46, ola 3) junto al estado de valor único: 0..n pulsadas, sin conteo.
 * `onValueChange` recibe los valores pulsados en el orden de `options`.
 */
export interface ListToolbarToggleFilters {
  /** Nombre del grupo: «Filtrar por riesgo». */
  label: string;
  options: readonly { value: string; label: string }[];
  value: readonly string[];
  onValueChange: (value: string[]) => void;
}

export interface ListToolbarMoreFilters {
  /** Filtros **secundarios** activos; el badge se oculta en 0. */
  activeCount: number;
  /** Abre el panel «Más filtros» (`OperationalSidePeek`, de la pantalla). */
  onOpen: () => void;
  buttonRef?: React.Ref<HTMLButtonElement>;
}

export interface ListToolbarSortOption {
  value: string;
  label: string;
}

export interface ListToolbarSort {
  /** Opciones del dominio: «Más recientes primero», «Nombre, A a Z». */
  options: readonly ListToolbarSortOption[];
  value: string;
  onValueChange: (value: string) => void;
}

export interface ListToolbarProps {
  search?: ListToolbarSearch;
  statusFilter?: ListToolbarStatusFilter;
  toggleFilters?: ListToolbarToggleFilters;
  /**
   * Controles propios del dominio en la primera fila, entre el buscador y «Más filtros» (p. ej. un
   * `FilterChip` con menú de etapas, v2.53). El nombre accesible y el estado son de quien los pasa.
   */
  filters?: React.ReactNode;
  moreFilters?: ListToolbarMoreFilters;
  sort?: ListToolbarSort;
  /** Densidad de filas (solo desde `md`: bajo `md` no hay tabla). La persistencia es de la pantalla. */
  density?: { value: TableDensity; onValueChange: (value: TableDensity) => void };
  /**
   * Listado cargando: deshabilita «Más filtros», orden y densidad. El buscador y los chips no se
   * deshabilitan: el primero perdería el foco al teclear y los conteos se conservan (§3.15).
   * «Ordenar» usa `aria-disabled`: no abre, pero conserva el foco de quien acaba de ordenar.
   */
  busy?: boolean;
  /**
   * `lg` (v2.39, G): el buscador y los chips de estado miden 44 px con cualquier puntero. «Más
   * filtros», orden y densidad no cambian. Solo donde un CA exige 44 (directorio de web).
   */
  size?: 'md' | 'lg';
  className?: string;
}

const DENSITY_OPTIONS = [
  { value: 'comfy', label: 'Cómoda' },
  { value: 'compact', label: 'Compacta' },
] as const;

function SearchField({ search, size }: { search: ListToolbarSearch; size: 'md' | 'lg' }) {
  const { value, onSearchChange } = search;
  const [draft, setDraft] = React.useState(value);
  const timer = React.useRef<number | undefined>(undefined);
  const lastEmitted = React.useRef(value);
  // Valor tecleado aún sin confirmar; se confirma al perder el foco (clic en otra pestaña o filtro).
  const pending = React.useRef<string | null>(null);
  const emit = React.useRef(onSearchChange);
  emit.current = onSearchChange;

  // Un cambio externo (p. ej. «Limpiar filtros») reemplaza el borrador; el eco del propio valor emitido no.
  React.useEffect(() => {
    if (value === lastEmitted.current) return;
    window.clearTimeout(timer.current);
    pending.current = null;
    lastEmitted.current = value;
    setDraft(value);
  }, [value]);
  // Al desmontar no se emite: si el desmontaje es una navegación, el `replace` del consumidor
  // (con su ruta y query viejas) revertiría el destino. El clic que navega ya hizo perder el foco.
  React.useEffect(() => () => window.clearTimeout(timer.current), []);

  const confirm = (next: string) => {
    window.clearTimeout(timer.current);
    pending.current = null;
    lastEmitted.current = next;
    emit.current(next);
  };

  return (
    <Input
      ref={search.inputRef}
      type="search"
      size={size}
      aria-label={search.label}
      {...(search.placeholder ? { placeholder: search.placeholder } : {})}
      {...(search.maxLength !== undefined ? { maxLength: search.maxLength } : {})}
      autoComplete="off"
      startIcon={<Search className="size-4" />}
      containerClassName="relative min-w-0 flex-1 basis-64"
      value={draft}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        pending.current = next;
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => confirm(next), SEARCH_DEBOUNCE_MS);
      }}
      onBlur={() => {
        if (pending.current !== null) confirm(pending.current);
      }}
    />
  );
}

/** Orden desde `md`: menú de `menuitemradio` con check; el foco inicial va a la opción marcada. */
function SortMenu({ sort, busy }: { sort: ListToolbarSort; busy: boolean }) {
  const [open, setOpen] = React.useState(false);
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() =>
      menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus(),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  return (
    <DropdownMenu open={open} onOpenChange={(next) => setOpen(next && !busy)}>
      {/* Ocupado: `aria-disabled` y no `disabled`, que le quitaría el foco a quien acaba de
          ordenar. El menú no abre. */}
      <DropdownMenuTrigger
        asChild
        ref={triggerRef}
        onClick={(event) => {
          if (busy) event.preventDefault();
        }}
        onKeyDown={(event) => {
          // Solo las teclas que abren: Escape y los atajos siguen su camino.
          const opens = ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key);
          const modified = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
          if (busy && opens && !modified) event.preventDefault();
        }}
      >
        <Button
          type="button"
          variant="secondary"
          size="md"
          aria-disabled={busy || undefined}
          className="max-md:hidden aria-disabled:pointer-events-none aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        >
          Ordenar
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent ref={menuRef} width="w-64">
        {sort.options.map((option) => {
          const checked = option.value === sort.value;
          return (
            <DropdownMenuItem
              key={option.value}
              role="menuitemradio"
              aria-checked={checked}
              onClick={() => {
                sort.onValueChange(option.value);
                // La opción se desmonta con el menú: el foco vuelve a «Ordenar».
                triggerRef.current?.focus();
              }}
            >
              {option.label}
              {checked ? <Check aria-hidden="true" className="ml-auto" /> : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Barra de herramientas del listado (contrato DS 2026-12-08 §3.15 «ListToolbar»): buscador con
 * debounce de 200 ms, «Más filtros» con conteo, orden (menú desde `md`, `Select` «Ordenar por» bajo
 * `md`, las mismas opciones), chips de estado (exactamente uno pulsado; con `multiple`, 0..n) y densidad. El
 * estado vive en la URL de la pantalla y llega por callbacks; la franja de filtros activos y el
 * orden vigente son de `TableResultsStrip`.
 */
function ListToolbar({
  search,
  statusFilter,
  toggleFilters,
  filters,
  moreFilters,
  sort,
  density,
  busy = false,
  size = 'md',
  className,
}: ListToolbarProps) {
  const statusGroup = statusFilter ? (
    <div role="group" aria-label={statusFilter.label} className="flex flex-wrap gap-2">
      {statusFilter.options.map((option) => {
        const pressed = statusFilter.multiple
          ? statusFilter.value.includes(option.value)
          : option.value === statusFilter.value;
        return (
          <FilterChip
            key={option.value}
            size={size}
            pressed={pressed}
            {...(option.count !== undefined ? { count: option.count } : {})}
            {...(option.ariaLabel ? { 'aria-label': option.ariaLabel } : {})}
            onClick={() => {
              if (statusFilter.multiple) {
                statusFilter.onValueChange(
                  pressed
                    ? statusFilter.value.filter((value) => value !== option.value)
                    : [...statusFilter.value, option.value],
                );
                return;
              }
              // Pulsar el activo no lo apaga: siempre hay exactamente uno.
              if (!pressed) statusFilter.onValueChange(option.value);
            }}
          >
            {option.label}
          </FilterChip>
        );
      })}
    </div>
  ) : null;
  const toggleGroup = toggleFilters ? (
    <div
      role="group"
      aria-label={toggleFilters.label}
      className={cn('flex flex-wrap gap-2', statusFilter && 'md:border-l md:border-line md:pl-4')}
    >
      {toggleFilters.options.map((option) => {
        const pressed = toggleFilters.value.includes(option.value);
        return (
          <FilterChip
            key={option.value}
            size={size}
            pressed={pressed}
            onClick={() => {
              const next = new Set(toggleFilters.value);
              if (pressed) next.delete(option.value);
              else next.add(option.value);
              toggleFilters.onValueChange(
                toggleFilters.options.map((o) => o.value).filter((value) => next.has(value)),
              );
            }}
          >
            {option.label}
          </FilterChip>
        );
      })}
    </div>
  ) : null;
  return (
    <div className={cn('flex flex-col gap-3 px-4 py-4 md:px-5', className)}>
      {search || filters || moreFilters || sort || density ? (
        <div className="flex flex-wrap items-center gap-2">
          {search ? <SearchField search={search} size={size} /> : null}
          {filters}
          {moreFilters ? (
            <Button
              ref={moreFilters.buttonRef}
              type="button"
              variant="secondary"
              size="md"
              aria-haspopup="dialog"
              disabled={busy}
              onClick={moreFilters.onOpen}
            >
              <SlidersHorizontal aria-hidden="true" />
              Más filtros
              {moreFilters.activeCount > 0 ? (
                <>
                  <Badge variant="primary" aria-hidden="true">
                    {moreFilters.activeCount}
                  </Badge>
                  <span className="sr-only">
                    , {moreFilters.activeCount}{' '}
                    {moreFilters.activeCount === 1 ? 'activo' : 'activos'}
                  </span>
                </>
              ) : null}
            </Button>
          ) : null}
          {sort ? (
            <>
              <SortMenu sort={sort} busy={busy} />
              <div className="min-w-40 flex-1 md:hidden">
                <Select
                  aria-label="Ordenar por"
                  disabled={busy}
                  value={sort.value}
                  options={sort.options.map((option) => ({ ...option }))}
                  onChange={(event) => sort.onValueChange(event.target.value)}
                />
              </div>
            </>
          ) : null}
          {density ? (
            <SegmentedControl
              aria-label="Densidad de filas"
              size="sm"
              shape="pill"
              className="max-md:hidden"
              disabled={busy}
              options={DENSITY_OPTIONS}
              value={density.value}
              onValueChange={(next) => density.onValueChange(next as TableDensity)}
            />
          ) : null}
        </div>
      ) : null}
      {statusGroup || toggleGroup ? (
        toggleGroup ? (
          <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:gap-x-4">
            {statusGroup}
            {toggleGroup}
          </div>
        ) : (
          statusGroup
        )
      ) : null}
    </div>
  );
}
ListToolbar.displayName = 'ListToolbar';

export { ListToolbar };
