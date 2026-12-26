import type { PurchaseRequestLineAward, SupplierQuote, SupplierQuoteLine } from '@iwana/db';

type EstimateQuote = Pick<SupplierQuote, 'amount' | 'shippingCost' | 'currency'>;
type EstimateAward = Pick<
  PurchaseRequestLineAward,
  'purchaseRequestLineId' | 'supplierQuoteId' | 'awardedQuantity' | 'unitCost'
>;
type EstimateQuoteLine = Pick<
  SupplierQuoteLine,
  'purchaseRequestLineId' | 'supplierQuoteId' | 'unitCost'
>;

/**
 * Monto estimado de una solicitud, para la política de aprobación y las consultas: lo adjudicado
 * si ya tiene adjudicaciones; si no, la oferta más alta de un solo proveedor (importe más envío).
 */
export function resolvePurchaseRequestEstimate(
  quotes: readonly EstimateQuote[],
  awards: readonly EstimateAward[] = [],
  quoteLines: readonly EstimateQuoteLine[] = [],
): number {
  const amounts =
    awards.length > 0
      ? awards.map((award) => {
          // Las adjudicaciones anteriores a la migración 128 no guardaron su costo.
          const unitCost =
            award.unitCost ??
            quoteLines.find(
              (line) =>
                line.supplierQuoteId === award.supplierQuoteId &&
                line.purchaseRequestLineId === award.purchaseRequestLineId,
            )?.unitCost;
          return Number(award.awardedQuantity) * Number(unitCost ?? 0);
        })
      : quotes.map((quote) => Number(quote.amount ?? 0) + Number(quote.shippingCost ?? 0));

  // atajo: con ofertas en varias monedas se suman sin convertir, cuando exista una tasa se comparan.
  const addUp = awards.length > 0 || new Set(quotes.map((quote) => quote.currency)).size > 1;
  const estimate = addUp
    ? amounts.reduce((total, amount) => total + amount, 0)
    : Math.max(0, ...amounts);
  return Number(estimate.toFixed(2));
}
