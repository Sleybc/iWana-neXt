'use client';

import { Clock3 } from 'lucide-react';
import { Badge, EmptyState, Panel } from '@iwana/ui';
import type { EligibleAssignee, WfmScheduleEvent } from '@/lib/api-client';
import { buildTimelineGroups } from './scheduling-ui';
import { ScheduleEventCard } from './ScheduleEventCard';
import { useAgendaTimeZone } from './agenda-zone';

interface SchedulingTimelineBoardProps {
  events: WfmScheduleEvent[];
  techniciansById: Map<string, EligibleAssignee>;
  selectedDayKey: string;
  onSelectEvent: (event: WfmScheduleEvent) => void;
  title?: string;
  description?: string;
}

export function SchedulingTimelineBoard({
  events,
  techniciansById,
  selectedDayKey,
  onSelectEvent,
  title = 'Personas asignadas',
  description = 'Bloques ordenados por hora para abrir detalle operativo sin arrastrar y soltar.',
}: SchedulingTimelineBoardProps) {
  const timeZone = useAgendaTimeZone();
  const groups = buildTimelineGroups(events, techniciansById, selectedDayKey, timeZone);

  return (
    <Panel title={title} description={description}>
      {groups.length === 0 ? (
        <EmptyState
          variant="embedded"
          icon={<Clock3 />}
          title="Sin eventos para el día"
          message="Ajusta el filtro desde o selecciona otro rango para revisar la jornada."
        />
      ) : (
        <div className="space-y-4">
          {groups.map((group) => (
            <section
              key={group.technicianId}
              className="rounded-2xl border border-line bg-iwana-surface-soft p-4 dark:border-dark-border dark:bg-dark-surface-3"
              aria-label={`Timeline de ${group.technicianName}`}
            >
              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <p className="font-medium text-iwana-primary dark:text-white">
                    {group.technicianName}
                  </p>
                  <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {group.events.length} eventos en la jornada
                  </p>
                </div>
                <Badge variant="neutral">{selectedDayKey}</Badge>
              </div>
              <div className="space-y-2">
                {group.events.map((event) => (
                  <ScheduleEventCard
                    key={event.id}
                    event={event}
                    technician={techniciansById.get(group.technicianId) ?? null}
                    variant="timeline"
                    onSelect={onSelectEvent}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </Panel>
  );
}
