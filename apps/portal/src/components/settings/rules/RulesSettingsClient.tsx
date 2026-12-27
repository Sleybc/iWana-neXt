'use client';

import dynamic from 'next/dynamic';
import { useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  SkeletonBlock,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  PageHeader,
} from '@iwana/ui';
import { useAuth } from '@/components/auth/AuthProvider';
import { useRulesAccess } from '@/components/commercial/commercial-access';
import { RULES_SETTINGS_COPY } from '@/components/settings/mod00-settings-labels';
import { SETTINGS_AREAS, type SettingsRowId } from '../settings-map';
import {
  getRulesSettingsNavGroups,
  getVisibleRulesSettingsTabs,
  isRulesSettingsNavId,
} from './rules-settings-nav';
import { SettingsReadOnlyNotice } from '../SettingsReadOnlyNotice';
import {
  buildRulesSettingsHref,
  parseRulesSettingsTab,
  type RulesSettingsTab,
} from './rules-settings-params';

const TAB_ROWS: Record<RulesSettingsTab, SettingsRowId> = {
  compatibility: 'reemplazos',
  'tax-catalog': 'impuestos',
  'tax-rules-app': 'aplicacion-impuestos',
  'tax-simulator': 'simulador',
};

/** El título de la subpantalla es el rótulo de su fila en Configuración. */
function getTabTitle(tab: RulesSettingsTab): string {
  const rows = SETTINGS_AREAS.flatMap((area) => area.items);
  return rows.find((row) => row.id === TAB_ROWS[tab])?.label ?? RULES_SETTINGS_COPY.pageTitle;
}

function TabPanelFallback() {
  return (
    <div className="space-y-2" aria-busy="true" data-testid="rules-tab-loading">
      <SkeletonBlock className="h-10 rounded-xl" />
      <SkeletonBlock className="h-32 rounded-xl" />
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

  // Solo lectura por pestaña: el simulador no guarda nada y no lo necesita.
  const tabReadOnly =
    (activeTab === 'compatibility' && !access.canEditCompatibility) ||
    (activeTab === 'tax-catalog' && !access.canEditTax && !access.canDeleteTaxDefinition) ||
    (activeTab === 'tax-rules-app' && !access.canEditTax);

  const handleNavChange = useCallback(
    (id: string) => {
      if (!isRulesSettingsNavId(id)) {
        return;
      }

      router.replace(buildRulesSettingsHref(id), { scroll: false });
    },
    [router],
  );

  const pageTitle = getTabTitle(activeTab ?? requestedTab);

  if (authLoading || access.loading) {
    return (
      <div className="space-y-6">
        <PageHeader title={pageTitle} description={RULES_SETTINGS_COPY.loadingSubtitle} />
        <TabPanelFallback />
      </div>
    );
  }

  if (!user || !activeTab) {
    return (
      <div className="space-y-6">
        <PageHeader title={pageTitle} description={RULES_SETTINGS_COPY.restrictedTitle} />
        <Alert variant="warning">
          <AlertTitle>{RULES_SETTINGS_COPY.restrictedTitle}</AlertTitle>
          <AlertDescription>{RULES_SETTINGS_COPY.restrictedDescription}</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title={pageTitle} description={RULES_SETTINGS_COPY.pageSubtitle} />

      <Tabs variant="underline" value={activeTab} onValueChange={handleNavChange}>
        <TabsList aria-label={RULES_SETTINGS_COPY.navAriaLabel}>
          {getRulesSettingsNavGroups(visibleTabs)
            .flatMap((group) => group.items)
            .map(({ id, label, icon: Icon }) => (
              <TabsTrigger key={id} value={id}>
                <Icon aria-hidden="true" />
                {label}
              </TabsTrigger>
            ))}
        </TabsList>
        <TabsContent value={activeTab} className="space-y-4">
          {tabReadOnly ? <SettingsReadOnlyNotice /> : null}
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
        </TabsContent>
      </Tabs>
    </div>
  );
}
