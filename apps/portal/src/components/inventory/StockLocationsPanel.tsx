'use client';

import { useMemo } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  DataList,
  DataListItem,
  EmptyState,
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
import { StockLocationResponsibleHint } from './StockLocationResponsibleHint';

interface StockLocationsPanelProps {
  locations: StockLocationRecord[];
  balances: StockBalanceRecord[];
  userLabelById?: Map<string, string>;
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

function resolveOccupationLabel(totalOnHand: number, maxCapacity: string | null): string {
  if (!maxCapacity) {
    return `${formatInventoryQuantity(totalOnHand)} · Sin límite`;
  }

  const capacity = Number.parseFloat(maxCapacity);
  if (!Number.isFinite(capacity) || capacity <= 0) {
    return `${formatInventoryQuantity(totalOnHand)} · Sin límite`;
  }

  const percent = Math.min(100, Math.round((totalOnHand / capacity) * 100));
  return `${formatInventoryQuantity(totalOnHand)} / ${formatInventoryQuantity(capacity)} (${percent} %)`;
}

export function StockLocationsPanel({
  locations,
  balances,
  userLabelById,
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
        const totalOnHand = balances
          .filter((balance) => balance.locationId === location.id)
          .reduce((sum, balance) => sum + Number.parseFloat(balance.quantityOnHand), 0);

        return {
          location,
          totalOnHand,
          occupationLabel: resolveOccupationLabel(totalOnHand, location.maxCapacity),
        };
      }),
    [balances, locations],
  );

  const resolvedTotal = totalCount ?? locations.length;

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
            Hay más existencias por cargar. La ocupación de bodega puede quedar corta hasta
            completar balances.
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

      {rows.length === 0 ? (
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
              {rows.map(({ location, occupationLabel }) => (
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
                  <TableCell>{occupationLabel}</TableCell>
                  <TableCell>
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
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <DataList label="Bodegas">
            {rows.map(({ location, occupationLabel }) => (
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
                actions={
                  onEditLocation ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      aria-label={`Editar ${location.name}`}
                      onClick={() => onEditLocation(location)}
                    >
                      Editar
                    </Button>
                  ) : undefined
                }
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
                  { label: 'Capacidad / ocupación', value: occupationLabel },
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
