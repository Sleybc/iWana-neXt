'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  getInventoryUnitOfMeasureLabelForQuantity,
  STOCK_LOCATION_GROUP_BY_TYPE,
  type InventoryStockIndicators,
  type StockOverviewRecord,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Avatar,
  Button,
  DataList,
  DataListItem,
  DropdownMenuItem,
  EmptyState,
  ErrorState,
  ListToolbar,
  Select,
  StockLevelBar,
  StockLevelBarLegend,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePageSizeSelect,
  TablePager,
  TableRow,
  TableRowActions,
  TableSkeletonRows,
  TableSortableHead,
  useMediaQuery,
} from '@iwana/ui';
import { inventoryApi, type StockLocationRecord } from '@/lib/api-client';
import { listPageWindow } from '@/lib/list-meta';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { formatInventoryQuantity } from './inventory-labels';
import { hasStockExceptions, StockAvailability, StockBreakdown } from './StockBreakdown';
import {
  buildStockOverviewParams,
  parseStockLevel,
  parseStockLocation,
  movableQuantity,
  parseStockSort,
  quantityOf,
  STOCK_CONTROL_LABELS,
  STOCK_CUSTODY_LOCATION,
  STOCK_FILTER_KEYS,
  STOCK_LEVEL_CHIPS,
  STOCK_NAMESPACE,
  STOCK_SORT_OPTIONS,
  type StockLevelFilter,
} from './stock-existences';
import { useStockQuery } from './use-stock-query';

const PRODUCTS = { singular: 'producto', plural: 'productos' };

export interface StockExistencesProps {
  locations: StockLocationRecord[];
  /** Cifras globales del aviso de stock bajo; `null` si no se pudieron leer. */
  indicators: InventoryStockIndicators | null;
  /** Cambia tras un movimiento: vuelve a leer la tabla y el desglose. */
  refreshKey: number;
  userLabelById?: Map<string, string> | undefined;
  canManage: boolean;
  canAdjust: boolean;
  canRequestPurchase: boolean;
  onTransfer: (record: StockOverviewRecord) => void;
  onViewDetail: (itemId: string) => void;
  onViewMovements: (itemId: string) => void;
  onAdjust: (record: StockOverviewRecord) => void;
  onRequestPurchase: (record: StockOverviewRecord) => void;
  onOpenAsset: (assetId: string) => void;
}

function Quantity({ record }: { record: StockOverviewRecord }) {
  const filtered = record.locationOnHand !== null;
  const value = record.locationOnHand ?? record.onHand;
  return (
    <>
      <span className="font-mono tabular-nums">{formatInventoryQuantity(value)}</span>{' '}
      <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {getInventoryUnitOfMeasureLabelForQuantity(
          quantityOf(value),
          record.unitOfMeasure,
        ).toLowerCase()}
      </span>
      {filtered ? (
        <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          · de {formatInventoryQuantity(record.onHand)} en total
        </span>
      ) : null}
      {hasStockExceptions(record) ? (
        <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {/* Con ubicación activa, estas cifras siguen siendo del total del producto. */}
          {filtered ? 'En total: ' : null}
          <StockAvailability {...record} />
        </span>
      ) : null}
    </>
  );
}

function LevelBar({ record }: { record: StockOverviewRecord }) {
  if (record.inventoryControlled === false) {
    return (
      <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        Sin control de inventario
      </span>
    );
  }
  return (
    <StockLevelBar
      level={record.level}
      available={quantityOf(record.available)}
      minimum={quantityOf(record.minimumStock)}
      reorderPoint={quantityOf(record.reorderPoint)}
    />
  );
}

