'use client';

import { useEffect, useState } from 'react';
import { commercialApi } from '@/lib/api-client';
import type { SearchablePickerItem } from '@/components/shared/SearchablePicker';
import {
  getCachedExpedienteResource,
  resolveExpedienteCacheScope,
} from '../expediente-detail-cache';
import type { DraftValues } from './types';

function parseSelectedIds(rawValue: string | undefined): string[] {
  try {
    const parsed = JSON.parse(rawValue ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function planSublabel(plan: {
  technology: string;
  downloadSpeedMbps: number;
  uploadSpeedMbps: number;
}): string {
  return `${plan.technology} · ↓${plan.downloadSpeedMbps}Mbps · ↑${plan.uploadSpeedMbps}Mbps`;
}

/** Mismo formato que las opciones del listbox (`label — sublabel`): el input muestra la info del plan seleccionado. */
export function planDisplayLabel(item: {
  label: string;
  sublabel?: string | null | undefined;
}): string {
  const sub = item.sublabel?.trim();
  return sub ? `${item.label} — ${sub}` : item.label;
}

/** Nombres del plan, productos y servicios elegidos; los usan la lectura y la edición. */
export function useCommercialSelections(tenantScope: string | undefined, values: DraftValues) {
  const resolvedTenantScope = tenantScope ?? resolveExpedienteCacheScope();
  const planId = values.interestedPlanId?.trim() || null;
  const selectedProductIds = parseSelectedIds(values.additionalProductIds);
  const selectedServiceIds = parseSelectedIds(values.additionalServiceIds);

  const [selectedPlanItem, setSelectedPlanItem] = useState<Pick<
    SearchablePickerItem,
    'label' | 'sublabel'
  > | null>(null);
  const [selectedProducts, setSelectedProducts] = useState<SearchablePickerItem[]>([]);
  const [selectedServices, setSelectedServices] = useState<SearchablePickerItem[]>([]);

  useEffect(() => {
    if (!planId) {
      setSelectedPlanItem(null);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const plan = await getCachedExpedienteResource(
          resolvedTenantScope,
          `catalog:plan:${planId}`,
          () => commercialApi.getPlanById(planId),
        );
        if (!cancelled) {
          setSelectedPlanItem({
            label: planDisplayLabel({ label: plan.name, sublabel: planSublabel(plan) }),
            sublabel: null,
          });
        }
      } catch {
        if (!cancelled) {
          setSelectedPlanItem({ label: planId });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [planId, resolvedTenantScope]);

  useEffect(() => {
    if (selectedProductIds.length === 0) {
      setSelectedProducts([]);
      return;
    }

    let cancelled = false;
    void (async () => {
      const items = await Promise.all(
        selectedProductIds.map(async (id) => {
          try {
            const item = await getCachedExpedienteResource(
              resolvedTenantScope,
              `catalog:item:${id}`,
              () => commercialApi.getCatalogItemById(id),
            );
            return {
              id,
              label: item.name,
              sublabel: item.description ?? null,
            } satisfies SearchablePickerItem;
          } catch {
            return { id, label: id } satisfies SearchablePickerItem;
          }
        }),
      );
      if (!cancelled) {
        setSelectedProducts(items);
      }
    })();

    return () => {
      cancelled = true;
    };
    // Solo re-hidratar cuando cambia el set de IDs persistidos en draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selectedProductIds es derivado de draft
  }, [values.additionalProductIds, resolvedTenantScope]);

  useEffect(() => {
    if (selectedServiceIds.length === 0) {
      setSelectedServices([]);
      return;
    }

    let cancelled = false;
    void (async () => {
      const items = await Promise.all(
        selectedServiceIds.map(async (id) => {
          try {
            const item = await getCachedExpedienteResource(
              resolvedTenantScope,
              `catalog:item:${id}`,
              () => commercialApi.getCatalogItemById(id),
            );
            return {
              id,
              label: item.name,
              sublabel: item.description ?? null,
            } satisfies SearchablePickerItem;
          } catch {
            return { id, label: id } satisfies SearchablePickerItem;
          }
        }),
      );
      if (!cancelled) {
        setSelectedServices(items);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selectedServiceIds es derivado de draft
  }, [values.additionalServiceIds, resolvedTenantScope]);

  return {
    planId,
    selectedPlanItem,
    setSelectedPlanItem,
    selectedProducts,
    setSelectedProducts,
    selectedServices,
    setSelectedServices,
  };
}
