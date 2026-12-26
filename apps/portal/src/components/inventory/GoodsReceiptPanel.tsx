'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  DatePicker,
  DescriptionItem,
  DescriptionList,
  EmptyState,
  Input,
  Panel,
  Select,
  Textarea,
} from '@iwana/ui';
import { PurchaseOrderStatus } from '@iwana/shared';
import type {
  GoodsReceiptResultRecord,
  InventoryItemRecord,
  PurchaseOrderLineRecord,
  PurchaseOrderRecord,
  ReceivePurchaseOrderDto,
  StockLocationRecord,
} from '@/lib/api-client';
import { PurchaseSummaryFooter } from './PurchaseCreateParts';
import { toDateFromLocalDateValue, toLocalDateValue } from './inventory-date';
import {
  coalesceInventoryDate,
  formatInventoryDate,
  formatInventoryDateOnly,
  formatInventoryDateTime,
  formatInventoryQuantity,
  getPurchaseOrderStatusLabel,
  getSupplierDisplayLabel,
} from './inventory-labels';
import { InventoryLocationPicker } from './InventoryLocationPicker';
import { decimalStringToCents, parseTypedCents } from './decimal-cents';
import {
  countSerials,
  isSerialTrackedItem,
  resolveExpectedSerialCount,
  resolveLineEquivalence,
} from './receipt-uom';
import { resolveBarcodeToCatalogItem } from './inventory-barcode-capture';

interface GoodsReceiptPanelProps {
  order: PurchaseOrderRecord | null;
  /** Todas las órdenes de compra de la solicitud (selector multiorden). */
  orders?: PurchaseOrderRecord[];
  orderLines: PurchaseOrderLineRecord[];
  items: InventoryItemRecord[];
  /** @deprecated E-4: destino usa InventoryLocationPicker. */
  locations?: StockLocationRecord[];
  supplierLabels?: Record<string, string>;
  /** Fallback de fecha si la OC se creó sin expectedDeliveryDate (p. ej. fecha requerida de la SC). */
  fallbackExpectedDeliveryDate?: string | null;
  isSubmitting: boolean;
  error: string | null;
  /** La orden elegida no cargó: sin sus líneas no se sabe qué falta por recibir. */
  loadError?: string | null;
  lastReceipt: GoodsReceiptResultRecord | null;
  variant?: 'panel' | 'embedded';
  onSelectOrder?: (orderId: string) => void;
  /** `true` solo si la recepción quedó guardada; si no, se conserva lo escrito. */
  onSubmit: (payload: ReceivePurchaseOrderDto) => Promise<boolean>;
}

interface ReceiptLineDraft {
  purchaseOrderLineId: string;
  itemId: string;
  quantityReceived: string;
  lotNumber: string;
  serialNumbers: string;
  reportsIssue: boolean;
  quantityShortage: string;
  quantityDamaged: string;
}

/** Los demás estados ni reciben ni muestran pendiente por recibir. */
const RECEIPT_ORDER_STATUSES: readonly PurchaseOrderStatus[] = [
  PurchaseOrderStatus.APPROVED,
  PurchaseOrderStatus.PARTIALLY_RECEIVED,
  PurchaseOrderStatus.FULLY_RECEIVED,
];

const UNREADABLE_QUANTITY_MESSAGE = 'Escribe una cantidad válida, con máximo dos decimales.';

const typedCents = (value: string) => parseTypedCents(value) ?? 0;

/** Recibido, faltante y dañado: entre los tres no pueden superar lo pendiente. */
function handledCents(line: ReceiptLineDraft): number {
  return (
    typedCents(line.quantityReceived) +
    typedCents(line.quantityShortage) +
    typedCents(line.quantityDamaged)
  );
}

function reportedBefore(line: PurchaseOrderLineRecord | undefined): string | null {
  const parts = [
    ['faltante', line?.shortageQuantity],
    ['dañado', line?.damagedQuantity],
  ]
    .filter(([, value]) => decimalStringToCents(value ?? '0') > 0)
    .map(([label, value]) => `${label} ${formatInventoryQuantity(value)}`);
  return parts.length > 0 ? `Reportado antes: ${parts.join(' · ')}.` : null;
}

