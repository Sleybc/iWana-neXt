// apps/portal/src/components/layout/TopHeader.tsx
'use client';
import Link from 'next/link';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Menu, Search } from 'lucide-react';
import { AccessPermissionKey } from '@iwana/shared';
import {
  cn,
  headerIconControlClassName,
  interactiveFocusClassName,
  ShellSearchSheet,
  Tooltip,
} from '@iwana/ui';
import { DropdownUser } from './DropdownUser';
import { ThemeToggle } from './ThemeToggle';
import { NotificationBell } from './NotificationBell';
import { usePermissions } from '@/components/access-control/permissions-context';
import { GlobalSearch } from '@/components/search/GlobalSearch';
import { useMinWidth } from '@/lib/useMinWidth';

interface TopHeaderProps {
  desktopCollapsed: boolean;
  setDesktopCollapsed: (v: boolean) => void;
  mobileOpen: boolean;
  setMobileOpen: (v: boolean) => void;
  /**
   * True mientras un drawer modal del portal está abierto (p. ej. el detalle
   * de producto de Inventario). El header se mantiene en z-(--z-sticky), por
   * debajo del velo (z-overlay), para atenuarse y desenfocarse con el resto
   * del chrome, y queda inerte + aria-hidden para confinar el foco al panel.
   */
  modalDrawerOpen?: boolean;
}

