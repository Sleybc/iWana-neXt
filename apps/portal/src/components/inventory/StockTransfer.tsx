'use client';

import { useRef, useState } from 'react';
import { StockLocationStatus, StockLocationType } from '@iwana/shared';
import { Input, Select } from '@iwana/ui';
import {
  inventoryApi,
  type InventoryItemRecord,
  type StockBalanceRecord,
  type StockLocationRecord,
  type TransferStockDto,
} from '@/lib/api-client';
import { ensureIdempotencyKey } from '@/lib/idempotency-key';
import { InventoryItemPicker } from './InventoryItemPicker';
import { drainInventoryBalances, mergeById } from './inventory-list-pagination';
import { StockTransferDialog } from './StockTransferDialog';
import { useStockQuery } from './use-stock-query';

// atajo: un técnico con más de 100 productos no los ve todos; si ocurre, usar un buscador acotado al origen.
const SOURCE_PRODUCTS_LIMIT = 100;

export interface StockTransferRequest {
  /** Una por apertura: reinicia el formulario y su clave de idempotencia. */
  id: number;
  itemId?: string | undefined;
  sourceLocationId?: string | undefined;
  destinationLocationId?: string | undefined;
}

interface StockTransferProps {
  request: StockTransferRequest;
  locations: StockLocationRecord[];
  userLabelById?: Map<string, string> | undefined;
  mapError: (error: unknown) => string;
  /** `attempted`: hubo un envío sin éxito y el traslado pudo quedar registrado. */
  onClose: (attempted: boolean) => void;
  /** `repeated`: la API no registró nada porque el traslado ya existía. */
  onTransferred: (movementNumber: string, repeated: boolean) => void;
}

const drainBalances = (params: { itemId?: string; locationId?: string }) =>
  drainInventoryBalances((page) => inventoryApi.listBalances({ ...page, ...params })).then(
    (result) => result.data,
  );

/**
 * Traslado desde cualquier punto de entrada. Lee los saldos del producto elegido (no los de la
 * página visible) y envía una clave única por apertura, estable en los reintentos: la clave por
 * defecto del servidor repetiría el movimiento de otro día sin mover nada.
 */
export function StockTransfer({
  request,
  locations,
  userLabelById,
  mapError,
  onClose,
  onTransferred,
}: StockTransferProps) {
  const [itemId, setItemId] = useState(request.itemId ?? '');
  const [pickedLabel, setPickedLabel] = useState<{ name: string; sku: string } | null>(null);
  const [destinationId, setDestinationId] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);
  // Desde un técnico solo se ofrece lo que tiene en su poder.
  const fromSource = Boolean(request.sourceLocationId) && !request.itemId;

  const item = useStockQuery<InventoryItemRecord | null>(
    () => (itemId ? inventoryApi.getItem(itemId) : Promise.resolve(null)),
    itemId,
  );
  const itemBalances = useStockQuery<StockBalanceRecord[]>(
    () => (itemId ? drainBalances({ itemId }) : Promise.resolve([])),
    itemId,
  );
  const destination = locations.find((location) => location.id === destinationId);
  // La capacidad de quien recibe cuenta todo lo que ya tiene, no solo este producto.
  const capacityLocationId =
    destination?.maxCapacity &&
    (destination.type === StockLocationType.MOBILE_TECHNICIAN ||
      destination.type === StockLocationType.MOBILE_CREW)
      ? destination.id
      : '';
  const destinationBalances = useStockQuery<StockBalanceRecord[]>(
    () =>
      capacityLocationId ? drainBalances({ locationId: capacityLocationId }) : Promise.resolve([]),
    capacityLocationId,
  );
  const sourceProducts = useStockQuery(
    () =>
      fromSource
        ? inventoryApi.stockOverview({
            stockLocationId: request.sourceLocationId!,
            sortBy: 'name',
            sortDir: 'asc',
            limit: SOURCE_PRODUCTS_LIMIT,
          })
        : Promise.resolve(null),
    request.sourceLocationId ?? '',
  );

  const selected = item.data && item.data.id === itemId ? item.data : null;
  const balances = mergeById(itemBalances.data ?? [], destinationBalances.data ?? []);
  const loadFailed = item.failed || itemBalances.failed || sourceProducts.failed;

  async function submit(payload: TransferStockDto) {
    setIsSubmitting(true);
    setError(null);
    try {
      const result = await inventoryApi.transfer({
        ...payload,
        idempotencyKey: ensureIdempotencyKey(idempotencyKeyRef),
      });
      onTransferred(result.movement.movementNumber, result.created === false);
    } catch (transferError) {
      setError(mapError(transferError));
      setIsSubmitting(false);
    }
  }

  const productField = fromSource ? (
    <Select
      label="Producto"
      value={itemId}
      helperText="Productos que hay en el origen."
      options={[
        { value: '', label: 'Selecciona un producto' },
        ...(sourceProducts.data?.data ?? []).map((product) => ({
          value: product.id,
          label: `${product.sku} · ${product.name}`,
        })),
      ]}
      onChange={(event) => setItemId(event.target.value)}
    />
  ) : request.itemId ? (
    // Desde una fila el producto ya está decidido: un buscador enfocado abriría la lista vacía.
    <Input label="Producto" readOnly value={selected ? `${selected.sku} · ${selected.name}` : ''} />
  ) : (
    <InventoryItemPicker
      id="stock-transfer-item"
      value={itemId || null}
      selectedLabel={selected?.name ?? pickedLabel?.name ?? null}
      selectedSublabel={selected?.sku ?? pickedLabel?.sku ?? null}
      onChange={(nextId, picked) => {
        setItemId(nextId ?? '');
        setPickedLabel(picked ? { name: picked.label, sku: picked.sublabel ?? '' } : null);
      }}
    />
  );

  return (
    <StockTransferDialog
      open
      items={selected ? [selected] : []}
      locations={locations}
      balances={balances}
      balancesLoading={itemBalances.loading || itemBalances.failed}
      userLabelById={userLabelById}
      preset={{
        itemId: itemId || undefined,
        sourceLocationId: request.sourceLocationId,
        destinationLocationId: request.destinationLocationId,
      }}
      productField={productField}
      onDestinationChange={setDestinationId}
      isSubmitting={isSubmitting}
      error={
        error ??
        (loadFailed ? 'No fue posible leer las existencias. Cierra e inténtalo de nuevo.' : null)
      }
      onClose={() => onClose(idempotencyKeyRef.current !== null)}
      onSubmit={submit}
    />
  );
}

/** Bodega principal, si es la única: destino de partida de «Trasladar de vuelta». */
export function findOnlyMainWarehouse(locations: StockLocationRecord[]): string | undefined {
  const main = locations.filter(
    (location) =>
      location.type === StockLocationType.MAIN_WAREHOUSE &&
      location.status === StockLocationStatus.ACTIVE,
  );
  return main.length === 1 ? main[0]!.id : undefined;
}
