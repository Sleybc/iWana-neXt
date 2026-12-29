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
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  Textarea,
  useMarkTouched,
} from '@iwana/ui';
import { PurchaseOrderStatus, PurchaseRequestLineStatus } from '@iwana/shared';
import type {
  CreatePurchaseOrderDto,
  InventoryItemRecord,
  PurchaseOrderRecord,
  PurchaseRequestDetailRecord,
  PurchaseRequestRecord,
} from '@/lib/api-client';
import { purchasingApi } from '@/lib/api-client';
import { triggerBlobDownload } from '@/lib/blob-download';
import { InventoryItemPicker } from './InventoryItemPicker';
import { SupplierPicker } from './SupplierPicker';
import {
  toDateFromLocalDateValue,
  toLocalDateValue,
  toLocalDateValueFromApi,
} from './inventory-date';
import {
  formatInventoryCurrency,
  formatInventoryDateOnly,
  getPurchaseRequestStatusLabel,
} from './inventory-labels';
import {
  buildOrdersFromAwards,
  canGenerateOrdersFromAwards,
  hasMissingUnitCosts,
  previewsToCreateOrderDto,
  type AwardOrderPreview,
} from './purchase-orders-from-awards';
import { parseTypedNumber, typedNumberError } from './decimal-cents';
import { isUnorderedLine, remainingToOrder } from './purchase-workbench';

interface PurchaseOrderDrawerProps {
  open: boolean;
  request: PurchaseRequestRecord | null;
  detail?: PurchaseRequestDetailRecord | null;
  items: InventoryItemRecord[];
  supplierLabels?: Record<string, string>;
  latestOrder: PurchaseOrderRecord | null;
  createError: string | null;
  isSubmittingOrder: boolean;
  onClose: () => void;
  /** Devuelve las órdenes creadas: habilita la descarga inmediata del PDF (Fase 31). */
  onCreateOrder: (payload: CreatePurchaseOrderDto) => Promise<PurchaseOrderRecord[]>;
  onOrderCreated?: () => void;
}

interface PurchaseOrderLineDraft {
  id: string;
  /** Línea de la solicitud de la que salió, si se precargó. */
  requestLineId?: string;
  itemId: string;
  itemLabel: string | null;
  quantity: string;
  unitCost: string;
}

let orderLineSequence = 0;

function createOrderLine(): PurchaseOrderLineDraft {
  orderLineSequence += 1;
  return {
    id: `order-line-${orderLineSequence}`,
    itemId: '',
    itemLabel: null,
    quantity: '1',
    unitCost: '0',
  };
}

function buildLineLabels(
  detail: PurchaseRequestDetailRecord,
  items: InventoryItemRecord[],
): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const line of detail.lines) {
    if (line.freeTextDescription?.trim()) {
      labels[line.id] = line.freeTextDescription.trim();
      continue;
    }
    if (line.inventoryItemId) {
      const item = items.find((entry) => entry.id === line.inventoryItemId);
      if (item) {
        labels[line.id] = `${item.sku} — ${item.name}`;
        continue;
      }
    }
    labels[line.id] = 'Línea adjudicada';
  }
  return labels;
}

/**
 * La línea de la solicitud que atiende cada línea de la orden: la propia si conserva el producto;
 * si no, otra libre del mismo producto. Sin ella, la línea no es de la solicitud.
 */
function resolveRequestLineIds(
  lines: PurchaseOrderLineDraft[],
  detail: PurchaseRequestDetailRecord | null,
): (string | undefined)[] {
  const requestLines = (detail?.lines ?? []).filter(
    (line) =>
      line.lineStatus !== PurchaseRequestLineStatus.CANCELLED &&
      line.lineStatus !== PurchaseRequestLineStatus.REJECTED,
  );
  const own = lines.map((draft) =>
    requestLines.find(
      (line) => line.id === draft.requestLineId && line.inventoryItemId === draft.itemId,
    ),
  );
  const used = new Set(own.map((line) => line?.id));
  return lines.map((draft, index) => {
    if (own[index]) return own[index].id;
    const free = requestLines.filter(
      (line) => line.inventoryItemId === draft.itemId && !used.has(line.id),
    );
    const match = free.find(isUnorderedLine) ?? free[0];
    if (match) used.add(match.id);
    return match?.id;
  });
}

