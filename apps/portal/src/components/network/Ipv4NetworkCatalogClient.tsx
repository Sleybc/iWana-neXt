'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AccessPermissionKey } from '@iwana/shared';
import type { Ipv4NetworkExtendedDto, RouterDto } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  EmptyState,
  ListToolbar,
  Panel,
  ProgressMeter,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePageSizeSelect,
  TablePager,
  TableRow,
  TableSkeletonRows,
} from '@iwana/ui';
import { PortalActionHintButton } from '@/components/shared/PortalActionHintButton';
import { Network as NetworkIcon, Pencil, Plus, ToggleLeft } from 'lucide-react';
import { usePermissions } from '@/components/access-control/permissions-context';
import { Ipv4NetworkDrawer } from '@/components/network/Ipv4NetworkDrawer';
import {
  getCatalogStatusLabel,
  getCatalogStatusVariant,
  getControlMethodLabel,
  getNetworkApiErrorMessage,
} from '@/components/network/network-catalog-labels';
import { useNetworkCatalogQuery } from '@/components/network/use-network-catalog-query';
import {
  EMPTY_LIST_META,
  collectListPages,
  listPageWindow,
  normalizeListMeta,
} from '@/lib/list-meta';
import { networkApi } from '@/lib/api-client';
import type { NetworkCatalogListParams } from '@/lib/api-client';
import { ApiError } from '@/lib/api-client';
import { mergeUrlSearchParams, withSearchParams } from '@/lib/merge-url-search-params';

const NETWORK_FILTER_KEYS = ['status', 'routerId'] as const;
const NETWORK_STATUS_OPTIONS = [
  { value: '', label: 'Todas' },
  { value: 'ACTIVE', label: 'Activas' },
  { value: 'INACTIVE', label: 'Inactivas' },
] as const;

