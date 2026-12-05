import { randomUUID } from 'node:crypto';

/**
 * Documento CC sintético solo con dígitos: la conversión normaliza la CC a dígitos y rechaza
 * (400) un documento sin ninguno, así que un sufijo con letras la tumbaba al azar.
 */
export function syntheticCcDocument(): string {
  return String(Number.parseInt(randomUUID().slice(0, 8), 16)).padStart(10, '1');
}
