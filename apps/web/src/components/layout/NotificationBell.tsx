'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Bell } from 'lucide-react';
import type { TenantStatusSummary } from '@iwana/shared';
import { tenantApi } from '@/lib/api-client';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { labelForTenantStatus, variantForTenantStatus } from '@/lib/tenant-status-label';
import {
  Button,
  cn,
  headerIconControlClassName,
  interactiveFocusClassName,
  Tooltip,
} from '@iwana/ui';

type AttentionTenant = TenantStatusSummary['attention'][number];

type NotificationTone = 'error' | 'warning' | 'info' | 'success';

interface OperationalNotification {
  id: string;
  href: string;
  title: string;
  detail: string;
  meta: string;
  tone: NotificationTone;
}

const VARIANT_TONE: Record<ReturnType<typeof variantForTenantStatus>, NotificationTone> = {
  success: 'success',
  warning: 'warning',
  error: 'error',
  neutral: 'info',
};

// info no tiene escala info-* en globals.css; se usa azul de marca (token DS existente).
const toneClasses: Record<NotificationTone, string> = {
  error: 'bg-error-500',
  warning: 'bg-amber-500',
  info: 'bg-iwana-primary',
  success: 'bg-success-500',
};

function formatUpdatedAt(value: string): string {
  const updatedAt = new Date(value);
  if (Number.isNaN(updatedAt.getTime())) {
    return 'Fecha no disponible';
  }

  return new Intl.DateTimeFormat('es-CO', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(updatedAt);
}

function toNotification(tenant: AttentionTenant): OperationalNotification {
  const statusLabel = labelForTenantStatus(tenant.status, { form: 'singular' });

  return {
    id: tenant.id,
    href: `/tenants/${tenant.id}/settings`,
    title: tenant.name,
    detail: statusLabel,
    meta: `${PLATFORM_UI_COPY.tenants.notificationsUpdated} ${formatUpdatedAt(tenant.updatedAt)}`,
    tone: VARIANT_TONE[variantForTenantStatus(tenant.status)],
  };
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<OperationalNotification[]>([]);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const [loadFailed, setLoadFailed] = useState(false);

  const loadNotifications = useCallback(async () => {
    try {
      // El servidor ya filtra, ordena por severidad y limita a 5 (TenantStatusSummary.attention).
      const summary = await tenantApi.summary();
      setNotifications(summary.attention.map(toNotification));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void loadNotifications();
    const intervalId = window.setInterval(() => void loadNotifications(), 60_000);
    return () => window.clearInterval(intervalId);
  }, [loadNotifications]);

  useEffect(() => {
    const onClickOutside = (event: MouseEvent) => {
      if (!open) {
        return;
      }

      if (
        dropdownRef.current?.contains(event.target as Node) ||
        triggerRef.current?.contains(event.target as Node)
      ) {
        return;
      }

      setOpen(false);
    };

    document.addEventListener('click', onClickOutside);
    return () => document.removeEventListener('click', onClickOutside);
  }, [open]);

  useEffect(() => {
    const onEsc = (event: KeyboardEvent) => {
      if (open && event.key === 'Escape') {
        setOpen(false);
        window.requestAnimationFrame(() => triggerRef.current?.focus());
      }
    };

    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [open]);

  const count = notifications.length;
  // Peor tono presente entre las notificaciones — define la señal de alerta de la campana.
  // Urgencia usa escalas semánticas warning/error; el lima queda reservado a avance/acción.
  const worstAlertTone = useMemo<'error' | 'warning' | null>(() => {
    if (notifications.some((notification) => notification.tone === 'error')) {
      return 'error';
    }
    if (notifications.some((notification) => notification.tone === 'warning')) {
      return 'warning';
    }
    return null;
  }, [notifications]);
  const iconTone =
    worstAlertTone === 'error'
      ? 'text-error-600 dark:text-error-400'
      : worstAlertTone === 'warning'
        ? 'text-amber-600 dark:text-amber-400'
        : '';

  return (
    <div className="relative">
      <Tooltip label={PLATFORM_UI_COPY.tenants.notificationsTitle} side="bottom">
        <button
          ref={triggerRef}
          type="button"
          aria-label={PLATFORM_UI_COPY.tenants.notificationsTitle}
          aria-haspopup="true"
          aria-expanded={open}
          aria-controls="notifications-menu"
          onClick={() => setOpen((current) => !current)}
          className={cn('relative', headerIconControlClassName, interactiveFocusClassName)}
        >
          {worstAlertTone && (
            <span
              className={cn(
                'absolute top-1 right-1 h-2 w-2 rounded-full',
                worstAlertTone === 'error' ? 'bg-error-500' : 'bg-amber-500',
              )}
            />
          )}
          <Bell className={cn('w-5 h-5', iconTone)} />
        </button>
      </Tooltip>

      <div
        id="notifications-menu"
        ref={dropdownRef}
        aria-label={PLATFORM_UI_COPY.tenants.notificationsTitle}
        className={cn(
          'absolute right-0 mt-3 w-80 rounded-xl border border-gray-200 bg-white shadow-iwana-lg dark:border-dark-border-2 dark:bg-dark-surface-3',
          open ? 'block' : 'hidden',
        )}
      >
        <div className="border-b border-gray-100 px-4 py-3 dark:border-dark-border-2">
          <p className="text-sm font-semibold text-gray-800 dark:text-white">
            {PLATFORM_UI_COPY.tenants.notificationsTitle}
          </p>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {PLATFORM_UI_COPY.tenants.notificationsSubtitle}
          </p>
        </div>

        {loadFailed ? (
          <div role="alert" className="px-4 py-3">
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {PLATFORM_UI_COPY.tenants.notificationsError}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="mt-3"
              onClick={() => void loadNotifications()}
            >
              {PLATFORM_UI_COPY.dashboard.retry}
            </Button>
          </div>
        ) : (
          <ul className="max-h-72 overflow-auto py-2">
            {count === 0 ? (
              <li className="px-4 py-3 text-sm text-gray-500 dark:text-gray-400">
                {PLATFORM_UI_COPY.tenants.notificationsEmpty}
              </li>
            ) : (
              notifications.map((notification) => (
                <li key={notification.id} className="px-4 py-2">
                  <Link
                    href={notification.href}
                    className={cn(
                      'flex gap-3 rounded-lg px-3 py-2 hover:bg-gray-100 dark:hover:bg-dark-surface-4',
                      interactiveFocusClassName,
                    )}
                    onClick={() => setOpen(false)}
                  >
                    <span
                      className={cn(
                        'mt-1 h-2 w-2 shrink-0 rounded-full',
                        toneClasses[notification.tone],
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-gray-800 dark:text-white">
                        {notification.title}
                      </span>
                      <span className="block truncate text-xs text-gray-500 dark:text-gray-400">
                        {notification.detail}
                      </span>
                      <span className="mt-1 block text-xs font-mono tabular-nums text-gray-400 dark:text-gray-400">
                        {notification.meta}
                      </span>
                    </span>
                  </Link>
                </li>
              ))
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