/** Vacía no se envía; si hay algo escrito, debe leerse sin ambigüedad. */
function isUnreadableQuantity(value: string): boolean {
  return value.trim() !== '' && parseTypedCents(value) === null;
}

function pendingQuantity(line: PurchaseOrderLineRecord): number {
  const cents = decimalStringToCents(line.quantity) - decimalStringToCents(line.receivedQuantity);
  return Math.max(cents, 0) / 100;
}

function buildLinesFromOrder(orderLines: PurchaseOrderLineRecord[]): ReceiptLineDraft[] {
  const pending = orderLines
    .map((line) => ({
      purchaseOrderLineId: line.id,
      itemId: line.itemId,
      quantityReceived: String(pendingQuantity(line) || 0),
      lotNumber: '',
      serialNumbers: '',
      reportsIssue: false,
      quantityShortage: '',
      quantityDamaged: '',
    }))
    .filter((line) => Number(line.quantityReceived) > 0);

  return pending.length > 0 ? pending : [];
}

function resolveItemLabel(items: InventoryItemRecord[], itemId: string): string {
  const item = items.find((entry) => entry.id === itemId);
  return item ? `${item.sku} · ${item.name}` : 'Producto no disponible en el catálogo';
}

export function GoodsReceiptPanel({
  order,
  orders = [],
  orderLines,
  items,
  locations: _locations,
  supplierLabels = {},
  fallbackExpectedDeliveryDate = null,
  isSubmitting,
  error,
  loadError = null,
  lastReceipt,
  variant = 'panel',
  onSelectOrder,
  onSubmit,
}: GoodsReceiptPanelProps) {
  const [destinationLocationId, setDestinationLocationId] = useState('');
  const [destinationLocationLabel, setDestinationLocationLabel] = useState<string | null>(null);
  const [receivedAt, setReceivedAt] = useState(() => toLocalDateValue(new Date()));
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<ReceiptLineDraft[]>([]);
  // F4 (RF-CAT-16): captura por código — ubica la línea de la orden sin búsqueda manual.
  const [barcodeQuery, setBarcodeQuery] = useState('');
  const [isLocatingBarcode, setIsLocatingBarcode] = useState(false);
  const [barcodeNotice, setBarcodeNotice] = useState<string | null>(null);
  const [locatedLineId, setLocatedLineId] = useState<string | null>(null);

  const pendingByLineId = useMemo(
    () => new Map(orderLines.map((line) => [line.id, pendingQuantity(line)])),
    [orderLines],
  );

  const hasPendingLines = useMemo(
    () => orderLines.some((line) => pendingQuantity(line) > 0),
    [orderLines],
  );

  /**
   * Guarda cliente en paridad con el backend (un serial por unidad base):
   * bloquea el registro con el motivo visible en el campo, antes del 400.
   */
  const hasSerialMismatch = useMemo(
    () =>
      lines.some((line) => {
        const expected = resolveExpectedSerialCount(
          items,
          line.itemId,
          Number(line.quantityReceived) || 0,
        );
        return expected !== null && countSerials(line.serialNumbers) !== expected;
      }),
    [lines, items],
  );

  const activeLines = lines.filter(
    (line) => line.purchaseOrderLineId && line.itemId && handledCents(line) > 0,
  );
  const hasInvalidQuantity = lines.some((line) =>
    [line.quantityReceived, line.quantityShortage, line.quantityDamaged].some(isUnreadableQuantity),
  );
  const exceedsPending = (line: ReceiptLineDraft) =>
    handledCents(line) > Math.round((pendingByLineId.get(line.purchaseOrderLineId) ?? 0) * 100);
  const hasExcess = lines.some(exceedsPending);

  function updateLine(lineId: string, patch: Partial<ReceiptLineDraft>) {
    setLines((current) =>
      current.map((entry) =>
        entry.purchaseOrderLineId === lineId ? { ...entry, ...patch } : entry,
      ),
    );
  }

  const receiptForOrder =
    lastReceipt && order && lastReceipt.receipt.purchaseOrderId === order.id ? lastReceipt : null;

  const summaryLabel = useMemo(() => {
    const count = lines.filter((line) => handledCents(line) > 0).length;
    const destinationLabel = destinationLocationLabel?.trim() || 'sin ubicación destino';
    const base = `${order?.orderNumber ?? 'Orden'} · ${destinationLabel} · ${count} línea${count === 1 ? '' : 's'}`;
    const equivalences = lines
      .map((line) => resolveLineEquivalence(items, line.itemId, Number(line.quantityReceived) || 0))
      .filter((equivalence): equivalence is string => equivalence !== null);
    return equivalences.length > 0 ? `${base} · ${equivalences.join(' · ')}` : base;
  }, [lines, destinationLocationLabel, order?.orderNumber, items]);

  const orderOptions = useMemo(
    () =>
      orders.map((entry) => ({
        value: entry.id,
        label: `${entry.orderNumber} · ${getSupplierDisplayLabel(entry.partyRefId, supplierLabels)}`,
      })),
    [orders, supplierLabels],
  );

  // Firma de los datos de la orden: la misma orden entregada en un objeto nuevo
  // (cada render del detalle) no borra lo que se está escribiendo.
  const orderSignature = order
    ? `${order.id}|${orderLines.map((line) => `${line.id}:${line.quantity}:${line.receivedQuantity}`).join(',')}`
    : '';
  const orderSignatureRef = useRef(orderSignature);

  useEffect(() => {
    orderSignatureRef.current = orderSignature;
    if (!order) {
      setDestinationLocationId('');
      setReceivedAt('');
      setNotes('');
      setLines([]);
      setBarcodeQuery('');
      setBarcodeNotice(null);
      setLocatedLineId(null);
      return;
    }

    setLines(buildLinesFromOrder(orderLines));
    setBarcodeQuery('');
    setBarcodeNotice(null);
    setLocatedLineId(null);
    // Depende de la firma, no de la identidad de `order` y `orderLines`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderSignature]);

  useEffect(() => {
    if (!order) {
      return;
    }
    setReceivedAt(toLocalDateValue(new Date()));
  }, [order?.id]);

  /**
   * F4 (RF-CAT-16, CA-F4-05): el código entra como `q` al lookup E-4 existente
   * (el backend ya resuelve `barcode`) y la línea queda ubicada y enfocada sin
   * búsqueda manual. La etiqueta del hallazgo se muestra para verificación.
   */
  async function handleBarcodeLocate() {
    setIsLocatingBarcode(true);
    try {
      const result = await resolveBarcodeToCatalogItem(barcodeQuery);
      if (result.status === 'empty') {
        setLocatedLineId(null);
        setBarcodeNotice('Escribe o escanea un código para ubicar su línea.');
        return;
      }
      if (result.status === 'not-found') {
        setLocatedLineId(null);
        setBarcodeNotice('Ningún producto del catálogo usa ese código.');
        return;
      }
      const hitLabel = result.hit.sublabel
        ? `${result.hit.sublabel} · ${result.hit.label}`
        : result.hit.label;
      const line = lines.find((entry) => entry.itemId === result.hit.itemId);
      if (!line) {
        setLocatedLineId(null);
        setBarcodeNotice(`Ese código es de ${hitLabel}, que no tiene línea en esta orden.`);
        return;
      }
      setLocatedLineId(line.purchaseOrderLineId);
      setBarcodeNotice(`Ubicado: ${hitLabel}.`);
      const quantityInput = document.getElementById(
        `goods-receipt-qty-${line.purchaseOrderLineId}`,
      );
      quantityInput?.focus();
      try {
        quantityInput?.scrollIntoView({ block: 'center' });
      } catch {
        // jsdom
      }
    } catch (locateError) {
      setLocatedLineId(null);
      setBarcodeNotice(
        locateError instanceof Error ? locateError.message : 'No fue posible ubicar el código.',
      );
    } finally {
      setIsLocatingBarcode(false);
    }
  }

  async function handleSubmit() {
    const receivedAtDate = toDateFromLocalDateValue(receivedAt);
    if (!receivedAtDate) {
      return;
    }

    const submittedSignature = orderSignatureRef.current;
    const saved = await onSubmit({
      destinationLocationId,
      // Fecha y orden de las líneas forman parte de los datos: un reintento debe ser idéntico.
      receivedAt: receivedAtDate.toISOString(),
      notes: notes.trim() || null,
      lines: [...activeLines]
        .sort((a, b) => a.purchaseOrderLineId.localeCompare(b.purchaseOrderLineId))
        .map((line) => {
          const received = typedCents(line.quantityReceived) / 100;
          const shortage = typedCents(line.quantityShortage) / 100;
          const damaged = typedCents(line.quantityDamaged) / 100;
          return {
            purchaseOrderLineId: line.purchaseOrderLineId,
            itemId: line.itemId,
            quantityReceived: received,
            ...(shortage > 0 ? { quantityShortage: shortage } : {}),
            ...(damaged > 0 ? { quantityDamaged: damaged } : {}),
            // Lote y seriales son de lo que entra: sin recibido no hay nada que identificar.
            lotNumber: received > 0 ? line.lotNumber.trim() || null : null,
            serialNumbers:
              received > 0
                ? line.serialNumbers
                    .split(',')
                    .map((value) => value.trim())
                    .filter(Boolean)
                : [],
          };
        }),
    });
    // Guardada y sin datos nuevos de la orden: se vacía para no registrar lo mismo dos veces.
    if (saved && orderSignatureRef.current === submittedSignature) {
      setLines((current) =>
        current.map((line) => ({
          ...line,
          quantityReceived: '',
          lotNumber: '',
          serialNumbers: '',
          reportsIssue: false,
          quantityShortage: '',
          quantityDamaged: '',
        })),
      );
    }
  }

  if (!order && orders.length === 0) {
    return (
      <EmptyState
        variant="block"
        title="Sin orden para recibir"
        message="Genera una orden de compra o selecciona una reciente para registrar la recepción."
      />
    );
  }

  if (!order && orders.length > 0) {
    return (
      <div className="space-y-3">
        <Select
          id="goods-receipt-order-picker-empty"
          label="Orden de compra"
          value=""
          onChange={(event) => onSelectOrder?.(event.target.value)}
          options={[{ value: '', label: 'Selecciona una orden' }, ...orderOptions]}
        />
        <EmptyState
          variant="block"
          title="Selecciona una orden"
          message="Elige la orden de compra que vas a recibir."
        />
      </div>
    );
  }

  if (!order) {
    return null;
  }

  const body = (
    <div className="space-y-4">
      {orders.length > 1 ? (
        <Select
          id="goods-receipt-order-picker"
          label="Orden de compra"
          value={order.id}
          onChange={(event) => onSelectOrder?.(event.target.value)}
          options={orderOptions}
        />
      ) : null}
      <Card variant="soft" density="compact">
        <CardContent className="@container">
          <DescriptionList>
            <DescriptionItem label="Orden">{order.orderNumber}</DescriptionItem>
            <DescriptionItem label="Estado">
              {getPurchaseOrderStatusLabel(order.status)}
            </DescriptionItem>
            <DescriptionItem label="Entrega esperada">
              {formatInventoryDateOnly(
                coalesceInventoryDate(
                  order.expectedDeliveryDate,
                  orders.find((entry) => entry.id === order.id)?.expectedDeliveryDate,
                  fallbackExpectedDeliveryDate,
                ),
              )}
            </DescriptionItem>
            {receiptForOrder ? (
              <DescriptionItem label="Fecha de recepción">
                {formatInventoryDate(receiptForOrder.receipt.receivedAt)}
              </DescriptionItem>
            ) : null}
          </DescriptionList>
        </CardContent>
      </Card>

      {receiptForOrder ? (
        <Alert variant="success">
          <AlertTitle>{`Recepción ${receiptForOrder.receipt.receiptNumber} registrada`}</AlertTitle>
          <AlertDescription>{`${
            receiptForOrder.movement
              ? `Se creó el movimiento ${receiptForOrder.movement.movementNumber} con ${receiptForOrder.lines.length} líneas.`
              : 'No entró mercancía a existencias; la novedad quedó registrada.'
          } Fecha de recepción: ${formatInventoryDateTime(receiptForOrder.receipt.receivedAt)}.`}</AlertDescription>
        </Alert>
      ) : null}
      {receiptForOrder && error ? (
        <Alert variant="warning">
          <AlertTitle>La recepción quedó guardada</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {loadError ? (
        <Alert variant="error">
          <AlertTitle>No fue posible cargar la orden</AlertTitle>
          <AlertDescription>{loadError}</AlertDescription>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="mt-2"
            onClick={() => onSelectOrder?.(order.id)}
          >
            Reintentar
          </Button>
        </Alert>
      ) : !RECEIPT_ORDER_STATUSES.includes(order.status) ? (
        <EmptyState
          variant="block"
          title="Esta orden no admite recepciones"
          message={`Su estado es «${getPurchaseOrderStatusLabel(order.status)}».`}
        />
      ) : !hasPendingLines ? (
        <EmptyState
          variant="block"
          title="Orden completamente recibida"
          message="No quedan cantidades pendientes por registrar en esta orden de compra."
        />
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <InventoryLocationPicker
              id="goods-receipt-destination"
              label="Ubicación destino"
              value={destinationLocationId || null}
              selectedLabel={destinationLocationLabel}
              onChange={(nextId, item) => {
                setDestinationLocationId(nextId ?? '');
                setDestinationLocationLabel(item ? item.label : null);
              }}
            />
            <DatePicker
              id="goods-receipt-received-at"
              label="Fecha de recepción"
              placeholder="Seleccionar fecha"
              requiredIndicator
              helperText="Fecha en que llegó la mercancía. No modifica la entrega esperada de la orden."
              value={toDateFromLocalDateValue(receivedAt)}
              onChange={(date) => setReceivedAt(toLocalDateValue(date))}
              disabled={isSubmitting}
            />
          </div>

          <Textarea
            label="Notas"
            rows={3}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />

          <div className="space-y-3">
            <Card variant="soft" density="compact">
              <CardContent>
                <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
                  <Input
                    label="Código de barras"
                    value={barcodeQuery}
                    onChange={(event) => setBarcodeQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void handleBarcodeLocate();
                      }
                    }}
                    helperText="Escanea o escribe el código para ubicar su línea sin buscar a mano."
                    disabled={isSubmitting}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    loading={isLocatingBarcode}
                    disabled={isSubmitting}
                    onClick={() => void handleBarcodeLocate()}
                  >
                    Ubicar línea
                  </Button>
                </div>
                {barcodeNotice ? (
                  <p
                    role="status"
                    className="mt-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
                  >
                    {barcodeNotice}
                  </p>
                ) : null}
              </CardContent>
            </Card>
            {lines.map((line) => {
              const equivalence = resolveLineEquivalence(
                items,
                line.itemId,
                Number(line.quantityReceived) || 0,
              );
              const isLocated = locatedLineId === line.purchaseOrderLineId;
              const serialTracked = isSerialTrackedItem(
                items.find((entry) => entry.id === line.itemId),
              );
              const expectedSerials = resolveExpectedSerialCount(
                items,
                line.itemId,
                Number(line.quantityReceived) || 0,
              );
              const filledSerials = countSerials(line.serialNumbers);
              const serialsMismatch = expectedSerials !== null && filledSerials !== expectedSerials;
              const reported = reportedBefore(
                orderLines.find((entry) => entry.id === line.purchaseOrderLineId),
              );

              return (
                <Card
                  key={line.purchaseOrderLineId}
                  variant={isLocated ? 'active' : 'default'}
                  density="compact"
                >
                  <CardContent className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                    <div className="space-y-1 text-sm xl:col-span-2">
                      <p className="text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        Línea de orden
                      </p>
                      <p className="font-medium text-iwana-primary dark:text-white/90">
                        {resolveItemLabel(items, line.itemId)}
                      </p>
                      <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        Pendiente:{' '}
                        {formatInventoryQuantity(pendingByLineId.get(line.purchaseOrderLineId))}
                      </p>
                      {reported ? (
                        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {reported}
                        </p>
                      ) : null}
                      {equivalence ? (
                        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          Equivalencia: {equivalence} en unidad base.
                        </p>
                      ) : null}
                    </div>
                    <Input
                      label="Cantidad a recibir"
                      id={`goods-receipt-qty-${line.purchaseOrderLineId}`}
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.quantityReceived}
                      error={
                        isUnreadableQuantity(line.quantityReceived)
                          ? UNREADABLE_QUANTITY_MESSAGE
                          : exceedsPending(line)
                            ? 'La suma de lo recibido, lo faltante y lo dañado no puede superar lo pendiente.'
                            : undefined
                      }
                      onChange={(event) =>
                        updateLine(line.purchaseOrderLineId, {
                          quantityReceived: event.target.value,
                        })
                      }
                    />
                    <Input
                      label="Lote"
                      value={line.lotNumber}
                      onChange={(event) =>
                        updateLine(line.purchaseOrderLineId, { lotNumber: event.target.value })
                      }
                      helperText="Opcional: si se deja vacío se genera uno automático."
                    />
                    {serialTracked ? (
                      <Input
                        label="Seriales"
                        value={line.serialNumbers}
                        onChange={(event) =>
                          updateLine(line.purchaseOrderLineId, {
                            serialNumbers: event.target.value,
                          })
                        }
                        helperText="Un serial por cada unidad base. Separa varios por coma."
                        error={
                          serialsMismatch && expectedSerials !== null
                            ? `Se esperaban ${expectedSerials} seriales; hay ${filledSerials}.`
                            : undefined
                        }
                        className="xl:col-span-2"
                      />
                    ) : null}
                    <div className="space-y-2 md:col-span-2 xl:col-span-4">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          updateLine(line.purchaseOrderLineId, {
                            reportsIssue: !line.reportsIssue,
                            quantityShortage: '',
                            quantityDamaged: '',
                          })
                        }
                      >
                        {line.reportsIssue ? 'Quitar novedad' : 'Reportar novedad'}
                      </Button>
                      {line.reportsIssue ? (
                        <>
                          <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            Lo faltante y lo dañado no entra a existencias y sigue pendiente de
                            entrega.
                          </p>
                          <div className="grid gap-3 md:grid-cols-2">
                            {(
                              [
                                ['quantityShortage', 'Cantidad faltante'],
                                ['quantityDamaged', 'Cantidad dañada'],
                              ] as const
                            ).map(([field, label]) => (
                              <Input
                                key={field}
                                label={label}
                                type="number"
                                min="0"
                                step="0.01"
                                value={line[field]}
                                error={
                                  isUnreadableQuantity(line[field])
                                    ? UNREADABLE_QUANTITY_MESSAGE
                                    : undefined
                                }
                                onChange={(event) =>
                                  updateLine(line.purchaseOrderLineId, {
                                    [field]: event.target.value,
                                  })
                                }
                              />
                            ))}
                          </div>
                        </>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {error && !receiptForOrder ? (
            <Alert variant="error">
              <AlertTitle>No fue posible registrar la recepción</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          {activeLines.length === 0 && !hasInvalidQuantity ? (
            <p role="status" className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
              Indica la cantidad de al menos una línea para registrar la recepción.
            </p>
          ) : null}

          <PurchaseSummaryFooter
            // En móvil, fijo tapaba los datos de la orden que se está recibiendo.
            className="max-md:static"
            title="Resumen previo al registro"
            summary={summaryLabel}
            primaryLabel="Registrar recepción"
            primaryLoadingLabel="Registrando recepción..."
            loading={isSubmitting}
            disabled={
              !destinationLocationId ||
              !toDateFromLocalDateValue(receivedAt) ||
              activeLines.length === 0 ||
              hasInvalidQuantity ||
              hasExcess ||
              hasSerialMismatch
            }
            onPrimaryClick={() => void handleSubmit()}
          />
        </>
      )}
    </div>
  );

  if (variant === 'embedded') {
    return body;
  }

  return (
    <Panel
      title={`Recibir ${order.orderNumber}`}
      description="Las líneas pendientes se cargan automáticamente desde la orden de compra."
    >
      {body}
    </Panel>
  );
}
