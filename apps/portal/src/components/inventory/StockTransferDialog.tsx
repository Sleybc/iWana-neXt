'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import {
  PLANNING_UNUSABLE_CONDITIONS,
  StockBalanceCondition,
  StockLocationType,
  STOCK_LOCATION_GROUP_BY_TYPE,
  roundToScale,
  UOM_BASE_QUANTITY_SCALE,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Disclosure,
  Input,
  Select,
  Textarea,
} from '@iwana/ui';
import type {
  InventoryItemRecord,
  StockBalanceRecord,
  StockLocationRecord,
  TransferStockDto,
} from '@/lib/api-client';
import {
  CUSTOMER_SITE_TRANSFER_BLOCKED_MESSAGE,
  STOCK_COMMITTED_NEXT_STEP_TEXT,
  formatInventoryQuantity,
  getStockBalanceConditionLabel,
} from './inventory-labels';
import { StockErrorMessage } from './StockErrorMessage';
import { isSerializedInventoryItem } from './stock-issue-line-utils';
import { isTransferSourceType } from './stock-existences';
import { getAvailableQtyFromBalance } from './stock-issue-balance-utils';
import { parseTypedNumber, typedNumberError } from './decimal-cents';
import { MobileUnitDeliveryNotice } from './mobile-units/MobileUnitDeliveryNotice';

const MOBILE_CUSTODY_TYPES = new Set<StockLocationType>([
  StockLocationType.MOBILE_TECHNICIAN,
  StockLocationType.MOBILE_CREW,
]);

interface StockTransferPreset {
  itemId?: string | undefined;
  sourceLocationId?: string | undefined;
  destinationLocationId?: string | undefined;
}

const DAMAGED_DELIVERY_REASON = 'El material dañado no se entrega a técnicos ni cuadrillas.';

const ONLY_CUSTOMER_SITE_REASON =
  'Este producto solo está en sitio del cliente y desde aquí no se traslada. Vuelve a bodega al registrar su devolución en Movimientos.';
const NO_SOURCE_REASON =
  'No hay material libre en bodegas, técnicos, reparación ni cuarentena: está reservado, en sitio del cliente, desechado o en consumo interno.';

/** Se recibe en bodegas y técnicos; reparación y cuarentena solo sirven de origen. */
const isTransferLocation = (location: StockLocationRecord) =>
  STOCK_LOCATION_GROUP_BY_TYPE[location.type] !== 'other';

interface StockTransferDialogProps {
  open: boolean;
  items: InventoryItemRecord[];
  locations: StockLocationRecord[];
  balances: StockBalanceRecord[];
  /** Mientras los saldos no llegan no se afirma que no haya origen. */
  balancesLoading?: boolean | undefined;
  userLabelById?: Map<string, string> | undefined;
  /** Valores de partida del punto de entrada (fila, «Trasladar de vuelta»). */
  preset?: StockTransferPreset | undefined;
  /** Con un buscador propio, el producto elegido llega por `preset.itemId`. */
  productField?: ReactNode;
  onDestinationChange?: ((locationId: string) => void) | undefined;
  isSubmitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (payload: TransferStockDto) => Promise<void>;
}

function SectionTitle({ children }: { children: string }) {
  return <p className="portal-eyebrow">{children}</p>;
}

/**
 * Se valida contra el saldo de la ubicación (existencia − reservado), no contra el disponible de
 * planeación: el material dañado o en reparación también se puede mover.
 */
function isTransferableBalance(balance: StockBalanceRecord): boolean {
  return getAvailableQtyFromBalance(balance) > 0;
}

/** Las cantidades tienen dos decimales: sin redondear, lotes de 0,7 y 0,1 no alcanzan para 0,8. */
const roundQuantity = (value: number) => roundToScale(value, UOM_BASE_QUANTITY_SCALE);

function formatLocationOptionLabel(
  location: StockLocationRecord,
  userLabelById?: Map<string, string>,
): string {
  const base = `${location.code} · ${location.name}`;
  if (!location.responsibleRefId) {
    return base;
  }

  const responsibleLabel = userLabelById?.get(location.responsibleRefId);
  return responsibleLabel ? `${base} · ${responsibleLabel}` : base;
}

