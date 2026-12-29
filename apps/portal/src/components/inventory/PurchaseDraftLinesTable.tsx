'use client';

import {
  Badge,
  Button,
  Card,
  Checkbox,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import {
  PurchaseRequestLineSourceKind,
  getInventoryUnitOfMeasureLabelForQuantity,
} from '@iwana/shared';
import type { PurchaseDraftLine } from './purchase-request-draft';
import { getPurchaseRequestLineSourceLabel } from './inventory-labels';
import { NEW_PURCHASE_BLOCK_REASON } from './purchase-supplier-labels';
import { PurchaseBulkEditBar } from './PurchaseBulkEditBar';
import { typedNumberError } from './decimal-cents';

interface PurchaseDraftLinesTableProps {
  lines: PurchaseDraftLine[];
  selectedLineIds: string[];
  onLabelChange: (lineId: string, value: string) => void;
  onQuantityChange: (lineId: string, value: string) => void;
  onToggleLine: (lineId: string) => void;
  onToggleAll: (checked: boolean) => void;
  onRemove: (lineId: string) => void;
  onRemoveSelected: () => void;
  onApplyBulkQuantity: (quantity: string) => void;
  onApplyBulkSupplier: (partyRefId: string, displayName: string) => void;
}

export function PurchaseDraftLinesTable({
  lines,
  selectedLineIds,
  onLabelChange,
  onQuantityChange,
  onToggleLine,
  onToggleAll,
  onRemove,
  onRemoveSelected,
  onApplyBulkQuantity,
  onApplyBulkSupplier,
}: PurchaseDraftLinesTableProps) {
  const allSelected = lines.length > 0 && selectedLineIds.length === lines.length;

  return (
    <div className="space-y-3">
      <PurchaseBulkEditBar
        selectedCount={selectedLineIds.length}
        onApplyQuantity={onApplyBulkQuantity}
        onApplySupplier={onApplyBulkSupplier}
      />

      {selectedLineIds.length > 0 ? (
        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onRemoveSelected}>
            Quitar seleccionadas ({selectedLineIds.length})
          </Button>
        </div>
      ) : null}

      <Card padding="none" className="overflow-hidden">
        <Table caption="Líneas de la solicitud en borrador" wide>
          <TableHeader>
            <TableRow>
              <TableHead>
                <Checkbox
                  aria-label="Seleccionar todas las líneas"
                  checked={allSelected}
                  onChange={(event) => onToggleAll(event.target.checked)}
                />
              </TableHead>
              <TableHead>Producto</TableHead>
              <TableHead>Cantidad</TableHead>
              <TableHead>Proveedor sugerido</TableHead>
              <TableHead>
                <span className="sr-only">Acción</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((line) => (
              <TableRow key={line.id} selected={selectedLineIds.includes(line.id)}>
                <TableCell>
                  <Checkbox
                    aria-label={`Seleccionar línea ${line.productLabel}`}
                    checked={selectedLineIds.includes(line.id)}
                    onChange={() => onToggleLine(line.id)}
                  />
                </TableCell>
                <TableCell>
                  <div className="flex flex-col gap-1.5">
                    {line.sourceKind === PurchaseRequestLineSourceKind.FREE_TEXT ? (
                      <Input
                        id={`purchase-draft-label-${line.id}`}
                        aria-label="Descripción manual"
                        value={line.productLabel}
                        onChange={(event) => onLabelChange(line.id, event.target.value)}
                      />
                    ) : (
                      <span className="font-medium">{line.productLabel}</span>
                    )}
                    <span>
                      <Badge variant="neutral">
                        {getPurchaseRequestLineSourceLabel(line.sourceKind)}
                      </Badge>
                    </span>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Input
                      id={`purchase-draft-qty-${line.id}`}
                      aria-label={`Cantidad ${line.productLabel}`}
                      containerClassName="w-20"
                      value={line.quantityRequested}
                      error={typedNumberError(line.quantityRequested)}
                      onChange={(event) => onQuantityChange(line.id, event.target.value)}
                    />
                    <span className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      {getInventoryUnitOfMeasureLabelForQuantity(
                        Number(line.quantityRequested),
                        line.unitOfMeasure,
                      )}
                    </span>
                  </div>
                </TableCell>
                <TableCell>
                  {line.suggestedPartyName ? (
                    <span className="text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      {line.suggestedPartyName}
                    </span>
                  ) : line.blockedSupplierName ? (
                    <span className="text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      {line.blockedSupplierName}: {NEW_PURCHASE_BLOCK_REASON.toLowerCase()}. Elige
                      otro proveedor.
                    </span>
                  ) : (
                    <span className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      Sin proveedor sugerido
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <Button type="button" variant="ghost" size="sm" onClick={() => onRemove(line.id)}>
                    Quitar
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
