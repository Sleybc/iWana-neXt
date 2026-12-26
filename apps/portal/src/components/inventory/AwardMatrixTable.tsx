'use client';

import { memo, useId } from 'react';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Input,
  Radio,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import type { AwardMatrixQuoteColumn, AwardMatrixRow } from '@iwana/shared';
import { getInventoryUnitOfMeasureLabelForQuantity } from '@iwana/shared';
import { formatInventoryMoney, formatInventoryQuantity } from './inventory-labels';
import { getAwardColumnControlId } from './award-matrix';
import { decimalStringToCents, formatCentsAsDecimal2 } from './decimal-cents';

/**
 * Matriz productos × cotizaciones (MOD12 Compras, Fase 30, track FE-2).
 *
 * Contrato congelado: spec 2026-09-11 §5.2 (props exactas) + §4.2/§4.3
 * (anatomía y estados de celda). La exclusividad «un producto, un proveedor»
 * vive en `award-matrix.ts`, no en el render: cada fila es un `radiogroup`
 * nativo (un solo radio marcable por fila).
 *
 * Recetas: `Table` del DS con columna fija; el checkbox de columna es el
 * `Checkbox` del DS. El área táctil de la celda la aporta el `<label>` que
 * envuelve control + precio (spec §8: el área activa es la celda, no solo el
 * control). El radio de celda es nativo: el DS no tiene primitive de radio suelto.
 */

export interface AwardMatrixTableProps {
  rows: AwardMatrixRow[];
  columns: AwardMatrixQuoteColumn[];
  canEdit: boolean;
  /** true solo si requestType === PROJECT (spec §4.2). */
  quantityEditable: boolean;
  onToggleCell: (lineId: string, quoteId: string) => void;
  onToggleColumn: (quoteId: string) => void;
  onQuantityChange?: ((lineId: string, value: string) => void) | undefined;
  /**
   * Se invoca con el `purchaseRequestLineId` de la fila: el panel resuelve el
   * `awardId` real a través de `state.locks` (la fila del contrato no expone
   * `awardId`; solo el contenedor dueño del estado conoce los locks).
   */
  onRevokeRequest?: ((awardId: string) => void) | undefined;
  /** Filas repartidas entre proveedores: se revocan una a una fuera de la tabla. */
  splitLineIds?: ReadonlySet<string> | undefined;
}

/** Checkbox de columna: marcado solo si todo lo libre de la columna está marcado. */
function resolveColumnCheckState(
  column: AwardMatrixQuoteColumn,
  rows: AwardMatrixRow[],
): { checked: boolean; indeterminate: boolean; freeCount: number } {
  let freeCount = 0;
  let selectedCount = 0;
  for (const row of rows) {
    const state = row.cells[column.quoteId]?.state;
    if (state !== 'disponible' && state !== 'seleccionado') {
      continue;
    }
    freeCount += 1;
    if (state === 'seleccionado') {
      selectedCount += 1;
    }
  }
  return {
    checked: freeCount > 0 && selectedCount === freeCount,
    indeterminate: selectedCount > 0 && selectedCount < freeCount,
    freeCount,
  };
}

interface AwardMatrixRowViewProps {
  row: AwardMatrixRow;
  columns: AwardMatrixQuoteColumn[];
  canEdit: boolean;
  quantityEditable: boolean;
  groupName: string;
  onToggleCell: (lineId: string, quoteId: string) => void;
  onQuantityChange?: ((lineId: string, value: string) => void) | undefined;
  onRevokeRequest?: ((awardId: string) => void) | undefined;
}

