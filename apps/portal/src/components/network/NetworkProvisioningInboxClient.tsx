'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AccessPermissionKey, ExecutionOrderStatus } from '@iwana/shared';
import type {
  ControlMethod,
  ControlParams,
  Ipv4NetworkDto,
  ProvisioningInboxQueue,
  ProvisioningInboxRowDto,
  ProvisioningOrderContextDto,
  RouterDto,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  DescriptionItem,
  DescriptionList,
  EmptyState,
  Input,
  Panel,
  Select,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePager,
  TableRow,
  TableSkeletonRows,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@iwana/ui';
import { ExternalLink } from 'lucide-react';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useArrivalFocus } from '@/components/shared/arrival-focus';
import { buildRegularizeHref, NETWORK_PATHS } from '@/components/network/network-return-to';
import {
  collectListPages,
  EMPTY_LIST_META,
  listPageWindow,
  normalizeListMeta,
} from '@/lib/list-meta';
import { ApiError, networkApi } from '@/lib/api-client';
import {
  formatNetworkDate,
  getCommercialActivationPendingLabel,
  getControlMethodProductLabel,
  getProvisioningErrorMessage,
  getProvisioningStatusLabel,
  NETWORK_PROVISIONING_COPY,
} from './network-provisioning-labels';
import { EXECUTION_ORDER_STATUS_LABELS } from '@/components/operations/operations-labels';

const QUEUES: readonly ProvisioningInboxQueue[] = [
  'IN_EXECUTION',
  'FAILED',
  'CLOSED_UNPROVISIONED',
  'COMMERCIAL_PENDING',
];
const QUEUE_LABELS: Record<ProvisioningInboxQueue, string> = {
  IN_EXECUTION: 'En ejecución',
  FAILED: 'Sin aprovisionar',
  CLOSED_UNPROVISIONED: 'Cerradas sin aprovisionar',
  COMMERCIAL_PENDING: 'Activación comercial pendiente',
};
const EMPTY_LABELS: Record<ProvisioningInboxQueue, string> = {
  IN_EXECUTION: 'No hay instalaciones en ejecución pendientes.',
  FAILED: 'No hay servicios sin aprovisionar.',
  CLOSED_UNPROVISIONED: 'No hay instalaciones cerradas pendientes.',
  COMMERCIAL_PENDING: 'No hay activaciones comerciales pendientes.',
};
const LIMIT = 20;
const CATALOG_LIMIT = 100;

function parseQueue(value: string | null): ProvisioningInboxQueue {
  return QUEUES.find((queue) => queue === value) ?? 'IN_EXECUTION';
}

function parsePage(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : 1;
}

function queueErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 403)
    return NETWORK_PROVISIONING_COPY.inboxDenied;
  return NETWORK_PROVISIONING_COPY.inboxLoadError;
}

function toExecutionOrderStatus(status: ExecutionOrderStatus): string {
  return EXECUTION_ORDER_STATUS_LABELS[status] ?? 'Estado de la orden no disponible';
}

