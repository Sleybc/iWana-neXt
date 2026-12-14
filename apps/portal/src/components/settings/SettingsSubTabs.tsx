'use client';

import { Tabs, TabsList, TabsTrigger } from '@iwana/ui';

interface SubTabItem<T extends string = string> {
  id: T;
  label: string;
}

interface SettingsSubTabsProps<T extends string = string> {
  items: readonly SubTabItem<T>[];
  activeTab: T;
  onChange: (id: T) => void;
}

export function SettingsSubTabs<T extends string>({
  items,
  activeTab,
  onChange,
}: SettingsSubTabsProps<T>) {
  return (
    <Tabs
      variant="underline"
      value={activeTab}
      onValueChange={(id) => {
        const item = items.find((candidate) => candidate.id === id);
        if (item) onChange(item.id);
      }}
    >
      <TabsList aria-label="Secciones de marca">
        {items.map((item) => (
          <TabsTrigger key={item.id} value={item.id}>
            {item.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