/** Dentro del `Dialog`: agregar una línea cambia el borrador sin despachar `input`, así que marca la capa (§3.16, req. 5). */
function AddOrderLineButton({ onAdd }: { onAdd: () => void }) {
  const markTouched = useMarkTouched();
  return (
    <Button
      type="button"
      variant="secondary"
      className="mr-auto"
      onClick={() => {
        markTouched();
        onAdd();
      }}
    >
      Agregar línea
    </Button>
  );
}

export function PurchaseOrderDrawer({
  open,
  request,
  detail = null,
  items,
  supplierLabels,
  latestOrder,
  createError,
  isSubmittingOrder,
  onClose,
  onCreateOrder,
  onOrderCreated,
}: PurchaseOrderDrawerProps) {
  const [partyRefId, setPartyRefId] = useState('');
  const [partyDisplayName, setPartyDisplayName] = useState<string | null>(null);
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<PurchaseOrderLineDraft[]>([createOrderLine()]);
  const [showOrderSuccess, setShowOrderSuccess] = useState(false);
  // El padre suelta `isSubmittingOrder` antes de terminar de recargar: se bloquea hasta el final.
  const [isSaving, setIsSaving] = useState(false);
  // Se guarda lo escrito: convertirlo en cada tecla leería «1.000» como 1.
  const [unitCostTexts, setUnitCostTexts] = useState<Record<string, string>>({});
  const unitCostOverrides = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(unitCostTexts).map(([key, text]) => [key, parseTypedNumber(text) || 0]),
      ),
    [unitCostTexts],
  );
  const [createdOrderCount, setCreatedOrderCount] = useState(0);
  const [createdOrderIds, setCreatedOrderIds] = useState<string[]>([]);
  // Estado devuelto por el servidor: fuera de la adjudicación la orden nace sin aprobar.
  const [createdPending, setCreatedPending] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [pdfDownloadError, setPdfDownloadError] = useState<string | null>(null);
  /**
   * Foto del preview emitido (DEF-AWD-002): tras generar el batch el refetch
   * deja las líneas en ORDERED y el preview filtrado quedaría vacío, lo que
   * cambiaría el título del diálogo y ocultaría el resumen de lo emitido. Se
   * congela lo enviado para la vista de éxito; al reabrir se recalcula.
   */
  const [committedPreviews, setCommittedPreviews] = useState<AwardOrderPreview[] | null>(null);

  const batchMode = Boolean(
    detail && (committedPreviews !== null || canGenerateOrdersFromAwards(detail)),
  );

  const previews: AwardOrderPreview[] = useMemo(() => {
    if (!detail) {
      return [];
    }
    if (committedPreviews) {
      return committedPreviews;
    }
    if (!batchMode) {
      return [];
    }
    return buildOrdersFromAwards(detail, {
      ...(supplierLabels ? { supplierLabels } : {}),
      lineLabels: buildLineLabels(detail, items),
      unitCostOverrides,
    });
  }, [batchMode, committedPreviews, detail, items, supplierLabels, unitCostOverrides]);

  // La orden manual parte de lo que la solicitud aún no tiene ordenado.
  const seeded = useRef(false);
  useEffect(() => {
    if (!open) {
      seeded.current = false;
      return;
    }
    if (seeded.current || !detail || detail.request.id !== request?.id) return;
    seeded.current = true;
    const pending = detail.lines.filter(isUnorderedLine).map((line) => ({
      ...createOrderLine(),
      requestLineId: line.id,
      itemId: line.inventoryItemId!,
      quantity: String(remainingToOrder(line)),
    }));
    if (pending.length > 0) setLines(pending);
  }, [open, detail, request?.id]);

  function resolveItemLabel(line: PurchaseOrderLineDraft): string | null {
    if (line.itemLabel) return line.itemLabel;
    const item = items.find((entry) => entry.id === line.itemId);
    return item ? `${item.sku} · ${item.name}` : null;
  }

  const orderJustCreated = showOrderSuccess && Boolean(request);
  const hasUnreadableNumbers = batchMode
    ? Object.values(unitCostTexts).some(typedNumberError)
    : lines.some((line) => typedNumberError(line.quantity) || typedNumberError(line.unitCost));

  useEffect(() => {
    if (!open) {
      setPartyRefId('');
      setPartyDisplayName(null);
      setExpectedDeliveryDate('');
      setNotes('');
      setLines([createOrderLine()]);
      setShowOrderSuccess(false);
      setUnitCostTexts({});
      setCreatedOrderCount(0);
      setCreatedOrderIds([]);
      setCreatedPending(false);
      setIsDownloadingPdf(false);
      setPdfDownloadError(null);
      setCommittedPreviews(null);
      return;
    }

    // Solo precargar al abrir / si el campo sigue vacío (no pisar selección del usuario).
    setExpectedDeliveryDate((current) => current || toLocalDateValueFromApi(request?.neededByDate));
  }, [open, request?.neededByDate]);

  function resolveExpectedDeliveryDateForSubmit(): string | null {
    return expectedDeliveryDate.trim() || toLocalDateValueFromApi(request?.neededByDate) || null;
  }

  async function handleCreateBatchOrders() {
    if (!request || previews.length === 0) {
      return;
    }

    const deliveryDate = resolveExpectedDeliveryDateForSubmit();
    if (!deliveryDate) {
      return;
    }

    setIsSaving(true);
    try {
      const created =
        (await onCreateOrder(
          previewsToCreateOrderDto(request.id, previews, {
            expectedDeliveryDate: deliveryDate,
            notes: notes.trim() || null,
          }),
        )) ?? [];
      setCreatedOrderCount(created.length > 0 ? created.length : previews.length);
      setCreatedOrderIds(created.map((order) => order.id));
      setCreatedPending(
        created.some((order) => order.status === PurchaseOrderStatus.PENDING_APPROVAL),
      );
      setCommittedPreviews(previews);
      setShowOrderSuccess(true);
    } catch {
      // El padre deja createError; no cerrar ni navegar (CA-22-01).
    } finally {
      setIsSaving(false);
    }
  }

  async function handleCreateOrder() {
    if (!request) {
      return;
    }

    const deliveryDate = resolveExpectedDeliveryDateForSubmit();
    if (!deliveryDate || !partyRefId) {
      return;
    }

    const written = lines.filter((line) => line.itemId);
    const requestLineIds = resolveRequestLineIds(written, detail);

    setIsSaving(true);
    try {
      const created =
        (await onCreateOrder({
          purchaseRequestId: request.id,
          partyRefId,
          expectedDeliveryDate: deliveryDate,
          notes: notes.trim() || null,
          status: PurchaseOrderStatus.APPROVED,
          lines: written.map((line, index) => {
            const purchaseRequestLineId = requestLineIds[index];
            return {
              itemId: line.itemId,
              ...(purchaseRequestLineId ? { purchaseRequestLineId } : {}),
              quantity: parseTypedNumber(line.quantity),
              unitCost: parseTypedNumber(line.unitCost),
            };
          }),
        })) ?? [];
      setCreatedOrderCount(created.length > 0 ? created.length : 1);
      setCreatedOrderIds(created.map((order) => order.id));
      setCreatedPending(
        created.some((order) => order.status === PurchaseOrderStatus.PENDING_APPROVAL),
      );
      setShowOrderSuccess(true);
    } catch {
      // El padre deja createError; no cerrar ni navegar (CA-22-01).
    } finally {
      setIsSaving(false);
    }
  }

  /** PDF de lo recién generado: orden única directa; ZIP por solicitud si fueron varias. */
  async function handleDownloadCreatedOrdersPdf() {
    if (!request || createdOrderIds.length === 0) {
      return;
    }
    setIsDownloadingPdf(true);
    setPdfDownloadError(null);
    try {
      const [singleOrderId] = createdOrderIds;
      const { blob, filename } =
        singleOrderId !== undefined && createdOrderIds.length === 1
          ? await purchasingApi.downloadPurchaseOrderPdf(singleOrderId)
          : await purchasingApi.downloadRequestOrdersZip(request.id);
      triggerBlobDownload(blob, filename);
    } catch {
      setPdfDownloadError(
        'No fue posible descargar el PDF. Inténtalo de nuevo desde la pestaña Órdenes.',
      );
    } finally {
      setIsDownloadingPdf(false);
    }
  }

  function handleContinueAfterSuccess() {
    onOrderCreated?.();
    onClose();
  }

  const batchBlocked = hasMissingUnitCosts(previews) || hasUnreadableNumbers;

  // Con la orden generada no queda nada que reenviar: otra orden se abre de nuevo.
  const footer = orderJustCreated ? null : batchMode ? (
    <Button
      type="button"
      loading={isSubmittingOrder || isSaving}
      disabled={previews.length === 0 || batchBlocked || !resolveExpectedDeliveryDateForSubmit()}
      onClick={() => void handleCreateBatchOrders()}
    >
      Generar {previews.length} {previews.length === 1 ? 'orden' : 'órdenes'}
    </Button>
  ) : (
    <>
      <AddOrderLineButton onAdd={() => setLines((current) => [...current, createOrderLine()])} />
      <Button
        type="button"
        loading={isSubmittingOrder || isSaving}
        disabled={
          !partyRefId ||
          lines.every((line) => !line.itemId) ||
          hasUnreadableNumbers ||
          !resolveExpectedDeliveryDateForSubmit()
        }
        onClick={() => void handleCreateOrder()}
      >
        Generar orden de compra
      </Button>
    </>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="lg" busy={isSubmittingOrder}>
        <DialogHeader>
          <DialogTitle>
            {batchMode ? 'Órdenes de compra desde adjudicación' : 'Orden de compra'}
          </DialogTitle>
        </DialogHeader>

        {!request ? null : (
          <DialogBody className="space-y-4">
            <Card variant="soft" density="compact">
              <CardContent className="@container">
                <DescriptionList>
                  <DescriptionItem label="Solicitud" secondary={request.title}>
                    {request.requestNumber}
                  </DescriptionItem>
                  <DescriptionItem label="Estado solicitud">
                    {getPurchaseRequestStatusLabel(request.status)}
                  </DescriptionItem>
                  <DescriptionItem label="Fecha requerida">
                    {formatInventoryDateOnly(request.neededByDate)}
                  </DescriptionItem>
                </DescriptionList>
              </CardContent>
            </Card>

            {orderJustCreated ? (
              <>
                <Alert
                  variant="success"
                  action={
                    <span className="flex flex-wrap gap-2">
                      {createdOrderIds.length > 0 ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          loading={isDownloadingPdf}
                          onClick={() => void handleDownloadCreatedOrdersPdf()}
                        >
                          {createdOrderIds.length > 1 ? 'Descargar todos (ZIP)' : 'Descargar PDF'}
                        </Button>
                      ) : null}
                      {createdPending ? null : (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={handleContinueAfterSuccess}
                        >
                          Ir a recepciones
                        </Button>
                      )}
                    </span>
                  }
                >
                  <AlertTitle>
                    {createdOrderCount > 1
                      ? `${createdOrderCount} órdenes de compra generadas`
                      : latestOrder
                        ? `Orden de compra ${latestOrder.orderNumber} generada`
                        : 'Orden de compra generada'}
                  </AlertTitle>
                  <AlertDescription>
                    {createdPending
                      ? 'Quedó pendiente de aprobación: otra persona debe aprobarla antes de recibir mercancía.'
                      : 'Descarga el PDF para enviarlo al proveedor y continúa a Recepciones para registrar la mercancía.'}
                  </AlertDescription>
                </Alert>
                {pdfDownloadError ? (
                  <Alert variant="error">
                    <AlertTitle>No se pudo descargar el PDF</AlertTitle>
                    <AlertDescription>{pdfDownloadError}</AlertDescription>
                  </Alert>
                ) : null}
              </>
            ) : batchMode ? (
              <>
                <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  Se generarán {previews.length} {previews.length === 1 ? 'orden' : 'órdenes'} (una
                  por proveedor adjudicado) en una sola operación.
                </p>

                <div className="grid gap-4 md:grid-cols-2">
                  <DatePicker
                    id="purchase-order-expected-delivery-batch"
                    label="Entrega esperada"
                    placeholder="Seleccionar fecha"
                    requiredIndicator
                    value={toDateFromLocalDateValue(expectedDeliveryDate)}
                    onChange={(date) => setExpectedDeliveryDate(toLocalDateValue(date))}
                    disabled={isSubmittingOrder}
                  />
                  <Textarea
                    label="Notas (aplican a todas las órdenes)"
                    rows={2}
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    containerClassName="md:col-span-2"
                  />
                </div>

                {previews.length === 0 ? (
                  <EmptyState
                    variant="block"
                    title="Sin líneas convertibles"
                    message="Las adjudicaciones necesitan ítem de inventario asociado para generar órdenes."
                  />
                ) : (
                  <div className="space-y-3">
                    {previews.map((preview) => (
                      <Card key={preview.partyRefId} density="compact">
                        <CardContent>
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="font-medium text-iwana-primary dark:text-white/90">
                                {preview.partyLabel}
                              </p>
                              <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                {preview.lines.length} línea{preview.lines.length === 1 ? '' : 's'}
                              </p>
                            </div>
                            <p className="text-sm font-medium tabular-nums text-iwana-primary dark:text-white/90">
                              {formatInventoryCurrency(preview.subtotal)}
                            </p>
                          </div>
                          <ul className="mt-3 space-y-2">
                            {preview.lines.map((line) => {
                              const overrideKey = `${preview.partyRefId}:${line.purchaseRequestLineId}`;
                              return (
                                <li key={overrideKey}>
                                  <Card variant="soft" density="compact">
                                    <CardContent className="grid gap-2 md:grid-cols-[1fr_8rem]">
                                      <div className="text-sm">
                                        <p className="font-medium text-iwana-primary dark:text-white/90">
                                          {line.label}
                                        </p>
                                        <p className="text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                          Cantidad {line.quantity}
                                          {line.unitCostSource === 'missing'
                                            ? ' · Indica el costo unitario'
                                            : null}
                                        </p>
                                      </div>
                                      <Input
                                        label="Costo unitario"
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        // El costo adjudicado o cotizado lo fija el servidor.
                                        readOnly={
                                          line.unitCostSource === 'award' ||
                                          line.unitCostSource === 'quote'
                                        }
                                        value={
                                          unitCostTexts[overrideKey] ?? String(line.unitCost || '')
                                        }
                                        error={typedNumberError(unitCostTexts[overrideKey] ?? '')}
                                        onChange={(event) => {
                                          const { value } = event.target;
                                          setUnitCostTexts((current) => ({
                                            ...current,
                                            [overrideKey]: value,
                                          }));
                                        }}
                                      />
                                    </CardContent>
                                  </Card>
                                </li>
                              );
                            })}
                          </ul>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}

                {createError ? (
                  <Alert variant="error">
                    <AlertTitle>No fue posible crear las órdenes de compra</AlertTitle>
                    <AlertDescription>{createError}</AlertDescription>
                  </Alert>
                ) : null}
              </>
            ) : (
              <>
                {detail && detail.awards.length === 0 ? (
                  <Alert variant="info">
                    <AlertTitle>Sin adjudicaciones</AlertTitle>
                    <AlertDescription>
                      Adjudica líneas en la pestaña Adjudicación para generar órdenes por proveedor.
                      También puedes crear una orden manual.
                    </AlertDescription>
                  </Alert>
                ) : null}

                <div className="grid gap-4 md:grid-cols-2">
                  <SupplierPicker
                    label="Proveedor"
                    allowedRestrictedIds={
                      detail?.awards.map((award) => award.awardedPartyRefId) ?? []
                    }
                    value={partyRefId || null}
                    selectedLabel={partyDisplayName}
                    onChange={(nextPartyRefId, displayName) => {
                      setPartyRefId(nextPartyRefId ?? '');
                      setPartyDisplayName(displayName);
                    }}
                  />
                  <DatePicker
                    id="purchase-order-expected-delivery"
                    label="Entrega esperada"
                    placeholder="Seleccionar fecha"
                    requiredIndicator
                    value={toDateFromLocalDateValue(expectedDeliveryDate)}
                    onChange={(date) => setExpectedDeliveryDate(toLocalDateValue(date))}
                    disabled={isSubmittingOrder}
                  />
                  <Textarea
                    label="Notas"
                    rows={3}
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    containerClassName="md:col-span-2"
                  />
                </div>

                <div className="space-y-3">
                  {lines.map((line) => (
                    <Card key={line.id} density="compact">
                      <CardContent className="grid gap-3 md:grid-cols-3">
                        <InventoryItemPicker
                          id={`purchase-order-item-${line.id}`}
                          value={line.itemId || null}
                          selectedLabel={resolveItemLabel(line)}
                          onChange={(itemId, item) =>
                            setLines((current) =>
                              current.map((entry) =>
                                entry.id === line.id
                                  ? {
                                      ...entry,
                                      itemId: itemId ?? '',
                                      itemLabel: item?.label ?? null,
                                    }
                                  : entry,
                              ),
                            )
                          }
                        />
                        <Input
                          label="Cantidad"
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.quantity}
                          error={typedNumberError(line.quantity)}
                          onChange={(event) =>
                            setLines((current) =>
                              current.map((entry) =>
                                entry.id === line.id
                                  ? { ...entry, quantity: event.target.value }
                                  : entry,
                              ),
                            )
                          }
                        />
                        <Input
                          label="Costo unitario"
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.unitCost}
                          error={typedNumberError(line.unitCost)}
                          onChange={(event) =>
                            setLines((current) =>
                              current.map((entry) =>
                                entry.id === line.id
                                  ? { ...entry, unitCost: event.target.value }
                                  : entry,
                              ),
                            )
                          }
                        />
                      </CardContent>
                    </Card>
                  ))}
                </div>

                <Alert variant="warning">
                  <AlertTitle>La orden quedará pendiente de aprobación</AlertTitle>
                  <AlertDescription>
                    Sus productos no salen de una adjudicación: otra persona debe aprobarla antes de
                    recibir mercancía.
                  </AlertDescription>
                </Alert>

                {createError ? (
                  <Alert variant="error">
                    <AlertTitle>No fue posible crear la orden de compra</AlertTitle>
                    <AlertDescription>{createError}</AlertDescription>
                  </Alert>
                ) : null}
              </>
            )}
          </DialogBody>
        )}
        {request && footer ? <DialogFooter>{footer}</DialogFooter> : null}
      </DialogContent>
    </Dialog>
  );
}
