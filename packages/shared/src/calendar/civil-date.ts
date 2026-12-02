/** Colombia no tiene horario de verano: America/Bogota es UTC-5 todo el año. */
const BOGOTA_OFFSET_MS = -5 * 60 * 60 * 1000;

/**
 * Fecha civil `YYYY-MM-DD` en America/Bogota. Es la fecha con la que se escribe y se evalúa la
 * vigencia de las asignaciones de acceso (ADR-120 B8-4): una sola para el predicado, su gemelo
 * SQL y quien escribe `valid_from`.
 */
export function bogotaCivilDate(now: Date = new Date()): string {
  return new Date(now.getTime() + BOGOTA_OFFSET_MS).toISOString().slice(0, 10);
}
