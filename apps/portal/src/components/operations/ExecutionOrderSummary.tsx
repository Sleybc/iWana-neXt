import Link from 'next/link';
import { useId } from 'react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  DescriptionItem,
  DescriptionList,
  ProgressMeter,
  SkeletonBlock,
  Alert,
  AlertTitle,
  AlertDescription,
  EmptyState,
} from '@iwana/ui';
import { ExecutionOrderStatus } from '@iwana/shared';
import type { ExecutionOrderDetailResponse, ExecutionOrderRecord } from '@/lib/api-client';
import { EXECUTION_ORDER_WORK_TYPE_LABELS, formatTaskDateTime } from './operations-labels';
import { executionOrderHistoryLine } from './execution-order-command-copy';
import { ExecutionOrderStatusBadge } from './ExecutionOrderStatusBadge';
import { getExecutionOrderStateLabel } from './execution-order-state-label';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import { dayKeyOf, formatInstant } from '@/lib/agenda-time';
import {
  executionOrderSourceTicketHref,
  executionOrderSubscriberHref,
  executionOrderVisitHref,
} from './execution-order-links';
import { getExecutionOrderCompletionDisplay } from './execution-order-view';
import { getExecutionOrderWindowAbsence } from './execution-order-window-copy';

type SummaryOrder = ExecutionOrderDetailResponse | ExecutionOrderRecord;
export type ExecutionOrderAvailability = 'linked' | 'unlinked' | 'unavailable';
export type { ExecutionOrderSyncState } from './execution-order-sync-copy';
import {
  syncCopy,
  toSummarySyncState,
  type ExecutionOrderSyncState,
} from './execution-order-sync-copy';
import { AlertCircle, CheckCircle2, AlertTriangle, Info } from 'lucide-react';

/** `console`: datos de la consola; número y tipo de trabajo ya van en la cabecera del panel. */
export type ExecutionOrderSummaryVariant = 'full' | 'agenda-compact' | 'console';

export interface ExecutionOrderSummaryProps {
  order: SummaryOrder | null;
  loading?: boolean;
  error?: string | null;
  successMessage?: string | null;
  availability?: ExecutionOrderAvailability;
  syncState?: ExecutionOrderSyncState | undefined;
  readonly?: boolean;
  canOpen?: boolean;
  variant?: ExecutionOrderSummaryVariant;
  hideProgress?: boolean;
  onOpen?: () => void;
  onRefreshDetail?: () => void | Promise<void>;
  onRetry?: () => void;
}

function isDetail(order: SummaryOrder): order is ExecutionOrderDetailResponse {
  return 'number' in order;
}

function detailSyncState(order: SummaryOrder): ExecutionOrderSyncState | undefined {
  if (!isDetail(order)) return 'synced';

  return toSummarySyncState(order.syncState);
}

