'use client';

import Link from 'next/link';
import { Badge, Button } from '@iwana/ui';
import { formatPrivacyDate } from './privacy-display';

interface PrivacyAnonymizedBadgeProps {
  anonymizedAt: string | null | undefined;
  anonymizedRequestId?: string | null | undefined;
  canReadPrivacy: boolean;
}

export function PrivacyAnonymizedBadge({
  anonymizedAt,
  anonymizedRequestId,
  canReadPrivacy,
}: PrivacyAnonymizedBadgeProps) {
  if (!anonymizedAt) {
    return null;
  }

  const label = `Titular anonimizado · ${formatPrivacyDate(anonymizedAt)}`;
  const badge = (
    <Badge variant="neutral" size="md">
      {label}
    </Badge>
  );

  if (!canReadPrivacy || !anonymizedRequestId) {
    return badge;
  }

  return (
    <Button variant="bare" asChild>
      <Link
        href={`/dashboard/privacy?requestId=${encodeURIComponent(anonymizedRequestId)}`}
        aria-label={`Ver solicitud de privacidad: ${label}`}
      >
        {badge}
      </Link>
    </Button>
  );
}
