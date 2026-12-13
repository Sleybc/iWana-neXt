'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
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
import { NetworkCatalogDrawerFrame } from '@/components/network/NetworkCatalogDrawerFrame';
import {
  collectListPages,
  EMPTY_LIST_META,
  listPageWindow,
  normalizeListMeta,
} from '@/lib/list-meta';
import { ApiError, networkApi } from '@/lib/api-client';
import {
  formatNetworkDate,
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
];
const QUEUE_LABELS: Record<ProvisioningInboxQueue, string> = {
  IN_EXECUTION: 'En ejecución',
  FAILED: 'Sin aprovisionar',
  CLOSED_UNPROVISIONED: 'Cerradas sin aprovisionar',
};
const EMPTY_LABELS: Record<ProvisioningInboxQueue, string> = {
  IN_EXECUTION: 'No hay instalaciones en ejecución pendientes.',
  FAILED: 'No hay servicios sin aprovisionar.',
  CLOSED_UNPROVISIONED: 'No hay instalaciones cerradas pendientes.',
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
  const [rowsByQueue, setRowsByQueue] = useState<
    Partial<Record<ProvisioningInboxQueue, ProvisioningInboxRowDto[]>>
  >({});
  const [metaByQueue, setMetaByQueue] = useState<
    Partial<Record<ProvisioningInboxQueue, ReturnType<typeof normalizeListMeta>>>
  >({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeRow, setActiveRow] = useState<ProvisioningInboxRowDto | null>(null);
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
        <h1 className="text-xl font-semibold text-iwana-primary dark:text-white">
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
                      Reintentar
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
                      <TableHead>Acciones</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading && rows.length === 0 ? (
                      <TableSkeletonRows
                        columns={queue === 'CLOSED_UNPROVISIONED' ? 9 : 8}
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
                                <Button
                                  type="button"
                                  variant="secondary"
                                  onClick={() => setActiveRow(row)}
                                >
                                  Regularizar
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

      {activeRow ? (
        <RegularizeProvisioningDrawer
          row={activeRow}
          canReadReservationsPause={hasPermission(AccessPermissionKey.NETWORK_PROVISIONING_READ)}
          onClose={() => setActiveRow(null)}
          onSaved={async () => {
            await loadQueue();
          }}
        />
      ) : null}
    </main>
  );
}

function RegularizeProvisioningDrawer({
  row,
  canReadReservationsPause,
  onClose,
  onSaved,
}: {
  row: ProvisioningInboxRowDto;
  canReadReservationsPause: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [context, setContext] = useState<ProvisioningOrderContextDto | null>(null);
  const [routers, setRouters] = useState<RouterDto[]>([]);
  const [networks, setNetworks] = useState<Ipv4NetworkDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [routerId, setRouterId] = useState('');
  const [networkId, setNetworkId] = useState('');
  const [requestedIp, setRequestedIp] = useState('');
  const [method, setMethod] = useState<ControlMethod>('SIMPLE_QUEUE_STATIC_IP');
  const [parameterValue, setParameterValue] = useState('');
  const [contractId, setContractId] = useState('');
  const [reason, setReason] = useState('');
  const [completedService, setCompletedService] = useState<Awaited<
    ReturnType<typeof networkApi.regularizeProvisioning>
  > | null>(null);
  const [copyStatus, setCopyStatus] = useState('');
  const [reservationsPaused, setReservationsPaused] = useState<boolean | null>(null);
  const pauseReportedByServer = useRef(false);

  useEffect(() => {
    let current = true;
    setLoading(true);
    pauseReportedByServer.current = false;
    setReservationsPaused(null);
    if (canReadReservationsPause) {
      void networkApi
        .getProvisioningMeta()
        .then((metadata) => {
          if (current && !pauseReportedByServer.current) {
            setReservationsPaused(metadata.reservationsPaused);
          }
        })
        .catch(() => {
          if (current && !pauseReportedByServer.current) setReservationsPaused(null);
        });
    }
    void Promise.all([
      networkApi.getProvisioningContext(row.executionOrderId),
      collectListPages(
        (page) => networkApi.listRouters({ page, limit: CATALOG_LIMIT, status: 'ACTIVE' }),
        { limit: CATALOG_LIMIT },
      ),
      collectListPages(
        (page) => networkApi.listIpv4Networks({ page, limit: CATALOG_LIMIT, status: 'ACTIVE' }),
        { limit: CATALOG_LIMIT },
      ),
    ])
      .then(([orderContext, routerResponse, networkResponse]) => {
        if (!current || !('executionOrder' in orderContext)) return;
        setContext(orderContext);
        setRouters(routerResponse.data);
        setNetworks(networkResponse.data);
        const firstRouter = routerResponse.data[0];
        const firstNetwork = networkResponse.data[0];
        if (firstRouter) setRouterId(firstRouter.id);
        if (firstNetwork) {
          setRouterId(firstNetwork.routerId);
          setNetworkId(firstNetwork.id);
          setMethod(firstNetwork.defaultControlMethod);
        }
        const defaultMethod = firstNetwork?.defaultControlMethod ?? 'SIMPLE_QUEUE_STATIC_IP';
        setParameterValue(
          defaultMethod === 'SIMPLE_QUEUE_STATIC_IP'
            ? orderContext.suggestedQueueName
            : (orderContext.plan?.pcqAddressList ?? ''),
        );
      })
      .catch((cause: unknown) => {
        if (current)
          setError(
            getProvisioningErrorMessage(cause, 'No pudimos preparar la regularización. Reintenta.'),
          );
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [canReadReservationsPause, row.executionOrderId]);

  const selectedRouter = routers.find((router) => router.id === routerId) ?? null;
  const availableNetworks = networks.filter((network) => network.routerId === routerId);
  const selectedNetwork = availableNetworks.find((network) => network.id === networkId) ?? null;
  const methods = selectedRouter?.supportedControlMethods ?? [];

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (reservationsPaused === true) return;
    if (
      !context ||
      !routerId ||
      !networkId ||
      !parameterValue.trim() ||
      reason.trim().length < 10 ||
      reason.trim().length > 500
    ) {
      setError('Completa los datos requeridos. El motivo debe tener entre 10 y 500 caracteres.');
      return;
    }
    const controlParams: ControlParams =
      method === 'SIMPLE_QUEUE_STATIC_IP'
        ? { method, queueName: parameterValue.trim() }
        : { method, addressList: parameterValue.trim() };
    setSaving(true);
    setError(null);
    try {
      const service = await networkApi.regularizeProvisioning({
        executionOrderId: row.executionOrderId,
        routerId,
        ipv4NetworkId: networkId,
        ...(requestedIp.trim() ? { requestedIp: requestedIp.trim() } : {}),
        controlParams,
        ...(contractId ? { contractId } : {}),
        reason: reason.trim(),
      });
      setCompletedService(service);
      await onSaved();
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'RESERVATIONS_PAUSED') {
        pauseReportedByServer.current = true;
        setReservationsPaused(true);
        setError(null);
      } else {
        setError(getProvisioningErrorMessage(cause));
      }
    } finally {
      setSaving(false);
    }
  };

  const copyInstruction = async () => {
    const instruction = completedService?.routerInstruction;
    if (!instruction || instruction.mode !== 'MANUAL') return;
    try {
      await navigator.clipboard.writeText(instruction.steps.join('\n'));
      setCopyStatus('Instrucción copiada.');
    } catch {
      setCopyStatus('No pudimos copiar la instrucción. Selecciona el texto y cópialo manualmente.');
    }
  };

  return (
    <NetworkCatalogDrawerFrame
      open
      title={`Regularizar ${row.executionOrderNumber}`}
      description="Registra el servicio que faltó asociar a esta instalación cerrada."
      formId="network-provisioning-regularize-form"
      submitLabel="Guardar regularización"
      submitVisible={!completedService}
      submitDisabled={reservationsPaused === true}
      submitting={saving}
      onSubmit={(event) => void submit(event)}
      onClose={() => !saving && onClose()}
    >
      <div className="space-y-4">
        {reservationsPaused ? (
          <Alert variant="warning">
            <AlertTitle>Reservas pausadas</AlertTitle>
            <AlertDescription>
              Las reservas están pausadas temporalmente. Inténtalo más tarde.
            </AlertDescription>
          </Alert>
        ) : null}
        {error ? (
          <Alert variant="error">
            <AlertTitle>No fue posible regularizar el servicio</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {loading ? (
          <div className="space-y-3" aria-busy="true">
            <p className="sr-only" role="status">
              Cargando los datos de la orden cerrada
            </p>
            <SkeletonBlock className="h-40" />
            <SkeletonBlock className="h-48" />
          </div>
        ) : completedService ? (
          <div className="space-y-4">
            <Alert variant="success">
              <AlertTitle>Servicio regularizado</AlertTitle>
              <AlertDescription>
                La orden quedó asociada a un servicio activo. Revisa y aplica manualmente la
                instrucción en el router.
              </AlertDescription>
            </Alert>
            <Card variant="soft">
              <CardContent>
                <DescriptionList>
                  <DescriptionItem label="Estado">
                    <Badge variant="success">
                      {getProvisioningStatusLabel(completedService.status)}
                    </Badge>
                  </DescriptionItem>
                  <DescriptionItem label="Dirección IP">
                    <span className="font-mono">{completedService.ip ?? '—'}</span>
                  </DescriptionItem>
                  <DescriptionItem label="Router">{completedService.router.name}</DescriptionItem>
                  <DescriptionItem label="Red">
                    {completedService.network.name} · {completedService.network.cidr}
                  </DescriptionItem>
                </DescriptionList>
              </CardContent>
            </Card>
            {completedService.routerInstruction?.mode === 'MANUAL' ? (
              <Panel
                title="Instrucción manual del router"
                headingLevel={3}
                actions={
                  <Button type="button" variant="secondary" onClick={() => void copyInstruction()}>
                    Copiar instrucción
                  </Button>
                }
              >
                <div className="space-y-2">
                  <ol className="list-decimal space-y-1 pl-5 font-mono text-xs leading-5">
                    {completedService.routerInstruction.steps.map((step, index) => (
                      <li key={`${index}-${step}`}>{step}</li>
                    ))}
                  </ol>
                  <p
                    className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                    role="status"
                    aria-live="polite"
                  >
                    {copyStatus}
                  </p>
                </div>
              </Panel>
            ) : null}
          </div>
        ) : context ? (
          <div className="space-y-4">
            <Alert variant="primary">
              <AlertTitle>Revisa las condiciones</AlertTitle>
              <AlertDescription>
                La orden debe ser una instalación cerrada como ejecutada, tener técnico asignado y
                quien regulariza debe ser una persona distinta del técnico. La configuración del
                router se debe aplicar manualmente.
              </AlertDescription>
            </Alert>
            <Card variant="soft">
              <CardContent>
                <DescriptionList>
                  <DescriptionItem label="Orden de trabajo">
                    <span className="font-mono">{context.executionOrder.executionOrderNumber}</span>
                  </DescriptionItem>
                  <DescriptionItem label="Suscriptor">
                    {context.subscriber.displayLabel}
                  </DescriptionItem>
                  <DescriptionItem label="Técnico asignado">
                    {context.executionOrder.assignedTechnician?.name ?? 'Sin técnico asignado'}
                  </DescriptionItem>
                  <DescriptionItem label="Estado del plan">
                    {context.plan
                      ? `${context.plan.downloadMbps ?? '—'} / ${context.plan.uploadMbps ?? '—'} Mbps`
                      : 'Sin plan asociado'}
                  </DescriptionItem>
                </DescriptionList>
              </CardContent>
            </Card>
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                id="regularize-router"
                label="Router"
                value={routerId}
                options={routers.map((router) => ({ value: router.id, label: router.name }))}
                placeholder="Selecciona un router"
                disabled={saving || routers.length === 0}
                onChange={(event) => {
                  setRouterId(event.target.value);
                  const next = networks.find((network) => network.routerId === event.target.value);
                  setNetworkId(next?.id ?? '');
                  setMethod(next?.defaultControlMethod ?? 'SIMPLE_QUEUE_STATIC_IP');
                }}
              />
              <Select
                id="regularize-network"
                label="Red IPv4"
                value={networkId}
                options={availableNetworks.map((network) => ({
                  value: network.id,
                  label: `${network.name} · ${network.cidr}`,
                }))}
                placeholder="Selecciona una red"
                disabled={saving || availableNetworks.length === 0}
                onChange={(event) => {
                  const next = availableNetworks.find(
                    (network) => network.id === event.target.value,
                  );
                  setNetworkId(event.target.value);
                  if (next) setMethod(next.defaultControlMethod);
                }}
              />
              <Input
                id="regularize-ip"
                label="Dirección IPv4 manual (opcional)"
                value={requestedIp}
                disabled={saving}
                onChange={(event) => setRequestedIp(event.target.value)}
                placeholder="Automática si se deja vacío"
                autoComplete="off"
                spellCheck={false}
              />
              <Select
                id="regularize-method"
                label="Método de control"
                value={method}
                options={methods.map((value) => ({
                  value,
                  label: getControlMethodProductLabel(value),
                }))}
                placeholder="Selecciona un método"
                disabled={saving || methods.length === 0}
                onChange={(event) => {
                  const next = event.target.value as ControlMethod;
                  setMethod(next);
                  setParameterValue(
                    next === 'SIMPLE_QUEUE_STATIC_IP'
                      ? context.suggestedQueueName
                      : (context.plan?.pcqAddressList ?? ''),
                  );
                }}
              />
              <Input
                id="regularize-parameter"
                label={
                  method === 'SIMPLE_QUEUE_STATIC_IP'
                    ? 'Nombre de la cola'
                    : 'Lista de direcciones PCQ'
                }
                value={parameterValue}
                disabled={saving}
                onChange={(event) => setParameterValue(event.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              {context.contracts.length > 0 ? (
                <Select
                  id="regularize-contract"
                  label="Contrato (opcional)"
                  value={contractId}
                  options={context.contracts.map((contract) => ({
                    value: contract.id,
                    label: contract.alias ?? 'Contrato asociado',
                  }))}
                  placeholder="Sin asociar contrato"
                  disabled={saving}
                  onChange={(event) => setContractId(event.target.value)}
                />
              ) : null}
            </div>
            {selectedNetwork && selectedNetwork.occupancy.free === 0 ? (
              <Alert variant="warning">
                <AlertTitle>Red sin direcciones libres</AlertTitle>
                <AlertDescription>
                  Esta red no tiene direcciones libres. Elige otra red o revisa su rango y
                  exclusiones.
                </AlertDescription>
              </Alert>
            ) : null}
            <Textarea
              id="regularize-reason"
              label="Motivo de regularización"
              helperText="Escribe entre 10 y 500 caracteres."
              error={error ?? undefined}
              rows={4}
              minLength={10}
              maxLength={500}
              value={reason}
              disabled={saving}
              onChange={(event) => {
                setReason(event.target.value);
                setError(null);
              }}
            />
            {selectedRouter &&
            selectedNetwork &&
            !selectedRouter.supportedControlMethods.includes(method) ? (
              <p className="text-sm text-error-700 dark:text-error-400">
                El router seleccionado no admite este método.
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </NetworkCatalogDrawerFrame>
  );
}