export function Ipv4NetworkCatalogClient() {
  const appRouter = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { hasPermission } = usePermissions();
  const canManage = hasPermission(AccessPermissionKey.NETWORK_CATALOG_MANAGE);
  const query = useNetworkCatalogQuery('networks', NETWORK_FILTER_KEYS);
  const [networks, setNetworks] = useState<Ipv4NetworkExtendedDto[]>([]);
  const [meta, setMeta] = useState(EMPTY_LIST_META);
  const [routers, setRouters] = useState<RouterDto[]>([]);
  const [routerOptionsError, setRouterOptionsError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingRouters, setIsLoadingRouters] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [pendingNetworkId, setPendingNetworkId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingNetwork, setEditingNetwork] = useState<Ipv4NetworkExtendedDto | null>(null);
  const [routerContext, setRouterContext] = useState<RouterDto | null>(null);
  const loadRequestId = useRef(0);

  const requestParams = useMemo((): NetworkCatalogListParams => {
    const status =
      query.filters.status === 'ACTIVE'
        ? 'ACTIVE'
        : query.filters.status === 'INACTIVE'
          ? 'INACTIVE'
          : undefined;
    return {
      page: query.page,
      limit: query.pageSize,
      ...(status ? { status } : {}),
      ...(query.filters.routerId ? { routerId: query.filters.routerId } : {}),
    };
  }, [query.filters.routerId, query.filters.status, query.page, query.pageSize]);

  const loadNetworks = useCallback(async () => {
    const requestId = ++loadRequestId.current;
    setIsLoading(true);
    setLoadError(null);
    setAccessDenied(false);
    try {
      const result = await networkApi.listIpv4Networks(requestParams);
      if (requestId !== loadRequestId.current) return;
      const data = Array.isArray(result.data) ? result.data : [];
      setNetworks(data);
      setMeta(
        normalizeListMeta(result.meta, {
          dataLength: data.length,
          limit: requestParams.limit ?? query.pageSize,
        }),
      );
    } catch (error) {
      if (requestId !== loadRequestId.current) return;
      if (error instanceof ApiError && error.status === 403) {
        setAccessDenied(true);
      } else {
        setLoadError(
          getNetworkApiErrorMessage(error, 'No pudimos cargar las redes IPv4. Reintenta.'),
        );
      }
    } finally {
      if (requestId === loadRequestId.current) setIsLoading(false);
    }
  }, [query.pageSize, requestParams]);

  useEffect(() => {
    void loadNetworks();
  }, [loadNetworks]);

  useEffect(
    () => () => {
      loadRequestId.current += 1;
    },
    [],
  );

  const setPage = query.setPage;
  const currentPage = query.page;
  useEffect(() => {
    if (
      !isLoading &&
      meta.capabilities.randomAccess &&
      meta.totalPages &&
      currentPage > meta.totalPages
    ) {
      setPage(meta.totalPages);
    }
  }, [currentPage, isLoading, meta.capabilities.randomAccess, meta.totalPages, setPage]);

  useEffect(() => {
    let active = true;
    setIsLoadingRouters(true);
    setRouterOptionsError(null);
    void collectListPages((page) => networkApi.listRouters({ page, limit: 100 }), {
      maxPages: 50,
      limit: 100,
    })
      .then((result) => {
        if (active) setRouters(result.data);
      })
      .catch((error: unknown) => {
        if (active) {
          setRouterOptionsError(
            getNetworkApiErrorMessage(error, 'No pudimos cargar la lista de routers.'),
          );
        }
      })
      .finally(() => {
        if (active) setIsLoadingRouters(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const { from, to } = listPageWindow({
    page: meta.page ?? query.page,
    limit: meta.limit || query.pageSize,
    total: meta.total,
  });
  const pageCount = Math.max(1, meta.totalPages ?? 1);
  const hasFilters = query.hasActiveFilters;

  const openCreate = () => {
    setEditingNetwork(null);
    setRouterContext(routers.find((router) => router.id === query.filters.routerId) ?? null);
    setDrawerOpen(true);
    setSuccessMessage(null);
    setMutationError(null);
  };

  const openEdit = (network: Ipv4NetworkExtendedDto) => {
    setEditingNetwork(network);
    setRouterContext(null);
    setDrawerOpen(true);
    setSuccessMessage(null);
    setMutationError(null);
  };

  const toggleStatus = async (network: Ipv4NetworkExtendedDto) => {
    setPendingNetworkId(network.id);
    setMutationError(null);
    setSuccessMessage(null);
    try {
      const nextStatus = network.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
      await networkApi.setIpv4NetworkStatus(network.id, network.version, nextStatus);
      setSuccessMessage(
        `Red IPv4 ${network.name} ${nextStatus === 'ACTIVE' ? 'activada' : 'desactivada'}.`,
      );
      await loadNetworks();
    } catch (error) {
      setMutationError(
        getNetworkApiErrorMessage(
          error,
          'No pudimos actualizar el estado de la red IPv4. Intenta nuevamente.',
        ),
      );
    } finally {
      setPendingNetworkId(null);
    }
  };

  useEffect(() => {
    if (searchParams.get('networks.create') !== '1' || isLoadingRouters) return;
    const requestedRouterId = searchParams.get('networks.routerId');
    setEditingNetwork(null);
    setRouterContext(routers.find((router) => router.id === requestedRouterId) ?? null);
    setDrawerOpen(true);
    setSuccessMessage(null);
    setMutationError(null);
    const nextParams = mergeUrlSearchParams(searchParams, { 'networks.create': null });
    appRouter.replace(withSearchParams(pathname, nextParams), { scroll: false });
  }, [appRouter, isLoadingRouters, pathname, routers, searchParams]);

  if (accessDenied) {
    return (
      <Alert variant="warning">
        <AlertTitle>Sin acceso al catálogo de redes IPv4</AlertTitle>
        <AlertDescription>No tienes acceso al catálogo de redes IPv4.</AlertDescription>
      </Alert>
    );
  }

  return (
    <main className="space-y-6">
      <header className="space-y-2">
        <p className="portal-eyebrow">Red</p>
        <h1 className="text-xl font-semibold text-iwana-primary dark:text-white">Redes IPv4</h1>
        <p className="max-w-3xl text-sm leading-6 text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Consulta los bloques de direcciones, sus rangos asignables y la ocupación actual.
        </p>
      </header>

      {successMessage ? (
        <Alert variant="success">
          <AlertTitle>Cambios guardados</AlertTitle>
          <AlertDescription>{successMessage}</AlertDescription>
        </Alert>
      ) : null}
      {mutationError ? (
        <Alert variant="error">
          <AlertTitle>No se actualizó la red IPv4</AlertTitle>
          <AlertDescription>{mutationError}</AlertDescription>
        </Alert>
      ) : null}

      <Panel
        title="Redes IPv4 registradas"
        description="Filtra por router o estado y revisa las direcciones reservadas, activas y libres."
        padding="none"
        busy={isLoading}
        actions={
          canManage ? (
            <Button type="button" variant="primary" onClick={openCreate}>
              <Plus aria-hidden="true" />
              Registrar red
            </Button>
          ) : undefined
        }
      >
        <ListToolbar
          statusFilter={{
            label: 'Filtrar por estado',
            value: query.filters.status ?? '',
            onValueChange: (value) => query.setFilter('status', value),
            options: NETWORK_STATUS_OPTIONS,
          }}
        />
        <div className="flex flex-wrap items-end gap-3 px-4 pb-4 md:px-5">
          <div className="min-w-56">
            <Select
              label="Router"
              value={query.filters.routerId ?? ''}
              onChange={(event) => query.setFilter('routerId', event.target.value)}
              disabled={isLoadingRouters || routers.length === 0}
              options={[
                { value: '', label: 'Todos los routers' },
                ...routers.map((router) => ({ value: router.id, label: router.name })),
              ]}
            />
          </div>
          {hasFilters ? (
            <Button type="button" variant="ghost" onClick={query.clearFilters}>
              Limpiar filtros
            </Button>
          ) : null}
        </div>

        {routerOptionsError || loadError ? (
          <div className="space-y-3 px-4 pb-4 md:px-5">
            {routerOptionsError ? (
              <Alert variant="warning">
                <AlertTitle>Filtro por router no disponible</AlertTitle>
                <AlertDescription>{routerOptionsError}</AlertDescription>
              </Alert>
            ) : null}
            {loadError ? (
              <Alert
                variant="error"
                action={
                  <Button type="button" variant="secondary" onClick={() => void loadNetworks()}>
                    Reintentar
                  </Button>
                }
              >
                <AlertTitle>No pudimos cargar las redes IPv4</AlertTitle>
                <AlertDescription>{loadError}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        ) : null}

        {!isLoading && !loadError && networks.length === 0 ? (
          <EmptyState
            variant="embedded"
            icon={<NetworkIcon />}
            title={
              hasFilters
                ? 'No hay redes para este filtro.'
                : 'Todavía no hay redes IPv4 registradas.'
            }
            message={
              hasFilters
                ? 'Ajusta la búsqueda o limpia los filtros para consultar otras redes.'
                : 'Registra una red para organizar sus direcciones asignables.'
            }
            action={
              hasFilters ? (
                <Button type="button" variant="secondary" onClick={query.clearFilters}>
                  Limpiar filtros
                </Button>
              ) : canManage ? (
                <Button type="button" variant="primary" onClick={openCreate}>
                  Registrar red
                </Button>
              ) : undefined
            }
          />
        ) : isLoading || networks.length > 0 ? (
          <>
            <Table
              caption="Tabla de redes IPv4"
              wide
              busy={isLoading}
              busyLabel="Cargando redes IPv4"
            >
              <TableHeader>
                <TableRow>
                  <TableHead>Red IPv4</TableHead>
                  <TableHead>Router</TableHead>
                  <TableHead>CIDR</TableHead>
                  <TableHead>Gateway</TableHead>
                  <TableHead>Rango asignable</TableHead>
                  <TableHead>Método por defecto</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Ocupación</TableHead>
                  {canManage ? <TableHead>Acciones</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && networks.length === 0 ? (
                  <TableSkeletonRows columns={canManage ? 9 : 8} rows={5} />
                ) : (
                  networks.map((network) => {
                    const occupied = network.occupancy.reserved + network.occupancy.active;
                    const total = Math.max(1, network.occupancy.total);
                    const percent = Math.round((Math.min(occupied, total) / total) * 100);
                    return (
                      <TableRow key={network.id} inactive={network.status === 'INACTIVE'}>
                        <TableCell rowHeader>
                          <span className="font-semibold">{network.name}</span>
                        </TableCell>
                        <TableCell>{network.routerName}</TableCell>
                        <TableCell>
                          <span className="font-mono">{network.cidr}</span>
                        </TableCell>
                        <TableCell>
                          <span className="font-mono">{network.gateway}</span>
                        </TableCell>
                        <TableCell>
                          <span className="font-mono">
                            {network.assignableFrom} – {network.assignableTo}
                          </span>
                        </TableCell>
                        <TableCell>{getControlMethodLabel(network.defaultControlMethod)}</TableCell>
                        <TableCell>
                          <Badge variant={getCatalogStatusVariant(network.status)}>
                            {getCatalogStatusLabel(network.status)}
                          </Badge>
                        </TableCell>
                        <TableCell className="min-w-56">
                          <div className="space-y-2 py-2">
                            <ProgressMeter
                              compact
                              value={percent}
                              ariaLabel={`Ocupación de la red ${network.name}: ${occupied} de ${network.occupancy.total} direcciones ocupadas; ${network.occupancy.free} libres`}
                            />
                            <p className="text-xs leading-5 text-iwana-neutral-700 dark:text-iwana-neutral-400">
                              {occupied.toLocaleString('es-CO')} de{' '}
                              {network.occupancy.total.toLocaleString('es-CO')} ocupadas;{' '}
                              {network.occupancy.free.toLocaleString('es-CO')} libres
                              <span className="block">
                                {network.occupancy.reserved.toLocaleString('es-CO')} reservadas ·{' '}
                                {network.occupancy.active.toLocaleString('es-CO')} activas
                              </span>
                            </p>
                          </div>
                        </TableCell>
                        {canManage ? (
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-2">
                              <PortalActionHintButton
                                type="button"
                                variant="secondary"
                                onClick={() => openEdit(network)}
                                aria-label={`Editar red ${network.name}`}
                                hint="Editar"
                              >
                                <Pencil aria-hidden="true" />
                              </PortalActionHintButton>
                              <PortalActionHintButton
                                type="button"
                                variant="ghost"
                                disabled={pendingNetworkId === network.id}
                                onClick={() => void toggleStatus(network)}
                                aria-label={`${network.status === 'ACTIVE' ? 'Desactivar' : 'Activar'} red ${network.name}`}
                                hint={network.status === 'ACTIVE' ? 'Desactivar' : 'Activar'}
                              >
                                <ToggleLeft aria-hidden="true" />
                              </PortalActionHintButton>
                            </div>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
            {!isLoading && networks.length > 0 ? (
              <TablePager
                page={meta.page ?? query.page}
                pageCount={pageCount}
                onPageChange={query.setPage}
                from={from}
                to={to}
                total={meta.total}
                resource={{ singular: 'red IPv4', plural: 'redes IPv4' }}
                totalIsEstimate={meta.totalIsEstimate}
                loading={isLoading}
                pageSizeControl={
                  <TablePageSizeSelect
                    value={query.pageSize}
                    onChange={query.setPageSize}
                    disabled={isLoading}
                  />
                }
              />
            ) : null}
          </>
        ) : null}
      </Panel>

      <Ipv4NetworkDrawer
        open={drawerOpen}
        network={editingNetwork}
        routerContext={routerContext}
        onClose={() => {
          setDrawerOpen(false);
          setRouterContext(null);
        }}
        onSaved={async () => {
          await loadNetworks();
          setSuccessMessage('Red IPv4 guardada.');
        }}
      />
    </main>
  );
}
