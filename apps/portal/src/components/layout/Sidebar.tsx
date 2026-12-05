// apps/portal/src/components/layout/Sidebar.tsx
'use client';
import React, { Suspense, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { ChevronDown, RefreshCw, X } from 'lucide-react';
import { APP_VERSION } from '@iwana/shared';
import { Badge, cn, interactiveFocusClassName, Tooltip } from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import { trackEvent } from '@/lib/analytics';
import { TenantSeal } from './TenantSeal';
import { useNavCounters } from './nav-counters';
import { navGroups, useNavVisibility } from './portal-nav';
import type { TenantSelf } from '@/lib/api-client';

interface SidebarProps {
  desktopCollapsed: boolean;
  setDesktopCollapsed: (v: boolean) => void;
  mobileOpen: boolean;
  setMobileOpen: (v: boolean) => void;
  /** Datos del tenant autenticado — para mostrar sello y nombre en el header del sidebar */
  profile?: TenantSelf | null;
  /**
   * True mientras un drawer modal del portal está abierto (p. ej. el detalle
   * de producto de Inventario). El sidebar queda inerte + aria-hidden para
   * confinar el foco al panel del drawer, aunque siga visible sobre el velo.
   */
  modalDrawerOpen?: boolean;
}

const DESKTOP_STORAGE_KEY = 'iwana-portal-sidebar-collapsed';
const GROUPS_STORAGE_KEY = 'iwana-portal-sidebar-groups';
const MOBILE_DRAWER_QUERY = '(max-width: 1023px)';

const NAV_LOADING_ANNOUNCEMENT = 'Cargando navegación';
const NAV_PARTIAL_NOTICE = 'No pudimos cargar tu menú completo.';
const NAV_RETRY_LABEL = 'Reintentar';

function resolveTenantDisplayName(profile?: TenantSelf | null): string {
  const brandingProductName = profile?.brandingProductName?.trim();

  if (brandingProductName) {
    return brandingProductName;
  }

  return profile?.name ?? 'iWana Empresa';
}

/** Preferencia de plegado por id de grupo; solo guarda lo que el usuario abrió o cerró. */
type GroupPrefs = Record<string, boolean>;

// Preferencia sin token (ADR-081 lo admite). JSON corrupto o storage bloqueado = sin preferencia.
function readGroupPrefs(): GroupPrefs {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(GROUPS_STORAGE_KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(([, open]) => typeof open === 'boolean'),
    );
  } catch {
    return {};
  }
}

