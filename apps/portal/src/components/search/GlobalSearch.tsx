'use client';

import {
  startTransition,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Search, X } from 'lucide-react';
import { cn, interactiveFocusClassName } from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useAuth } from '@/components/auth/AuthProvider';
import { useVisibleNavLinks } from '@/components/layout/portal-nav';
import { GlobalSearchOverlay, optionDomId } from './GlobalSearchOverlay';
import { useGlobalSearch } from './useGlobalSearch';
import {
  SEARCH_MAX_CHARS,
  sanitizeSearchInput,
  withNavAreas,
  type GlobalSearchItem,
  type GlobalSearchSnapshot,
} from './search-model';
import { buildSearchView, rateLimitMessage } from './search-view';

export type GlobalSearchProps = {
  /** `popover` bajo el campo (escritorio) o `sheet` dentro de `ShellSearchSheet` (móvil). */
  variant?: 'popover' | 'sheet';
  onOpenChange?: (open: boolean) => void;
  /** Se llama al abrir un resultado o cambiar de ruta (cierra la hoja móvil). */
  onNavigate?: () => void;
};

/** Mensaje de la región en vivo cuando una consulta se asienta (spec §8). */
function describeSnapshot(snapshot: GlobalSearchSnapshot): string {
  if (snapshot.sessionExpired) {
    return '';
  }

  if (snapshot.rateLimit) {
    return rateLimitMessage(snapshot.rateLimit);
  }

  if (snapshot.allFailed) {
    return 'No pudimos completar la búsqueda.';
  }

  const groups = snapshot.groups.filter((group) => group.items.length > 0);
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);

  if (total === 0) return 'Sin resultados';
  if (total === 1) return '1 resultado';
  return `${total} resultados en ${groups.length} ${groups.length === 1 ? 'grupo' : 'grupos'}`;
}

