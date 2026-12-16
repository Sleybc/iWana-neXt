/** Estrato válido: entero 1–6 (mismo rango que `subscribers_stratum_check`). */
export function isValidStratum(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 6;
}