/** Lista de existencias por producto (contrato §3.21): filtros, orden y página viven en la URL. */
export function StockExistences({
  locations,
  indicators,
  refreshKey,
  userLabelById,
  canManage,
  canAdjust,
  canRequestPurchase,
  onTransfer,
  onViewDetail,
  onViewMovements,
  onAdjust,
  onRequestPurchase,
  onOpenAsset,
}: StockExistencesProps) {
  const query = useTableQueryState({ namespace: STOCK_NAMESPACE, filterKeys: STOCK_FILTER_KEYS });
  const searchParams = useSearchParams();
  const search = query.filters.search ?? '';
  const level = parseStockLevel(query.filters.level);
  // El enlace antiguo `?custody=mobile` abre filtrado mientras la URL se reescribe.
  const location = parseStockLocation(
    query.filters.location ??
      (searchParams.get('custody') === 'mobile' ? STOCK_CUSTODY_LOCATION : undefined),
  );
  const sort = parseStockSort(query.sort);
  const params = buildStockOverviewParams({
    search,
    level,
    location,
    sort,
    page: query.page,
    limit: query.pageSize,
  });
  const list = useStockQuery(
    () => inventoryApi.stockOverview(params),
    `${JSON.stringify(params)}:${refreshKey}`,
  );
  const rows = list.data?.data ?? [];
  const meta = list.data?.meta;
  const counts = list.data?.levelCounts;
  const total = meta?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / query.pageSize));
  const isDesktop = useMediaQuery('(min-width: 768px)', true);
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(new Set());
  const resultsRef = useRef<HTMLDivElement>(null);
  const announceRef = useRef<((matches: number) => string) | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const { setQuery } = query;

  // Una página que ya no existe (filtro en la URL, baja de existencias) vuelve a la última.
  useEffect(() => {
    if (!list.loading && meta && rows.length === 0 && total > 0 && query.page > pageCount) {
      setQuery({ page: pageCount });
    }
  }, [list.loading, meta, pageCount, query.page, rows.length, setQuery, total]);

  useEffect(() => {
    if (list.loading || !list.data || !announceRef.current) return;
    setAnnouncement(announceRef.current(list.data.meta.total));
    announceRef.current = null;
  }, [list.data, list.loading]);

  const changeLevel = (next: string) => {
    const label = STOCK_LEVEL_CHIPS.find((chip) => chip.value === next)?.label ?? 'Todos';
    announceRef.current = (matches) =>
      `Nivel: ${label}. ${matches} ${matches === 1 ? 'producto' : 'productos'}.`;
    query.setFilters({ level: next || null });
  };

  const showBelowMinimum = () => {
    announceRef.current = (matches) =>
      matches === 1
        ? 'Mostrando el producto bajo mínimo.'
        : `Mostrando los ${matches} productos bajo mínimo.`;
    query.setFilters({
      level: 'below-minimum' satisfies StockLevelFilter,
      location: null,
      search: null,
    });
    resultsRef.current?.focus();
  };

  const toggle = (id: string) =>
    setOpenIds((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const belowMinimum = indicators?.belowMinimum ?? 0;
  const outOfStock = indicators?.outOfStock ?? 0;
  const hasFilters = Boolean(search || level || location);
  const warehouses = locations.filter(
    (entry) => STOCK_LOCATION_GROUP_BY_TYPE[entry.type] === 'warehouse',
  );
  const sortValue = sort ? `${sort.by}:${sort.dir}` : '';
  const sortLabel =
    STOCK_SORT_OPTIONS.find((option) => option.value === sortValue)?.label ??
    STOCK_SORT_OPTIONS[0].label;

  const menuItems = (record: StockOverviewRecord) => (
    <>
      <DropdownMenuItem onClick={() => onViewDetail(record.id)}>Ver detalle</DropdownMenuItem>
      <DropdownMenuItem onClick={() => onViewMovements(record.id)}>
        Ver movimientos
      </DropdownMenuItem>
      {canAdjust && record.controlMode === 'QUANTITY' ? (
        <DropdownMenuItem onClick={() => onAdjust(record)}>Ajustar</DropdownMenuItem>
      ) : null}
      {canRequestPurchase && record.level !== 'ok' ? (
        <DropdownMenuItem onClick={() => onRequestPurchase(record)}>
          Pedir reposición
        </DropdownMenuItem>
      ) : null}
    </>
  );

  const breakdown = (record: StockOverviewRecord) => (
    <StockBreakdown
      record={record}
      refreshKey={refreshKey}
      userLabelById={userLabelById}
      onOpenAsset={onOpenAsset}
    />
  );

  const states = list.failed ? (
    <div className="px-4 pb-4 md:px-5">
      <ErrorState
        message="No fue posible cargar el inventario. Revisa tu conexión e intenta de nuevo. Si el problema continúa, avisa a soporte."
        retryLabel="Reintentar"
        onRetry={list.reload}
      />
    </div>
  ) : list.data && rows.length === 0 && !list.loading ? (
    <div className="px-4 pb-4 md:px-5">
      {hasFilters ? (
        <EmptyState
          variant="block"
          title="No se encontraron productos"
          message="Ajusta la búsqueda o limpia los filtros para ver otros productos."
          action={
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => query.setFilters({ search: null, level: null, location: null })}
            >
              Limpiar filtros
            </Button>
          }
        />
      ) : (
        <EmptyState
          variant="block"
          title="Aún no hay productos en el inventario"
          message="Los productos aparecen cuando registras el primer ingreso de compra."
        />
      )}
    </div>
  ) : null;

  return (
    <div>
      {/* Región persistente: el aviso que entra no lleva rol propio (§3.4). */}
      <div role="status" aria-atomic="true">
        {belowMinimum > 0 ? (
          <div className="px-4 pt-4 md:px-5">
            <Alert
              variant="warning"
              live="off"
              action={
                <Button type="button" size="sm" variant="secondary" onClick={showBelowMinimum}>
                  Ver para reponer
                </Button>
              }
            >
              <AlertTitle>
                {belowMinimum} {belowMinimum === 1 ? 'producto' : 'productos'} bajo mínimo
              </AlertTitle>
              <AlertDescription>
                {outOfStock === 1
                  ? 'Uno de ellos no tiene unidades disponibles. '
                  : outOfStock > 1
                    ? `${outOfStock} de ellos no tienen unidades disponibles. `
                    : ''}
                Revisa cuáles conviene reponer.
              </AlertDescription>
            </Alert>
          </div>
        ) : null}
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>

      <ListToolbar
        search={{
          label: 'Buscar existencias',
          placeholder: 'Producto, SKU, categoría o serial',
          maxLength: 160,
          value: search,
          onSearchChange: (value) => query.setFilters({ search: value || null }),
        }}
        statusFilter={{
          label: 'Nivel',
          value: level,
          onValueChange: changeLevel,
          options: STOCK_LEVEL_CHIPS.map((chip) => ({
            value: chip.value,
            label: chip.label,
            ...(counts
              ? {
                  count: counts[chip.count],
                  ariaLabel: `${chip.label}, ${counts[chip.count]} productos`,
                }
              : {}),
          })),
        }}
        filters={
          <>
            <div className="w-full sm:w-60">
              <Select
                aria-label="Ubicación"
                value={location}
                onChange={(event) => query.setFilters({ location: event.target.value || null })}
                options={[
                  { value: '', label: 'Todas las ubicaciones' },
                  { value: STOCK_CUSTODY_LOCATION, label: 'Con técnicos' },
                  ...warehouses.map((entry) => ({ value: entry.id, label: entry.name })),
                ]}
              />
            </div>
            <div className="w-full md:hidden">
              <Select
                aria-label="Ordenar por"
                value={sortValue}
                options={STOCK_SORT_OPTIONS.map((option) => ({ ...option }))}
                onChange={(event) => {
                  const [by, dir] = event.target.value.split(':');
                  query.setSort(by && dir ? { by, dir: dir as 'asc' | 'desc' } : null);
                }}
              />
            </div>
          </>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle px-4 py-2 md:px-5">
        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Orden: {sortLabel}
        </p>
        <StockLevelBarLegend />
      </div>

      <div ref={resultsRef} tabIndex={-1} className="focus-visible:outline-none">
        {states ?? (
          <>
            <Table
              caption="Existencias por producto"
              className="@container max-md:hidden"
              fixedColumn="wide"
              busy={list.loading}
              busyLabel="Cargando existencias…"
            >
              <TableHeader>
                <TableRow>
                  <TableSortableHead
                    field="name"
                    fixed
                    activeSort={sort}
                    onSortChange={query.setSort}
                  >
                    Producto
                  </TableSortableHead>
                  <TableHead>Categoría</TableHead>
                  <TableSortableHead
                    field="onHand"
                    align="right"
                    activeSort={sort}
                    onSortChange={query.setSort}
                  >
                    Existencia
                  </TableSortableHead>
                  <TableHead>Nivel de existencia</TableHead>
                  <TableHead align="right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!list.data ? <TableSkeletonRows columns={5} rows={6} identity /> : null}
                {rows.map((record) => {
                  const open = openIds.has(record.id);
                  const regionId = `stock-breakdown-${record.id}`;
                  return (
                    <Fragment key={record.id}>
                      <TableRow>
                        <TableCell rowHeader fixed>
                          <span className="flex items-center gap-2">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="shrink-0"
                              aria-label={`Desglose de ${record.name}`}
                              aria-expanded={open}
                              {...(open ? { 'aria-controls': regionId } : {})}
                              onClick={() => toggle(record.id)}
                            >
                              {open ? (
                                <ChevronDown aria-hidden="true" />
                              ) : (
                                <ChevronRight aria-hidden="true" />
                              )}
                            </Button>
                            {/* `Avatar` no admite clases: el envoltorio impide que se encoja. */}
                            <span className="flex shrink-0">
                              <Avatar
                                shape="tile"
                                size="md"
                                name={record.name}
                                labelledById={`stock-name-${record.id}`}
                              />
                            </span>
                            <span className="min-w-0">
                              <span
                                id={`stock-name-${record.id}`}
                                className="block whitespace-normal break-words font-semibold"
                              >
                                {record.name}
                              </span>
                              <span className="block truncate font-mono text-xs font-normal tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                {record.sku}
                              </span>
                            </span>
                          </span>
                        </TableCell>
                        <TableCell>
                          {record.category.name}
                          <span className="block whitespace-nowrap text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            {STOCK_CONTROL_LABELS[record.controlMode].table}
                          </span>
                        </TableCell>
                        <TableCell className="text-right">
                          <Quantity record={record} />
                        </TableCell>
                        <TableCell className="min-w-56">
                          <LevelBar record={record} />
                        </TableCell>
                        <TableCell>
                          <TableRowActions
                            moreLabel={`Más acciones de ${record.name}`}
                            action={
                              canManage ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  aria-label={`Trasladar ${record.name}`}
                                  disabled={movableQuantity(record) <= 0}
                                  onClick={() => onTransfer(record)}
                                >
                                  Trasladar
                                </Button>
                              ) : undefined
                            }
                          >
                            {menuItems(record)}
                          </TableRowActions>
                        </TableCell>
                      </TableRow>
                      {open && isDesktop ? (
                        <TableRow>
                          <TableCell
                            colSpan={5}
                            id={regionId}
                            className="bg-iwana-surface-soft p-0 whitespace-normal dark:bg-dark-surface-3"
                          >
                            {/* Ancho visible de la tabla: con desplazamiento lateral no se corta. */}
                            <div className="sticky left-0 w-[100cqw]">{breakdown(record)}</div>
                          </TableCell>
                        </TableRow>
                      ) : null}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>

            <DataList label="Existencias por producto" loading={!list.data} skeletonCount={4}>
              {rows.map((record) => {
                const open = openIds.has(record.id);
                return (
                  <DataListItem
                    key={record.id}
                    title={record.name}
                    subtitle={record.sku}
                    actions={
                      <TableRowActions moreLabel={`Más acciones de ${record.name}`}>
                        {canManage && movableQuantity(record) > 0 ? (
                          <DropdownMenuItem onClick={() => onTransfer(record)}>
                            Trasladar
                          </DropdownMenuItem>
                        ) : null}
                        {menuItems(record)}
                      </TableRowActions>
                    }
                    meta={
                      <div className="w-full space-y-3">
                        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {record.category.name} · {STOCK_CONTROL_LABELS[record.controlMode].table}
                        </p>
                        <p>
                          <Quantity record={record} />
                        </p>
                        <LevelBar record={record} />
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-expanded={open}
                          onClick={() => toggle(record.id)}
                        >
                          Desglose por ubicación
                          <span className="sr-only"> de {record.name}</span>
                        </Button>
                        {open && !isDesktop ? breakdown(record) : null}
                      </div>
                    }
                  />
                );
              })}
            </DataList>
          </>
        )}
      </div>

      {meta && total > 0 && !list.failed ? (
        <TablePager
          page={query.page}
          pageCount={pageCount}
          onPageChange={query.setPage}
          {...listPageWindow({ page: query.page, limit: query.pageSize, total })}
          total={total}
          resource={PRODUCTS}
          loading={list.loading}
          pageSizeControl={
            <TablePageSizeSelect value={query.pageSize} onChange={query.setPageSize} />
          }
        />
      ) : null}
    </div>
  );
}