export function NetworkProvisioningInboxClient() {
  const { hasPermission } = usePermissions();
  const canRegularize = hasPermission(AccessPermissionKey.NETWORK_PROVISIONING_REGULARIZE);
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queue = parseQueue(searchParams.get('queue'));
  const page = parsePage(searchParams.get('page'));
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  useArrivalFocus(headingRef);
  const [rowsByQueue, setRowsByQueue] = useState<
    Partial<Record<ProvisioningInboxQueue, ProvisioningInboxRowDto[]>>
  >({});
  const [metaByQueue, setMetaByQueue] = useState<
    Partial<Record<ProvisioningInboxQueue, ReturnType<typeof normalizeListMeta>>>
  >({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const rows = rowsByQueue[queue] ?? [];
  const meta = metaByQueue[queue] ?? EMPTY_LIST_META;

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const response = await networkApi.listProvisioningInbox({ queue, page, limit: LIMIT });
      const data = Array.isArray(response.data) ? response.data : [];
      setRowsByQueue((current) => ({ ...current, [queue]: data }));
      setMetaByQueue((current) => ({
        ...current,
        [queue]: normalizeListMeta(response.meta, { dataLength: data.length, limit: LIMIT }),
      }));
    } catch (error) {
      setLoadError(queueErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [page, queue]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const setLocation = (next: { queue?: ProvisioningInboxQueue; page?: number }) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next.queue) params.set('queue', next.queue);
    params.set('page', String(next.page ?? (next.queue ? 1 : page)));
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const pageMeta = useMemo(
    () => normalizeListMeta(meta, { dataLength: rows.length, limit: LIMIT }),
    [meta, rows.length],
  );
  const window = listPageWindow({
    page: pageMeta.page ?? page,
    limit: pageMeta.limit || LIMIT,
    total: pageMeta.total,
  });

  return (
    <main className="space-y-6">
      <header className="space-y-2">
        <p className="portal-eyebrow">Red</p>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-xl font-semibold text-iwana-primary dark:text-white"
        >
          Bandeja de aprovisionamiento
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Revisa instalaciones en curso, servicios pendientes y órdenes cerradas que requieren
          regularización.
        </p>
      </header>

      <Panel
        title={QUEUE_LABELS[queue]}
        description="Elige una lista para revisar las órdenes y sus servicios técnicos."
        padding="none"
        busy={loading}
      >
        <Tabs
          variant="underline"
          value={queue}
          onValueChange={(next) => setLocation({ queue: parseQueue(next) })}
        >
          <TabsList aria-label="Listas de aprovisionamiento">
            {QUEUES.map((item) => (
              <TabsTrigger key={item} value={item}>
                {QUEUE_LABELS[item]}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value={queue} className="mt-0">
            {loadError ? (
              <div className="p-4 md:p-5">
                <Alert
                  variant="error"
                  action={
                    <Button type="button" variant="secondary" onClick={() => void loadQueue()}>
                      Volver a cargar
                    </Button>
                  }
                >
                  <AlertTitle>No pudimos cargar esta lista</AlertTitle>
                  <AlertDescription>{loadError}</AlertDescription>
                </Alert>
              </div>
            ) : null}
            {!loadError && !loading && rows.length === 0 ? (
              <EmptyState
                variant="embedded"
                title={EMPTY_LABELS[queue]}
                message="La lista se actualizará cuando haya órdenes que requieran atención."
                action={
                  <Button type="button" variant="secondary" onClick={() => void loadQueue()}>
                    Actualizar lista
                  </Button>
                }
              />
            ) : loading || rows.length > 0 ? (
              <>
                <Table
                  caption={`Tabla: ${QUEUE_LABELS[queue]}`}
                  wide
                  busy={loading}
                  busyLabel="Cargando la lista seleccionada"
                >
                  <TableHeader>
                    <TableRow>
                      <TableHead>Orden de trabajo</TableHead>
                      <TableHead>Suscriptor</TableHead>
                      <TableHead>Estado de la orden</TableHead>
                      <TableHead>Técnico asignado</TableHead>
                      <TableHead>Servicio técnico</TableHead>
                      <TableHead>Dirección IP</TableHead>
                      <TableHead>Actualización</TableHead>
                      {queue === 'CLOSED_UNPROVISIONED' ? <TableHead>Cierre</TableHead> : null}
                      {queue === 'COMMERCIAL_PENDING' ? (
                        <TableHead>Activación comercial</TableHead>
                      ) : null}
                      <TableHead>Acciones</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading && rows.length === 0 ? (
                      <TableSkeletonRows
                        columns={
                          queue === 'CLOSED_UNPROVISIONED' || queue === 'COMMERCIAL_PENDING' ? 9 : 8
                        }
                        rows={3}
                      />
                    ) : (
                      rows.map((row) => (
                        <TableRow key={row.executionOrderId}>
                          <TableCell rowHeader>
                            <span className="font-mono font-semibold">
                              {row.executionOrderNumber}
                            </span>
                          </TableCell>
                          <TableCell>{row.subscriberDisplayLabel}</TableCell>
                          <TableCell>{toExecutionOrderStatus(row.executionOrderStatus)}</TableCell>
                          <TableCell>
                            {row.assignedTechnician?.name ?? 'Sin técnico asignado'}
                          </TableCell>
                          <TableCell>
                            {row.failureReason === 'CLOSED_WITHOUT_CERTIFICATION'
                              ? 'Cerrada sin certificar'
                              : getProvisioningStatusLabel(row.provisioningStatus)}
                          </TableCell>
                          <TableCell>
                            <span className="font-mono">{row.ip ?? '—'}</span>
                          </TableCell>
                          <TableCell>{formatNetworkDate(row.updatedAt)}</TableCell>
                          {queue === 'CLOSED_UNPROVISIONED' ? (
                            <TableCell>{formatNetworkDate(row.closedAt)}</TableCell>
                          ) : null}
                          {queue === 'COMMERCIAL_PENDING' ? (
                            <TableCell>
                              {getCommercialActivationPendingLabel(row.commercialActivation)}
                            </TableCell>
                          ) : null}
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button asChild variant="link">
                                <Link
                                  href={`/dashboard/operations/execution-orders?executionOrderId=${encodeURIComponent(row.executionOrderId)}`}
                                >
                                  Abrir OT <ExternalLink aria-hidden="true" />
                                </Link>
                              </Button>
                              {queue === 'CLOSED_UNPROVISIONED' && canRegularize ? (
                                <Button asChild variant="secondary" size="sm">
                                  <Link
                                    href={buildRegularizeHref(
                                      row.executionOrderId,
                                      `${NETWORK_PATHS.provisioning}?queue=${queue}&page=${page}`,
                                    )}
                                    aria-label={`Regularizar ${row.executionOrderNumber}`}
                                  >
                                    Regularizar
                                  </Link>
                                </Button>
                              ) : null}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
                {!loading && rows.length > 0 ? (
                  <TablePager
                    page={pageMeta.page ?? page}
                    pageCount={Math.max(1, pageMeta.totalPages ?? 1)}
                    onPageChange={(next) => setLocation({ page: next })}
                    from={window.from}
                    to={window.to}
                    total={pageMeta.total}
                    resource={{ singular: 'orden', plural: 'órdenes' }}
                    totalIsEstimate={pageMeta.totalIsEstimate}
                    loading={loading}
                  />
                ) : null}
              </>
            ) : null}
          </TabsContent>
        </Tabs>
      </Panel>
    </main>
  );
}
