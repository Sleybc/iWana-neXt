'use client';

import { useMemo, useRef, useState, type Ref, type RefObject } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ArrowRightLeft, History, Package, PackagePlus } from 'lucide-react';
import { type InventoryStockIndicators, type StockOverviewRecord } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  Button,
  Panel,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@iwana/ui';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import { inventoryApi, type InventoryItemRecord, type StockLocationRecord } from '@/lib/api-client';
import { mergeUrlSearchParams, withSearchParams } from '@/lib/merge-url-search-params';
import { useTableQueryState } from '@/lib/use-table-query-state';
import type { PurchaseComposerInitialValues } from './PurchaseRequestComposer';
import { StockAdjustmentDialog } from './StockAdjustmentDialog';
import { StockCustodySection } from './StockCustodySection';
import { StockExistences } from './StockExistences';
import {
  resolveStockView,
  STOCK_FILTER_KEYS,
  STOCK_NAMESPACE,
  isTransferSourceType,
  movableQuantity,
} from './stock-existences';
import { StockItemDetailDrawer } from './StockItemDetailDrawer';
import { StockKardexPanel } from './StockKardexPanel';
import { buildComposerInitialValues, StockReplenishmentPanel } from './StockReplenishmentPanel';
import { getMissingPurchaseFactorMessage } from './inventory-labels';
import { findOnlyMainWarehouse, StockTransfer, type StockTransferRequest } from './StockTransfer';

interface StockWorkspaceProps {
  /** Título del panel: destino del foco al cerrar el detalle de un producto. */
  returnFocusFallbackRef?: RefObject<HTMLElement | null> | undefined;
  titleRef?: Ref<HTMLHeadingElement> | undefined;
  locations: StockLocationRecord[];
  userLabelById?: Map<string, string> | undefined;
  /** Cifras globales del aviso de stock bajo; `null` si no se pudieron leer. */
  indicators: InventoryStockIndicators | null;
  /** Cambia cuando las existencias pudieron moverse. */
  refreshKey: number;
  canManage?: boolean;
  canAdjust?: boolean;
  canPurchase?: boolean;
  /** Equipo con el que se abre el kardex (enlace «Ver movimientos» de un serial). */
  kardexAssetId?: string | null;
  mapError: (error: unknown) => string;
  onOpenAsset: (assetId: string) => void;
  /** Sin `notice` solo recarga: no hay un resultado que anunciar. */
  onStockChanged: (notice?: string) => void;
  onGeneratePurchaseRequest: (values: PurchaseComposerInitialValues) => void;
  /** Sin él no se ofrece completar el producto. */
  onEditItem?: (itemId: string) => void;
}

