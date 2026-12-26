'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AccessPermissionKey } from '@iwana/shared';
import type {
  ControlMethod,
  ControlParams,
  Ipv4NetworkDto,
  ProvisioningOrderContextDto,
  RouterDto,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  ConfirmDialog,
  DescriptionItem,
  DescriptionList,
  FormActionBar,
  FormErrorSummary,
  FormPage,
  FormPageSection,
  Input,
  NetworkAddressCell,
  PageHeader,
  Panel,
  ProvisioningStatusBadge,
  RegularizedBadge,
  Select,
  SkeletonBlock,
  buttonVariants,
  guardLeave,
} from '@iwana/ui';
import { ShieldCheck } from 'lucide-react';
import { usePermissions } from '@/components/access-control/permissions-context';
import { ApiError, networkApi } from '@/lib/api-client';
import { collectListPages } from '@/lib/list-meta';
import { requestArrivalFocus } from '@/components/shared/arrival-focus';
import {
  getControlMethodProductLabel,
  getProvisioningErrorMessage,
} from './network-provisioning-labels';
import {
  ControlParameterField,
  formatPlanSpeed,
  getControlParameterLabel,
  getSelectedPlan,
  getSuggestedControlParameter,
} from './provisioning-control-parameter';
import { NETWORK_PATHS, resolveNetworkReturnTo } from './network-return-to';

const CATALOG_LIMIT = 100;
const DEFAULT_METHOD: ControlMethod = 'SIMPLE_QUEUE_STATIC_IP';

type FieldKey = 'routerId' | 'networkId' | 'method' | 'parameterValue';
type RegularizedService = Awaited<ReturnType<typeof networkApi.regularizeProvisioning>>;

const FIELD_ORDER: readonly FieldKey[] = ['routerId', 'networkId', 'method', 'parameterValue'];

const copyFailed = {
  title: 'No pudimos copiar',
  description: 'Selecciona el texto y cópialo manualmente.',
} as const;

/**
 * «Regularizar» como página de formulario (flujo 3 de la spec 2026-12-13, §3): elige el servicio
 * que se registra y, con «Regularizar servicio», abre el `ConfirmDialog` con motivo, que es la
 * última confirmación y la única que llama a la API. El resultado y la instrucción manual quedan en
 * la misma página para poder leerlos y copiarlos (D3-2).
 */
