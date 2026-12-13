'use client';

import type {
  InventoryItemRecord,
  PurchaseRequestLineRecord,
  SupplierQuoteRecord,
} from '@/lib/api-client';
import { Button, Card, CardContent, DescriptionItem, DescriptionList } from '@iwana/ui';
import {
  formatInventoryDateOnly,
  formatInventoryMoney,
  getSupplierDisplayLabel,
} from './inventory-labels';
import {
  QUOTE_TAX_NO_INVOICE_COPY,
  getQuoteTaxVisibleLabel,
  inferQuoteTaxEffect,
  resolveQuoteOfferTotal,
  resolveQuotePayableAmount,
  resolveQuoteShippingArrangement,
} from './quote-tax-calc';
import { getQuoteShippingVisibleLabel } from './QuoteShippingFields';
import { QuoteShippingArrangement } from '@iwana/shared';

interface QuoteComparisonPanelProps {
  quotes: SupplierQuoteRecord[];
  supplierLabels?: Record<string, string>;
  selectedQuoteId?: string | null;
  onSelectQuote?: (quoteId: string) => void;
  onEditQuote?: (quoteId: string) => void;
  canEditQuote?: (quoteId: string) => boolean;
  /**
   * Líneas de la solicitud + catálogo (opcionales, compatibles hacia atrás):
   * con ambas, cada línea de cotización muestra nombre y SKU del producto
   * (spec §10: hoy lista precios sin decir de qué producto son).
   */
  requestLines?: PurchaseRequestLineRecord[];
  items?: InventoryItemRecord[];
  /**
   * Salto a la matriz con esa columna enfocada (spec §10, patrón
   * `line-focus.ts`): el padre cambia al tab Adjudicación y enfoca el
   * control de columna de la cotización.
   */
  onAwardQuote?: (quoteId: string) => void;
}

/** Nombre y SKU del producto de una línea de cotización, sin ids crudos. */
function getQuoteLineProductLabel(
  purchaseRequestLineId: string,
  requestLines: PurchaseRequestLineRecord[] | undefined,
  items: InventoryItemRecord[] | undefined,
): string | null {
  const requestLine = requestLines?.find((line) => line.id === purchaseRequestLineId);
  if (!requestLine) {
    return null;
  }
  if (requestLine.freeTextDescription?.trim()) {
    return requestLine.freeTextDescription.trim();
  }
  if (requestLine.inventoryItemId) {
    const item = items?.find((entry) => entry.id === requestLine.inventoryItemId);
    if (item) {
      return `${item.name} · ${item.sku}`;
    }
  }
  return 'Producto de la solicitud';
}

function toNumeric(value: string | number | null | undefined): number {
  if (typeof value === 'number') {
    return value;
  }
  return Number.parseFloat(value ?? '0') || 0;
}

export function QuoteComparisonPanel({
  quotes,
  supplierLabels,
  selectedQuoteId,
  onSelectQuote,
  onEditQuote,
  canEditQuote,
  requestLines,
  items,
  onAwardQuote,
}: QuoteComparisonPanelProps) {
  if (quotes.length === 0) {
    return (
      <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-300">
        Aún no hay cotizaciones registradas.
      </p>
    );
  }

  const orderedQuotes = [...quotes].sort(
    (a, b) => resolveQuoteOfferTotal(a) - resolveQuoteOfferTotal(b),
  );

  return (
    <div className="space-y-3">
      <p className="text-xs text-iwana-secondary-700 dark:text-iwana-secondary-400">
        {QUOTE_TAX_NO_INVOICE_COPY}
      </p>
      {orderedQuotes.map((quote) => {
        const shipping = toNumeric(quote.shippingCost);
        const products = toNumeric(quote.amount);
        const payable = resolveQuotePayableAmount(quote);
        const arrangement = resolveQuoteShippingArrangement(quote);
        const offerTotal = resolveQuoteOfferTotal(quote);
        const supplierName = getSupplierDisplayLabel(quote.partyRefId, supplierLabels);
        const activeTaxes = (quote.taxes ?? []).filter((tax) => tax.applies !== false);
        return (
          <Card key={quote.id} variant={selectedQuoteId === quote.id ? 'active' : 'default'}>
            <CardContent className="@container space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-medium text-iwana-primary dark:text-white/90">
                    {supplierName}
                  </p>
                  <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    {quote.quoteNumber} · Válida hasta {formatInventoryDateOnly(quote.validUntil)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-semibold tabular-nums text-iwana-primary dark:text-white/90">
                    {formatInventoryMoney(payable)}
                  </p>
                  <p className="text-xs text-iwana-secondary-700 dark:text-iwana-secondary-400">
                    Neto a pagar
                  </p>
                </div>
              </div>
              <DescriptionList>
                <DescriptionItem label="Base" numeric>
                  {formatInventoryMoney(products)}
                </DescriptionItem>
                {activeTaxes.map((tax) => {
                  const effect = tax.effect ?? inferQuoteTaxEffect(tax.code);
                  const label = getQuoteTaxVisibleLabel(tax);
                  return (
                    <DescriptionItem
                      key={`${quote.id}-${label}-${tax.taxAmount}`}
                      label={label}
                      numeric
                    >
                      {effect === 'ADD'
                        ? formatInventoryMoney(tax.taxAmount)
                        : `− ${formatInventoryMoney(tax.taxAmount)}`}
                    </DescriptionItem>
                  );
                })}
                <DescriptionItem label="Envío" numeric>
                  {getQuoteShippingVisibleLabel(arrangement, shipping)}
                </DescriptionItem>
                {arrangement === QuoteShippingArrangement.PAY_CARRIER && shipping > 0 ? (
                  <DescriptionItem label="Total de la oferta" numeric>
                    {formatInventoryMoney(offerTotal)}
                  </DescriptionItem>
                ) : null}
              </DescriptionList>
              {quote.lines && quote.lines.length > 0 ? (
                <ul className="space-y-1 border-t border-line-subtle pt-3 text-xs text-iwana-secondary-700 dark:text-iwana-secondary-400">
                  {quote.lines.map((line) => {
                    const productLabel = getQuoteLineProductLabel(
                      line.purchaseRequestLineId,
                      requestLines,
                      items,
                    );
                    return (
                      <li key={line.id} className="flex flex-wrap justify-between gap-2">
                        <span>
                          {productLabel ? (
                            <span className="font-medium">{productLabel} · </span>
                          ) : null}
                          Cantidad {line.quantity} · Costo unitario{' '}
                          <span className="tabular-nums">
                            {formatInventoryMoney(line.unitCost)}
                          </span>
                        </span>
                        <span className="font-medium tabular-nums text-iwana-primary dark:text-white/90">
                          {formatInventoryMoney(line.lineAmount)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {onSelectQuote || onEditQuote || onAwardQuote ? (
                <div className="flex flex-wrap items-center gap-2">
                  {onSelectQuote ? (
                    <Button type="button" variant="link" onClick={() => onSelectQuote(quote.id)}>
                      Usar esta cotización
                    </Button>
                  ) : null}
                  {onEditQuote && (canEditQuote ? canEditQuote(quote.id) : true) ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      aria-label={`Modificar cotización de ${supplierName}`}
                      onClick={() => onEditQuote(quote.id)}
                    >
                      Modificar cotización
                    </Button>
                  ) : null}
                  {onAwardQuote ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      aria-label={`Adjudicar productos de esta cotización de ${supplierName}`}
                      onClick={() => onAwardQuote(quote.id)}
                    >
                      Adjudicar productos de esta cotización
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
