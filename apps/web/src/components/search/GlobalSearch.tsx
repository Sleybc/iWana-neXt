'use client';

import { startTransition, useEffect, useRef, useState, type Ref } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  GlobalSearch as GlobalSearchField,
  sanitizeGlobalSearchInput,
  type GlobalSearchHandle,
  type GlobalSearchRow,
} from '@iwana/ui';
import { useVisiblePlatformNavItems } from '@/components/layout/platform-nav';
import { guardLeave } from '@/lib/leave-guard';
import { useGlobalSearch } from './useGlobalSearch';
import { buildGlobalSearchView, PLATFORM_SEARCH_COPY } from './search-view';

export type GlobalSearchProps = {
  /** Asa del shell para `Ctrl/⌘+K` (`useGlobalSearchShortcut`): un solo oyente, no uno por campo. */
  ref?: Ref<GlobalSearchHandle>;
  /** Estado abierto controlado: el shell lo cierra al abrir la campana (§3.38, una sola capa a la vez). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** La hoja bajo `lg` abrió o cerró: el shell sube la cabecera. */
  onSheetOpenChange?: (open: boolean) => void;
};

/**
 * Búsqueda global de la consola: arma el modelo de vista de `GlobalSearch` de `@iwana/ui` (§3.38)
 * con la consulta de `useGlobalSearch` y navega con el router. «Ir a» sale del menú que el rol ve.
 */
export function GlobalSearch({
  ref,
  open: openProp,
  onOpenChange,
  onSheetOpenChange,
}: GlobalSearchProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState('');
  const [innerOpen, setInnerOpen] = useState(false);
  const isOpen = openProp ?? innerOpen;
  const links = useVisiblePlatformNavItems();
  const search = useGlobalSearch(query, isOpen);

  const setOpen = (next: boolean) => {
    setInnerOpen(next);
    onOpenChange?.(next);
  };

  // Un cambio de ruta cierra la búsqueda y limpia el texto (spec del portal §8).
  const routeKey = `${pathname}?${searchParams.toString()}`;
  const previousRouteKey = useRef(routeKey);
  useEffect(() => {
    if (previousRouteKey.current === routeKey) return;
    previousRouteKey.current = routeKey;
    setQuery('');
    setInnerOpen(false);
    onOpenChange?.(false);
    // `onOpenChange` cambia en cada render del padre: solo la ruta dispara el cierre.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey]);

  const view = buildGlobalSearchView({
    text: search.text,
    searchable: search.searchable,
    snapshot: search.snapshot,
    pending: search.searchable && !search.settled,
    links,
  });

  // Con cambios sin guardar la salida espera la confirmación (`guardLeave`).
  const openRow = (row: GlobalSearchRow) => {
    guardLeave(() => startTransition(() => router.push(row.href)));
  };

  return (
    <GlobalSearchField
      ref={ref}
      value={query}
      onValueChange={(value) => setQuery(sanitizeGlobalSearchInput(value))}
      view={view}
      copy={PLATFORM_SEARCH_COPY}
      open={isOpen}
      onOpenChange={setOpen}
      onSheetOpenChange={onSheetOpenChange}
      onFlush={search.flush}
      onRetry={search.retry}
      onOpenRow={openRow}
    />
  );
}
