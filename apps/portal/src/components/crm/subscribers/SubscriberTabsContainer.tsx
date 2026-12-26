'use client';

import { ReactNode, useEffect, useRef, useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@iwana/ui';

export interface SubscriberTab {
  id: string;
  label: string;
  content: ReactNode;
  /** Borrador sin guardar dentro de la pestaña: punto de aviso (token warning, como la consola) y texto para lectores de pantalla. */
  pending?: boolean;
}

interface SubscriberTabsContainerProps {
  tabs: SubscriberTab[];
  defaultTab?: string;
  activeTab?: string;
  onActiveTabChange?: (tabId: string) => void;
}

export function SubscriberTabsContainer({
  tabs,
  defaultTab,
  activeTab: controlledActiveTab,
  onActiveTabChange,
}: SubscriberTabsContainerProps) {
  const [uncontrolledActiveTab, setUncontrolledActiveTab] = useState(
    defaultTab ?? tabs[0]?.id ?? '',
  );
  const activeTab = controlledActiveTab ?? uncontrolledActiveTab;
  const currentTab = tabs.find((tab) => tab.id === activeTab) ?? tabs[0];
  const [visitedTabs, setVisitedTabs] = useState<string[]>([]);
  const panelRefs = useRef(new Map<string, HTMLDivElement>());

  const currentTabId = currentTab?.id;
  const previousTabId = useRef(currentTabId);
  const focusedPanelId = useRef<string | undefined>(undefined);
  // Se escucha en `document`: el foco también sale del panel hacia el encabezado, fuera de `Tabs`.
  useEffect(() => {
    function trackFocus(event: FocusEvent) {
      focusedPanelId.current = [...panelRefs.current].find(([, panel]) =>
        panel.contains(event.target as Node),
      )?.[0];
    }
    document.addEventListener('focusin', trackFocus);
    return () => document.removeEventListener('focusin', trackFocus);
  }, []);
  useEffect(() => {
    // Una acción dentro del panel no debe dejar el foco en contenido que acaba de ocultarse.
    if (
      currentTabId &&
      previousTabId.current !== currentTabId &&
      focusedPanelId.current === previousTabId.current
    ) {
      panelRefs.current.get(currentTabId)?.focus();
    }
    previousTabId.current = currentTabId;
  }, [currentTabId]);
  // Conserva los paneles visitados y sus borradores también al navegar desde una acción del encabezado.
  useEffect(() => {
    if (currentTabId) {
      setVisitedTabs((visited) =>
        visited.includes(currentTabId) ? visited : [...visited, currentTabId],
      );
    }
  }, [currentTabId]);

  function selectTab(tabId: string) {
    if (controlledActiveTab === undefined) setUncontrolledActiveTab(tabId);
    onActiveTabChange?.(tabId);
  }

  return (
    <Tabs
      variant="underline"
      value={currentTabId ?? ''}
      onValueChange={selectTab}
      className="min-w-0 space-y-4"
    >
      <TabsList aria-label="Secciones del suscriptor">
        {tabs.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id}>
            {tab.label}
            {tab.pending ? (
              <>
                <span
                  aria-hidden="true"
                  className="ml-1.5 inline-block size-2 rounded-full bg-warning-600 dark:bg-warning-400"
                />
                <span className="sr-only"> (cambios sin guardar)</span>
              </>
            ) : null}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((tab) =>
        currentTab?.id === tab.id || visitedTabs.includes(tab.id) ? (
          <TabsContent
            key={tab.id}
            value={tab.id}
            forceMount
            tabIndex={-1}
            className="mt-0"
            ref={(node) => {
              if (node) panelRefs.current.set(tab.id, node);
              else panelRefs.current.delete(tab.id);
            }}
          >
            {tab.content}
          </TabsContent>
        ) : null,
      )}
    </Tabs>
  );
}
