'use client';

import { useRef, useState } from 'react';
import {
  ASSET_REVIEW_NOTES_MAX_LENGTH,
  PLANNING_UNUSABLE_LOCATION_TYPES,
  SerializedAssetStatus,
  type FinishTestingOutcome,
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
  RadioCardGroup,
  Textarea,
} from '@iwana/ui';
import { ApiError, inventoryApi, type StockLocationRecord } from '@/lib/api-client';
import { getSerializedAssetStatusLabel } from './inventory-labels';
import { useStockQuery } from './use-stock-query';

/** `sendToRepair`: un equipo dañado y disponible va directo a reparación. */
export type AssetReviewAction = 'testing' | 'repair' | 'sendToRepair';

export const ASSET_REVIEW_ACTION_LABELS: Record<AssetReviewAction, string> = {
  testing: 'Terminar pruebas',
  repair: 'Terminar reparación',
  sendToRepair: 'Enviar a reparación',
};

/** La revisión que se puede cerrar desde el estado del equipo, si hay alguna. */
export function getAssetReviewAction(status: SerializedAssetStatus): AssetReviewAction | null {
  if (status === SerializedAssetStatus.IN_TESTING) return 'testing';
  if (status === SerializedAssetStatus.IN_REPAIR) return 'repair';
  return null;
}

export interface AssetReviewTarget {
  assetId: string;
  serial: string;
  action: AssetReviewAction;
  /** Si no viene, se consulta: la fila solo trae el identificador. */
  location?: Pick<StockLocationRecord, 'name' | 'type'> | null | undefined;
}

interface AssetReviewDialogProps {
  target: AssetReviewTarget;
  mapError: (error: unknown) => string;
  onClose: () => void;
  onDone: (assetId: string, message: string) => void;
  /** El estado cambió en el servidor: hay que volver a leerlo. */
  onStale: (assetId: string) => void;
}

export function AssetReviewDialog({
  target,
  mapError,
  onClose,
  onDone,
  onStale,
}: AssetReviewDialogProps) {
  const [outcome, setOutcome] = useState<FinishTestingOutcome | null>(null);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [rejected, setRejected] = useState(false);
  const inFlight = useRef(false);

  const fetched = useStockQuery(
    async () =>
      target.location === undefined
        ? (await inventoryApi.getAsset(target.assetId)).currentLocation
        : null,
    target.assetId,
  );
  const location = target.location ?? fetched.data;
  // El aviso de la ubicación debe estar antes de confirmar.
  const locationPending = target.location === undefined && fetched.loading;

  const isTesting = target.action === 'testing';
  const isSendToRepair = target.action === 'sendToRepair';
  const needsRepair = isSendToRepair || (isTesting && outcome === 'NEEDS_REPAIR');
  const unusableLocation =
    !needsRepair && location && PLANNING_UNUSABLE_LOCATION_TYPES.includes(location.type);
  const submitLabel = needsRepair
    ? ASSET_REVIEW_ACTION_LABELS.sendToRepair
    : !isTesting || outcome === 'WORKS'
      ? 'Marcar como disponible'
      : ASSET_REVIEW_ACTION_LABELS.testing;
  const repairOutcome = `Quedará «${getSerializedAssetStatusLabel(SerializedAssetStatus.IN_REPAIR)}» y no se podrá entregar hasta terminarla.`;
  const availableOutcome = `Quedará «${getSerializedAssetStatusLabel(SerializedAssetStatus.AVAILABLE_REFURBISHED)}» y se podrá entregar a otro cliente.`;

  async function handleSubmit() {
    if (inFlight.current) return;
    inFlight.current = true;
    setIsSubmitting(true);
    setError(null);
    const note = notes.trim();
    const dto = note ? { notes: note } : {};
    try {
      const result =
        target.action === 'repair'
          ? await inventoryApi.finishAssetRepair(target.assetId, dto)
          : await inventoryApi.finishAssetTesting(target.assetId, {
              ...dto,
              outcome: isSendToRepair ? 'NEEDS_REPAIR' : outcome!,
            });
      const status = getSerializedAssetStatusLabel(result.currentStatus).toLowerCase();
      onDone(target.assetId, `El equipo quedó ${status}.`);
    } catch (submitError) {
      setError(mapError(submitError));
      if (submitError instanceof ApiError && submitError.status === 409) {
        setRejected(true);
        onStale(target.assetId);
      }
    } finally {
      inFlight.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="md" busy={isSubmitting}>
        <DialogHeader>
          <p className="portal-eyebrow">Equipo {target.serial}</p>
          <DialogTitle className="mt-1">{ASSET_REVIEW_ACTION_LABELS[target.action]}</DialogTitle>
          <DialogDescription>
            {isTesting
              ? 'Registra el resultado de la revisión del equipo.'
              : isSendToRepair
                ? repairOutcome
                : availableOutcome}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-4">
          {isTesting ? (
            <RadioCardGroup
              legend="Resultado de las pruebas"
              name="asset-review-outcome"
              value={outcome}
              onChange={(value) => setOutcome(value as FinishTestingOutcome)}
              disabled={isSubmitting}
              options={[
                {
                  value: 'WORKS',
                  title: 'Funciona',
                  description: availableOutcome,
                },
                {
                  value: 'NEEDS_REPAIR',
                  title: 'Enviar a reparación',
                  description: repairOutcome,
                },
              ]}
            />
          ) : null}

          <Textarea
            label={needsRepair ? 'Qué falla' : 'Nota (opcional)'}
            requiredIndicator={needsRepair}
            required={needsRepair}
            rows={3}
            maxLength={ASSET_REVIEW_NOTES_MAX_LENGTH}
            showCount
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />

          {unusableLocation ? (
            <Alert variant="warning">
              <AlertTitle>No quedará disponible en esa ubicación</AlertTitle>
              <AlertDescription>
                Está en {location.name}, que no cuenta como disponible. Para entregarlo tendrás que
                trasladarlo a una bodega.
              </AlertDescription>
            </Alert>
          ) : null}

          {error ? (
            <Alert variant="error">
              <AlertTitle>
                {isSendToRepair
                  ? 'No fue posible enviarlo a reparación'
                  : 'No fue posible terminar la revisión'}
              </AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={isSubmitting}>
            {rejected ? 'Cerrar' : 'Cancelar'}
          </Button>
          <Button
            type="button"
            loading={isSubmitting}
            disabled={
              rejected ||
              locationPending ||
              (isTesting && !outcome) ||
              (needsRepair && !notes.trim())
            }
            onClick={() => void handleSubmit()}
          >
            {submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
