'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { Users } from 'lucide-react';
import {
  AttentionQueue,
  Badge,
  EmptyState,
  ListRow,
  ModuleDashboard,
  Panel,
  type AttentionRow,
  type MetricCardProps,
} from '@iwana/ui';
import type { EligibleAssignee, WfmDashboardSummary, WfmScheduleEvent } from '@/lib/api-client';
import { getTechnicianLoadRiskLabel, getTechnicianLoadRiskVariant } from './scheduling-ui';
import { formatWfmDateTime } from './scheduling-ui';
import { AGENDA_PATH, buildAgendaEventHref } from './agenda-event-link';
import { SchedulingTimelineBoard } from './SchedulingTimelineBoard';

const PENDING_VISITS_PATH = '/dashboard/scheduling/pending-visits';
const UNREALIZED_VISITS_PATH = '/dashboard/scheduling/unrealized-visits';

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

const timeFormatter = new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit' });

type SchedulingDashboardState = 'loading' | 'ready';

interface SchedulingDashboardProps {
  title: string;
  summary: WfmDashboardSummary | null;
  events: WfmScheduleEvent[];
  techniciansById: Map<string, EligibleAssignee>;
  selectedDayKey: string;
  state: SchedulingDashboardState;
  /** Hora de la última carga correcta del resumen. */
  readAt: Date | null;
  onSelectEvent: (event: WfmScheduleEvent) => void;
}

function toDayKey(value: string): string {
  const date = new Date(value);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

/** Alertas del resumen como asuntos de «Requiere atención»: cada una lleva a la agenda. */
function buildAttentionRows(alerts: WfmDashboardSummary['alerts']): AttentionRow[] {
  return alerts.map((alert) => {
    const at = alert.scheduledStartAt;
    return {
      id: alert.id,
      severity: alert.severity === 'critical' ? 'at-risk' : 'attention',
      title: alert.title,
      area: at ? `${alert.description} · ${formatWfmDateTime(at)}` : alert.description,
      href: alert.eventId
        ? buildAgendaEventHref(alert.eventId, at ? toDayKey(at) : null)
        : alert.assignedUserId
          ? `${AGENDA_PATH}?technicianId=${alert.assignedUserId}`
          : AGENDA_PATH,
      actionLabel: alert.eventId ? 'Abrir detalle' : 'Ver agenda',
    };
  });
}

function SchedulingCapacityPanel({
  summary,
  techniciansById,
}: {
  summary: WfmDashboardSummary | null;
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
      {loadRows.length === 0 ? (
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
                      <span className="block truncate text-sm font-semibold text-gray-900 dark:text-white">
                        {technicianName}
                      </span>
                      <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">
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
 * Tablero de Programación (contrato DS §3.33): una foto del momento. El resumen no trae periodo ni
 * serie por día, así que no hay selector de periodo ni gráfica; la cola ocupa las 12 columnas.
 */
export function SchedulingDashboard({
  title,
  summary,
  events,
  techniciansById,
  selectedDayKey,
  state,
  readAt,
  onSelectEvent,
}: SchedulingDashboardProps) {
  const ready = state === 'ready' && summary !== null;
  const cardState = state === 'loading' ? 'loading' : 'idle';
  const pendingInbox = summary?.pendingInbox;
  const metricBase = { state: cardState } as const;
  const metrics: [MetricCardProps, MetricCardProps, MetricCardProps, MetricCardProps] = [
    {
      ...metricBase,
      label: 'Pendientes por agendar',
      value: ready && pendingInbox ? pendingInbox.totalOpen : null,
      description: pendingInbox
        ? `Listas para agendar: ${pendingInbox.readyToScheduleCount} · Falta contexto: ${pendingInbox.needsContextCount} · Alta prioridad: ${pendingInbox.highPriorityOpenCount}`
        : 'Solicitudes abiertas',
      visual: null,
      asChild: true,
      children: <Link href={PENDING_VISITS_PATH} />,
    },
    {
      ...metricBase,
      label: 'Activas hoy',
      value: ready ? summary.activeCount : null,
      description: ready
        ? `Programadas hoy: ${summary.todayCount} · En ruta: ${summary.enRouteCount} · Próximos 7 días: ${summary.upcomingCount}`
        : 'Tareas en curso',
      visual: null,
      asChild: true,
      children: <Link href={AGENDA_PATH} />,
    },
    {
      ...metricBase,
      label: 'Atrasadas',
      value: ready ? summary.overdueCount : null,
      description: 'Fuera de su franja prevista',
      visual: null,
      asChild: true,
      children: <Link href={UNREALIZED_VISITS_PATH} />,
    },
    {
      ...metricBase,
      label: 'En riesgo',
      value: ready ? (summary.atRiskCount ?? summary.alerts.length) : null,
      description: ready ? `Alertas activas: ${summary.alerts.length}` : 'Piden seguimiento',
      visual: null,
    },
  ];
  const readText = readAt ? ` · Última lectura a las ${timeFormatter.format(readAt)}` : '';

  return (
    <ModuleDashboard
      title={title}
      description={`Prioridades, presión operativa y alertas del equipo de campo${readText}`}
      metricsLabel="Indicadores de Programación"
      metrics={metrics}
      queue={
        <AttentionQueue
          state={state}
          rows={ready ? buildAttentionRows(summary.alerts) : []}
          title="Requiere atención"
          description="Alertas priorizadas para intervenir antes de que la jornada pierda continuidad."
          labels={QUEUE_LABELS}
          linkComponent={Link}
        />
      }
      secondary={{
        start: <SchedulingCapacityPanel summary={summary} techniciansById={techniciansById} />,
        end: (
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
      liveMessage={state === 'ready' ? `Tablero actualizado${readText}` : 'Cargando el tablero…'}
    />
  );
}
