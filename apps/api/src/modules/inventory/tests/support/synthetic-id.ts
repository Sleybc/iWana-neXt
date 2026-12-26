import { createHash } from 'node:crypto';

/** UUID fijo para un nombre: los esquemas exigen el formato y la prueba conserva el nombre. */
export function syntheticId(name: string): string {
  const hex = createHash('sha256').update(name).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}
