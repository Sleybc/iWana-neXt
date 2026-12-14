'use client';

import { PortalInfoHint } from '@/components/shared/PortalInfoHint';
import { useEffect, useMemo, useState } from 'react';
import { Check, CheckCircle2, CircleAlert, Columns3, Pencil, Plus } from 'lucide-react';
import {
  Button,
  DataList,
  DataListItem,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuHeader,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ListToolbar,
  Money,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePageSizeSelect,
  TablePager,
  TableRow,
  TableSkeletonRows,
  TableSortableHead,
  Tooltip,
  cn,
} from '@iwana/ui';
import type { PlanCatalogItem } from '@/lib/api-client';
import { CatalogStatusBadge } from '@/components/commercial/catalog/CatalogStatusBadge';
import {
  hasMissingCurrentPrice,
  MissingCurrentPriceBadge,
} from '@/components/commercial/catalog/MissingCurrentPriceBadge';
import type { PlanCatalogFilters } from '@/components/commercial/catalog/catalog-filter-params';
import {
  formatInstallationText,
  formatSpeed,
  parseMoneyFromApi,
} from '@/components/commercial/catalog/plan-catalog-helpers';
import { PLAN_CATALOG_PAGE_SIZE_OPTIONS } from '@/components/commercial/catalog/plan-catalog-pagination';
import {
  PLAN_CATALOG_COLUMN_IDS,
  PLAN_CATALOG_COLUMN_LABELS,
  PLAN_CATALOG_LOCKED_COLUMNS,
  isColumnVisible,
  loadPlanCatalogColumnPrefs,
  persistPlanCatalogColumnPrefs,
  resolveVisibleColumns,
  type PlanCatalogColumnId,
  type PlanCatalogColumnPrefs,
  type PlanCatalogVisibleColumnId,
} from '@/components/commercial/catalog/plan-catalog-columns';
import type { TableSortState } from '@/lib/use-table-query-state';
import {
  planCatalogSortField,
  planCatalogSortLabel,
} from '@/components/commercial/catalog/plan-catalog-sort';

const PLAN_RESOURCE = { singular: 'plan', plural: 'planes' } as const;

const PLAN_TOGGLE_FILTERS = [
  { value: 'missingPrice', label: 'Sin precio vigente' },
  { value: 'missingVatConcept', label: 'Sin concepto fiscal' },
] as const;

