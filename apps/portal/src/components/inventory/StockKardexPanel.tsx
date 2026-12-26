'use client';

import { Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { StockMovementOrigin } from '@iwana/shared';
import type { ListMeta } from '@iwana/shared';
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
  FilterChip,
  Input,
  ListToolbar,
  Select,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePager,
  TablePageSizeSelect,
  TableRow,
} from '@iwana/ui';
import { inventoryApi, type StockMovementKardexRecord } from '@/lib/api-client';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import {
  formatInventoryDate,
  formatInventoryCostOrNone,
  formatInventoryQuantity,
  getStockAdjustmentReasonLabel,
  getStockMovementOriginLabel,
  INVENTORY_UNIT_COST_LABEL,
  STOCK_MOVEMENT_ORIGIN_LABELS,
} from './inventory-labels';
import { useCanReadInventoryCosts } from './inventory-cost-access';
import {
  EMPTY_STOCK_KARDEX_FILTERS,
  buildListMovementsParams,
  hasActiveStockKardexFilters,
  type StockKardexFilters,
} from './stock-kardex-filters';
import { InventoryItemPicker } from './InventoryItemPicker';
import { InventoryLocationPicker } from './InventoryLocationPicker';
import { useLocationNames } from './use-missing-names';
import { useLatestRequest } from './use-latest-request';

/** Código de la forma de entrega que los movimientos antiguos guardaron en las notas. */
const LEGACY_HANDOFF_CODE = /^(Acta: )?(ACTA|FIRMA|GUIA|CORREO)$/;

/** El sistema escribe las notas de estos orígenes, con valores internos. */
const SYSTEM_NOTE_ORIGINS: ReadonlySet<StockMovementOrigin> = new Set([
  StockMovementOrigin.EXECUTION_ORDER,
  StockMovementOrigin.EXECUTION_ORDER_REVERSAL,
]);

function movementReason(movement: StockMovementKardexRecord): string {
  if (movement.adjustmentReason) {
    return getStockAdjustmentReasonLabel(movement.adjustmentReason);
  }
  if (SYSTEM_NOTE_ORIGINS.has(movement.origin) || !movement.notes) return '—';
  const notes = movement.notes
    .split(' | ')
    .filter((part) => !LEGACY_HANDOFF_CODE.test(part.trim()));
  return notes.join(' | ') || '—';
}

/** La baja de un equipo en tránsito cita su bodega de origen sin mover cantidad. */
function unchangedBalanceNote(movement: StockMovementKardexRecord, quantity: string): string {
  return movement.origin === StockMovementOrigin.WRITE_OFF && Number(quantity) === 0
    ? ' · Sin cambio de saldo'
    : '';
}

interface StockKardexPanelProps {
  initialFilters?: Partial<StockKardexFilters>;
  /** El equipo vive en la URL de Existencias: quien la maneja lo quita (y los filtros, si se pide). */
  onRemoveAsset?: (clearFilters: boolean) => void;
}

const MOVEMENTS_RESOURCE = { singular: 'movimiento', plural: 'movimientos' } as const;
const FILTER_KEYS = ['search', 'origin', 'locationId', 'itemId', 'dateFrom', 'dateTo'] as const;
const PAGE_OUT_OF_RANGE_NOTICE = 'Esa página ya no existe. Mostrando la última página disponible.';

function filtersFromUrl(
  urlFilters: Record<string, string>,
  initial?: Partial<StockKardexFilters>,
): StockKardexFilters {
  return {
    search: urlFilters.search ?? initial?.search ?? '',
    origin:
      (urlFilters.origin as StockKardexFilters['origin'] | undefined) ?? initial?.origin ?? 'all',
    locationId: urlFilters.locationId ?? initial?.locationId ?? '',
    itemId: urlFilters.itemId ?? initial?.itemId ?? '',
    serializedAssetId: initial?.serializedAssetId ?? '',
    dateFrom: urlFilters.dateFrom ?? initial?.dateFrom ?? '',
    dateTo: urlFilters.dateTo ?? initial?.dateTo ?? '',
  };
}

