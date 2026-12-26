'use client';

import {
  Card,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import { getInventoryUnitOfMeasureLabelForQuantity } from '@iwana/shared';
import type { PurchaseRequestLineRecord } from '@/lib/api-client';
import { formatInventoryMoney, formatInventoryQuantity } from './inventory-labels';
import { parseTypedNumber, typedNumberError } from './decimal-cents';

export type QuoteLineUnitCostMap = Record<string, string>;

export function buildQuoteLinesPayload(
  unitCosts: QuoteLineUnitCostMap,
  requestLines: PurchaseRequestLineRecord[],
): Array<{ purchaseRequestLineId: string; unitCost: number }> {
  // Una línea ilegible invalida la oferta entera: omitirla la guardaría incompleta.
  if (requestLines.some((line) => typedNumberError(unitCosts[line.id] ?? ''))) {
    return [];
  }
  const payload: Array<{ purchaseRequestLineId: string; unitCost: number }> = [];
  for (const line of requestLines) {
    const raw = unitCosts[line.id]?.trim() ?? '';
    if (!raw) {
      continue;
    }
    const unitCost = parseTypedNumber(raw);
    if (!Number.isFinite(unitCost) || unitCost <= 0) {
      continue;
    }
    payload.push({ purchaseRequestLineId: line.id, unitCost });
  }
  return payload;
}

export function sumQuoteLinesTotal(
  unitCosts: QuoteLineUnitCostMap,
  requestLines: PurchaseRequestLineRecord[],
): number {
  const total = buildQuoteLinesPayload(unitCosts, requestLines).reduce((sum, entry) => {
    const line = requestLines.find((item) => item.id === entry.purchaseRequestLineId);
    const quantity = Number.parseFloat(line?.quantityRequested ?? '0');
    return sum + quantity * entry.unitCost;
  }, 0);
  // El servidor fija el monto con `toFixed(2)` antes de calcular los tributos.
  return Number(total.toFixed(2));
}

function lineLabel(line: PurchaseRequestLineRecord): string {
  const freeText = line.freeTextDescription?.trim();
  if (freeText) {
    return freeText;
  }
  if (line.inventoryItemId) {
    return `Producto del catálogo`;
  }
  return 'Línea de solicitud';
}

interface SupplierQuoteLinesEditorProps {
  requestLines: PurchaseRequestLineRecord[];
  value: QuoteLineUnitCostMap;
  onChange: (next: QuoteLineUnitCostMap) => void;
  disabled?: boolean;
  itemLabelsById?: Record<string, string>;
}

export function SupplierQuoteLinesEditor({
  requestLines,
  value,
  onChange,
  disabled = false,
  itemLabelsById,
}: SupplierQuoteLinesEditorProps) {
  const total = sumQuoteLinesTotal(value, requestLines);

  if (requestLines.length === 0) {
    return (
      <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-300">
        Esta solicitud no tiene líneas para cotizar por producto.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <Card padding="none" className="overflow-hidden">
        <Table caption="Líneas de la cotización">
          <TableHeader>
            <TableRow>
              <TableHead>Producto</TableHead>
              <TableHead>Cantidad</TableHead>
              <TableHead>Costo unitario</TableHead>
              <TableHead>Subtotal</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {requestLines.map((line) => {
              const unitCostRaw = value[line.id] ?? '';
              const unitCost = parseTypedNumber(unitCostRaw);
              const quantity = Number.parseFloat(line.quantityRequested);
              const subtotal =
                Number.isFinite(unitCost) && unitCost > 0 && Number.isFinite(quantity)
                  ? unitCost * quantity
                  : null;
              const label =
                (line.inventoryItemId && itemLabelsById?.[line.inventoryItemId]) || lineLabel(line);

              return (
                <TableRow key={line.id}>
                  <TableCell>
                    <p className="font-medium">{label}</p>
                    <p className="mt-0.5 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      {getInventoryUnitOfMeasureLabelForQuantity(
                        Number(line.quantityRequested),
                        line.unitOfMeasure,
                      )}
                    </p>
                  </TableCell>
                  <TableCell>{formatInventoryQuantity(line.quantityRequested)}</TableCell>
                  <TableCell>
                    <Input
                      aria-label={`Costo unitario de ${label} (sin IVA)`}
                      type="number"
                      inputMode="decimal"
                      min="0.01"
                      step="0.01"
                      value={unitCostRaw}
                      error={typedNumberError(unitCostRaw)}
                      disabled={disabled}
                      onChange={(event) => onChange({ ...value, [line.id]: event.target.value })}
                      helperText="Sin IVA"
                      containerClassName="min-w-32"
                    />
                  </TableCell>
                  <TableCell>
                    <span className="tabular-nums">
                      {subtotal !== null ? formatInventoryMoney(subtotal) : '—'}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
      <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
        Total de la cotización: <span className="tabular-nums">{formatInventoryMoney(total)}</span>
      </p>
      <p className="text-xs text-iwana-secondary-700 dark:text-iwana-secondary-400">
        Deja vacío el costo unitario en las líneas que el proveedor no cotiza.
      </p>
    </div>
  );
}
