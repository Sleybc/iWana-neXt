import { PurchaseRequestLineSourceKind } from '@iwana/shared';
import type { InventoryCatalogOptionRecord, PurchaseRequestLineRecord } from '@/lib/api-client';
import { isRestrictedSupplierName } from './purchase-supplier-labels';

export interface PurchaseDraftCatalogSelection {
  id: string;
  sku: string;
  name: string;
  unitOfMeasure: string;
  purchaseUnitOfMeasure: string | null;
  preferredSupplierRefId: string | null;
  preferredSupplierName: string | null;
}

export interface PurchaseDraftLine {
  id: string;
  sourceKind: PurchaseRequestLineSourceKind;
  inventoryItemId: string;
  productLabel: string;
  quantityRequested: string;
  unitOfMeasure: string;
  suggestedPartyRefId: string;
  suggestedPartyName: string;
  /** Sugerido que no se cargó por tener los datos bloqueados; solo para explicarlo. */
  blockedSupplierName?: string;
  notes: string;
}

export interface PurchaseDraftState {
  lines: PurchaseDraftLine[];
}

let draftLineSequence = 0;

function createDraftLineId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `draft-line-${crypto.randomUUID()}`;
  }

  draftLineSequence += 1;
  return `draft-line-${draftLineSequence}`;
}

/** Un bloqueado no se carga como sugerido de una compra nueva. */
function suggestedSupplier(partyRefId: string | null | undefined, name: string | null | undefined) {
  return isRestrictedSupplierName(name)
    ? { suggestedPartyRefId: '', suggestedPartyName: '', blockedSupplierName: name! }
    : { suggestedPartyRefId: partyRefId ?? '', suggestedPartyName: name ?? '' };
}

export function createEmptyPurchaseDraft(): PurchaseDraftState {
  return { lines: [] };
}

export function purchaseRequestLinesToDraft(
  lines: PurchaseRequestLineRecord[],
  supplierLabels: Record<string, string>,
  catalogOptions?: InventoryCatalogOptionRecord[],
): PurchaseDraftState {
  return {
    lines: lines.map((line) => {
      let productLabel = line.freeTextDescription ?? '';

      if (!productLabel && line.inventoryItemId && catalogOptions) {
        const option = catalogOptions.find((opt) => opt.id === line.inventoryItemId);
        if (option) {
          productLabel = `${option.sku} - ${option.name}`;
        }
      }

      return {
        id: `edit-${line.id}`,
        sourceKind: line.sourceKind,
        inventoryItemId: line.inventoryItemId ?? '',
        productLabel,
        quantityRequested: line.quantityRequested,
        unitOfMeasure: line.unitOfMeasure,
        ...suggestedSupplier(
          line.suggestedPartyRefId,
          line.suggestedPartyRefId ? supplierLabels[line.suggestedPartyRefId] : '',
        ),
        notes: line.notes ?? '',
      };
    }),
  };
}

export function addCatalogSelectionToDraft(
  draft: PurchaseDraftState,
  selections: PurchaseDraftCatalogSelection[],
  sourceKind: PurchaseRequestLineSourceKind,
): PurchaseDraftState {
  return {
    lines: [
      ...draft.lines,
      ...selections.map((selection) => ({
        id: createDraftLineId(),
        sourceKind,
        inventoryItemId: selection.id,
        productLabel: `${selection.sku} - ${selection.name}`,
        quantityRequested: '1',
        unitOfMeasure: selection.purchaseUnitOfMeasure?.trim() || selection.unitOfMeasure,
        ...suggestedSupplier(selection.preferredSupplierRefId, selection.preferredSupplierName),
        notes: '',
      })),
    ],
  };
}

export function removeDraftLine(draft: PurchaseDraftState, lineId: string): PurchaseDraftState {
  return {
    lines: draft.lines.filter((line) => line.id !== lineId),
  };
}

export function removeDraftLines(draft: PurchaseDraftState, lineIds: string[]): PurchaseDraftState {
  const ids = new Set(lineIds);
  return {
    lines: draft.lines.filter((line) => !ids.has(line.id)),
  };
}

export function applyBulkQuantityToDraftLines(
  draft: PurchaseDraftState,
  lineIds: string[],
  quantityRequested: string,
): PurchaseDraftState {
  const ids = new Set(lineIds);
  return {
    lines: draft.lines.map((line) => (ids.has(line.id) ? { ...line, quantityRequested } : line)),
  };
}

export function applyBulkSupplierToDraftLines(
  draft: PurchaseDraftState,
  lineIds: string[],
  suggestedPartyRefId: string,
  suggestedPartyName: string,
): PurchaseDraftState {
  const ids = new Set(lineIds);
  return {
    lines: draft.lines.map((line) =>
      ids.has(line.id) ? { ...line, suggestedPartyRefId, suggestedPartyName } : line,
    ),
  };
}
