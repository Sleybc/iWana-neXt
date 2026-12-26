'use client';

import { useId } from 'react';
import { Badge, Button, Card, CardContent } from '@iwana/ui';
import type { AwardSupplierSummary } from '@iwana/shared';
import { formatInventoryMoney } from './inventory-labels';
import { AWARD_EMPTY_SELECTION_MESSAGE } from './award-matrix';

/**
 * Resumen en vivo de la adjudicación (MOD12 Compras, Fase 30, track FE-2).
 *
 * Contrato congelado: spec 2026-09-11 §5.2 (props exactas) + §4.4 (contenido).
 * Superficie `Card variant="soft"` como en `PurchaseSelectionBar`, con
 * `role="status"` y `aria-live="polite"`.
 *
 * La frase «Se generarán N órdenes de compra» replica palabra por palabra la
 * cita de la spec §4.4 (el drawer batch de `PurchaseOrderDrawer` dice
 * «Se generarán N órdenes (una por proveedor adjudicado)…»: la barra usa la
 * cita literal de la spec, con la misma pluralización orden/órdenes).
 */

export interface AwardSelectionBarProps {
  summaries: AwardSupplierSummary[];
  pendingCount: number;
  totalCount: number;
  /** Con monedas mixtas los totales van separados por moneda (spec §6.3). */
  currencyMixed: boolean;
  submitting: boolean;
  onSubmit: () => void;
  onSaveOnly: () => void;
  /**
   * Razón contextual con cero selecciones (prop aditiva FE-3): el panel la
   * calcula vía `getAwardEmptySelectionNotice` porque «nada marcado» con todas
   * las filas bloqueadas no se resuelve con los conteos de esta barra. Sin
   * valor aplica el mensaje de selección vacía.
   */
  emptySelectionNotice?: string | undefined;
  /** Algo marcado que no se puede enviar (p. ej. cantidad ilegible): bloquea y lo explica. */
  blockingNotice?: string | undefined;
}

function formatSupplierPill(summary: AwardSupplierSummary): string {
  const productWord = summary.productCount === 1 ? 'producto' : 'productos';
  const totals = summary.totalsByCurrency
    .map((entry) => formatInventoryMoney(entry.total, entry.currency))
    .join(' · ');
  return `${summary.supplierLabel} · ${summary.productCount} ${productWord} · ${totals}`;
}

export function AwardSelectionBar({
  summaries,
  pendingCount,
  totalCount,
  currencyMixed,
  submitting,
  onSubmit,
  onSaveOnly,
  emptySelectionNotice,
  blockingNotice,
}: AwardSelectionBarProps) {
  const reasonId = useId();
  const awardedCount = totalCount - pendingCount;
  const hasSelection = summaries.length > 0;
  const orderCount = summaries.length;
  const orderWord = orderCount === 1 ? 'orden' : 'órdenes';
  const pendingWord = pendingCount === 1 ? 'pendiente' : 'pendientes';
  const controlsDisabled = !hasSelection || submitting || Boolean(blockingNotice);
  const reasonText = blockingNotice ?? emptySelectionNotice ?? AWARD_EMPTY_SELECTION_MESSAGE;

  return (
    <Card variant="soft" density="compact" className="mt-3">
      <CardContent className="flex flex-col gap-2">
        <span
          role="status"
          aria-live="polite"
          className="text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300"
        >
          {awardedCount} de {totalCount}{' '}
          {totalCount === 1 ? 'producto adjudicado' : 'productos adjudicados'} · {pendingCount}{' '}
          {pendingWord}
        </span>

        {hasSelection ? (
          <ul aria-label="Totales por proveedor" className="flex flex-wrap items-center gap-2">
            {summaries.map((summary) => (
              <li key={summary.supplierPartyRefId}>
                <Badge variant="neutral" size="md">
                  {formatSupplierPill(summary)}
                </Badge>
              </li>
            ))}
          </ul>
        ) : null}

        {hasSelection ? (
          <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            Se generarán {orderCount} {orderWord} de compra
            {currencyMixed ? ' · totales separados por moneda' : null}
          </p>
        ) : null}

        <span className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            loading={submitting}
            disabled={controlsDisabled}
            aria-describedby={controlsDisabled && !submitting ? reasonId : undefined}
            onClick={onSubmit}
          >
            Adjudicar y continuar
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={controlsDisabled}
            aria-describedby={controlsDisabled && !submitting ? reasonId : undefined}
            onClick={onSaveOnly}
          >
            Guardar adjudicación
          </Button>
        </span>

        {controlsDisabled && !submitting ? (
          <p id={reasonId} className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {reasonText}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
