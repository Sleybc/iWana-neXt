'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, AlertDescription, AlertTitle, Button, EmptyState } from '@iwana/ui';
import { PurchaseRequestLineSourceKind } from '@iwana/shared';
import type { InventoryCatalogOptionRecord } from '@/lib/api-client';
import { PurchaseSectionHeader } from './PurchaseCreateParts';
import { focusLastMatchingInput } from './line-focus';
import {
  addCatalogSelectionToDraft,
  applyBulkQuantityToDraftLines,
  applyBulkSupplierToDraftLines,
  removeDraftLine,
  removeDraftLines,
  type PurchaseDraftState,
} from './purchase-request-draft';
import { resolveCatalogSupplierLabel } from './purchase-catalog-selector';
import { buildCatalogUnitCostMap, estimatePurchaseDraftTotal } from './purchase-draft-estimate';
import { formatInventoryCurrency } from './inventory-labels';
import { useCanReadInventoryCosts } from './inventory-cost-access';
import { PurchaseDraftLinesTable } from './PurchaseDraftLinesTable';
import { PurchaseProductSearch } from './PurchaseProductSearch';

export interface PurchaseLinesEditorProps {
  draft: PurchaseDraftState;
  onDraftChange: (updater: (current: PurchaseDraftState) => PurchaseDraftState) => void;
  catalogOptions: InventoryCatalogOptionRecord[];
  supplierLabels?: Record<string, string>;
  isCatalogSearching?: boolean;
  onCatalogSearch?: (search: string) => Promise<InventoryCatalogOptionRecord[]>;
  isSubmitting?: boolean;
  /** Id estable del buscador de productos (foco ante error de validación). */
  searchInputId?: string;
  /** Se invoca tras agregar una línea (búsqueda o manual), para flujos con pasos (ej. mobile). */
  onLineAdded?: () => void;
}

export interface PurchaseLinesEditorSections {
  captureSection: ReactNode;
  draftSection: ReactNode;
}

function createManualDraftLine(): PurchaseDraftState['lines'][number] {
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `manual-${crypto.randomUUID()}`
      : `manual-${Date.now()}`;

  return {
    id,
    sourceKind: PurchaseRequestLineSourceKind.FREE_TEXT,
    inventoryItemId: '',
    productLabel: '',
    quantityRequested: '1',
    unitOfMeasure: 'unidad',
    suggestedPartyRefId: '',
    suggestedPartyName: '',
    notes: '',
  };
}

function mapCatalogSelection(
  option: InventoryCatalogOptionRecord,
  supplierLabels: Record<string, string>,
) {
  const supplier = resolveCatalogSupplierLabel(option, supplierLabels);
  return {
    id: option.id,
    sku: option.sku,
    name: option.name,
    unitOfMeasure: option.unitOfMeasure,
    purchaseUnitOfMeasure: option.purchaseUnitOfMeasure,
    preferredSupplierRefId: option.preferredSupplierRefId,
    preferredSupplierName:
      (option.preferredSupplierRefId ? supplierLabels[option.preferredSupplierRefId] : null) ??
      option.preferredSupplierName ??
      (option.preferredSupplierRefId ? supplier : null),
  };
}

