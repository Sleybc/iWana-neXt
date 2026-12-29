'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  PurchaseRequestLineSourceKind,
  PurchaseRequestLineStatus,
  PurchaseRequestPriority,
  PurchaseRequestType,
  getInventoryUnitOfMeasureLabelForQuantity,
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
  Input,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
} from '@iwana/ui';
import {
  ApiError,
  inventoryApi,
  type PurchaseRequestLineRecord,
  type ReplenishmentSuggestionRecord,
} from '@/lib/api-client';
import {
  CompanyZoneScope,
  CompanyZoneStatus,
  useCompanyZoneState,
} from '@/components/shared/company-zone';
import { todayKey } from '@/lib/agenda-time';
import type { PurchaseComposerInitialValues } from './PurchaseRequestComposer';
import { PurchaseSelectionBar } from './PurchaseSelectionBar';
import {
  STOCK_AVAILABLE_LABEL,
  STOCK_RESERVED_HELP_TEXT,
  formatInventoryCurrency,
  formatInventoryQuantity,
  getMissingPurchaseFactorMessage,
  getReplenishmentCriticalityLabel,
} from './inventory-labels';
import { restrictedSupplierName } from './purchase-supplier-labels';
import { useCanReadInventoryCosts } from './inventory-cost-access';
import { supplierNameLabel, useCanReadSupplierNames } from './supplier-name-access';

interface StockReplenishmentPanelProps {
  /** Sin él (falta `inventory.purchasing.manage`) la reposición solo se consulta (B7). */
  onGeneratePurchaseRequest?: ((values: PurchaseComposerInitialValues) => void) | undefined;
  /** Sin él (falta `inventory.stock.manage`) no se ofrece completar el producto. */
  onEditItem?: ((itemId: string) => void) | undefined;
}

function mapInventoryError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Tu sesión expiró. Inicia sesión de nuevo para continuar.';
    if (error.status === 403) return 'No tienes permisos para consultar sugerencias de reposición.';
    if (error.status === 404) return 'El recurso solicitado ya no está disponible.';
    return error.message;
  }

  return 'No fue posible cargar las sugerencias de reposición.';
}

