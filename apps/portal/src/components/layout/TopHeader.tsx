// apps/portal/src/components/layout/TopHeader.tsx
'use client';
import { Suspense, useRef, useState } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import {
  ShellHeader,
  SkeletonBlock,
  useGlobalSearchShortcut,
  type GlobalSearchHandle,
} from '@iwana/ui';
import { DropdownUser } from './DropdownUser';
import { ThemeToggle } from './ThemeToggle';
import { NotificationBell } from './NotificationBell';
import { usePermissions } from '@/components/access-control/permissions-context';
import { GlobalSearch } from '@/components/search/GlobalSearch';

interface TopHeaderProps {
  /** Cajón del menú bajo `lg` (§3.6): el botón de menú de la cabecera lo abre. */
  mobileOpen: boolean;
  setMobileOpen: (v: boolean) => void;
}

/**
 * Cabecera del portal (§3.7): `ShellHeader` con la búsqueda, la campana, el tema y el usuario en sus
 * ranuras. Aquí vive el cableado entre capas (§3.38): abrir la campana cierra la búsqueda y al revés,
 * y la hoja de búsqueda sube la cabecera a `--z-shell-raised`.
 */
export const TopHeader = ({ mobileOpen, setMobileOpen }: TopHeaderProps) => {
  const searchRef = useRef<GlobalSearchHandle>(null);
  // La caja de búsqueda global se ofrece solo con `portal.search.use` (ADR-120 ola 8, D-8).
  const { status: permissionsStatus, hasPermission } = usePermissions();
  const canSearch = hasPermission(AccessPermissionKey.PORTAL_SEARCH_USE);
  const isCheckingSearch = permissionsStatus === 'loading';
  const [searchOpen, setSearchOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  // Un solo oyente de Ctrl/⌘+K en el shell, no uno por campo.
  useGlobalSearchShortcut(searchRef);

  return (
    <ShellHeader
      menuOpen={mobileOpen}
      onMenuOpenChange={setMobileOpen}
      raised={sheetOpen}
      search={
        canSearch ? (
          <Suspense fallback={null}>
            <GlobalSearch
              ref={searchRef}
              open={searchOpen}
              onOpenChange={(next) => {
                setSearchOpen(next);
                if (next) setBellOpen(false);
              }}
              onSheetOpenChange={setSheetOpen}
            />
          </Suspense>
        ) : isCheckingSearch ? (
          <SearchFieldFallback />
        ) : null
      }
      actions={
        <>
          <ThemeToggle withTooltip />
          <NotificationBell
            open={bellOpen}
            onOpenChange={(next) => {
              setBellOpen(next);
              if (next) setSearchOpen(false);
            }}
          />
          <DropdownUser />
        </>
      }
    />
  );
};

/** Reserva el campo (`Input md`, `h-10`, `max-w-lg`, §3.7/§3.38) mientras cargan los permisos: sin salto de maquetación. */
const SearchFieldFallback = () => (
  <div data-testid="search-field-fallback" className="hidden w-full max-w-lg lg:block">
    <SkeletonBlock className="h-10 pointer-coarse:h-11" />
  </div>
);
