'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { AccessPermissionKey } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  PageHeader,
  SkeletonBlock,
  StatusPage,
} from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useAuth } from '@/components/auth/AuthProvider';
import { SETTINGS_HUB_COPY } from './mod00-settings-labels';
import { SETTINGS_HOME_COPY } from './settings-home-copy';
import {
  getVisibleSettingsAreas,
  SETTINGS_ENTRY_PERMISSION,
  type SettingsArea,
} from './settings-map';
import { getPendingSettings } from './settings-priority';
import { recallHomeView, rememberHomeView } from './settings-cache';
import { useArrivalFocus } from './use-arrival-focus';
import { SettingsAreaCard } from './SettingsAreaCard';
import { SettingsIndexRow } from './SettingsIndexRow';
import { SettingsPendingPanel } from './SettingsPendingPanel';
import { SettingsSearch } from './SettingsSearch';
import { useSettingsPriority, useSettingsValues } from './use-settings-home-data';

interface SettingsHomeProps {
  /** Empresa y persona de la sesión: dueña de lo guardado en caché. */
  owner: string;
  areas: SettingsArea[];
  canReadPriority: boolean;
}

function SettingsHome({ owner, areas, canReadPriority }: SettingsHomeProps) {
  const valueOf = useSettingsValues(owner, areas);
  const pending = getPendingSettings(useSettingsPriority(owner, canReadPriority), areas);
  const containerRef = useRef<HTMLDivElement>(null);

  useArrivalFocus(containerRef, 'inicio', '');
  useEffect(() => {
    const { scrollY } = recallHomeView(owner);
    if (scrollY) window.scrollTo(0, scrollY);
  }, [owner]);

  return (
    <div
      ref={containerRef}
      className="space-y-6"
      onClickCapture={() => rememberHomeView(owner, { scrollY: window.scrollY })}
    >
      <PageHeader title={SETTINGS_HOME_COPY.title} description={SETTINGS_HOME_COPY.subtitle} />
      <SettingsSearch
        areas={areas}
        valueOf={valueOf}
        initialQuery={recallHomeView(owner).query}
        onQueryChange={(query) => rememberHomeView(owner, { query })}
      >
        <SettingsPendingPanel pending={pending} />
        {/* Dos columnas desde 700 px; una mientras el menú lateral estrecha el contenido. */}
        <div className="gap-4 min-[43.75rem]:columns-2 lg:columns-1 xl:columns-2">
          {areas.map((area) => (
            <SettingsAreaCard
              key={area.id}
              label={area.label}
              pendingCount={pending.filter((entry) => entry.areaId === area.id).length}
            >
              <ul className="divide-y divide-line-subtle">
                {area.items.map((row) => (
                  <li key={row.id}>
                    <SettingsIndexRow
                      href={row.href}
                      label={row.label}
                      description={row.description}
                      value={valueOf(row)}
                    />
                  </li>
                ))}
              </ul>
            </SettingsAreaCard>
          ))}
        </div>
      </SettingsSearch>
    </div>
  );
}

export function SettingsClient() {
  const { user } = useAuth();
  const { status, effectivePermissions, hasPermission, retry } = usePermissions();

  if (!user || status === 'loading') {
    return (
      <div className="space-y-6">
        <PageHeader title={SETTINGS_HOME_COPY.title} description={SETTINGS_HOME_COPY.subtitle} />
        <p role="status" className="sr-only">
          {SETTINGS_HUB_COPY.loadingSubtitle}
        </p>
        <div className="space-y-6" aria-busy="true">
          <SkeletonBlock className="h-11 max-w-xl" />
          <SkeletonBlock className="h-96" />
        </div>
      </div>
    );
  }

  // Sin ningún permiso confirmado no se puede decidir qué pintar: se ofrece reintentar.
  if (status === 'degraded' && effectivePermissions.size === 0) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={SETTINGS_HOME_COPY.title}
          description={SETTINGS_HUB_COPY.errorSubtitle}
        />
        <Alert
          variant="error"
          live="polite"
          icon={<AlertTriangle />}
          action={
            <Button type="button" variant="secondary" onClick={retry}>
              {SETTINGS_HUB_COPY.retryAction}
            </Button>
          }
        >
          <AlertTitle>No pudimos cargar esta vista</AlertTitle>
          <AlertDescription>{SETTINGS_HUB_COPY.permissionsUnavailable}</AlertDescription>
        </Alert>
      </div>
    );
  }

  const areas = hasPermission(SETTINGS_ENTRY_PERMISSION)
    ? getVisibleSettingsAreas(hasPermission)
    : [];

  if (areas.length === 0) {
    return <StatusPage kind="forbidden" homeHref="/dashboard" linkComponent={Link} />;
  }

  const owner = `${user.tenantId ?? ''}:${user.id}`;

  return (
    <SettingsHome
      key={owner}
      owner={owner}
      areas={areas}
      canReadPriority={hasPermission(AccessPermissionKey.SETTINGS_PRIORITY_READ)}
    />
  );
}
