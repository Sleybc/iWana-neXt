'use client';

import Link from 'next/link';
import {
  AlertTriangle,
  CalendarClock,
  CircleAlert,
  Crosshair,
  Info,
  MapPin,
  Route,
  Ticket,
} from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  EmptyState,
  OperationalSidePeek,
  Panel,
  SkeletonBlock,
} from '@iwana/ui';
import type { RescheduleVisitHistoryItem } from '@iwana/shared';
import type {
  EligibleAssignee,
  WfmScheduleEvent,
  ExecutionOrderDetailResponse,
  ExecutionOrderRecord,
} from '@/lib/api-client';
import { ExecutionOrderSummary } from '@/components/operations/ExecutionOrderSummary';
import type { ExecutionOrderSyncState } from '@/components/operations/ExecutionOrderSummary';
import {
  formatWfmDateRange,
  formatWfmDateTime,
  formatScheduleEventCoordinates,
  getEventReferenceLabel,
  getScheduleEventStatusLabel,
  getScheduleEventStatusVariant,
  getTechnicianDisplayName,
  getWfmWorkTypeLabel,
  getWfmWorkTypeVariant,
  isScheduleEventTerminalStatus,
} from './scheduling-ui';
import {
  formatScheduleEventLocation,
  isRestrictedValue,
  useVisitRequestFieldAccess,
  VISIT_REQUEST_RESTRICTED_LABEL,
} from './visit-request-field-access';
import { useAgendaTimeZone } from './agenda-zone';
import { describeRescheduleEntry, getRescheduleBlock } from './reschedule-visit-ui';

export type { ExecutionOrderSyncState } from '@/components/operations/ExecutionOrderSummary';

/** Historial de reagendamientos del detalle: se pide al abrir y no bloquea el resto si falla. */
export type RescheduleHistoryState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; items: readonly RescheduleVisitHistoryItem[] };

export interface ScheduleEventDrawerProps {
  open: boolean;
  event: WfmScheduleEvent | null;
  technician: EligibleAssignee | null;
  executionOrder?: ExecutionOrderRecord | ExecutionOrderDetailResponse | null;
  syncState?: ExecutionOrderSyncState;
  onOpenChange: (open: boolean) => void;
  onOpenMoveToPending?: () => void;
  onOpenReschedule?: () => void;
  /** «Cancelar visita»; la regla de cuándo se ofrece vive aquí. */
  onOpenCancel?: () => void;
  rescheduleHistory?: RescheduleHistoryState | undefined;
  onRetryRescheduleHistory?: () => void;
  /** Para nombrar al responsable anterior y al nuevo en el historial. */
  techniciansById?: ReadonlyMap<string, EligibleAssignee>;
  onOpenExecutionOrder?: () => void;
  onRefreshDetail?: () => Promise<void>;
  canReschedule: boolean;
  isLoading: boolean;
  error: string | null;
  executionOrderError?: string | null;
  workOrderWarning?: string | null;
  onRetry?: () => Promise<void>;
}

function formatChangeTimestamp(date: string, timeZone: string): string {
  try {
    return formatWfmDateTime(date, timeZone);
  } catch {
    return 'Fecha no disponible';
  }
}

/**
 * Panel lateral de Agenda — superficie de coordinación exclusivamente.
 *
 * La Agenda nunca contiene formularios de ejecución de campo, selectores genéricos
 * de estado ni controles de mutación de OT. El coordinador supervisa contexto,
 * resuelve excepciones y abre la OT cuando necesita revisar la ejecución completa.
 */