function writeGroupPrefs(prefs: GroupPrefs) {
  try {
    localStorage.setItem(GROUPS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Sin storage la preferencia vive solo en esta sesión.
  }
}

const isItemActive = (pathname: string, href: string) =>
  pathname === href || (href !== '/dashboard' && pathname.startsWith(`${href}/`));

interface NavItemsProps {
  desktopCollapsed: boolean;
}

/**
 * Sub-componente aislado que usa usePathname().
 * Debe estar envuelto en <Suspense> en el árbol del Sidebar para evitar
 * que Next.js bloquee el prerenderizado estático (requisito desde Next.js 15+).
 */
const NavItems = ({ desktopCollapsed }: NavItemsProps) => {
  const pathname = usePathname();
  const resolveVisibility = useNavVisibility();
  const counters = useNavCounters();

  // El estado inicial sale solo de la ruta (igual en servidor y cliente); la preferencia guardada
  // se aplica tras montar para evitar un desajuste de hidratación.
  const activeGroupId = navGroups.find((navGroup) =>
    navGroup.items.some((item) => isItemActive(pathname, item.href)),
  )?.id;
  const [prefs, setPrefs] = useState<GroupPrefs>({});

  useEffect(() => {
    setPrefs(readGroupPrefs());
  }, []);

  // Al navegar a un grupo recogido se abre: el ítem activo nunca queda oculto.
  useEffect(() => {
    if (!activeGroupId) return;
    setPrefs((previous) =>
      previous[activeGroupId] === false ? { ...previous, [activeGroupId]: true } : previous,
    );
  }, [activeGroupId]);

  const toggleGroup = (id: string, open: boolean) => {
    const next = { ...prefs, [id]: !open };
    setPrefs(next);
    writeGroupPrefs(next);
  };

  return (
    <>
      {navGroups.map((navGroup, groupIndex) => {
        const resolvedItems = navGroup.items.map((item) => ({
          item,
          visibility: resolveVisibility(item),
        }));

        // Un grupo sin ítems visibles no renderiza su encabezado (CA-NAV-09).
        if (!resolvedItems.some(({ visibility }) => visibility !== 'hidden')) {
          return null;
        }

        const groupId = navGroup.id;
        const open = !groupId || (prefs[groupId] ?? groupId === activeGroupId);
        // Colapsado en escritorio no hay plegado; un grupo recogido solo se oculta en el drawer.
        const foldedAway = !open && !desktopCollapsed;
        const hasPending =
          !open &&
          resolvedItems.some(
            ({ item, visibility }) => visibility === 'visible' && counters[item.href],
          );
        const listId = `sidebar-group-${groupId}`;

        return (
          <div
            key={groupId ?? 'inicio'}
            className={cn(
              'mb-2',
              // Colapsado no hay encabezado: un separador marca el cambio de grupo.
              groupIndex > 0 &&
                desktopCollapsed &&
                'lg:mt-4 lg:border-t lg:border-gray-200 lg:pt-4 dark:lg:border-dark-border-2',
            )}
          >
            {groupId && navGroup.group ? (
              <button
                type="button"
                aria-expanded={open}
                aria-controls={listId}
                aria-label={hasPending ? `${navGroup.group}, con pendientes` : undefined}
                onClick={() => toggleGroup(groupId, open)}
                className={cn(
                  'mx-2 mt-2 flex min-h-11 w-[calc(100%-1rem)] items-center gap-2 rounded-lg px-3 text-left text-xs font-semibold text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-white',
                  interactiveFocusClassName,
                  desktopCollapsed && 'lg:hidden',
                )}
              >
                {navGroup.group}
                {hasPending ? (
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full bg-iwana-primary-500 dark:bg-iwana-primary-300"
                  />
                ) : null}
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    'ml-auto h-4 w-4 shrink-0 motion-safe:transition-transform',
                    !open && '-rotate-90',
                  )}
                />
              </button>
            ) : null}

            <ul
              id={groupId ? listId : undefined}
              hidden={foldedAway || undefined}
              className={cn(
                'flex-col gap-1 px-2',
                open ? 'flex' : desktopCollapsed ? 'hidden lg:flex' : 'hidden',
              )}
            >
              {resolvedItems.map(({ item, visibility }) => {
                if (visibility === 'hidden') {
                  return null;
                }

                if (visibility === 'skeleton') {
                  return (
                    <li key={`${item.href}-skeleton`} aria-hidden="true">
                      <span
                        className={cn(
                          'flex min-h-11 items-center gap-3 rounded-lg px-3 py-2',
                          desktopCollapsed && 'lg:justify-center lg:px-2',
                        )}
                      >
                        <span
                          className={cn(
                            'h-5 w-5 shrink-0 animate-pulse bg-gray-100 dark:bg-dark-surface-3',
                            desktopCollapsed ? 'lg:rounded-full' : 'rounded-md',
                          )}
                        />
                        <span
                          className={cn(
                            'h-3 w-24 animate-pulse rounded-md bg-gray-100 dark:bg-dark-surface-3',
                            desktopCollapsed && 'lg:hidden',
                          )}
                        />
                      </span>
                    </li>
                  );
                }

                const isActive = isItemActive(pathname, item.href);

                const counter = counters[item.href];
                const link = (
                  <Link
                    href={item.href}
                    aria-label={counter?.accessibleName}
                    onClick={() => {
                      if (item.href === '/dashboard/inventory') {
                        trackEvent('inventory.tab.view', { tab: 'overview' });
                      }
                      if (item.href === '/dashboard/settings') {
                        trackEvent('inventory.tab.view', { tab: 'settings' });
                      }
                      if (item.href.startsWith('/dashboard/inventory?tab=')) {
                        const tab = item.href.split('tab=')[1]?.split('&')[0] ?? 'overview';
                        trackEvent('inventory.tab.view', { tab });
                      }
                    }}
                    className={cn(
                      'group flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150',
                      interactiveFocusClassName,
                      isActive
                        ? 'relative bg-iwana-surface-soft font-semibold text-iwana-primary dark:bg-iwana-primary-800/30 dark:text-iwana-primary-200'
                        : 'text-gray-600 hover:bg-iwana-surface-soft hover:text-iwana-primary dark:text-gray-400 dark:hover:bg-dark-surface-3 dark:hover:text-white',
                      desktopCollapsed && 'lg:justify-center lg:px-2',
                    )}
                    aria-current={isActive ? 'page' : undefined}
                  >
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-iwana-secondary dark:bg-iwana-secondary-400"
                      />
                    )}
                    <span className="relative shrink-0">
                      <item.icon
                        className={cn(
                          'h-5 w-5',
                          isActive
                            ? 'text-iwana-secondary-700 dark:text-iwana-secondary-400'
                            : 'text-gray-500 group-hover:text-iwana-primary dark:text-gray-400 dark:group-hover:text-white',
                        )}
                        aria-hidden
                      />
                      {counter && desktopCollapsed ? (
                        <span
                          aria-hidden="true"
                          className="absolute -right-0.5 -top-0.5 hidden h-2 w-2 rounded-full bg-iwana-primary-500 ring-2 ring-white lg:block dark:bg-iwana-primary-300 dark:ring-dark-surface-2"
                        />
                      ) : null}
                    </span>
                    <span
                      className={cn(
                        'whitespace-nowrap overflow-hidden transition-all duration-200',
                        desktopCollapsed ? 'lg:w-0 lg:opacity-0' : 'w-auto opacity-100',
                      )}
                    >
                      {item.label}
                    </span>
                    {counter ? (
                      <Badge
                        variant="primary"
                        aria-hidden="true"
                        className={cn('ml-auto tabular-nums', desktopCollapsed && 'lg:hidden')}
                      >
                        {counter.count > 99 ? '99+' : counter.count}
                      </Badge>
                    ) : null}
                  </Link>
                );

                return (
                  <li key={item.href}>
                    {desktopCollapsed ? <Tooltip label={item.label}>{link}</Tooltip> : link}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </>
  );
};

export const Sidebar = ({
  desktopCollapsed,
  setDesktopCollapsed,
  mobileOpen,
  setMobileOpen,
  profile,
  modalDrawerOpen = false,
}: SidebarProps) => {
  const sidebar = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const tenantDisplayName = resolveTenantDisplayName(profile);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const drawerInert = (isMobileViewport && !mobileOpen) || modalDrawerOpen;
  const { status, effectivePermissions, retry } = usePermissions();
  // Sin conjunto confirmado, el menú queda en Inicio y ofrece reintentar (CA-NAV-05).
  const menuIsPartial = status === 'degraded' && effectivePermissions.size === 0;

  // Persistir estado desktop en localStorage — solo al montar
  const setDesktopCollapsedRef = useRef(setDesktopCollapsed);
  setDesktopCollapsedRef.current = setDesktopCollapsed;
  useEffect(() => {
    const stored = localStorage.getItem(DESKTOP_STORAGE_KEY);
    if (stored === 'true') setDesktopCollapsedRef.current(true);
    else if (stored === 'false') setDesktopCollapsedRef.current(false);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const mediaQuery = window.matchMedia(MOBILE_DRAWER_QUERY);
    const update = () => setIsMobileViewport(mediaQuery.matches);
    update();
    mediaQuery.addEventListener('change', update);
    return () => mediaQuery.removeEventListener('change', update);
  }, []);

  // Cerrar drawer mobile con tecla Escape
  useEffect(() => {
    const keyHandler = ({ key }: KeyboardEvent) => {
      if (mobileOpen && key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', keyHandler);
    return () => document.removeEventListener('keydown', keyHandler);
  }, [mobileOpen, setMobileOpen]);

  // Al abrir el drawer, el foco entra al panel (botón cerrar)
  useEffect(() => {
    if (mobileOpen && isMobileViewport) {
      closeButtonRef.current?.focus();
    }
  }, [mobileOpen, isMobileViewport]);

  return (
    <aside
      id="sidebar"
      ref={sidebar}
      aria-label="Navegación principal"
      inert={drawerInert || undefined}
      aria-hidden={drawerInert ? true : undefined}
      className={cn(
        // La transición se limita a lo que el sidebar anima de verdad: el ancho
        // al colapsar y el desplazamiento del drawer mobile. `transition-all`
        // arrastra cualquier propiedad futura —`z-index` incluido, que es
        // interpolable— y convierte un cambio de capa en una animación.
        'fixed left-0 top-0 z-(--z-shell-panel) flex h-screen flex-col overflow-y-hidden border-r border-transparent bg-white transition-[width,transform] duration-200 ease-linear dark:bg-dark-surface-2',
        // El escalón del sidebar NO cambia al abrirse un drawer modal: es la
        // capa del drawer (`--z-modal`) la que se monta por encima y lo atenúa
        // con su velo (`ModalLayer`). Degradar el chrome exigía un
        // viaje de evento + re-render y hacía visible el retardo.
        'lg:static lg:translate-x-0',
        desktopCollapsed ? 'lg:w-[90px]' : 'lg:w-[290px]',
        mobileOpen ? 'translate-x-0 w-[290px]' : 'max-lg:-translate-x-full w-[290px]',
      )}
    >
      {/* SIDEBAR HEADER */}
      <div
        className={cn(
          'flex min-h-16 items-center gap-2 border-b border-transparent px-4 py-3 dark:border-transparent',
          desktopCollapsed ? 'lg:justify-center lg:px-2' : 'justify-between',
        )}
      >
        {/* Marca del tenant — expandido */}
        <Link
          href="/dashboard"
          className={cn(
            'flex min-h-11 items-center gap-3 min-w-0',
            interactiveFocusClassName,
            desktopCollapsed && 'lg:hidden',
          )}
        >
          <TenantSeal
            sealLightUrl={profile?.sealLightUrl ?? null}
            sealDarkUrl={profile?.sealDarkUrl ?? null}
            name={tenantDisplayName}
            size="sm"
            className="shrink-0"
          />
          {(profile?.showTenantName ?? true) && (
            <span className="truncate text-lg font-bold tracking-tight text-iwana-primary dark:text-white">
              {tenantDisplayName}
            </span>
          )}
        </Link>

        {/* Sello solo — colapsado desktop */}
        <Link
          href="/dashboard"
          className={cn(
            'hidden min-h-11 min-w-11 items-center justify-center',
            interactiveFocusClassName,
            desktopCollapsed && 'lg:flex',
          )}
          aria-label="Ir al dashboard"
        >
          <TenantSeal
            sealLightUrl={profile?.sealLightUrl ?? null}
            sealDarkUrl={profile?.sealDarkUrl ?? null}
            name={tenantDisplayName}
            size="sm"
          />
        </Link>

        {/* Botón cerrar — solo mobile */}
        <button
          ref={closeButtonRef}
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Cerrar menú"
          className={cn(
            'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-white lg:hidden',
            interactiveFocusClassName,
          )}
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      {/* MENÚ DE NAVEGACIÓN */}
      <div className="no-scrollbar flex flex-col overflow-y-auto flex-1 py-4">
        <nav aria-label="Menú principal" aria-busy={status === 'loading' || undefined}>
          {status === 'loading' ? (
            <p role="status" aria-live="polite" className="sr-only">
              {NAV_LOADING_ANNOUNCEMENT}
            </p>
          ) : null}
          <Suspense fallback={null}>
            <NavItems desktopCollapsed={desktopCollapsed} />
          </Suspense>
          {menuIsPartial ? (
            <div
              role="status"
              className={cn(
                'mx-2 mt-2 flex flex-col gap-1 rounded-lg px-3 py-2 text-sm text-gray-700 dark:text-gray-300',
                desktopCollapsed && 'lg:items-center lg:px-0',
              )}
            >
              <span className={cn(desktopCollapsed && 'lg:sr-only')}>{NAV_PARTIAL_NOTICE}</span>
              <button
                type="button"
                onClick={retry}
                aria-label={desktopCollapsed ? `${NAV_RETRY_LABEL} cargar el menú` : undefined}
                className={cn(
                  'inline-flex min-h-11 items-center gap-2 self-start rounded-lg px-1 text-sm font-semibold text-iwana-primary hover:underline dark:text-iwana-primary-200',
                  interactiveFocusClassName,
                  desktopCollapsed && 'lg:min-w-11 lg:justify-center lg:self-center',
                )}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span className={cn(desktopCollapsed && 'lg:sr-only')}>{NAV_RETRY_LABEL}</span>
              </button>
            </div>
          ) : null}
        </nav>
      </div>

      {/* PIE: versión del sistema, discreta; colapsado solo `v{versión}` */}
      <div className="px-2 pb-3">
        <Link
          href="/dashboard/novedades"
          aria-label={`iWana neXt versión ${APP_VERSION}, ver novedades`}
          className={cn(
            'flex min-h-11 items-center gap-1 rounded-lg px-3 text-xs text-iwana-secondary-700 hover:underline dark:text-gray-400 dark:hover:text-white',
            interactiveFocusClassName,
            desktopCollapsed && 'lg:justify-center lg:px-2',
          )}
        >
          <span className={cn(desktopCollapsed && 'lg:hidden')}>iWana neXt </span>v{APP_VERSION}
        </Link>
      </div>
    </aside>
  );
};