export function RegularizeProvisioningClient() {
  const appRouter = useRouter();
  const searchParams = useSearchParams();
  const { hasPermission } = usePermissions();
  const canReadReservationsPause = hasPermission(AccessPermissionKey.NETWORK_PROVISIONING_READ);
  const executionOrderId = searchParams.get('executionOrderId') ?? '';
  const queueHref =
    resolveNetworkReturnTo(searchParams.get('returnTo'), [NETWORK_PATHS.provisioning]) ??
    NETWORK_PATHS.provisioning;

  const formId = `regularize-${useId()}`;
  const headingId = `${formId}-title`;
  const ids = {
    routerId: `${formId}-router`,
    networkId: `${formId}-network`,
    ip: `${formId}-ip`,
    method: `${formId}-method`,
    parameterValue: `${formId}-parameter`,
    contract: `${formId}-contract`,
  };
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const resultRef = useRef<HTMLHeadingElement | null>(null);
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const pauseReportedByServer = useRef(false);
  const arrivedRef = useRef(false);

  const [context, setContext] = useState<ProvisioningOrderContextDto | null>(null);
  const [routers, setRouters] = useState<RouterDto[]>([]);
  const [networks, setNetworks] = useState<Ipv4NetworkDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reservationsPaused, setReservationsPaused] = useState<boolean | null>(null);

  const [routerId, setRouterId] = useState('');
  const [networkId, setNetworkId] = useState('');
  const [requestedIp, setRequestedIp] = useState('');
  const [method, setMethod] = useState<ControlMethod>(DEFAULT_METHOD);
  const [typedParameter, setTypedParameter] = useState<string | null>(null);
  const [contractId, setContractId] = useState('');
  const [touched, setTouched] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [attempted, setAttempted] = useState(false);
  const [submitAttempt, setSubmitAttempt] = useState(0);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [completed, setCompleted] = useState<RegularizedService | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  const load = useCallback(async () => {
    if (!executionOrderId) {
      setLoadError('Falta la orden que se quiere regularizar.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    pauseReportedByServer.current = false;
    setReservationsPaused(null);
    if (canReadReservationsPause) {
      void networkApi
        .getProvisioningMeta()
        .then((metadata) => {
          if (!pauseReportedByServer.current) {
            setReservationsPaused(metadata.reservationsPaused);
          }
        })
        .catch(() => {
          if (!pauseReportedByServer.current) setReservationsPaused(null);
        });
    }
    try {
      const [orderContext, routerResponse, networkResponse] = await Promise.all([
        networkApi.getProvisioningContext(executionOrderId),
        collectListPages(
          (page) => networkApi.listRouters({ page, limit: CATALOG_LIMIT, status: 'ACTIVE' }),
          { limit: CATALOG_LIMIT },
        ),
        collectListPages(
          (page) => networkApi.listIpv4Networks({ page, limit: CATALOG_LIMIT, status: 'ACTIVE' }),
          { limit: CATALOG_LIMIT },
        ),
      ]);
      if (!('executionOrder' in orderContext)) {
        setLoadError('Esta orden no se puede regularizar.');
        return;
      }
      setContext(orderContext);
      setTypedParameter(null);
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
    } catch (cause) {
      setLoadError(
        getProvisioningErrorMessage(
          cause,
          'Vuelve a cargar la orden. Si sigue igual, avisa a soporte.',
        ),
      );
    } finally {
      setLoading(false);
    }
  }, [canReadReservationsPause, executionOrderId]);

  useEffect(() => {
    void load();
  }, [load]);

  // R6: al llegar, el foco va al `h1` cuando ya hay contenido (no sobre el esqueleto).
  useEffect(() => {
    if (loading || arrivedRef.current) return;
    arrivedRef.current = true;
    headingRef.current?.focus();
  }, [loading]);

  useEffect(() => {
    if (completed) resultRef.current?.focus();
  }, [completed]);

  const selectedRouter = routers.find((router) => router.id === routerId) ?? null;
  const availableNetworks = networks.filter((network) => network.routerId === routerId);
  const selectedNetwork = availableNetworks.find((network) => network.id === networkId) ?? null;
  const methods = selectedRouter?.supportedControlMethods ?? [];
  const orderNumber = context?.executionOrder.executionOrderNumber ?? null;
  const subscriberLabel = context?.subscriber.displayLabel ?? '';
  const plan = context ? getSelectedPlan(context, contractId) : null;
  const parameterValue =
    typedParameter ?? getSuggestedControlParameter(method, context?.suggestedQueueName ?? '', plan);

  const fieldLabels: Record<FieldKey, string> = {
    routerId: 'Router',
    networkId: 'Red IPv4',
    method: 'Método de control',
    parameterValue: getControlParameterLabel(method),
  };
  const fieldIds: Record<FieldKey, string> = {
    routerId: ids.routerId,
    networkId: ids.networkId,
    method: ids.method,
    parameterValue: ids.parameterValue,
  };
  const errorItems = FIELD_ORDER.flatMap((field) => {
    const message = errors[field];
    return message ? [{ fieldId: fieldIds[field], label: fieldLabels[field], message }] : [];
  });
  const errorItemsRef = useRef(errorItems);
  errorItemsRef.current = errorItems;

  // R4: con 2 o más errores el foco va al resumen; con uno, al campo. Tras pintar los errores.
  useEffect(() => {
    if (submitAttempt === 0) return;
    const items = errorItemsRef.current;
    if (items.length >= 2) summaryRef.current?.focus();
    else if (items.length === 1) document.getElementById(items[0]!.fieldId)?.focus();
  }, [submitAttempt]);

  const touch = () => setTouched(true);
  const clearError = (field: FieldKey) =>
    setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
  /** Lo escrito es del método con el que se escribió: con otro método se descarta. */
  const changeMethod = (next: ControlMethod) => {
    if (next !== method) setTypedParameter(null);
    setMethod(next);
  };

  const validate = (): Partial<Record<FieldKey, string>> => {
    const next: Partial<Record<FieldKey, string>> = {};
    if (!routerId) next.routerId = 'Elige un router.';
    if (!networkId) next.networkId = 'Elige una red IPv4.';
    if (!methods.includes(method)) next.method = 'Elige un método de control que admita el router.';
    if (!parameterValue.trim()) {
      next.parameterValue =
        method === 'SIMPLE_QUEUE_STATIC_IP'
          ? 'Ingresa el nombre de la cola.'
          : 'Ingresa la lista de direcciones PCQ.';
    }
    return next;
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (reservationsPaused === true || saving) return;
    const next = validate();
    setErrors(next);
    setAttempted(true);
    setSubmitAttempt((count) => count + 1);
    if (Object.keys(next).length === 0) setConfirmOpen(true);
  };

  const confirm = async (reason: string) => {
    if (!context || saving) return;
    const controlParams: ControlParams =
      method === 'SIMPLE_QUEUE_STATIC_IP'
        ? { method, queueName: parameterValue.trim() }
        : { method, addressList: parameterValue.trim() };
    setSaving(true);
    setDialogError(null);
    try {
      const service = await networkApi.regularizeProvisioning({
        executionOrderId,
        routerId,
        ipv4NetworkId: networkId,
        ...(requestedIp.trim() ? { requestedIp: requestedIp.trim() } : {}),
        controlParams,
        ...(contractId ? { contractId } : {}),
        reason,
      });
      setConfirmOpen(false);
      setCompleted(service);
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'RESERVATIONS_PAUSED') {
        // El servidor manda: el diálogo se cierra y la página muestra la alerta de pausa.
        pauseReportedByServer.current = true;
        setReservationsPaused(true);
        setConfirmOpen(false);
      } else {
        setDialogError(getProvisioningErrorMessage(cause));
      }
    } finally {
      setSaving(false);
    }
  };

  const copyInstruction = async () => {
    const instruction = completed?.routerInstruction;
    if (!instruction || instruction.mode !== 'MANUAL') return;
    try {
      await navigator.clipboard.writeText(instruction.steps.join('\n'));
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  const cancel = () => {
    guardLeave(() => {
      requestArrivalFocus();
      appRouter.replace(queueHref);
    });
  };

  const heading = (
    <PageHeader
      headingId={headingId}
      headingRef={headingRef}
      title={orderNumber ? `Regularizar ${orderNumber}` : 'Regularizar orden'}
      description="Registra el servicio que quedó sin aprovisionar en esta instalación cerrada. Los campos con * son obligatorios."
    />
  );

  const backToQueue = (
    <Link
      href={queueHref}
      replace
      onClick={requestArrivalFocus}
      className={buttonVariants({ variant: 'secondary' })}
    >
      Volver a la cola
    </Link>
  );

  if (loading) {
    return (
      <main className="space-y-6">
        {heading}
        <div role="status" className="sr-only">
          Cargando los datos de la orden cerrada…
        </div>
        <div aria-hidden="true" className="max-w-3xl space-y-6">
          <SkeletonBlock className="h-40 w-full" />
          <SkeletonBlock className="h-72 w-full" />
        </div>
      </main>
    );
  }

  if (loadError || !context) {
    return (
      <main className="space-y-6">
        {heading}
        <Alert
          variant="error"
          action={
            <div className="flex flex-wrap gap-2">
              {executionOrderId ? (
                <Button type="button" variant="secondary" onClick={() => void load()}>
                  Volver a cargar
                </Button>
              ) : null}
              {backToQueue}
            </div>
          }
        >
          <AlertTitle>No pudimos preparar la regularización</AlertTitle>
          <AlertDescription>
            {loadError ?? 'Vuelve a cargar la orden. Si sigue igual, avisa a soporte.'}
          </AlertDescription>
        </Alert>
      </main>
    );
  }

  if (completed) {
    const instruction = completed.routerInstruction;
    const networkLabel =
      completed.network.name === completed.network.cidr
        ? completed.network.cidr
        : `${completed.network.name} · ${completed.network.cidr}`;
    return (
      <main className="space-y-6">
        {heading}
        <div className="max-w-3xl space-y-4">
          <h2
            ref={resultRef}
            tabIndex={-1}
            className="text-lg font-semibold text-iwana-primary focus:outline-none dark:text-white"
          >
            Servicio regularizado
          </h2>
          <Alert variant="success">
            <AlertDescription>
              La orden quedó asociada a un servicio activo. Aplica la instrucción a mano en el
              router.
            </AlertDescription>
          </Alert>
          <Panel title="Servicio registrado" headingLevel={3}>
            <DescriptionList>
              <DescriptionItem label="Estado">
                <span className="inline-flex flex-wrap items-center gap-2">
                  <ProvisioningStatusBadge status={completed.status} />
                  <RegularizedBadge />
                </span>
              </DescriptionItem>
              <DescriptionItem label="Dirección IP">
                {completed.ip ? (
                  <NetworkAddressCell value={completed.ip} copyLabel="dirección IP" />
                ) : (
                  'Sin registrar'
                )}
              </DescriptionItem>
              <DescriptionItem label="Router">{completed.router.name}</DescriptionItem>
              <DescriptionItem label="Red">{networkLabel}</DescriptionItem>
            </DescriptionList>
          </Panel>
          {instruction?.mode === 'MANUAL' ? (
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
                <ol className="list-decimal space-y-1 break-words pl-5 font-mono text-xs leading-5">
                  {instruction.steps.map((step, index) => (
                    <li key={`${index}-${step}`}>{step}</li>
                  ))}
                </ol>
                <p role="status" className="sr-only">
                  {copyState === 'copied' ? 'Instrucción copiada.' : ''}
                </p>
                {copyState === 'failed' ? (
                  <Alert variant="error" placement="inline">
                    <AlertTitle>{copyFailed.title}</AlertTitle>
                    <AlertDescription>{copyFailed.description}</AlertDescription>
                  </Alert>
                ) : null}
              </div>
            </Panel>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Link
              href={queueHref}
              replace
              onClick={requestArrivalFocus}
              className={buttonVariants({ variant: 'primary' })}
            >
              Volver a la cola
            </Link>
            <Link
              href={`/dashboard/operations/execution-orders?executionOrderId=${encodeURIComponent(executionOrderId)}`}
              className={buttonVariants({ variant: 'secondary' })}
            >
              Abrir orden
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const paused = reservationsPaused === true;

  return (
    <main className="space-y-6">
      {heading}
      <FormPage
        id={formId}
        labelledBy={headingId}
        dirty={touched}
        onSubmit={onSubmit}
        actions={
          <FormActionBar
            message={touched ? 'Cambios sin guardar' : ''}
            secondary={
              <Button type="button" variant="secondary" onClick={cancel}>
                Cancelar
              </Button>
            }
            primary={
              <Button type="submit" variant="primary" aria-disabled={paused || undefined}>
                Regularizar servicio
              </Button>
            }
          />
        }
      >
        <FormErrorSummary errors={errorItems} attempted={attempted} ref={summaryRef} />
        {paused ? (
          <Alert variant="warning">
            <AlertTitle as="p">Reservas pausadas</AlertTitle>
            <AlertDescription>
              Las reservas están pausadas temporalmente. Inténtalo más tarde.
            </AlertDescription>
          </Alert>
        ) : null}
        <Alert variant="primary">
          <AlertTitle as="p">Revisa las condiciones</AlertTitle>
          <AlertDescription>
            La orden debe ser una instalación cerrada como ejecutada, tener técnico asignado y quien
            regulariza debe ser una persona distinta del técnico. La configuración del router se
            debe aplicar manualmente.
          </AlertDescription>
        </Alert>

        <FormPageSection titleAs="h2" title="Datos de la orden">
          <DescriptionList>
            <DescriptionItem label="Orden">
              <span className="font-mono">{context.executionOrder.executionOrderNumber}</span>
            </DescriptionItem>
            <DescriptionItem label="Suscriptor">{subscriberLabel}</DescriptionItem>
            <DescriptionItem label="Técnico asignado">
              {context.executionOrder.assignedTechnician?.name ?? 'Sin técnico asignado'}
            </DescriptionItem>
            <DescriptionItem label="Plan">{formatPlanSpeed(plan)}</DescriptionItem>
          </DescriptionList>
        </FormPageSection>

        <FormPageSection
          titleAs="h2"
          title="Servicio que se registra"
          description="Elige dónde queda registrado el servicio. No se escribe nada en el router."
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              id={ids.routerId}
              label="Router"
              required
              requiredIndicator
              value={routerId}
              options={routers.map((router) => ({ value: router.id, label: router.name }))}
              placeholder="Selecciona un router"
              disabled={routers.length === 0}
              {...(errors.routerId ? { error: errors.routerId } : {})}
              onChange={(event) => {
                touch();
                clearError('routerId');
                setRouterId(event.target.value);
                const next = networks.find((network) => network.routerId === event.target.value);
                setNetworkId(next?.id ?? '');
                changeMethod(next?.defaultControlMethod ?? DEFAULT_METHOD);
              }}
            />
            <Select
              id={ids.networkId}
              label="Red IPv4"
              required
              requiredIndicator
              value={networkId}
              options={availableNetworks.map((network) => ({
                value: network.id,
                label: `${network.name} · ${network.cidr}`,
              }))}
              placeholder="Selecciona una red"
              disabled={availableNetworks.length === 0}
              {...(errors.networkId ? { error: errors.networkId } : {})}
              onChange={(event) => {
                touch();
                clearError('networkId');
                const next = availableNetworks.find((network) => network.id === event.target.value);
                setNetworkId(event.target.value);
                if (next) changeMethod(next.defaultControlMethod);
              }}
            />
            <Input
              id={ids.ip}
              mono
              label="Dirección IPv4"
              helperText="Opcional. Si la dejas vacía, se asigna una libre."
              value={requestedIp}
              onChange={(event) => {
                touch();
                setRequestedIp(event.target.value);
              }}
              autoComplete="off"
              spellCheck={false}
            />
            <Select
              id={ids.method}
              label="Método de control"
              required
              requiredIndicator
              value={method}
              options={methods.map((value) => ({
                value,
                label: getControlMethodProductLabel(value),
              }))}
              placeholder="Selecciona un método"
              disabled={methods.length === 0}
              {...(errors.method ? { error: errors.method } : {})}
              onChange={(event) => {
                touch();
                clearError('method');
                changeMethod(event.target.value as ControlMethod);
              }}
            />
            <ControlParameterField
              id={ids.parameterValue}
              method={method}
              value={parameterValue}
              planList={plan?.pcqAddressList ?? ''}
              requiredIndicator
              {...(errors.parameterValue ? { error: errors.parameterValue } : {})}
              onValueChange={(value) => {
                touch();
                clearError('parameterValue');
                setTypedParameter(value);
              }}
              onUsePlanList={() => {
                touch();
                clearError('parameterValue');
                setTypedParameter(null);
              }}
            />
            {context.contracts.length > 0 ? (
              <Select
                id={ids.contract}
                label="Contrato"
                helperText="Opcional."
                value={contractId}
                options={context.contracts.map((contract) => ({
                  value: contract.id,
                  label: contract.alias ?? 'Contrato asociado',
                }))}
                placeholder="Sin asociar contrato"
                onChange={(event) => {
                  touch();
                  clearError('parameterValue');
                  setContractId(event.target.value);
                }}
              />
            ) : null}
          </div>
          {selectedNetwork && selectedNetwork.occupancy.free === 0 ? (
            <Alert variant="warning">
              <AlertDescription>
                Esta red no tiene direcciones libres. Elige otra red o revisa su rango y
                exclusiones.
              </AlertDescription>
            </Alert>
          ) : null}
        </FormPageSection>
      </FormPage>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!open && !saving) {
            setConfirmOpen(false);
            setDialogError(null);
          }
        }}
        title={`¿Regularizar el servicio de ${subscriberLabel}?`}
        description="Queda registrado como servicio activo de origen «Regularizado», con la IP, el router y la red elegidos. La activación comercial puede quedar pendiente si faltan datos del suscriptor."
        note={
          <span className="inline-flex items-start gap-1.5">
            <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            Solo cambia el registro del sistema. No escribe en el router.
          </span>
        }
        reason={{ label: 'Motivo de la regularización' }}
        confirmLabel="Regularizar"
        loading={saving}
        onConfirm={(reason) => void confirm(reason)}
      >
        {dialogError ? (
          <Alert variant="error" live="off">
            <AlertTitle>No se regularizó el servicio</AlertTitle>
            <AlertDescription>{dialogError}</AlertDescription>
          </Alert>
        ) : null}
      </ConfirmDialog>
    </main>
  );
}
