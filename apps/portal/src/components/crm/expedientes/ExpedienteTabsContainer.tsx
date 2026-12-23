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
  /** Pestaña controlada desde fuera (enlaces a una sección de «Gestión»). */
  value?: string;
  onTabChange?: (tabId: string) => void | Promise<void>;
  loadingTabId?: string | null;
  /** Reparte la lista y los paneles, p. ej. con la lista a todo el ancho de la ficha. */
  frame?: (list: ReactNode, panels: ReactNode) => ReactNode;
}

export function ExpedienteTabsContainer({
  tabs,
  defaultTab,
  value,
  onTabChange,
  loadingTabId,
  frame,
}: ExpedienteTabsContainerProps) {
  const safeTabs = tabs ?? [];
  const [activeTab, setActiveTab] = useState<string | null>(defaultTab ?? safeTabs[0]?.id ?? null);

  const requestedTab = value ?? activeTab;
  const resolvedActiveTab =
    requestedTab && safeTabs.some((tab) => tab.id === requestedTab)
      ? requestedTab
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

  const list = (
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
  );
  const panels = safeTabs.map((tab) => (
    <TabsContent key={tab.id} value={tab.id} tabIndex={0} className={frame ? 'mt-0' : 'mt-4'}>
      {tab.content}
    </TabsContent>
  ));

  return (
    <Tabs
      variant="underline"
      value={resolvedActiveTab ?? ''}
      onValueChange={(tabId) => {
        setActiveTab(tabId);
        void onTabChange?.(tabId);
      }}
    >
      {frame ? (
        frame(list, panels)
      ) : (
        <>
          {list}
          {panels}
        </>
      )}
    </Tabs>
  );
}
