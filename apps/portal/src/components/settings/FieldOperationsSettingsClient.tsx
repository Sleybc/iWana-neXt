'use client';

import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { AccessPermissionKey } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  Panel,
  SkeletonBlock,
  PageHeader,
} from '@iwana/ui';
import { useAuth } from '@/components/auth/AuthProvider';
import { usePermissions } from '@/components/access-control/permissions-context';
import { FIELD_OPERATIONS_SETTINGS_COPY } from './mod00-settings-labels';

function FieldOperationsSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <SkeletonBlock className="h-24" />
      <SkeletonBlock className="h-72" />
      <SkeletonBlock className="h-72" />
    </div>
  );
}

export function FieldOperationsSettingsClient() {
  const { user, isLoading } = useAuth();
  const { hasPermission } = usePermissions();

  if (isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={FIELD_OPERATIONS_SETTINGS_COPY.pageTitle}
          description={FIELD_OPERATIONS_SETTINGS_COPY.loadingSubtitle}
        />
        <FieldOperationsSkeleton />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={FIELD_OPERATIONS_SETTINGS_COPY.pageTitle}
          description={FIELD_OPERATIONS_SETTINGS_COPY.authRequiredSubtitle}
        />
        <Alert variant="error" icon={<AlertTriangle />}>
          <AlertTitle as="p">Vista temporalmente no disponible</AlertTitle>
          <AlertDescription>
            {FIELD_OPERATIONS_SETTINGS_COPY.authRequiredDescription}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  // Los horarios y cierres se editan con `organization.hours.manage`, igual que en el Calendario.
  const canEdit = hasPermission(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE);

  return (
    <div className="space-y-6">
      <PageHeader
        title={FIELD_OPERATIONS_SETTINGS_COPY.pageTitle}
        description={FIELD_OPERATIONS_SETTINGS_COPY.pageSubtitle}
      />
      <Panel
        title={FIELD_OPERATIONS_SETTINGS_COPY.panelTitle}
        description={FIELD_OPERATIONS_SETTINGS_COPY.panelDescription}
      >
        <Card
          variant="soft"
          density="compact"
          className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {canEdit
                ? FIELD_OPERATIONS_SETTINGS_COPY.canEditHint
                : FIELD_OPERATIONS_SETTINGS_COPY.readOnlyHint}
            </p>
            <p className="mt-0.5 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
              {FIELD_OPERATIONS_SETTINGS_COPY.helperText}
            </p>
          </div>
          <Button
            asChild
            variant="secondary"
            className="max-w-full sm:shrink-0 max-sm:h-auto max-sm:whitespace-normal max-sm:py-2 max-sm:text-left"
          >
            <Link href="/dashboard/settings/calendar">Ir a Calendario operativo y jornadas →</Link>
          </Button>
        </Card>
      </Panel>
    </div>
  );
}
