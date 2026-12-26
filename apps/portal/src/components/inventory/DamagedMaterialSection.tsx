'use client';

import { useId, useRef, useState } from 'react';
import {
  ASSET_REVIEW_NOTES_MAX_LENGTH,
  StockBalanceCondition,
  getInventoryUnitOfMeasureLabelForQuantity,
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
  Input,
  Textarea,
} from '@iwana/ui';
import { ApiError, inventoryApi, type StockBalanceRecord } from '@/lib/api-client';
import { parseTypedNumber, typedNumberError } from './decimal-cents';
import { formatInventoryQuantity } from './inventory-labels';
import { createMovementAttempt } from './movement-attempt';
import { formatCommittedStock } from './stock-existences';

interface DamagedLocation {
  locationId: string;
  name: string;
  damaged: number;
  reserved: number;
  /** Dañado sin reservar: el tope de lo que se puede reacondicionar. */
  free: number;
}

interface DamagedMaterialSectionProps {
  itemId: string;
  itemName: string;
  unitOfMeasure: string;
  balances: StockBalanceRecord[];
  locationName: (locationId: string) => string;
  canManage: boolean;
  mapError: (error: unknown) => string;
  /** Claves de reintento; las guarda quien sigue montado al cerrar la ficha. */
  attempt: ReturnType<typeof createMovementAttempt>;
  /** Registrado: hay que volver a leer las existencias. */
  onRefurbished: (notice: string) => void;
  /** Se intentó sin éxito y pudo quedar registrado: hay que volver a leer. */
  onUncertain: () => void;
}

/** Dos decimales, como las columnas de cantidad. */
const round = (value: number) => Math.round(value * 100) / 100;

function damagedByLocation(
  balances: StockBalanceRecord[],
  locationName: (locationId: string) => string,
): DamagedLocation[] {
  const byLocation = new Map<string, { damaged: number; reserved: number }>();
  for (const balance of balances) {
    if (balance.condition !== StockBalanceCondition.DAMAGED) continue;
    const entry = byLocation.get(balance.locationId) ?? { damaged: 0, reserved: 0 };
    byLocation.set(balance.locationId, {
      damaged: round(entry.damaged + Number(balance.quantityOnHand)),
      reserved: round(entry.reserved + Number(balance.quantityReserved)),
    });
  }
  return [...byLocation]
    .filter(([, entry]) => entry.damaged > 0)
    .map(([locationId, entry]) => ({
      locationId,
      name: locationName(locationId),
      ...entry,
      free: Math.max(0, round(entry.damaged - entry.reserved)),
    }));
}

/** Material sin serial dañado: cuánto hay, dónde y la acción para volverlo utilizable. */
export function DamagedMaterialSection({
  itemId,
  itemName,
  unitOfMeasure,
  balances,
  locationName,
  canManage,
  mapError,
  attempt,
  onRefurbished,
  onUncertain,
}: DamagedMaterialSectionProps) {
  const [target, setTarget] = useState<DamagedLocation | null>(null);
  const rows = damagedByLocation(balances, locationName);
  const reasonId = useId();

  if (rows.length === 0 && !target) return null;

  return (
    <section aria-labelledby="damaged-material-heading" className="space-y-2">
      <h3
        id="damaged-material-heading"
        className="text-sm font-semibold text-iwana-primary dark:text-white/90"
      >
        Material dañado
      </h3>
      <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        No se puede entregar hasta que se repare.
      </p>
      <ul className="space-y-3 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
        {rows.map((row) => (
          <li key={row.locationId} className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0">
              <span className="block [overflow-wrap:anywhere]">{row.name}</span>
              <span className="block text-xs tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {formatInventoryQuantity(row.damaged)} {row.damaged === 1 ? 'dañada' : 'dañadas'}
                {row.reserved > 0 ? ` · ${formatCommittedStock(row.reserved)}` : ''}
              </span>
              {canManage && row.free <= 0 ? (
                <span
                  id={`${reasonId}-${row.locationId}`}
                  className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                >
                  Todo está reservado en salidas. Edítalas o cancélalas primero.
                </span>
              ) : null}
            </span>
            {canManage ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={row.free <= 0}
                aria-label={`Pasar a reacondicionado en ${row.name}`}
                aria-describedby={row.free <= 0 ? `${reasonId}-${row.locationId}` : undefined}
                onClick={() => setTarget(row)}
              >
                Pasar a reacondicionado
              </Button>
            ) : null}
          </li>
        ))}
      </ul>

      {target ? (
        <RefurbishDialog
          itemId={itemId}
          itemName={itemName}
          unitOfMeasure={unitOfMeasure}
          target={target}
          attempt={attempt}
          mapError={mapError}
          onClose={(attempted) => {
            setTarget(null);
            if (attempted) onUncertain();
          }}
          onDone={(notice) => {
            setTarget(null);
            onRefurbished(notice);
          }}
        />
      ) : null}
    </section>
  );
}

