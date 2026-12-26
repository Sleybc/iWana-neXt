import type { SerializedAssetStatus } from '../../enums/inventory';

/** Resultado de las pruebas de un equipo devuelto. */
export const FINISH_TESTING_OUTCOMES = ['WORKS', 'NEEDS_REPAIR'] as const;
export type FinishTestingOutcome = (typeof FINISH_TESTING_OUTCOMES)[number];

/** Largo máximo de la nota; se recorta y vacía equivale a ausente. */
export const ASSET_REVIEW_NOTES_MAX_LENGTH = 500;

/** `POST /inventory/assets/:id/finish-testing`. `notes` es obligatoria con `NEEDS_REPAIR`. */
export interface FinishTestingRequest {
  outcome: FinishTestingOutcome;
  notes?: string;
}

/** `POST /inventory/assets/:id/finish-repair`. */
export interface FinishRepairRequest {
  notes?: string;
}

/** Respuesta de los dos cierres. */
export interface AssetReviewResponse {
  id: string;
  currentStatus: SerializedAssetStatus;
  currentLocationId: string;
}

/**
 * `POST /inventory/refurbishments`: material sin serial que pasa de dañado a reacondicionado en su
 * misma ubicación y lote.
 */
export interface RefurbishMaterialRequest {
  itemId: string;
  locationId: string;
  /** Sin lote, el servidor reparte la cantidad entre los lotes con material dañado. */
  lotId?: string | null;
  quantity: number;
  reason: string;
  idempotencyKey: string;
}
