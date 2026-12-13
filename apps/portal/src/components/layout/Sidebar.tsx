// apps/portal/src/components/layout/Sidebar.tsx
'use client';
import React, { Suspense, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { RefreshCw } from 'lucide-react';
import { APP_VERSION } from '@iwana/shared';
import {
  Button,
  SidebarGroup,
  SidebarItem,
  SidebarItemSkeleton,
  SidebarNav,
  interactiveFocusClassName,
  cn,
} from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import { trackEvent } from '@/lib/analytics';
import { TenantSeal } from './TenantSeal';
import { useNavCounters } from './nav-counters';
import { navGroups, useNavHref, useNavVisibility } from './portal-nav';
import type { TenantSelf } from '@/lib/api-client';

interface SidebarProps {
  /** Cajón bajo `lg` (§3.6): lo abre el botón de menú de la cabecera. */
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

const GROUPS_STORAGE_KEY = 'iwana-portal-sidebar-groups';

const NAV_LOADING_ANNOUNCEMENT = 'Cargando navegación';
const NAV_PARTIAL_NOTICE = 'No pudimos cargar tu menú completo.';
const NAV_RETRY_LABEL = 'Reintentar';

/** Los cuatro contadores del menú son filas «En riesgo» del inicio, que allí pintan `error` (§3.6). */
const COUNTER_TONE = 'error';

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

/**
 * Grupos y ítems del menú. Aislado porque usa usePathname(): debe estar envuelto en <Suspense>
 * en el árbol del Sidebar para no bloquear el prerenderizado estático (requisito desde Next.js 15+).
 */
const NavItems = () => {
  const pathname = usePathname();
  const resolveVisibility = useNavVisibility();
  const resolveHref = useNavHref();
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

  const setGroupOpen = (id: string, open: boolean) => {
    const next = { ...prefs, [id]: open };
    setPrefs(next);
    writeGroupPrefs(next);
  };

  return (
    <>
      {navGroups.map((navGroup) => {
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
        const hasPending = resolvedItems.some(
          ({ item, visibility }) => visibility === 'visible' && counters[item.href],
        );

        return (
          <SidebarGroup
            key={groupId ?? 'inicio'}
            id={groupId ?? 'inicio'}
            {...(navGroup.group ? { label: navGroup.group } : {})}
            open={open}
            onOpenChange={(next) => groupId && setGroupOpen(groupId, next)}
            pending={hasPending}
          >
            {resolvedItems.map(({ item, visibility }) => {
              if (visibility === 'hidden') {
                return null;
              }

              if (visibility === 'skeleton') {
                return <SidebarItemSkeleton key={`${item.href}-skeleton`} />;
              }

              const counter = counters[item.href];
              return (
                <SidebarItem
                  key={item.href}
                  href={resolveHref(item)}
                  label={item.label}
                  icon={item.icon}
                  current={isItemActive(pathname, item.href)}
                  {...(counter
                    ? {
                        counter: {
                          count: counter.count,
                          tone: COUNTER_TONE,
                          description: counter.description,
                        },
                      }
                    : {})}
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
                />
              );
            })}
          </SidebarGroup>
        );
      })}
    </>
  );
};

export const Sidebar = ({
  mobileOpen,
  setMobileOpen,
  profile,
  modalDrawerOpen = false,
}: SidebarProps) => {
  const tenantDisplayName = resolveTenantDisplayName(profile);
  const { status, effectivePermissions, retry } = usePermissions();
  // Sin conjunto confirmado, el menú queda en Inicio y ofrece reintentar (CA-NAV-05).
  const menuIsPartial = status === 'degraded' && effectivePermissions.size === 0;

  return (
    <SidebarNav
      open={mobileOpen}
      onOpenChange={setMobileOpen}
      linkComponent={Link}
      inert={modalDrawerOpen}
      homeHref="/dashboard"
      homeLabel="Ir al inicio"
      logo={
        <TenantSeal
          sealLightUrl={profile?.sealLightUrl ?? null}
          sealDarkUrl={profile?.sealDarkUrl ?? null}
          name={tenantDisplayName}
          size="sm"
        />
      }
      {...((profile?.showTenantName ?? true) ? { brandName: tenantDisplayName } : {})}
      footer={
        // Versión del sistema, discreta; contraído solo `v{versión}`.
        <Link
          href="/dashboard/novedades"
          aria-label={`iWana neXt versión ${APP_VERSION}, ver novedades`}
          className={cn(
            'flex min-h-11 items-center gap-1 rounded-lg px-3 text-xs text-iwana-neutral-700 hover:underline lg:in-data-[nav=collapsed]:justify-center lg:in-data-[nav=collapsed]:px-0 dark:text-iwana-neutral-400 dark:hover:text-white',
            interactiveFocusClassName,
          )}
        >
          <span className="lg:in-data-[nav=collapsed]:hidden">iWana neXt </span>v{APP_VERSION}
        </Link>
      }
    >
      <div aria-busy={status === 'loading' || undefined}>
        {status === 'loading' ? (
          <p role="status" aria-live="polite" className="sr-only">
            {NAV_LOADING_ANNOUNCEMENT}
          </p>
        ) : null}
        <Suspense fallback={null}>
          <NavItems />
        </Suspense>
        {menuIsPartial ? (
          <div
            role="status"
            className="mt-2 flex flex-col gap-1 px-3 py-2 text-sm text-iwana-neutral-800 lg:in-data-[nav=collapsed]:items-center lg:in-data-[nav=collapsed]:px-0 dark:text-iwana-neutral-300"
          >
            <span className="lg:in-data-[nav=collapsed]:sr-only">{NAV_PARTIAL_NOTICE}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={retry}
              aria-label={`${NAV_RETRY_LABEL} cargar el menú`}
              className="self-start lg:in-data-[nav=collapsed]:self-center"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              <span className="lg:in-data-[nav=collapsed]:sr-only">{NAV_RETRY_LABEL}</span>
            </Button>
          </div>
        ) : null}
      </div>
    </SidebarNav>
  );
};
