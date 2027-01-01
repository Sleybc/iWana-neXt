// «Vínculos» del detalle (spec 2027-01-01 §6.3): caso, visita y orden, solo si existen o se pueden
// pedir. Es enlace solo lo que el servidor entrega con identificador; lo que la persona no puede
// ver (`HIDDEN`) no se pinta, salvo el caso que la tarea ya declara.
'use client';

import Link from 'next/link';
import { useEffect, useRef, type ReactNode, type Ref } from 'react';
import { Button, Card, CardContent, SkeletonBlock } from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import {
  getTicketExecutionOrderHref,
  getTicketVisitHref,
  isUuid,
} from '@/components/assurance/assurance-ticket-links';
import { getAssuranceTicketPath } from '@/components/assurance/assurance-routes';
import { getVisitRequestStatusLabel } from '@/components/scheduling/pending-visits-ui';
import { getScheduleEventStatusLabel } from '@/components/scheduling/scheduling-ui';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import type { OperationalTaskRecord } from '@/lib/api-client';
import { getExecutionOrderStateLabel } from './execution-order-state-label';
import { formatTaskDateTime } from './operations-labels';
import { taskTypeAllowsVisit } from './task-detail-actions';
import type { TaskDetailData, TaskLinkBlocks, TaskLinkKey } from './use-task-detail-data';

const LINK_CLASS_NAME =
  'rounded-md text-sm font-semibold text-iwana-secondary-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:text-iwana-secondary-300';

export function getTaskVisitHref(
  visit: TaskLinkBlocks['visit'],
  hasPermission: Parameters<typeof getTicketVisitHref>[1],
): string | null {
  return visit.state === 'FOUND'
    ? getTicketVisitHref(visit.visitRequestId, hasPermission, visit.scheduleEventId)
    : null;
}

export function TaskLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className={LINK_CLASS_NAME}>
      {children}
    </Link>
  );
}

function Row({
  label,
  rowRef,
  busy = false,
  children,
}: {
  label: string;
  rowRef: Ref<HTMLElement>;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <dt className="w-32 shrink-0 text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {label}
      </dt>
      {/* Enfocable solo por código: recibe el foco mientras se reintenta su consulta. */}
      <dd
        ref={rowRef}
        tabIndex={-1}
        aria-busy={busy || undefined}
        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-iwana-primary rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:text-white/90"
      >
        {children}
      </dd>
    </div>
  );
}

/** Carga o fallo de un bloque; reintentar solo repite el suyo. */
function BlockState({
  loading,
  name,
  onRetry,
}: {
  loading: boolean;
  name: string;
  onRetry: () => void;
}) {
  if (loading) {
    return (
      <>
        <span className="sr-only">Cargando…</span>
        <SkeletonBlock aria-hidden="true" className="h-5 w-40 rounded-md" />
      </>
    );
  }
  return (
    <>
      <span role="alert">No pudimos consultar {name}</span>
      <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
        Reintentar
      </Button>
    </>
  );
}

export interface TaskLinksProps {
  task: OperationalTaskRecord;
  data: TaskDetailData;
  canRequestVisit: boolean;
  /** Destino del foco cuando un reintento hace desaparecer su fila. */
  onRowGone: () => void;
}

