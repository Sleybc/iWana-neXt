'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AccessPermissionKey } from '@iwana/shared';
import type { RouterDto, RouterListDto } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  DataList,
  DataListItem,
  EmptyState,
  ListToolbar,
  Panel,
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
import { Eye, Pencil, Plus, Router as RouterIcon, ToggleLeft, ToggleRight } from 'lucide-react';
import { usePermissions } from '@/components/access-control/permissions-context';
import {
  getCatalogStatusLabel,
  getCatalogStatusVariant,
  getControlMethodLabel,
  getNetworkApiErrorMessage,
} from '@/components/network/network-catalog-labels';
import { NetworkRouterFormDialog } from '@/components/network/NetworkRouterFormDialog';
import {
  NetworkRouterStatusConfirmDialog,
  type RouterStatusTarget,
} from '@/components/network/NetworkRouterStatusConfirmDialog';
import { NetworkRouterDetailSidePeek } from '@/components/network/NetworkRouterDetailSidePeek';
import { Ipv4NetworkDrawer } from '@/components/network/Ipv4NetworkDrawer';
import { useNetworkCatalogQuery } from '@/components/network/use-network-catalog-query';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { networkApi } from '@/lib/api-client';
import type { NetworkCatalogListParams } from '@/lib/api-client';
import { ApiError } from '@/lib/api-client';
import { mergeUrlSearchParams, withSearchParams } from '@/lib/merge-url-search-params';

const ROUTER_FILTER_KEYS = ['q', 'status'] as const;
const ROUTER_COLUMN_COUNT = 9;
const ROUTER_STATUS_OPTIONS = [
  { value: '', label: 'Todos' },
  { value: 'ACTIVE', label: 'Activos' },
  { value: 'INACTIVE', label: 'Inactivos' },
] as const;

