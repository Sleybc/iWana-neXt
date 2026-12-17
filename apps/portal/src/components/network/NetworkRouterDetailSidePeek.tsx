'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ConvertLegacyLanBodySchema, CreateRouterInterfaceBaseBodySchema } from '@iwana/shared';
import type {
  ConvertLegacyLanBody,
  CreateRouterInterfaceBaseBody,
  CreateRouterInterfaceIpv4AddressBody,
  CorrectRouterInterfaceIpv4AddressBody,
  Ipv4NetworkExtendedDto,
  RouterDetailDto,
  RouterInterfaceDto,
  RouterInterfaceIpv4AddressDto,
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
  OperationalSidePeek,
  Panel,
  SkeletonBlock,
} from '@iwana/ui';
import {
  getCatalogStatusLabel,
  getCatalogIpProtectionState,
  getCatalogStatusVariant,
  getControlMethodLabel,
  getInterfaceKindLabel,
  getInterfaceStatusLabel,
  getNetworkApiErrorMessage,
  getOrganizationSiteTypeLabel,
  getReservationAvailabilityLabel,
} from './network-catalog-labels';
import {
  AddressCorrectionDialog,
  AddressFormDialog,
  InterfaceFormDialog,
} from './NetworkRouterDetailDialogs';
import type { InterfaceFormValues } from './NetworkRouterDetailDialogs';
import { NetworkRouterFormDialog } from './NetworkRouterFormDialog';
import { NETWORK_PATHS, buildNewIpv4NetworkHref } from './network-return-to';
import {
  NetworkRouterStatusConfirmDialog,
  type RouterStatusTarget,
} from './NetworkRouterStatusConfirmDialog';
import { networkApi } from '@/lib/api-client';
import { ApiError } from '@/lib/api-client';

interface NetworkRouterDetailSidePeekProps {
  routerId: string | null;
  canManage: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusFallbackRef?: RefObject<HTMLElement | null>;
  /** El router cambió (edición o estado): la lista de detrás se vuelve a cargar. */
  onRouterChanged?: () => void;
}

interface AddressPageState {
  items: RouterInterfaceIpv4AddressDto[];
  page: number;
  hasMore: boolean;
  loading: boolean;
  error: string | null;
}

