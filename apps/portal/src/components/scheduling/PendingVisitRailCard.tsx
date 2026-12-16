'use client';

import { Clock3, GripVertical, MapPin } from 'lucide-react';
import { Badge, Card, CardContent } from '@iwana/ui';
import type { WfmVisitRequest } from '@/lib/api-client';
import { formatWfmDayLabel, getWfmWorkTypeLabel } from './scheduling-ui';
import { formatVisitRequestTerritory, getVisitRequestTitle } from './pending-visits-ui';
import {
  PENDING_VISIT_DRAG_MIME,
  serializePendingVisitDragPayload,
  type PendingVisitDragPayload,
} from './daily-schedule-draft';
import { getDefaultDurationForWorkType } from './schedule-event-time';
import { useAgendaTimeZone } from './agenda-zone';

interface PendingVisitRailCardProps {
  visitRequest: WfmVisitRequest;
  isSelected?: boolean;
  onClick?: () => void;
}

function buildDragPayload(visitRequest: WfmVisitRequest): PendingVisitDragPayload {
  return {
    visitRequestId: visitRequest.id,
    organizationSiteId: visitRequest.organizationSiteId ?? null,
    workType: visitRequest.workType,
    durationMinutes: getDefaultDurationForWorkType(visitRequest.workType),
    customerDisplayName:
      visitRequest.customerDisplayName?.trim() || getVisitRequestTitle(visitRequest),
    title: getVisitRequestTitle(visitRequest),
  };
}

function getClientName(visitRequest: WfmVisitRequest): string {
  return visitRequest.customerDisplayName?.trim() || getVisitRequestTitle(visitRequest);
}

export function PendingVisitRailCard({
  visitRequest,
  isSelected = false,
  onClick,
}: PendingVisitRailCardProps) {
  const timeZone = useAgendaTimeZone();
  const clientName = getClientName(visitRequest);
  const locationLabel = formatVisitRequestTerritory(visitRequest.municipality, visitRequest.sector);
  const createdLabel = formatWfmDayLabel(visitRequest.createdAt, timeZone);

  return (
    <Card
      draggable
      variant={isSelected ? 'active' : onClick ? 'interactive' : 'default'}
      density="compact"
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onDragStart={(event) => {
        event.dataTransfer.setData(
          PENDING_VISIT_DRAG_MIME,
          serializePendingVisitDragPayload(buildDragPayload(visitRequest)),
        );
        event.dataTransfer.effectAllowed = 'copy';
      }}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      aria-current={isSelected ? 'true' : undefined}
    >
      <CardContent>
        <div className="flex items-start gap-2">
          <GripVertical
            className="mt-0.5 h-4 w-4 shrink-0 text-iwana-neutral-700"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1 space-y-2">
            <p className="truncate text-sm font-semibold text-iwana-primary dark:text-white">
              {clientName}
            </p>

            <p className="flex items-start gap-1.5 text-xs text-iwana-neutral-800 dark:text-iwana-neutral-400">
              <MapPin
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                aria-hidden="true"
              />
              <span className="line-clamp-2">{locationLabel}</span>
            </p>

            <p className="flex items-center gap-1.5 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
              <Clock3
                className="h-3.5 w-3.5 shrink-0 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                aria-hidden="true"
              />
              <span>Creada {createdLabel}</span>
            </p>

            <Badge variant="info">{getWfmWorkTypeLabel(visitRequest.workType)}</Badge>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
