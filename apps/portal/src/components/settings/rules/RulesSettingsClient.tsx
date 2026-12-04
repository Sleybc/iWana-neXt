'use client';

import dynamic from 'next/dynamic';
import { useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/components/auth/AuthProvider';
import { useRulesAccess } from '@/components/commercial/commercial-access';
import { PageHeader } from '@/components/layout/PageHeader';
import {
  PortalAlert,
  PortalModuleSubnav,
  PortalSkeletonBlock,
} from '@/components/shared/portal-ui';
import { RULES_SETTINGS_COPY } from '@/components/settings/mod00-settings-labels';
import {
  getRulesSettingsNavGroups,
  getVisibleRulesSettingsTabs,
  isRulesSettingsNavId,
} from './rules-settings-nav';
import { buildRulesSettingsHref, parseRulesSettingsTab } from './rules-settings-params';

function TabPanelFallback() {
  return (
    <div className="space-y-2" aria-busy="true" data-testid="rules-tab-loading">
      <PortalSkeletonBlock className="h-10 rounded-xl" />
      <PortalSkeletonBlock className="h-32 rounded-xl" />
    </div>
  );
}

const CompatibilityRulesManager = dynamic(
  () =>
    import('@/components/commercial/CompatibilityRulesManager').then(
      (m) => m.CompatibilityRulesManager,
    ),
  { loading: () => <TabPanelFallback /> },
);
const TaxCatalogManager = dynamic(
  () => import('@/components/commercial/TaxCatalogManager').then((m) => m.TaxCatalogManager),
  { loading: () => <TabPanelFallback /> },
);
const TaxApplicationRulesManager = dynamic(
  () =>
    import('@/components/commercial/TaxApplicationRulesManager').then(
      (m) => m.TaxApplicationRulesManager,
    ),
  { loading: () => <TabPanelFallback /> },
);
const TaxSimulatorPanel = dynamic(
  () => import('@/components/commercial/TaxSimulatorPanel').then((m) => m.TaxSimulatorPanel),
  { loading: () => <TabPanelFallback /> },
);

export function RulesSettingsClient() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const access = useRulesAccess();
  const requestedTab = parseRulesSettingsTab(searchParams.get('tab'));

  // «Cualquiera de» las lecturas de la página; la pestaña pedida sin lectura cae a la primera visible.
  const visibleTabs = getVisibleRulesSettingsTabs(access);
  const activeTab = visibleTabs.includes(requestedTab) ? requestedTab : visibleTabs[0];

  const handleNavChange = useCallback(
    (id: string) => {
      if (!isRulesSettingsNavId(id)) {
        return;
      }

      router.replace(buildRulesSettingsHref(id), { scroll: false });
    },
    [router],
  );

  if (authLoading || access.loading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={RULES_SETTINGS_COPY.pageTitle}
          subtitle={RULES_SETTINGS_COPY.loadingSubtitle}
        />
        <TabPanelFallback />
      </div>
    );
  }

  if (!user || !activeTab) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={RULES_SETTINGS_COPY.pageTitle}
          subtitle={RULES_SETTINGS_COPY.restrictedTitle}
        />
        <PortalAlert
          variant="warning"
          title={RULES_SETTINGS_COPY.restrictedTitle}
          description={RULES_SETTINGS_COPY.restrictedDescription}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={RULES_SETTINGS_COPY.pageTitle}
        subtitle={RULES_SETTINGS_COPY.pageSubtitle}
      />

      <PortalModuleSubnav
        groups={getRulesSettingsNavGroups(visibleTabs)}
        value={activeTab}
        onValueChange={handleNavChange}
        ariaLabel={RULES_SETTINGS_COPY.navAriaLabel}
      />

      <div className="min-w-0 space-y-6">
        {activeTab === 'compatibility' ? (
          <CompatibilityRulesManager canEdit={access.canEditCompatibility} />
        ) : null}
        {activeTab === 'tax-catalog' ? (
          <TaxCatalogManager
            canEdit={access.canEditTax}
            canDelete={access.canDeleteTaxDefinition}
          />
        ) : null}
        {activeTab === 'tax-rules-app' ? (
          <TaxApplicationRulesManager canEdit={access.canEditTax} />
        ) : null}
        {activeTab === 'tax-simulator' ? <TaxSimulatorPanel /> : null}
      </div>
    </div>
  );
}
