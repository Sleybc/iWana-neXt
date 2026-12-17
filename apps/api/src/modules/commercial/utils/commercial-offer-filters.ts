import {
  COMMERCIAL_EXPIRING_WINDOW_DAYS,
  COMMERCIAL_NEAR_USE_RATIO,
  COMMERCIAL_NEAR_USE_REMAINING,
} from '@iwana/shared';

/**
 * Criterios de «por vencer» / cerca de límite de usos. Los umbrales viven en `@iwana/shared`;
 * aquí queda la única definición SQL, usada por las listas (`offerStatus=expiring`) y por el
 * resumen del tablero, para que «Ofertas en riesgo» y la lista cuenten lo mismo.
 * Solo cuentan ofertas activas y ya iniciadas: una oferta futura se muestra como «Programada».
 */

/** Marcadores de los cuatro parámetros: nombrados en TypeORM (`:x`) o posicionales (`$n`). */
export interface OfferRiskPlaceholders {
  now: string;
  windowEnd: string;
  nearUseRatio: string;
  nearUseRemaining: string;
}

const NAMED_PLACEHOLDERS: OfferRiskPlaceholders = {
  now: ':offerNow',
  windowEnd: ':offerWindowEnd',
  nearUseRatio: ':nearUseRatio',
  nearUseRemaining: ':nearUseRemaining',
};

export function commercialExpiringWindowEnd(now: Date = new Date()): Date {
  return new Date(now.getTime() + COMMERCIAL_EXPIRING_WINDOW_DAYS * 24 * 60 * 60 * 1000);
}

/** Combo activo, ya iniciado, con fin de vigencia dentro de la ventana. */
export function bundleExpiringSql(alias: string, p: OfferRiskPlaceholders): string {
  return `(
    ${alias}.is_active = true
    AND ${alias}.valid_from <= ${p.now}
    AND ${alias}.valid_to IS NOT NULL
    AND ${alias}.valid_to >= ${p.now}
    AND ${alias}.valid_to <= ${p.windowEnd}
  )`;
}

/** Promoción activa, ya iniciada, con fin de vigencia dentro de la ventana y usos disponibles. */
export function promotionExpiringSoonSql(alias: string, p: OfferRiskPlaceholders): string {
  return `(
    ${alias}.is_active = true
    AND ${alias}.valid_from <= ${p.now}
    AND ${alias}.valid_to >= ${p.now}
    AND ${alias}.valid_to <= ${p.windowEnd}
    AND (${alias}.max_uses IS NULL OR ${alias}.current_uses < ${alias}.max_uses)
  )`;
}

/** Promoción activa y vigente cerca de agotar sus usos. */
export function promotionNearUseSql(alias: string, p: OfferRiskPlaceholders): string {
  return `(
    ${alias}.is_active = true
    AND ${alias}.valid_from <= ${p.now}
    AND ${alias}.valid_to >= ${p.now}
    AND ${alias}.max_uses IS NOT NULL
    AND ${alias}.current_uses < ${alias}.max_uses
    AND (
      (${alias}.current_uses::numeric / ${alias}.max_uses::numeric) >= ${p.nearUseRatio}
      OR (${alias}.max_uses - ${alias}.current_uses) <= ${p.nearUseRemaining}
    )
  )`;
}

/** Promoción «por vencer»: vigencia en la ventana O cerca del límite de usos. */
export function promotionExpiringSql(alias: string, p: OfferRiskPlaceholders): string {
  return `(${promotionExpiringSoonSql(alias, p)} OR ${promotionNearUseSql(alias, p)})`;
}

/** Predicado SQL TypeORM para combos por vencer. */
export const BUNDLE_EXPIRING_SQL = bundleExpiringSql('bundle', NAMED_PLACEHOLDERS);

/** Predicado SQL TypeORM para promociones por vencer. */
export const PROMOTION_EXPIRING_SQL = promotionExpiringSql('promo', NAMED_PLACEHOLDERS);

export function commercialExpiringParams(now: Date = new Date()): {
  offerNow: Date;
  offerWindowEnd: Date;
  nearUseRatio: number;
  nearUseRemaining: number;
} {
  return {
    offerNow: now,
    offerWindowEnd: commercialExpiringWindowEnd(now),
    nearUseRatio: COMMERCIAL_NEAR_USE_RATIO,
    nearUseRemaining: COMMERCIAL_NEAR_USE_REMAINING,
  };
}

/** Estado de un listado de ofertas: sin parámetro rige `active` (la respuesta histórica). */
export const COMMERCIAL_OFFER_ACTIVE_STATE_VALUES = ['active', 'inactive', 'all'] as const;
export type CommercialOfferActiveState = (typeof COMMERCIAL_OFFER_ACTIVE_STATE_VALUES)[number];

/** Condición SQL del estado pedido; `null` con `all` (sin filtro). */
export function offerActiveStateSql(
  alias: string,
  state: CommercialOfferActiveState = 'active',
): string | null {
  if (state === 'all') return null;
  return `${alias}.is_active = ${state === 'active' ? 'true' : 'false'}`;
}
