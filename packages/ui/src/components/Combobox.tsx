'use client';

import * as React from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Check, Search, X } from 'lucide-react';
import { mergeAriaDescribedBy } from '../lib/aria';
import { fieldErrorClassName } from '../lib/field';
import { FieldLabel } from '../lib/field-parts';
import { useAnchoredMenuStyle } from '../lib/anchored-menu';
import { listboxOptionClassName, listboxSurfaceClassName } from '../lib/listbox';
import { usePortalContainer } from '../lib/portal-container';
import { useMarkTouched } from '../lib/touched-fields';
import { cn } from '../lib/utils';
import { SkeletonBlock } from '../skeleton';
import { Badge } from './Badge';
import { Button } from './Button';
import { Input } from './Input';

/**
 * `Combobox` y `ComboboxMulti` (contrato DS 2026-12-08 §3.41.1): campo con búsqueda en el servidor y
 * lista flotante. Absorben a `SearchablePicker` del portal; cumplen los CA-PICK del contrato
 * `2026-07-25-searchable-picker-ds-contrato.md` (umbral, debounce, cancelación, estados S1-S6,
 * región viva y teclado). El foco real no sale del `input`: la opción activa va por
 * `aria-activedescendant`.
 */

export interface ComboboxResult<T> {
  items: T[];
  /** Hay más resultados que `items`: la lista muestra la banda «Afina la búsqueda» (S6). */
  hasMore?: boolean | undefined;
}

export interface ComboboxLabels<T> {
  /** Anuncio mientras busca. */
  searching: string;
  /** Sin coincidencias (S4). */
  empty: string;
  /** La búsqueda falló (S5). */
  error: string;
  retry: string;
  /** Pista bajo el mínimo de caracteres (S1). Defecto: «Escribe al menos {minChars} caracteres». */
  minChars: string;
  /** «N resultados»: lo que anuncia la región viva tras cada búsqueda estable. */
  count: (result: { items: readonly T[]; hasMore: boolean }) => string;
  /** Banda de truncado (S6). */
  truncated: (n: number) => string;
  /** Nombre accesible del botón de limpiar la selección. */
  clear: string;
  /** Nombre accesible de la lista. */
  listbox: string;
  /** Nombre accesible del botón de quitar un elemento (solo `ComboboxMulti`). */
  remove: (label: string) => string;
}

export interface ComboboxBaseProps<T> {
  getKey: (item: T) => string;
  getLabel: (item: T) => string;
  /** Contenido de la opción; el defecto es el texto de `getLabel`. No puede quitar el `role="option"`. */
  renderOption?:
    | ((args: { item: T; active: boolean; selected: boolean }) => React.ReactNode)
    | undefined;
  /** Búsqueda en el servidor. Debe respetar `signal`: una consulta nueva cancela la anterior. */
  onSearch: (query: string, signal: AbortSignal) => Promise<ComboboxResult<T>>;
  /** Defecto 2 (CA-PICK-01), sobre el texto sin espacios de los bordes. */
  minChars?: number | undefined;
  /** Defecto 300 (CA-PICK-02). */
  debounceMs?: number | undefined;
  placeholder?: string | undefined;
  label?: React.ReactNode | undefined;
  disabled?: boolean | undefined;
  invalid?: boolean | undefined;
  readOnly?: boolean | undefined;
  /** El `FormField` lo inyecta. */
  id?: string | undefined;
  'aria-describedby'?: string | undefined;
  'aria-invalid'?: boolean | 'true' | 'false' | undefined;
  className?: string | undefined;
  labels?: Partial<ComboboxLabels<T>> | undefined;
}

export interface ComboboxProps<T> extends ComboboxBaseProps<T> {
  value: T | null;
  /** `null` = limpiar o empezar a editar. */
  onValueChange: (next: T | null) => void;
}

export interface ComboboxMultiProps<T> extends ComboboxBaseProps<T> {
  /** Orden de inserción de la persona. */
  value: T[];
  onValueChange: (next: T[]) => void;
  /** Backspace con el campo vacío quita el último elemento (CA-PICK-16). Defecto `true`. */
  backspaceRemovesLast?: boolean | undefined;
}

