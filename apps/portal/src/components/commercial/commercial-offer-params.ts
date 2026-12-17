/**
 * Filtros de la URL de Combos y Promociones (contrato DS §3.40 «Ola 3»): `state=active|inactive`
 * (ausente = todos) y `status=expiring` para «En riesgo». Lee también el `offerStatus=expiring`
 * canónico anterior, pero al escribir deja solo `status`.
 */
import type { CommercialOfferStateParam } from '@/lib/api-client';

export type OfferState = CommercialOfferStateParam;

export function parseOfferState(value: string | null | undefined): OfferState {
  return value === 'active' || value === 'inactive' ? value : 'all';
}

export function parseOfferAtRisk(params: URLSearchParams): boolean {
  return params.get('status') === 'expiring' || params.get('offerStatus') === 'expiring';
}

export function applyOfferState(params: URLSearchParams, state: OfferState): void {
  if (state === 'all') params.delete('state');
  else params.set('state', state);
}

export function applyOfferAtRisk(params: URLSearchParams, atRisk: boolean): void {
  params.delete('offerStatus');
  if (atRisk) params.set('status', 'expiring');
  else params.delete('status');
}
