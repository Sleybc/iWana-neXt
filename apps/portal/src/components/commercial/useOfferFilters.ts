'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  applyOfferAtRisk,
  applyOfferState,
  parseOfferAtRisk,
  parseOfferState,
  type OfferState,
} from '@/components/commercial/commercial-offer-params';

/** Estado y «En riesgo» de Combos o Promociones, leídos y escritos en la URL de la pantalla. */
export function useOfferFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const offerState = parseOfferState(searchParams.get('state'));
  const atRisk = parseOfferAtRisk(searchParams);

  const write = (mutate: (params: URLSearchParams) => void) => {
    const next = new URLSearchParams(searchParams.toString());
    mutate(next);
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  return {
    offerState,
    atRisk,
    setOfferState: (state: OfferState) => write((params) => applyOfferState(params, state)),
    setAtRisk: (next: boolean) => write((params) => applyOfferAtRisk(params, next)),
    clearFilters: () =>
      write((params) => {
        applyOfferState(params, 'all');
        applyOfferAtRisk(params, false);
      }),
  };
}