export function NetworkRouterCatalogClient() {
  const appRouter = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { hasPermission } = usePermissions();
  const canManage = hasPermission(AccessPermissionKey.NETWORK_CATALOG_MANAGE);
  const query = useNetworkCatalogQuery('routers', ROUTER_FILTER_KEYS);
  const [routers, setRouters] = useState<RouterListDto[]>([]);
  const [meta, setMeta] = useState(EMPTY_LIST_META);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [statusTarget, setStatusTarget] = useState<RouterStatusTarget | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingRouter, setEditingRouter] = useState<RouterDto | null>(null);
  const [networkDrawerOpen, setNetworkDrawerOpen] = useState(false);
  const [networkRouterContext, setNetworkRouterContext] = useState<RouterDto | null>(null);
  const loadRequestId = useRef(0);
  const openedDetailFromList = useRef(false);
  const listHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const selectedRouterId = searchParams.get('routerId');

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
      ...(query.searchDraft.trim() ? { q: query.searchDraft.trim() } : {}),
      ...(status ? { status } : {}),
    };
  }, [query.filters.status, query.page, query.pageSize, query.searchDraft]);

  const loadRouters = useCallback(async () => {
    const requestId = ++loadRequestId.current;
    setIsLoading(true);
    setLoadError(null);
    setAccessDenied(false);
    try {
      const result = await networkApi.listRouters(requestParams);
      if (requestId !== loadRequestId.current) return;
      const data = Array.isArray(result.data) ? result.data : [];
      setRouters(data);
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
          getNetworkApiErrorMessage(error, 'No pudimos cargar los routers. Vuelve a cargar.'),
        );
      }
    } finally {
      if (requestId === loadRequestId.current) setIsLoading(false);
    }
  }, [query.pageSize, requestParams]);

  useEffect(() => {
    void loadRouters();
  }, [loadRouters]);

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

  const { from, to } = listPageWindow({
    page: meta.page ?? query.page,
    limit: meta.limit || query.pageSize,
    total: meta.total,
  });
  const pageCount = Math.max(1, meta.totalPages ?? 1);
  const hasFilters = query.hasActiveFilters;

  const openCreate = () => {
    setEditingRouter(null);
    setDrawerOpen(true);
    setSuccessMessage(null);
  };

  const openEdit = (router: RouterDto) => {
    setEditingRouter(router);
    setDrawerOpen(true);
    setSuccessMessage(null);
  };

  const openDetail = (routerId: string) => {
    openedDetailFromList.current = true;
    const params = mergeUrlSearchParams(searchParams, { routerId });
    appRouter.push(withSearchParams(pathname, params), { scroll: false });
  };

  const closeDetail = () => {
    if (openedDetailFromList.current) {
      openedDetailFromList.current = false;
      appRouter.back();
      return;
    }
    const params = mergeUrlSearchParams(searchParams, { routerId: null });
    appRouter.replace(withSearchParams(pathname, params), { scroll: false });
  };

  // D1-3: activar o desactivar pide confirmación, con el mismo diálogo que el detalle.
  const requestStatusChange = (router: RouterDto) => {
    setSuccessMessage(null);
    setStatusTarget({
      id: router.id,
      name: router.name,
      status: router.status,
      version: router.version,
    });
  };

  if (accessDenied) {
    return (
      <Alert variant="warning">
        <AlertTitle>Sin acceso al catálogo de routers</AlertTitle>
        <AlertDescription>No tienes acceso al catálogo de routers.</AlertDescription>
      </Alert>
    );
  }

  // Mismas acciones en la tabla (desde md) y en la tarjeta móvil (DataList): un solo estado y un solo código.
  const renderActions = (router: RouterDto) => (
    <div className="flex flex-wrap items-center gap-2">
      <PortalActionHintButton
        type="button"
        variant="secondary"
        onClick={() => openDetail(router.id)}
        aria-label={`Ver router ${router.name}`}
        hint="Ver"
      >
        <Eye aria-hidden="true" />
      </PortalActionHintButton>
      {canManage ? (
        <>
          <PortalActionHintButton
            type="button"
            variant="secondary"
            onClick={() => openEdit(router)}
            aria-label={`Editar router ${router.name}`}
            hint="Editar"
          >
            <Pencil aria-hidden="true" />
          </PortalActionHintButton>
          <PortalActionHintButton
            type="button"
            variant="ghost"
            onClick={() => requestStatusChange(router)}
            aria-label={`${router.status === 'ACTIVE' ? 'Desactivar' : 'Activar'} router ${router.name}`}
            hint={router.status === 'ACTIVE' ? 'Desactivar' : 'Activar'}
          >
            {router.status === 'ACTIVE' ? <ToggleRight /> : <ToggleLeft />}
          </PortalActionHintButton>
        </>
      ) : null}
    </div>
  );

  return (
    <main className="space-y-6">
      <header className="space-y-2">
        <p className="portal-eyebrow">Red</p>
        <h1
          ref={listHeadingRef}
          tabIndex={-1}
          className="text-xl font-semibold text-iwana-primary dark:text-white"
        >
          Routers
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Consulta los equipos de red y administra sus datos de conexión.
        </p>
      </header>

      {/* R6: región `status` siempre presente; el aviso entra sin `role` propio. */}
      <div role="status">
        {successMessage ? (
          <Alert variant="success" live="off">
            <AlertTitle>Cambios guardados</AlertTitle>
            <AlertDescription>{successMessage}</AlertDescription>
          </Alert>
        ) : null}
      </div>

      <Panel
        title="Routers registrados"
        description="Busca routers, revisa sus métodos de control y consulta las redes asociadas."
        padding="none"
        busy={isLoading}
        actions={
          canManage ? (
            <Button type="button" variant="primary" onClick={openCreate}>
              <Plus aria-hidden="true" />
              Nuevo router
            </Button>
          ) : undefined
        }
      >
        <ListToolbar
          search={{
            value: query.searchDraft,
            onSearchChange: query.setSearchDraft,
            label: 'Buscar routers por nombre',
            placeholder: 'Buscar routers',
          }}
          statusFilter={{
            label: 'Filtrar por estado',
            value: query.filters.status ?? '',
            onValueChange: (value) => query.setFilter('status', value),
            options: ROUTER_STATUS_OPTIONS,
          }}
        />
        {hasFilters ? (
          <div className="px-4 pb-4 md:px-5">
            <Button type="button" variant="ghost" onClick={query.clearFilters}>
              Limpiar filtros
            </Button>
          </div>
        ) : null}

        {loadError ? (
          <div className="px-4 pb-4 md:px-5">
            <Alert
              variant="error"
              action={
                <Button type="button" variant="secondary" onClick={() => void loadRouters()}>
                  Volver a cargar
                </Button>
              }
            >
              <AlertTitle>No pudimos cargar los routers</AlertTitle>
              <AlertDescription>{loadError}</AlertDescription>
            </Alert>
          </div>
        ) : null}

        {!isLoading && !loadError && routers.length === 0 ? (
          <EmptyState
            variant="embedded"
            icon={<RouterIcon />}
            title={
              hasFilters
                ? 'No hay routers para este filtro.'
                : 'Todavía no hay routers registrados.'
            }
            message={
              hasFilters
                ? 'Ajusta la búsqueda o limpia los filtros para ver otros routers.'
                : canManage
                  ? 'Agrega un router para asociar sus redes IPv4.'
                  : 'La lista aparecerá cuando se configure el catálogo.'
            }
            action={
              hasFilters ? (
                <Button type="button" variant="secondary" onClick={query.clearFilters}>
                  Limpiar filtros
                </Button>
              ) : canManage ? (
                <Button type="button" variant="primary" onClick={openCreate}>
                  Nuevo router
                </Button>
              ) : undefined
            }
          />
        ) : isLoading || routers.length > 0 ? (
          <>
            <Table
              caption="Tabla de routers"
              className="max-md:hidden"
              busy={isLoading}
              busyLabel="Cargando routers"
            >
              <TableHeader>
                <TableRow>
                  <TableHead>Router</TableHead>
                  <TableHead>Dirección de gestión</TableHead>
                  <TableHead>Interfaces</TableHead>
                  <TableHead>Métodos admitidos</TableHead>
                  <TableHead>Sede</TableHead>
                  <TableHead>Nodo comercial</TableHead>
                  <TableHead>Redes</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Detalle y acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && routers.length === 0 ? (
                  <TableSkeletonRows columns={ROUTER_COLUMN_COUNT} rows={5} />
                ) : (
                  routers.map((router) => (
                    <TableRow key={router.id} inactive={router.status === 'INACTIVE'}>
                      <TableCell rowHeader>
                        <span className="font-semibold">{router.name}</span>
                      </TableCell>
                      <TableCell>
                        <span className="font-mono">{router.managementHost}</span>
                      </TableCell>
                      <TableCell numeric>
                        {Number.isFinite(router.interfaceCount) ? router.interfaceCount : '—'}
                      </TableCell>
                      <TableCell>
                        <ul className="space-y-1">
                          {router.supportedControlMethods.map((method) => (
                            <li key={method}>{getControlMethodLabel(method)}</li>
                          ))}
                        </ul>
                      </TableCell>
                      <TableCell>
                        {router.organizationSiteId
                          ? (router.organizationSite?.name ?? 'Sede asociada')
                          : '—'}
                      </TableCell>
                      <TableCell>
                        {router.commercialNodeId ? 'Nodo comercial asociado' : '—'}
                      </TableCell>
                      <TableCell numeric>{router.networkCount}</TableCell>
                      <TableCell>
                        <Badge variant={getCatalogStatusVariant(router.status)}>
                          {getCatalogStatusLabel(router.status)}
                        </Badge>
                      </TableCell>
                      <TableCell>{renderActions(router)}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
            <DataList
              label="Routers"
              loading={isLoading && routers.length === 0}
              loadingLabel="Cargando routers"
            >
              {routers.map((router) => (
                <DataListItem
                  key={router.id}
                  title={router.name}
                  subtitle={<span className="font-mono">{router.managementHost}</span>}
                  meta={
                    <>
                      <Badge variant={getCatalogStatusVariant(router.status)}>
                        {getCatalogStatusLabel(router.status)}
                      </Badge>
                      {renderActions(router)}
                    </>
                  }
                  fields={[
                    {
                      label: 'Interfaces',
                      value: Number.isFinite(router.interfaceCount) ? router.interfaceCount : '—',
                      numeric: true,
                    },
                    { label: 'Redes', value: router.networkCount, numeric: true },
                    {
                      label: 'Métodos admitidos',
                      value:
                        router.supportedControlMethods.map(getControlMethodLabel).join(', ') || '—',
                    },
                    {
                      label: 'Sede',
                      value: router.organizationSiteId
                        ? (router.organizationSite?.name ?? 'Sede asociada')
                        : '—',
                    },
                    {
                      label: 'Nodo comercial',
                      value: router.commercialNodeId ? 'Nodo comercial asociado' : '—',
                    },
                  ]}
                />
              ))}
            </DataList>
            {!isLoading && routers.length > 0 ? (
              <TablePager
                page={meta.page ?? query.page}
                pageCount={pageCount}
                onPageChange={query.setPage}
                from={from}
                to={to}
                total={meta.total}
                resource={{ singular: 'router', plural: 'routers' }}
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

      <NetworkRouterFormDialog
        open={drawerOpen}
        router={editingRouter}
        canManage={canManage}
        returnFocusFallbackRef={listHeadingRef}
        onClose={() => setDrawerOpen(false)}
        onStale={() => void loadRouters()}
        onRouterCreated={(createdRouter) => {
          setNetworkRouterContext(createdRouter);
          setNetworkDrawerOpen(true);
          setSuccessMessage('Router guardado. Completa su red IPv4.');
        }}
        onSaved={async (saved) => {
          await loadRouters();
          setSuccessMessage(`Router ${saved.name} guardado.`);
        }}
      />
      <NetworkRouterStatusConfirmDialog
        router={statusTarget}
        returnFocusFallbackRef={listHeadingRef}
        onClose={() => setStatusTarget(null)}
        onChanged={async (target, nextStatus) => {
          await loadRouters();
          setSuccessMessage(
            `Router ${target.name} ${nextStatus === 'ACTIVE' ? 'activado' : 'desactivado'}.`,
          );
        }}
      />
      <Ipv4NetworkDrawer
        open={networkDrawerOpen}
        network={null}
        routerContext={networkRouterContext}
        onClose={() => {
          setNetworkDrawerOpen(false);
          setNetworkRouterContext(null);
        }}
        onSaved={async () => {
          await loadRouters();
          setNetworkDrawerOpen(false);
          setNetworkRouterContext(null);
          setSuccessMessage('Red IPv4 guardada.');
        }}
      />
      <NetworkRouterDetailSidePeek
        routerId={selectedRouterId}
        canManage={canManage}
        returnFocusFallbackRef={listHeadingRef}
        onRouterChanged={() => void loadRouters()}
        onOpenChange={(open) => {
          if (!open) closeDetail();
        }}
      />
    </main>
  );
}
