'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { AccessPermissionKey, type SettingsPriorityResponse } from '@iwana/shared';
import { Alert, AlertDescription, AlertTitle, Button, SkeletonBlock } from '@iwana/ui';
import type { SettingsSection } from '@/lib/api-client';
import { PageHeader } from '@/components/layout/PageHeader';
import { useAuth } from '@/components/auth/AuthProvider';
import { accessControlApi, ApiError, configurationApi } from '@/lib/api-client';
import { SETTINGS_HUB_COPY, getAccessModuleLabel } from './mod00-settings-labels';
import { MIGRATION_PAGE_PERMISSIONS, MIGRATION_SETTINGS_HREF } from './migration/migration-labels';
import { SettingsSectionGrid } from './SettingsSectionGrid';
import { SettingsSectionPanel } from './SettingsSectionPanel';
import { getSettingsPriorityPresentation, isSettingsPriorityOperable } from './settings-priority';

function mapRegistryError(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) {
    return SETTINGS_HUB_COPY.registryForbidden;
  }

  return SETTINGS_HUB_COPY.registryUnavailable;
}

function mapPermissionsError(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) {
    return SETTINGS_HUB_COPY.permissionsForbidden;
  }

  return SETTINGS_HUB_COPY.permissionsUnavailable;
}

function SettingsSkeleton() {
  return (
    <>
      <span
        role="status"
        aria-live="polite"
        aria-atomic="true"
        aria-label={SETTINGS_HUB_COPY.loadingSubtitle}
        className="sr-only"
      />
      <div className="space-y-6" aria-busy="true">
        <SkeletonBlock className="h-24" />
        <SkeletonBlock className="h-96" />
      </div>
    </>
  );
}

export function SettingsClient() {
  const { user, isLoading: authLoading } = useAuth();
  const [sections, setSections] = useState<SettingsSection[]>([]);
  const [effectivePermissions, setEffectivePermissions] = useState<AccessPermissionKey[]>([]);
  const [priority, setPriority] = useState<SettingsPriorityResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const actionablePriority =
    priority && isSettingsPriorityOperable(priority, sections, effectivePermissions)
      ? priority
      : null;
  const priorityCopy = actionablePriority?.item
    ? getSettingsPriorityPresentation(actionablePriority.item)
    : null;

  const loadSettings = useCallback(async () => {
    if (!user) {
      setError(SETTINGS_HUB_COPY.sessionUnavailable);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const [sectionsResult, permissionsResult] = await Promise.allSettled([
        configurationApi.settingsSections.list(),
        accessControlApi.getMyEffectivePermissions(),
      ]);

      if (sectionsResult.status !== 'fulfilled') {
        throw sectionsResult.reason;
      }

      if (permissionsResult.status !== 'fulfilled') {
        setError(mapPermissionsError(permissionsResult.reason));
        return;
      }

      const grantedPermissions = permissionsResult.value.effectivePermissions;
      // La prioridad solo se pide con `settings.priority.read`: sin él el API respondería 403.
      const priorityResult = grantedPermissions.includes(AccessPermissionKey.SETTINGS_PRIORITY_READ)
        ? await configurationApi.settingsPriority.get().then(
            (value) => value,
            () => null,
          )
        : null;

      setSections(sectionsResult.value);
      setEffectivePermissions(grantedPermissions);
      setPriority(priorityResult);
    } catch (loadError) {
      setError(mapRegistryError(loadError));
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (authLoading) {
      return;
    }

    void loadSettings();
  }, [authLoading, loadSettings]);

  if (authLoading || isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={SETTINGS_HUB_COPY.pageTitle}
          subtitle={SETTINGS_HUB_COPY.loadingSubtitle}
        />
        <SettingsSkeleton />
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={SETTINGS_HUB_COPY.pageTitle}
          subtitle={SETTINGS_HUB_COPY.errorSubtitle}
        />
        <Alert
          variant="error"
          live="polite"
          icon={<AlertTriangle />}
          action={
            <Button type="button" variant="secondary" onClick={() => void loadSettings()}>
              {SETTINGS_HUB_COPY.retryAction}
            </Button>
          }
        >
          <AlertTitle>Vista temporalmente no disponible</AlertTitle>
          <AlertDescription>
            {error ?? 'No se pudo cargar la configuración empresarial.'}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title={SETTINGS_HUB_COPY.pageTitle} subtitle={SETTINGS_HUB_COPY.pageSubtitle} />

      {actionablePriority && priorityCopy ? (
        <SettingsSectionPanel
          variant="soft"
          headingLevel={2}
          eyebrow={SETTINGS_HUB_COPY.priorityEyebrow}
          title={priorityCopy.title}
          description={priorityCopy.description}
        >
          <Button asChild={true}>
            <Link href={actionablePriority.item.targetPath}>{priorityCopy.actionLabel}</Link>
          </Button>
        </SettingsSectionPanel>
      ) : null}

      <SettingsSectionGrid sections={sections} effectivePermissions={effectivePermissions} />

      {effectivePermissions.includes(AccessPermissionKey.CRM_SUBSCRIBERS_TAGS_READ) ? (
        <SettingsSectionPanel
          headingLevel={2}
          title="Etiquetas de suscriptor"
          description="Crea etiquetas propias para marcar y filtrar a tus suscriptores."
        >
          <Button asChild={true} variant="secondary">
            <Link href="/dashboard/settings/subscriber-tags">Abrir etiquetas</Link>
          </Button>
        </SettingsSectionPanel>
      ) : null}

      {MIGRATION_PAGE_PERMISSIONS.some((key) => effectivePermissions.includes(key)) ? (
        <SettingsSectionPanel
          headingLevel={2}
          eyebrow={getAccessModuleLabel('migration')}
          title="Importaciones"
          description="Trae tus clientes desde UISP por lotes: simula, revisa el informe y promueve."
        >
          <Button asChild={true} variant="secondary">
            <Link href={MIGRATION_SETTINGS_HREF}>Abrir importaciones</Link>
          </Button>
        </SettingsSectionPanel>
      ) : null}
    </div>
  );
}
