'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { Users } from 'lucide-react';
import {
  AttentionQueue,
  Badge,
  DailyBars,
  EmptyState,
  formatInt,
  ListRow,
  ModuleDashboard,
  Panel,
  StackedBar,
  type AttentionRow,
  type MetricCardProps,
  type StackedBarSeries,
} from '@iwana/ui';
import type { EligibleAssignee, WfmDashboardSummary, WfmScheduleEvent } from '@/lib/api-client';
import { dayKeyOf, todayKey } from '@/lib/agenda-time';
import { formatDateOnlyWeekdayEsCo } from '@/lib/format-date';
import {
  formatWfmDateTime,
  formatWfmTime,
  getTechnicianLoadRiskLabel,
  getTechnicianLoadRiskVariant,
  upcomingVisitsCount,
} from './scheduling-ui';
import { AGENDA_OVERDUE_HREF, AGENDA_PATH, buildAgendaEventHref } from './agenda-event-link';
import { SchedulingTimelineBoard } from './SchedulingTimelineBoard';
import { useAgendaTimeZone } from './agenda-zone';

/** `status=OPEN`: la bandeja filtrada por los mismos estados que cuenta `totalOpen`. */
const OPEN_VISIT_REQUESTS_PATH = '/dashboard/scheduling/pending-visits?status=OPEN';

const QUEUE_LABELS = {
  severity: { 'at-risk': 'Crítica', attention: 'Requiere atención' },
  partial: 'Algunos datos no se pudieron cargar.',
  retry: 'Volver a cargar',
  allClear: 'Todo al día',
  allClearHint: 'No hay alertas activas por ahora.',
  showMore: (hidden: number) => `Ver ${hidden} más`,
  showLess: 'Ver menos',
  countNoun: 'alertas',
} as const;

type SchedulingDashboardState = 'loading' | 'ready' | 'error';

interface SchedulingDashboardProps {
  title: string;
  summary: WfmDashboardSummary | null;
  events: WfmScheduleEvent[];
  /** Las visitas no se pudieron leer: la jornada no se pinta como vacía. */
  eventsUnavailable?: boolean;
  techniciansById: Map<string, EligibleAssignee>;
  selectedDayKey: string;
  state: SchedulingDashboardState;
  /** «Volver a cargar» de las tarjetas y de la cola. */
  onRetry?: () => void;
  /** Hora de la última carga correcta del resumen. */
  readAt: Date | null;
  onSelectEvent: (event: WfmScheduleEvent) => void;
}

function breakdown(ariaLabel: string, parts: readonly [string, number][]) {
  const series: readonly StackedBarSeries[] = ['chart-1', 'chart-3', 'chart-1-alt'];
  return (
    <StackedBar
      size="kpi"
      ariaLabel={ariaLabel}
      segments={parts.map(([label, value], index) => ({
        key: label,
        label,
        value,
        series: series[index]!,
      }))}
    />
  );
}

/** La tarjeta abre su lista; el destino se dice solo al lector de pantalla (§3.33). */
function cardLink(href: string, destination: string) {
  return {
    asChild: true,
    children: (
      <Link href={href}>
        <span className="sr-only">{destination}</span>
      </Link>
    ),
  } satisfies Partial<MetricCardProps>;
}

/** Alertas del resumen como asuntos de «Requiere atención»: cada una lleva a la agenda. */
function buildAttentionRows(
  alerts: WfmDashboardSummary['alerts'],
  timeZone: string,
): AttentionRow[] {
  return alerts.map((alert) => {
    const at = alert.scheduledStartAt;
    return {
      id: alert.id,
      severity: alert.severity === 'critical' ? 'at-risk' : 'attention',
      title: alert.title,
      area: at ? `${alert.description} · ${formatWfmDateTime(at, timeZone)}` : alert.description,
      href: alert.eventId
        ? buildAgendaEventHref(alert.eventId, at ? dayKeyOf(at, timeZone) : null)
        : alert.assignedUserId
          ? `${AGENDA_PATH}?technicianId=${alert.assignedUserId}`
          : AGENDA_PATH,
      actionLabel: alert.eventId ? 'Abrir detalle' : 'Ver agenda',
    };
  });
}

