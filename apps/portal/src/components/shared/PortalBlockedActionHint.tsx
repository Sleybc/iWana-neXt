'use client';

import { PortalInfoHint } from './PortalInfoHint';

export function PortalBlockedActionHint({ label, reason }: { label: string; reason: string }) {
  return <PortalInfoHint label={label}>{reason}</PortalInfoHint>;
}
