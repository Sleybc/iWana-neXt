'use client';

import { useMemo } from 'react';
import type { EligibleAssignee, WfmScheduleEvent } from '@/lib/api-client';
import type { SchedulingFilters } from './scheduling-ui';
import { buildCalendarDays, buildTechnicianOptions } from './scheduling-ui';
import { useAgendaTimeZone } from './agenda-zone';

interface UseSchedulingDerivedStateParams {
  technicians: EligibleAssignee[];
  events: WfmScheduleEvent[];
  filters: SchedulingFilters;
  selectedEvent: WfmScheduleEvent | null;
}

export function useSchedulingDerivedState({
  technicians,
  events,
  filters,
  selectedEvent,
}: UseSchedulingDerivedStateParams) {
  const timeZone = useAgendaTimeZone();
  const safeTechnicians = Array.isArray(technicians) ? technicians : [];

  const techniciansById = useMemo(
    () => new Map(safeTechnicians.map((technician) => [technician.id, technician])),
    [safeTechnicians],
  );

  const assigneeOptions = useMemo(() => buildTechnicianOptions(safeTechnicians), [safeTechnicians]);

  const calendarDays = useMemo(
    () => buildCalendarDays(events, filters, timeZone),
    [events, filters.fromDate, filters.toDate, timeZone],
  );

  const selectedTechnician = selectedEvent
    ? (techniciansById.get(selectedEvent.assignedUserId) ?? null)
    : null;

  return {
    techniciansById,
    assigneeOptions,
    calendarDays,
    selectedTechnician,
  };
}
