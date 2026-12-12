// apps/web/src/components/layout/TopHeader.tsx
'use client';
import { Suspense, useRef, useState } from 'react';
import {
  ShellHeader,
  ThemeToggle,
  useGlobalSearchShortcut,
  type GlobalSearchHandle,
} from '@iwana/ui';
import { DropdownUser } from './DropdownUser';
import { NotificationBell } from './NotificationBell';
import { GlobalSearch } from '@/components/search/GlobalSearch';

interface TopHeaderProps {
  /** Cajón del menú bajo `lg` (§3.6): el botón de menú de la cabecera lo abre. */
  mobileOpen: boolean;
  setMobileOpen: (v: boolean) => void;
}

/**
 * Cabecera de la consola (§3.7): `ShellHeader` con la búsqueda, la campana, el tema y el usuario en sus
 * ranuras. Aquí vive el cableado entre capas (§3.38): abrir la campana cierra la búsqueda y al revés,
 * y la hoja de búsqueda sube la cabecera a `--z-shell-raised`.
 */
export const TopHeader = ({ mobileOpen, setMobileOpen }: TopHeaderProps) => {
  const searchRef = useRef<GlobalSearchHandle>(null);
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
