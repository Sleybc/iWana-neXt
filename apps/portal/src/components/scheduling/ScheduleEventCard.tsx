'use client';

import { Clock3, MapPin, UserRound } from 'lucide-react';
import { Badge, ListRow } from '@iwana/ui';
import type { EligibleAssignee, WfmScheduleEvent } from '@/lib/api-client';
import {
  formatWfmDateRange,
  formatWfmTime,
  getScheduleEventStatusLabel,
  getScheduleEventStatusVariant,
  getTechnicianDisplayName,
  getWfmWorkTypeLabel,
  getWfmWorkTypeVariant,
} from './scheduling-ui';
import {
  formatScheduleEventLocation,
  useVisitRequestFieldAccess,
} from './visit-request-field-access';
import { useAgendaTimeZone } from './agenda-zone';

interface ScheduleEventCardProps {
  event: WfmScheduleEvent;
  technician?: EligibleAssignee | null;
  variant: 'calendar' | 'timeline' | 'compact';
  onSelect: (event: WfmScheduleEvent) => void;
}

export function ScheduleEventCard({
  event,
  technician,
  variant,
  onSelect,
}: ScheduleEventCardProps) {
  const timeZone = useAgendaTimeZone();
  const { address: addressAllowed } = useVisitRequestFieldAccess();
  const isTimeline = variant === 'timeline';
  const isCompact = variant === 'compact';
  const rangeLabel = isTimeline
    ? `${formatWfmTime(event.scheduledStartAt, timeZone)} - ${formatWfmTime(event.scheduledEndAt, timeZone)}`
    : formatWfmDateRange(event.scheduledStartAt, event.scheduledEndAt, timeZone);

  return (
    <ListRow onClick={() => onSelect(event)} aria-label={`Evento ${event.title} ${rangeLabel}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-iwana-primary dark:text-white">{event.title}</p>
          <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {rangeLabel}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={getWfmWorkTypeVariant(event.type)}>
            {getWfmWorkTypeLabel(event.type)}
          </Badge>
          <Badge variant={getScheduleEventStatusVariant(event.status)}>
            {getScheduleEventStatusLabel(event.status)}
          </Badge>
        </div>
      </div>

      {!isCompact && (
        <div className="mt-3 grid gap-2 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {!isTimeline && (
            <p className="flex items-center gap-2">
              <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
              {formatWfmDateRange(event.scheduledStartAt, event.scheduledEndAt, timeZone)}
            </p>
          )}
          <p className="flex items-center gap-2">
            <UserRound className="h-3.5 w-3.5" aria-hidden="true" />
            {technician ? getTechnicianDisplayName(technician) : 'Responsable no disponible'}
          </p>
          <p className="flex items-center gap-2">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
            {formatScheduleEventLocation(event, addressAllowed) || 'Ubicación no disponible'}
          </p>
        </div>
      )}
    </ListRow>
  );
}
