'use client';

import { useState, type ReactNode } from 'react';
import { Tooltip, cn } from '@iwana/ui';

export interface DailyTimelineHoverDetails {
  eyebrow: string;
  title: string;
  timeRange: string;
  referenceLabel?: string | null;
  hint?: string | null;
}

export function formatTimelineReferenceLabel(label: string | null | undefined): string | null {
  const normalized = label?.trim();
  if (!normalized || normalized === 'Sin referencia externa') {
    return null;
  }

  return normalized;
}

export function DailyTimelineHoverDetailsContent({
  eyebrow,
  title,
  timeRange,
  referenceLabel,
  hint,
}: DailyTimelineHoverDetails) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-semibold">{eyebrow}</p>
      <p className="text-sm font-semibold leading-snug">{title}</p>
      <p className="text-xs tabular-nums">{timeRange}</p>
      {referenceLabel ? <p className="text-xs">{referenceLabel}</p> : null}
      {hint ? <p className="text-xs font-semibold">{hint}</p> : null}
    </div>
  );
}

interface DailyTimelineHoverHintProps {
  details: DailyTimelineHoverDetails;
  children: ReactNode;
  className?: string | undefined;
  suspended?: boolean;
}

export function DailyTimelineHoverHint({
  details,
  children,
  className,
  suspended = false,
}: DailyTimelineHoverHintProps) {
  const [open, setOpen] = useState(false);

  const label = [
    details.eyebrow,
    details.title,
    details.timeRange,
    details.referenceLabel,
    details.hint,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Tooltip
      label={label}
      side="bottom"
      open={!suspended && open}
      onOpenChange={(nextOpen) => setOpen(!suspended && nextOpen)}
    >
      <div
        className={cn('relative h-full w-full min-w-0', className)}
        onPointerDownCapture={() => setOpen(false)}
      >
        {children}
      </div>
    </Tooltip>
  );
}
