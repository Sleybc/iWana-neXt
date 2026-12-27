'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessPermissionKey, TicketPriority } from '@iwana/shared';
import {
  AttentionQueue,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DailyBars,
  EmptyState,
  formatInt,
  ModuleDashboard,
  SkeletonBlock,
  StackedBar,
  type AttentionRow,
  type MetricCardProps,
  type StackedBarSegment,
} from '@iwana/ui';
import { assuranceApi, type AssuranceDashboardSummary } from '@/lib/api-client';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useAuth } from '@/components/auth/AuthProvider';
import { formatDateOnlyWeekdayEsCo } from '@/lib/format-date';
import {
  ASSURANCE_TICKET_PRIORITY_LABELS,
  ASSURANCE_TICKET_PRIORITY_SERIES,
} from './assurance-labels';
import { getAssuranceQueuePath } from './assurance-routes';
import { AssuranceAccessState } from './assurance-ui';
import { mapAssuranceError } from './use-assurance-ticket-detail';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import { formatInstantTime } from '@/lib/agenda-time';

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

/** Campos que una respuesta puede omitir: el tablero se pinta igual, sin ese dato (§3.36). */
type OptionalSummaryKeys =
  | 'byWorkQueue'
  | 'breachedBreakdown'
  | 'dueSoonBreakdown'
  | 'resolvedByDay';
type DashboardSummary = Omit<AssuranceDashboardSummary, OptionalSummaryKeys> &
  Partial<Pick<AssuranceDashboardSummary, OptionalSummaryKeys>>;

function casesText(count: number, singular: string, plural: string): string {
  return `${formatInt(count)} ${count === 1 ? singular : plural}`;
}

