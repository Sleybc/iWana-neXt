type Row = Record<string, unknown>;

/**
 * Regla del servidor para el estado inicial de una orden: nace aprobada solo si cada línea sale de
 * una adjudicación con cotización de esa solicitud, con su proveedor y su precio.
 */
export function initialPurchaseOrderStatus(
  state: { purchaseAwards: Row[]; supplierQuotes: Row[] },
  purchaseRequestId: unknown,
  partyRefId: unknown,
  lines: Row[],
): 'APPROVED' | 'PENDING_APPROVAL' {
  const quoted = lines.every((line) => {
    const award = state.purchaseAwards.find(
      (entry) =>
        line.purchaseRequestLineId != null &&
        entry.purchaseRequestLineId === line.purchaseRequestLineId &&
        entry.awardedPartyRefId === partyRefId,
    );
    const quote = state.supplierQuotes.find(
      (entry) =>
        award?.supplierQuoteId != null &&
        entry.id === award.supplierQuoteId &&
        entry.purchaseRequestId === purchaseRequestId &&
        entry.partyRefId === partyRefId,
    );
    const quoteLine = ((quote?.lines as Row[] | undefined) ?? []).find(
      (entry) => entry.purchaseRequestLineId === line.purchaseRequestLineId,
    );
    return quoteLine != null && Number(quoteLine.unitCost) === Number(award?.unitCost);
  });
  return quoted ? 'APPROVED' : 'PENDING_APPROVAL';
}
