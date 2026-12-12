'use client';

import * as React from 'react';
import { Search, X } from 'lucide-react';
import { useHasOpenLayer } from '../lib/layer-stack';
import { cn } from '../lib/utils';
import { SkeletonBlock } from '../skeleton';
import { Alert, AlertDescription, AlertTitle } from './Alert';
import { Button } from './Button';
import { Input } from './Input';
import {
  GLOBAL_SEARCH_FAILED_TEXT,
  GLOBAL_SEARCH_MAX_CHARS,
  GLOBAL_SEARCH_PICK_HINT,
  GLOBAL_SEARCH_SHORT_TEXT,
  describeGlobalSearchView,
  emptyResultsHint,
  isEmptyResults,
  rateLimitCopy,
  sanitizeGlobalSearchInput,
  visibleRows,
  type GlobalSearchCopy,
  type GlobalSearchGroup,
  type GlobalSearchRow,
  type GlobalSearchView,
} from './GlobalSearchModel';
import { ListboxActiveBar, ListboxOption, listboxOptionClassName } from './ListboxOption';
import { overlayEdgeClassName } from './ModalLayer';
import { ShellSearchSheet } from './ShellSearchSheet';

/**
 * Búsqueda global del shell (contrato DS 2026-12-08 §3.38, v2.34): campo desde `lg` con panel anclado
 * y, bajo `lg`, botón «Buscar» que abre `ShellSearchSheet`. Hay UN árbol de resultados (`Surface`)
 * montado en el panel o en la hoja según el ancho; no son dos componentes con lógica propia.
 *
 * Presentacional respecto a la consulta: la app guarda el texto (`value`), pide al servidor (espera
 * de 250 ms, cancelación, descarte de respuestas viejas, orden de la spec §6.1) y entrega un
 * `GlobalSearchView` ya armado. Aquí viven el combobox APG, los doce estados, la región viva y el
 * teclado. Todo texto del servidor se pinta como texto; los `href` no internos no se pintan.
 */

export interface GlobalSearchHandle {
  /**
   * Abre la búsqueda (desde `lg` el panel, enfocando el campo y seleccionando el texto; bajo `lg` la
   * hoja, o enfoca el campo si ya está abierta). `false` si no hay nada que abrir.
   */
  open: () => boolean;
}

export interface GlobalSearchProps {
  value: string;
  onValueChange: (value: string) => void;
  view: GlobalSearchView;
  copy: GlobalSearchCopy;
  /** Estado abierto controlado (panel o hoja). El shell lo usa para cerrar la campana al abrir. */
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  /** La hoja abrió o cerró: el shell sube la cabecera a `--z-shell-raised` (`ShellHeader raised`). */
  onSheetOpenChange?: ((open: boolean) => void) | undefined;
  /** Adelanta la consulta pendiente (Enter, §3.38 «Consulta»). */
  onFlush?: (() => void) | undefined;
  /** «Reintentar» de un grupo, o `null` en el error total. */
  onRetry: (groupKey: string | null) => void;
  /**
   * Abre un resultado con clic o Enter sin Ctrl/⌘ (la app navega con su router). Sin él, el enlace
   * navega solo. Ctrl/⌘+clic y Ctrl/⌘+Enter abren pestaña nueva y no pasan por aquí.
   */
  onOpenRow?: ((row: GlobalSearchRow) => void) | undefined;
  className?: string | undefined;
}

const DESKTOP_QUERY = '(min-width: 1024px)';

function subscribeDesktop(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

const getDesktop = () =>
  typeof window === 'undefined' || typeof window.matchMedia !== 'function'
    ? true
    : window.matchMedia(DESKTOP_QUERY).matches;

const txtSecondary = 'text-iwana-neutral-800 dark:text-iwana-neutral-300';
const txtMuted = 'text-iwana-neutral-700 dark:text-iwana-neutral-400';
const safeId = (key: string) => key.replace(/[^\w-]/g, '_');

type Entry =
  | { key: string; kind: 'row'; group: GlobalSearchGroup; row: GlobalSearchRow }
  | { key: string; kind: 'retry'; group: GlobalSearchGroup };

/** Atajo `Ctrl/⌘+K`: UN oyente que monta el shell (no el campo). Solo `preventDefault` si abre algo. */
export function useGlobalSearchShortcut(
  searchRef: React.RefObject<GlobalSearchHandle | null>,
): void {
  const layerOpen = useHasOpenLayer();
  const layerOpenRef = React.useRef(layerOpen);
  layerOpenRef.current = layerOpen;

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'k') return;
      // Con un diálogo abierto no se actúa.
      if (layerOpenRef.current) return;
      if (searchRef.current?.open()) event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [searchRef]);
}