export function TaskLinks({ task, data, canRequestVisit, onRowGone }: TaskLinksProps) {
  const { hasPermission } = usePermissions();
  const timeZone = useOptionalCompanyTimeZone();
  const { visit, executionOrder: order, supportTicket } = data.links;
  const rowRefs = useRef<Partial<Record<TaskLinkKey, HTMLElement | null>>>({});
  const retriedRef = useRef(new Set<TaskLinkKey>());
  const rowRef = (key: TaskLinkKey) => (node: HTMLElement | null) => {
    rowRefs.current[key] = node;
  };
  // El botón se desmonta al cargar: el foco espera en la fila, que no se mueve.
  const retry = (key: TaskLinkKey) => {
    retriedRef.current.add(key);
    rowRefs.current[key]?.focus();
    data.reloadLinks([key]);
  };

  useEffect(() => {
    for (const key of retriedRef.current) {
      const { state } = data.links[key];
      if (state === 'LOADING') continue;
      retriedRef.current.delete(key);
      const row = rowRefs.current[key];
      // Solo si la persona sigue donde se la dejó: no se roba el foco.
      const active = document.activeElement;
      if (active !== document.body && !(row && active === row)) continue;
      if (!row) onRowGone();
      else
        (row.querySelector<HTMLElement>(state === 'UNAVAILABLE' ? 'button' : 'a') ?? row).focus();
    }
  }, [data.links, onRowGone]);

  const visitHref = getTaskVisitHref(visit, hasPermission);
  const orderHref =
    order.state === 'FOUND' ? getTicketExecutionOrderHref(order.id, hasPermission) : null;

  const showCase =
    supportTicket.state === 'FOUND' || Boolean(task.ticketId && supportTicket.state !== 'NONE');
  const showVisit =
    visit.state === 'FOUND' ||
    (visit.state === 'NONE' && canRequestVisit) ||
    ((visit.state === 'LOADING' || visit.state === 'UNAVAILABLE') &&
      taskTypeAllowsVisit(task.type));
  // En la primera carga no se reserva fila: la tarea puede no tener orden.
  const showOrder =
    order.state === 'FOUND' ||
    order.state === 'UNAVAILABLE' ||
    (order.state === 'LOADING' && Boolean(order.retry));
  if (!showCase && !showVisit && !showOrder) return null;

  return (
    <Card>
      <CardContent>
        <h3 className="mb-2 text-sm font-semibold text-iwana-primary dark:text-white/90">
          Vínculos
        </h3>
        <dl className="space-y-3">
          {showCase ? (
            <Row
              label="Caso"
              rowRef={rowRef('supportTicket')}
              busy={supportTicket.state === 'LOADING'}
            >
              {supportTicket.state === 'LOADING' || supportTicket.state === 'UNAVAILABLE' ? (
                <BlockState
                  loading={supportTicket.state === 'LOADING'}
                  name="el caso"
                  onRetry={() => retry('supportTicket')}
                />
              ) : supportTicket.state === 'FOUND' && isUuid(supportTicket.id) ? (
                <TaskLink href={getAssuranceTicketPath(supportTicket.id)}>
                  <span className="font-mono">{supportTicket.number}</span>
                </TaskLink>
              ) : (
                'Caso vinculado'
              )}
            </Row>
          ) : null}
          {showVisit ? (
            <Row label="Visita" rowRef={rowRef('visit')} busy={visit.state === 'LOADING'}>
              {visit.state === 'LOADING' || visit.state === 'UNAVAILABLE' ? (
                <BlockState
                  loading={visit.state === 'LOADING'}
                  name="la visita"
                  onRetry={() => retry('visit')}
                />
              ) : visit.state === 'FOUND' ? (
                <>
                  <span>
                    {visit.appointmentStatus
                      ? getScheduleEventStatusLabel(visit.appointmentStatus)
                      : visit.requestStatus
                        ? getVisitRequestStatusLabel(visit.requestStatus)
                        : 'Sin cita vigente'}
                    {visit.scheduledStartAt
                      ? ` · ${formatTaskDateTime(visit.scheduledStartAt, timeZone)}`
                      : ''}
                  </span>
                  {visitHref ? <TaskLink href={visitHref}>Ver visita</TaskLink> : null}
                </>
              ) : (
                'Sin solicitud'
              )}
            </Row>
          ) : null}
          {showOrder ? (
            <Row
              label="Orden de trabajo"
              rowRef={rowRef('executionOrder')}
              busy={order.state === 'LOADING'}
            >
              {order.state === 'FOUND' ? (
                <>
                  <span>
                    <span className="font-mono">{order.number}</span> (
                    {getExecutionOrderStateLabel({ status: order.status }).label})
                  </span>
                  {orderHref ? <TaskLink href={orderHref}>Abrir orden</TaskLink> : null}
                  {(order.total ?? 0) > 1 && isUuid(task.id) ? (
                    <TaskLink
                      href={`/dashboard/operations/execution-orders?queue=ALL&taskId=${encodeURIComponent(task.id)}`}
                    >
                      Ver las {order.total} órdenes
                    </TaskLink>
                  ) : null}
                </>
              ) : (
                <BlockState
                  loading={order.state === 'LOADING'}
                  name="la orden"
                  onRetry={() => retry('executionOrder')}
                />
              )}
            </Row>
          ) : null}
        </dl>
      </CardContent>
    </Card>
  );
}