function createSyntheticLineId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `replenishment-line-${crypto.randomUUID()}`;
  }

  return `replenishment-line-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function criticalityBadgeVariant(
  criticality: ReplenishmentSuggestionRecord['criticality'],
): 'error' | 'warning' {
  return criticality === 'out' ? 'error' : 'warning';
}

function pluralizeCount(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

const isOrderable = (suggestion: ReplenishmentSuggestionRecord) =>
  suggestion.suggestedPurchaseQty !== null;

/** Armado de la solicitud a partir de sugerencias; lo usa también «Pedir reposición». */
export function buildComposerInitialValues(
  suggestions: ReplenishmentSuggestionRecord[],
  quantities: Record<string, string>,
  timeZone: string,
): PurchaseComposerInitialValues {
  // «Hoy» es el de la empresa; en UTC, desde las 19:00 de Bogotá ya sería mañana.
  const isoDate = todayKey(timeZone);
  const count = suggestions.length;
  const now = new Date().toISOString();

  const lines: PurchaseRequestLineRecord[] = suggestions.map((suggestion) => ({
    id: createSyntheticLineId(),
    tenantId: '',
    purchaseRequestId: '',
    sourceKind: PurchaseRequestLineSourceKind.REPLENISHMENT_SUGGESTION,
    inventoryItemId: suggestion.itemId,
    freeTextDescription: `${suggestion.itemSku} - ${suggestion.itemName}`,
    quantityRequested: quantities[suggestion.itemId] ?? suggestion.suggestedPurchaseQty ?? '',
    unitOfMeasure: suggestion.purchaseUnitOfMeasure,
    suggestedPartyRefId: suggestion.preferredSupplier?.partyRefId ?? null,
    lineStatus: PurchaseRequestLineStatus.OPEN,
    notes: null,
    createdAt: now,
    updatedAt: now,
  }));

  const supplierLabels: Record<string, string> = {};
  for (const suggestion of suggestions) {
    const partyRefId = suggestion.preferredSupplier?.partyRefId;
    const displayName = suggestion.preferredSupplier?.displayName?.trim();
    if (partyRefId && displayName) {
      // El bloqueado lleva su marca: el borrador la reconoce y no lo carga como sugerido.
      supplierLabels[partyRefId] = suggestion.preferredSupplier?.privacyRestricted
        ? restrictedSupplierName(partyRefId, displayName)
        : displayName;
    }
  }

  return {
    title: `Reposición sugerida ${isoDate} — ${pluralizeCount(count, 'ítem', 'ítems')} bajo punto de reorden`,
    requestType: PurchaseRequestType.REPLENISHMENT,
    priority: PurchaseRequestPriority.NORMAL,
    requestingArea: 'Existencias',
    justification: `Generada desde existencias con ${pluralizeCount(count, 'producto', 'productos')} bajo punto de reorden.`,
    neededByDate: null,
    lines,
    ...(Object.keys(supplierLabels).length > 0 ? { supplierLabels } : {}),
  };
}

/** Una sola lectura de la zona de la empresa para el título de la solicitud que se genera. */
export function StockReplenishmentPanel(props: StockReplenishmentPanelProps) {
  return (
    <CompanyZoneScope>
      <StockReplenishmentContent {...props} />
    </CompanyZoneScope>
  );
}

function StockReplenishmentContent({
  onGeneratePurchaseRequest,
  onEditItem,
}: StockReplenishmentPanelProps) {
  const zoneState = useCompanyZoneState();
  const timeZone = zoneState.status === 'ready' ? zoneState.timeZone : null;
  const [suggestions, setSuggestions] = useState<ReplenishmentSuggestionRecord[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const canReadCosts = useCanReadInventoryCosts();
  const canReadSupplierNames = useCanReadSupplierNames();

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    void inventoryApi
      .listReplenishmentSuggestions()
      .then((result) => {
        if (cancelled) return;
        setSuggestions(result);
        setQuantities(
          Object.fromEntries(
            result.map((row) => [row.itemId, row.suggestedPurchaseQty ?? ''] as const),
          ),
        );
        setSelectedIds(
          new Set(
            result
              .filter((row) => row.criticality === 'out' && isOrderable(row))
              .map((row) => row.itemId),
          ),
        );
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setError(mapInventoryError(loadError));
        setSuggestions([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const canGenerate = Boolean(onGeneratePurchaseRequest);
  const selectedCount = selectedIds.size;
  const orderableIds = useMemo(
    () => suggestions.filter(isOrderable).map((row) => row.itemId),
    [suggestions],
  );
  const allSelected = orderableIds.length > 0 && selectedIds.size === orderableIds.length;

  const selectedSuggestions = useMemo(
    () => suggestions.filter((row) => selectedIds.has(row.itemId)),
    [selectedIds, suggestions],
  );

  function toggleItem(itemId: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  }

  function toggleAll() {
    if (allSelected) {
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds(new Set(orderableIds));
  }

  function handleGenerate() {
    if (!onGeneratePurchaseRequest || selectedSuggestions.length === 0 || !timeZone) {
      return;
    }
    onGeneratePurchaseRequest(
      buildComposerInitialValues(selectedSuggestions, quantities, timeZone),
    );
  }

  function renderSuggested(row: ReplenishmentSuggestionRecord, containerClassName?: string) {
    if (!isOrderable(row)) {
      return (
        <div className="space-y-2">
          <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {getMissingPurchaseFactorMessage(row)}
          </p>
          {onEditItem ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              aria-label={`Editar producto ${row.itemSku} ${row.itemName}`}
              onClick={() => onEditItem(row.itemId)}
            >
              Editar producto
            </Button>
          ) : null}
        </div>
      );
    }

    const quantity = quantities[row.itemId] ?? '';
    return (
      <div className="space-y-1">
        {/* En la tarjeta de 390 px la unidad baja entera: ni se parte ni recorta la cantidad. */}
        <div className={cn('flex items-center gap-2', !containerClassName && 'flex-wrap')}>
          <Input
            type="number"
            min="0"
            step="any"
            aria-label={`Cantidad sugerida para ${row.itemSku}`}
            value={quantity}
            onChange={(event) => {
              const nextValue = event.target.value;
              setQuantities((current) => ({ ...current, [row.itemId]: nextValue }));
            }}
            containerClassName={containerClassName ?? 'w-28'}
          />
          <span className="whitespace-nowrap text-sm">
            {getInventoryUnitOfMeasureLabelForQuantity(Number(quantity), row.purchaseUnitOfMeasure)}
          </span>
        </div>
        {row.purchaseUnitOfMeasure !== row.unitOfMeasure ? (
          <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {`Lo sugerido equivale a ${formatInventoryQuantity(row.suggestedQty)} ${getInventoryUnitOfMeasureLabelForQuantity(Number(row.suggestedQty), row.unitOfMeasure)}.`}
          </p>
        ) : null}
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="space-y-3">
        <SkeletonBlock className="h-12 rounded-xl" />
        <SkeletonBlock className="h-48 rounded-xl" />
      </div>
    );
  }

  if (error) {
    return (
      <Alert variant="error">
        <AlertTitle>No fue posible cargar la reposición</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }

  if (suggestions.length === 0) {
    return (
      <EmptyState
        variant="block"
        title="Sin ítems bajo punto de reorden"
        message="No hay productos que requieran reposición con el material disponible y lo ya pedido."
      />
    );
  }

  return (
    <div className="space-y-4">
      <Card padding="none" className="overflow-hidden">
        <Table caption="Productos bajo el punto de reorden" className="max-md:hidden">
          <TableHeader>
            <TableRow>
              {canGenerate ? (
                <TableHead>
                  <Checkbox
                    aria-label="Seleccionar todos los productos"
                    checked={allSelected}
                    onChange={toggleAll}
                  />
                </TableHead>
              ) : null}
              <TableHead>SKU</TableHead>
              <TableHead>Producto</TableHead>
              <TableHead align="right">{STOCK_AVAILABLE_LABEL}</TableHead>
              <TableHead align="right">Pendiente</TableHead>
              <TableHead align="right">Punto reorden</TableHead>
              <TableHead>Sugerido</TableHead>
              <TableHead>Proveedor</TableHead>
              {canReadCosts ? <TableHead align="right">Costo estimado</TableHead> : null}
              <TableHead>Estado</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {suggestions.map((row) => {
              const selected = selectedIds.has(row.itemId);
              const supplierLabel = supplierNameLabel(
                row.preferredSupplier?.displayName,
                Boolean(row.preferredSupplier),
                canReadSupplierNames,
              );

              return (
                <TableRow key={row.itemId} selected={canGenerate && selected}>
                  {canGenerate ? (
                    <TableCell>
                      <Checkbox
                        aria-label={`Seleccionar ${row.itemSku} ${row.itemName}`}
                        checked={selected}
                        disabled={!isOrderable(row)}
                        onChange={() => toggleItem(row.itemId)}
                      />
                    </TableCell>
                  ) : null}
                  <TableCell>{row.itemSku}</TableCell>
                  <TableCell>{row.itemName}</TableCell>
                  <TableCell numeric>{formatInventoryQuantity(row.available)}</TableCell>
                  <TableCell numeric>{formatInventoryQuantity(row.pendingPurchase)}</TableCell>
                  <TableCell numeric>{formatInventoryQuantity(row.reorderPoint)}</TableCell>
                  <TableCell>{renderSuggested(row, 'w-28')}</TableCell>
                  <TableCell>{supplierLabel}</TableCell>
                  {canReadCosts ? (
                    <TableCell numeric>
                      {row.estimatedUnitCost == null
                        ? 'Sin costo'
                        : formatInventoryCurrency(row.estimatedLineValue)}
                    </TableCell>
                  ) : null}
                  <TableCell>
                    <Badge variant={criticalityBadgeVariant(row.criticality)}>
                      {getReplenishmentCriticalityLabel(row.criticality)}
                    </Badge>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <DataList
          label="Productos bajo el punto de reorden"
          {...(canGenerate
            ? {
                selectAll: {
                  checked: allSelected,
                  indeterminate: !allSelected && selectedIds.size > 0,
                  onChange: toggleAll,
                  label: 'Seleccionar todos los productos',
                },
              }
            : {})}
        >
          {suggestions.map((row) => {
            const selected = selectedIds.has(row.itemId);
            const supplierLabel = supplierNameLabel(
              row.preferredSupplier?.displayName,
              Boolean(row.preferredSupplier),
              canReadSupplierNames,
            );

            return (
              <DataListItem
                key={row.itemId}
                {...(canGenerate
                  ? {
                      selected,
                      select: (
                        <Checkbox
                          aria-label={`Seleccionar ${row.itemSku} ${row.itemName}`}
                          checked={selected}
                          disabled={!isOrderable(row)}
                          onChange={() => toggleItem(row.itemId)}
                        />
                      ),
                    }
                  : {})}
                title={row.itemName}
                subtitle={row.itemSku}
                meta={
                  <Badge variant={criticalityBadgeVariant(row.criticality)}>
                    {getReplenishmentCriticalityLabel(row.criticality)}
                  </Badge>
                }
                fields={[
                  {
                    label: STOCK_AVAILABLE_LABEL,
                    value: formatInventoryQuantity(row.available),
                    numeric: true,
                  },
                  {
                    label: 'Pendiente',
                    value: formatInventoryQuantity(row.pendingPurchase),
                    numeric: true,
                  },
                  {
                    label: 'Punto reorden',
                    value: formatInventoryQuantity(row.reorderPoint),
                    numeric: true,
                  },
                  { label: 'Proveedor', value: supplierLabel },
                  ...(canReadCosts
                    ? [
                        {
                          label: 'Costo estimado',
                          value:
                            row.estimatedUnitCost == null
                              ? 'Sin costo'
                              : formatInventoryCurrency(row.estimatedLineValue),
                          numeric: true,
                        },
                      ]
                    : []),
                  { label: 'Sugerido', value: renderSuggested(row) },
                ]}
              />
            );
          })}
        </DataList>
      </Card>

      <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {STOCK_RESERVED_HELP_TEXT}
      </p>

      {zoneState.status === 'ready' ? null : <CompanyZoneStatus state={zoneState} />}

      {canGenerate ? (
        <PurchaseSelectionBar
          disabled={!timeZone}
          count={selectedCount}
          resolveAddLabel={(count) => `Generar solicitud de compra (${count})`}
          onClear={() => setSelectedIds(new Set())}
          onAdd={handleGenerate}
        />
      ) : null}
    </div>
  );
}
