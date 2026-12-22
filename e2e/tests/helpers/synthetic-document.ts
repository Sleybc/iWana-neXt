import { randomUUID } from 'node:crypto';

/**
 * Documento CC sintético solo con dígitos: la conversión normaliza la CC a dígitos y rechaza
 * (400) un documento sin ninguno, así que un sufijo con letras la tumbaba al azar.
 */
export function syntheticCcDocument(): string {
  return String(Number.parseInt(randomUUID().slice(0, 8), 16)).padStart(10, '1');
}

/**
 * Para sufijos aleatorios en textos libres con filtro de datos personales (`safeTextField`):
 * rechaza «cc» + 6 dígitos, que un sufijo forma a veces. Cada dígito pasa a una letra g-p,
 * así que un sufijo hexadecimal sigue siendo único.
 */
export function withoutDigits(value: string): string {
  return value.replace(/\d/gu, (digit) => 'ghijklmnop'[Number(digit)]!);
}
