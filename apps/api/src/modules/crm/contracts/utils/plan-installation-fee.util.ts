/** Un plan del catálogo de MOD06 es un UUID; los identificadores heredados no lo son. */
export const CONTRACT_PLAN_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * Decimal estricto no negativo (mismo criterio que `isBillablePriceText` de facturación; no se
 * importa de `billing/generation` por el boundary): rechaza espacios, hexadecimal y exponente.
 */
export function parseBillableAmount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== 'string' || !/^\d+(\.\d+)?$/u.test(value)) return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

/**
 * Contrato migrado de UISP que ya estaba instalado: la importación marca la copia solo en los
 * estados distintos de borrador, y el lote de importación lo confirma. Nunca se exime a un
 * contrato creado en el sistema.
 */
export function isUispImported(
  copy: Record<string, unknown> | null | undefined,
  importBatchId: string | null | undefined,
): boolean {
  return copy?.importedFrom === 'UISP' && importBatchId != null;
}

/**
 * Instalación pactada efectiva de un contrato: `installation_fee` y, si es null, la de la copia
 * del plan. Un contrato importado de UISP sin `installation_fee` no cobra instalación (decisión
 * del dueño, M-2; en borrador sí se cobra). Null si no hay ninguna válida.
 */
export function agreedInstallationFee(
  installationFee: number | string | null | undefined,
  copy: Record<string, unknown> | null | undefined,
  importBatchId: string | null | undefined,
): { amount: number; source: 'CONTRACT' | 'PLAN_SNAPSHOT' } | null {
  if (installationFee != null) {
    const amount = parseBillableAmount(installationFee);
    return amount == null ? null : { amount, source: 'CONTRACT' };
  }
  if (isUispImported(copy, importBatchId)) return null;
  const amount = parseBillableAmount(copy?.installationFee);
  return amount == null ? null : { amount, source: 'PLAN_SNAPSHOT' };
}