export function usePurchaseLinesEditorSections({
  draft,
  onDraftChange,
  catalogOptions,
  supplierLabels = {},
  isCatalogSearching = false,
  onCatalogSearch,
  isSubmitting = false,
  searchInputId,
  onLineAdded,
}: PurchaseLinesEditorProps): PurchaseLinesEditorSections {
  const [selectedDraftLineIds, setSelectedDraftLineIds] = useState<string[]>([]);
  const [duplicateAlert, setDuplicateAlert] = useState<string | null>(null);

  useEffect(() => {
    if (!duplicateAlert) {
      return;
    }

    const handle = window.setTimeout(() => setDuplicateAlert(null), 4000);
    return () => window.clearTimeout(handle);
  }, [duplicateAlert]);

  function handleSelectProduct(option: InventoryCatalogOptionRecord) {
    const alreadySelected = draft.lines.some(
      (line) =>
        line.sourceKind === PurchaseRequestLineSourceKind.INVENTORY_ITEM &&
        line.inventoryItemId === option.id,
    );

    if (alreadySelected) {
      setDuplicateAlert(option.name);
      return;
    }

    onDraftChange((current) =>
      addCatalogSelectionToDraft(
        current,
        [mapCatalogSelection(option, supplierLabels)],
        PurchaseRequestLineSourceKind.INVENTORY_ITEM,
      ),
    );
    // Fase 27: el foco sigue a la cantidad de la línea recién agregada.
    const activeElementBeforeDeferredFocus = document.activeElement;
    focusLastMatchingInput('purchase-draft-qty-', () => {
      const activeElementAfterSelection = document.activeElement;
      return (
        activeElementAfterSelection === activeElementBeforeDeferredFocus ||
        (activeElementBeforeDeferredFocus instanceof HTMLElement &&
          !activeElementBeforeDeferredFocus.isConnected &&
          activeElementAfterSelection === document.body)
      );
    });
    onLineAdded?.();
  }

  function handleAddManualLine() {
    onDraftChange((current) => ({
      lines: [...current.lines, createManualDraftLine()],
    }));
    focusLastMatchingInput('purchase-draft-label-');
    onLineAdded?.();
  }

  function handleToggleDraftLine(lineId: string) {
    setSelectedDraftLineIds((current) =>
      current.includes(lineId) ? current.filter((value) => value !== lineId) : [...current, lineId],
    );
  }

  function handleToggleAllDraftLines(checked: boolean) {
    setSelectedDraftLineIds(checked ? draft.lines.map((line) => line.id) : []);
  }

  function handleRemoveSelectedDraftLines() {
    onDraftChange((current) => removeDraftLines(current, selectedDraftLineIds));
    setSelectedDraftLineIds([]);
  }

  const canReadCosts = useCanReadInventoryCosts();
  const unitCostByItemId = useMemo(
    () => (canReadCosts ? buildCatalogUnitCostMap(catalogOptions) : {}),
    [canReadCosts, catalogOptions],
  );
  const draftEstimate = useMemo(
    () => estimatePurchaseDraftTotal(draft.lines, unitCostByItemId),
    [draft.lines, unitCostByItemId],
  );
  const draftLineCount = draft.lines.length;
  const draftSummary =
    draftLineCount === 0
      ? 'Aquí ajustas cantidades y revisas el cierre de la solicitud.'
      : `${draftLineCount} línea${draftLineCount === 1 ? '' : 's'}${
          draftEstimate.coveredLines > 0
            ? ` · Total estimado: ${formatInventoryCurrency(draftEstimate.total)}`
            : ''
        }`;

  const captureSection = (
    <section className="space-y-3">
      <PurchaseSectionHeader
        eyebrow="Productos"
        title="Agregar productos"
        description="Busca por nombre o código y selecciona para agregarlo al borrador."
      />

      {duplicateAlert ? (
        <Alert variant="warning">
          <AlertTitle>Este producto ya lo tienes en tu lista</AlertTitle>
          <AlertDescription>{`"${duplicateAlert}" ya fue agregado. Si necesitas más cantidad, ajústala desde la tabla de abajo.`}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <PurchaseProductSearch
            {...(searchInputId ? { id: searchInputId } : {})}
            catalogOptions={catalogOptions}
            supplierLabels={supplierLabels}
            isSearching={isCatalogSearching}
            disabled={isSubmitting}
            {...(onCatalogSearch ? { onSearch: onCatalogSearch } : {})}
            onSelect={handleSelectProduct}
          />
        </div>
        <Button
          type="button"
          variant="secondary"
          disabled={isSubmitting}
          onClick={handleAddManualLine}
        >
          Agregar línea manual
        </Button>
      </div>
    </section>
  );

  const draftSection = (
    <section className="space-y-4">
      <PurchaseSectionHeader
        eyebrow="Borrador"
        title="Líneas seleccionadas"
        description={draftSummary}
      />

      {draft.lines.length === 0 ? (
        <EmptyState
          variant="block"
          title="Aún no hay líneas en el borrador"
          message="Busca un producto arriba o agrega una línea manual."
        />
      ) : (
        <PurchaseDraftLinesTable
          lines={draft.lines}
          selectedLineIds={selectedDraftLineIds}
          onLabelChange={(lineId, value) =>
            onDraftChange((current) => ({
              lines: current.lines.map((line) =>
                line.id === lineId ? { ...line, productLabel: value } : line,
              ),
            }))
          }
          onQuantityChange={(lineId, value) =>
            onDraftChange((current) => ({
              lines: current.lines.map((line) =>
                line.id === lineId ? { ...line, quantityRequested: value } : line,
              ),
            }))
          }
          onToggleLine={handleToggleDraftLine}
          onToggleAll={handleToggleAllDraftLines}
          onRemove={(lineId) => {
            onDraftChange((current) => removeDraftLine(current, lineId));
            setSelectedDraftLineIds((current) => current.filter((value) => value !== lineId));
          }}
          onRemoveSelected={handleRemoveSelectedDraftLines}
          onApplyBulkQuantity={(quantity) =>
            onDraftChange((current) =>
              applyBulkQuantityToDraftLines(current, selectedDraftLineIds, quantity),
            )
          }
          onApplyBulkSupplier={(partyRefId, displayName) =>
            onDraftChange((current) =>
              applyBulkSupplierToDraftLines(current, selectedDraftLineIds, partyRefId, displayName),
            )
          }
        />
      )}
    </section>
  );

  return { captureSection, draftSection };
}

export function PurchaseLinesEditor(props: PurchaseLinesEditorProps) {
  const { captureSection, draftSection } = usePurchaseLinesEditorSections(props);

  return (
    <div className="space-y-6">
      {captureSection}
      {draftSection}
    </div>
  );
}
