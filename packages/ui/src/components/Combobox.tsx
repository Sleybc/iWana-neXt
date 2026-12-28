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
  labels: ComboboxLabels<T>;
  minChars: number;
  debounceMs: number;
  disabled: boolean;
  open: boolean;
  trimmed: string;
  /** `false`: el texto es la selección y no se busca con él (conserva lo precargado). */
  searchable: boolean;
  /** Con `minChars` 0, carga la lista al montar para mostrarla al abrir. */
  preload: boolean;
}

function useLookup<T>({
  onSearch,
  labels,
  minChars,
  debounceMs,
  disabled,
  open,
  trimmed,
  searchable,
  preload,
}: LookupOptions<T>) {
  const [items, setItems] = React.useState<T[]>([]);
  const [hasMore, setHasMore] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(false);
  /** Texto de la última búsqueda que respondió bien: solo de ella puede salir «vacío». */
  const [settledQuery, setSettledQuery] = React.useState<string | null>(null);
  const [announcement, setAnnouncement] = React.useState('');
  const retryRef = React.useRef<HTMLButtonElement | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  /** El precargado no lo aborta el efecto de búsqueda al cerrar. */
  const preloadAbortRef = React.useRef<AbortController | null>(null);
  const requestIdRef = React.useRef(0);
  const failedRetriesRef = React.useRef(0);
  const onSearchRef = React.useRef(onSearch);
  onSearchRef.current = onSearch;
  const labelsRef = React.useRef(labels);
  labelsRef.current = labels;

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
    async (query: string, kind: 'user' | 'preload' = 'user') => {
      if (kind === 'user') {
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
      setAnnouncement(labelsRef.current.searching);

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
        setAnnouncement(labelsRef.current.count({ items: result.items, hasMore: more }));
        failedRetriesRef.current = 0;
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
        setAnnouncement('');
        // CA-PICK: el primer fallo deja el foco en el campo; el segundo lo lleva a «Reintentar».
        if (failedRetriesRef.current > 0) {
          queueMicrotask(() => retryRef.current?.focus());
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
      setAnnouncement('');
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
      failedRetriesRef.current += 1;
      void execute(query);
    },
    [execute],
  );

  return {
    items,
    hasMore,
    loading,
    error,
    announcement,
    meetsThreshold,
    /** El texto a buscar todavía no tiene respuesta (espera previa o petición en curso). */
    unsearched: searchable && settledQuery !== trimmed,
    retryRef,
    abortPending,
    cancel,
    setError,
    setAnnouncement,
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
  /** Cierra la lista y devuelve el foco al campo (Escape o Tab con el foco dentro de la lista). */
  onDismiss: (key: 'Escape' | 'Tab') => void;
  listRef: React.RefObject<HTMLUListElement | null>;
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

/** Lista flotante: en la capa modal si la hay (la trampa de Tab de la capa la ve) y si no, en `body`. */
function ComboboxListbox<T>({
  id,
  label,
  multi,
  anchorRef,
  onDismiss,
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

  return createPortal(
    <ul
      ref={listRef}
      id={id}
      role="listbox"
      aria-label={label}
      aria-multiselectable={multi ? true : undefined}
      aria-busy={phase === 'loading' || undefined}
      className={listboxSurfaceClassName}
      style={style}
      onKeyDown={(event) => {
        // El foco llega aquí solo con «Reintentar»: Escape y Tab cierran y vuelven al campo.
        if (event.key === 'Escape' || event.key === 'Tab') {
          if (event.key === 'Escape') event.preventDefault();
          onDismiss(event.key);
        }
      }}
    >
      {phase === 'threshold' ? (
        <li role="presentation" className={messageClassName}>
          {labels.minChars}
        </li>
      ) : null}
      {phase === 'loading' ? (
        <li role="presentation" className="space-y-2 px-3 py-3" aria-hidden="true">
          <SkeletonBlock className="h-4 w-3/4" />
          <SkeletonBlock className="h-4 w-1/2" />
          <SkeletonBlock className="h-4 w-2/3" />
        </li>
      ) : null}
      {phase === 'empty' ? (
        <li role="presentation" className={messageClassName}>
          {labels.empty}
        </li>
      ) : null}
      {phase === 'error' ? (
        <li role="presentation" className="space-y-2 px-3 py-3">
          <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {labels.error}
          </p>
          <Button ref={retryRef} type="button" variant="secondary" size="sm" onClick={onRetry}>
            {labels.retry}
          </Button>
        </li>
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
    </ul>,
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
  const listRef = React.useRef<HTMLUListElement | null>(null);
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
    labels,
    minChars,
    debounceMs,
    disabled: !interactive,
    open,
    trimmed,
    searchable: userEdited,
    preload: true,
  });
  const { items, hasMore, retryRef, setError, setAnnouncement } = lookup;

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

  const phase = phaseOf(open, lookup);
  const showList = open && interactive;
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
    setAnnouncement('');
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
      closeList(true);
    }
  }

  function dismissFromList(key: 'Escape' | 'Tab') {
    flushSync(() => closeList(true));
    if (key === 'Escape') focusInputWithoutOpening();
    else inputRef.current?.focus();
  }

  return (
    <div ref={rootRef} className={cn('relative w-full', className)}>
      <Input
        ref={inputRef}
        id={inputId}
        label={label}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listboxId}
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
        {lookup.announcement}
      </div>

      {showList ? (
        <ComboboxListbox<T>
          id={listboxId}
          label={labels.listbox}
          multi={false}
          anchorRef={inputRef}
          onDismiss={dismissFromList}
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
          onRetry={() => lookup.retry(userEdited ? trimmed : '')}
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
  const listRef = React.useRef<HTMLUListElement | null>(null);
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
    labels,
    minChars,
    debounceMs,
    disabled: !interactive,
    open,
    trimmed,
    searchable: true,
    preload: false,
  });
  const { items, hasMore, retryRef, setError } = lookup;

  React.useEffect(() => {
    setActiveIndex(0);
  }, [items]);

  const phase = phaseOf(open, lookup);
  const showList = open && interactive;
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
      closeList();
    }
  }

  function dismissFromList(key: 'Escape' | 'Tab') {
    flushSync(() => closeList());
    if (key === 'Escape') focusInputWithoutOpening();
    else inputRef.current?.focus();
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
        aria-expanded={showList}
        aria-controls={listboxId}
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
        {lookup.announcement}
      </div>

      {showList ? (
        <ComboboxListbox<T>
          id={listboxId}
          label={labels.listbox}
          multi
          anchorRef={inputRef}
          onDismiss={dismissFromList}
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
          onRetry={() => lookup.retry(trimmed)}
        />
      ) : null}
    </div>
  );
}
