'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { AccessPermissionKey } from '@iwana/shared';
import { Alert, AlertDescription, AlertTitle, SkeletonBlock, PageHeader } from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useAuth } from '@/components/auth/AuthProvider';
import { useSessionUser } from '@/components/auth/use-session-user';
import { ApiError, tenantSelfApi, type TenantSelf } from '@/lib/api-client';
import { BRANDING_HEADING_ID, BrandingForm } from './BrandingForm';
import { BRANDING_SETTINGS_COPY } from './mod00-settings-labels';

function mapBrandingError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return BRANDING_SETTINGS_COPY.authExpired;
    if (error.status === 403) return BRANDING_SETTINGS_COPY.forbidden;
    return error.message;
  }

  return BRANDING_SETTINGS_COPY.loadError;
}

export function BrandingSettingsClient() {
  const { user, isLoading: authLoading } = useAuth();
  const { hasPermission } = usePermissions();
  const [profile, setProfile] = useState<TenantSelf | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const sessionUser = useSessionUser(user, error !== null);

  const loadProfile = useCallback(async () => {
    if (!sessionUser) {
      setIsLoading(false);
      setError(BRANDING_SETTINGS_COPY.sessionUnavailable);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      setProfile(await tenantSelfApi.getProfile());
    } catch (loadError) {
      setError(mapBrandingError(loadError));
    } finally {
      setIsLoading(false);
    }
  }, [sessionUser]);

  useEffect(() => {
    if (authLoading) {
      return;
    }

    void loadProfile();
  }, [authLoading, loadProfile]);

  if (authLoading || isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={BRANDING_SETTINGS_COPY.pageTitle}
          description={BRANDING_SETTINGS_COPY.loadingSubtitle}
        />
        <SkeletonBlock className="h-96" />
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={BRANDING_SETTINGS_COPY.pageTitle}
          description={BRANDING_SETTINGS_COPY.errorSubtitle}
        />
        <Alert variant="error" icon={<AlertTriangle />}>
          <AlertTitle>Vista temporalmente no disponible</AlertTitle>
          <AlertDescription>{error ?? 'No se pudo cargar la identidad visual.'}</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={BRANDING_SETTINGS_COPY.pageTitle}
        description={BRANDING_SETTINGS_COPY.pageSubtitle}
        headingId={BRANDING_HEADING_ID}
      />
      <BrandingForm
        profile={profile}
        canEdit={hasPermission(AccessPermissionKey.TENANT_BRANDING_MANAGE)}
        onUpdated={setProfile}
      />
    </div>
  );
}