function RefurbishDialog({
  itemId,
  itemName,
  unitOfMeasure,
  target,
  attempt,
  mapError,
  onClose,
  onDone,
}: {
  itemId: string;
  itemName: string;
  unitOfMeasure: string;
  target: DamagedLocation;
  attempt: ReturnType<typeof createMovementAttempt>;
  mapError: (error: unknown) => string;
  onClose: (attempted: boolean) => void;
  onDone: (notice: string) => void;
}) {
  const [quantity, setQuantity] = useState(() => String(Math.min(1, target.free)));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const attempted = useRef(false);

  const parsed = parseTypedNumber(quantity);
  const unit = getInventoryUnitOfMeasureLabelForQuantity(target.free, unitOfMeasure).toLowerCase();
  const max = formatInventoryQuantity(target.free);
  const quantityError =
    typedNumberError(quantity) ??
    (quantity.trim() && parsed <= 0
      ? 'Escribe una cantidad mayor que cero.'
      : parsed > target.free
        ? `No puede superar ${max}, lo dañado sin reservar.`
        : undefined);
  const incomplete = !quantity.trim() || Boolean(quantityError) || !reason.trim();

  async function handleSubmit() {
    // El botón aún no se ha pintado bloqueado cuando llega el segundo clic de la misma tarea.
    if (attempt.inFlight || incomplete) return;
    attempt.inFlight = true;
    attempted.current = true;
    setIsSubmitting(true);
    setError(null);
    const payload = {
      itemId,
      locationId: target.locationId,
      quantity: parsed,
      reason: reason.trim(),
    };
    try {
      const result = await inventoryApi.refurbishMaterial({
        ...payload,
        idempotencyKey: attempt.keyFor(payload),
      });
      attempt.forget();
      const prefix =
        result.created === false ? 'Este cambio ya estaba registrado' : 'Material reacondicionado';
      onDone(`${prefix}: ${result.movement.movementNumber}`);
    } catch (submitError) {
      if (submitError instanceof ApiError && submitError.status === 409) attempt.conflict();
      setError(mapError(submitError));
      setIsSubmitting(false);
    } finally {
      attempt.inFlight = false;
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose(attempted.current)}>
      <DialogContent size="md" busy={isSubmitting}>
        <DialogHeader>
          <p className="portal-eyebrow [overflow-wrap:anywhere]">{itemName}</p>
          <DialogTitle className="mt-1">Pasar a reacondicionado</DialogTitle>
          <DialogDescription>
            En {target.name}. Las unidades dañadas quedan utilizables y la existencia total no
            cambia.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-4">
          <Input
            label="Cantidad"
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            requiredIndicator
            value={quantity}
            error={quantityError}
            helperText={`Máximo ${max} ${unit}: lo dañado sin reservar.`}
            onChange={(event) => setQuantity(event.target.value)}
          />
          <Textarea
            label="Motivo"
            requiredIndicator
            required
            rows={3}
            maxLength={ASSET_REVIEW_NOTES_MAX_LENGTH}
            showCount
            value={reason}
            helperText="Qué se hizo para que quede utilizable. Queda en el Kardex."
            onChange={(event) => setReason(event.target.value)}
          />

          {error ? (
            <Alert variant="error">
              <AlertTitle>No fue posible pasarlo a reacondicionado</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </DialogBody>

        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            onClick={() => onClose(attempted.current)}
            disabled={isSubmitting}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            loading={isSubmitting}
            disabled={incomplete}
            onClick={() => void handleSubmit()}
          >
            Pasar a reacondicionado
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
