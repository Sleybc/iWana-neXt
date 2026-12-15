import Link from 'next/link';
import { Panel, Alert, AlertTitle, Badge, Button, EmptyState, SkeletonBlock } from '@iwana/ui';
import { CalendarX } from 'lucide-react';
import {
  getScheduleEventStatusLabel,
  getScheduleEventStatusVariant,
  getWfmWorkTypeLabel,
} from '@/components/scheduling/scheduling-ui';
import type { WfmScheduleEvent } from '@/lib/api-client';

export type DashboardAgendaVisit = Pick<
  WfmScheduleEvent,
  'id' | 'scheduledStartAt' | 'type' | 'status'
>;

export function DashboardTodayAgenda({
  day,
  timeZone,
  visits,
  visitsAllowed,
  cutoff,
  loading,
  unavailable,
  onRetry,
}: {
  day: string;
  /** `null` mientras llega la zona de la empresa: no hay visitas que pintar. */
  timeZone: string | null;
  visits: readonly DashboardAgendaVisit[];
  visitsAllowed: boolean;
  cutoff: number | null;
  loading: boolean;
  unavailable: readonly string[];
  onRetry: () => void;
}) {
  const hasCutoff = cutoff !== null && cutoff > 0;
  const cutoffHref = `/dashboard/crm/subscribers/agenda-corte?date=${day}`;
  const visitTime = new Intl.DateTimeFormat('es-CO', {
    timeZone: timeZone ?? 'UTC',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

  return (
    <Panel
      density="compact"
      title="Hoy en agenda"
      busy={loading}
      actions={
        visitsAllowed ? (
          <Button asChild variant="link">
            <Link href={`/dashboard/scheduling/agenda?view=day&fromDate=${day}`}>
              Ver agenda completa
            </Link>
          </Button>
        ) : null
      }
    >
      {loading ? <SkeletonBlock className="h-24 rounded-xl" /> : null}
      {unavailable.length > 0 ? (
        <Alert
          variant="error"
          density="compact"
          live="polite"
          action={
            <Button variant="ghost" size="sm" onClick={onRetry}>
              Reintentar
            </Button>
          }
        >
          <AlertTitle>{`No pudimos cargar ${unavailable.join(' y ')}`}</AlertTitle>
        </Alert>
      ) : null}
      {visits.length > 0 || hasCutoff ? (
        <ul className="divide-y divide-line-subtle">
          {visits.slice(0, hasCutoff ? 3 : 4).map((visit) => (
            <li
              key={visit.id}
              className="flex min-h-11 flex-wrap items-center gap-x-3 py-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
            >
              <time dateTime={visit.scheduledStartAt} className="font-mono tabular-nums">
                {visitTime.format(new Date(visit.scheduledStartAt))}
              </time>
              <span className="flex-1">{getWfmWorkTypeLabel(visit.type)}</span>
              <Badge variant={getScheduleEventStatusVariant(visit.status)}>
                {getScheduleEventStatusLabel(visit.status)}
              </Badge>
            </li>
          ))}
          {hasCutoff ? (
            <li className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 text-sm">
              <Button asChild variant="link">
                <Link href={cutoffHref}>
                  {cutoff === 1
                    ? '1 servicio con corte programado'
                    : `${cutoff} servicios con corte programado`}
                </Link>
              </Button>
              <Badge variant="warning">Hoy</Badge>
            </li>
          ) : null}
        </ul>
      ) : !loading && unavailable.length === 0 ? (
        <EmptyState
          variant="block"
          icon={<CalendarX />}
          title="Sin eventos para hoy"
          message="Consulta la agenda completa para ver otras fechas."
        />
      ) : null}
    </Panel>
  );
}