export function StockTransferDialog({
  open,
  items,
  locations,
  balances,
  balancesLoading = false,
  userLabelById,
  preset,
  productField,
  onDestinationChange,
  isSubmitting,
  error,
  onClose,
  onSubmit,
}: StockTransferDialogProps) {
  const presetSourceId = preset?.sourceLocationId ?? '';
  const presetDestinationId = preset?.destinationLocationId ?? '';
  const [chosenItemId, setItemId] = useState('');
  const itemId = preset?.itemId ?? chosenItemId;
  const [selectedItemCache, setSelectedItemCache] = useState<InventoryItemRecord | null>(null);
  const [sourceLocationId, setSourceLocationId] = useState('');
  const [selectedSourceCache, setSelectedSourceCache] = useState<StockLocationRecord | null>(null);
  const [destinationLocationId, setDestinationLocationId] = useState('');
  const [selectedDestinationCache, setSelectedDestinationCache] =
    useState<StockLocationRecord | null>(null);
  const [chosenCondition, setChosenCondition] = useState<StockBalanceCondition | null>(null);
  const [destinationCleared, setDestinationCleared] = useState(false);
  const [quantity, setQuantity] = useState('1');
  const [serialNumber, setSerialNumber] = useState('');
  const [handoffReference, setHandoffReference] = useState('');
  const [handoffNotes, setHandoffNotes] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!open) {
      setItemId('');
      setSelectedItemCache(null);
      setSourceLocationId('');
      setSelectedSourceCache(null);
      setDestinationLocationId('');
      setSelectedDestinationCache(null);
      setChosenCondition(null);
      setDestinationCleared(false);
      setQuantity('1');
      setSerialNumber('');
      setHandoffReference('');
      setHandoffNotes('');
      setNotes('');
    }
  }, [open]);

  const transferableItemIds = useMemo(() => {
    const ids = new Set<string>();
    balances.filter(isTransferableBalance).forEach((balance) => ids.add(balance.itemId));
    return ids;
  }, [balances]);

  const transferableItems = useMemo(
    () => items.filter((item) => transferableItemIds.has(item.id)),
    [items, transferableItemIds],
  );

  const selectedItem = useMemo(() => {
    if (!itemId) {
      return null;
    }

    return (
      transferableItems.find((item) => item.id === itemId) ??
      items.find((item) => item.id === itemId) ??
      (selectedItemCache?.id === itemId ? selectedItemCache : null)
    );
  }, [itemId, items, selectedItemCache, transferableItems]);

  const productOptions = useMemo(() => {
    if (selectedItem && !transferableItems.some((item) => item.id === selectedItem.id)) {
      return [selectedItem, ...transferableItems];
    }
    return transferableItems;
  }, [selectedItem, transferableItems]);

  const requiresSerial = selectedItem ? isSerializedInventoryItem(selectedItem) : false;
  // Un consumible no lleva serial; sin detalle del producto el campo sigue disponible.
  const hidesSerial = Boolean(selectedItem) && !requiresSerial;
  const serial = hidesSerial ? '' : serialNumber.trim();

  const positiveBalances = useMemo(
    () =>
      balances.filter(
        (balance) => Boolean(itemId) && balance.itemId === itemId && isTransferableBalance(balance),
      ),
    [balances, itemId],
  );

  const sourceLocationOptions = useMemo(() => {
    const locationIds = new Set(positiveBalances.map((balance) => balance.locationId));
    const fromBalances = locations.filter(
      (location) =>
        isTransferSourceType(location.type) &&
        (locationIds.has(location.id) || location.id === presetSourceId),
    );
    if (
      selectedSourceCache &&
      selectedSourceCache.id === sourceLocationId &&
      !fromBalances.some((location) => location.id === selectedSourceCache.id)
    ) {
      return [selectedSourceCache, ...fromBalances];
    }
    return fromBalances;
  }, [locations, positiveBalances, presetSourceId, selectedSourceCache, sourceLocationId]);

  const sourceBalances = useMemo(
    () => positiveBalances.filter((balance) => balance.locationId === sourceLocationId),
    [positiveBalances, sourceLocationId],
  );

  // A un técnico o cuadrilla no se le entrega material dañado (lo rechaza el servidor).
  const destinationType = locations.find((location) => location.id === destinationLocationId)?.type;
  const deliversToCustody = destinationType ? MOBILE_CUSTODY_TYPES.has(destinationType) : false;
  const allConditions = [...new Set(sourceBalances.map((balance) => balance.condition))];
  const usableConditions = allConditions.filter(
    (value) => !PLANNING_UNUSABLE_CONDITIONS.includes(value),
  );
  const conditions =
    deliversToCustody && usableConditions.length > 0 ? usableConditions : allConditions;
  const condition =
    chosenCondition && conditions.includes(chosenCondition)
      ? chosenCondition
      : conditions.includes(StockBalanceCondition.NEW)
        ? StockBalanceCondition.NEW
        : (conditions[0] ?? StockBalanceCondition.NEW);
  const isDamaged = PLANNING_UNUSABLE_CONDITIONS.includes(condition);

  const destinationOptions = useMemo(() => {
    const fromLocations = locations.filter(
      (location) =>
        location.id !== sourceLocationId &&
        isTransferLocation(location) &&
        !(isDamaged && MOBILE_CUSTODY_TYPES.has(location.type)) &&
        (!MOBILE_CUSTODY_TYPES.has(location.type) || Boolean(location.responsibleRefId)),
    );
    if (
      selectedDestinationCache &&
      selectedDestinationCache.id === destinationLocationId &&
      !(isDamaged && MOBILE_CUSTODY_TYPES.has(selectedDestinationCache.type)) &&
      !fromLocations.some((location) => location.id === selectedDestinationCache.id)
    ) {
      return [selectedDestinationCache, ...fromLocations];
    }
    return fromLocations;
  }, [destinationLocationId, isDamaged, locations, selectedDestinationCache, sourceLocationId]);

  const mobileDestinationsWithoutResponsible = useMemo(
    () =>
      locations.filter(
        (location) => MOBILE_CUSTODY_TYPES.has(location.type) && !location.responsibleRefId,
      ),
    [locations],
  );

  // Suma todos los lotes: la API reparte el traslado entre ellos.
  const availableQuantity = roundQuantity(
    sourceBalances
      .filter((balance) => balance.condition === condition)
      .reduce((total, balance) => total + getAvailableQtyFromBalance(balance), 0),
  );
  const hasCommittedAtSource = balances.some(
    (balance) =>
      balance.itemId === itemId &&
      balance.locationId === sourceLocationId &&
      Number(balance.quantityReserved) > 0,
  );

  let noSourceReason: string | null = null;
  if (itemId && !balancesLoading && sourceLocationOptions.length === 0) {
    const held = balances.filter(
      (balance) => balance.itemId === itemId && Number(balance.quantityOnHand) > 0,
    );
    const onlyCustomerSite =
      held.length > 0 &&
      held.every(
        (balance) =>
          locations.find((location) => location.id === balance.locationId)?.type ===
          StockLocationType.CUSTOMER_SITE,
      );
    noSourceReason = onlyCustomerSite ? ONLY_CUSTOMER_SITE_REASON : NO_SOURCE_REASON;
  }

  const requestedQuantity = serial ? 1 : parseTypedNumber(quantity);
  const quantityError = serial ? undefined : typedNumberError(quantity);
  const selectedSource = useMemo(
    () =>
      locations.find((location) => location.id === sourceLocationId) ??
      (selectedSourceCache?.id === sourceLocationId ? selectedSourceCache : null),
    [locations, selectedSourceCache, sourceLocationId],
  );
  const selectedDestination = useMemo(
    () =>
      locations.find((location) => location.id === destinationLocationId) ??
      (selectedDestinationCache?.id === destinationLocationId ? selectedDestinationCache : null),
    [destinationLocationId, locations, selectedDestinationCache],
  );

  // La capacidad del destino se mide contra la existencia física: el material reservado
  // sigue ocupando espacio, así que aquí no se descuenta lo reservado.
  const destinationCurrentOnHand = useMemo(
    () =>
      balances
        .filter((balance) => balance.locationId === destinationLocationId)
        .reduce((total, balance) => total + Number.parseFloat(balance.quantityOnHand), 0),
    [balances, destinationLocationId],
  );

  const destinationRemainingCapacity = useMemo(() => {
    if (
      !selectedDestination ||
      !selectedDestination.maxCapacity ||
      !MOBILE_CUSTODY_TYPES.has(selectedDestination.type)
    ) {
      return null;
    }

    return roundQuantity(
      Number.parseFloat(selectedDestination.maxCapacity) - destinationCurrentOnHand,
    );
  }, [destinationCurrentOnHand, selectedDestination]);

  const exceedsAvailable = sourceLocationId ? requestedQuantity > availableQuantity : false;
  const exceedsDestinationCapacity =
    destinationRemainingCapacity != null && requestedQuantity > destinationRemainingCapacity;
  const missingSerial = requiresSerial && !serial;

  // Cambiar de producto u origen vuelve a los valores del punto de entrada.
  useEffect(() => {
    setSourceLocationId(presetSourceId);
    setSelectedSourceCache(null);
    setDestinationLocationId(presetDestinationId);
    setSelectedDestinationCache(null);
    setSerialNumber('');
  }, [itemId, presetDestinationId, presetSourceId]);

  useEffect(() => {
    setDestinationLocationId(presetDestinationId === sourceLocationId ? '' : presetDestinationId);
    setSelectedDestinationCache(null);
  }, [presetDestinationId, sourceLocationId]);

  // El destino que ya venía elegido deja de valer si solo queda material dañado.
  useEffect(() => {
    if (isDamaged && deliversToCustody) {
      setDestinationLocationId('');
      setSelectedDestinationCache(null);
      setDestinationCleared(true);
    }
  }, [deliversToCustody, isDamaged]);

  useEffect(() => {
    onDestinationChange?.(destinationLocationId);
  }, [destinationLocationId, onDestinationChange]);

  useEffect(() => {
    if (
      sourceLocationId &&
      !sourceLocationOptions.some((location) => location.id === sourceLocationId) &&
      selectedSourceCache?.id !== sourceLocationId
    ) {
      setSourceLocationId('');
      setSelectedSourceCache(null);
    }
  }, [selectedSourceCache?.id, sourceLocationId, sourceLocationOptions]);

  useEffect(() => {
    if (
      destinationLocationId &&
      !destinationOptions.some((location) => location.id === destinationLocationId) &&
      selectedDestinationCache?.id !== destinationLocationId
    ) {
      setDestinationLocationId('');
      setSelectedDestinationCache(null);
    }
  }, [destinationLocationId, destinationOptions, selectedDestinationCache?.id]);

  async function handleSubmit() {
    if (!itemId || !sourceLocationId || !destinationLocationId) {
      return;
    }

    await onSubmit({
      itemId,
      sourceLocationId,
      destinationLocationId,
      quantity: requestedQuantity,
      condition,
      serialNumber: serial || null,
      handoffReference: handoffReference.trim(),
      handoffNotes: handoffNotes.trim() || null,
      notes: notes.trim() || null,
    });
  }

  const submitDisabled =
    !itemId ||
    !sourceLocationId ||
    !destinationLocationId ||
    requestedQuantity <= 0 ||
    Boolean(quantityError) ||
    !handoffReference.trim() ||
    missingSerial ||
    exceedsAvailable ||
    exceedsDestinationCapacity ||
    destinationOptions.length === 0;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="lg" busy={isSubmitting}>
        <DialogHeader>
          <p className="portal-eyebrow">Existencias</p>
          <DialogTitle className="mt-1">Trasladar existencias</DialogTitle>
          <DialogDescription>
            Mueve productos entre bodegas y técnicos, o sácalos de reparación y cuarentena. Requiere
            acta de entrega y el movimiento queda en el historial.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-5">
          <section className="space-y-4">
            <SectionTitle>Qué trasladar</SectionTitle>
            <div className="grid gap-4 md:grid-cols-2">
              {productField ? (
                <div className="md:col-span-2">{productField}</div>
              ) : (
                <Select
                  label="Producto"
                  className="md:col-span-2"
                  value={itemId}
                  options={[
                    {
                      value: '',
                      label:
                        productOptions.length === 0
                          ? 'Sin productos disponibles para trasladar'
                          : 'Selecciona un producto',
                    },
                    ...productOptions.map((item) => ({
                      value: item.id,
                      label: `${item.sku} · ${item.name}`,
                    })),
                  ]}
                  onChange={(event) => {
                    const nextId = event.target.value;
                    setItemId(nextId);
                    const nextItem =
                      transferableItems.find((item) => item.id === nextId) ??
                      items.find((item) => item.id === nextId) ??
                      null;
                    setSelectedItemCache(nextItem);
                  }}
                  helperText="Solo se muestran productos con material disponible."
                />
              )}

              <Input
                label="Cantidad"
                min="0"
                step="0.01"
                type="number"
                value={quantity}
                error={quantityError}
                disabled={!itemId || requiresSerial || Boolean(serial)}
                onChange={(event) => setQuantity(event.target.value)}
                helperText={
                  requiresSerial || serial
                    ? 'Los equipos con serial se trasladan de uno en uno.'
                    : 'Usa decimales solo si la unidad de medida lo permite.'
                }
              />

              {hidesSerial ? null : (
                <Input
                  label="Serial"
                  value={serialNumber}
                  disabled={!itemId}
                  requiredIndicator={requiresSerial}
                  onChange={(event) => setSerialNumber(event.target.value)}
                  helperText={
                    requiresSerial
                      ? 'Obligatorio para equipos con serial.'
                      : 'Opcional. Si lo informas, se traslada una unidad.'
                  }
                  className="md:col-span-2"
                />
              )}
            </div>
          </section>

          <section className="space-y-4 border-t border-line-subtle pt-5">
            <SectionTitle>Ruta del traslado</SectionTitle>
            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-start">
              <Select
                label="Origen"
                value={sourceLocationId}
                disabled={!itemId || noSourceReason !== null}
                options={[
                  {
                    value: '',
                    label: noSourceReason
                      ? 'Sin origen para trasladar'
                      : itemId
                        ? 'Selecciona el origen'
                        : 'Primero selecciona un producto',
                  },
                  ...sourceLocationOptions.map((location) => ({
                    value: location.id,
                    label: formatLocationOptionLabel(location, userLabelById),
                  })),
                ]}
                onChange={(event) => {
                  const nextId = event.target.value;
                  setSourceLocationId(nextId);
                  setSelectedSourceCache(
                    sourceLocationOptions.find((location) => location.id === nextId) ??
                      locations.find((location) => location.id === nextId) ??
                      null,
                  );
                }}
                helperText="Ubicaciones con material libre."
              />

              {/* A la altura del campo (bajo el rótulo), aunque la ayuda ocupe dos líneas. */}
              <div
                className="hidden items-center justify-center md:mt-7 md:flex md:h-10 md:pointer-coarse:h-11"
                aria-hidden="true"
              >
                <ArrowRight className="h-5 w-5 text-iwana-neutral-700 dark:text-iwana-neutral-400" />
              </div>

              <Select
                label="Destino"
                value={destinationLocationId}
                disabled={!sourceLocationId}
                options={[
                  {
                    value: '',
                    label: sourceLocationId
                      ? 'Selecciona el destino'
                      : 'Primero selecciona el origen',
                  },
                  ...destinationOptions.map((location) => ({
                    value: location.id,
                    label: formatLocationOptionLabel(location, userLabelById),
                  })),
                ]}
                onChange={(event) => {
                  const nextId = event.target.value;
                  setDestinationLocationId(nextId);
                  setDestinationCleared(false);
                  setSelectedDestinationCache(
                    destinationOptions.find((location) => location.id === nextId) ??
                      locations.find((location) => location.id === nextId) ??
                      null,
                  );
                }}
                {...(destinationCleared && isDamaged && !destinationLocationId
                  ? { error: `Quitamos el destino. ${DAMAGED_DELIVERY_REASON}` }
                  : {})}
                helperText={
                  isDamaged
                    ? DAMAGED_DELIVERY_REASON
                    : 'Los técnicos aparecen si tienen bodega con persona a cargo.'
                }
              />
            </div>

            {destinationType === StockLocationType.MOBILE_TECHNICIAN ? (
              <MobileUnitDeliveryNotice unitId={destinationLocationId} moment="Al trasladar" />
            ) : null}

            {allConditions.length > 1 ||
            (allConditions[0] && allConditions[0] !== StockBalanceCondition.NEW) ? (
              <Select
                label="Condición"
                {...(conditions.length < allConditions.length
                  ? { helperText: DAMAGED_DELIVERY_REASON }
                  : {})}
                value={condition}
                options={conditions.map((value) => ({
                  value,
                  label: getStockBalanceConditionLabel(value),
                }))}
                onChange={(event) =>
                  setChosenCondition(event.target.value as StockBalanceCondition)
                }
              />
            ) : null}

            {noSourceReason ? (
              <Alert variant="warning">
                <AlertTitle>No hay desde dónde trasladarlo</AlertTitle>
                <AlertDescription>{noSourceReason}</AlertDescription>
              </Alert>
            ) : (
              <Alert variant="info">
                <AlertTitle>Sitio del cliente no disponible</AlertTitle>
                <AlertDescription>{CUSTOMER_SITE_TRANSFER_BLOCKED_MESSAGE}</AlertDescription>
              </Alert>
            )}
          </section>

          <section className="space-y-4 border-t border-line-subtle pt-5">
            <SectionTitle>Acta de entrega</SectionTitle>
            <Input
              label="Acta o evidencia"
              requiredIndicator
              value={handoffReference}
              onChange={(event) => setHandoffReference(event.target.value)}
              helperText="Referencia del acta o soporte de la entrega física, sin datos personales."
            />
          </section>

          <Disclosure
            summary="Agregar observaciones opcionales"
            description="Notas de entrega o comentarios internos del traslado."
          >
            <div className="space-y-4">
              <Textarea
                id="stock-transfer-handoff-notes"
                label="Observaciones de entrega"
                rows={2}
                value={handoffNotes}
                onChange={(event) => setHandoffNotes(event.target.value)}
              />

              <Textarea
                id="stock-transfer-notes"
                label="Notas internas"
                rows={3}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </div>
          </Disclosure>

          {!productField && productOptions.length === 0 ? (
            <Alert variant="warning">
              <AlertTitle>Sin material disponible para trasladar</AlertTitle>
              <AlertDescription>
                No hay existencia disponible. Recibe mercancía o revisa el material antes de
                trasladar.
              </AlertDescription>
            </Alert>
          ) : null}

          {mobileDestinationsWithoutResponsible.length > 0 && destinationOptions.length === 0 ? (
            <Alert variant="warning">
              <AlertTitle>Sin técnicos listos para recibir</AlertTitle>
              <AlertDescription>
                Hay bodegas de campo sin persona a cargo. Edita la bodega y asigna un técnico antes
                de trasladarle material.
              </AlertDescription>
            </Alert>
          ) : null}

          {sourceLocationId ? (
            <Alert variant="info" live="off">
              <AlertTitle>Disponibilidad validada</AlertTitle>
              <AlertDescription>
                {selectedItem ? (
                  <span className="block font-mono text-xs">
                    {selectedItem.sku} · {selectedItem.name}
                  </span>
                ) : null}
                {selectedSource && selectedDestination ? (
                  <span className="block text-xs">
                    {selectedSource.code} → {selectedDestination.code}
                  </span>
                ) : null}
                <span className="block">
                  Puedes trasladar desde el origen:{' '}
                  <span className="font-semibold tabular-nums">
                    {formatInventoryQuantity(availableQuantity)}
                  </span>
                  .
                </span>
                <span className="block text-xs">
                  Lo reservado por salidas pendientes no se puede trasladar.
                </span>
                {destinationRemainingCapacity != null ? (
                  <span className="block">
                    Espacio disponible para quien recibe:{' '}
                    <span className="font-semibold">
                      {formatInventoryQuantity(Math.max(destinationRemainingCapacity, 0))}
                    </span>
                    .
                  </span>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}

          {missingSerial ? (
            <Alert variant="warning">
              <AlertTitle>Falta el serial del equipo</AlertTitle>
              <AlertDescription>
                Informa el serial para registrar el traslado del equipo.
              </AlertDescription>
            </Alert>
          ) : null}

          {exceedsAvailable ? (
            <Alert variant="warning">
              <AlertTitle>La cantidad supera lo que puedes trasladar</AlertTitle>
              <AlertDescription>
                Ajusta la cantidad o elige otro origen con material libre.
                {hasCommittedAtSource ? ` ${STOCK_COMMITTED_NEXT_STEP_TEXT}` : null}
              </AlertDescription>
            </Alert>
          ) : null}

          {exceedsDestinationCapacity ? (
            <Alert variant="warning">
              <AlertTitle>No hay espacio suficiente para recibir</AlertTitle>
              <AlertDescription>
                Reduce la cantidad o elige otra persona con espacio disponible.
              </AlertDescription>
            </Alert>
          ) : null}

          {error ? (
            <Alert variant="error">
              <AlertTitle>No fue posible registrar el traslado</AlertTitle>
              <AlertDescription>
                <StockErrorMessage message={error} />
              </AlertDescription>
            </Alert>
          ) : null}
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancelar
          </Button>
          <Button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={submitDisabled}
            loading={isSubmitting}
          >
            Registrar traslado
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
