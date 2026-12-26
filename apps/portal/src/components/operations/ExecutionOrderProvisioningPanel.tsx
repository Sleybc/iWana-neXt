'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AccessPermissionKey, ExecutionOrderStatus, WfmWorkType } from '@iwana/shared';
import type {
  ControlMethod,
  ControlParams,
  Ipv4NetworkDto,
  RouterDto,
  ServiceProvisioningDto,
} from '@iwana/shared';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Input,
  NetworkAddressCell,
  ProvisioningStatusBadge,
  RegularizedBadge,
  Radio,
  RadioGroup,
  Select,
  SkeletonBlock,
  Textarea,
  cn,
  toneTextVariants,
  Alert,
  AlertTitle,
  AlertDescription,
} from '@iwana/ui';
import { Clipboard, RotateCw, AlertCircle, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { usePermissions } from '@/components/access-control/permissions-context';

import { collectListPages } from '@/lib/list-meta';
import { ApiError, networkApi } from '@/lib/api-client';
import {
  formatNetworkDate,
  getControlMethodProductLabel,
  getProvisioningErrorMessage,
  getProvisioningStatusLabel,
  NETWORK_PROVISIONING_COPY,
} from '@/components/network/network-provisioning-labels';
import {
  ControlParameterField,
  formatPlanSpeed,
  getSelectedPlan,
  getSuggestedControlParameter,
} from '@/components/network/provisioning-control-parameter';
import { EXECUTION_ORDER_STATUS_LABELS } from './operations-labels';
import type { ExecutionOrderContractContext } from './execution-order-contract-signing';
import {
  useExecutionOrderProvisioning,
  type ExecutionOrderProvisioningState,
  type ProvisioningRequirementSnapshot,
} from './use-execution-order-provisioning';

interface ExecutionOrderProvisioningPanelProps {
  executionOrderId: string;
  onRequirementSnapshotChange?: (snapshot: ProvisioningRequirementSnapshot) => void;
  /** Contrato pendiente de firma de la OT para el paso «Contrato» (cierre de venta, bloque C). */
  onContractContextChange?: (contract: ExecutionOrderContractContext | null) => void;
}

const PAGE_SIZE = 100;
const EMPTY_CONTROL_METHODS: readonly ControlMethod[] = [];

/** Método de la red elegida si el router lo admite; si no, el primero que admita. */
function getNetworkMethod(
  router: RouterDto | null,
  network: Ipv4NetworkDto | null | undefined,
): ControlMethod {
  const supported = router?.supportedControlMethods ?? EMPTY_CONTROL_METHODS;
  if (network && supported.includes(network.defaultControlMethod)) {
    return network.defaultControlMethod;
  }
  return supported[0] ?? 'SIMPLE_QUEUE_STATIC_IP';
}

/**
 * Panel autónomo: lee el aprovisionamiento y lo pinta. Fuera de la consola de la
 * orden (bandeja de red); la consola usa `useExecutionOrderProvisioning` en su
 * contenedor y monta solo `ExecutionOrderProvisioningBody`.
 */
export function ExecutionOrderProvisioningPanel({
  executionOrderId,
  onRequirementSnapshotChange,
  onContractContextChange,
}: ExecutionOrderProvisioningPanelProps) {
  const state = useExecutionOrderProvisioning({ executionOrderId, active: true });
  const { snapshot, contractContext } = state;
  useEffect(() => {
    onRequirementSnapshotChange?.(snapshot);
  }, [snapshot, onRequirementSnapshotChange]);
  useEffect(() => {
    onContractContextChange?.(contractContext);
  }, [contractContext, onContractContextChange]);
  return <ExecutionOrderProvisioningBody executionOrderId={executionOrderId} state={state} />;
}

export interface ExecutionOrderProvisioningBodyProps {
  executionOrderId: string;
  state: ExecutionOrderProvisioningState;
  /** En la consola la cabecera ya muestra número, estado y responsable. */
  showOrderFacts?: boolean;
  /** Título visible del cuerpo; la consola usa la etiqueta del requisito. */
  heading?: string;
}

export function ExecutionOrderProvisioningBody({
  executionOrderId,
  state,
  showOrderFacts = true,
  heading = 'Aprovisionamiento',
}: ExecutionOrderProvisioningBodyProps) {
  const { hasPermission } = usePermissions();
  const canExecute = hasPermission(AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE);
  const canCertify = hasPermission(AccessPermissionKey.NETWORK_PROVISIONING_CERTIFY);
  const {
    context,
    technicianView,
    loading,
    loadError,
    reservationsPaused,
    loadVersion,
    applyService,
    markReservationsPaused,
  } = state;
  const [routers, setRouters] = useState<RouterDto[]>([]);
  const [networks, setNetworks] = useState<Ipv4NetworkDto[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [success, setSuccess] = useState('');
  const [routerId, setRouterId] = useState('');
  const [networkId, setNetworkId] = useState('');
  const [manualIp, setManualIp] = useState(false);
  const [requestedIp, setRequestedIp] = useState('');
  const [chosenMethod, setChosenMethod] = useState<ControlMethod | null>(null);
  const [typedParameter, setTypedParameter] = useState<string | null>(null);
  const [contractId, setContractId] = useState('');
  const [evidenceId, setEvidenceId] = useState('');
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [releaseReason, setReleaseReason] = useState('');
  const [copyStatus, setCopyStatus] = useState('');

  const loadCatalogs = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const [routerResponse, networkResponse] = await Promise.all([
        collectListPages(
          (page) => networkApi.listRouters({ page, limit: PAGE_SIZE, status: 'ACTIVE' }),
          {
            limit: PAGE_SIZE,
          },
        ),
        collectListPages(
          (page) => networkApi.listIpv4Networks({ page, limit: PAGE_SIZE, status: 'ACTIVE' }),
          {
            limit: PAGE_SIZE,
          },
        ),
      ]);
      setRouters(routerResponse.data);
      setNetworks(networkResponse.data);
      const firstRouter = routerResponse.data[0];
      if (firstRouter) {
        setRouterId((current) => current || firstRouter.id);
        const firstNetwork = networkResponse.data.find(
          (network) => network.routerId === firstRouter.id,
        );
        if (firstNetwork) setNetworkId((current) => current || firstNetwork.id);
      }
    } catch (error) {
      setCatalogError(
        getProvisioningErrorMessage(
          error,
          'No pudimos cargar los routers y redes disponibles. Reintenta.',
        ),
      );
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  // Los catálogos se leen con cada lectura completa del contexto, solo si se puede ejecutar.
  const hasContext = context !== null;
  useEffect(() => {
    if (canExecute && hasContext && loadVersion > 0) void loadCatalogs();
  }, [canExecute, hasContext, loadVersion, loadCatalogs]);

  const loadContext = useCallback(async () => {
    setActionError(null);
    await state.reload();
  }, [state]);

  const selectedRouter = routers.find((router) => router.id === routerId) ?? null;
  const selectedNetwork = networks.find((network) => network.id === networkId) ?? null;
  const availableNetworks = useMemo(
    () => networks.filter((network) => network.routerId === routerId),
    [networks, routerId],
  );
  const supportedMethods = selectedRouter?.supportedControlMethods ?? EMPTY_CONTROL_METHODS;
  const provisioning = context?.provisioning ?? null;
  const reserveEligible =
    context?.executionOrder.status === ExecutionOrderStatus.IN_PROGRESS &&
    context.executionOrder.workType === WfmWorkType.INSTALLATION &&
    context.executionOrder.assignedTechnician !== null;
  const canReserve = canExecute && reserveEligible && provisioning === null;
  const canRelease =
    provisioning?.status === 'RESERVED'
      ? canExecute
      : provisioning?.status === 'CERTIFIED'
        ? canCertify
        : false;

  // Método y parámetro se derivan: solo se guarda lo que la persona eligió o escribió.
  const method =
    chosenMethod && supportedMethods.includes(chosenMethod)
      ? chosenMethod
      : getNetworkMethod(selectedRouter, selectedNetwork);
  const plan = context ? getSelectedPlan(context, contractId) : null;
  // Lo escrito vale solo para el método con el que se escribió.
  const parameterValue =
    (method === chosenMethod ? typedParameter : null) ??
    getSuggestedControlParameter(method, context?.suggestedQueueName ?? '', plan);

  /** Al cambiar de router o de red manda el método de la red; si es otro, se descarta lo escrito. */
  const followNetwork = (router: RouterDto | null, network: Ipv4NetworkDto | null | undefined) => {
    const next = getNetworkMethod(router, network);
    // El elegido puede no ser el mostrado si el router dejó de admitirlo: tampoco se conserva.
    if (next === method && next === chosenMethod) return;
    setChosenMethod(null);
    setTypedParameter(null);
  };

  const updateProvisioning = applyService;

  const reserve = async () => {
    if (!context || !selectedRouter || !selectedNetwork || !parameterValue.trim()) return;
    const controlParams: ControlParams =
      method === 'SIMPLE_QUEUE_STATIC_IP'
        ? { method, queueName: parameterValue.trim() }
        : { method, addressList: parameterValue.trim() };
    setSaving(true);
    setActionError(null);
    setSuccess('');
    try {
      const service = await networkApi.reserveProvisioning({
        executionOrderId,
        routerId: selectedRouter.id,
        ipv4NetworkId: selectedNetwork.id,
        ...(manualIp && requestedIp.trim() ? { requestedIp: requestedIp.trim() } : {}),
        controlParams,
        ...(contractId ? { contractId } : {}),
      });
      updateProvisioning(service);
      setSuccess(
        'La dirección quedó reservada. Revisa la instrucción manual antes de aplicarla en el router.',
      );
    } catch (error) {
      if (error instanceof ApiError && error.code === 'RESERVATIONS_PAUSED') {
        markReservationsPaused();
        setActionError(null);
      } else {
        setActionError(getProvisioningErrorMessage(error));
      }
    } finally {
      setSaving(false);
    }
  };

  const certify = async () => {
    if (!provisioning || !evidenceId || !context?.executionOrder.canCertify) return;
    setSaving(true);
    setActionError(null);
    setSuccess('');
    try {
      const service = await networkApi.certifyProvisioning(provisioning.id, {
        evidenceId,
        version: provisioning.version,
      });
      updateProvisioning(service);
      setSuccess('Aprovisionamiento certificado.');
    } catch (error) {
      setActionError(getProvisioningErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const release = async () => {
    if (!provisioning) return;
    const reason = releaseReason.trim();
    if (reason.length < 10 || reason.length > 500) {
      setActionError('Escribe un motivo de 10 a 500 caracteres.');
      return;
    }
    setSaving(true);
    setActionError(null);
    setSuccess('');
    try {
      const service = await networkApi.releaseProvisioning(provisioning.id, {
        version: provisioning.version,
        reason,
      });
      updateProvisioning(service);
      setReleaseOpen(false);
      setReleaseReason('');
      setSuccess('El servicio se liberó.');
    } catch (error) {
      setActionError(getProvisioningErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const copyInstruction = async () => {
    const steps =
      provisioning?.routerInstruction?.mode === 'MANUAL'
        ? provisioning.routerInstruction.steps
        : [];
    if (steps.length === 0) return;
    try {
      await navigator.clipboard.writeText(steps.join('\n'));
      setCopyStatus('Instrucción copiada.');
    } catch {
      setCopyStatus('No pudimos copiar la instrucción. Selecciona el texto y cópialo manualmente.');
    }
  };

  return (
    <section
      id="execution-order-provisioning"
      aria-labelledby="execution-order-provisioning-heading"
      className="space-y-4 rounded-2xl border border-line bg-white p-4 shadow-iwana-soft dark:bg-dark-surface-2"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="portal-eyebrow-muted">Servicio técnico</p>
          <h3
            id="execution-order-provisioning-heading"
            tabIndex={-1}
            className="text-base font-semibold text-iwana-primary dark:text-white/90"
          >
            {heading}
          </h3>
        </div>
        {!loading && !loadError ? (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            onClick={() => void loadContext()}
          >
            <RotateCw className="mr-2 h-4 w-4" aria-hidden="true" />
            Actualizar
          </Button>
        ) : null}
      </header>

      {loading ? (
        <div className="space-y-3" aria-busy="true">
          <p className="sr-only" role="status" aria-live="polite">
            Cargando aprovisionamiento de la orden
          </p>
          <SkeletonBlock className="h-20 rounded-xl" />
          <SkeletonBlock className="h-36 rounded-xl" />
        </div>
      ) : loadError ? (
        <Alert
          variant="error"
          icon={<AlertCircle />}
          live="polite"
          action={
            loadError === NETWORK_PROVISIONING_COPY.readDenied ? undefined : (
              <Button
                type="button"
                variant="secondary"
                className="min-h-11"
                onClick={() => void loadContext()}
              >
                Reintentar
              </Button>
            )
          }
        >
          <AlertTitle>
            {loadError === NETWORK_PROVISIONING_COPY.readDenied
              ? 'Sin acceso'
              : 'No pudimos consultar el aprovisionamiento'}
          </AlertTitle>
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
      ) : technicianView ? (
        <div className="space-y-3">
          <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {technicianView.status === null && technicianView.ip === null
              ? 'Esta orden todavía no tiene una dirección reservada.'
              : 'Consulta el estado del servicio técnico asignado a esta orden.'}
          </p>
          <dl className="grid gap-3 rounded-xl bg-iwana-surface-soft p-4 text-sm dark:bg-dark-surface-3 sm:grid-cols-2">
            <div>
              <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">Estado</dt>
              <dd className="mt-1 font-medium text-iwana-primary dark:text-white/90">
                {getProvisioningStatusLabel(technicianView.status)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Dirección IP
              </dt>
              <dd className="mt-1 font-mono text-iwana-primary dark:text-white/90">
                {technicianView.ip ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Certificación
              </dt>
              <dd className="mt-1 font-medium text-iwana-primary dark:text-white/90">
                {technicianView.certified ? 'Certificado' : 'Pendiente'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Actualizado
              </dt>
              <dd className="mt-1 text-iwana-primary dark:text-white/90">
                {formatNetworkDate(technicianView.updatedAt)}
              </dd>
            </div>
          </dl>
        </div>
      ) : context ? (
        <div className="space-y-4">
          {reservationsPaused ? (
            <Alert variant="warning" icon={<AlertTriangle />} live="polite">
              <AlertTitle>Reservas pausadas</AlertTitle>
              <AlertDescription>
                Las reservas están pausadas temporalmente. Inténtalo más tarde.
              </AlertDescription>
            </Alert>
          ) : null}
          {actionError ? (
            <Alert variant="error" icon={<AlertCircle />} live="polite">
              <AlertTitle>No fue posible completar la acción</AlertTitle>
              <AlertDescription>{actionError}</AlertDescription>
            </Alert>
          ) : null}
          {success ? (
            <Alert variant="success" icon={<CheckCircle2 />} live="polite">
              <AlertTitle>Aprovisionamiento actualizado</AlertTitle>
              <AlertDescription>{success}</AlertDescription>
            </Alert>
          ) : null}
          <dl className="grid gap-3 rounded-xl bg-iwana-surface-soft p-4 text-sm dark:bg-dark-surface-3 sm:grid-cols-2">
            {showOrderFacts ? (
              <>
                <div>
                  <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Orden de trabajo
                  </dt>
                  <dd className="mt-1 font-mono font-medium text-iwana-primary dark:text-white/90">
                    {context.executionOrder.executionOrderNumber}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Estado
                  </dt>
                  <dd className="mt-1 text-iwana-primary dark:text-white/90">
                    {EXECUTION_ORDER_STATUS_LABELS[context.executionOrder.status]}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Técnico asignado
                  </dt>
                  <dd className="mt-1 text-iwana-primary dark:text-white/90">
                    {context.executionOrder.assignedTechnician?.name ?? 'Sin técnico asignado'}
                  </dd>
                </div>
              </>
            ) : null}
            <div>
              <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Suscriptor
              </dt>
              <dd className="mt-1 text-iwana-primary dark:text-white/90">
                {context.subscriber.displayLabel}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">Plan</dt>
              <dd className="mt-1 text-iwana-primary dark:text-white/90">
                {formatPlanSpeed(plan)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Contrato
              </dt>
              <dd className="mt-1 text-iwana-primary dark:text-white/90">
                {context.provisioning?.contractId
                  ? (context.contracts.find((item) => item.id === context.provisioning?.contractId)
                      ?.alias ?? 'Contrato asociado')
                  : 'Sin contrato seleccionado'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Equipo instalado
              </dt>
              <dd className="mt-1 font-mono text-iwana-primary dark:text-white/90">
                {context.cpe
                  ? `${context.cpe.serialNumber}${context.cpe.macAddress ? ` · ${context.cpe.macAddress}` : ''}`
                  : 'Sin equipo asociado'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Nombre sugerido para la cola
              </dt>
              <dd className="mt-1 font-mono text-iwana-primary dark:text-white/90">
                {context.suggestedQueueName}
              </dd>
            </div>
          </dl>

          {!context.cpe && canReserve ? (
            <Alert variant="warning" icon={<AlertTriangle />} live="polite">
              <AlertTitle>No hay equipo instalado asociado</AlertTitle>
              <AlertDescription>
                La instrucción se generará sin datos del equipo. Revísala antes de aplicarla en el
                router.
              </AlertDescription>
            </Alert>
          ) : null}

          {provisioning ? (
            <div className="space-y-3 rounded-xl border border-line p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="font-semibold text-iwana-primary dark:text-white/90">
                  Servicio técnico
                </h4>
                <ProvisioningStatusBadge status={provisioning.status} size="md" />
                {provisioning.origin === 'REGULARIZED' ? <RegularizedBadge /> : null}
                {provisioning.ip ? (
                  <NetworkAddressCell
                    value={provisioning.ip}
                    copyLabel="dirección IP"
                    className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
                  />
                ) : null}
              </div>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Router
                  </dt>
                  <dd className="mt-1 text-iwana-primary dark:text-white/90">
                    {provisioning.router.name}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Red
                  </dt>
                  <dd className="mt-1 text-iwana-primary dark:text-white/90">
                    {provisioning.network.name}{' '}
                    <span className="font-mono text-xs">({provisioning.network.cidr})</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Método
                  </dt>
                  <dd className="mt-1 text-iwana-primary dark:text-white/90">
                    {getControlMethodProductLabel(provisioning.controlMethod)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Reservado por
                  </dt>
                  <dd className="mt-1 text-iwana-primary dark:text-white/90">
                    {provisioning.reservedBy?.name ?? 'Nombre no disponible'}
                  </dd>
                </div>
              </dl>
              {provisioning.routerInstruction?.mode === 'MANUAL' ? (
                <div className="space-y-2 rounded-xl bg-iwana-neutral-50 p-3 dark:bg-dark-surface-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h5 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                      Instrucción manual del router
                    </h5>
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-11"
                      onClick={() => void copyInstruction()}
                    >
                      <Clipboard className="mr-2 h-4 w-4" aria-hidden="true" />
                      Copiar instrucción
                    </Button>
                  </div>
                  <ol className="list-decimal space-y-1 pl-5 font-mono text-xs leading-5 text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    {provisioning.routerInstruction.steps.map((step, index) => (
                      <li key={`${index}-${step}`}>{step}</li>
                    ))}
                  </ol>
                  <p className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    La configuración no se aplica automáticamente; revisa y ejecuta estos pasos en
                    el router.
                  </p>
                  <p
                    className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300"
                    role="status"
                    aria-live="polite"
                  >
                    {copyStatus}
                  </p>
                </div>
              ) : null}
              {provisioning.status === 'RESERVED' && canCertify ? (
                <div className="flex flex-col gap-3 border-t border-line-subtle pt-3 sm:flex-row sm:items-end">
                  <Select
                    id="provisioning-evidence"
                    label="Foto o documento para certificar"
                    value={evidenceId}
                    options={context.evidences.map((evidence) => ({
                      value: evidence.id,
                      label: `${evidence.evidenceType === 'PHOTO' ? 'Foto' : 'Documento'} · ${formatNetworkDate(evidence.createdAt)}`,
                    }))}
                    placeholder="Selecciona una evidencia"
                    disabled={
                      !context.executionOrder.canCertify || saving || context.evidences.length === 0
                    }
                    onChange={(event) => setEvidenceId(event.target.value)}
                  />
                  {context.executionOrder.canCertify ? (
                    <Button
                      type="button"
                      variant="primary"
                      className="min-h-11"
                      loading={saving}
                      disabled={saving || !evidenceId}
                      onClick={() => void certify()}
                    >
                      Certificar aprovisionamiento
                    </Button>
                  ) : (
                    <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      {context.executionOrder.assignedTechnician === null
                        ? 'Asigna un técnico antes de certificar.'
                        : context.evidences.length === 0
                          ? 'Adjunta una foto o un documento a esta orden antes de certificar.'
                          : 'La certificación debe realizarla una persona distinta del técnico asignado.'}
                    </p>
                  )}
                </div>
              ) : null}
              {provisioning.status === 'CERTIFIED' && !context.executionOrder.canCertify ? (
                <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  El servicio está certificado.
                </p>
              ) : null}
              {canRelease ? (
                <div className="border-t border-line-subtle pt-3">
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11"
                    onClick={() => {
                      setReleaseReason('');
                      setReleaseOpen(true);
                    }}
                  >
                    Liberar servicio
                  </Button>
                </div>
              ) : null}
            </div>
          ) : canReserve ? (
            <div className="space-y-4 rounded-xl border border-line p-4">
              <h4 className="font-semibold text-iwana-primary dark:text-white/90">
                Reservar dirección IP
              </h4>
              {catalogError ? (
                <Alert
                  variant="error"
                  icon={<AlertCircle />}
                  live="polite"
                  action={
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-11"
                      onClick={() => void loadCatalogs()}
                    >
                      Reintentar
                    </Button>
                  }
                >
                  <AlertTitle>No pudimos cargar el catálogo</AlertTitle>
                  <AlertDescription>{catalogError}</AlertDescription>
                </Alert>
              ) : null}
              {catalogLoading ? (
                <div aria-busy="true">
                  <SkeletonBlock className="h-36 rounded-xl" />
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select
                    id="provisioning-router"
                    label="Router"
                    value={routerId}
                    options={routers.map((router) => ({ value: router.id, label: router.name }))}
                    placeholder="Selecciona un router"
                    disabled={saving || routers.length === 0}
                    onChange={(event) => {
                      setRouterId(event.target.value);
                      const nextNetwork = networks.find(
                        (network) => network.routerId === event.target.value,
                      );
                      setNetworkId(nextNetwork?.id ?? '');
                      followNetwork(
                        routers.find((router) => router.id === event.target.value) ?? null,
                        nextNetwork,
                      );
                    }}
                  />
                  <Select
                    id="provisioning-network"
                    label="Red IPv4"
                    value={networkId}
                    options={availableNetworks.map((network) => ({
                      value: network.id,
                      label: `${network.name} · ${network.cidr}`,
                    }))}
                    placeholder="Selecciona una red"
                    disabled={saving || availableNetworks.length === 0}
                    onChange={(event) => {
                      setNetworkId(event.target.value);
                      followNetwork(
                        selectedRouter,
                        networks.find((network) => network.id === event.target.value),
                      );
                    }}
                  />
                  <div className="space-y-2 sm:col-span-2">
                    <RadioGroup
                      legend="Dirección IP"
                      name="provisioning-ip-mode"
                      value={manualIp ? 'manual' : 'auto'}
                      onValueChange={(next) => setManualIp(next === 'manual')}
                      disabled={saving}
                    >
                      <Radio value="auto" label="Asignar automáticamente" />
                      <Radio value="manual" label="Elegir dirección manual" />
                    </RadioGroup>
                    {manualIp ? (
                      <Input
                        id="provisioning-requested-ip"
                        label="Dirección IPv4"
                        value={requestedIp}
                        disabled={saving}
                        onChange={(event) => setRequestedIp(event.target.value)}
                        placeholder="192.0.2.10"
                        autoComplete="off"
                        spellCheck={false}
                      />
                    ) : null}
                  </div>
                  <Select
                    id="provisioning-control-method"
                    label="Método de control"
                    value={method}
                    options={supportedMethods.map((value) => ({
                      value,
                      label: getControlMethodProductLabel(value),
                    }))}
                    placeholder="Selecciona un método"
                    disabled={saving || supportedMethods.length === 0}
                    onChange={(event) => {
                      const next = event.target.value as ControlMethod;
                      if (next !== chosenMethod) setTypedParameter(null);
                      setChosenMethod(next);
                    }}
                  />
                  <ControlParameterField
                    id="provisioning-control-parameter"
                    method={method}
                    value={parameterValue}
                    planList={plan?.pcqAddressList ?? ''}
                    disabled={saving}
                    onValueChange={(value) => {
                      setChosenMethod(method);
                      setTypedParameter(value);
                    }}
                    onUsePlanList={() => setTypedParameter(null)}
                  />
                  {context.contracts.length > 0 ? (
                    <Select
                      id="provisioning-contract"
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
              )}
              {routers.length === 0 && !catalogLoading && !catalogError ? (
                <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  No hay routers activos disponibles.
                </p>
              ) : null}
              {selectedNetwork && selectedNetwork.occupancy.free === 0 ? (
                <p className={cn('text-sm', toneTextVariants({ tone: 'warning' }))}>
                  Esta red no tiene direcciones libres. Elige otra red o revisa su rango y
                  exclusiones.
                </p>
              ) : null}
              <Button
                type="button"
                variant="primary"
                className="min-h-11"
                loading={saving}
                disabled={
                  saving ||
                  reservationsPaused === true ||
                  catalogLoading ||
                  catalogError !== null ||
                  routers.length === 0 ||
                  networks.length === 0 ||
                  !routerId ||
                  !networkId ||
                  supportedMethods.length === 0 ||
                  !parameterValue.trim() ||
                  (manualIp && !requestedIp.trim())
                }
                onClick={() => void reserve()}
              >
                Reservar dirección IP
              </Button>
            </div>
          ) : null}

          {!provisioning && context.executionOrder.assignedTechnician === null && canExecute ? (
            <Alert variant="warning" icon={<AlertTriangle />} live="polite">
              <AlertTitle>Falta asignar un técnico</AlertTitle>
              <AlertDescription>
                Asigna un técnico a la orden antes de reservar, certificar o regularizar. Actualiza
                la orden y vuelve a intentarlo.
              </AlertDescription>
            </Alert>
          ) : null}
        </div>
      ) : null}

      <Dialog open={releaseOpen} onOpenChange={(open) => !open && !saving && setReleaseOpen(false)}>
        <DialogContent size="md" onInteractOutside={() => !saving && setReleaseOpen(false)}>
          <DialogBody>
            <DialogTitle>Liberar servicio técnico</DialogTitle>
            <DialogDescription className="mt-1">
              Escribe un motivo de 10 a 500 caracteres. Esta acción también libera la dirección
              asociada.
            </DialogDescription>
            {actionError ? (
              <Alert variant="error" icon={<AlertCircle />} live="polite">
                <AlertTitle>No fue posible liberar el servicio</AlertTitle>
                <AlertDescription>{actionError}</AlertDescription>
              </Alert>
            ) : null}
            <Textarea
              id="provisioning-release-reason"
              containerClassName="mt-4"
              label="Motivo"
              minLength={10}
              maxLength={500}
              rows={4}
              value={releaseReason}
              disabled={saving}
              onChange={(event) => setReleaseReason(event.target.value)}
            />
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              disabled={saving}
              onClick={() => setReleaseOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="primary"
              className="min-h-11"
              loading={saving}
              disabled={
                saving || releaseReason.trim().length < 10 || releaseReason.trim().length > 500
              }
              onClick={() => void release()}
            >
              Liberar servicio
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
