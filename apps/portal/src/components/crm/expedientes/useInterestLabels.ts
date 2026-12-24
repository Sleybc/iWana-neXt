'use client';

import { useEffect, useState } from 'react';
import { commercialApi } from '@/lib/api-client';
import { getCachedExpedienteResource } from './expediente-detail-cache';

export interface InterestIds {
  interestedPlanId: string | null;
  additionalProductIds?: string[] | null;
  additionalServiceIds?: string[] | null;
}

const clean = (ids: string[] | null | undefined) =>
  (ids ?? []).map((id) => id.trim()).filter(Boolean);

/** Nombres del plan y de los adicionales; nunca el identificador. */
export function useInterestLabels(tenantScope: string, interest: InterestIds) {
  const planId = interest.interestedPlanId?.trim() || null;
  const productKey = clean(interest.additionalProductIds).join(',');
  const serviceKey = clean(interest.additionalServiceIds).join(',');
  const [names, setNames] = useState<Record<string, string | null>>({});

  useEffect(() => {
    let cancelled = false;
    const resolve = async (id: string, key: string, load: () => Promise<{ name: string }>) => {
      const name = await getCachedExpedienteResource(tenantScope, key, load)
        .then((item) => item.name?.trim() || null)
        .catch(() => null);
      if (!cancelled) setNames((current) => ({ ...current, [id]: name }));
    };
    if (planId) {
      void resolve(planId, `catalog:plan:${planId}`, () => commercialApi.getPlanById(planId));
    }
    for (const id of [...productKey.split(','), ...serviceKey.split(',')].filter(Boolean)) {
      void resolve(id, `catalog:item:${id}`, () => commercialApi.getCatalogItemById(id));
    }
    return () => {
      cancelled = true;
    };
  }, [planId, productKey, serviceKey, tenantScope]);

  const label = (id: string, fallback: string) =>
    id in names ? (names[id] ?? fallback) : 'Cargando…';

  return {
    plan: planId ? label(planId, 'Plan no disponible') : null,
    products: productKey ? productKey.split(',').map((id) => label(id, 'No disponible')) : [],
    services: serviceKey ? serviceKey.split(',').map((id) => label(id, 'No disponible')) : [],
  };
}