export const TopHeader = ({
  desktopCollapsed,
  setDesktopCollapsed,
  mobileOpen,
  setMobileOpen,
  modalDrawerOpen = false,
}: TopHeaderProps) => {
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const wasMobileOpen = useRef(mobileOpen);
  const isDesktop = useMinWidth(1024);
  // La caja de búsqueda global se ofrece solo con `portal.search.use` (ADR-120 ola 8, D-8).
  const { status: permissionsStatus, hasPermission } = usePermissions();
  const canSearch = hasPermission(AccessPermissionKey.PORTAL_SEARCH_USE);
  const isCheckingSearch = permissionsStatus === 'loading';
  // Escritorio: el popover abierto eleva el header. Móvil: la hoja a pantalla completa.
  const [searchOpen, setSearchOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  const menuToggleAriaProps = {
    'aria-controls': 'sidebar',
    'aria-expanded': mobileOpen,
    'aria-label': mobileOpen ? 'Cerrar menú' : 'Abrir menú',
  } as const;

  const desktopMenuToggleAriaProps = {
    'aria-controls': 'sidebar',
    'aria-expanded': !desktopCollapsed,
    'aria-label': desktopCollapsed ? 'Expandir menú lateral' : 'Colapsar menú lateral',
  } as const;

  useEffect(() => {
    if (wasMobileOpen.current && !mobileOpen) {
      mobileMenuButtonRef.current?.focus();
    }
    wasMobileOpen.current = mobileOpen;
  }, [mobileOpen]);

  // La hoja solo existe bajo 1024 px: al ensanchar se cierra, y Ctrl/⌘+K la abre sin campo visible.
  useEffect(() => {
    if (isDesktop) {
      setSheetOpen(false);
      return undefined;
    }

    const openSheet = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSheetOpen(true);
      }
    };

    document.addEventListener('keydown', openSheet);
    return () => document.removeEventListener('keydown', openSheet);
  }, [isDesktop]);

  return (
    <header
      inert={modalDrawerOpen || undefined}
      aria-hidden={modalDrawerOpen ? true : undefined}
      className={cn(
        'sticky top-0 flex w-full border-b border-transparent bg-white dark:border-transparent dark:bg-dark-surface-2',
        // El popover de búsqueda abierto eleva el header un escalón (sticky 100 →
        // shell-raised 200) para que pinte sobre el subnav del módulo, que vive en
        // sticky 100 y va después en el DOM. Al cerrar vuelve a sticky. La hoja móvil
        // va portalada a `body` con su propio escalón y no depende de este.
        //
        // El gemelo de apps/web se queda en --z-sticky por no tener subnav con el que
        // competir; no unificar los dos números.
        //
        // Un drawer modal no altera este escalón: su capa (`--z-modal`) pinta
        // por encima de ambos. `modalDrawerOpen` aquí solo gobierna la inercia.
        searchOpen ? 'z-(--z-shell-raised)' : 'z-(--z-sticky)',
      )}
    >
      <div className="flex flex-grow items-center justify-between px-4 py-3 md:px-6">
        {/* IZQUIERDA: botón hamburger + logo mobile */}
        <div className="flex items-center gap-3">
          {/* Hamburger desktop — colapsa/expande sidebar */}
          <Tooltip label={desktopMenuToggleAriaProps['aria-label']} side="bottom">
            <button
              type="button"
              {...desktopMenuToggleAriaProps}
              onClick={(e) => {
                e.stopPropagation();
                setDesktopCollapsed(!desktopCollapsed);
              }}
              className={cn(
                headerIconControlClassName,
                interactiveFocusClassName,
                'hidden lg:flex',
              )}
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
          </Tooltip>

          <Tooltip label={menuToggleAriaProps['aria-label']} side="bottom">
            <button
              ref={mobileMenuButtonRef}
              type="button"
              {...menuToggleAriaProps}
              onClick={(e) => {
                e.stopPropagation();
                setMobileOpen(!mobileOpen);
              }}
              className={cn(headerIconControlClassName, interactiveFocusClassName, 'lg:hidden')}
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
          </Tooltip>

          <Tooltip label="Ir al inicio" side="bottom">
            <Link
              className={cn(
                'flex min-h-11 min-w-11 shrink-0 items-center justify-center lg:hidden',
                interactiveFocusClassName,
              )}
              href="/dashboard"
              aria-label="Ir al inicio"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-md bg-iwana-secondary">
                <span className="text-base font-bold text-iwana-primary" aria-hidden="true">
                  iW
                </span>
              </div>
            </Link>
          </Tooltip>
        </div>

        {/* CENTRO: una sola instancia de GlobalSearch; bajo 1024 px vive en la hoja ShellSearchSheet */}
        <div className="mx-6 flex-1 max-w-lg max-lg:hidden">
          {canSearch && isDesktop ? (
            <Suspense fallback={<SearchFieldFallback />}>
              <GlobalSearch onOpenChange={setSearchOpen} />
            </Suspense>
          ) : canSearch || isCheckingSearch ? (
            <SearchFieldFallback />
          ) : null}
        </div>

        {/* DERECHA: acciones + usuario */}
        <div className="flex items-center gap-2">
          {canSearch ? (
            <Tooltip label="Buscar" side="bottom">
              <button
                ref={searchTriggerRef}
                type="button"
                aria-label="Buscar"
                aria-expanded={sheetOpen}
                aria-controls="shell-search-sheet"
                onClick={() => setSheetOpen(true)}
                className={cn(headerIconControlClassName, interactiveFocusClassName, 'lg:hidden')}
              >
                <Search className="h-5 w-5" aria-hidden="true" />
              </button>
            </Tooltip>
          ) : null}

          <ThemeToggle withTooltip />

          <NotificationBell />

          <DropdownUser />
        </div>
      </div>

      {canSearch ? (
        <ShellSearchSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          title="Buscar"
          closeLabel="Cerrar búsqueda"
          triggerRef={searchTriggerRef}
        >
          <Suspense fallback={<SearchFieldFallback />}>
            <GlobalSearch variant="sheet" onNavigate={() => setSheetOpen(false)} />
          </Suspense>
        </ShellSearchSheet>
      ) : null}
    </header>
  );
};

const SearchFieldFallback = () => (
  <div
    data-testid="search-field-fallback"
    className="h-11 rounded-lg border border-gray-200 bg-white dark:border-dark-border-2 dark:bg-dark-surface-3"
  />
);
