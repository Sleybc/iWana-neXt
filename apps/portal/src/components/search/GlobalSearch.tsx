'use client';

import { startTransition, useEffect, useRef, useState, type Ref } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  GlobalSearch as GlobalSearchField,
  sanitizeGlobalSearchInput,
  type GlobalSearchHandle,
  type GlobalSearchRow,
  guardLeave,
} from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useAuth } from '@/components/auth/AuthProvider';
import { useVisibleNavLinks } from '@/components/layout/portal-nav';
import { useGlobalSearch } from './useGlobalSearch';
import { isSearchableType, withNavAreas } from './search-model';
import { buildGlobalSearchView, buildSearchCopy } from './search-view';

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
 * Búsqueda global del portal: arma el modelo de vista de `GlobalSearch` de `@iwana/ui` (§3.38) con la
 * consulta de `useGlobalSearch` (espera, cancelación y orden de la spec §6.1) y navega con el router.
 * Los permisos y el menú del rol deciden qué se busca y a dónde se puede ir.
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

  const setOpen = (next: boolean) => {
    setInnerOpen(next);
    onOpenChange?.(next);
  };

  // Un cambio de ruta cierra la búsqueda y limpia el texto (spec §8).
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
    links: navLinks,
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
      copy={buildSearchCopy(navLinks, role, hasPermission)}
      open={isOpen}
      onOpenChange={setOpen}
      onSheetOpenChange={onSheetOpenChange}
      onFlush={search.flush}
      onRetry={(groupKey) => {
        // Un grupo que el portal no sabe abrir no tiene «Reintentar» propio: se reintenta toda la búsqueda.
        search.retry(groupKey && isSearchableType(groupKey) ? groupKey : undefined);
      }}
      onOpenRow={openRow}
    />
  );
}