function formatPlanDate(value: string): string {
  return new Intl.DateTimeFormat('es-CO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(value));
}

interface PlanCellOptions {
  canEdit: boolean;
  showTechnologySubtitle: boolean;
  onOpenEdit: (plan: PlanCatalogItem) => void;
}

function renderPlanActions(plan: PlanCatalogItem, options: PlanCellOptions) {
  if (!options.canEdit) {
    return null;
  }

  return (
    <Tooltip label="Editar" side="top">
      <Button
        type="button"
        variant="secondary"
        size="icon"
        aria-label={`Editar plan ${plan.name}`}
        onClick={() => options.onOpenEdit(plan)}
      >
        <Pencil aria-hidden="true" />
      </Button>
    </Tooltip>
  );
}

/** Valor de una columna de datos (todas menos «Plan» y «Acciones»), igual en tabla y en tarjeta. */
function renderPlanDataValue(plan: PlanCatalogItem, column: PlanCatalogColumnId) {
  switch (column) {
    case 'speed':
      return formatSpeed(plan);
    case 'price':
      return hasMissingCurrentPrice(plan) ? (
        <MissingCurrentPriceBadge />
      ) : (
        <Money value={parseMoneyFromApi(plan.basePrice)} bold />
      );
    case 'installation':
      return formatInstallationText(plan);
    case 'status':
      return <CatalogStatusBadge isActive={plan.isActive} />;
    case 'technology': {
      const technology = plan.technology.trim();
      return technology && technology.toUpperCase() !== 'N/A' ? technology : '—';
    }
    case 'description': {
      const description = (plan.description ?? '').trim();
      if (!description) {
        return '—';
      }
      return (
        <div className="flex min-w-0 items-center gap-1">
          <span className="line-clamp-2 min-w-0">{description}</span>
          <PortalInfoHint label={`Consultar descripción de ${plan.name}`}>
            <p className="whitespace-pre-wrap">{description}</p>
          </PortalInfoHint>
        </div>
      );
    }
    case 'created':
      return formatPlanDate(plan.createdAt);
    case 'updated':
      return formatPlanDate(plan.updatedAt);
    default:
      return null;
  }
}

function renderPlanColumnCell(
  plan: PlanCatalogItem,
  column: PlanCatalogVisibleColumnId,
  options: PlanCellOptions,
) {
  if (column === 'plan') {
    return (
      <>
        <p className="font-semibold">{plan.name}</p>
        {options.showTechnologySubtitle ? (
          <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {plan.technology}
          </p>
        ) : null}
      </>
    );
  }
  if (column === 'actions') {
    return renderPlanActions(plan, options);
  }
  return renderPlanDataValue(plan, column);
}

function PlanCatalogColumnsMenu({
  rows,
  prefs,
  canEdit,
  onToggle,
}: {
  rows: readonly PlanCatalogItem[];
  prefs: PlanCatalogColumnPrefs;
  canEdit: boolean;
  onToggle: (id: PlanCatalogColumnId) => void;
}) {
  return (
    <DropdownMenu>
      <Tooltip label="Columnas" side="top">
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="secondary" size="icon" aria-label="Columnas de la tabla">
            <Columns3 aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" width="w-56" sideOffset={8}>
        <DropdownMenuHeader title="Columnas" />
        {PLAN_CATALOG_COLUMN_IDS.map((id) => {
          const locked = PLAN_CATALOG_LOCKED_COLUMNS.has(id);
          const checked = isColumnVisible(id, rows, prefs);
          return (
            <DropdownMenuItem
              key={id}
              disabled={locked}
              aria-checked={checked}
              onClick={(event) => {
                event.preventDefault();
                onToggle(id);
              }}
              className="justify-between gap-3"
            >
              <span>{PLAN_CATALOG_COLUMN_LABELS[id]}</span>
              <Check
                className={cn('size-4 shrink-0', checked ? 'opacity-100' : 'opacity-0')}
                aria-hidden="true"
              />
            </DropdownMenuItem>
          );
        })}
        {canEdit ? (
          <DropdownMenuItem disabled aria-checked className="justify-between gap-3">
            <span>Acciones</span>
            <Check className="size-4 shrink-0" aria-hidden="true" />
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export interface PlanCatalogTableProps {
  /** Acciones por fila (editar el plan o su precio). */
  canEdit: boolean;
  /** Alta de planes; por defecto sigue a `canEdit`. */
  canCreate?: boolean | undefined;
  isLoading: boolean;
  totalPlans: number;
  filteredPlans: PlanCatalogItem[];
  focusId?: string | null | undefined;
  searchValue: string;
  missingPriceFilter: boolean;
  missingVatConceptFilter: boolean;
  hasActiveFilters: boolean;
  page: number;
  pageCount: number;
  from: number;
  to: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  onUpdateFilters: (patch: Partial<PlanCatalogFilters>) => void;
  onClearFilters: () => void;
  onOpenCreate: () => void;
  onOpenEdit: (plan: PlanCatalogItem) => void;
  sortableFields?: readonly string[];
  activeSort?: TableSortState | null;
  onSortChange?: (sort: TableSortState | null) => void;
}

export function PlanCatalogTable({
  canEdit,
  canCreate = canEdit,
  isLoading,
  totalPlans,
  filteredPlans,
  focusId = null,
  searchValue,
  missingPriceFilter,
  missingVatConceptFilter,
  hasActiveFilters,
  page,
  pageCount,
  from,
  to,
  pageSize,
  onPageChange,
  onPageSizeChange,
  onUpdateFilters,
  onClearFilters,
  onOpenCreate,
  onOpenEdit,
  sortableFields = [],
  activeSort = null,
  onSortChange,
}: PlanCatalogTableProps) {
  const [columnPrefs, setColumnPrefs] = useState<PlanCatalogColumnPrefs>({});

  useEffect(() => {
    setColumnPrefs(loadPlanCatalogColumnPrefs());
  }, []);

  const visibleColumns = useMemo(
    () => resolveVisibleColumns(filteredPlans, columnPrefs, canEdit),
    [canEdit, columnPrefs, filteredPlans],
  );
  const showTechnologySubtitle = !visibleColumns.includes('technology');
  const cellOptions: PlanCellOptions = { canEdit, showTechnologySubtitle, onOpenEdit };

  const minPageSize = PLAN_CATALOG_PAGE_SIZE_OPTIONS[0];
  const showPageSizeSelect = totalPlans > minPageSize;

  function toggleColumn(id: PlanCatalogColumnId) {
    if (PLAN_CATALOG_LOCKED_COLUMNS.has(id)) {
      return;
    }
    const nextVisible = !isColumnVisible(id, filteredPlans, columnPrefs);
    const nextPrefs = { ...columnPrefs, [id]: nextVisible };
    setColumnPrefs(nextPrefs);
    persistPlanCatalogColumnPrefs(nextPrefs);
  }

  const sortableFieldSet = useMemo(() => new Set(sortableFields), [sortableFields]);
  const canSort = sortableFieldSet.size > 0 && typeof onSortChange === 'function';

  const sortOptions = useMemo(() => {
    const options = [{ value: '', label: 'Orden por defecto' }];
    for (const field of sortableFields) {
      const label = planCatalogSortLabel(field);
      options.push({ value: `${field}:asc`, label: `${label} · ascendente` });
      options.push({ value: `${field}:desc`, label: `${label} · descendente` });
    }
    return options;
  }, [sortableFields]);

  const sortValue = activeSort ? `${activeSort.by}:${activeSort.dir}` : '';

  function renderColumnHead(column: PlanCatalogVisibleColumnId) {
    const label = column === 'actions' ? 'Acciones' : PLAN_CATALOG_COLUMN_LABELS[column];
    const field = planCatalogSortField(column);
    const fixed = column === 'plan';
    const align = column === 'price' ? 'right' : 'left';
    if (canSort && field && sortableFieldSet.has(field) && onSortChange) {
      return (
        <TableSortableHead
          size="lg"
          key={column}
          field={field}
          activeSort={activeSort}
          onSortChange={onSortChange}
          loading={isLoading}
          align={align}
          fixed={fixed}
        >
          {label}
        </TableSortableHead>
      );
    }
    return (
      <TableHead key={column} align={align} fixed={fixed}>
        {label}
      </TableHead>
    );
  }

  if (isLoading && filteredPlans.length === 0) {
    return (
      <>
        <Table caption="Planes" className="max-md:hidden" busy busyLabel="Cargando planes…">
          <TableBody>
            <TableSkeletonRows columns={5} />
          </TableBody>
        </Table>
        <DataList label="Planes" loading loadingLabel="Cargando planes…" />
      </>
    );
  }

  if (totalPlans === 0 && !hasActiveFilters) {
    return (
      <EmptyState
        variant="block"
        title="Sin planes registrados"
        message="No hay planes registrados todavía. Crea el primero para empezar a vender."
        icon={<CheckCircle2 />}
        {...(canCreate
          ? {
              action: (
                <Button variant="primary" onClick={onOpenCreate}>
                  <Plus aria-hidden="true" />
                  Nuevo plan
                </Button>
              ),
            }
          : {})}
      />
    );
  }

  return (
    <>
      <ListToolbar
        busy={isLoading}
        search={{
          label: 'Buscar plan',
          placeholder: 'Buscar por nombre',
          value: searchValue,
          onSearchChange: (value) => onUpdateFilters({ q: value }),
        }}
        statusFilter={{
          multiple: true,
          label: 'Filtros del catálogo',
          options: PLAN_TOGGLE_FILTERS,
          value: [
            ...(missingPriceFilter ? ['missingPrice'] : []),
            ...(missingVatConceptFilter ? ['missingVatConcept'] : []),
          ],
          onValueChange: (next) =>
            onUpdateFilters({
              missingPrice: next.includes('missingPrice'),
              missingVatConcept: next.includes('missingVatConcept'),
            }),
        }}
        {...(canSort
          ? {
              sort: {
                options: sortOptions,
                value: sortValue,
                onValueChange: (raw: string) => {
                  if (!raw) {
                    onSortChange?.(null);
                    return;
                  }
                  const [by, dir] = raw.split(':');
                  if (by && (dir === 'asc' || dir === 'desc')) {
                    onSortChange?.({ by, dir });
                  }
                },
              },
            }
          : {})}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pb-4 md:px-5">
        <div className="flex flex-wrap gap-2">
          {hasActiveFilters ? (
            <Button type="button" variant="secondary" size="sm" onClick={onClearFilters}>
              Limpiar filtros
            </Button>
          ) : null}
        </div>

        <PlanCatalogColumnsMenu
          rows={filteredPlans}
          prefs={columnPrefs}
          canEdit={canEdit}
          onToggle={toggleColumn}
        />
      </div>

      {filteredPlans.length === 0 ? (
        <EmptyState
          variant="embedded"
          title="No hay planes para los filtros seleccionados"
          message="Ajusta la búsqueda o el filtro «Sin precio vigente» para ver otros resultados."
          icon={<CircleAlert />}
          action={
            <Button type="button" variant="secondary" size="sm" onClick={onClearFilters}>
              Limpiar filtros
            </Button>
          }
        />
      ) : (
        <>
          <Table
            caption="Planes del catálogo"
            className="max-md:hidden"
            fixedColumn="wide"
            busy={isLoading}
            busyLabel="Actualizando planes…"
          >
            <TableHeader>
              <TableRow>{visibleColumns.map((column) => renderColumnHead(column))}</TableRow>
            </TableHeader>
            <TableBody>
              {filteredPlans.map((plan) => (
                <TableRow
                  key={plan.id}
                  data-focused={focusId === plan.id ? 'true' : undefined}
                  inactive={!plan.isActive}
                  selected={focusId === plan.id}
                >
                  {visibleColumns.map((column) => (
                    <TableCell key={column} fixed={column === 'plan'} numeric={column === 'price'}>
                      {renderPlanColumnCell(plan, column, cellOptions)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <DataList
            label="Planes del catálogo"
            loading={isLoading}
            loadingLabel="Actualizando planes…"
          >
            {filteredPlans.map((plan) => (
              <DataListItem
                key={plan.id}
                selected={focusId === plan.id}
                title={plan.name}
                {...(showTechnologySubtitle ? { subtitle: plan.technology } : {})}
                actions={renderPlanActions(plan, cellOptions)}
                meta={
                  <>
                    <CatalogStatusBadge isActive={plan.isActive} />
                    {hasMissingCurrentPrice(plan) ? <MissingCurrentPriceBadge /> : null}
                  </>
                }
                fields={visibleColumns
                  .filter(
                    (column): column is PlanCatalogColumnId =>
                      column !== 'plan' && column !== 'status' && column !== 'actions',
                  )
                  .filter((column) => !(column === 'price' && hasMissingCurrentPrice(plan)))
                  .map((column) => ({
                    label: PLAN_CATALOG_COLUMN_LABELS[column],
                    value: renderPlanDataValue(plan, column),
                    numeric: column === 'price',
                  }))}
              />
            ))}
          </DataList>
        </>
      )}

      {totalPlans > 0 ? (
        <TablePager
          page={page}
          pageCount={Math.max(1, pageCount)}
          onPageChange={onPageChange}
          from={from}
          to={to}
          total={totalPlans}
          resource={PLAN_RESOURCE}
          loading={isLoading}
          {...(showPageSizeSelect
            ? {
                pageSizeControl: (
                  <TablePageSizeSelect
                    value={pageSize}
                    onChange={onPageSizeChange}
                    options={PLAN_CATALOG_PAGE_SIZE_OPTIONS}
                    disabled={isLoading}
                  />
                ),
              }
            : {})}
        />
      ) : null}
    </>
  );
}
