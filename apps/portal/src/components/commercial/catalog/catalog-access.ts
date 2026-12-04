/**
 * Escrituras del catálogo por permiso (ADR-120 ola 6, D-5): la estructura va a `PATCH /catalog`
 * (`commercial.catalog.manage`) y el precio a `POST /catalog/:id/prices` (`commercial.pricing.manage`).
 * Cada clave envía solo lo suyo; crear exige ambas, porque registra estructura y precio.
 */
const PRICE_KEYS = ['basePrice', 'installationFee'] as const;

export function restrictCatalogUpdate<T extends { basePrice?: number; installationFee?: number }>(
  payload: T,
  allow: { structure: boolean; price: boolean },
): Partial<T> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (value === undefined) continue;
    const isPrice = (PRICE_KEYS as readonly string[]).includes(key);
    if (isPrice ? allow.price : allow.structure) result[key] = value;
  }
  return result as Partial<T>;
}
