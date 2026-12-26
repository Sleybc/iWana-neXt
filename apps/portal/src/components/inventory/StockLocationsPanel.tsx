'use client';

import { useMemo } from 'react';
import {
  STOCK_LOCATION_GROUP_BY_TYPE,
  StockLocationStatus,
  StockLocationType,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  Checkbox,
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
import type { StockBalanceRecord, StockLocationRecord } from '@/lib/api-client';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import {
  formatInventoryQuantity,
  getStockLocationStatusBadgeVariant,
  getStockLocationStatusLabel,
  getStockLocationTypeBadgeVariant,
  getStockLocationTypeLabel,
} from './inventory-labels';
import {
  EMPTY_LOCATION_LIST_FILTERS,
  hasActiveLocationListFilters,
  type LocationListFilters,
} from './location-list-filters';
import { formatCommittedStock, STOCK_CUSTODY_LOCATION } from './stock-existences';
import { StockLocationResponsibleHint } from './StockLocationResponsibleHint';

interface StockLocationsPanelProps {
  locations: StockLocationRecord[];
  balances: StockBalanceRecord[];
  userLabelById?: Map<string, string>;
  filters?: LocationListFilters;
  onFiltersChange?: (filters: LocationListFilters) => void;
  /** Abre Existencias filtrada por la ubicación (una bodega, o «Con técnicos»). */
  onViewStock?: (locationFilter: string) => void;
  totalCount?: number;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  balancesHasMore?: boolean;
  isLoadingMoreBalances?: boolean;
  onLoadMoreBalances?: () => void;
  onCreateLocation?: () => void;
  onEditLocation?: (location: StockLocationRecord) => void;
}

function resolveOccupation(totalOnHand: number, maxCapacity: string | null) {
  const capacity = Number.parseFloat(maxCapacity ?? '');
  if (!Number.isFinite(capacity) || capacity <= 0) {
    return { label: `${formatInventoryQuantity(totalOnHand)} · Sin límite`, percent: null };
  }

  const percent = Math.min(100, Math.round((totalOnHand / capacity) * 100));
  return {
    label: `${formatInventoryQuantity(totalOnHand)} / ${formatInventoryQuantity(capacity)} (${percent} %)`,
    percent,
  };
}

function Occupation({
  name,
  occupation,
  reserved,
}: {
  name: string;
  occupation: ReturnType<typeof resolveOccupation>;
  reserved: number;
}) {
  return (
    <span className="block space-y-1">
      <span className="block">{occupation.label}</span>
      {occupation.percent != null ? (
        <span className="block w-28">
          <ProgressMeter
            compact
            value={occupation.percent}
            tone={occupation.percent >= 90 ? 'error' : 'default'}
            ariaLabel={`Ocupación de ${name}: ${occupation.percent} %`}
          />
        </span>
      ) : null}
      {reserved > 0 ? (
        <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {formatCommittedStock(reserved)}
        </span>
      ) : null}
    </span>
  );
}

export function StockLocationsPanel({
  locations,
  balances,
  userLabelById,
  filters = EMPTY_LOCATION_LIST_FILTERS,
  onFiltersChange,
  onViewStock,
  totalCount,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  balancesHasMore = false,
  isLoadingMoreBalances = false,
  onLoadMoreBalances,
  onCreateLocation,
  onEditLocation,
}: StockLocationsPanelProps) {
  const rows = useMemo(
    () =>
      locations.map((location) => {
        const held = balances.filter((balance) => balance.locationId === location.id);
        const totalOnHand = held.reduce(
          (sum, balance) => sum + Number.parseFloat(balance.quantityOnHand),
          0,
        );

        return {
          location,
          reserved: held.reduce(
            (sum, balance) => sum + Number.parseFloat(balance.quantityReserved),
            0,
          ),
          occupation: resolveOccupation(totalOnHand, location.maxCapacity),
        };
      }),
    [balances, locations],
  );

  const resolvedTotal = totalCount ?? locations.length;
  const filtered = hasActiveLocationListFilters(filters);
  const change = (patch: Partial<LocationListFilters>) =>
    onFiltersChange?.({ ...filters, ...patch });

  const rowActions = (location: StockLocationRecord) => {
    const group = STOCK_LOCATION_GROUP_BY_TYPE[location.type];
    return (
      <div className="flex flex-wrap justify-end gap-2">
        {onViewStock && group !== 'other' ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            aria-label={`Ver existencias de ${location.name}`}
            onClick={() => onViewStock(group === 'custody' ? STOCK_CUSTODY_LOCATION : location.id)}
          >
            Ver existencias
          </Button>
        ) : null}
        {onEditLocation ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            aria-label={`Editar ${location.name}`}
            onClick={() => onEditLocation(location)}
          >
            Editar
          </Button>
        ) : null}
      </div>
    );
  };

  return (
    <div className="space-y-4">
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
            Faltan existencias por cargar, así que la ocupación de algunas bodegas puede verse más
            baja de lo real.
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="flex justify-end">
        {onCreateLocation ? (
          <Button type="button" variant="primary" onClick={onCreateLocation}>
            Crear bodega
          </Button>
        ) : null}
      </div>

      {onFiltersChange ? (
        <>
          <ListToolbar
            search={{
              label: 'Buscar bodega',
              placeholder: 'Código, nombre o responsable',
              value: filters.search,
              onSearchChange: (search) => change({ search }),
            }}
          />
          <div className="grid items-end gap-3 sm:grid-cols-3">
            <Select
              label="Tipo"
              value={filters.typeFilter}
              options={[
                { value: 'all', label: 'Todos los tipos' },
                ...Object.values(StockLocationType).map((type) => ({
                  value: type,
                  label: getStockLocationTypeLabel(type),
                })),
              ]}
              onChange={(event) =>
                change({ typeFilter: event.target.value as LocationListFilters['typeFilter'] })
              }
            />
            <Select
              label="Estado"
              value={filters.statusFilter}
              options={[
                { value: 'all', label: 'Todos los estados' },
                ...Object.values(StockLocationStatus).map((status) => ({
                  value: status,
                  label: getStockLocationStatusLabel(status),
                })),
              ]}
              onChange={(event) =>
                change({ statusFilter: event.target.value as LocationListFilters['statusFilter'] })
              }
            />
            <Checkbox
              label="Solo con material"
              checked={filters.onlyWithStock}
              onChange={(event) => change({ onlyWithStock: event.target.checked })}
            />
          </div>
        </>
      ) : null}

      {rows.length === 0 && filtered ? (
        <EmptyState
          variant="block"
          title="Sin resultados con esta búsqueda"
          message="Cambia la búsqueda o limpia los filtros para ver más bodegas."
          action={
            <Button
              type="button"
              variant="secondary"
              onClick={() => onFiltersChange?.(EMPTY_LOCATION_LIST_FILTERS)}
            >
              Limpiar filtros
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState
          variant="block"
          title="Sin bodegas"
          message="Crea la primera bodega para operar existencias."
          {...(onCreateLocation
            ? {
                action: (
                  <Button type="button" variant="primary" onClick={onCreateLocation}>
                    Crear bodega
                  </Button>
                ),
              }
            : {})}
        />
      ) : (
        <Card padding="none" className="overflow-hidden">
          <Table caption="Bodegas" className="max-md:hidden">
            <TableHeader>
              <TableRow>
                <TableHead>Nombre</TableHead>
                <TableHead>Código</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead className="hidden lg:table-cell">Responsable</TableHead>
                <TableHead>Capacidad / ocupación</TableHead>
                <TableHead>Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ location, occupation, reserved }) => (
                <TableRow key={location.id}>
                  <TableCell>
                    {location.name}
                    <div className="text-xs lg:hidden">
                      <p className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        Responsable
                      </p>
                      <StockLocationResponsibleHint
                        location={location}
                        userLabelById={userLabelById}
                      />
                    </div>
                  </TableCell>
                  <TableCell>{location.code}</TableCell>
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
                  <TableCell className="hidden lg:table-cell">
                    <StockLocationResponsibleHint
                      location={location}
                      userLabelById={userLabelById}
                    />
                  </TableCell>
                  <TableCell>
                    <Occupation name={location.name} occupation={occupation} reserved={reserved} />
                  </TableCell>
                  <TableCell>{rowActions(location)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <DataList label="Bodegas">
            {rows.map(({ location, occupation, reserved }) => (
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
                  </>
                }
                actions={rowActions(location)}
                fields={[
                  {
                    label: 'Responsable',
                    value: (
                      <StockLocationResponsibleHint
                        location={location}
                        userLabelById={userLabelById}
                      />
                    ),
                  },
                  {
                    label: 'Capacidad / ocupación',
                    value: (
                      <Occupation
                        name={location.name}
                        occupation={occupation}
                        reserved={reserved}
                      />
                    ),
                  },
                ]}
              />
            ))}
          </DataList>
          <TableResultsStrip
            loadMoreCount={{
              shown: locations.length,
              total: resolvedTotal,
              resource: { singular: 'bodega', plural: 'bodegas' },
            }}
          />
          {onLoadMore ? (
            <OperationsLoadMore
              hasMore={hasMore}
              onLoadMore={onLoadMore}
              loading={isLoadingMore}
              resourceLabel="bodegas"
              shown={locations.length}
              total={resolvedTotal}
            />
          ) : null}
        </Card>
      )}
    </div>
  );
}
