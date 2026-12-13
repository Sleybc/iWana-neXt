'use client';

import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Pencil, Warehouse } from 'lucide-react';
import { StockLocationStatus, StockLocationType } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  cn,
  DataList,
  DataListItem,
  EmptyState,
  ListToolbar,
  ProgressMeter,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableResultsStrip,
  TableRow,
} from '@iwana/ui';
import type {
  InventoryItemRecord,
  StockBalanceRecord,
  StockLocationRecord,
} from '@/lib/api-client';
import { StockLocationResponsibleHint } from './StockLocationResponsibleHint';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import {
  EMPTY_LOCATION_MATRIX_FILTERS,
  type LocationMatrixCustodyFilter,
  type LocationMatrixFilters,
  hasActiveLocationMatrixFilters,
  matchesLocationMatrixFilters,
  resolveLocationStatusSelectValue,
} from './location-matrix-filters';
import { StockLocationsMatrixSkeleton } from './StockLocationsMatrixSkeleton';
import {
  STOCK_AVAILABLE_LABEL,
  STOCK_ON_HAND_LABEL,
  STOCK_RESERVED_HELP_TEXT,
  STOCK_RESERVED_LABEL,
  formatInventoryQuantity,
  getStockBalanceConditionLabel,
  getStockLocationStatusBadgeVariant,
  getStockLocationStatusLabel,
  getStockLocationTypeBadgeVariant,
  getStockLocationTypeLabel,
} from './inventory-labels';

export type { LocationMatrixCustodyFilter } from './location-matrix-filters';

interface StockLocationsMatrixProps {
  locations: StockLocationRecord[];
  balances: StockBalanceRecord[];
  items: InventoryItemRecord[];
  userLabelById?: Map<string, string>;
  custodyFilter?: LocationMatrixCustodyFilter;
  isLoading?: boolean;
  /** Total servidor de bodegas (meta.total). */
  totalCount?: number;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  /** Balances truncados tras tope de seguridad — ocupación puede estar incompleta. */
  balancesHasMore?: boolean;
  isLoadingMoreBalances?: boolean;
  onLoadMoreBalances?: () => void;
  onCustodyFilterChange?: (filter: LocationMatrixCustodyFilter) => void;
  /**
   * Filtros de lista en servidor (Ola 6). Si se pasa, no se filtra el buffer en cliente.
   * La ocupación sigue dependiendo de balances drenados hasta endpoint de agregación.
   */
  listFilters?: Omit<LocationMatrixFilters, 'custodyFilter'>;
  onListFiltersChange?: (filters: Omit<LocationMatrixFilters, 'custodyFilter'>) => void;
  /** Aviso: sin endpoint de agregación de ocupación (Parte A residual). */
  aggregationPendingNotice?: boolean;
  onCreateLocation?: () => void;
  onEditLocation?: (location: StockLocationRecord) => void;
}

interface OccupationMeta {
  label: string;
  percent: number | null;
  tone: 'neutral' | 'warning' | 'error';
}

function resolveOccupation(totalOnHand: number, maxCapacity: string | null): OccupationMeta {
  if (!maxCapacity) {
    return { label: 'Sin límite', percent: null, tone: 'neutral' };
  }

  const capacity = Number.parseFloat(maxCapacity);
  if (!Number.isFinite(capacity) || capacity <= 0) {
    return { label: 'Sin límite', percent: null, tone: 'neutral' };
  }

  const percent = Math.min(100, Math.round((totalOnHand / capacity) * 100));
  const tone = percent >= 90 ? 'error' : percent >= 70 ? 'warning' : 'neutral';

  return {
    label: `${percent} %`,
    percent,
    tone,
  };
}