export function ScheduleEventDrawer({
  open,
  event,
  technician,
  executionOrder,
  syncState = 'synced',
  onOpenChange,
  onOpenMoveToPending,
  onOpenReschedule,
  onOpenCancel,
  rescheduleHistory,
  onRetryRescheduleHistory,
  techniciansById,
  onOpenExecutionOrder,
  onRefreshDetail,
  canReschedule,
  isLoading,
  error,
  executionOrderError = null,
  workOrderWarning = null,
  onRetry,
}: ScheduleEventDrawerProps) {
  const timeZone = useAgendaTimeZone();
  const { address: addressAllowed } = useVisitRequestFieldAccess();
  const terminalEvent = event ? isScheduleEventTerminalStatus(event.status) : true;
  const coordinatesLabel = event ? formatScheduleEventCoordinates(event) : null;
  const hasExecutionOrder = Boolean(event?.executionOrderId);
  const rescheduleBlock = event ? getRescheduleBlock(event, executionOrder) : null;
  // Sin la orden cargada no se puede saber si está en curso: no se ofrece cancelar.
  const canCancel = !rescheduleBlock && !(hasExecutionOrder && !executionOrder);
  const cancelInCourse =
    rescheduleBlock?.kind === 'enRoute' ||
    rescheduleBlock?.kind === 'inProgress' ||
    rescheduleBlock?.kind === 'orderInExecution';
  const nameOfUser = (userId: string) => {
    const user = techniciansById?.get(userId);
    return user ? getTechnicianDisplayName(user) : 'Responsable no disponible';
  };

  return (
    <OperationalSidePeek
      open={open}
      onOpenChange={onOpenChange}
      title={event?.title || 'Detalle de la visita'}
      description="Supervisa la visita, resuelve excepciones y abre la orden de trabajo cuando necesites revisar la ejecución."
      eyebrow="Agenda · coordinación"
    >
      {isLoading ? (
        <div className="space-y-4" aria-busy="true" aria-label="Cargando detalle de la visita">
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-48" />
        </div>
      ) : error ? (
        <Alert
          variant="error"
          icon={<CircleAlert />}
          live="polite"
          action={
            onRetry ? (
              <Button type="button" variant="secondary" onClick={() => void onRetry()}>
                Reintentar
              </Button>
            ) : undefined
          }
        >
          <AlertTitle>No fue posible cargar el detalle</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : !event ? (
        <EmptyState
          variant="block"
          icon={<Info />}
          title="Visita no disponible"
          message="Selecciona otra visita de la agenda para consultar su trazabilidad."
        />
      ) : (
        <div className="space-y-5">
          {/* ── Badges de encabezado ── */}
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={getWfmWorkTypeVariant(event.type)}>
              {getWfmWorkTypeLabel(event.type)}
            </Badge>
            <Badge variant={getScheduleEventStatusVariant(event.status)}>
              {getScheduleEventStatusLabel(event.status)}
            </Badge>
            {hasExecutionOrder ? <Badge variant="primary">Orden vinculada</Badge> : null}
          </div>

          {/* ── Contexto operativo ── */}
          <Panel variant="soft" title="Contexto operativo" headingLevel={3}>
            <div className="space-y-3 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
              <p className="flex items-start gap-2">
                <CalendarClock
                  className="mt-0.5 h-4 w-4 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                  aria-hidden="true"
                />
                <span>
                  {formatWfmDateRange(event.scheduledStartAt, event.scheduledEndAt, timeZone)}
                </span>
              </p>
              <p className="flex items-start gap-2">
                <Route
                  className="mt-0.5 h-4 w-4 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                  aria-hidden="true"
                />
                <span>
                  {technician ? getTechnicianDisplayName(technician) : 'Responsable no disponible'}
                </span>
              </p>
              <p className="flex items-start gap-2">
                <MapPin
                  className="mt-0.5 h-4 w-4 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                  aria-hidden="true"
                />
                <span>
                  {formatScheduleEventLocation(event, addressAllowed) || 'Ubicación no disponible'}
                </span>
              </p>
              {coordinatesLabel ? (
                <p className="flex items-start gap-2">
                  <Crosshair
                    className="mt-0.5 h-4 w-4 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                    aria-hidden="true"
                  />
                  <span>Coordenadas: {coordinatesLabel}</span>
                </p>
              ) : event && isRestrictedValue(event.latitude, addressAllowed) ? (
                <p className="flex items-start gap-2">
                  <Crosshair
                    className="mt-0.5 h-4 w-4 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                    aria-hidden="true"
                  />
                  <span>Coordenadas: {VISIT_REQUEST_RESTRICTED_LABEL}</span>
                </p>
              ) : null}
              <p className="flex items-start gap-2">
                <Ticket
                  className="mt-0.5 h-4 w-4 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                  aria-hidden="true"
                />
                <span>{getEventReferenceLabel(event)}</span>
              </p>
            </div>
            {event.description?.trim() ? (
              <p className="mt-4 rounded-2xl border border-line bg-white px-4 py-3 text-sm text-iwana-neutral-800 dark:border-dark-border dark:bg-dark-surface-2 dark:text-iwana-neutral-300">
                {event.description}
              </p>
            ) : null}
          </Panel>

          {workOrderWarning ? (
            <Alert variant="warning" icon={<AlertTriangle />} live="polite">
              <AlertTitle>Orden de trabajo no disponible</AlertTitle>
              <AlertDescription>{workOrderWarning}</AlertDescription>
            </Alert>
          ) : null}

          {/* ── Siguiente acción de coordinación ── */}
          <Panel
            title="Siguiente acción"
            headingLevel={3}
            actions={
              canReschedule && !terminalEvent ? (
                <>
                  {onOpenReschedule && !rescheduleBlock ? (
                    <Button type="button" data-reschedule-trigger onClick={onOpenReschedule}>
                      Reagendar
                    </Button>
                  ) : null}
                  {onOpenMoveToPending ? (
                    <Button type="button" variant="secondary" onClick={onOpenMoveToPending}>
                      Mover a pendientes
                    </Button>
                  ) : null}
                  {onOpenCancel && canCancel ? (
                    <Button
                      type="button"
                      variant="secondary"
                      data-cancel-visit-trigger
                      onClick={onOpenCancel}
                    >
                      Cancelar visita
                    </Button>
                  ) : null}
                </>
              ) : undefined
            }
          >
            <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {canReschedule && rescheduleBlock?.kind === 'overdue' ? (
                <>
                  Esta visita venció sin cierre. Decide qué hacer en{' '}
                  <Button asChild variant="link" inline>
                    <Link href="/dashboard/scheduling/unrealized-visits">Visitas sin realizar</Link>
                  </Button>
                  .
                </>
              ) : canReschedule && rescheduleBlock ? (
                rescheduleBlock.message
              ) : terminalEvent ? (
                'La visita está cerrada y solo puede consultarse.'
              ) : (
                'Elige una acción de coordinación para mantener la visita al día.'
              )}
            </p>
            {canReschedule && onOpenCancel && cancelInCourse ? (
              <p className="mt-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                La visita ya está en progreso y no se puede cancelar.
              </p>
            ) : null}
          </Panel>

          {/* ── Resumen de la orden de trabajo ── */}
          <Panel
            title="Orden vinculada — qué aporta"
            headingLevel={3}
            description="Solo lo que la orden añade o cambia respecto a la visita. Ventana, sitio y responsable se coordinan en Contexto operativo arriba."
          >
            <ExecutionOrderSummary
              order={executionOrder ?? null}
              availability={
                hasExecutionOrder ? (executionOrder ? 'linked' : 'unavailable') : 'unlinked'
              }
              error={executionOrderError}
              syncState={syncState}
              readonly
              variant="agenda-compact"
              canOpen={hasExecutionOrder && Boolean(onOpenExecutionOrder)}
              {...(onRefreshDetail ? { onRefreshDetail } : {})}
              {...(executionOrderError && onRetry ? { onRetry } : {})}
              {...(hasExecutionOrder && onOpenExecutionOrder
                ? { onOpen: onOpenExecutionOrder }
                : {})}
            />
          </Panel>

          {/* ── Excepciones ── */}
          {syncState !== 'synced' ? (
            <Alert variant="warning" icon={<AlertTriangle />} live="polite">
              <AlertTitle>Sincronización pendiente</AlertTitle>
              <AlertDescription>
                {syncState === 'stale'
                  ? 'Los datos de la orden pueden estar desactualizados. Actualiza para ver el estado vigente.'
                  : syncState === 'conflict'
                    ? 'La orden cambió en el servidor. Revisa la versión vigente antes de decidir.'
                    : syncState === 'error'
                      ? 'No pudimos sincronizar la orden. Intenta de nuevo más tarde.'
                      : 'Actualización pendiente. Última sincronización puede no reflejar el estado actual.'}
              </AlertDescription>
            </Alert>
          ) : null}

          {/* ── Historial de cambios — compacto ── */}
          <Panel title="Historial de cambios" headingLevel={3}>
            <div className="space-y-0.5 text-xs leading-4 text-iwana-neutral-700 dark:text-iwana-neutral-400">
              <p>
                Creado: {formatChangeTimestamp(event.createdAt ?? event.scheduledStartAt, timeZone)}
              </p>
              <p>
                Última modificación:{' '}
                {formatChangeTimestamp(event.updatedAt ?? event.scheduledStartAt, timeZone)}
              </p>
              <p>
                Tipo: {getWfmWorkTypeLabel(event.type)} · Estado:{' '}
                {getScheduleEventStatusLabel(event.status)}
              </p>
              {event.assignedUserId ? (
                <p className="truncate">
                  Responsable:{' '}
                  {technician ? getTechnicianDisplayName(technician) : 'Responsable no disponible'}
                </p>
              ) : null}
            </div>
            {rescheduleHistory?.status === 'ready' && rescheduleHistory.items.length > 0 ? (
              <ul
                aria-label="Reagendamientos"
                className="mt-3 space-y-2 border-t border-line-subtle pt-3 text-xs leading-4 text-iwana-neutral-700 dark:text-iwana-neutral-400"
              >
                {rescheduleHistory.items.map((entry) => (
                  <li key={entry.id}>
                    {describeRescheduleEntry(entry, timeZone, nameOfUser).map((line) => (
                      <p key={line}>{line}</p>
                    ))}
                  </li>
                ))}
              </ul>
            ) : null}
            {rescheduleHistory?.status === 'loading' ? (
              <p
                aria-busy="true"
                className="mt-3 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
              >
                Cargando reagendamientos…
              </p>
            ) : null}
            {rescheduleHistory?.status === 'error' ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                <span>No pudimos cargar el historial de reagendamientos.</span>
                {onRetryRescheduleHistory ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={onRetryRescheduleHistory}
                  >
                    Volver a cargar
                  </Button>
                ) : null}
              </div>
            ) : null}
          </Panel>
        </div>
      )}
    </OperationalSidePeek>
  );
}
