'use client';

import Link from 'next/link';
import { Badge, EntityHeader, ProgressMeter } from '@iwana/ui';
import type { ReactNode } from 'react';
import { CalendarPlus, Radio, User } from 'lucide-react';
import { PrivacyAnonymizedBadge } from '@/components/privacy/PrivacyAnonymizedBadge';
import { privacyDisplayValue } from '@/components/privacy/privacy-display';
import { getStatusMeta } from './expediente-ui';
import { ExpedienteStatus } from '@/lib/api-client';

function MetaItem({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="flex items-center gap-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
      {icon}
      {children}
    </span>
  );
}

interface DimensionProgress {
  label: string;
  value: number;
}

interface ExpedienteHeaderProps {
  fullName: string;
  privacyRestricted?: boolean;
  anonymizedAt?: string | null;
  anonymizedRequestId?: string | null;
  canReadPrivacy?: boolean;
  status: ExpedienteStatus;
  overallProgress: number;
  subtitle?: string;
  dimensions?: DimensionProgress[];
  /** Metadata operativa permanente */
  createdAt?: string;
  createdBy?: string | null;
  acquisitionChannel?: string | null;
}

export function ExpedienteHeader({
  fullName,
  privacyRestricted = false,
  anonymizedAt,
  anonymizedRequestId,
  canReadPrivacy = false,
  status,
  overallProgress,
  subtitle,
  dimensions,
  createdAt,
  createdBy,
  acquisitionChannel,
}: ExpedienteHeaderProps) {
  const statusMeta = getStatusMeta(status);

  const displayName = privacyDisplayValue(anonymizedAt ? null : fullName, {
    privacyRestricted,
    anonymizedAt,
  });
  const showMeta = !privacyRestricted && (createdAt || createdBy || acquisitionChannel);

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
      subtitle={!privacyRestricted && subtitle ? subtitle : undefined}
      meta={
        showMeta || !privacyRestricted ? (
          <>
            {showMeta && createdAt && (
              <MetaItem icon={<CalendarPlus className="size-3 shrink-0" aria-hidden="true" />}>
                {new Date(createdAt).toLocaleDateString('es-CO', { dateStyle: 'medium' })}
              </MetaItem>
            )}
            {showMeta && createdBy && (
              <MetaItem icon={<User className="size-3 shrink-0" aria-hidden="true" />}>
                {createdBy}
              </MetaItem>
            )}
            {showMeta && acquisitionChannel && (
              <MetaItem icon={<Radio className="size-3 shrink-0" aria-hidden="true" />}>
                {acquisitionChannel}
              </MetaItem>
            )}
            {/* El avance no es una acción: va con los metadatos (fila T del veredicto B7). */}
            {!privacyRestricted && (
              <div className="w-full max-w-sm">
                <ProgressMeter value={overallProgress} {...(dimensions ? { dimensions } : {})} />
              </div>
            )}
          </>
        ) : undefined
      }
    />
  );
}
