'use client';

import Link from 'next/link';
import { Badge, EntityHeader } from '@iwana/ui';
import type { ReactNode } from 'react';
import { PrivacyAnonymizedBadge } from '@/components/privacy/PrivacyAnonymizedBadge';
import { privacyDisplayValue } from '@/components/privacy/privacy-display';
import { getStatusMeta } from './expediente-ui';
import { ExpedienteStatus } from '@/lib/api-client';

interface ExpedienteHeaderProps {
  fullName: string;
  privacyRestricted?: boolean;
  anonymizedAt?: string | null;
  anonymizedRequestId?: string | null;
  canReadPrivacy?: boolean;
  status: ExpedienteStatus;
  createdAt?: string;
  createdBy?: string | null;
  actions?: ReactNode;
}

export function ExpedienteHeader({
  fullName,
  privacyRestricted = false,
  anonymizedAt,
  anonymizedRequestId,
  canReadPrivacy = false,
  status,
  createdAt,
  createdBy,
  actions,
}: ExpedienteHeaderProps) {
  const statusMeta = getStatusMeta(status);

  const displayName = privacyDisplayValue(anonymizedAt ? null : fullName, {
    privacyRestricted,
    anonymizedAt,
  });

  return (
    <EntityHeader
      name={displayName}
      linkComponent={Link}
      breadcrumbs={[
        { label: 'Oportunidades', href: '/dashboard/crm/expedientes' },
        { label: displayName },
      ]}
      status={
        <>
          <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
          <PrivacyAnonymizedBadge
            anonymizedAt={anonymizedAt}
            anonymizedRequestId={anonymizedRequestId}
            canReadPrivacy={canReadPrivacy}
          />
        </>
      }
      meta={
        !privacyRestricted && createdAt ? (
          <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Creada el {new Date(createdAt).toLocaleDateString('es-CO', { dateStyle: 'medium' })}
            {createdBy ? ` por ${createdBy}` : ''}
          </span>
        ) : undefined
      }
      actions={actions}
    />
  );
}
