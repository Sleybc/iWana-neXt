/**
 * Umbrales de «ofertas en riesgo»: una sola definición para la API (listas `offerStatus=expiring`
 * y resumen del tablero) y el portal. Un cambio aquí cambia ambas cifras a la vez.
 */

/** Una oferta activa está por vencer si su fin de vigencia cae dentro de estos días. */
export const COMMERCIAL_EXPIRING_WINDOW_DAYS = 7;
/** Una promoción está cerca del límite si gastó al menos esta fracción de sus usos. */
export const COMMERCIAL_NEAR_USE_RATIO = 0.8;
/** Una promoción está cerca del límite si le quedan estos usos o menos. */
export const COMMERCIAL_NEAR_USE_REMAINING = 2;