/** Sección Existencias: lista por producto, kardex, reposición y custodia de técnicos. */
export function StockWorkspace({
  returnFocusFallbackRef,
  titleRef,
  locations,
  userLabelById,
  indicators,
  refreshKey,
  canManage = false,
  canAdjust = false,
  canPurchase = false,
  kardexAssetId = null,
  mapError,
  onOpenAsset,
  onStockChanged,
  onGeneratePurchaseRequest,
  onEditItem,
}: StockWorkspaceProps) {
  const query = useTableQueryState({ namespace: STOCK_NAMESPACE, filterKeys: STOCK_FILTER_KEYS });
  // Un enlace con solo el serial (`?serializedAssetId=`) también abre el kardex.
  const view = resolveStockView(query.filters.view ?? (kardexAssetId ? 'kardex' : undefined));
  // Estable entre renders: el kardex vuelve a leer cuando cambia.
  const kardexInitialFilters = useMemo(
    () => (kardexAssetId ? { serializedAssetId: kardexAssetId } : null),
    [kardexAssetId],
  );
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const timeZone = useOptionalCompanyTimeZone(canPurchase);
  const [detailItem, setDetailItem] = useState<InventoryItemRecord | null>(null);
  const [adjustItem, setAdjustItem] = useState<{ id: string; name: string } | null>(null);
  const [transfer, setTransfer] = useState<StockTransferRequest | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Producto al que le falta el factor de conversión para poder pedirlo.
  const [itemToComplete, setItemToComplete] = useState<string | null>(null);
  const transferOpenerRef = useRef<HTMLElement | null>(null);
  const transferSequenceRef = useRef(0);
  const headerTransferRef = useRef<HTMLButtonElement>(null);

  const openView = (next: string) => {
    setProblem(null);
    setItemToComplete(null);
    const params = mergeUrlSearchParams(searchParams, {
      [`${STOCK_NAMESPACE}.view`]: next === 'existences' ? null : next,
      ...(next === 'kardex' ? {} : { serializedAssetId: null }),
    });
    router.push(withSearchParams(pathname, params), { scroll: false });
  };

  /** Abre el kardex ya filtrado por el producto, sin arrastrar filtros anteriores. */
  const viewMovements = (itemId: string) => {
    const params = mergeUrlSearchParams(searchParams, {
      ...Object.fromEntries(
        Array.from(searchParams.keys())
          .filter((key) => key.startsWith('kardex.'))
          .map((key) => [key, null]),
      ),
      [`${STOCK_NAMESPACE}.view`]: 'kardex',
      'kardex.itemId': itemId,
    });
    router.push(withSearchParams(pathname, params), { scroll: false });
  };

  /** Quita el equipo del kardex (y sus demás filtros, si se pide) en un solo cambio de URL. */
  const removeKardexAsset = (clearFilters: boolean) => {
    const keys = Array.from(searchParams.keys()).filter((key) =>
      clearFilters ? key.startsWith('kardex.') : key === 'kardex.page',
    );
    const params = mergeUrlSearchParams(searchParams, {
      ...Object.fromEntries(keys.map((key) => [key, null])),
      serializedAssetId: null,
      [`${STOCK_NAMESPACE}.view`]: 'kardex',
    });
    router.replace(withSearchParams(pathname, params), { scroll: false });
  };

  const openTransfer = (preset: Omit<StockTransferRequest, 'id'>) => {
    transferOpenerRef.current = document.activeElement as HTMLElement | null;
    transferSequenceRef.current += 1;
    setTransfer({ id: transferSequenceRef.current, ...preset });
  };

  const closeTransfer = () => {
    setTransfer(null);
    // El disparador puede haber salido de la vista tras el movimiento: entonces, la cabecera.
    window.requestAnimationFrame(() => {
      const opener = transferOpenerRef.current;
      (opener?.isConnected ? opener : headerTransferRef.current)?.focus();
    });
  };

  /**
   * El traslado de una fila parte de la bodega o el técnico con más material que mover; si no hay,
   * de reparación o cuarentena.
   */
  const transferItem = async (record: StockOverviewRecord) => {
    const opener = document.activeElement as HTMLElement | null;
    let sourceLocationId: string | undefined;
    try {
      const breakdown = await inventoryApi.stockBreakdown(record.id);
      const sources = breakdown.locations
        .filter((location) => isTransferSourceType(location.type) && movableQuantity(location) > 0)
        .sort(
          (a, b) =>
            Number(a.group === 'other') - Number(b.group === 'other') ||
            movableQuantity(b) - movableQuantity(a),
        );
      sourceLocationId = sources[0]?.id;
    } catch {
      // Sin desglose se abre sin origen: se elige en el formulario.
    }
    openTransfer({ itemId: record.id, sourceLocationId });
    transferOpenerRef.current = opener;
  };

  const viewDetail = async (itemId: string) => {
    setProblem(null);
    setItemToComplete(null);
    try {
      setDetailItem(await inventoryApi.getItem(itemId));
    } catch (error) {
      setProblem(mapError(error));
    }
  };

  const requestPurchase = async (record: StockOverviewRecord) => {
    setProblem(null);
    setItemToComplete(null);
    if (!timeZone) {
      setProblem('No pudimos leer la hora de la empresa. Vuelve a intentarlo en un momento.');
      return;
    }
    try {
      const suggestions = await inventoryApi.listReplenishmentSuggestions();
      const suggestion = suggestions.find((entry) => entry.itemId === record.id);
      if (!suggestion) {
        setProblem(
          `No hay una cantidad sugerida para ${record.name}: puede que ya tenga compras en camino. Revísalo en Reposición.`,
        );
        return;
      }
      if (suggestion.suggestedPurchaseQty === null) {
        setProblem(getMissingPurchaseFactorMessage(suggestion, record.name));
        setItemToComplete(record.id);
        return;
      }
      onGeneratePurchaseRequest(buildComposerInitialValues([suggestion], {}, timeZone));
    } catch (error) {
      setProblem(mapError(error));
    }
  };

  return (
    <div className="space-y-6">
      <Panel
        {...(titleRef ? { titleRef } : {})}
        title="Existencias"
        description="Consulta cuánto hay de cada producto, dónde está y sus movimientos."
        {...(canManage
          ? {
              actions: (
                <Button
                  ref={headerTransferRef}
                  type="button"
                  variant="primary"
                  onClick={() => openTransfer({})}
                >
                  <ArrowRightLeft aria-hidden="true" />
                  Trasladar existencias
                </Button>
              ),
            }
          : {})}
      >
        {problem ? (
          <Alert variant="warning">
            <AlertDescription>{problem}</AlertDescription>
            {itemToComplete && onEditItem ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="mt-2"
                onClick={() => onEditItem(itemToComplete)}
              >
                Editar producto
              </Button>
            ) : null}
          </Alert>
        ) : null}
        <Tabs variant="underline" value={view} onValueChange={(next) => openView(next)}>
          <TabsList aria-label="Vistas de existencias">
            <TabsTrigger value="existences">
              <Package className="size-4" aria-hidden="true" />
              Existencias
            </TabsTrigger>
            <TabsTrigger value="kardex">
              <History className="size-4" aria-hidden="true" />
              Kardex
            </TabsTrigger>
            <TabsTrigger value="replenishment">
              <PackagePlus className="size-4" aria-hidden="true" />
              Reposición
            </TabsTrigger>
          </TabsList>

          {/* La barra, la tabla y el paginador traen su propio margen: van al borde del panel. */}
          <TabsContent value="existences" className="-mx-5">
            <StockExistences
              locations={locations}
              indicators={indicators}
              refreshKey={refreshKey}
              userLabelById={userLabelById}
              canManage={canManage}
              canAdjust={canAdjust}
              canRequestPurchase={canPurchase}
              onTransfer={(record) => void transferItem(record)}
              onViewDetail={(itemId) => void viewDetail(itemId)}
              onViewMovements={viewMovements}
              onAdjust={setAdjustItem}
              onRequestPurchase={(record) => void requestPurchase(record)}
              onOpenAsset={onOpenAsset}
            />
          </TabsContent>

          <TabsContent value="kardex" className="space-y-4">
            <StockKardexPanel
              {...(kardexInitialFilters ? { initialFilters: kardexInitialFilters } : {})}
              onRemoveAsset={removeKardexAsset}
            />
          </TabsContent>

          <TabsContent value="replenishment" className="space-y-4">
            <StockReplenishmentPanel
              {...(canPurchase ? { onGeneratePurchaseRequest } : {})}
              {...(onEditItem ? { onEditItem } : {})}
            />
          </TabsContent>
        </Tabs>
      </Panel>

      {view === 'existences' ? (
        <StockCustodySection
          refreshKey={refreshKey}
          userLabelById={userLabelById}
          canManage={canManage}
          onReturn={(record) =>
            openTransfer({
              sourceLocationId: record.locationId,
              destinationLocationId: findOnlyMainWarehouse(locations),
            })
          }
        />
      ) : null}

      <StockItemDetailDrawer
        open={Boolean(detailItem)}
        returnFocusFallbackRef={returnFocusFallbackRef}
        item={detailItem}
        refreshKey={refreshKey}
        userLabelById={userLabelById}
        canAdjust={canAdjust}
        canManage={canManage}
        mapError={mapError}
        onStockChanged={onStockChanged}
        onClose={() => setDetailItem(null)}
        onAdjust={() => {
          setAdjustItem(detailItem);
          setDetailItem(null);
        }}
      />

      <StockAdjustmentDialog
        open={adjustItem !== null}
        preselectedItemId={adjustItem?.id ?? null}
        preselectedItemLabel={adjustItem?.name ?? null}
        onClose={() => setAdjustItem(null)}
        onAdjustmentRegistered={(movementNumber, repeated) =>
          onStockChanged(
            `${repeated ? 'Este ajuste ya estaba registrado' : 'Ajuste registrado'}: ${movementNumber}`,
          )
        }
      />

      {transfer ? (
        <StockTransfer
          key={transfer.id}
          request={transfer}
          locations={locations}
          userLabelById={userLabelById}
          mapError={mapError}
          onClose={(attempted) => {
            closeTransfer();
            if (attempted) onStockChanged();
          }}
          onTransferred={(movementNumber, repeated) => {
            closeTransfer();
            onStockChanged(
              `${repeated ? 'Este traslado ya estaba registrado' : 'Traslado registrado'}: ${movementNumber}`,
            );
          }}
        />
      ) : null}
    </div>
  );
}
