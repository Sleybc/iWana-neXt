// atajo: offset fijo UTC-5 (Colombia sin horario de verano desde 1993); revisar si lo adopta.
const BOGOTA_OFFSET_MS = -5 * 60 * 60 * 1000;
/** Tope del CR del CUN: 10 dígitos. */
export const MAX_PQR_CUN_SEQ = 9_999_999_999;

/** Año calendario en America/Bogota: el CR del CUN se reinicia el 1 de enero a las 00:00 allí. */
export function bogotaYear(at: Date): number {
  return new Date(at.getTime() + BOGOTA_OFFSET_MS).getUTCFullYear();
}

export function isValidPqrOperatorCode(code: string): boolean {
  return /^\d{4}$/u.test(code);
}

/** CUN = IO (4, lo asigna la SIC) + AA (2, año de radicación) + CR (10, consecutivo anual). */
export function composePqrCun(operatorCode: string, year: number, seq: number): string {
  if (!isValidPqrOperatorCode(operatorCode)) throw new Error('IO del CUN inválido: 4 dígitos.');
  if (!Number.isInteger(seq) || seq < 1 || seq > MAX_PQR_CUN_SEQ)
    throw new Error('Consecutivo del CUN fuera de rango.');
  return `${operatorCode}${String(year % 100).padStart(2, '0')}${String(seq).padStart(10, '0')}`;
}