const DEFAULT_MIN_CHARS = 2;
const DEFAULT_DEBOUNCE_MS = 300;

function buildLabels<T>(minChars: number): ComboboxLabels<T> {
  return {
    searching: 'Buscando…',
    empty: 'Sin resultados',
    error: 'No fue posible buscar.',
    retry: 'Reintentar',
    minChars: `Escribe al menos ${minChars} caracteres`,
    count: ({ items, hasMore }) =>
      hasMore
        ? `Mostrando ${items.length} resultados. Afina la búsqueda.`
        : `${items.length} ${items.length === 1 ? 'resultado' : 'resultados'}`,
    truncated: (n) => `Mostrando los ${n} más relevantes. Afina la búsqueda.`,
    clear: 'Limpiar selección',
    listbox: 'Resultados',
    remove: (label) => `Quitar ${label}`,
  };
}

type Phase = 'closed' | 'threshold' | 'loading' | 'results' | 'empty' | 'error';

// --- Búsqueda (compartida por el simple y el múltiple) -----------------------------------------

interface LookupOptions<T> {
  onSearch: ComboboxBaseProps<T>['onSearch'];
  minChars: number;
  debounceMs: number;
  disabled: boolean;
  open: boolean;
  trimmed: string;
  /** `false`: el texto es la selección y no se busca con él (conserva lo precargado). */
  searchable: boolean;
  /** Con `minChars` 0, carga la lista al montar para mostrarla al abrir. */
  preload: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
}

function useLookup<T>({
  onSearch,
  minChars,
  debounceMs,
  disabled,
  open,
  trimmed,
  searchable,
  preload,
  inputRef,
}: LookupOptions<T>) {
  const [items, setItems] = React.useState<T[]>([]);
  const [hasMore, setHasMore] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(false);
  /** Texto de la última búsqueda que respondió bien: solo de ella puede salir «vacío». */
  const [settledQuery, setSettledQuery] = React.useState<string | null>(null);
  const retryRef = React.useRef<HTMLButtonElement | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  /** El precargado no lo aborta el efecto de búsqueda al cerrar. */
  const preloadAbortRef = React.useRef<AbortController | null>(null);
  const requestIdRef = React.useRef(0);
  /** Reintentos que fallaron sin que cambiara el texto: cada uno lleva el foco a «Reintentar». */
  const [retryFailures, setRetryFailures] = React.useState(0);
  const trimmedRef = React.useRef(trimmed);
  trimmedRef.current = trimmed;
  const onSearchRef = React.useRef(onSearch);
  onSearchRef.current = onSearch;

  const meetsThreshold = trimmed.length >= minChars;

  const abortPending = React.useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const reset = React.useCallback(() => {
    setItems([]);
    setHasMore(false);
    setLoading(false);
    setError(false);
    setSettledQuery(null);
  }, []);

  /** Cancela lo pendiente y deja la lista sin carga ni error (cierre, elección, limpiar). */
  const cancel = React.useCallback(() => {
    abortPending();
    setLoading(false);
    setError(false);
  }, [abortPending]);

  const execute = React.useCallback(
    async (query: string, kind: 'user' | 'preload' | 'retry' = 'user') => {
      const fieldText = trimmedRef.current;
      if (kind !== 'preload') {
        abortPending();
      }
      const controller = new AbortController();
      if (kind === 'preload') {
        preloadAbortRef.current = controller;
      } else {
        abortRef.current = controller;
      }
      const requestId = ++requestIdRef.current;

      setLoading(true);
      setError(false);

      try {
        const result = await onSearchRef.current(query, controller.signal);
        if (controller.signal.aborted || requestId !== requestIdRef.current) {
          return;
        }
        const more = result.hasMore === true;
        setItems(result.items);
        setSettledQuery(query);
        setHasMore(more);
        setLoading(false);
      } catch (err) {
        if (controller.signal.aborted || requestId !== requestIdRef.current) {
          return;
        }
        if ((err instanceof Error || err instanceof DOMException) && err.name === 'AbortError') {
          return;
        }
        setItems([]);
        setSettledQuery(null);
        setHasMore(false);
        setLoading(false);
        setError(true);
        if (kind === 'retry' && trimmedRef.current === fieldText) {
          setRetryFailures((failures) => failures + 1);
        }
      }
    },
    [abortPending],
  );
  const executeRef = React.useRef(execute);
  executeRef.current = execute;

  React.useEffect(() => {
    if (disabled || !open) {
      abortPending();
      if (!open && !preloadAbortRef.current) {
        setLoading(false);
      }
      return;
    }
    if (!searchable) {
      return;
    }
    if (!meetsThreshold) {
      abortPending();
      reset();
      return;
    }
    if (debounceMs <= 0) {
      void executeRef.current(trimmed);
      return;
    }
    const handle = window.setTimeout(() => {
      void executeRef.current(trimmed);
    }, debounceMs);
    return () => {
      window.clearTimeout(handle);
      abortPending();
    };
  }, [disabled, open, searchable, meetsThreshold, trimmed, debounceMs, abortPending, reset]);

  React.useEffect(() => () => abortPending(), [abortPending]);

  React.useEffect(() => {
    if (!preload || minChars > 0 || disabled) return;
    void executeRef.current('', 'preload');
    return () => {
      preloadAbortRef.current?.abort();
      preloadAbortRef.current = null;
    };
  }, [preload, minChars, disabled]);

  const retry = React.useCallback(
    (query: string) => {
      void execute(query, 'retry');
    },
    [execute],
  );

  // En un efecto: el botón ya está montado. Solo si la persona sigue en el campo.
  React.useEffect(() => {
    if (retryFailures > 0 && document.activeElement === inputRef.current) {
      retryRef.current?.focus();
    }
  }, [retryFailures, inputRef]);

  return {
    items,
    hasMore,
    loading,
    error,
    meetsThreshold,
    /** Alguna búsqueda (o la precarga) respondió bien y sigue vigente. */
    answered: settledQuery !== null,
    /** El texto a buscar todavía no tiene respuesta (espera previa o petición en curso). */
    unsearched: searchable && settledQuery !== trimmed,
    retryRef,
    abortPending,
    cancel,
    setError,
    reset,
    retry,
  };
}