export function ExecutionOrderSummary({
  order,
  availability = 'linked',
  syncState,
  readonly = true,
  canOpen = true,
  variant = 'full',
  hideProgress = false,
  onOpen,
  onRefreshDetail,
  loading = false,
  error = null,
  successMessage = null,
  onRetry,
}: ExecutionOrderSummaryProps) {
  const windowHelpId = useId();
  const timeZone = useOptionalCompanyTimeZone();
  if (loading) {
    return (
      <section
        aria-label="Cargando resumen de la orden de trabajo"
        aria-busy="true"
        className="space-y-3"
      >
        <SkeletonBlock className="h-7 w-2/3" />
        <SkeletonBlock className="h-28 w-full" />
        <SkeletonBlock className="h-5 w-full" />
      </section>
    );
  }

  if (error) {
    return (
      <Alert
        variant="error"
        icon={<AlertCircle />}
        live="assertive"
        action={onRetry ? <Button onClick={onRetry}>Reintentar</Button> : undefined}
      >
        <AlertTitle>No fue posible cargar el resumen</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }

  if (successMessage) {
    return (
      <div className="space-y-4">
        <Alert variant="success" icon={<CheckCircle2 />} live="polite">
          <AlertTitle>Operación completada</AlertTitle>
          <AlertDescription>{successMessage}</AlertDescription>
        </Alert>
        {order ? (
          <ExecutionOrderSummary
            order={order}
            availability={availability}
            {...(syncState !== undefined ? { syncState } : {})}
            readonly={readonly}
            canOpen={canOpen}
            variant={variant}
            {...(onOpen ? { onOpen } : {})}
          />
        ) : null}
      </div>
    );
  }

  if (availability === 'unlinked') {
    return (
      <Alert
        variant="warning"
        icon={<AlertTriangle />}
        live="assertive"
        action={
          onRefreshDetail ? (
            <Button type="button" onClick={() => void onRefreshDetail()}>
              Actualizar detalle
            </Button>
          ) : undefined
        }
      >
        <AlertTitle>Visita sin orden vinculada</AlertTitle>
        <AlertDescription>
          {onRefreshDetail
            ? 'La visita todavía no tiene una orden de trabajo asociada. Actualiza el detalle para consultar el vínculo más reciente.'
            : 'La visita todavía no tiene una orden de trabajo asociada. No hay una acción para actualizar el detalle disponible en este momento.'}
        </AlertDescription>
      </Alert>
    );
  }
  if (availability === 'unavailable') {
    return (
      <Alert
        variant="error"
        icon={<AlertCircle />}
        live="polite"
        action={
          onRetry ? (
            <Button onClick={onRetry}>Reintentar</Button>
          ) : onRefreshDetail ? (
            <Button type="button" onClick={() => void onRefreshDetail()}>
              Actualizar detalle
            </Button>
          ) : canOpen && onOpen ? (
            <Button type="button" variant="secondary" onClick={onOpen}>
              Abrir orden de trabajo
            </Button>
          ) : undefined
        }
      >
        <AlertTitle>Orden no disponible</AlertTitle>
        <AlertDescription>
          {onRetry
            ? 'No fue posible consultar la orden de trabajo. Intenta de nuevo más tarde.'
            : 'No fue posible consultar la orden de trabajo. La información estará disponible cuando se actualice el detalle.'}
        </AlertDescription>
      </Alert>
    );
  }
  if (!order) {
    return (
      <EmptyState
        variant="block"
        icon={<Info />}
        title="Aún no hay una orden de trabajo"
        message="La visita todavía no tiene una orden de trabajo asociada."
      />
    );
  }

  const number = isDetail(order) ? order.number : order.executionOrderNumber;
  const status = order.status;
  const state = getExecutionOrderStateLabel({
    status,
    result: order.result,
    annulled: isDetail(order) && order.annulled,
  });
  const workType = EXECUTION_ORDER_WORK_TYPE_LABELS[order.workType] ?? 'Trabajo operativo';
  const window = isDetail(order)
    ? order.schedule.window
    : order.plannedWindowStartAt && order.plannedWindowEndAt
      ? { startAt: order.plannedWindowStartAt, endAt: order.plannedWindowEndAt }
      : null;
  const windowAbsence = getExecutionOrderWindowAbsence(status);
  const site = isDetail(order)
    ? order.site.label || order.site.address
    : order.customerDisplayLabel;
  const assignee = isDetail(order)
    ? order.assignee?.displayLabel
    : order.assignedTechnicianId
      ? 'Responsable asignado'
      : undefined;
  const completion = isDetail(order)
    ? getExecutionOrderCompletionDisplay(order.completion)
    : status === ExecutionOrderStatus.COMPLETED ||
        status === ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS
      ? { value: 100, label: '100%', isComplete: true }
      : { value: 0, label: '0%', isComplete: false };
  const template = isDetail(order)
    ? order.template
      ? // En la consola no se repite la versión que el nombre ya trae.
        variant === 'console' && order.template.label.endsWith(` v${order.template.version}`)
        ? order.template.label
        : `${order.template.label} · v${order.template.version}`
      : 'Plantilla no disponible'
    : 'Plantilla de instalación aplicada';
  const formatWindowPoint = (value: string) => formatTaskDateTime(value, timeZone);
  const resolvedSyncState = syncState ?? detailSyncState(order);
  // En la consola, si la ventana empieza y termina el mismo día el fin es solo la hora.
  const formatConsoleWindowEnd = (startAt: string, endAt: string) =>
    timeZone && dayKeyOf(startAt, timeZone) === dayKeyOf(endAt, timeZone)
      ? formatInstant(endAt, timeZone, { timeStyle: 'short' })
      : formatWindowPoint(endAt);

  const isAgendaCompact = variant === 'agenda-compact';
  if (variant === 'console') {
    // P2 (spec §3 G–H): cliente y enlaces solo si el campo llega; nunca se sustituye
    // el cliente por el sitio ni por otra etiqueta.
    const subscriber = isDetail(order) ? (order.subscriber ?? null) : null;
    const subscriberName = subscriber?.displayName?.trim() || null;
    const subscriberHref = executionOrderSubscriberHref(subscriber);
    const serviceAddress = subscriber
      ? [subscriber.serviceAddress?.trim(), subscriber.municipality?.trim()]
          .filter((part): part is string => Boolean(part))
          .join(', ') || null
      : null;
    const ticket = isDetail(order) ? (order.sourceTicket ?? null) : null;
    const ticketHref = executionOrderSourceTicketHref(ticket);
    const visitHref = isDetail(order)
      ? executionOrderVisitHref(order.visit ?? null, order.schedule.window?.startAt, timeZone)
      : null;
    const historyRetention = isDetail(order) ? order.historyRetention : null;
    return (
      <section aria-label="Resumen de la orden de trabajo" className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <ExecutionOrderStatusBadge
            order={{ status, result: order.result, annulled: isDetail(order) && order.annulled }}
            size="md"
          />
          {ticketHref || visitHref ? (
            <span className="ml-auto flex flex-wrap items-center gap-x-4">
              {ticketHref && ticket ? (
                <Button asChild variant="link">
                  <Link href={ticketHref}>Ticket {ticket.number}</Link>
                </Button>
              ) : null}
              {visitHref ? (
                <Button asChild variant="link">
                  <Link href={visitHref}>Ver visita en la agenda</Link>
                </Button>
              ) : null}
            </span>
          ) : null}
        </div>
        <Card density="compact" className="@container">
          <CardContent>
            <h3 className="mb-2 text-sm font-semibold text-iwana-primary dark:text-white/90">
              Datos clave
            </h3>
            <DescriptionList className="gap-x-4 gap-y-2 @2xl:grid-cols-4">
              {subscriber ? (
                <DescriptionItem label="Cliente" className="min-w-0 [overflow-wrap:anywhere]">
                  {subscriberHref ? (
                    <Button asChild variant="link">
                      <Link href={subscriberHref}>
                        {subscriberName ?? 'Ver ficha del suscriptor'}
                      </Link>
                    </Button>
                  ) : (
                    (subscriberName ?? 'Sin nombre disponible')
                  )}
                </DescriptionItem>
              ) : null}
              {serviceAddress ? (
                <DescriptionItem label="Dirección" className="min-w-0 [overflow-wrap:anywhere]">
                  {serviceAddress}
                </DescriptionItem>
              ) : null}
              <DescriptionItem label="Sitio" className="min-w-0 [overflow-wrap:anywhere]">
                {site ?? 'Sitio autorizado'}
              </DescriptionItem>
              <DescriptionItem
                label="Ventana planificada"
                secondary={
                  !window && windowAbsence.help ? (
                    <span id={windowHelpId}>{windowAbsence.help}</span>
                  ) : undefined
                }
              >
                <span aria-describedby={!window && windowAbsence.help ? windowHelpId : undefined}>
                  {window
                    ? `${formatWindowPoint(window.startAt)} – ${formatConsoleWindowEnd(window.startAt, window.endAt)}`
                    : windowAbsence.label}
                </span>
              </DescriptionItem>
              <DescriptionItem label="Responsable" className="min-w-0 [overflow-wrap:anywhere]">
                {assignee ?? 'Sin responsable asignado'}
              </DescriptionItem>
              <DescriptionItem label="Plantilla" className="min-w-0 [overflow-wrap:anywhere]">
                {template}
              </DescriptionItem>
            </DescriptionList>
            {historyRetention ? (
              <p className="mt-2 border-t border-line-subtle pt-2 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {executionOrderHistoryLine(historyRetention, timeZone)}
              </p>
            ) : null}
          </CardContent>
        </Card>
        {/* Solo se ve si hay algo que avisar. */}
        {resolvedSyncState !== 'synced' ? (
          <p role="status" className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {syncCopy(resolvedSyncState)}
          </p>
        ) : null}
      </section>
    );
  }

  return (
    <section aria-label="Resumen de la orden de trabajo" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="neutral">
          <span className="font-mono">{number}</span>
        </Badge>
        <Badge variant="primary">{workType}</Badge>
        <Badge variant={state.variant}>{state.label}</Badge>
      </div>
      {isAgendaCompact ? (
        <div className="rounded-2xl border border-line bg-iwana-surface-soft p-4 text-sm dark:bg-dark-surface-3">
          <p className="portal-eyebrow-muted">Plantilla</p>
          <p className="mt-1 text-iwana-neutral-800 dark:text-iwana-neutral-300">{template}</p>
          <p className="mt-2 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Ventana, sitio y responsable se coordinan en Contexto operativo arriba.
          </p>
        </div>
      ) : (
        <div className="grid gap-3 rounded-2xl border border-line bg-iwana-surface-soft p-4 text-sm dark:bg-dark-surface-3 md:grid-cols-2">
          <div>
            <p className="portal-eyebrow-muted">Sitio</p>
            <p className="mt-1 font-medium text-iwana-primary dark:text-white/90">
              {site ?? 'Sitio autorizado'}
            </p>
          </div>
          <div>
            <p className="portal-eyebrow-muted">Ventana planificada</p>
            <p className="mt-1 text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {window ? (
                <>
                  {formatWindowPoint(window.startAt)} – {formatWindowPoint(window.endAt)}
                </>
              ) : (
                windowAbsence.label
              )}
            </p>
            {!window && windowAbsence.help ? (
              <p className="mt-1 text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                {windowAbsence.help}
              </p>
            ) : null}
          </div>
          <div>
            <p className="portal-eyebrow-muted">Responsable</p>
            <p className="mt-1 text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {assignee ?? 'Sin responsable asignado'}
            </p>
          </div>
          <div>
            <p className="portal-eyebrow-muted">Plantilla</p>
            <p className="mt-1 text-iwana-neutral-800 dark:text-iwana-neutral-300">{template}</p>
          </div>
        </div>
      )}
      {!hideProgress && (
        <>
          <ProgressMeter
            value={completion.value}
            label="Requisitos de instalación"
            ariaLabel="Avance de requisitos de instalación"
          />
          <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {completion.label} requisitos completados
          </p>
        </>
      )}
      <p role="status" className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {syncCopy(resolvedSyncState)}
      </p>
      {canOpen && onOpen ? (
        <Button type="button" variant="secondary" onClick={onOpen}>
          Abrir orden de trabajo
        </Button>
      ) : null}
    </section>
  );
}