export function GlobalSearch({
  variant = 'popover',
  onOpenChange,
  onNavigate,
}: GlobalSearchProps = {}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const baseId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isSheet = variant === 'sheet';
  const [query, setQuery] = useState('');
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [liveMessage, setLiveMessage] = useState('');
  const [shortcutMod, setShortcutMod] = useState('Ctrl');
  const isOpen = isSheet || popoverOpen;
  const navLinks = withNavAreas(useVisibleNavLinks());
  const { status: permissionsStatus, hasPermission } = usePermissions();
  const { user: sessionUser, isLoading: sessionLoading } = useAuth();
  const role = sessionUser?.role;
  // Con la sesión o los permisos en carga el rol y el menú no son los definitivos (ver `useGlobalSearch`).
  const search = useGlobalSearch(
    query,
    isOpen,
    navLinks,
    permissionsStatus !== 'loading' && !sessionLoading,
    role,
    hasPermission,
  );
  const routeKey = `${pathname}?${searchParams.toString()}`;
  const previousRouteKey = useRef(routeKey);
  const onNavigateRef = useRef(onNavigate);
  onNavigateRef.current = onNavigate;
  // Texto con el que se pulsó Enter antes de la respuesta: abre la coincidencia exacta de ese texto (DEC-1).
  const enterPendingRef = useRef<string | null>(null);

  const view = buildSearchView({
    text: search.text,
    searchable: search.searchable,
    snapshot: search.snapshot,
    links: navLinks,
    role,
    hasPermission,
  });
  // Con texto nuevo y sin respuesta las opciones siguen a la vista pero ninguna actúa (spec §6).
  // Lo mismo pasa con los resultados de un texto anterior que el límite de uso conserva.
  const isPending = search.searchable && !search.settled;
  const options = isPending
    ? []
    : view.options.filter((option) => option.kind !== 'item' || !option.stale);
  const activeIndex = activeKey ? options.findIndex((option) => option.key === activeKey) : -1;
  const activeOption = activeIndex >= 0 ? (options[activeIndex] ?? null) : null;
  // El id del DOM sale de la lista completa: las opciones inertes también tienen id.
  const activeDomIndex = activeOption ? view.options.indexOf(activeOption) : -1;

  useEffect(() => {
    onOpenChange?.(isOpen);
  }, [isOpen, onOpenChange]);

  useEffect(() => {
    const apple =
      /Mac|iPhone|iPad|iPod/i.test(navigator.platform) || /Mac OS/i.test(navigator.userAgent);
    setShortcutMod(apple ? '⌘' : 'Ctrl');
  }, []);

  useEffect(() => {
    const handleShortcut = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPopoverOpen(true);
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };

    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, []);

  useEffect(() => {
    if (!popoverOpen) {
      return undefined;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setPopoverOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [popoverOpen]);

  // Un cambio de ruta cierra la búsqueda y limpia el texto (spec §8).
  useEffect(() => {
    if (previousRouteKey.current === routeKey) {
      return;
    }

    previousRouteKey.current = routeKey;
    setQuery('');
    setPopoverOpen(false);
    setActiveKey(null);
    onNavigateRef.current?.();
  }, [routeKey]);

  // Una captura nueva reemplaza la lista: solo la «Mejor coincidencia» queda activa (spec §6).
  useEffect(() => {
    setActiveKey(search.snapshot?.exact?.id ?? null);
  }, [search.snapshot]);

  useEffect(() => {
    if (activeDomIndex >= 0) {
      document
        .getElementById(optionDomId(baseId, activeDomIndex))
        ?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [activeDomIndex, baseId]);

  // La región en vivo se actualiza al asentarse la consulta, no por tecla.
  useEffect(() => {
    if (!isOpen || !search.searchable) {
      setLiveMessage('');
    } else if (search.settled && search.snapshot) {
      setLiveMessage(describeSnapshot(search.snapshot));
    } else if (search.isBusy && !search.snapshot) {
      setLiveMessage('Buscando');
    }
  }, [isOpen, search.searchable, search.settled, search.snapshot, search.isBusy]);

  const finishNavigation = () => {
    setQuery('');
    setPopoverOpen(false);
    setActiveKey(null);
    onNavigate?.();
  };

  const openItem = (item: GlobalSearchItem, inNewTab: boolean) => {
    if (inNewTab) {
      window.open(item.route, '_blank', 'noopener');
      return;
    }

    finishNavigation();
    startTransition(() => {
      router.push(item.route);
    });
  };

  const openItemRef = useRef(openItem);
  openItemRef.current = openItem;

  // Enter pulsado antes de la respuesta: abre solo si llega una coincidencia exacta para ese mismo texto.
  useEffect(() => {
    const pendingText = enterPendingRef.current;
    if (pendingText === null || !search.settled || !search.snapshot) {
      return;
    }

    enterPendingRef.current = null;
    if (search.snapshot.query === pendingText && search.snapshot.exact) {
      openItemRef.current(search.snapshot.exact, false);
    }
  }, [search.settled, search.snapshot]);

  const moveActive = (direction: 1 | -1) => {
    if (options.length === 0) {
      return;
    }

    let next: number | null;
    if (direction === 1) {
      next = activeIndex + 1 >= options.length ? 0 : activeIndex + 1;
    } else if (activeIndex < 0) {
      next = options.length - 1;
    } else {
      next = activeIndex === 0 ? null : activeIndex - 1;
    }

    setActiveKey(next === null ? null : (options[next]?.key ?? null));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setPopoverOpen(true);
        if (!event.altKey) {
          moveActive(1);
        }
        break;
      case 'ArrowUp':
        event.preventDefault();
        moveActive(-1);
        break;
      case 'Enter':
        if (!isOpen) {
          break;
        }

        event.preventDefault();
        // Enter solo abre lo que se ve para el texto actual: antes pide la búsqueda (spec §8, DEC-1).
        if (isPending) {
          enterPendingRef.current = search.text;
          search.flush();
        } else if (!activeOption) {
          if (options.length > 0) {
            setLiveMessage('Elige un resultado con las flechas');
          }
        } else if (activeOption.kind === 'retry') {
          search.retry(activeOption.group ?? undefined);
        } else {
          openItem(activeOption.item, event.ctrlKey || event.metaKey);
        }
        break;
      case 'Escape':
        // En la hoja móvil Esc lo atiende la hoja y cierra todo.
        if (isSheet) {
          break;
        }

        event.preventDefault();
        if (popoverOpen) {
          setPopoverOpen(false);
        } else {
          setQuery('');
        }
        break;
      default:
    }
  };

  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (!isSheet && next && !event.currentTarget.contains(next)) {
      setPopoverOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative" onBlur={handleBlur}>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 z-10 -translate-y-1/2 text-gray-500 dark:text-gray-300"
      >
        <Search className="h-4 w-4" />
      </span>

      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label="Buscar en el portal"
        aria-expanded={isOpen}
        aria-controls={isOpen ? `${baseId}-listbox` : undefined}
        aria-autocomplete="list"
        aria-activedescendant={
          activeDomIndex >= 0 && isOpen ? optionDomId(baseId, activeDomIndex) : undefined
        }
        aria-describedby={isOpen && !isSheet ? `${baseId}-help` : undefined}
        placeholder="Buscar en el portal"
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="off"
        enterKeyHint="search"
        maxLength={SEARCH_MAX_CHARS}
        value={query}
        onFocus={() => setPopoverOpen(true)}
        onClick={() => setPopoverOpen(true)}
        onChange={(event) => {
          setQuery(sanitizeSearchInput(event.target.value));
          setActiveKey(null);
          enterPendingRef.current = null;
          setPopoverOpen(true);
        }}
        onKeyDown={handleKeyDown}
        className={cn(
          'h-11 w-full rounded-2xl border border-gray-100 bg-gray-50 pl-10 pr-16 text-sm text-gray-700 shadow-[var(--shadow-iwana-card)] placeholder:text-gray-500 focus:border-iwana-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-iwana-primary dark:border-iwana-neutral-600 dark:bg-dark-surface-3 dark:text-gray-200 dark:placeholder:text-gray-300 dark:focus:border-iwana-primary-300 dark:focus-visible:ring-iwana-primary-300',
        )}
      />

      {query ? (
        <button
          type="button"
          aria-label="Borrar búsqueda"
          onClick={() => {
            setQuery('');
            setActiveKey(null);
            inputRef.current?.focus();
          }}
          className={cn(
            'absolute top-1/2 right-1 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-xl text-gray-600 hover:bg-iwana-surface-soft lg:right-2 lg:h-8 lg:w-8 dark:text-gray-300 dark:hover:bg-dark-surface-4',
            interactiveFocusClassName,
          )}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : isSheet ? null : (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 items-center gap-0.5 rounded-lg border border-gray-100 bg-white px-1.5 py-0.5 text-xs text-gray-600 shadow-[var(--shadow-iwana-card)] lg:flex dark:border-dark-border-2 dark:bg-dark-surface-3 dark:text-gray-300"
        >
          <span>{shortcutMod}</span>
          <span>K</span>
        </span>
      )}

      {isOpen ? (
        <GlobalSearchOverlay
          baseId={baseId}
          variant={variant}
          view={view}
          text={search.text}
          isPending={isPending}
          showSkeleton={isPending && search.isBusy && !search.snapshot}
          activeKey={activeOption?.key ?? null}
          onNavigate={finishNavigation}
          onActivate={(key) => {
            if (!isPending) {
              setActiveKey(key);
            }
          }}
          onRetry={(group) => {
            search.retry(group ?? undefined);
            inputRef.current?.focus();
          }}
        />
      ) : null}

      <div role="status" className="sr-only">
        {liveMessage}
      </div>
    </div>
  );
}