function phaseOf(
  open: boolean,
  lookup: Pick<
    ReturnType<typeof useLookup>,
    'error' | 'meetsThreshold' | 'loading' | 'items' | 'unsearched'
  >,
): Phase {
  if (!open) return 'closed';
  if (lookup.error) return 'error';
  if (!lookup.meetsThreshold) return 'threshold';
  if (lookup.loading) return 'loading';
  if (lookup.items.length > 0) return 'results';
  return lookup.unsearched ? 'loading' : 'empty';
}

// --- Anuncio y ARIA por fase (§3.41.1, «Superficie por fase») ----------------------------------

/** Texto de la región viva. */
function useAnnouncement<T>(
  phase: Phase,
  {
    items,
    hasMore,
    loading,
    answered,
  }: { items: readonly T[]; hasMore: boolean; loading: boolean; answered: boolean },
  labels: ComboboxLabels<T>,
): string {
  /** Recuento que se conserva durante la espera previa a la consulta siguiente. */
  const countRef = React.useRef('');
  // Sin respuesta no hay recuento: una selección puesta desde fuera llega a «vacío» sin buscar.
  if (phase === 'results' || (phase === 'empty' && answered)) {
    countRef.current = labels.count({ items, hasMore });
    return countRef.current;
  }
  if (phase === 'loading' && !loading) return countRef.current;
  countRef.current = '';
  if (phase === 'threshold') return labels.minChars;
  if (phase === 'error') return labels.error;
  return phase === 'loading' ? labels.searching : '';
}

/** El campo solo se declara expandido, y apunta a la lista, cuando hay `listbox`. */
function popupAria(phase: Phase, listboxId: string) {
  const expanded = phase === 'results';
  return { 'aria-expanded': expanded, 'aria-controls': expanded ? listboxId : undefined };
}

// --- Foco y «Reintentar» (§3.41.1 v2.71) -------------------------------------------------------

/**
 * Tab desde el campo: en error entra a «Reintentar»; en lo demás cierra ya, antes de que la trampa
 * de foco de la capa cuente el botón que se va a desmontar.
 */