/** Asuntos de «Requiere atención»: cada uno abre la bandeja ya filtrada (contrato §3.36). */
function buildAttentionRows(summary: DashboardSummary): AttentionRow[] {
  // El servidor puede omitir `byWorkQueue`: sin colas no hay asuntos que mostrar.
  const queues = summary.byWorkQueue;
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

/**
 * Abiertos por estado, para la franja de «Abiertos» y el panel: «En espera» es lo que falta para
 * llegar a la cola «Todos» (§3.36).
 */
function openStatusSegments(summary: DashboardSummary, all: number): StackedBarSegment[] {
  const waiting = all - summary.openCount - summary.assignedCount - summary.inProgressCount;
  // `spacer` en los cuatro, como en la prioridad: en 0 conservan su fila en la leyenda.
  return [
    { key: 'open', label: 'Abierto', value: summary.openCount, series: 'chart-1', spacer: true },
    {
      key: 'assigned',
      label: 'Asignado',
      value: summary.assignedCount,
      series: 'chart-3',
      spacer: true,
    },
    {
      key: 'inProgress',
      label: 'En progreso',
      value: summary.inProgressCount,
      series: 'chart-1-alt',
      spacer: true,
    },
    {
      key: 'waiting',
      label: 'En espera',
      value: Math.max(0, waiting),
      series: 'chart-4-strong',
      spacer: true,
    },
  ];
}

/** Desglose de dos tramos de «Vencidos» y «Por vencer». */
function pairBar(ariaLabel: string, first: [string, number], second: [string, number]) {
  return (
    <StackedBar
      size="kpi"
      ariaLabel={ariaLabel}
      segments={[
        { key: 'first', label: first[0], value: first[1], series: 'chart-1' },
        { key: 'second', label: second[0], value: second[1], series: 'chart-3' },
      ]}
    />
  );
}

function resolvedBars(days: AssuranceDashboardSummary['resolvedByDay']) {
  return (
    <DailyBars
      ariaLabel="Resueltos en los últimos 7 días"
      days={days.map((day, index) => ({
        key: day.date,
        label: index === days.length - 1 ? 'hoy' : formatDateOnlyWeekdayEsCo(day.date),
        value: day.count,
      }))}
    />
  );
}

/** La tarjeta abre su cola; el destino se dice solo al lector de pantalla (§3.33). */
function queueLink(queue: string, destination: string) {
  return {
    asChild: true,
    children: (
      <Link href={getAssuranceQueuePath(queue)}>
        <span className="sr-only">{destination}</span>
      </Link>
    ),
  } satisfies Partial<MetricCardProps>;
}

/** Una de las dos mitades del panel «Abiertos». */
function Breakdown({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-sm font-semibold text-iwana-neutral-800 dark:text-iwana-neutral-300">
        {title}
      </h3>
      {children}
    </div>
  );
}

/** Casos abiertos de hoy, por estado y por prioridad (contrato §3.36, v2.61). */
function OpenBreakdown({
  summary,
  state,
  onRetry,
}: {
  summary: DashboardSummary | null;
  state: 'loading' | 'ready' | 'error';
  onRetry: () => void;
}) {
  const rows = PRIORITY_ORDER.map((priority) => ({
    priority,
    label: ASSURANCE_TICKET_PRIORITY_LABELS[priority],
    count: summary?.byPriority[priority] ?? 0,
  }));
  const max = Math.max(...rows.map((row) => row.count));
  const all = summary?.byWorkQueue?.all;

  return (
    <Card>
      <CardHeader>
        <div className="min-w-0">
          <CardTitle as="h2">Abiertos</CardTitle>
          <CardDescription>Casos abiertos hoy</CardDescription>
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
          message="Cuando los haya, los verás aquí por estado y prioridad."
        />
      ) : (
        <CardContent className="@container">
          <div className="grid gap-5 @min-[40rem]:grid-cols-2">
            {summary && all !== undefined ? (
              <Breakdown title="Por estado">
                <StackedBar
                  size="md"
                  legend
                  ariaLabel="Casos abiertos por estado"
                  segments={openStatusSegments(summary, all)}
                />
              </Breakdown>
            ) : null}
            <Breakdown title="Por prioridad">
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
            </Breakdown>
          </div>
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
  // Solo con la lectura completa: con `read_assigned` la bandeja cuenta menos que la tarjeta.
  const canViewAllTickets = hasPermission(AccessPermissionKey.ASSURANCE_TICKETS_READ);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [readAt, setReadAt] = useState<Date | null>(null);
  const timeZone = useOptionalCompanyTimeZone();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // El proveedor cambia el objeto `user` de la misma persona (llega el nombre, o recupera la
  // sesión): solo se vuelve a pedir con otra persona o si la última lectura falló.
  const requestedForRef = useRef<string | null>(null);
  const failedRef = useRef(false);

  const load = useCallback(async () => {
    failedRef.current = false;
    setState('loading');
    setErrorMessage(null);
    try {
      setSummary(await assuranceApi.dashboard.getSummary());
      setReadAt(new Date());
      setState('ready');
    } catch (error) {
      failedRef.current = true;
      setErrorMessage(mapAssuranceError(error));
      setState('error');
    }
  }, []);

  useEffect(() => {
    if (authLoading || !user || !canViewDashboard) return;
    if (requestedForRef.current === user.id && !failedRef.current) return;
    requestedForRef.current = user.id;
    void load();
  }, [authLoading, canViewDashboard, load, user]);

  if (!authLoading && !user) return <AssuranceAccessState reason="session" />;
  if (!authLoading && !canViewDashboard) return <AssuranceAccessState reason="role" />;

  const cardState = state === 'ready' ? 'idle' : state;
  const ready = state === 'ready' && summary !== null;
  const all = ready ? (summary.byWorkQueue?.all ?? null) : null;
  const breached = ready ? summary.breachedBreakdown : undefined;
  const dueSoon = ready ? summary.dueSoonBreakdown : undefined;
  const byDay = ready ? summary.resolvedByDay : undefined;
  const metricBase = { size: 'kpi', state: cardState, onRetry: () => void load() } as const;
  const linkTo = (queue: string, destination: string) =>
    canViewAllTickets ? queueLink(queue, destination) : {};
  const metrics: [MetricCardProps, MetricCardProps, MetricCardProps, MetricCardProps] = [
    {
      ...metricBase,
      ...linkTo('all', 'Ver en la cola Todos: '),
      label: 'Abiertos',
      value: all,
      description: ready
        ? `${formatInt(summary.inProgressCount)} en progreso`
        : 'Casos sin resolver',
      visual:
        ready && all !== null ? (
          <StackedBar
            size="kpi"
            ariaLabel="Abiertos por estado"
            segments={openStatusSegments(summary, all)}
          />
        ) : null,
    },
    {
      ...metricBase,
      ...linkTo('breached', 'Ver en la cola Vencidos: '),
      label: 'Vencidos',
      value: ready ? summary.breachedCount : null,
      description: breached
        ? `${formatInt(breached.active)} sin resolver`
        : 'Plazo de atención vencido',
      visual: breached
        ? pairBar(
            'Vencidos por situación',
            ['Sin resolver', breached.active],
            ['Finalizados', breached.finished],
          )
        : null,
    },
    {
      ...metricBase,
      ...linkTo('dueSoon', 'Ver en la cola Por vencer: '),
      label: 'Por vencer',
      value: ready ? summary.atRiskCount : null,
      description: dueSoon
        ? `${formatInt(dueSoon.firstResponse)} de 1.ª respuesta`
        : 'Plazo en riesgo',
      visual: dueSoon
        ? pairBar(
            'Por vencer según el plazo',
            ['1.ª respuesta', dueSoon.firstResponse],
            ['Solución', dueSoon.resolution],
          )
        : null,
    },
    {
      ...metricBase,
      label: 'Resueltos hoy',
      value: ready ? summary.resolvedTodayCount : null,
      description: 'Desde las 00:00',
      visual: byDay?.length ? resolvedBars(byDay) : null,
    },
  ];
  // Sin la zona de la empresa no se escribe la hora (nunca la del equipo).
  const readText =
    readAt && timeZone ? ` · Última lectura a las ${formatInstantTime(readAt, timeZone)}` : '';

  return (
    <ModuleDashboard
      title="Mesa de ayuda"
      description={`Casos del equipo · Situación de hoy${readText}`}
      actions={
        <Button asChild variant="secondary" size="sm">
          <Link href={getAssuranceQueuePath('all')}>Ver todos los casos</Link>
        </Button>
      }
      metricsLabel="Indicadores de Mesa de ayuda"
      metrics={metrics}
      chart={<OpenBreakdown summary={summary} state={state} onRetry={() => void load()} />}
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