function SchedulingCapacityPanel({
  summary,
  failed,
  techniciansById,
}: {
  summary: WfmDashboardSummary | null;
  failed: boolean;
  techniciansById: Map<string, EligibleAssignee>;
}) {
  const loadRows = useMemo(
    () =>
      [...(summary?.technicianLoad ?? [])]
        .sort((left, right) => right.utilizationPercent - left.utilizationPercent)
        .slice(0, 5),
    [summary?.technicianLoad],
  );

  return (
    <Panel
      title="Capacidad operativa"
      description="Lectura compacta para detectar sobrecarga, reparto desigual o margen disponible sin abrir todavía la agenda completa."
    >
      {failed ? (
        // Sin botón propio: el reintento es el de las tarjetas y la cola.
        <EmptyState
          variant="embedded"
          icon={<Users />}
          title="No se pudo cargar la capacidad"
          message="Usa «Volver a cargar» para ver la distribución del equipo."
        />
      ) : loadRows.length === 0 ? (
        <EmptyState
          variant="embedded"
          icon={<Users />}
          title="Sin carga operativa visible"
          message="Cuando existan asignaciones en la jornada, aquí aparecerá la distribución del equipo."
        />
      ) : (
        <div className="space-y-3">
          {loadRows.map((item) => {
            const technician = techniciansById.get(item.assignedUserId);
            const technicianName =
              technician?.firstName || technician?.lastName
                ? `${technician?.firstName ?? ''} ${technician?.lastName ?? ''}`.trim()
                : 'Responsable sin nombre';

            return (
              <ListRow key={item.assignedUserId} asChild>
                <Link href={`${AGENDA_PATH}?technicianId=${item.assignedUserId}`}>
                  <span className="flex items-center justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-iwana-primary dark:text-white">
                        {technicianName}
                      </span>
                      <span className="mt-1 block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        {item.todayCount} tarea(s) · {Math.round(item.utilizationPercent)}% de
                        ocupación
                      </span>
                    </span>
                    <Badge variant={getTechnicianLoadRiskVariant(item.riskLevel)}>
                      {getTechnicianLoadRiskLabel(item.riskLevel)}
                    </Badge>
                  </span>
                </Link>
              </ListRow>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

/**
 * Tablero de Programación (contrato DS §3.33): una foto del momento. El resumen no trae periodo,
 * así que no hay selector ni gráfica de tablero; la cola ocupa las 12 columnas.
 */
export function SchedulingDashboard({
  title,
  summary,
  events,
  eventsUnavailable = false,
  techniciansById,
  selectedDayKey,
  state,
  onRetry,
  readAt,
  onSelectEvent,
}: SchedulingDashboardProps) {
  const timeZone = useAgendaTimeZone();
  const ready = state === 'ready' && summary !== null;
  const cardState = state === 'ready' ? 'idle' : state;
  const metricBase = { size: 'kpi', state: cardState, ...(onRetry ? { onRetry } : {}) } as const;
  const inbox = ready ? summary.pendingInbox : null;
  const today = ready ? summary.todayBreakdown : undefined;
  const overdue = ready ? summary.overdueBreakdown : undefined;
  const upcoming = ready ? summary.upcomingByDay : undefined;
  const tomorrow = upcoming?.[0];

  const metrics: [MetricCardProps, MetricCardProps, MetricCardProps, MetricCardProps] = [
    {
      ...metricBase,
      // Una bandeja que no se pudo leer es «Sin dato», nunca 0.
      state: ready && !inbox ? 'error' : cardState,
      label: 'Por agendar',
      value: inbox?.totalOpen ?? null,
      description: inbox
        ? `${formatInt(inbox.highPriorityOpenCount)} de alta prioridad`
        : undefined,
      visual: inbox
        ? breakdown('Solicitudes por estado', [
            ['Lista para agendar', inbox.readyToScheduleCount],
            ['Falta contexto', inbox.needsContextCount],
            ['Pendiente', inbox.totalOpen - inbox.readyToScheduleCount - inbox.needsContextCount],
          ])
        : null,
      ...cardLink(OPEN_VISIT_REQUESTS_PATH, 'Ver solicitudes por agendar'),
    },
    {
      ...metricBase,
      label: 'Para hoy',
      value: ready ? summary.todayCount : null,
      description: ready
        ? today
          ? `${formatInt(today.enRoute)} en ruta`
          : 'Abiertas de hoy'
        : undefined,
      visual: today
        ? breakdown('Para hoy por avance', [
            ['Por iniciar', today.notStarted],
            ['En ruta', today.enRoute],
            ['En progreso', today.inProgress],
          ])
        : null,
      // Vista de lista: allí «Por atender» muestra este mismo número.
      ...cardLink(
        `${AGENDA_PATH}?view=list&fromDate=${todayKey(timeZone)}`,
        'Ver la agenda de hoy',
      ),
    },
    {
      ...metricBase,
      label: 'Atrasadas',
      value: ready ? summary.overdueCount : null,
      description: ready
        ? overdue
          ? `${formatInt(overdue.previousDays)} de días anteriores`
          : 'Fuera de su franja'
        : undefined,
      visual: overdue
        ? breakdown('Atrasadas por antigüedad', [
            ['De hoy', overdue.today],
            ['De días anteriores', overdue.previousDays],
          ])
        : null,
      // En 0, cargando o con error no hay lista que abrir.
      ...(ready && summary.overdueCount > 0
        ? cardLink(AGENDA_OVERDUE_HREF, 'Ver las visitas atrasadas')
        : {}),
    },
    {
      ...metricBase,
      label: 'Próximos 7 días',
      value: (ready ? upcomingVisitsCount(summary) : undefined) ?? null,
      description: tomorrow ? `${formatInt(tomorrow.count)} mañana` : undefined,
      visual: upcoming ? (
        <DailyBars
          highlight="first"
          ariaLabel="Visitas de los próximos 7 días"
          days={upcoming.map((day, index) => ({
            key: day.date,
            label: index === 0 ? 'mañana' : formatDateOnlyWeekdayEsCo(day.date),
            value: day.count,
          }))}
        />
      ) : null,
    },
  ];
  const readText = readAt ? ` · Última lectura a las ${formatWfmTime(readAt, timeZone)}` : '';

  return (
    <ModuleDashboard
      title={title}
      description={`Prioridades, presión operativa y alertas del equipo de campo${readText}`}
      metricsLabel="Indicadores de Programación"
      metrics={metrics}
      queue={
        <AttentionQueue
          state={state}
          rows={ready ? buildAttentionRows(summary.alerts, timeZone) : []}
          {...(onRetry ? { onRetry } : {})}
          title="Requiere atención"
          description="Alertas priorizadas para intervenir antes de que la jornada pierda continuidad."
          labels={QUEUE_LABELS}
          linkComponent={Link}
        />
      }
      secondary={{
        start: (
          <SchedulingCapacityPanel
            summary={summary}
            failed={state === 'error'}
            techniciansById={techniciansById}
          />
        ),
        end: eventsUnavailable ? null : (
          <SchedulingTimelineBoard
            events={events}
            techniciansById={techniciansById}
            selectedDayKey={selectedDayKey}
            onSelectEvent={onSelectEvent}
            title="Jornada asignada hoy"
            description="Vista rápida para entender qué personas ya tienen carga operativa y dónde conviene abrir detalle."
          />
        ),
      }}
      liveMessage={
        state === 'error'
          ? 'No pudimos cargar el tablero.'
          : ready
            ? `Tablero actualizado${readText}`
            : 'Cargando el tablero…'
      }
    />
  );
}