function tabFromField(
  event: React.KeyboardEvent,
  phase: Phase,
  retry: HTMLButtonElement | null,
  close: () => void,
): void {
  if (phase === 'error' && !event.shiftKey && retry) {
    event.preventDefault();
    retry.focus();
    return;
  }
  flushSync(close);
}

/** Teclas con el foco en «Reintentar», lo único enfocable de la superficie. */
function keyFromRetry(event: React.KeyboardEvent, close: () => void, focusField: () => void): void {
  if (event.key !== 'Escape' && event.key !== 'Tab') return;
  // Mayús+Tab vuelve al campo con la superficie abierta; Tab sigue su camino desde el campo.
  const backToField = event.key === 'Tab' && event.shiftKey;
  if (!backToField) flushSync(close);
  if (backToField || event.key === 'Escape') event.preventDefault();
  focusField();
}

// --- Lista -------------------------------------------------------------------------------------

function optionDomId(listboxId: string, key: string): string {
  return `${listboxId}-option-${key}`;
}

const messageClassName = 'px-3 py-3 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400';

interface ListboxProps<T> {
  id: string;
  label: string;
  multi: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  /** Teclas que llegan de «Reintentar». */
  onKeyDown: (event: React.KeyboardEvent) => void;
  listRef: React.RefObject<HTMLElement | null>;
  phase: Phase;
  /** Las opciones son de un texto anterior: se ven, pero no se eligen. */
  stale: boolean;
  labels: ComboboxLabels<T>;
  items: readonly T[];
  hasMore: boolean;
  activeIndex: number;
  onActiveChange: (index: number) => void;
  optionRefs: React.RefObject<Array<HTMLDivElement | null>>;
  getKey: (item: T) => string;
  getLabel: (item: T) => string;
  renderOption: ComboboxBaseProps<T>['renderOption'];
  isSelected: (item: T) => boolean;
  onPick: (item: T) => void;
  retryRef: React.RefObject<HTMLButtonElement | null>;
  onRetry: () => void;
}

/**
 * Superficie flotante: en la capa modal si la hay (la trampa de Tab de la capa la ve) y si no, en
 * `body`. Es `listbox` solo con opciones; sin ellas, un panel de mensaje (`group`).
 */
function ComboboxListbox<T>({
  id,
  label,
  multi,
  anchorRef,
  onKeyDown,
  listRef,
  phase,
  stale,
  labels,
  items,
  hasMore,
  activeIndex,
  onActiveChange,
  optionRefs,
  getKey,
  getLabel,
  renderOption,
  isSelected,
  onPick,
  retryRef,
  onRetry,
}: ListboxProps<T>) {
  const portalContainer = usePortalContainer();
  const style = useAnchoredMenuStyle({ open: true, anchorRef, recomputeKey: phase });
  if (!style || typeof document === 'undefined') {
    return null;
  }

  const isList = phase === 'results';
  const Surface: React.ElementType = isList ? 'ul' : 'div';

  return createPortal(
    <Surface
      ref={(node: HTMLElement | null) => {
        listRef.current = node;
      }}
      id={isList ? id : undefined}
      role={isList ? 'listbox' : 'group'}
      aria-label={label}
      aria-multiselectable={isList && multi ? true : undefined}
      aria-busy={phase === 'loading' || undefined}
      className={listboxSurfaceClassName}
      style={style}
      onKeyDown={onKeyDown}
    >
      {phase === 'threshold' ? <div className={messageClassName}>{labels.minChars}</div> : null}
      {phase === 'loading' ? (
        <div className="space-y-2 px-3 py-3" aria-hidden="true">
          <SkeletonBlock className="h-4 w-3/4" />
          <SkeletonBlock className="h-4 w-1/2" />
          <SkeletonBlock className="h-4 w-2/3" />
        </div>
      ) : null}
      {phase === 'empty' ? <div className={messageClassName}>{labels.empty}</div> : null}
      {phase === 'error' ? (
        <div className="space-y-2 px-3 py-3">
          <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {labels.error}
          </p>
          <Button ref={retryRef} type="button" variant="secondary" size="sm" onClick={onRetry}>
            {labels.retry}
          </Button>
        </div>
      ) : null}
      {phase === 'results'
        ? items.map((item, index) => {
            const key = getKey(item);
            const selected = isSelected(item);
            const active = index === activeIndex;
            return (
              <li key={key} role="presentation">
                <div
                  ref={(node) => {
                    optionRefs.current[index] = node;
                  }}
                  id={optionDomId(id, key)}
                  role="option"
                  aria-selected={selected}
                  aria-disabled={stale || undefined}
                  className={cn(
                    'cursor-pointer',
                    listboxOptionClassName({ highlighted: active, selected }),
                  )}
                  // El foco se queda en el campo: pulsar una opción no lo roba.
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => onActiveChange(index)}
                  onClick={() => onPick(item)}
                >
                  <span className="min-w-0 flex-1">
                    {renderOption ? (
                      renderOption({ item, active, selected })
                    ) : (
                      <span className="block truncate">{getLabel(item)}</span>
                    )}
                  </span>
                  {selected ? (
                    <Check
                      className="size-4 shrink-0 text-iwana-secondary-700 dark:text-iwana-secondary-400"
                      aria-hidden="true"
                    />
                  ) : null}
                </div>
              </li>
            );
          })
        : null}
      {phase === 'results' && hasMore ? (
        <li
          role="presentation"
          className="border-t border-line-subtle px-3 py-2 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
        >
          {labels.truncated(items.length)}
        </li>
      ) : null}
    </Surface>,
    portalContainer ?? document.body,
  );
}

