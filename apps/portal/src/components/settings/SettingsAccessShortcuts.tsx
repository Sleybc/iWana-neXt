'use client';

import Link from 'next/link';
import { Building2, ShieldCheck, Wrench } from 'lucide-react';
import { Badge, Button, Card, CardContent, Panel } from '@iwana/ui';
import { SETTINGS_ACCESS_SHORTCUTS_COPY } from './mod00-settings-labels';

interface SettingsAccessShortcutsProps {
  canEdit: boolean;
}

const cards = [
  {
    href: '/dashboard/settings/organization',
    title: SETTINGS_ACCESS_SHORTCUTS_COPY.cards.organization.title,
    description: SETTINGS_ACCESS_SHORTCUTS_COPY.cards.organization.description,
    icon: Building2,
  },
  {
    href: '/dashboard/settings/access',
    title: SETTINGS_ACCESS_SHORTCUTS_COPY.cards.access.title,
    description: SETTINGS_ACCESS_SHORTCUTS_COPY.cards.access.description,
    icon: ShieldCheck,
  },
  {
    href: '/dashboard/settings/field-operations',
    title: SETTINGS_ACCESS_SHORTCUTS_COPY.cards.fieldOperations.title,
    description: SETTINGS_ACCESS_SHORTCUTS_COPY.cards.fieldOperations.description,
    icon: Wrench,
  },
];

export function SettingsAccessShortcuts({ canEdit }: SettingsAccessShortcutsProps) {
  return (
    <Panel
      title={SETTINGS_ACCESS_SHORTCUTS_COPY.title}
      description={SETTINGS_ACCESS_SHORTCUTS_COPY.description}
    >
      <div className="grid gap-4 xl:grid-cols-3">
        {cards.map((card) => {
          const Icon = card.icon;

          return (
            <Card key={card.href} variant="soft" density="compact">
              <CardContent className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <Badge variant="primary">
                    {canEdit
                      ? SETTINGS_ACCESS_SHORTCUTS_COPY.administrationBadge
                      : SETTINGS_ACCESS_SHORTCUTS_COPY.readOnlyBadge}
                  </Badge>
                  <Icon
                    className="size-5 text-iwana-primary dark:text-iwana-primary-300"
                    aria-hidden={true}
                  />
                </div>
                <Button asChild={true} variant="link">
                  <Link href={card.href}>{card.title}</Link>
                </Button>
                <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {card.description}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </Panel>
  );
}
