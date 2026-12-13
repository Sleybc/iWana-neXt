'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { AccessPermissionKey, TicketPriority } from '@iwana/shared';
import {
  AttentionQueue,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ModuleDashboard,
  SkeletonBlock,
  StackedBar,
  type AttentionRow,
  type MetricCardProps,
} from '@iwana/ui';
import { assuranceApi, type AssuranceDashboardSummary } from '@/lib/api-client';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useAuth } from '@/components/auth/AuthProvider';
import {
  ASSURANCE_TICKET_PRIORITY_LABELS,
  ASSURANCE_TICKET_PRIORITY_SERIES,
} from './assurance-labels';
import { getAssuranceQueuePath } from './assurance-routes';
import { AssuranceAccessState } from './assurance-ui';
import { mapAssuranceError } from './use-assurance-ticket-detail';

/** De la prioridad más alta a la más baja (contrato §3.36). */
const PRIORITY_ORDER = [
  TicketPriority.CRITICAL,
  TicketPriority.URGENT,
  TicketPriority.HIGH,
  TicketPriority.NORMAL,
  TicketPriority.LOW,
] as const;

const QUEUE_LABELS = {
  severity: { 'at-risk': 'Plazo vencido', attention: 'Requiere atención' },
  partial: 'Algunos datos no se pudieron cargar.',
  retry: 'Volver a cargar',
  allClear: 'Todo al día',
  allClearHint: 'No hay casos que requieran atención ahora.',
  showMore: (hidden: number) => `Ver ${hidden} más`,
  showLess: 'Ver menos',
  countNoun: 'asuntos',
} as const;

const timeFormatter = new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit' });