/** Fila memoizada (patrón StockIssueDraftLinesTable): solo re-renderiza con su fila. */
const AwardMatrixRowView = memo(function AwardMatrixRowView({
  row,
  columns,
  canEdit,
  quantityEditable,
  groupName,
  onToggleCell,
  onQuantityChange,
  onRevokeRequest,
}: AwardMatrixRowViewProps) {
  const lineId = row.purchaseRequestLineId;
  const productLabel = row.itemName.trim() || 'Sin nombre';
  const cellStates = columns.map((column) => row.cells[column.quoteId]?.state ?? 'sin-cotizar');
  const lockedAdjudicated = cellStates.includes('adjudicado');
  const lockedOrdered = cellStates.includes('ordenado');
  const locked = lockedAdjudicated || lockedOrdered;
  const quantityControlId = `award-matrix-qty-${lineId}`;

  return (
    <TableRow role="radiogroup" aria-label={productLabel}>
      <TableCell fixed>
        <p className="font-medium">{productLabel}</p>
        {row.sku.trim() ? (
          <p className="mt-0.5 font-mono text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {row.sku.trim()}
          </p>
        ) : null}
        <p className="mt-0.5 text-xs tabular-nums text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {formatInventoryQuantity(row.quantityRequested)}{' '}
          {getInventoryUnitOfMeasureLabelForQuantity(
            Number(row.quantityRequested),
            row.unitOfMeasure,
          )}
        </p>
      </TableCell>

      {columns.map((column) => {
        const cell = row.cells[column.quoteId];
        const state = cell?.state ?? 'sin-cotizar';
        const quoteLine = column.lines[lineId];

        if (state === 'sin-cotizar' || !quoteLine) {
          return (
            <TableCell key={column.quoteId}>
              <span
                role="img"
                aria-label="Sin cotizar"
                className="text-iwana-neutral-800 dark:text-iwana-neutral-300"
              >
                —
              </span>
            </TableCell>
          );
        }

        if (state === 'adjudicado' || state === 'ordenado') {
          return (
            <TableCell key={column.quoteId}>
              {state === 'adjudicado' ? (
                <Badge variant="success">Adjudicado</Badge>
              ) : (
                <Badge variant="neutral">Ordenado</Badge>
              )}
            </TableCell>
          );
        }

        const selected = state === 'seleccionado';
        return (
          <TableCell key={column.quoteId}>
            <Radio
              name={groupName}
              value={column.quoteId}
              aria-label={`Adjudicar ${productLabel} a ${column.supplierLabel}`}
              checked={selected}
              disabled={!canEdit}
              onChange={() => onToggleCell(lineId, column.quoteId)}
              label={
                <span className="font-medium tabular-nums">
                  {formatInventoryMoney(quoteLine.unitCost, column.currency)} / u.
                </span>
              }
              description={
                <>
                  <span className="block tabular-nums">
                    {formatInventoryMoney(quoteLine.lineAmount, column.currency)}
                  </span>
                  {cell?.cheapest === true ? (
                    <span className="mt-1 inline-block">
                      <Badge variant="lime">Más barato</Badge>
                    </span>
                  ) : null}
                </>
              }
            />
          </TableCell>
        );
      })}

      <TableCell>
        {locked ? (
          <span className="font-medium tabular-nums">
            {formatInventoryQuantity(row.awardedQuantity)}{' '}
            {getInventoryUnitOfMeasureLabelForQuantity(
              Number(row.awardedQuantity),
              row.unitOfMeasure,
            )}
          </span>
        ) : quantityEditable && canEdit ? (
          <Input
            id={quantityControlId}
            aria-label={`Cantidad adjudicada de ${productLabel}`}
            containerClassName="w-24"
            inputMode="decimal"
            value={row.awardedQuantity}
            onChange={(event) => onQuantityChange?.(lineId, event.target.value)}
          />
        ) : (
          <span className="space-y-1">
            <span className="block font-medium tabular-nums">
              {formatInventoryQuantity(row.awardedQuantity)}{' '}
              {getInventoryUnitOfMeasureLabelForQuantity(
                Number(row.awardedQuantity),
                row.unitOfMeasure,
              )}
            </span>
            <span className="block text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
              En este tipo de compra la adjudicación cubre la cantidad total.
            </span>
          </span>
        )}
        {lockedAdjudicated && onRevokeRequest && canEdit ? (
          <span className="mt-1 block">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Revocar adjudicación de ${productLabel}`}
              onClick={() => onRevokeRequest(lineId)}
            >
              Revocar
            </Button>
          </span>
        ) : null}
      </TableCell>
    </TableRow>
  );
});

export function AwardMatrixTable({
  rows,
  columns,
  canEdit,
  quantityEditable,
  onToggleCell,
  onToggleColumn,
  onQuantityChange,
  onRevokeRequest,
  splitLineIds,
}: AwardMatrixTableProps) {
  const groupPrefix = useId();

  return (
    <Card padding="none" className="overflow-hidden">
      <Table caption="Adjudicación por cotización" wide fixedColumn="narrow">
        <TableHeader>
          <TableRow>
            <TableHead fixed>Producto</TableHead>
            {columns.map((column) => {
              const check = resolveColumnCheckState(column, rows);
              return (
                <TableHead key={column.quoteId}>
                  <span className="block min-w-36 space-y-1">
                    <span className="block font-medium text-iwana-primary dark:text-white/90">
                      {column.supplierLabel}
                    </span>
                    <span className="block text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      {column.quoteNumber?.trim() || 'Sin número'} · {column.currency}
                    </span>
                    <span className="block text-xs tabular-nums text-iwana-primary dark:text-white/90">
                      {formatInventoryMoney(column.payableAmount, column.currency)}
                    </span>
                    <Checkbox
                      id={getAwardColumnControlId(column.quoteId)}
                      indeterminate={check.indeterminate}
                      aria-label={`Adjudicar productos libres a ${column.supplierLabel}`}
                      checked={check.checked}
                      disabled={!canEdit || check.freeCount === 0}
                      onChange={() => onToggleColumn(column.quoteId)}
                    />
                  </span>
                </TableHead>
              );
            })}
            <TableHead>Cantidad adjudicada</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <AwardMatrixRowView
              key={row.purchaseRequestLineId}
              row={row}
              columns={columns}
              canEdit={canEdit}
              quantityEditable={quantityEditable}
              groupName={`${groupPrefix}-row-${row.purchaseRequestLineId}`}
              onToggleCell={onToggleCell}
              {...(onQuantityChange ? { onQuantityChange } : {})}
              {...(onRevokeRequest && !splitLineIds?.has(row.purchaseRequestLineId)
                ? { onRevokeRequest }
                : {})}
            />
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell fixed>Subtotal</TableCell>
            {columns.map((column) => {
              let markedCount = 0;
              let totalCents = 0;
              for (const row of rows) {
                if (row.cells[column.quoteId]?.state !== 'seleccionado') {
                  continue;
                }
                const quoteLine = column.lines[row.purchaseRequestLineId];
                if (!quoteLine) {
                  continue;
                }
                markedCount += 1;
                // Céntimos exactos (decimal-cents): el mismo criterio que la
                // barra de resumen, para que ambas vistas nunca discrepen.
                totalCents += decimalStringToCents(quoteLine.lineAmount);
              }
              const productWord = markedCount === 1 ? 'producto' : 'productos';
              return (
                <TableCell key={column.quoteId}>
                  <span className="block text-xs tabular-nums">
                    {markedCount} {productWord} ·{' '}
                    {formatInventoryMoney(formatCentsAsDecimal2(totalCents), column.currency)}
                  </span>
                </TableCell>
              );
            })}
            <TableCell aria-hidden="true" />
          </TableRow>
        </TableFooter>
      </Table>
    </Card>
  );
}
