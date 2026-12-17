const UUID_PARTS = /^([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})$/u;

/**
 * Forma canónica (recortada, minúsculas, con guiones) de una referencia a un titular del CRM, o
 * `null` si no tiene forma de UUID. Las referencias de otros módulos son texto libre: comparar sin
 * normalizar deja pasar mayúsculas, espacios o un UUID sin guiones como si fueran otro titular.
 */
export function canonicalTitularId(id: string): string | null {
  const parts = UUID_PARTS.exec(id.trim().toLowerCase());
  return parts ? parts.slice(1).join('-') : null;
}