function moveIndex(current: number, delta: number, length: number): number {
  return (current + delta + length) % length;
}

// --- Combobox ----------------------------------------------------------------------------------

export function Combobox<T>({
  value,
  onValueChange,
  getKey,
  getLabel,
  renderOption,
  onSearch,
  minChars = DEFAULT_MIN_CHARS,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  placeholder = 'Buscar…',
  label,
  disabled = false,
  invalid = false,
  readOnly = false,
  id,
  'aria-describedby': describedBy,
  'aria-invalid': ariaInvalid,
  className,
  labels: labelsPartial,
}: ComboboxProps<T>) {
  const markTouched = useMarkTouched();
  const generatedId = React.useId();
  const inputId = id ?? `combobox-${generatedId}`;
  const listboxId = `${inputId}-listbox`;
  const liveId = `${inputId}-live`;
  const labels = React.useMemo(
    () => ({ ...buildLabels<T>(minChars), ...labelsPartial }),
    [labelsPartial, minChars],
  );

  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const listRef = React.useRef<HTMLElement | null>(null);
  const optionRefs = React.useRef<Array<HTMLDivElement | null>>([]);
  /** Evita reabrir la lista cuando elegir o limpiar devuelve el foco al campo. */
  const suppressOpenOnFocusRef = React.useRef(false);

  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [editing, setEditing] = React.useState(false);
  /** `false`: el texto del campo es la selección y no se busca con él (conserva lo precargado). */
  const [userEdited, setUserEdited] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(0);

  const valueLabel = value ? getLabel(value) : null;
  const displayValue = editing || valueLabel === null ? query : valueLabel;
  const trimmed = query.trim();
  const interactive = !disabled && !readOnly;

  const lookup = useLookup<T>({
    onSearch,
    minChars,
    debounceMs,
    disabled: !interactive,
    open,
    trimmed,
    searchable: userEdited,
    preload: true,
    inputRef,
  });
  const { items, hasMore, retryRef, setError } = lookup;

  // Un resultado nuevo (o la lista vacía) devuelve la opción activa a la primera.
  React.useEffect(() => {
    setActiveIndex(0);
  }, [items]);

  // El texto sigue a la selección de fuera mientras no se edita.
  React.useEffect(() => {
    if (editing) return;
    setQuery(valueLabel ?? '');
    setUserEdited(false);
  }, [valueLabel, editing]);

  const showList = open && interactive;
  const phase = phaseOf(showList, lookup);
  const announcement = useAnnouncement(phase, lookup, labels);
  const activeItem = phase === 'results' ? items[activeIndex] : undefined;
  const activeDescendant =
    activeItem && !lookup.unsearched ? optionDomId(listboxId, getKey(activeItem)) : undefined;

  const closeList = React.useCallback(
    (restoreSelection: boolean) => {
      setOpen(false);
      setEditing(false);
      lookup.cancel();
      if (restoreSelection && valueLabel !== null) {
        setQuery(valueLabel);
        setUserEdited(false);
      }
    },
    [lookup, valueLabel],
  );

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !listRef.current?.contains(target)) {
        closeList(true);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open, closeList]);

  function focusInputWithoutOpening() {
    suppressOpenOnFocusRef.current = true;
    inputRef.current?.focus();
    queueMicrotask(() => {
      suppressOpenOnFocusRef.current = false;
    });
  }

  function pick(item: T) {
    // Ni Enter ni clic eligen una opción de un texto anterior; la pulsación no se guarda.
    if (lookup.unsearched) return;
    markTouched();
    onValueChange(item);
    setQuery(getLabel(item));
    setUserEdited(false);
    setEditing(false);
    setOpen(false);
    lookup.cancel();
    focusInputWithoutOpening();
  }

  function clear() {
    markTouched();
    onValueChange(null);
    setQuery('');
    setUserEdited(false);
    setEditing(false);
    setOpen(false);
    lookup.reset();
    lookup.abortPending();
    focusInputWithoutOpening();
  }

  function scrollTo(index: number) {
    optionRefs.current[index]?.scrollIntoView?.({ block: 'nearest' });
  }

  function move(delta: number) {
    if (items.length === 0) return;
    const next = moveIndex(activeIndex, delta, items.length);
    setActiveIndex(next);
    scrollTo(next);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!interactive) return;
    const resultsOpen = open && phase === 'results';

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      setEditing(true);
      if (phase === 'results') move(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if ((event.key === 'Home' || event.key === 'End') && resultsOpen) {
      event.preventDefault();
      const index = event.key === 'Home' ? 0 : items.length - 1;
      setActiveIndex(index);
      scrollTo(index);
      return;
    }
    if (event.key === 'Enter' && resultsOpen && activeItem) {
      event.preventDefault();
      pick(activeItem);
      return;
    }
    // Esperando la respuesta a lo escrito, Enter no envía el formulario ni se guarda. Con la
    // precarga (sin texto propio) sigue su camino.
    if (event.key === 'Enter' && phase === 'loading' && userEdited) {
      event.preventDefault();
      return;
    }
    // Con la lista cerrada, Escape sigue su camino (cierra la capa que contiene al campo).
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      closeList(true);
      return;
    }
    if (event.key === 'Tab') {
      tabFromField(event, phase, retryRef.current, () => closeList(true));
    }
  }

  return (
    <div ref={rootRef} className={cn('relative w-full', className)}>
      <Input
        ref={inputRef}
        id={inputId}
        label={label}
        role="combobox"
        {...popupAria(phase, listboxId)}
        aria-activedescendant={activeDescendant}
        aria-autocomplete="list"
        aria-describedby={mergeAriaDescribedBy(describedBy, liveId)}
        aria-invalid={invalid || ariaInvalid === true || ariaInvalid === 'true' ? true : undefined}
        className={cn(invalid && fieldErrorClassName)}
        autoComplete="off"
        placeholder={placeholder}
        value={displayValue}
        disabled={disabled}
        readOnly={readOnly}
        startIcon={<Search className="size-4" aria-hidden="true" />}
        endAdornment={
          value && interactive ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-lg"
              aria-label={labels.clear}
              onClick={clear}
            >
              <X aria-hidden="true" />
            </Button>
          ) : null
        }
        onFocus={() => {
          if (!interactive || suppressOpenOnFocusRef.current) return;
          setOpen(true);
          setEditing(true);
        }}
        onChange={(event) => {
          setUserEdited(true);
          setEditing(true);
          setQuery(event.target.value);
          setOpen(true);
          // Sin texto nuevo no hay búsqueda nueva: el error y su «Reintentar» se quedan.
          if (event.target.value.trim() !== trimmed) setError(false);
          if (value) onValueChange(null);
        }}
        onKeyDown={handleKeyDown}
      />

      <div id={liveId} className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {showList ? (
        <ComboboxListbox<T>
          id={listboxId}
          label={labels.listbox}
          multi={false}
          anchorRef={inputRef}
          onKeyDown={(event) =>
            keyFromRetry(event, () => closeList(true), focusInputWithoutOpening)
          }
          listRef={listRef}
          phase={phase}
          stale={lookup.unsearched}
          labels={labels}
          items={items}
          hasMore={hasMore}
          activeIndex={activeIndex}
          onActiveChange={setActiveIndex}
          optionRefs={optionRefs}
          getKey={getKey}
          getLabel={getLabel}
          renderOption={renderOption}
          isSelected={(item) => value !== null && getKey(item) === getKey(value)}
          onPick={pick}
          retryRef={retryRef}
          onRetry={() => {
            // Antes de que el botón se desmonte, para que el foco no caiga en `<body>`.
            focusInputWithoutOpening();
            lookup.retry(userEdited ? trimmed : '');
          }}
        />
      ) : null}
    </div>
  );
}

