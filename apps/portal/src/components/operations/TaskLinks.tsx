// «Vínculos» del detalle (spec 2027-01-01 §6.3): caso, visita y orden, solo si existen o se pueden
// pedir, y con enlace según permiso.
'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button, Card, CardContent, SkeletonBlock } from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import {
  getTicketExecutionOrderHref,
  getTicketVisitHref,
  isUuid,
} from '@/components/assurance/assurance-ticket-links';
import { getAssuranceTicketPath } from '@/components/assurance/assurance-routes';
import {
  getScheduledEventId,
  getVisitRequestStatusLabel,
} from '@/components/scheduling/pending-visits-ui';
import type { OperationalTaskRecord, WfmVisitRequest } from '@/lib/api-client';
import { getExecutionOrderStateLabel } from './execution-order-state-label';
import type { BlockQuery, TaskDetailData } from './use-task-detail-data';

const LINK_CLASS_NAME =
  'rounded-md text-sm font-semibold text-iwana-secondary-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:text-iwana-secondary-300';

export function getTaskVisitHref(
  visit: WfmVisitRequest | null,
  hasPermission: Parameters<typeof getTicketVisitHref>[1],
): string | null {
  return visit ? getTicketVisitHref(visit.id, hasPermission, getScheduledEventId(visit)) : null;
}

export function TaskLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className={LINK_CLASS_NAME}>
      {children}
    </Link>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <dt className="w-32 shrink-0 text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {label}
      </dt>
      <dd className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-iwana-primary dark:text-white/90">
        {children}
      </dd>
    </div>
  );
}

function BlockState({ query, name }: { query: BlockQuery<unknown>; name: string }) {
  if (query.status === 'loading') {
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
      <Button type="button" variant="secondary" size="sm" onClick={query.reload}>
        Reintentar
      </Button>
    </>
  );
}

export interface TaskLinksProps {
  task: OperationalTaskRecord;
  data: TaskDetailData;
  caseNumber: string | null;
  canRequestVisit: boolean;
}

export function TaskLinks({ task, data, caseNumber, canRequestVisit }: TaskLinksProps) {
  const { hasPermission } = usePermissions();
  const { visit, orders } = data;
  const visitHref = getTaskVisitHref(visit.data, hasPermission);
  const order = orders.data?.current ?? null;
  const orderHref = getTicketExecutionOrderHref(order?.id, hasPermission);
  const totalOrders = orders.data?.total ?? 0;

  const showVisit =
    visit.status === 'loading' ||
    visit.status === 'error' ||
    (visit.status === 'ready' && (visit.data !== null || canRequestVisit));
  const showOrder = orders.status === 'error' || order !== null;
  if (!task.ticketId && !showVisit && !showOrder) return null;

  return (
    <Card>
      <CardContent>
        <h3 className="mb-2 text-sm font-semibold text-iwana-primary dark:text-white/90">
          Vínculos
        </h3>
        <dl className="space-y-3">
          {task.ticketId ? (
            <Row label="Caso">
              {caseNumber && isUuid(task.ticketId) ? (
                <TaskLink href={getAssuranceTicketPath(task.ticketId)}>
                  <span className="font-mono">{caseNumber}</span>
                </TaskLink>
              ) : (
                'Caso vinculado'
              )}
            </Row>
          ) : null}
          {showVisit ? (
            <Row label="Visita">
              {visit.status !== 'ready' ? (
                <BlockState query={visit} name="la visita" />
              ) : visit.data ? (
                <>
                  <span>{getVisitRequestStatusLabel(visit.data.status)}</span>
                  {visitHref ? <TaskLink href={visitHref}>Ver visita</TaskLink> : null}
                </>
              ) : (
                'Sin solicitud'
              )}
            </Row>
          ) : null}
          {showOrder ? (
            <Row label="Orden de trabajo">
              {orders.status === 'error' || !order ? (
                <BlockState query={orders} name="la orden" />
              ) : (
                <>
                  <span>
                    <span className="font-mono">{order.number}</span> (
                    {getExecutionOrderStateLabel(order).label})
                  </span>
                  {orderHref ? <TaskLink href={orderHref}>Abrir orden</TaskLink> : null}
                  {totalOrders > 1 && isUuid(task.id) ? (
                    <TaskLink
                      href={`/dashboard/operations/execution-orders?queue=ALL&taskId=${encodeURIComponent(task.id)}`}
                    >
                      Ver las {totalOrders} órdenes
                    </TaskLink>
                  ) : null}
                </>
              )}
            </Row>
          ) : null}
        </dl>
      </CardContent>
    </Card>
  );
}
