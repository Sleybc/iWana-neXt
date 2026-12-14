'use client';

import Link from 'next/link';
import {
  Blocks,
  Building2,
  CalendarDays,
  Clock3,
  CreditCard,
  Lock,
  Package,
  Palette,
  Scale,
  ShieldCheck,
  Wrench,
  Waypoints,
  Briefcase,
} from 'lucide-react';
import { Badge, Card, CardContent, EmptyState, ListRow, SectionHeader } from '@iwana/ui';
import { AccessPermissionKey, SettingsSectionKey, SettingsSectionStatus } from '@iwana/shared';
import { type SettingsSection } from '@/lib/api-client';
import { SETTINGS_HUB_COPY, SETTINGS_HUB_SECTION_COPY } from './mod00-settings-labels';
import { SettingsSectionPanel } from './SettingsSectionPanel';
import { SettingsUnavailableState } from './SettingsUnavailableState';
import { hasAllSettingsSectionPermissions } from './settings-priority';

interface SettingsSectionGridProps {
  sections: SettingsSection[];
  effectivePermissions: AccessPermissionKey[];
}

interface SettingsSectionPresentation {
  section: SettingsSection;
  title: string;
  description: string;
  actionLabel: string;
}

const iconMap: Partial<Record<SettingsSectionKey, typeof Building2>> = {
  [SettingsSectionKey.ORGANIZATION]: Building2,
  [SettingsSectionKey.ACCESS]: ShieldCheck,
  [SettingsSectionKey.BRANDING]: Palette,
  [SettingsSectionKey.FIELD_OPERATIONS]: Wrench,
  [SettingsSectionKey.CALENDAR]: CalendarDays,
  [SettingsSectionKey.RULES]: Scale,
  [SettingsSectionKey.COMMERCIAL]: Briefcase,
  [SettingsSectionKey.BILLING]: CreditCard,
  [SettingsSectionKey.INVENTORY]: Package,
  [SettingsSectionKey.INTEGRATIONS]: Waypoints,
};

const statusLabelMap = {
  [SettingsSectionStatus.AVAILABLE]: 'Disponible',
  [SettingsSectionStatus.COMING_SOON]: 'Próximamente',
  [SettingsSectionStatus.NOT_CONFIGURED]: 'No configurado',
} satisfies Record<SettingsSectionStatus, string>;

const statusVariantMap = {
  [SettingsSectionStatus.AVAILABLE]: 'success',
  [SettingsSectionStatus.COMING_SOON]: 'warning',
  [SettingsSectionStatus.NOT_CONFIGURED]: 'neutral',
} satisfies Record<SettingsSectionStatus, 'success' | 'warning' | 'neutral'>;

function resolveSectionPresentation(section: SettingsSection): SettingsSectionPresentation {
  const override = SETTINGS_HUB_SECTION_COPY[section.key];

  return {
    section,
    title: override?.title ?? section.label,
    description: override?.description ?? section.description,
    actionLabel: override?.actionLabel ?? SETTINGS_HUB_COPY.openSectionAction,
  };
}

function sortSectionPresentations(sections: SettingsSectionPresentation[]) {
  const order: Record<SettingsSectionKey, number> = {
    [SettingsSectionKey.ORGANIZATION]: 0,
    [SettingsSectionKey.ACCESS]: 1,
    [SettingsSectionKey.CALENDAR]: 2,
    [SettingsSectionKey.RULES]: 3,
    [SettingsSectionKey.BRANDING]: 4,
    [SettingsSectionKey.FIELD_OPERATIONS]: 5,
    [SettingsSectionKey.COMMERCIAL]: 6,
    [SettingsSectionKey.BILLING]: 7,
    [SettingsSectionKey.INVENTORY]: 8,
    [SettingsSectionKey.INTEGRATIONS]: 9,
  };

  return [...sections].sort((left, right) => order[left.section.key] - order[right.section.key]);
}