// --- ComboboxMulti -----------------------------------------------------------------------------

export function ComboboxMulti<T>({
  value,
  onValueChange,
  getKey,
  getLabel,
  renderOption,
  onSearch,
  minChars = DEFAULT_MIN_CHARS,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  placeholder = 'Buscar…',
  label,
  disabled = false,
  invalid = false,
  readOnly = false,
  id,
  'aria-describedby': describedBy,
  'aria-invalid': ariaInvalid,
  className,
  labels: labelsPartial,
  backspaceRemovesLast = true,
}: ComboboxMultiProps<T>) {
  const markTouched = useMarkTouched();
  const generatedId = React.useId();
  const inputId = id ?? `combobox-multi-${generatedId}`;
  const listboxId = `${inputId}-listbox`;
  const liveId = `${inputId}-live`;
  const labels = React.useMemo(
    () => ({ ...buildLabels<T>(minChars), ...labelsPartial }),
    [labelsPartial, minChars],
  );

  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const listRef = React.useRef<HTMLElement | null>(null);
  const optionRefs = React.useRef<Array<HTMLDivElement | null>>([]);
  const suppressOpenOnFocusRef = React.useRef(false);

  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [activeIndex, setActiveIndex] = React.useState(0);

  const selectedKeys = React.useMemo(() => new Set(value.map(getKey)), [value, getKey]);
  const trimmed = query.trim();
  const interactive = !disabled && !readOnly;

  const lookup = useLookup<T>({
    onSearch,
    minChars,
    debounceMs,
    disabled: !interactive,
    open,
    trimmed,
    searchable: true,
    preload: false,
    inputRef,
  });
  const { items, hasMore, retryRef, setError } = lookup;

  React.useEffect(() => {
    setActiveIndex(0);
  }, [items]);

  const showList = open && interactive;
  const phase = phaseOf(showList, lookup);
  const announcement = useAnnouncement(phase, lookup, labels);
  const activeItem = phase === 'results' ? items[activeIndex] : undefined;
  const activeDescendant =
    activeItem && !lookup.unsearched ? optionDomId(listboxId, getKey(activeItem)) : undefined;

  const closeList = React.useCallback(() => {
    setOpen(false);
    lookup.cancel();
  }, [lookup]);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !listRef.current?.contains(target)) {
        closeList();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open, closeList]);

  function focusInputWithoutOpening() {
    suppressOpenOnFocusRef.current = true;
    inputRef.current?.focus();
    queueMicrotask(() => {
      suppressOpenOnFocusRef.current = false;
    });
  }

  function toggle(item: T) {
    if (lookup.unsearched) return;
    markTouched();
    const key = getKey(item);
    onValueChange(
      selectedKeys.has(key) ? value.filter((entry) => getKey(entry) !== key) : [...value, item],
    );
    setQuery('');
    // v1.1 del contrato de SearchablePicker: tras añadir se cierra (con el campo vacío solo se vería la
    // pista del mínimo y taparía las acciones del formulario); al escribir se reabre.
    setOpen(false);
    lookup.cancel();
    lookup.reset();
    focusInputWithoutOpening();
  }

  function remove(key: string) {
    markTouched();
    onValueChange(value.filter((entry) => getKey(entry) !== key));
  }

  function scrollTo(index: number) {
    optionRefs.current[index]?.scrollIntoView?.({ block: 'nearest' });
  }

  function move(delta: number) {
    if (items.length === 0) return;
    const next = moveIndex(activeIndex, delta, items.length);
    setActiveIndex(next);
    scrollTo(next);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!interactive) return;
    const resultsOpen = open && phase === 'results';

    if (
      event.key === 'Backspace' &&
      backspaceRemovesLast &&
      query.length === 0 &&
      value.length > 0
    ) {
      event.preventDefault();
      markTouched();
      onValueChange(value.slice(0, -1));
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      if (phase === 'results') move(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if ((event.key === 'Home' || event.key === 'End') && resultsOpen) {
      event.preventDefault();
      const index = event.key === 'Home' ? 0 : items.length - 1;
      setActiveIndex(index);
      scrollTo(index);
      return;
    }
    if (event.key === 'Enter' && resultsOpen && activeItem) {
      event.preventDefault();
      toggle(activeItem);
      return;
    }
    // Esperando la respuesta a lo escrito, Enter no envía el formulario ni se guarda.
    if (event.key === 'Enter' && phase === 'loading') {
      event.preventDefault();
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      closeList();
      return;
    }
    if (event.key === 'Tab') {
      tabFromField(event, phase, retryRef.current, closeList);
    }
  }

  return (
    <div ref={rootRef} className={cn('relative flex w-full flex-col gap-2', className)}>
      {label ? <FieldLabel htmlFor={inputId}>{label}</FieldLabel> : null}

      {value.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {value.map((item) => (
            <Badge key={getKey(item)} variant="neutral" className="max-w-full pr-1">
              <span className="truncate">{getLabel(item)}</span>
              {interactive ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-lg"
                  aria-label={labels.remove(getLabel(item))}
                  onClick={() => remove(getKey(item))}
                >
                  <X aria-hidden="true" />
                </Button>
              ) : null}
            </Badge>
          ))}
        </div>
      ) : null}

      <Input
        ref={inputRef}
        id={inputId}
        role="combobox"
        {...popupAria(phase, listboxId)}
        aria-activedescendant={activeDescendant}
        aria-autocomplete="list"
        aria-describedby={mergeAriaDescribedBy(describedBy, liveId)}
        aria-invalid={invalid || ariaInvalid === true || ariaInvalid === 'true' ? true : undefined}
        className={cn(invalid && fieldErrorClassName)}
        autoComplete="off"
        placeholder={placeholder}
        value={query}
        disabled={disabled}
        readOnly={readOnly}
        startIcon={<Search className="size-4" aria-hidden="true" />}
        onFocus={() => {
          if (!interactive || suppressOpenOnFocusRef.current) return;
          // Al enfocar solo abre si ya hay el mínimo de caracteres: con el campo vacío solo se vería
          // la pista y taparía las acciones del formulario.
          if (trimmed.length >= minChars) setOpen(true);
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          if (event.target.value.trim() !== trimmed) setError(false);
        }}
        onKeyDown={handleKeyDown}
      />

      <div id={liveId} className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {showList ? (
        <ComboboxListbox<T>
          id={listboxId}
          label={labels.listbox}
          multi
          anchorRef={inputRef}
          onKeyDown={(event) => keyFromRetry(event, closeList, focusInputWithoutOpening)}
          listRef={listRef}
          phase={phase}
          stale={lookup.unsearched}
          labels={labels}
          items={items}
          hasMore={hasMore}
          activeIndex={activeIndex}
          onActiveChange={setActiveIndex}
          optionRefs={optionRefs}
          getKey={getKey}
          getLabel={getLabel}
          renderOption={renderOption}
          isSelected={(item) => selectedKeys.has(getKey(item))}
          onPick={toggle}
          retryRef={retryRef}
          onRetry={() => {
            focusInputWithoutOpening();
            lookup.retry(trimmed);
          }}
        />
      ) : null}
    </div>
  );
}
