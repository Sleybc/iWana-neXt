import { EntityManager } from 'typeorm';
import { CustomerSegment } from '@iwana/shared';
import { CatalogPriceHistory } from '../entities/catalog-price-history.entity';

/**
 * Regla única segmento → precio: cada ítem tiene un precio base para todos los segmentos, que es
 * el registro vigente RESIDENTIAL (el portal solo publica ese). Un precio vigente propio del
 * segmento prevalece como excepción. Sin ninguno de los dos no hay precio (falla cerrado).
 */
export const BASE_PRICE_SEGMENT = CustomerSegment.RESIDENTIAL;

/** El valor del segmento si existe; si no, el del precio base. */
export function pickSegmentValue<T>(
  bySegment: ReadonlyMap<CustomerSegment, T>,
  segment: CustomerSegment,
): T | undefined {
  return bySegment.get(segment) ?? bySegment.get(BASE_PRICE_SEGMENT);
}

/** Precio vigente del ítem para el segmento (o el base), solo del tenant; null si no hay. */
export async function findCurrentPrice(
  manager: EntityManager,
  tenantId: string,
  itemId: string,
  segment: CustomerSegment,
): Promise<CatalogPriceHistory | null> {
  const find = (customerSegment: CustomerSegment) =>
    manager.findOne(CatalogPriceHistory, {
      where: { itemId, tenantId, customerSegment, isCurrent: true },
    });
  const own = await find(segment);
  if (own || segment === BASE_PRICE_SEGMENT) return own;
  return find(BASE_PRICE_SEGMENT);
}

/** De filas vigentes de varios ítems y segmentos, deja una por ítem aplicando la regla. */
export function preferSegmentPrice<T extends { itemId: string; customerSegment: CustomerSegment }>(
  rows: T[],
  segment: CustomerSegment,
): Map<string, T> {
  const byItem = new Map<string, Map<CustomerSegment, T>>();
  for (const row of rows) {
    const bySegment = byItem.get(row.itemId) ?? new Map<CustomerSegment, T>();
    bySegment.set(row.customerSegment, row);
    byItem.set(row.itemId, bySegment);
  }
  const picked = new Map<string, T>();
  for (const [itemId, bySegment] of byItem) {
    const row = pickSegmentValue(bySegment, segment);
    if (row) picked.set(itemId, row);
  }
  return picked;
}

/**
 * Cola SQL de una subconsulta escalar sobre `catalog_price_history` (alias `a`): el vigente del
 * segmento `segParam` o, en su defecto, el del base `baseParam`. El llamante filtra ítem y tenant.
 */
export function segmentPriceTailSql(a: string, segParam: string, baseParam: string): string {
  return `AND ${a}.customer_segment IN (${segParam}, ${baseParam}) AND ${a}.is_current = true
                  ORDER BY (${a}.customer_segment = ${segParam}) DESC, ${a}.valid_from DESC LIMIT 1`;
}
