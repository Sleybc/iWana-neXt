import type { OperationalTaskTimelineEvent } from '@/lib/api-client';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import { formatTaskDateTime, TASK_TIMELINE_EVENT_LABELS } from './operations-labels';

export interface TaskTimelineProps {
  events: OperationalTaskTimelineEvent[];
}

export function TaskTimeline({ events }: TaskTimelineProps) {
  const timeZone = useOptionalCompanyTimeZone();
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">Timeline</h3>
      {events.length === 0 ? (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Sin eventos registrados.
        </p>
      ) : (
        <ol className="space-y-2 border-l border-line pl-4">
          {events.map((event) => (
            <li key={event.id} className="text-sm">
              <p className="font-medium text-iwana-primary dark:text-white/90">
                {TASK_TIMELINE_EVENT_LABELS[event.eventType]}
              </p>
              <p className="text-iwana-neutral-800 dark:text-iwana-neutral-300">
                {formatTaskDateTime(event.occurredAt, timeZone)}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