const GlobalSearch = React.forwardRef<GlobalSearchHandle, GlobalSearchProps>(
  (
    {
      value,
      onValueChange,
      view,
      copy,
      open: openProp,
      onOpenChange,
      onSheetOpenChange,
      onFlush,
      onRetry,
      onOpenRow,
      className,
    },
    ref,
  ) => {
    const baseId = React.useId();
    const isDesktop = React.useSyncExternalStore(subscribeDesktop, getDesktop, () => true);
    const [innerOpen, setInnerOpen] = React.useState(false);
    const open = openProp ?? innerOpen;
    const panelOpen = open && isDesktop;
    const sheetOpen = open && !isDesktop;

    const setOpen = React.useCallback(
      (next: boolean) => {
        setInnerOpen(next);
        onOpenChange?.(next);
      },
      [onOpenChange],
    );

    const desktopRef = React.useRef<HTMLDivElement>(null);
    const panelInputRef = React.useRef<HTMLInputElement>(null);
    const sheetInputRef = React.useRef<HTMLInputElement>(null);
    const triggerRef = React.useRef<HTMLButtonElement>(null);

    // El «reset» del activo y del aviso va ligado al texto de la respuesta (derivado, sin efecto).
    const [activeState, setActiveState] = React.useState<{
      key: string | null | undefined;
      query: string;
    }>({ key: undefined, query: view.query });
    const [hint, setHint] = React.useState<string | null>(null);
    const enterPendingRef = React.useRef(false);

    const loading = view.status === 'loading';
    const hasPrevious = view.groups.some(
      (g) => g.kind !== 'goto' && visibleRows(g, view.status).length > 0,
    );

    // Entradas en orden de lectura (ids del DOM) y las que las flechas recorren.
    const entries = React.useMemo<Entry[]>(() => {
      const list: Entry[] = [];
      for (const group of view.groups) {
        if (group.failed) {
          list.push({ key: `retry:${group.key}`, kind: 'retry', group });
          continue;
        }
        for (const row of visibleRows(group, view.status))
          list.push({ key: row.id, kind: 'row', group, row });
      }
      return list;
    }, [view.groups, view.status]);
    const navigable = React.useMemo(
      () =>
        loading || view.status === 'failed' || view.status === 'session-expired'
          ? []
          : entries.filter((e) => e.group.stale !== true),
      [entries, loading, view.status],
    );

    const bestKey = navigable.find((e) => e.group.kind === 'best')?.key ?? null;
    const requestedKey = activeState.query === view.query ? activeState.key : undefined;
    const activeKey = requestedKey === undefined ? bestKey : requestedKey;
    const active = activeKey ? (navigable.find((e) => e.key === activeKey) ?? null) : null;
    const activeIndex = active ? navigable.indexOf(active) : -1;

    const setActive = (key: string | null) => setActiveState({ key, query: view.query });

    const optionId = (variant: 'panel' | 'sheet', key: string) =>
      `${baseId}-${variant}-option-${entries.findIndex((e) => e.key === key)}`;

    // Un cambio en la lista (otra respuesta) solo mueve el activo si es la «Mejor coincidencia».
    React.useEffect(() => {
      if (!active) return;
      const variant = isDesktop ? 'panel' : 'sheet';
      document
        .getElementById(`${baseId}-${variant}-option-${entries.indexOf(active)}`)
        ?.scrollIntoView?.({ block: 'nearest' });
    }, [active, entries, baseId, isDesktop]);

    // --- Apertura y cierre ---------------------------------------------------------------------
    React.useImperativeHandle(
      ref,
      () => ({
        open: () => {
          const input = isDesktop ? panelInputRef.current : sheetInputRef.current;
          if (isDesktop) {
            if (!input) return false;
            setOpen(true);
            input.focus();
            input.select();
            return true;
          }
          if (open) {
            input?.focus();
            input?.select();
          } else {
            setOpen(true);
          }
          return true;
        },
      }),
      [isDesktop, open, setOpen],
    );

    const crossedRef = React.useRef(isDesktop);
    React.useEffect(() => {
      // Cruzar `lg` con la búsqueda abierta la cierra: el panel y la hoja no se transforman entre sí.
      if (crossedRef.current !== isDesktop) {
        crossedRef.current = isDesktop;
        if (open) setOpen(false);
      }
    }, [isDesktop, open, setOpen]);

    React.useEffect(() => {
      onSheetOpenChange?.(sheetOpen);
    }, [sheetOpen, onSheetOpenChange]);

    // Sesión caducada: la búsqueda no pinta nada propio; cierra y el shell resuelve el diálogo.
    React.useEffect(() => {
      if (view.status === 'session-expired' && open) setOpen(false);
    }, [view.status, open, setOpen]);

    // Clic fuera del campo y del panel.
    React.useEffect(() => {
      if (!panelOpen) return;
      const outside = (event: MouseEvent) => {
        if (!desktopRef.current?.contains(event.target as Node)) setOpen(false);
      };
      document.addEventListener('mousedown', outside);
      return () => document.removeEventListener('mousedown', outside);
    }, [panelOpen, setOpen]);

    React.useEffect(() => {
      if (!open) setHint(null);
    }, [open]);

    // --- Abrir un resultado --------------------------------------------------------------------
    const openRow = (row: GlobalSearchRow, newTab: boolean) => {
      if (newTab) {
        window.open(row.href, '_blank', 'noopener');
        return;
      }
      setOpen(false);
      onValueChange('');
      setActive(null);
      if (onOpenRow) onOpenRow(row);
      else window.location.assign(row.href);
    };
    const openRowRef = React.useRef(openRow);
    openRowRef.current = openRow;

    // Enter antes de la respuesta: con una «Mejor coincidencia» del texto que se pulsó, abre ese registro.
    React.useEffect(() => {
      if (!enterPendingRef.current || view.status !== 'ready') return;
      enterPendingRef.current = false;
      const best = view.groups.find((g) => g.kind === 'best' && !g.stale);
      const row = best ? visibleRows(best, view.status)[0] : undefined;
      if (row) openRowRef.current(row, false);
    }, [view]);

    // --- Región viva (una por contexto, §3.34) -------------------------------------------------
    const settledText = describeGlobalSearchView(view);
    const [live, setLive] = React.useState('');
    const [slow, setSlow] = React.useState(false);
    React.useEffect(() => {
      if (!open) {
        setLive('');
        return undefined;
      }
      // «Buscando» solo si pasan 300 ms; el resto se asienta con 60 ms, no por tecla.
      const timer = setTimeout(() => setLive(settledText), loading ? 300 : 60);
      return () => clearTimeout(timer);
    }, [open, loading, settledText]);
    React.useEffect(() => {
      if (!loading) {
        setSlow(false);
        return undefined;
      }
      const timer = setTimeout(() => setSlow(true), 300);
      return () => clearTimeout(timer);
    }, [loading]);

    // --- Teclado -------------------------------------------------------------------------------
    const moveActive = (direction: 1 | -1) => {
      setHint(null);
      if (navigable.length === 0) return;
      let next: number | null;
      if (direction === 1) next = activeIndex + 1 >= navigable.length ? 0 : activeIndex + 1;
      else if (activeIndex < 0) next = navigable.length - 1;
      else next = activeIndex === 0 ? null : activeIndex - 1;
      setActive(next === null ? null : (navigable[next]?.key ?? null));
    };

    const onKeyDown = (variant: 'panel' | 'sheet') => (event: React.KeyboardEvent) => {
      if (event.nativeEvent.isComposing) return;
      const expanded = variant === 'sheet' || panelOpen;
      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault();
          if (!expanded) setOpen(true);
          if (!event.altKey) moveActive(1);
          break;
        case 'ArrowUp':
          event.preventDefault();
          moveActive(-1);
          break;
        case 'Enter':
          if (!expanded) break;
          event.preventDefault();
          if (loading) {
            enterPendingRef.current = true;
            onFlush?.();
          } else if (!active) {
            if (navigable.length > 0) {
              setHint(GLOBAL_SEARCH_PICK_HINT);
              setLive(GLOBAL_SEARCH_PICK_HINT);
            }
          } else if (active.kind === 'retry') {
            onRetry(active.group.key);
          } else {
            openRow(active.row, event.ctrlKey || event.metaKey);
          }
          break;
        case 'Escape':
          // En la hoja Esc lo atiende la capa de la hoja (cierra); no se interfiere.
          if (variant === 'sheet') break;
          event.preventDefault();
          if (panelOpen) setOpen(false);
          else onValueChange('');
          break;
        default:
      }
    };

    const onRowClick = (row: GlobalSearchRow) => (event: React.MouseEvent<HTMLAnchorElement>) => {
      // Ctrl/⌘/Mayús+clic y clic central los resuelve el navegador (pestaña nueva): la búsqueda se queda.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      setOpen(false);
      onValueChange('');
      if (onOpenRow) {
        event.preventDefault();
        onOpenRow(row);
      }
    };

    const surface = (variant: 'panel' | 'sheet') => {
      const expanded = variant === 'sheet' || panelOpen;
      const surfaceId = `${baseId}-${variant}`;
      const listboxId = `${surfaceId}-listbox`;
      const helpId = `${surfaceId}-help`;
      const inputId = `${surfaceId}-input`;
      const activeEntryId = active && expanded ? optionId(variant, active.key) : undefined;
      const showSkeleton = loading && slow && !hasPrevious;
      const empty = isEmptyResults(view);
      const retryAll = view.status === 'failed';
      const hasLimit = view.status === 'ready' && !!view.rateLimit;
      const limit = view.rateLimit ? rateLimitCopy(view.rateLimit) : null;
      const showLive = variant === 'sheet' || !sheetOpen;

      const body = (
        <>
          {loading && hasPrevious ? (
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-0.5 animate-pulse bg-iwana-secondary motion-reduce:animate-none dark:bg-iwana-secondary-400"
            />
          ) : null}
          <div
            className={cn(
              variant === 'panel' && 'min-h-0 flex-1 overflow-y-auto overscroll-contain',
              variant === 'sheet' && 'mt-3',
            )}
          >
            {view.status === 'idle' ? (
              <p className={cn('px-3 py-3 text-sm', txtSecondary)}>{copy.help}</p>
            ) : null}
            {view.status === 'short' ? (
              <p className={cn('px-3 py-3 text-sm', txtSecondary)}>{GLOBAL_SEARCH_SHORT_TEXT}</p>
            ) : null}
            {empty ? (
              <div className={cn('px-3 py-3 text-sm', txtSecondary)}>
                <p className="font-medium text-iwana-primary dark:text-white/90">
                  No encontramos resultados para “{view.query}”.
                </p>
                <p className="mt-1">{emptyResultsHint(view.query, copy.emptyHint)}</p>
              </div>
            ) : null}
            {retryAll ? (
              <Alert
                variant="error"
                live="off"
                className="m-2"
                action={
                  <Button type="button" variant="secondary" size="sm" onClick={() => onRetry(null)}>
                    Reintentar
                  </Button>
                }
              >
                <AlertTitle>{GLOBAL_SEARCH_FAILED_TEXT}</AlertTitle>
                <AlertDescription>Revisa tu conexión e inténtalo de nuevo.</AlertDescription>
              </Alert>
            ) : null}
            {hasLimit && limit ? (
              <Alert variant="warning" live="off" className="m-2">
                <AlertTitle>{limit.title}</AlertTitle>
                <AlertDescription>{limit.description}</AlertDescription>
              </Alert>
            ) : null}
            {hint ? (
              <p className={cn('px-3 pt-2 text-xs font-medium', txtSecondary)}>{hint}</p>
            ) : null}
            {showSkeleton ? (
              <div aria-hidden="true" className="space-y-2 px-3 py-2">
                {[0, 1, 2].map((row) => (
                  <div key={row} className="flex min-h-11 items-center gap-3">
                    <SkeletonBlock className="size-9 shrink-0 rounded-xl" />
                    <div className="flex-1 space-y-1.5">
                      <SkeletonBlock className="h-3 w-2/5 rounded" />
                      <SkeletonBlock className="h-2.5 w-1/4 rounded" />
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {expanded ? (
              <div
                id={listboxId}
                role="listbox"
                aria-label="Resultados de búsqueda"
                aria-busy={loading || undefined}
                className="p-1"
              >
                {view.groups.map((group) => {
                  const rows = group.failed ? [] : visibleRows(group, view.status);
                  if (!group.failed && rows.length === 0) return null;
                  const total = group.total ?? rows.length;
                  const extra = group.failed ? 0 : total - rows.length;
                  const headingId = `${surfaceId}-group-${safeId(group.key)}`;
                  return (
                    <div key={group.key} role="group" aria-labelledby={headingId}>
                      <div
                        id={headingId}
                        className={cn(
                          'flex items-baseline justify-between px-3 pb-1 pt-2 text-xs font-semibold',
                          txtMuted,
                        )}
                      >
                        <span>{group.label}</span>
                        {extra > 0 ? (
                          <>
                            <span className="sr-only">, </span>
                            <span className="font-normal tabular-nums">
                              {rows.length} de {total}
                            </span>
                          </>
                        ) : null}
                      </div>
                      {group.failed ? (
                        <RetryOption
                          id={optionId(variant, `retry:${group.key}`)}
                          label={group.label}
                          active={active?.key === `retry:${group.key}`}
                          disabled={loading}
                          onActivate={() => setActive(`retry:${group.key}`)}
                          onRetry={() => onRetry(group.key)}
                        />
                      ) : (
                        rows.map((row) => {
                          const isNavigable = navigable.some((e) => e.key === row.id);
                          return (
                            <ListboxOption
                              key={row.id}
                              id={optionId(variant, row.id)}
                              href={row.href}
                              icon={row.icon}
                              title={row.title}
                              titleSnippet={group.kind === 'goto' ? undefined : row.titleSnippet}
                              type={row.typeLabel}
                              status={row.status}
                              detail={row.detail}
                              matchLabel={row.matchLabel}
                              active={active?.key === row.id}
                              disabled={group.stale === true}
                              onClick={onRowClick(row)}
                              onMouseMove={isNavigable ? () => setActive(row.id) : undefined}
                            />
                          );
                        })
                      )}
                      {extra > 0 ? (
                        <p role="presentation" className={cn('px-3 pb-1 pt-0.5 text-xs', txtMuted)}>
                          Hay {extra} más. Afina la búsqueda para verlos.
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
          {variant === 'panel' ? (
            <p
              id={helpId}
              className={cn('border-t border-line-subtle px-4 py-2 text-xs', txtMuted)}
            >
              ↑ ↓ para moverte · Enter para abrir · Esc para cerrar
            </p>
          ) : null}
        </>
      );

      return (
        <div className="relative">
          <Input
            ref={variant === 'panel' ? panelInputRef : sheetInputRef}
            id={inputId}
            type="text"
            role="combobox"
            aria-label={copy.label}
            aria-expanded={expanded}
            aria-controls={expanded ? listboxId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={activeEntryId}
            aria-describedby={variant === 'panel' && panelOpen ? helpId : undefined}
            placeholder={copy.label}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            enterKeyHint="search"
            maxLength={GLOBAL_SEARCH_MAX_CHARS}
            value={value}
            startIcon={<Search aria-hidden="true" className="size-4" />}
            className="pr-12"
            endAdornment={
              value ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Borrar búsqueda"
                  onClick={() => {
                    onValueChange('');
                    setActive(null);
                    (variant === 'panel' ? panelInputRef : sheetInputRef).current?.focus();
                  }}
                >
                  <X aria-hidden="true" className="size-4" />
                </Button>
              ) : variant === 'panel' ? (
                <kbd
                  aria-hidden="true"
                  className="hidden font-mono text-xs text-iwana-neutral-800 lg:inline dark:text-iwana-neutral-400"
                >
                  <ShortcutKeys />
                </kbd>
              ) : undefined
            }
            onFocus={variant === 'panel' ? () => setOpen(true) : undefined}
            onClick={variant === 'panel' ? () => setOpen(true) : undefined}
            onChange={(event) => {
              onValueChange(sanitizeGlobalSearchInput(event.target.value));
              setActiveState({ key: undefined, query: view.query });
              setHint(null);
              enterPendingRef.current = false;
              if (variant === 'panel') setOpen(true);
            }}
            onKeyDown={onKeyDown(variant)}
          />
          {variant === 'panel' ? (
            expanded ? (
              <div
                // Sin el clic en blanco robando el foco del campo: el foco del DOM nunca sale del combobox.
                onMouseDown={(event) => event.preventDefault()}
                className={cn(
                  overlayEdgeClassName,
                  'absolute inset-x-0 top-full z-(--z-popover) mt-2 flex max-h-[min(70vh,30rem)] flex-col overflow-hidden rounded-2xl border bg-white shadow-iwana-overlay dark:bg-dark-surface-3',
                )}
              >
                {body}
              </div>
            ) : null
          ) : (
            <div className="relative" onMouseDown={(event) => event.preventDefault()}>
              {body}
            </div>
          )}
          {showLive ? (
            <p role="status" aria-atomic="true" className="sr-only">
              {live}
            </p>
          ) : null}
        </div>
      );
    };

    return (
      <>
        <div
          ref={desktopRef}
          className={cn('relative hidden w-full max-w-lg lg:block', className)}
          onBlur={(event) => {
            const next = event.relatedTarget as Node | null;
            if (panelOpen && next && !event.currentTarget.contains(next)) setOpen(false);
          }}
        >
          {surface('panel')}
        </div>
        <Button
          ref={triggerRef}
          type="button"
          variant="secondary"
          size="icon"
          aria-label="Buscar"
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          aria-controls="shell-search-sheet"
          className="shrink-0 lg:hidden"
          onClick={() => setOpen(true)}
        >
          <Search aria-hidden="true" className="size-5" />
        </Button>
        <ShellSearchSheet
          open={sheetOpen}
          onClose={() => sheetOpen && setOpen(false)}
          title="Buscar"
          closeLabel="Cerrar búsqueda"
          triggerRef={triggerRef}
        >
          {sheetOpen ? surface('sheet') : null}
        </ShellSearchSheet>
      </>
    );
  },
);
GlobalSearch.displayName = 'GlobalSearch';

/** «Ctrl K» o «⌘ K» según la plataforma; el servidor y la primera pintura usan «Ctrl K». */
function ShortcutKeys() {
  const [apple, setApple] = React.useState(false);
  React.useEffect(() => {
    setApple(
      /Mac|iPhone|iPad|iPod/i.test(navigator.platform) || /Mac OS/i.test(navigator.userAgent),
    );
  }, []);
  return <>{apple ? '⌘ K' : 'Ctrl K'}</>;
}

function RetryOption({
  id,
  label,
  active,
  disabled,
  onActivate,
  onRetry,
}: {
  id: string;
  label: string;
  active: boolean;
  disabled: boolean;
  onActivate: () => void;
  onRetry: () => void;
}) {
  return (
    <div
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onRetry}
      onMouseMove={disabled ? undefined : onActivate}
      className={cn(
        listboxOptionClassName,
        'cursor-pointer text-sm text-error-700 dark:text-error-400',
      )}
    >
      {active ? <ListboxActiveBar /> : null}
      <span>
        No pudimos buscar en {label}.{' '}
        <span className="font-semibold underline underline-offset-2">Reintentar</span>
      </span>
    </div>
  );
}

export { GlobalSearch };