function casesText(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** Asuntos de «Requiere atención»: cada uno abre la bandeja ya filtrada (contrato §3.36). */
function buildAttentionRows(summary: AssuranceDashboardSummary): AttentionRow[] {
  // El servidor puede omitir `byWorkQueue`: sin colas no hay asuntos que mostrar.
  const queues: AssuranceDashboardSummary['byWorkQueue'] | undefined = summary.byWorkQueue;
  if (!queues) return [];
  const rows: Array<AttentionRow & { count: number }> = [
    {
      id: 'breached',
      severity: 'at-risk',
      count: queues.breached,
      title: casesText(queues.breached, 'caso con el plazo vencido', 'casos con el plazo vencido'),
      area: 'Plazo de atención',
      href: getAssuranceQueuePath('breached'),
      actionLabel: 'Ver casos',
    },
    {
      id: 'dueSoon',
      severity: 'attention',
      count: queues.dueSoon,
      title: casesText(queues.dueSoon, 'caso por vencer', 'casos por vencer'),
      area: 'Plazo de atención',
      href: getAssuranceQueuePath('dueSoon'),
      actionLabel: 'Ver casos',
    },
    {
      id: 'unassigned',
      severity: 'attention',
      count: queues.unassigned,
      title: casesText(queues.unassigned, 'caso sin asignar', 'casos sin asignar'),
      area: 'Responsable',
      href: getAssuranceQueuePath('unassigned'),
      actionLabel: 'Asignar',
    },
    {
      id: 'fieldService',
      severity: 'attention',
      count: queues.fieldService,
      title: casesText(
        queues.fieldService,
        'caso espera visita técnica',
        'casos esperan visita técnica',
      ),
      area: 'Visita técnica',
      href: getAssuranceQueuePath('fieldService'),
      actionLabel: 'Ver casos',
    },
  ];
  return rows.filter((row) => row.count > 0).map(({ count: _count, ...row }) => row);
}

function PriorityBreakdown({
  summary,
  state,
  onRetry,
}: {
  summary: AssuranceDashboardSummary | null;
  state: 'loading' | 'ready' | 'error';
  onRetry: () => void;
}) {
  const rows = PRIORITY_ORDER.map((priority) => ({
    priority,
    label: ASSURANCE_TICKET_PRIORITY_LABELS[priority],
    count: summary?.byPriority[priority] ?? 0,
  }));
  const max = Math.max(...rows.map((row) => row.count));

  return (
    <Card>
      <CardHeader>
        <div className="min-w-0">
          <CardTitle as="h2">Abiertos por prioridad</CardTitle>
          <CardDescription>
            Casos abiertos hoy, de la prioridad más alta a la más baja
          </CardDescription>
        </div>
      </CardHeader>
      {state === 'loading' ? (
        <CardContent aria-busy="true">
          <SkeletonBlock className="h-40 rounded-xl" />
        </CardContent>
      ) : state === 'error' ? (
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <p role="alert" className="text-sm font-medium text-error-700 dark:text-error-400">
            No se pudo cargar la lista
          </p>
          <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
            Volver a cargar
          </Button>
        </CardContent>
      ) : max === 0 ? (
        <EmptyState
          variant="block"
          title="No hay casos abiertos"
          message="Cuando los haya, los verás aquí por prioridad."
        />
      ) : (
        <CardContent>
          <StackedBar
            size="md"
            legend
            ariaLabel="Casos abiertos por prioridad"
            // Todo cero va como `spacer`: la leyenda lista siempre las cinco prioridades (§3.36).
            segments={rows.map((row) => ({
              key: row.priority,
              label: row.label,
              value: row.count,
              series: ASSURANCE_TICKET_PRIORITY_SERIES[row.priority],
              spacer: true,
            }))}
          />
        </CardContent>
      )}
    </Card>
  );
}

/**
 * Tablero de Mesa de ayuda (contrato DS §3.36 y §3.33): una foto del momento. El resumen no trae
 * periodo ni serie por día, así que no hay selector de periodo ni gráfica temporal.
 */
export function AssuranceDashboard() {
  const { user, isLoading: authLoading } = useAuth();
  const { hasPermission } = usePermissions();
  const canViewDashboard = hasPermission(AccessPermissionKey.ASSURANCE_DASHBOARD_READ);
  const [summary, setSummary] = useState<AssuranceDashboardSummary | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [readAt, setReadAt] = useState<Date | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState('loading');
    setErrorMessage(null);
    try {
      setSummary(await assuranceApi.dashboard.getSummary());
      setReadAt(new Date());
      setState('ready');
    } catch (error) {
      setErrorMessage(mapAssuranceError(error));
      setState('error');
    }
  }, []);

  useEffect(() => {
    if (authLoading || !user || !canViewDashboard) return;
    void load();
  }, [authLoading, canViewDashboard, load, user]);

  if (!authLoading && !user) return <AssuranceAccessState reason="session" />;
  if (!authLoading && !canViewDashboard) return <AssuranceAccessState reason="role" />;

  const cardState = state === 'ready' ? 'idle' : state;
  const ready = state === 'ready' && summary !== null;
  const open = ready ? summary.openCount + summary.assignedCount + summary.inProgressCount : null;
  const metricBase = { state: cardState, onRetry: () => void load() } as const;
  const metrics: [MetricCardProps, MetricCardProps, MetricCardProps, MetricCardProps] = [
    {
      ...metricBase,
      label: 'Abiertos',
      value: open,
      description: 'Casos sin resolver',
      visual: ready ? (
        <StackedBar
          size="sm"
          ariaLabel="Abiertos por estado"
          segments={[
            {
              key: 'open',
              label: 'Abierto',
              value: summary.openCount,
              series: 'chart-4',
            },
            { key: 'assigned', label: 'Asignado', value: summary.assignedCount, series: 'chart-3' },
            {
              key: 'inProgress',
              label: 'En progreso',
              value: summary.inProgressCount,
              series: 'chart-1',
            },
          ]}
        />
      ) : null,
    },
    {
      ...metricBase,
      label: 'Vencidos',
      value: ready ? summary.breachedCount : null,
      description: 'Con el plazo de atención vencido',
      visual: null,
    },
    {
      ...metricBase,
      label: 'Por vencer',
      value: ready ? summary.atRiskCount : null,
      description: 'Con el plazo en riesgo',
      visual: null,
    },
    {
      ...metricBase,
      label: 'Resueltos hoy',
      value: ready ? summary.resolvedTodayCount : null,
      description: 'Resueltos desde las 00:00',
      visual: null,
    },
  ];
  const readText = readAt ? ` · Última lectura a las ${timeFormatter.format(readAt)}` : '';

  return (
    <ModuleDashboard
      title="Mesa de ayuda"
      description={
        <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>{`Casos del equipo · Situación de hoy${readText}`}</span>
          <Button asChild variant="secondary" size="sm">
            <Link href={getAssuranceQueuePath('all')}>Ver todos los casos</Link>
          </Button>
        </span>
      }
      metricsLabel="Indicadores de Mesa de ayuda"
      metrics={metrics}
      chart={<PriorityBreakdown summary={summary} state={state} onRetry={() => void load()} />}
      queue={
        <AttentionQueue
          state={state}
          rows={ready ? buildAttentionRows(summary) : []}
          onRetry={() => void load()}
          title="Requiere atención"
          description="Asuntos que llevan a la bandeja ya filtrada"
          labels={QUEUE_LABELS}
          linkComponent={Link}
        />
      }
      liveMessage={
        state === 'error'
          ? (errorMessage ?? 'No fue posible cargar el tablero.')
          : state === 'ready'
            ? `Tablero actualizado${readText}`
            : 'Cargando el tablero…'
      }
    />
  );
}
