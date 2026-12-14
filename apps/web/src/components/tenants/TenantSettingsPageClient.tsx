'use client';

import { Suspense, useEffect, useState } from 'react';
import { Panel } from '@iwana/ui';
import { PageHeader } from '@/components/layout/PageHeader';
import { tenantApi } from '@/lib/api-client';
import { TenantAdminAccess } from './TenantAdminAccess';
import { TenantSettingsForm } from './TenantSettingsForm';

interface TenantSettingsPageClientProps {
  tenantId: string;
}

export function TenantSettingsPageClient({ tenantId }: TenantSettingsPageClientProps) {
  const [tenantName, setTenantName] = useState<string>('');
  const [tenantStatus, setTenantStatus] = useState<string>('');
  const [tenantSlug, setTenantSlug] = useState<string>('');

  useEffect(() => {
    const loadTenantName = async () => {
      try {
        const tenant = await tenantApi.getOne(tenantId);
        setTenantName(tenant.name);
        setTenantStatus(tenant.status);
        setTenantSlug(tenant.slug);
      } catch {
        setTenantName('');
        setTenantStatus('');
        setTenantSlug('');
      }
    };

    void loadTenantName();
  }, [tenantId]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Configuración de empresa"
        subtitle={
          tenantName
            ? `Administra identidad, parámetros y seguridad base de ${tenantName}.`
            : 'Administra identidad, parámetros y seguridad base de la empresa.'
        }
      />

      <Panel title="Parámetros base">
        <Suspense
          fallback={
            <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Cargando configuración...
            </p>
          }
        >
          <div className="max-w-[1180px]">
            <TenantSettingsForm tenantId={tenantId} />
          </div>
        </Suspense>
      </Panel>

      {tenantStatus && (
        <TenantAdminAccess
          tenantId={tenantId}
          tenantSlug={tenantSlug}
          tenantName={tenantName}
          tenantStatus={tenantStatus}
        />
      )}
    </div>
  );
}
