'use client';

import { useCallback, useEffect, useState } from 'react';
import { PlatformRole, type TenantUsageGrantableRole } from '@iwana/shared';
import { Button, ErrorState, Panel, SkeletonBlock, Switch } from '@iwana/ui';
import { useAuth } from '@/components/auth/AuthProvider';
import { tenantApi } from '@/lib/api-client';
import Link from 'next/link';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { useRetryFocus } from '@/lib/use-retry-focus';

const copy = PLATFORM_UI_COPY.settings.team;
const SUPPORT: TenantUsageGrantableRole = PlatformRole.IWANA_SUPPORT;

type LoadState = 'loading' | 'error' | 'ready';

/**
 * Pestaña «Equipo» de `/settings` (ADR-114 v1.3 §9): si Soporte iWana ve «Uso por empresa».
 * El valor y el permiso de escritura los decide el API; aquí solo se deshabilita el control
 * para quien no es administrador, como guía visual.
 */
export function TeamVisibilitySettings() {
  const { user } = useAuth();
  const canEdit = user?.role === PlatformRole.SYSTEM_ADMIN;
  const [state, setState] = useState<LoadState>('loading');
  const [granted, setGranted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const load = useCallback(() => {
    setState('loading');
    tenantApi.usageVisibility().then(
      (value) => {
        setGranted(value.grantedRoles.includes(SUPPORT));
        setState('ready');
      },
      () => setState('error'),
    );
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const retryFocus = useRetryFocus<HTMLHeadingElement, HTMLDivElement>(
    state === 'loading',
    state === 'error',
  );

  const onToggle = async (next: boolean) => {
    const previous = granted;
    setGranted(next);
    setSaving(true);
    setMessage(null);
    try {
      const saved = await tenantApi.updateUsageVisibility({ grantedRoles: next ? [SUPPORT] : [] });
      const on = saved.grantedRoles.includes(SUPPORT);
      setGranted(on);
      setMessage({ tone: 'ok', text: on ? copy.savedOn : copy.savedOff });
    } catch {
      setGranted(previous);
      setMessage({ tone: 'error', text: copy.errorSave });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel title={copy.title} titleRef={retryFocus.resultsRef}>
      <Button size="lg" asChild variant="link">
        <Link href="/platform-users">{PLATFORM_UI_COPY.navigation.users}</Link>
      </Button>
      {state === 'loading' ? (
        <div role="status" aria-busy="true" aria-label={copy.loading} className="mt-4 space-y-2">
          <SkeletonBlock className="h-4 w-2/3 rounded" />
          <SkeletonBlock className="h-12 w-full rounded-xl" />
        </div>
      ) : state === 'error' ? (
        <div
          ref={retryFocus.errorRef}
          tabIndex={-1}
          className="mt-4 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <ErrorState
            message={copy.errorLoad}
            onRetry={retryFocus.track(load)}
            retryLabel={copy.retry}
          />
        </div>
      ) : (
        <div className="mt-4 flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <p
              id="equipo-visibilidad-etiqueta"
              className="text-sm font-medium text-iwana-primary dark:text-white/90"
            >
              {copy.usageLabel}
            </p>
            <p
              id="equipo-visibilidad-ayuda"
              className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400"
            >
              {copy.usageHelp}
            </p>
            <p
              id="equipo-visibilidad-estado"
              aria-live="polite"
              className={
                message?.tone === 'error'
                  ? 'text-sm text-error-700 dark:text-error-400'
                  : 'text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400'
              }
            >
              {saving ? copy.saving : !canEdit ? copy.readOnly : (message?.text ?? '')}
            </p>
          </div>
          <Switch
            checked={granted}
            busy={saving}
            disabled={!canEdit}
            aria-labelledby="equipo-visibilidad-etiqueta"
            aria-describedby="equipo-visibilidad-ayuda equipo-visibilidad-estado"
            onCheckedChange={(next) => void onToggle(next)}
          />
        </div>
      )}
    </Panel>
  );
}