export function SettingsSectionGrid({ sections, effectivePermissions }: SettingsSectionGridProps) {
  const presentations = sortSectionPresentations(sections.map(resolveSectionPresentation));
  const mainSections = presentations.filter(
    ({ section }) => section.status === SettingsSectionStatus.AVAILABLE && Boolean(section.route),
  );
  const futureSections = presentations.filter(
    ({ section }) => section.status !== SettingsSectionStatus.AVAILABLE || !section.route,
  );

  return (
    <SettingsSectionPanel
      eyebrow={SETTINGS_HUB_COPY.panelEyebrow}
      title={SETTINGS_HUB_COPY.panelTitle}
      description={SETTINGS_HUB_COPY.panelDescription}
      headingLevel={2}
    >
      <div className="grid gap-4 md:grid-cols-2 xl:items-start">
        {mainSections.map((presentation) => {
          const { section, title, description, actionLabel } = presentation;
          const Icon = iconMap[section.key] ?? Blocks;
          const isOperable = hasAllSettingsSectionPermissions(section, effectivePermissions);
          const route = section.route;

          if (!route) {
            return null;
          }

          if (!isOperable) {
            return (
              <Card key={section.key} variant="soft">
                <CardContent className="flex items-start justify-between gap-4">
                  <div className="space-y-3">
                    <Badge variant="warning">Acceso restringido</Badge>
                    <div>
                      <p className="text-base font-semibold text-iwana-primary dark:text-white/90">
                        {title}
                      </p>
                      <p className="mt-1 text-sm leading-6 text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        {description}
                      </p>
                    </div>
                    <p className="text-sm leading-6 text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      {SETTINGS_HUB_COPY.restrictedMessage}
                    </p>
                  </div>
                  <Lock
                    className="size-5 shrink-0 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                    aria-hidden={true}
                  />
                </CardContent>
              </Card>
            );
          }

          return (
            <Card key={section.key}>
              <ListRow asChild={true}>
                <Link href={route}>
                  <span className="flex items-start justify-between gap-4">
                    <span className="space-y-3">
                      <Badge variant={statusVariantMap[section.status]}>
                        {statusLabelMap[section.status]}
                      </Badge>
                      <span className="block">
                        <span className="block text-base font-semibold text-iwana-primary dark:text-white/90">
                          {title}
                        </span>
                        <span className="mt-1 block text-sm leading-6 text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {description}
                        </span>
                      </span>
                      <span className="block text-sm font-medium text-iwana-secondary-700 dark:text-iwana-secondary-400">
                        {actionLabel}
                      </span>
                    </span>
                    <Icon
                      className="size-5 shrink-0 text-iwana-primary dark:text-iwana-primary-300"
                      aria-hidden={true}
                    />
                  </span>
                </Link>
              </ListRow>
            </Card>
          );
        })}
      </div>

      {futureSections.length > 0 ? (
        <div className="mt-6 space-y-3">
          <SectionHeader
            icon={Clock3}
            eyebrow={SETTINGS_HUB_COPY.futureEyebrow}
            title={SETTINGS_HUB_COPY.futureTitle}
            description={SETTINGS_HUB_COPY.futureDescription}
            headingLevel={3}
            size="sm"
          />
          <div className="grid gap-3 md:grid-cols-2">
            {futureSections.map(({ section, title, description }) => (
              <SettingsUnavailableState
                key={section.key}
                title={title}
                description={description}
                status={
                  section.status === SettingsSectionStatus.AVAILABLE && !section.route
                    ? SettingsSectionStatus.NOT_CONFIGURED
                    : section.status
                }
              />
            ))}
          </div>
        </div>
      ) : null}

      {sections.length === 0 ? (
        <EmptyState
          variant="embedded"
          title={SETTINGS_HUB_COPY.emptyTitle}
          message={SETTINGS_HUB_COPY.emptyDescription}
          icon={<Blocks />}
        />
      ) : null}
    </SettingsSectionPanel>
  );
}