function managementError(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.code === 'IP_PROTECTION_PENDING') {
    return 'Todavía no puedes registrar direcciones en esta interfaz. Puedes crear la red con bloque y puerta de enlace.';
  }
  return getNetworkApiErrorMessage(error, fallback);
}

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function formatChangedAt(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * Detalle del router de solo lectura (flujo 4 de la spec 2026-12-13, §3.29): side peek `lg` sin
 * campos; cada formulario abre un diálogo apilado encima y, al guardar, el detalle se actualiza
 * detrás. El pie trae «Cerrar», «Editar router» y el botón de estado (D4-2).
 */
export function NetworkRouterDetailSidePeek({
  routerId,
  canManage,
  onOpenChange,
  returnFocusFallbackRef,
  onRouterChanged,
}: NetworkRouterDetailSidePeekProps) {
  const router = useRouter();
  const dataTitleRef = useRef<HTMLHeadingElement>(null);
  const interfacesTitleRef = useRef<HTMLHeadingElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [detail, setDetail] = useState<RouterDetailDto | null>(null);
  const [interfaces, setInterfaces] = useState<RouterInterfaceDto[]>([]);
  const [networks, setNetworks] = useState<Ipv4NetworkExtendedDto[]>([]);
  const [interfacePage, setInterfacePage] = useState(1);
  const [interfacesHaveMore, setInterfacesHaveMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [interfacesLoading, setInterfacesLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailNotFound, setDetailNotFound] = useState(false);
  const [interfacesError, setInterfacesError] = useState<string | null>(null);
  const [networksError, setNetworksError] = useState<string | null>(null);
  const [catalogMetaState, setCatalogMetaState] = useState<'unknown' | 'pending' | 'active'>(
    'unknown',
  );
  const [catalogMetaError, setCatalogMetaError] = useState<string | null>(null);
  const [expandedInterfaceId, setExpandedInterfaceId] = useState<string | null>(null);
  const [addressPages, setAddressPages] = useState<Record<string, AddressPageState>>({});
  const [interfaceForm, setInterfaceForm] = useState<'create' | 'convert' | null>(null);
  const [addingAddressTo, setAddingAddressTo] = useState<string | null>(null);
  const [correctingAddress, setCorrectingAddress] = useState<RouterInterfaceIpv4AddressDto | null>(
    null,
  );
  const [editOpen, setEditOpen] = useState(false);
  const [statusTarget, setStatusTarget] = useState<RouterStatusTarget | null>(null);
  // Último formulario de interfaz abierto: el destino de retorno no cambia mientras el diálogo se cierra.
  const lastInterfaceFormRef = useRef<'create' | 'convert'>('create');
  if (interfaceForm) lastInterfaceFormRef.current = interfaceForm;
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [pendingInterfaceId, setPendingInterfaceId] = useState<string | null>(null);

  const loadDetails = useCallback(async () => {
    if (!routerId) return;
    setLoading(true);
    setDetailError(null);
    setDetailNotFound(false);
    setNetworksError(null);
    setCatalogMetaError(null);
    setCatalogMetaState('unknown');
    const [detailResult, networksResult, metaResult] = await Promise.allSettled([
      networkApi.getRouter(routerId),
      networkApi.listIpv4Networks({ routerId, page: 1, limit: 20 }),
      networkApi.getCatalogMeta(),
    ]);
    if (detailResult.status === 'fulfilled') {
      setDetail(detailResult.value);
    } else {
      setDetail(null);
      // El servidor responde 404 (no 403) para un router de otra empresa o inexistente.
      setDetailNotFound(
        detailResult.reason instanceof ApiError && detailResult.reason.status === 404,
      );
      setDetailError(
        getNetworkApiErrorMessage(
          detailResult.reason,
          'No pudimos cargar el router. Vuelve a cargar.',
        ),
      );
    }
    if (networksResult.status === 'fulfilled') {
      setNetworks(networksResult.value.data);
    } else {
      setNetworks([]);
      setNetworksError(
        getNetworkApiErrorMessage(
          networksResult.reason,
          'No pudimos cargar las redes asociadas. Vuelve a cargar.',
        ),
      );
    }
    if (metaResult.status === 'fulfilled') {
      const state = getCatalogIpProtectionState(metaResult.value);
      setCatalogMetaState(state);
      setCatalogMetaError(
        state === 'unknown'
          ? 'No pudimos verificar si las direcciones de infraestructura están protegidas. Por seguridad, no puedes registrar ni cambiar direcciones ahora.'
          : null,
      );
    } else {
      setCatalogMetaState('unknown');
      setCatalogMetaError(
        'No pudimos verificar si las direcciones de infraestructura están protegidas. Por seguridad, no puedes registrar ni cambiar direcciones ahora.',
      );
    }
    setLoading(false);
  }, [routerId]);

  const loadInterfaces = useCallback(
    async (page: number, append: boolean) => {
      if (!routerId) return;
      setInterfacesLoading(true);
      setInterfacesError(null);
      try {
        const result = await networkApi.listRouterInterfaces(routerId, { page, limit: 20 });
        setInterfaces((current) => (append ? [...current, ...result.data] : result.data));
        setInterfacePage(page);
        setInterfacesHaveMore(result.meta.hasMore);
      } catch (error) {
        setInterfacesError(
          getNetworkApiErrorMessage(error, 'No pudimos cargar las interfaces. Vuelve a cargar.'),
        );
      } finally {
        setInterfacesLoading(false);
      }
    },
    [routerId],
  );

  useEffect(() => {
    if (!routerId) {
      setDetail(null);
      setInterfaces([]);
      setNetworks([]);
      setAddressPages({});
      return;
    }
    setDetail(null);
    setInterfaces([]);
    setNetworks([]);
    setAddressPages({});
    setInterfacePage(1);
    setExpandedInterfaceId(null);
    setCatalogMetaState('unknown');
    setInterfaceForm(null);
    setAddingAddressTo(null);
    setCorrectingAddress(null);
    setSuccessMessage(null);
    setMutationError(null);
    setDialogError(null);
    setEditOpen(false);
    setStatusTarget(null);
    void loadDetails();
    void loadInterfaces(1, false);
  }, [loadDetails, loadInterfaces, routerId]);

  const loadAddresses = useCallback(
    async (interfaceId: string, page: number, append: boolean) => {
      if (!routerId) return;
      setAddressPages((current) => ({
        ...current,
        [interfaceId]: {
          items: current[interfaceId]?.items ?? [],
          page: current[interfaceId]?.page ?? 1,
          hasMore: current[interfaceId]?.hasMore ?? false,
          loading: true,
          error: null,
        },
      }));
      try {
        const result = await networkApi.listRouterInterfaceAddresses(routerId, interfaceId, {
          page,
          limit: 20,
        });
        setAddressPages((current) => ({
          ...current,
          [interfaceId]: {
            items: append ? [...(current[interfaceId]?.items ?? []), ...result.data] : result.data,
            page,
            hasMore: result.meta.hasMore,
            loading: false,
            error: null,
          },
        }));
      } catch (error) {
        setAddressPages((current) => ({
          ...current,
          [interfaceId]: {
            items: current[interfaceId]?.items ?? [],
            page: current[interfaceId]?.page ?? 1,
            hasMore: current[interfaceId]?.hasMore ?? false,
            loading: false,
            error: getNetworkApiErrorMessage(
              error,
              'No pudimos cargar las direcciones. Vuelve a cargar.',
            ),
          },
        }));
      }
    },
    [routerId],
  );

  const toggleInterfaceAddresses = (interfaceId: string) => {
    if (expandedInterfaceId === interfaceId) {
      setExpandedInterfaceId(null);
      return;
    }
    setExpandedInterfaceId(interfaceId);
    if (!addressPages[interfaceId]) void loadAddresses(interfaceId, 1, false);
  };

  const createInterface = async (values: InterfaceFormValues, convert: boolean) => {
    if (!routerId || !detail || dialogBusy) return;
    setDialogBusy(true);
    setDialogError(null);
    setSuccessMessage(null);
    try {
      if (convert) {
        const body: ConvertLegacyLanBody = ConvertLegacyLanBodySchema.parse({
          convertLegacyLan: true,
          routerVersion: detail.version,
          name: values.name,
          kind: values.kind,
          ...(values.notes ? { notes: values.notes } : {}),
          ...(values.addressWithPrefix && catalogMetaState === 'active'
            ? { address: { addressWithPrefix: values.addressWithPrefix } }
            : {}),
        });
        await networkApi.convertLegacyLanInterface(routerId, body);
        setSuccessMessage('La referencia LAN anterior se convirtió en una interfaz.');
      } else {
        const body: CreateRouterInterfaceBaseBody = CreateRouterInterfaceBaseBodySchema.parse({
          name: values.name,
          kind: values.kind,
          ...(values.notes ? { notes: values.notes } : {}),
        });
        await networkApi.createRouterInterface(routerId, body);
        setSuccessMessage('Interfaz agregada.');
      }
      setInterfaceForm(null);
      await Promise.all([loadDetails(), loadInterfaces(1, false)]);
    } catch (error) {
      setDialogError(
        managementError(
          error,
          'No pudimos guardar la interfaz. Revisa los datos e intenta nuevamente.',
        ),
      );
    } finally {
      setDialogBusy(false);
    }
  };

  const createAddress = async (
    interfaceId: string,
    values: CreateRouterInterfaceIpv4AddressBody,
  ) => {
    if (!routerId || catalogMetaState !== 'active' || dialogBusy) return;
    setDialogBusy(true);
    setDialogError(null);
    setSuccessMessage(null);
    try {
      await networkApi.createRouterInterfaceAddress(routerId, interfaceId, values);
      setAddingAddressTo(null);
      setSuccessMessage('Dirección agregada.');
      await loadAddresses(interfaceId, 1, false);
      await loadDetails();
    } catch (error) {
      setDialogError(
        managementError(
          error,
          'No pudimos registrar la dirección. Revisa los datos e intenta nuevamente.',
        ),
      );
    } finally {
      setDialogBusy(false);
    }
  };

  const correctAddress = async (
    address: RouterInterfaceIpv4AddressDto,
    values: CorrectRouterInterfaceIpv4AddressBody,
  ) => {
    if (!routerId || catalogMetaState !== 'active' || dialogBusy) return;
    setDialogBusy(true);
    setDialogError(null);
    setSuccessMessage(null);
    try {
      const result = await networkApi.correctRouterInterfaceAddress(
        routerId,
        address.interfaceId,
        address.id,
        values,
      );
      setCorrectingAddress(null);
      setSuccessMessage(
        result.releasedHost
          ? `Dirección corregida. La IP anterior ${result.releasedHost} dejó de estar protegida.`
          : 'Dirección corregida.',
      );
      await loadAddresses(address.interfaceId, 1, false);
      await loadDetails();
    } catch (error) {
      setDialogError(
        managementError(
          error,
          'No pudimos corregir la dirección. Revisa los datos e intenta nuevamente.',
        ),
      );
    } finally {
      setDialogBusy(false);
    }
  };

  // D4-3: activar o inactivar una interfaz no pide confirmación; el efecto se revierte al instante.
  const toggleInterfaceStatus = async (item: RouterInterfaceDto) => {
    if (!routerId) return;
    setPendingInterfaceId(item.id);
    setMutationError(null);
    setSuccessMessage(null);
    try {
      const next = item.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
      await networkApi.setRouterInterfaceStatus(routerId, item.id, item.version, next);
      setSuccessMessage(`Interfaz ${item.name} ${next === 'ACTIVE' ? 'activa' : 'inactiva'}.`);
      await loadInterfaces(1, false);
    } catch (error) {
      setMutationError(
        getNetworkApiErrorMessage(error, 'No pudimos actualizar el estado de la interfaz.'),
      );
    } finally {
      setPendingInterfaceId(null);
    }
  };

  const closeDialog = (reset: () => void) => () => {
    if (dialogBusy) return;
    reset();
    setDialogError(null);
  };

  const showAddressActions = canManage && catalogMetaState === 'active';
  const isOpen = routerId !== null;
  const deactivating = detail?.status === 'ACTIVE';
  const sectionCount = (value: number | undefined) => (typeof value === 'number' ? value : 0);

  const peekBusy = loading || pendingInterfaceId !== null || dialogBusy;
  const siteLabel = detail?.organizationSiteId
    ? (detail.organizationSite?.name ?? 'Sede no disponible')
    : 'Sin sede asociada';
  const nodeLabel = detail?.commercialNodeId
    ? (detail.commercialNode?.name ?? 'Nodo no disponible')
    : 'Sin nodo comercial';

  return (
    <>
      <OperationalSidePeek
        open={isOpen}
        onOpenChange={onOpenChange}
        title={detail?.name ?? 'Detalle del router'}
        description={
          detail ? `${siteLabel} · ${nodeLabel}` : 'Consulta sus interfaces, direcciones y redes.'
        }
        size="lg"
        busy={peekBusy}
        titleRef={titleRef}
        initialFocusRef={titleRef}
        {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={peekBusy}
              onClick={() => onOpenChange(false)}
            >
              Cerrar
            </Button>
            {canManage && detail ? (
              <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>*]:flex-1">
                <Button type="button" variant="secondary" onClick={() => setEditOpen(true)}>
                  Editar router
                </Button>
                <Button
                  type="button"
                  variant={deactivating ? 'softDestructive' : 'primary'}
                  onClick={() =>
                    setStatusTarget({
                      id: detail.id,
                      name: detail.name,
                      status: detail.status,
                      version: detail.version,
                    })
                  }
                >
                  {deactivating ? 'Desactivar router' : 'Activar router'}
                </Button>
              </div>
            ) : null}
          </div>
        }
      >
        <div className="space-y-6">
          {/* R6: región `status` persistente; el aviso de éxito entra sin `role` propio. */}
          <div role="status">
            {successMessage ? (
              <Alert variant="success" live="off">
                <AlertDescription className="mt-0">{successMessage}</AlertDescription>
              </Alert>
            ) : null}
          </div>
          {detailError ? (
            <Alert
              variant="error"
              {...(detailNotFound
                ? {}
                : {
                    action: (
                      <Button type="button" variant="secondary" onClick={() => void loadDetails()}>
                        Volver a cargar
                      </Button>
                    ),
                  })}
            >
              <AlertTitle>
                {detailNotFound ? 'No encontramos este router' : 'No pudimos cargar el router'}
              </AlertTitle>
              <AlertDescription>{detailError}</AlertDescription>
            </Alert>
          ) : loading && !detail ? (
            <section aria-busy="true" className="space-y-3">
              <p role="status" className="sr-only">
                Cargando el router…
              </p>
              <SkeletonBlock className="h-20 w-full" />
              <SkeletonBlock className="h-32 w-full" />
            </section>
          ) : detail ? (
            <>
              {mutationError ? (
                <Alert variant="error">
                  <AlertTitle>No se guardaron los cambios</AlertTitle>
                  <AlertDescription>{mutationError}</AlertDescription>
                </Alert>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={getCatalogStatusVariant(detail.status)} size="md">
                  {getCatalogStatusLabel(detail.status)} en el catálogo
                </Badge>
                <Badge variant="neutral" size="md">
                  {pluralize(sectionCount(detail.interfaceCount), 'interfaz', 'interfaces')}
                </Badge>
                <Badge variant="neutral" size="md">
                  {pluralize(sectionCount(detail.networkCount), 'red IPv4', 'redes IPv4')}
                </Badge>
              </div>

              <Panel title="Datos del router" headingLevel={3} titleRef={dataTitleRef}>
                <div className="space-y-3">
                  <div className="@container">
                    <DescriptionList>
                      <DescriptionItem label="Dirección de gestión">
                        {detail.managementHost}
                      </DescriptionItem>
                      <DescriptionItem
                        label="Estado"
                        secondary={
                          detail.status === 'ACTIVE'
                            ? 'Disponible para reservas.'
                            : 'Sin reservas nuevas: el router está inactivo.'
                        }
                      >
                        {getCatalogStatusLabel(detail.status)}
                      </DescriptionItem>
                      <DescriptionItem label="Sede">{siteLabel}</DescriptionItem>
                      <DescriptionItem label="Nodo comercial">{nodeLabel}</DescriptionItem>
                      <DescriptionItem label="Métodos de control">
                        <ul className="space-y-1">
                          {detail.supportedControlMethods.map((method) => (
                            <li key={method}>{getControlMethodLabel(method)}</li>
                          ))}
                        </ul>
                      </DescriptionItem>
                      <DescriptionItem label="Último cambio">
                        {formatChangedAt(detail.updatedAt)}
                      </DescriptionItem>
                    </DescriptionList>
                  </div>
                  {detail.lanInterface ? (
                    <Card variant="soft">
                      <CardContent className="space-y-2">
                        <p className="text-sm font-medium">
                          Referencia LAN anterior: <span>{detail.lanInterface}</span>
                        </p>
                        <p className="text-xs leading-5 text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          Dato heredado. No es una interfaz registrada.
                        </p>
                        {detail.legacyLanInterfaceId ? (
                          <p className="text-sm">Convertida en una interfaz registrada.</p>
                        ) : canManage ? (
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => {
                              setDialogError(null);
                              setInterfaceForm('convert');
                            }}
                          >
                            Convertir en interfaz
                          </Button>
                        ) : null}
                      </CardContent>
                    </Card>
                  ) : null}
                </div>
              </Panel>

              <Panel
                title="Interfaces"
                headingLevel={3}
                titleRef={interfacesTitleRef}
                description="Registra las interfaces que ya existen en el router."
                actions={
                  canManage ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="lg"
                      onClick={() => {
                        setDialogError(null);
                        setInterfaceForm('create');
                      }}
                    >
                      Agregar interfaz
                    </Button>
                  ) : undefined
                }
              >
                <div className="space-y-3">
                  {catalogMetaError ? (
                    <Alert variant="warning">
                      <AlertTitle>Protección sin verificar</AlertTitle>
                      <AlertDescription>{catalogMetaError}</AlertDescription>
                    </Alert>
                  ) : catalogMetaState === 'pending' ? (
                    <Alert variant="warning">
                      <AlertTitle>Registro de direcciones no disponible</AlertTitle>
                      <AlertDescription>
                        Todavía no puedes registrar ni cambiar direcciones locales. Puedes continuar
                        registrando interfaces y redes con bloque y puerta de enlace.
                      </AlertDescription>
                    </Alert>
                  ) : catalogMetaState === 'active' ? (
                    <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      El servidor habilitó la administración de direcciones IP locales. El estado
                      del catálogo del router es independiente.
                    </p>
                  ) : null}
                  {interfacesError ? (
                    <Alert
                      variant="error"
                      action={
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => void loadInterfaces(1, false)}
                        >
                          Volver a cargar
                        </Button>
                      }
                    >
                      <AlertTitle>No pudimos cargar las interfaces</AlertTitle>
                      <AlertDescription>{interfacesError}</AlertDescription>
                    </Alert>
                  ) : interfacesLoading && interfaces.length === 0 ? (
                    <div aria-busy="true" className="space-y-2">
                      <SkeletonBlock className="h-24 w-full" />
                      <SkeletonBlock className="h-24 w-full" />
                    </div>
                  ) : interfaces.length === 0 ? (
                    <EmptyState
                      variant="embedded"
                      title="Este router aún no tiene interfaces registradas."
                      message={
                        canManage
                          ? 'Agrega una interfaz para organizar sus direcciones y asociar redes.'
                          : 'Las interfaces aparecerán cuando se registren en el catálogo.'
                      }
                    />
                  ) : (
                    <div className="space-y-3">
                      {interfaces.map((item) => {
                        const addressPage = addressPages[item.id];
                        const expanded = expandedInterfaceId === item.id;
                        return (
                          <Card key={item.id} variant="soft">
                            <CardContent>
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <h4 className="break-words text-sm font-semibold">{item.name}</h4>
                                  <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                    {getInterfaceKindLabel(item.kind)} ·{' '}
                                    {getInterfaceStatusLabel(item.status)}
                                  </p>
                                  {item.status === 'INACTIVE' ? (
                                    <p className="mt-1 text-xs leading-5 text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                      No admite nuevas reservas. Sus direcciones registradas se
                                      conservan.
                                    </p>
                                  ) : null}
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    onClick={() => toggleInterfaceAddresses(item.id)}
                                  >
                                    {expanded
                                      ? 'Ocultar direcciones'
                                      : `Ver direcciones (${item.ipv4AddressCount})`}
                                  </Button>
                                  {canManage ? (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      disabled={pendingInterfaceId === item.id}
                                      onClick={() => void toggleInterfaceStatus(item)}
                                      aria-label={`${item.status === 'ACTIVE' ? 'Inactivar' : 'Activar'} interfaz ${item.name}`}
                                    >
                                      {item.status === 'ACTIVE'
                                        ? 'Inactivar interfaz'
                                        : 'Activar interfaz'}
                                    </Button>
                                  ) : null}
                                </div>
                              </div>
                              {expanded ? (
                                <div className="mt-4 space-y-3 border-t border-line-subtle pt-4">
                                  {addressPage?.error ? (
                                    <Alert
                                      variant="error"
                                      action={
                                        <Button
                                          type="button"
                                          variant="secondary"
                                          onClick={() => void loadAddresses(item.id, 1, false)}
                                        >
                                          Volver a cargar
                                        </Button>
                                      }
                                    >
                                      <AlertTitle>No pudimos cargar las direcciones</AlertTitle>
                                      <AlertDescription>{addressPage.error}</AlertDescription>
                                    </Alert>
                                  ) : addressPage?.loading && addressPage.items.length === 0 ? (
                                    <div aria-busy="true">
                                      <SkeletonBlock className="h-16 w-full" />
                                    </div>
                                  ) : addressPage?.items.length ? (
                                    <ul
                                      aria-label={`Direcciones de ${item.name}`}
                                      className="space-y-2"
                                    >
                                      {addressPage.items.map((address) => (
                                        <li
                                          key={address.id}
                                          className="flex flex-wrap items-center justify-between gap-2"
                                        >
                                          <span className="font-mono text-sm">
                                            {address.addressWithPrefix}
                                          </span>
                                          {showAddressActions && item.status === 'ACTIVE' ? (
                                            <Button
                                              type="button"
                                              variant="ghost"
                                              onClick={() => {
                                                setDialogError(null);
                                                setCorrectingAddress(address);
                                              }}
                                            >
                                              Corregir dirección
                                            </Button>
                                          ) : null}
                                        </li>
                                      ))}
                                    </ul>
                                  ) : (
                                    <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                      Sin direcciones registradas.
                                    </p>
                                  )}
                                  {item.status === 'INACTIVE' && canManage ? (
                                    <p className="text-xs leading-5 text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                      Activa la interfaz antes de registrar o cambiar sus
                                      direcciones.
                                    </p>
                                  ) : null}
                                  {showAddressActions && item.status === 'ACTIVE' ? (
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      onClick={() => {
                                        setDialogError(null);
                                        setAddingAddressTo(item.id);
                                      }}
                                    >
                                      Agregar dirección
                                    </Button>
                                  ) : null}
                                  {addressPage?.hasMore ? (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      disabled={addressPage.loading}
                                      onClick={() =>
                                        void loadAddresses(item.id, addressPage.page + 1, true)
                                      }
                                    >
                                      Cargar más direcciones
                                    </Button>
                                  ) : null}
                                </div>
                              ) : null}
                            </CardContent>
                          </Card>
                        );
                      })}
                      {interfacesHaveMore ? (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={interfacesLoading}
                          onClick={() => void loadInterfaces(interfacePage + 1, true)}
                        >
                          Cargar más interfaces
                        </Button>
                      ) : null}
                    </div>
                  )}
                </div>
              </Panel>

              <Panel
                title="Redes IPv4"
                headingLevel={3}
                description="El estado del catálogo y la disponibilidad para reservas se muestran por separado."
                actions={
                  canManage ? (
                    <Button
                      type="button"
                      variant="primary"
                      onClick={() =>
                        // D2-3: tras crear la red vuelve a este detalle, que se reabre con la red nueva.
                        router.push(
                          buildNewIpv4NetworkHref(
                            detail.id,
                            `${NETWORK_PATHS.routers}?routerId=${encodeURIComponent(detail.id)}`,
                          ),
                        )
                      }
                    >
                      Agregar red
                    </Button>
                  ) : undefined
                }
              >
                <div className="space-y-3">
                  {networksError ? (
                    <Alert
                      variant="error"
                      action={
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => void loadDetails()}
                        >
                          Volver a cargar
                        </Button>
                      }
                    >
                      <AlertTitle>No pudimos cargar las redes</AlertTitle>
                      <AlertDescription>{networksError}</AlertDescription>
                    </Alert>
                  ) : networks.length === 0 ? (
                    <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      Este router aún no tiene redes IPv4. Se registran desde «Redes IPv4».
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {networks.map((networkItem) => (
                        <li key={networkItem.id}>
                          <Card variant="soft">
                            <CardContent className="space-y-1">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div>
                                  <p className="text-sm font-medium">{networkItem.name}</p>
                                  <p className="mt-1 font-mono text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                    {networkItem.cidr} · {networkItem.gateway}
                                  </p>
                                </div>
                                <Badge variant={getCatalogStatusVariant(networkItem.status)}>
                                  {getCatalogStatusLabel(networkItem.status)}
                                </Badge>
                              </div>
                              <p className="text-xs leading-5 text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                {getReservationAvailabilityLabel(
                                  networkItem.reservationAvailability,
                                  networkItem.interface?.name,
                                )}
                              </p>
                              <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                Interfaz asociada:{' '}
                                {networkItem.interface?.name ?? 'Sin interfaz asociada'}
                              </p>
                            </CardContent>
                          </Card>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Button asChild variant="link">
                    <Link
                      href={`/dashboard/network/ipv4-networks?networks.routerId=${encodeURIComponent(detail.id)}`}
                    >
                      Ver redes IPv4
                    </Link>
                  </Button>
                </div>
              </Panel>
            </>
          ) : null}
        </div>
      </OperationalSidePeek>

      <InterfaceFormDialog
        open={interfaceForm !== null}
        mode={interfaceForm ?? 'create'}
        defaultName={interfaceForm === 'convert' ? (detail?.lanInterface ?? '') : ''}
        routerVersion={detail?.version ?? 1}
        allowAddress={catalogMetaState === 'active'}
        busy={dialogBusy}
        error={dialogError}
        returnFocusFallbackRef={
          lastInterfaceFormRef.current === 'convert' ? dataTitleRef : interfacesTitleRef
        }
        onClose={closeDialog(() => setInterfaceForm(null))}
        onSubmit={(values) => void createInterface(values, interfaceForm === 'convert')}
      />
      <AddressFormDialog
        open={addingAddressTo !== null}
        busy={dialogBusy}
        error={dialogError}
        returnFocusFallbackRef={interfacesTitleRef}
        onClose={closeDialog(() => setAddingAddressTo(null))}
        onSubmit={(values) => {
          if (addingAddressTo) void createAddress(addingAddressTo, values);
        }}
      />
      <AddressCorrectionDialog
        open={correctingAddress !== null}
        address={correctingAddress}
        busy={dialogBusy}
        error={dialogError}
        returnFocusFallbackRef={interfacesTitleRef}
        onClose={closeDialog(() => setCorrectingAddress(null))}
        onSubmit={(values) => {
          if (correctingAddress) void correctAddress(correctingAddress, values);
        }}
      />
      {detail ? (
        <NetworkRouterFormDialog
          open={editOpen}
          router={detail}
          canManage={canManage}
          returnFocusFallbackRef={dataTitleRef}
          onClose={() => setEditOpen(false)}
          onStale={() => void loadDetails()}
          onSaved={async () => {
            await loadDetails();
            onRouterChanged?.();
            setSuccessMessage('Cambios guardados.');
          }}
        />
      ) : null}
      <NetworkRouterStatusConfirmDialog
        router={statusTarget}
        returnFocusFallbackRef={dataTitleRef}
        onClose={() => setStatusTarget(null)}
        onChanged={async (target, nextStatus) => {
          await loadDetails();
          onRouterChanged?.();
          setSuccessMessage(
            `Router ${target.name} ${nextStatus === 'ACTIVE' ? 'activado' : 'desactivado'}.`,
          );
        }}
      />
    </>
  );
}
