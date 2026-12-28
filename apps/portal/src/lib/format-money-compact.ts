const amountFormat = new Intl.NumberFormat('es-CO', {
  maximumFractionDigits: 1,
  // `true` separa miles también con cuatro cifras («3.483 M»).
  useGrouping: true,
});

const fullFormat = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
});

/** Desde este valor (ya redondeado a pesos) el importe se abrevia. */
const COMPACT_FROM = 100_000;

export function isCompactMoney(value: number): boolean {
  return Math.abs(Math.round(value)) >= COMPACT_FROM;
}

/**
 * Importe en pesos abreviado para una tarjeta de indicador (contrato DS §3.33, fila «Importes»):
 * completo hasta 99.999, «$ 999 mil», «$ 48,3 M» y sin decimal desde 100 M o en negativo.
 * Se redondea antes de elegir el tramo. `null` = sin dato.
 */
export function formatMoneyCompact(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const pesos = Math.round(value);
  if (!isCompactMoney(pesos)) return fullFormat.format(pesos === 0 ? 0 : pesos);

  const size = Math.abs(pesos);
  const sign = pesos < 0 ? '-' : '';
  const thousands = Math.round(size / 1_000);
  if (thousands < 1_000) return `${sign}$\u00a0${amountFormat.format(thousands)}\u00a0mil`;

  const tenths = Math.round(size / 100_000) / 10;
  const millions = pesos < 0 || tenths >= 100 ? Math.round(size / 1_000_000) : tenths;
  return `${sign}$\u00a0${amountFormat.format(millions)}\u00a0M`;
}
