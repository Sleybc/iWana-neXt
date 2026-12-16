import type { OperationalTaskAssignmentHistoryRecord } from '@/lib/api-client';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import { formatTaskDateTime } from './operations-labels';

export interface TaskAssignmentHistoryProps {
  records: OperationalTaskAssignmentHistoryRecord[];
  resolveResponsibleLabel?: ((value: string | null | undefined) => string) | undefined;
}

export function TaskAssignmentHistory({
  records,
  resolveResponsibleLabel,
}: TaskAssignmentHistoryProps) {
  const timeZone = useOptionalCompanyTimeZone();
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
        Historial de reasignaciones
      </h3>
      {records.length === 0 ? (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Sin reasignaciones registradas.
        </p>
      ) : (
        <ul className="space-y-2 text-sm">
          {records.map((record) => (
            <li key={record.id} className="rounded-lg border border-line p-3">
              <p className="font-medium text-iwana-primary dark:text-white/90">
                {resolveResponsibleLabel?.(record.previousResponsibleRefId) ??
                  record.previousResponsibleRefId}{' '}
                →{' '}
                {resolveResponsibleLabel?.(record.newResponsibleRefId) ??
                  record.newResponsibleRefId}
              </p>
              {record.reason && (
                <p className="text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  {record.reason}
                </p>
              )}
              <p className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {formatTaskDateTime(record.createdAt, timeZone)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
