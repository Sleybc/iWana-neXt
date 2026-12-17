'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle, SkeletonBlock, PageHeader } from '@iwana/ui';
import { useAuth } from '@/components/auth/AuthProvider';
import { useCommercialAccess } from '@/components/commercial/commercial-access';
import { CommercialTabLayout } from '@/components/commercial/CommercialTabLayout';
import {
  applyCommercialFocusToSearchParams,
  applyCommercialOfferStatusToSearchParams,
  buildCommercialTabQuery,
  hasCommercialListingParams,
  needsCommercialUrlCanonicalization,
  parseCommercialFocusId,
  parseCommercialOfferStatusFromSearchParams,
  resolveCommercialRoute,
  type CommercialTab,
  type ResolvedCommercialRoute,
  type TaxationSubTab,
} from '@/components/commercial/commercial-tab-params';
import { resolveCommercialRulesRedirect } from '@/components/settings/rules/rules-settings-params';

function CommercialSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <SkeletonBlock className="h-20" />
      <SkeletonBlock className="h-96" />
    </div>
  );
}

const COMMERCIAL_TITLE = 'Catálogo comercial';
const COMMERCIAL_DESCRIPTION = 'Lo que se vende, a qué precio y con qué ofertas.';

/** Claves de listado y de filtros de cada sección: el tablero no las conserva (sin `tab` abrirían Planes). */
const LISTING_PARAMS_TO_CLEAR = [
  'q',
  'status',
  'missingPrice',
  'missingVatConcept',
  'page',
  'size',
  'sortBy',
  'sortDir',
  'category',
  'model',
  'sort',
  'charge',
  'state',
] as const;

interface CommercialClientProps {
  initialTab?: string;
}

function syncRouteToUrl(
  pathname: string,
  router: ReturnType<typeof useRouter>,
  searchParams: URLSearchParams,
  route: ResolvedCommercialRoute,
  method: 'push' | 'replace' = 'replace',
) {
  const nextSearchParams = new URLSearchParams(searchParams.toString());
  const nextTab = buildCommercialTabQuery(route);

  if (nextTab) {
    nextSearchParams.set('tab', nextTab);
  } else {
    nextSearchParams.delete('tab');
  }

  if (route.tab === 'dashboard') {
    for (const key of LISTING_PARAMS_TO_CLEAR) {
      nextSearchParams.delete(key);
    }
  } else if (route.tab !== 'plans') {
    nextSearchParams.delete('page');
    nextSearchParams.delete('size');
    nextSearchParams.delete('sortBy');
    nextSearchParams.delete('sortDir');
  }

  applyCommercialOfferStatusToSearchParams(nextSearchParams, route.status ?? null);
  applyCommercialFocusToSearchParams(nextSearchParams, route.focus ?? null);

  const nextQuery = nextSearchParams.toString();
  router[method](nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
}

function routesEqual(a: ResolvedCommercialRoute, b: ResolvedCommercialRoute): boolean {
  return (
    a.tab === b.tab &&
    a.taxationSubTab === b.taxationSubTab &&
    (a.status ?? null) === (b.status ?? null) &&
    (a.focus ?? null) === (b.focus ?? null)
  );
}

export function CommercialClient({ initialTab }: CommercialClientProps) {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [route, setRoute] = useState<ResolvedCommercialRoute>(() => ({
    ...resolveCommercialRoute(initialTab ?? searchParams.get('tab'), {
      hasListingParams: hasCommercialListingParams(searchParams),
    }),
    status: parseCommercialOfferStatusFromSearchParams(searchParams),
    focus: parseCommercialFocusId(searchParams.get('focus')),
  }));

  const access = useCommercialAccess();

  useEffect(() => {
    const rawTabInUrl = searchParams.get('tab');
    const tabFromUrl = rawTabInUrl ?? initialTab;
    const statusFromUrl = parseCommercialOfferStatusFromSearchParams(searchParams);
    const focusFromUrl = parseCommercialFocusId(searchParams.get('focus'));
    const nextRoute: ResolvedCommercialRoute = {
      ...resolveCommercialRoute(tabFromUrl, {
        hasListingParams: hasCommercialListingParams(searchParams),
      }),
      status: statusFromUrl,
      focus: focusFromUrl,
    };

    setRoute((current) => {
      if (routesEqual(current, nextRoute)) {
        return current;
      }

      return nextRoute;
    });

    if (needsCommercialUrlCanonicalization(rawTabInUrl, nextRoute)) {
      syncRouteToUrl(pathname, router, searchParams, nextRoute);
    }
  }, [initialTab, pathname, router, searchParams]);

  useEffect(() => {
    const rulesRedirect = resolveCommercialRulesRedirect(searchParams.get('tab') ?? initialTab);
    if (rulesRedirect) {
      router.replace(rulesRedirect);
    }
  }, [initialTab, router, searchParams]);

  const updateRoute = useCallback(
    (nextRoute: ResolvedCommercialRoute) => {
      // El cambio de tab es una navegación real (push); el resto son ajustes de la misma vista (replace).
      const method = nextRoute.tab !== route.tab ? 'push' : 'replace';
      setRoute(nextRoute);
      syncRouteToUrl(pathname, router, searchParams, nextRoute, method);
    },
    [pathname, route.tab, router, searchParams],
  );

  const handleTabChange = useCallback(
    (tab: CommercialTab) => {
      updateRoute({
        tab,
        taxationSubTab: route.taxationSubTab,
        status: null,
        focus: null,
      });
    },
    [route.taxationSubTab, updateRoute],
  );

  const handleFocusConsumed = useCallback(() => {
    if (!route.focus) {
      return;
    }

    updateRoute({
      ...route,
      focus: null,
    });
  }, [route, updateRoute]);

  const handleTaxationSubTabChange = useCallback(
    (taxationSubTab: TaxationSubTab) => {
      updateRoute({
        tab: 'taxation',
        taxationSubTab,
        status: null,
        focus: null,
      });
    },
    [updateRoute],
  );

  if (authLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={COMMERCIAL_TITLE}
          description="Cargando el catálogo comercial de tu empresa."
        />
        <CommercialSkeleton />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={COMMERCIAL_TITLE}
          description="No pudimos cargar el catálogo comercial."
        />
        <Alert variant="error" icon={<AlertTriangle />}>
          <AlertTitle>Sesión no disponible</AlertTitle>
          <AlertDescription>
            No pudimos validar tu sesión. Inicia sesión de nuevo para volver al catálogo.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Un solo `h1`: en el tablero lo pone `ModuleDashboard`. */}
      {route.tab === 'dashboard' ? null : (
        <PageHeader title={COMMERCIAL_TITLE} description={COMMERCIAL_DESCRIPTION} />
      )}

      <CommercialTabLayout
        access={access}
        activeTab={route.tab}
        taxationSubTab={route.taxationSubTab}
        focusId={route.focus ?? null}
        onFocusConsumed={handleFocusConsumed}
        onTabChange={handleTabChange}
        onTaxationSubTabChange={handleTaxationSubTabChange}
      />
    </div>
  );
}