export function StockLocationsMatrix({
  locations,
  balances,
  items,
  userLabelById,
  custodyFilter = 'all',
  isLoading = false,
  totalCount,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  balancesHasMore = false,
  isLoadingMoreBalances = false,
  onLoadMoreBalances,
  onCustodyFilterChange,
  listFilters: listFiltersProp,
  onListFiltersChange,
  aggregationPendingNotice = true,
  onCreateLocation,
  onEditLocation,
}: StockLocationsMatrixProps) {
  const [localFilters, setLocalFilters] = useState<Omit<LocationMatrixFilters, 'custodyFilter'>>({
    search: EMPTY_LOCATION_MATRIX_FILTERS.search,
    typeFilter: EMPTY_LOCATION_MATRIX_FILTERS.typeFilter,
    statusFilter: EMPTY_LOCATION_MATRIX_FILTERS.statusFilter,
    stockFilter: EMPTY_LOCATION_MATRIX_FILTERS.stockFilter,
  });
  const [expandedLocationId, setExpandedLocationId] = useState<string | null>(null);

  const serverFiltered = Boolean(onListFiltersChange);
  const listFilters = serverFiltered
    ? (listFiltersProp ?? {
        search: EMPTY_LOCATION_MATRIX_FILTERS.search,
        typeFilter: EMPTY_LOCATION_MATRIX_FILTERS.typeFilter,
        statusFilter: EMPTY_LOCATION_MATRIX_FILTERS.statusFilter,
        stockFilter: EMPTY_LOCATION_MATRIX_FILTERS.stockFilter,
      })
    : localFilters;

  const setListFilters = (
    update:
      | Omit<LocationMatrixFilters, 'custodyFilter'>
      | ((
          current: Omit<LocationMatrixFilters, 'custodyFilter'>,
        ) => Omit<LocationMatrixFilters, 'custodyFilter'>),
  ) => {
    const next = typeof update === 'function' ? update(listFilters) : update;
    if (onListFiltersChange) {
      onListFiltersChange(next);
    } else {
      setLocalFilters(next);
    }
  };

  const effectiveFilters = useMemo<LocationMatrixFilters>(
    () => ({
      ...listFilters,
      custodyFilter,
    }),
    [custodyFilter, listFilters],
  );

  const itemMap = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  const rows = useMemo(
    () =>
      locations.map((location) => {
        const locationBalances = balances.filter((balance) => balance.locationId === location.id);
        const totalOnHand = locationBalances.reduce(
          (sum, balance) => sum + Number.parseFloat(balance.quantityOnHand),
          0,
        );
        const totalReserved = locationBalances.reduce(
          (sum, balance) => sum + Number.parseFloat(balance.quantityReserved),
          0,
        );
        const totalAvailable = totalOnHand - totalReserved;

        return {
          location,
          locationBalances,
          balancesCount: locationBalances.length,
          uniqueItems: new Set(locationBalances.map((balance) => balance.itemId)).size,
          totalOnHand,
          totalReserved,
          totalAvailable,
          occupation: resolveOccupation(totalOnHand, location.maxCapacity),
        };
      }),
    [balances, locations],
  );

  const filteredRows = useMemo(() => {
    if (serverFiltered) {
      return rows;
    }
    const normalizedSearch = effectiveFilters.search.trim().toLowerCase();

    return rows.filter(({ location, totalOnHand }) => {
      if (
        !matchesLocationMatrixFilters(location, { ...effectiveFilters, search: '' }, totalOnHand)
      ) {
        return false;
      }

      if (!normalizedSearch) {
        return true;
      }

      return (
        location.name.toLowerCase().includes(normalizedSearch) ||
        location.code.toLowerCase().includes(normalizedSearch) ||
        (location.responsibleRefId ?? '').toLowerCase().includes(normalizedSearch) ||
        (userLabelById?.get(location.responsibleRefId ?? '') ?? '')
          .toLowerCase()
          .includes(normalizedSearch)
      );
    });
  }, [effectiveFilters, rows, serverFiltered, userLabelById]);

  const filterChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onRemove: () => void }> = [];

    if (effectiveFilters.custodyFilter === 'mobile' && onCustodyFilterChange) {
      chips.push({
        key: 'custody',
        label: 'Con técnicos en campo',
        onRemove: () => onCustodyFilterChange('all'),
      });
    }

    if (effectiveFilters.typeFilter !== 'all') {
      chips.push({
        key: 'type',
        label: getStockLocationTypeLabel(effectiveFilters.typeFilter),
        onRemove: () => setListFilters((current) => ({ ...current, typeFilter: 'all' })),
      });
    }

    if (effectiveFilters.statusFilter === 'inactive_group') {
      chips.push({
        key: 'status',
        label: 'Pausadas o guardadas',
        onRemove: () => setListFilters((current) => ({ ...current, statusFilter: 'all' })),
      });
    } else if (effectiveFilters.statusFilter !== 'all') {
      chips.push({
        key: 'status',
        label: getStockLocationStatusLabel(effectiveFilters.statusFilter),
        onRemove: () => setListFilters((current) => ({ ...current, statusFilter: 'all' })),
      });
    }

    if (effectiveFilters.stockFilter === 'withStock') {
      chips.push({
        key: 'stock',
        label: 'Con material disponible',
        onRemove: () => setListFilters((current) => ({ ...current, stockFilter: 'all' })),
      });
    }

    if (effectiveFilters.search.trim()) {
      chips.push({
        key: 'search',
        label: `Búsqueda: ${effectiveFilters.search.trim()}`,
        onRemove: () => setListFilters((current) => ({ ...current, search: '' })),
      });
    }

    return chips;
  }, [effectiveFilters, onCustodyFilterChange]);

  function clearFilters() {
    setListFilters({
      search: '',
      typeFilter: 'all',
      statusFilter: 'all',
      stockFilter: 'all',
    });
    onCustodyFilterChange?.('all');
  }

  if (isLoading) {
    return <StockLocationsMatrixSkeleton />;
  }

  if (rows.length === 0 && !hasActiveLocationMatrixFilters(effectiveFilters)) {
    return (
      <EmptyState
        variant="block"
        title="Sin bodegas creadas"
        message="Crea la primera bodega para empezar a recibir y mover material."
        icon={<Warehouse />}
        action={
          onCreateLocation ? (
            <Button type="button" variant="primary" onClick={onCreateLocation}>
              Crear bodega
            </Button>
          ) : undefined
        }
      />
    );
  }

  const resolvedTotal = totalCount ?? rows.length;
  const clientFiltering = !serverFiltered && hasActiveLocationMatrixFilters(effectiveFilters);
  const loadMoreActive = hasMore && !clientFiltering;
  const displayedTotal = clientFiltering ? filteredRows.length : resolvedTotal;

  return (
    <div className="space-y-4">
      {aggregationPendingNotice ? (
        <Alert variant="info">
          <AlertTitle>Ocupación sin agregación servidor</AlertTitle>
          <AlertDescription>
            La matriz sigue calculando ocupación con balances drenados (tope de seguridad). No se
            inventó un endpoint nuevo; cuando exista agregación se retirará el drenado.
          </AlertDescription>
        </Alert>
      ) : null}
      {balancesHasMore ? (
        <Alert
          variant="warning"
          action={
            onLoadMoreBalances ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={isLoadingMoreBalances}
                disabled={isLoadingMoreBalances}
                onClick={onLoadMoreBalances}
              >
                Cargar más existencias
              </Button>
            ) : undefined
          }
        >
          <AlertTitle>Ocupación parcial</AlertTitle>
          <AlertDescription>
            Hay más existencias por cargar. La ocupación de bodega puede quedar corta hasta
            completar balances.
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="space-y-3">
        <ListToolbar
          search={{
            label: 'Buscar bodega',
            placeholder: 'Código, nombre o responsable',
            value: listFilters.search,
            onSearchChange: (value) => setListFilters((current) => ({ ...current, search: value })),
          }}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Tipo"
            value={listFilters.typeFilter}
            options={[
              { value: 'all', label: 'Todos los tipos' },
              ...Object.values(StockLocationType).map((type) => ({
                value: type,
                label: getStockLocationTypeLabel(type),
              })),
            ]}
            onChange={(event) =>
              setListFilters((current) => ({
                ...current,
                typeFilter: event.target.value as 'all' | StockLocationType,
              }))
            }
          />
          <Select
            label="Estado"
            value={resolveLocationStatusSelectValue(listFilters.statusFilter)}
            options={[
              { value: 'all', label: 'Todos los estados' },
              ...Object.values(StockLocationStatus).map((status) => ({
                value: status,
                label: getStockLocationStatusLabel(status),
              })),
            ]}
            onChange={(event) =>
              setListFilters((current) => ({
                ...current,
                statusFilter: event.target.value as 'all' | StockLocationStatus,
              }))
            }
          />
        </div>

        {filterChips.length > 0 ? (
          <TableResultsStrip activeFilters={filterChips} onClearFilters={clearFilters} />
        ) : null}
      </div>

      {filteredRows.length === 0 ? (
        <EmptyState
          variant="block"
          title="Sin resultados con esta búsqueda"
          message="Cambia la búsqueda o limpia los filtros para ver más bodegas."
          action={
            <Button type="button" variant="secondary" onClick={clearFilters}>
              Limpiar filtros
            </Button>
          }
        />
      ) : (
        <Card padding="none" className="overflow-hidden">
          <Table caption="Bodegas y existencias" className="max-md:hidden" wide>
            <TableHeader>
              <TableRow>
                <TableHead>Bodega</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead className="hidden lg:table-cell">Persona a cargo</TableHead>
                <TableHead className="hidden md:table-cell">Capacidad</TableHead>
                <TableHead>Uso</TableHead>
                <TableHead className="hidden xl:table-cell">Detalles</TableHead>
                <TableHead className="hidden xl:table-cell">Productos</TableHead>
                <TableHead align="right" className="hidden lg:table-cell">
                  {STOCK_ON_HAND_LABEL}
                </TableHead>
                <TableHead align="right" className="hidden lg:table-cell">
                  {STOCK_RESERVED_LABEL}
                </TableHead>
                <TableHead align="right">{STOCK_AVAILABLE_LABEL}</TableHead>
                <TableHead align="right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredRows.map(
                ({
                  location,
                  locationBalances,
                  balancesCount,
                  uniqueItems,
                  totalOnHand,
                  totalReserved,
                  totalAvailable,
                  occupation,
                }) => {
                  const isExpanded = expandedLocationId === location.id;
                  const responsibleHint = (
                    <StockLocationResponsibleHint
                      location={location}
                      userLabelById={userLabelById}
                    />
                  );
                  return (
                    <Fragment key={location.id}>
                      <TableRow>
                        <TableCell>
                          <p className="font-medium">{location.name}</p>
                          <p className="mt-0.5 font-mono text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            {location.code}
                          </p>
                          <div className="text-xs lg:hidden">
                            <p className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
                              Responsable
                            </p>
                            {responsibleHint}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={getStockLocationTypeBadgeVariant(location.type)}>
                            {getStockLocationTypeLabel(location.type)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant={getStockLocationStatusBadgeVariant(location.status)}>
                            {getStockLocationStatusLabel(location.status)}
                          </Badge>
                        </TableCell>
                        <TableCell className="hidden lg:table-cell">{responsibleHint}</TableCell>
                        <TableCell className="hidden md:table-cell">
                          {location.maxCapacity
                            ? formatInventoryQuantity(location.maxCapacity)
                            : 'Sin límite'}
                        </TableCell>
                        <TableCell>
                          <div className="space-y-1.5">
                            <span
                              className={cn(
                                'text-sm font-medium',
                                occupation.tone === 'error'
                                  ? 'text-error-700 dark:text-error-400'
                                  : occupation.tone === 'warning'
                                    ? 'text-warning-700 dark:text-warning-400'
                                    : 'text-iwana-neutral-800 dark:text-iwana-neutral-300',
                              )}
                            >
                              {occupation.label}
                            </span>
                            {occupation.percent != null ? (
                              <div className="w-28">
                                <ProgressMeter
                                  compact
                                  value={occupation.percent}
                                  ariaLabel={`Ocupación de ${location.name}: ${occupation.label}`}
                                />
                              </div>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell numeric className="hidden xl:table-cell">
                          {balancesCount}
                        </TableCell>
                        <TableCell numeric className="hidden xl:table-cell">
                          {uniqueItems}
                        </TableCell>
                        <TableCell numeric className="hidden lg:table-cell">
                          {formatInventoryQuantity(totalOnHand)}
                        </TableCell>
                        <TableCell numeric className="hidden lg:table-cell">
                          {formatInventoryQuantity(totalReserved)}
                        </TableCell>
                        <TableCell numeric>{formatInventoryQuantity(totalAvailable)}</TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                setExpandedLocationId((current) =>
                                  current === location.id ? null : location.id,
                                )
                              }
                              aria-expanded={isExpanded}
                              aria-label={`${isExpanded ? 'Ocultar' : 'Ver'} existencias de ${location.name}`}
                            >
                              {isExpanded ? (
                                <ChevronUp className="h-4 w-4" aria-hidden="true" />
                              ) : (
                                <ChevronDown className="h-4 w-4" aria-hidden="true" />
                              )}
                              <span className="sr-only">
                                {isExpanded ? 'Ocultar existencias' : 'Ver existencias'}
                              </span>
                            </Button>
                            {onEditLocation ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => onEditLocation(location)}
                                aria-label={`Editar ${location.name}`}
                              >
                                <Pencil className="h-4 w-4" aria-hidden="true" />
                                <span className="sr-only">Editar</span>
                              </Button>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                      {isExpanded ? (
                        <TableRow key={`${location.id}-balances`}>
                          <TableCell colSpan={12}>
                            <div className="border-l-2 border-iwana-primary pl-4">
                              <p className="text-sm font-medium">Material en {location.name}</p>
                              {locationBalances.length === 0 ? (
                                <p className="mt-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                  Esta bodega todavía no tiene material registrado.
                                </p>
                              ) : (
                                <div className="mt-3">
                                  <Table caption={`Material en ${location.name}`} density="compact">
                                    <TableHeader>
                                      <TableRow>
                                        <TableHead>Producto</TableHead>
                                        <TableHead>Condición</TableHead>
                                        <TableHead align="right">{STOCK_ON_HAND_LABEL}</TableHead>
                                        <TableHead align="right">{STOCK_RESERVED_LABEL}</TableHead>
                                        <TableHead align="right">{STOCK_AVAILABLE_LABEL}</TableHead>
                                      </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                      {locationBalances.map((balance) => {
                                        const item = itemMap.get(balance.itemId);
                                        const onHand = Number.parseFloat(balance.quantityOnHand);
                                        const reserved = Number.parseFloat(
                                          balance.quantityReserved,
                                        );
                                        const available = onHand - reserved;

                                        return (
                                          <TableRow key={balance.id}>
                                            <TableCell>
                                              {item ? `${item.sku} · ${item.name}` : balance.itemId}
                                            </TableCell>
                                            <TableCell>
                                              {getStockBalanceConditionLabel(balance.condition)}
                                            </TableCell>
                                            <TableCell numeric>
                                              {formatInventoryQuantity(balance.quantityOnHand)}
                                            </TableCell>
                                            <TableCell numeric>
                                              {formatInventoryQuantity(balance.quantityReserved)}
                                            </TableCell>
                                            <TableCell numeric>
                                              {formatInventoryQuantity(available)}
                                            </TableCell>
                                          </TableRow>
                                        );
                                      })}
                                    </TableBody>
                                  </Table>
                                </div>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ) : null}
                    </Fragment>
                  );
                },
              )}
            </TableBody>
          </Table>
          <DataList label="Bodegas y existencias">
            {filteredRows.map(({ location, locationBalances, totalAvailable, occupation }) => {
              const isExpanded = expandedLocationId === location.id;
              return (
                <DataListItem
                  key={location.id}
                  title={location.name}
                  subtitle={location.code}
                  meta={
                    <>
                      <Badge variant={getStockLocationStatusBadgeVariant(location.status)}>
                        {getStockLocationStatusLabel(location.status)}
                      </Badge>
                      <Badge variant={getStockLocationTypeBadgeVariant(location.type)}>
                        {getStockLocationTypeLabel(location.type)}
                      </Badge>
                      {isExpanded ? (
                        <div className="w-full">
                          <p className="font-medium">Material en {location.name}</p>
                          {locationBalances.length === 0 ? (
                            <p>Esta bodega todavía no tiene material registrado.</p>
                          ) : (
                            <ul className="mt-1 space-y-1">
                              {locationBalances.map((balance) => {
                                const item = itemMap.get(balance.itemId);
                                const available =
                                  Number.parseFloat(balance.quantityOnHand) -
                                  Number.parseFloat(balance.quantityReserved);
                                return (
                                  <li key={balance.id}>
                                    {item ? `${item.sku} · ${item.name}` : balance.itemId} ·{' '}
                                    {getStockBalanceConditionLabel(balance.condition)} ·{' '}
                                    <span className="tabular-nums">
                                      {formatInventoryQuantity(available)}
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      ) : null}
                    </>
                  }
                  actions={
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setExpandedLocationId((current) =>
                            current === location.id ? null : location.id,
                          )
                        }
                        aria-expanded={isExpanded}
                        aria-label={`${isExpanded ? 'Ocultar' : 'Ver'} existencias de ${location.name}`}
                      >
                        {isExpanded ? (
                          <ChevronUp className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-4 w-4" aria-hidden="true" />
                        )}
                      </Button>
                      {onEditLocation ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => onEditLocation(location)}
                          aria-label={`Editar ${location.name}`}
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      ) : null}
                    </div>
                  }
                  fields={[
                    { label: 'Uso', value: occupation.label },
                    {
                      label: STOCK_AVAILABLE_LABEL,
                      value: formatInventoryQuantity(totalAvailable),
                      numeric: true,
                    },
                    {
                      label: 'Persona a cargo',
                      value: (
                        <StockLocationResponsibleHint
                          location={location}
                          userLabelById={userLabelById}
                        />
                      ),
                    },
                  ]}
                />
              );
            })}
          </DataList>
          <TableResultsStrip
            loadMoreCount={{
              shown: loadMoreActive ? filteredRows.length : displayedTotal,
              total: displayedTotal,
              resource: { singular: 'ubicación', plural: 'ubicaciones' },
            }}
          />
          {onLoadMore ? (
            <OperationsLoadMore
              hasMore={loadMoreActive}
              onLoadMore={onLoadMore}
              loading={isLoadingMore}
              resourceLabel="ubicaciones"
              shown={locations.length}
              total={resolvedTotal}
            />
          ) : null}
          <p className="px-4 py-3 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {STOCK_RESERVED_HELP_TEXT}
          </p>
        </Card>
      )}
    </div>
  );
}
