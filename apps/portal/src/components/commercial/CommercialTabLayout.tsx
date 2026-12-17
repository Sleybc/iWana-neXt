'use client';

import dynamic from 'next/dynamic';
import { ModuleSubnav, SkeletonBlock } from '@iwana/ui';
import {
  getCommercialNavGroups,
  resolveCommercialNavId,
} from '@/components/commercial/commercial-nav';
import type { CommercialAccess } from '@/components/commercial/commercial-access';
import type { CommercialTab, TaxationSubTab } from '@/components/commercial/commercial-tab-params';
import { CommercialDashboard } from '@/components/commercial/CommercialDashboard';
import { PlanCatalogPanel } from '@/components/commercial/catalog/PlanCatalogPanel';

export type { CommercialTab, TaxationSubTab };

function TabPanelFallback() {
  return (
    <div className="space-y-2" aria-busy="true" data-testid="commercial-tab-loading">
      <SkeletonBlock className="h-10 rounded-xl" />
      <SkeletonBlock className="h-32 rounded-xl" />
    </div>
  );
}

const AdditionalProductsPanel = dynamic(
  () =>
    import('@/components/commercial/catalog/AdditionalProductsPanel').then(
      (m) => m.AdditionalProductsPanel,
    ),
  { loading: () => <TabPanelFallback /> },
);
const AdditionalServicesPanel = dynamic(
  () =>
    import('@/components/commercial/catalog/AdditionalServicesPanel').then(
      (m) => m.AdditionalServicesPanel,
    ),
  { loading: () => <TabPanelFallback /> },
);
const BundlesManager = dynamic(
  () => import('@/components/commercial/BundlesManager').then((m) => m.BundlesManager),
  { loading: () => <TabPanelFallback /> },
);
const PromotionsManager = dynamic(
  () => import('@/components/commercial/PromotionsManager').then((m) => m.PromotionsManager),
  { loading: () => <TabPanelFallback /> },
);

interface CommercialTabLayoutProps {
  access: CommercialAccess;
  activeTab: CommercialTab;
  taxationSubTab: TaxationSubTab;
  focusId?: string | null | undefined;
  onFocusConsumed?: (() => void) | undefined;
  onTabChange: (tab: CommercialTab) => void;
  onTaxationSubTabChange: (subTab: TaxationSubTab) => void;
}

export function CommercialTabLayout({
  access,
  activeTab: requestedTab,
  taxationSubTab,
  focusId = null,
  onFocusConsumed,
  onTabChange,
}: CommercialTabLayoutProps) {
  const { canEditStructure, canEditPrice, canReadOffers, canReadPrices, loading } = access;
  const isOffersTab = requestedTab === 'bundles' || requestedTab === 'promotions';
  // Sin `commercial.offers.read` la pestaña de ofertas no existe: se cae a Planes en vez de un 403.
  const activeTab: CommercialTab =
    isOffersTab && !loading && !canReadOffers ? 'plans' : requestedTab;
  const catalogFocus =
    activeTab === 'plans' || activeTab === 'products' || activeTab === 'services' ? focusId : null;
  const offersFocus = activeTab === 'bundles' || activeTab === 'promotions' ? focusId : null;
  const navValue = resolveCommercialNavId(activeTab, taxationSubTab);

  return (
    <div className="space-y-6">
      <ModuleSubnav
        groups={getCommercialNavGroups(canReadOffers)}
        value={navValue}
        onValueChange={(id) => onTabChange(id as CommercialTab)}
        ariaLabel="Secciones comerciales"
      />

      <div className="min-w-0 space-y-6">
        {isOffersTab && loading ? <TabPanelFallback /> : null}

        {activeTab === 'dashboard' ? <CommercialDashboard /> : null}

        {activeTab === 'plans' ? (
          <PlanCatalogPanel
            canEdit={canEditStructure}
            canEditPrice={canEditPrice}
            canReadPrices={canReadPrices}
            focusId={catalogFocus}
            onFocusConsumed={onFocusConsumed}
          />
        ) : null}

        {activeTab === 'products' ? (
          <AdditionalProductsPanel
            canEdit={canEditStructure}
            canEditPrice={canEditPrice}
            canReadPrices={canReadPrices}
            focusId={catalogFocus}
            onFocusConsumed={onFocusConsumed}
          />
        ) : null}

        {activeTab === 'services' ? (
          <AdditionalServicesPanel
            canEdit={canEditStructure}
            canEditPrice={canEditPrice}
            canReadPrices={canReadPrices}
            focusId={catalogFocus}
            onFocusConsumed={onFocusConsumed}
          />
        ) : null}

        {activeTab === 'bundles' && !loading ? (
          <BundlesManager
            canEdit={canEditStructure}
            focusId={offersFocus}
            onFocusConsumed={onFocusConsumed}
          />
        ) : null}

        {activeTab === 'promotions' && !loading ? (
          <PromotionsManager
            canEdit={canEditPrice}
            focusId={offersFocus}
            onFocusConsumed={onFocusConsumed}
          />
        ) : null}
      </div>
    </div>
  );
}