function StockKardexPanelInner({ initialFilters, onRemoveAsset }: StockKardexPanelProps) {
  const outOfRangeShownRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);
  const seededInitialRef = useRef(false);
  const tableShellRef = useRef<HTMLDivElement | null>(null);

  const {
    page,
    pageSize,
    filters: urlFilters,
    setPage,
    setPageSize,
    setFilters,
    setQuery,
  } = useTableQueryState({
    namespace: 'kardex',
    filterKeys: FILTER_KEYS,
    defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
  });

  const filters = useMemo(
    () => ({
      ...filtersFromUrl(urlFilters, seededInitialRef.current ? undefined : initialFilters),
      // No pasa por los filtros del kardex: se mantiene mientras esté en la URL.
      serializedAssetId: initialFilters?.serializedAssetId ?? '',
    }),
    [initialFilters, urlFilters],
  );

  useEffect(() => {
    if (seededInitialRef.current || !initialFilters) return;
    seededInitialRef.current = true;
    const seeded = filtersFromUrl({}, initialFilters);
    if (!hasActiveStockKardexFilters(seeded)) return;
    setFilters({
      search: seeded.search || null,
      origin: seeded.origin !== 'all' ? seeded.origin : null,
      locationId: seeded.locationId || null,
      itemId: seeded.itemId || null,
      dateFrom: seeded.dateFrom || null,
      dateTo: seeded.dateTo || null,
    });
  }, [initialFilters, setFilters]);

  const canReadCosts = useCanReadInventoryCosts();
  const [totalMeta, setTotalMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [movements, setMovements] = useState<StockMovementKardexRecord[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outOfRangeNotice, setOutOfRangeNotice] = useState<string | null>(null);
  const [pickedLocation, setPickedLocation] = useState<{ id: string; label: string } | null>(null);
  // El panel se desmonta al cambiar de vista y la URL conserva solo el id: el nombre se vuelve a leer.
  const pickedLocationLabel =
    pickedLocation && pickedLocation.id === filters.locationId ? pickedLocation.label : null;
  const locationName = useLocationNames([pickedLocationLabel ? null : filters.locationId], []);
  const [itemFilter, setItemFilter] = useState<{ id: string; label: string } | null>(null);
  const itemFilterLabel = itemFilter && itemFilter.id === filters.itemId ? itemFilter.label : null;

  // El producto puede llegar en la URL (desde Existencias): se nombra para que el filtro se vea.
  useEffect(() => {
    if (!filters.itemId || itemFilterLabel) return;
    let cancelled = false;
    inventoryApi
      .getItem(filters.itemId)
      .then((item) => {
        if (!cancelled) setItemFilter({ id: item.id, label: item.name });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [filters.itemId, itemFilterLabel]);

  const [assetSerial, setAssetSerial] = useState<{ id: string; serial: string } | null>(null);
  const assetLabel =
    assetSerial?.id === filters.serializedAssetId ? assetSerial.serial : 'seleccionado';

  useEffect(() => {
    const assetId = filters.serializedAssetId;
    if (!assetId) return;
    let cancelled = false;
    inventoryApi
      .getAsset(assetId)
      .then((asset) => {
        const serial = asset.serialNumber?.trim();
        if (!cancelled && serial) setAssetSerial({ id: assetId, serial });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [filters.serializedAssetId]);

  const listRequest = useLatestRequest();

  const loadPage = useCallback(
    async (opts?: { soft?: boolean }) => {
      const soft = opts?.soft === true && hasLoadedOnceRef.current;
      if (soft) {
        setRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      const load = listRequest.begin();

      try {
        const result = await inventoryApi.listMovements(
          buildListMovementsParams(filters, { page, limit: pageSize }),
        );
        if (!load.isCurrent()) return;
        const nextMeta = normalizeListMeta(
          {
            page: result.page,
            limit: result.limit ?? pageSize,
            total: result.total,
            mode: 'page',
            capabilities: { randomAccess: true, sortableFields: [] },
          },
          { dataLength: result.data.length, limit: pageSize },
        );
        const requestedPage = page;
        const totalPages = nextMeta.totalPages ?? 0;

        if (totalPages > 0 && requestedPage > totalPages) {
          if (!outOfRangeShownRef.current) {
            outOfRangeShownRef.current = true;
            setOutOfRangeNotice(PAGE_OUT_OF_RANGE_NOTICE);
          }
          setQuery({ page: totalPages }, { history: 'replace' });
          return;
        }

        if (result.data.length === 0 && requestedPage > 1 && nextMeta.total > 0) {
          setQuery({ page: Math.max(1, totalPages || requestedPage - 1) }, { history: 'replace' });
          return;
        }

        setMovements(result.data);
        setTotalMeta(nextMeta);
        hasLoadedOnceRef.current = true;
      } catch {
        if (!load.isCurrent()) return;
        setError('No fue posible cargar el kardex.');
        if (!soft) {
          setMovements([]);
          setTotalMeta(EMPTY_LIST_META);
        }
      } finally {
        if (load.end()) {
          setIsLoading(false);
          setRefreshing(false);
        }
      }
    },
    [listRequest, filters, page, pageSize, setQuery],
  );

  useEffect(() => {
    void loadPage({ soft: true });
  }, [loadPage]);

  const prevPageRef = useRef(page);
  useEffect(() => {
    if (prevPageRef.current === page) return;
    prevPageRef.current = page;
    const el = tableShellRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      try {
        el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      } catch {
        // jsdom
      }
    }
  }, [page]);

  function applyFilters(next: StockKardexFilters) {
    setFilters({
      search: next.search || null,
      origin: next.origin !== 'all' ? next.origin : null,
      locationId: next.locationId || null,
      itemId: next.itemId || null,
      dateFrom: next.dateFrom || null,
      dateTo: next.dateTo || null,
    });
  }

  const pageCount = totalMeta.totalPages ?? (totalMeta.total > 0 ? 1 : 0);
  const effectivePage = totalMeta.page ?? page;
  const { from, to } = listPageWindow({
    page: effectivePage,
    limit: totalMeta.limit || pageSize,
    total: totalMeta.total,
  });
  const randomAccess = totalMeta.capabilities.randomAccess;
  const showPager = !isLoading && totalMeta.total > 0;
  const showPageSize = showPager && randomAccess && totalMeta.total > Math.min(10, 20, 50);

  return (
    <div className="space-y-4">
      <ListToolbar
        search={{
          label: 'Buscar por número de movimiento',
          placeholder: 'Número de movimiento',
          value: filters.search ?? '',
          onSearchChange: (search) => {
            const trimmed = search.trim();
            if (trimmed === (filters.search ?? '').trim()) return;
            applyFilters({ ...filters, search: trimmed });
          },
        }}
      />
      <div className="grid gap-3 lg:grid-cols-3">
        <Select
          label="Origen"
          value={filters.origin}
          onChange={(event) => {
            applyFilters({
              ...filters,
              origin: event.target.value as StockKardexFilters['origin'],
            });
          }}
          options={[
            { value: 'all', label: 'Todos los orígenes' },
            ...Object.values(StockMovementOrigin).map((origin) => ({
              value: origin,
              label: STOCK_MOVEMENT_ORIGIN_LABELS[origin],
            })),
          ]}
        />
        <InventoryLocationPicker
          id="stock-kardex-location"
          label="Bodega"
          value={filters.locationId || null}
          selectedLabel={
            pickedLocationLabel ?? (filters.locationId ? locationName(filters.locationId) : null)
          }
          placeholder="Todas las bodegas — busca para filtrar"
          onChange={(locationId, item) => {
            setPickedLocation(item ? { id: item.id, label: item.label } : null);
            applyFilters({ ...filters, locationId: locationId ?? '' });
          }}
        />
        <InventoryItemPicker
          id="stock-kardex-item"
          label="Producto"
          value={filters.itemId || null}
          selectedLabel={itemFilterLabel}
          placeholder="Todos los productos — busca para filtrar"
          onChange={(itemId, item) => {
            setItemFilter(item ? { id: item.id, label: item.label } : null);
            applyFilters({ ...filters, itemId: itemId ?? '' });
          }}
        />
        <Input
          label="Desde"
          type="date"
          value={filters.dateFrom}
          onChange={(event) => {
            applyFilters({ ...filters, dateFrom: event.target.value });
          }}
        />
        <Input
          label="Hasta"
          type="date"
          value={filters.dateTo}
          onChange={(event) => {
            applyFilters({ ...filters, dateTo: event.target.value });
          }}
        />
      </div>

      {filters.serializedAssetId ? (
        <FilterChip removable onRemove={() => onRemoveAsset?.(false)}>
          {`Equipo: ${assetLabel}`}
        </FilterChip>
      ) : null}

      {hasActiveStockKardexFilters(filters) ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() =>
            filters.serializedAssetId
              ? onRemoveAsset?.(true)
              : applyFilters(EMPTY_STOCK_KARDEX_FILTERS)
          }
        >
          Limpiar filtros
        </Button>
      ) : null}

      {error ? (
        <Alert variant="error">
          <AlertTitle>Error al cargar el kardex</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {outOfRangeNotice ? (
        <Alert variant="warning" live="polite">
          <AlertTitle>Página fuera de rango</AlertTitle>
          <AlertDescription>{outOfRangeNotice}</AlertDescription>
        </Alert>
      ) : null}
      {isLoading ? <SkeletonBlock className="h-40" /> : null}

      {!isLoading && movements.length === 0 ? (
        <EmptyState
          variant="block"
          title="Sin movimientos"
          message="No hay movimientos que coincidan con los filtros."
        />
      ) : null}

      {!isLoading && movements.length > 0 ? (
        <Card ref={tableShellRef} padding="none" className="overflow-hidden">
          <Table
            caption="Movimientos de inventario"
            className="max-md:hidden"
            busy={refreshing}
            busyLabel="Actualizando movimientos…"
          >
            <TableHeader>
              <TableRow>
                <TableHead>
                  <span className="sr-only">Detalle</span>
                </TableHead>
                <TableHead>Número</TableHead>
                <TableHead>Origen</TableHead>
                <TableHead>Razón</TableHead>
                <TableHead>Fecha</TableHead>
                <TableHead align="right">Líneas</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {movements.map((movement) => {
                const expanded = expandedId === movement.id;
                return (
                  <Fragment key={movement.id}>
                    <TableRow>
                      <TableCell>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-expanded={expanded}
                          aria-label={expanded ? 'Contraer líneas' : 'Expandir líneas'}
                          onClick={() =>
                            setExpandedId((current) =>
                              current === movement.id ? null : movement.id,
                            )
                          }
                        >
                          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        </Button>
                      </TableCell>
                      <TableCell>{movement.movementNumber}</TableCell>
                      <TableCell>{getStockMovementOriginLabel(movement.origin)}</TableCell>
                      <TableCell className="max-w-xs whitespace-normal [overflow-wrap:anywhere]">
                        {movementReason(movement)}
                      </TableCell>
                      <TableCell>{formatInventoryDate(movement.createdAt)}</TableCell>
                      <TableCell numeric>{movement.lines.length}</TableCell>
                    </TableRow>
                    {expanded ? (
                      <TableRow>
                        <TableCell colSpan={6}>
                          <ul className="space-y-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                            {movement.lines.map((line) => (
                              <li key={line.id}>
                                {line.itemSku ?? line.itemId} ·{' '}
                                {line.locationName ?? line.locationId}
                                {line.lotNumber ? ` · Lote ${line.lotNumber}` : ''} ·{' '}
                                <span className="tabular-nums">
                                  {formatInventoryQuantity(line.quantity)}
                                  {unchangedBalanceNote(movement, line.quantity)}
                                  {canReadCosts && line.unitCost != null && line.unitCost !== ''
                                    ? ` · ${INVENTORY_UNIT_COST_LABEL} ${formatInventoryCostOrNone(line.unitCost)}`
                                    : ''}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
          <DataList label="Movimientos de inventario">
            {movements.map((movement) => {
              const expanded = expandedId === movement.id;
              return (
                <DataListItem
                  key={movement.id}
                  title={movement.movementNumber}
                  subtitle={getStockMovementOriginLabel(movement.origin)}
                  actions={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-expanded={expanded}
                      aria-label={expanded ? 'Contraer líneas' : 'Expandir líneas'}
                      onClick={() =>
                        setExpandedId((current) => (current === movement.id ? null : movement.id))
                      }
                    >
                      {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </Button>
                  }
                  meta={
                    expanded ? (
                      <ul className="space-y-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                        {movement.lines.map((line) => (
                          <li key={line.id}>
                            {line.itemSku ?? line.itemId} · {line.locationName ?? line.locationId}
                            {line.lotNumber ? ` · Lote ${line.lotNumber}` : ''} ·{' '}
                            <span className="tabular-nums">
                              {formatInventoryQuantity(line.quantity)}
                              {unchangedBalanceNote(movement, line.quantity)}
                              {canReadCosts && line.unitCost != null && line.unitCost !== ''
                                ? ` · ${INVENTORY_UNIT_COST_LABEL} ${formatInventoryCostOrNone(line.unitCost)}`
                                : ''}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : undefined
                  }
                  fields={[
                    {
                      label: 'Razón',
                      value: (
                        <span className="[overflow-wrap:anywhere]">{movementReason(movement)}</span>
                      ),
                    },
                    { label: 'Fecha', value: formatInventoryDate(movement.createdAt) },
                    { label: 'Líneas', value: movement.lines.length, numeric: true },
                  ]}
                />
              );
            })}
          </DataList>
          {showPager && randomAccess ? (
            <TablePager
              page={effectivePage}
              pageCount={Math.max(1, pageCount)}
              onPageChange={setPage}
              from={from}
              to={to}
              total={totalMeta.total}
              resource={MOVEMENTS_RESOURCE}
              loading={refreshing}
              pageSizeControl={
                showPageSize ? (
                  <TablePageSizeSelect
                    value={pageSize}
                    onChange={setPageSize}
                    disabled={refreshing}
                  />
                ) : undefined
              }
            />
          ) : null}
          {showPager && !randomAccess ? (
            <OperationsLoadMore
              hasMore={totalMeta.hasMore}
              onLoadMore={() => setPage(page + 1)}
              loading={refreshing}
              resourceLabel="movimientos"
              shown={to}
              total={totalMeta.total}
            />
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}

export function StockKardexPanel(props: StockKardexPanelProps) {
  return (
    <Suspense fallback={<SkeletonBlock className="h-40" />}>
      <StockKardexPanelInner {...props} />
    </Suspense>
  );
}
