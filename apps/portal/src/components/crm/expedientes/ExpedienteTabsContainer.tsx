'use client';

import { ReactNode, useState } from 'react';
import { CircleDashed } from 'lucide-react';
import { EmptyState, Tabs, TabsContent, TabsList, TabsTrigger } from '@iwana/ui';

export interface ExpedienteTab {
  id: string;
  label: string;
  icon?: ReactNode;
  content: ReactNode;
}

interface ExpedienteTabsContainerProps {
  tabs?: ExpedienteTab[];
  defaultTab?: string;
  onTabChange?: (tabId: string) => void | Promise<void>;
  loadingTabId?: string | null;
}

export function ExpedienteTabsContainer({
  tabs,
  defaultTab,
  onTabChange,
  loadingTabId,
}: ExpedienteTabsContainerProps) {
  const safeTabs = tabs ?? [];
  const [activeTab, setActiveTab] = useState<string | null>(defaultTab ?? safeTabs[0]?.id ?? null);

  const resolvedActiveTab =
    activeTab && safeTabs.some((tab) => tab.id === activeTab)
      ? activeTab
      : (safeTabs[0]?.id ?? null);

  if (safeTabs.length === 0) {
    return (
      <EmptyState
        variant="block"
        icon={<CircleDashed />}
        title="Sin secciones disponibles"
        message="Cuando la oportunidad tenga información asociada, aquí aparecerán las pestañas operativas."
      />
    );
  }

  return (
    <Tabs
      variant="underline"
      value={resolvedActiveTab ?? ''}
      onValueChange={(tabId) => {
        setActiveTab(tabId);
        void onTabChange?.(tabId);
      }}
    >
      <TabsList aria-label="Secciones de la oportunidad">
        {safeTabs.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id} aria-busy={loadingTabId === tab.id || undefined}>
            {tab.icon}
            {tab.label}
            {loadingTabId === tab.id ? (
              <span className="sr-only" role="status">
                Cargando {tab.label.toLocaleLowerCase('es-CO')}
              </span>
            ) : null}
          </TabsTrigger>
        ))}
      </TabsList>
      {safeTabs.map((tab) => (
        <TabsContent key={tab.id} value={tab.id} tabIndex={0} className="mt-6">
          {tab.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
