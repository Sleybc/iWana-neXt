'use client';

import { InfoHint } from '@iwana/ui';

export function PortalBlockedActionHint({ label, reason }: { label: string; reason: string }) {
  return <InfoHint label={label}>{reason}</InfoHint>;
}
