'use client';

import { useCallback } from 'react';
import { Select } from '@iwana/ui';
import { commercialApi, mapPickerSearchResponse } from '@/lib/api-client';
import { SearchableMultiPicker, SearchablePicker } from '@/components/shared/SearchablePicker';
import { CUSTOMER_SEGMENT_OPTIONS, EMPTY_VALUE, FIELD_LABELS } from './constants';
import type { DraftValues } from './types';
import { planDisplayLabel, useCommercialSelections } from './useCommercialSelections';

interface CommercialInterestSectionProps {
  tenantScope?: string;
  draftValues: DraftValues;
  onChange: (field: string, value: string) => void;
  saving: boolean;
}

export function CommercialInterestSection({
  tenantScope,
  draftValues,
  onChange,
  saving,
}: CommercialInterestSectionProps) {
  const {
    planId,
    selectedPlanItem,
    setSelectedPlanItem,
    selectedProducts,
    setSelectedProducts,
    selectedServices,
    setSelectedServices,
  } = useCommercialSelections(tenantScope, draftValues);

  const searchPlans = useCallback(async (query: string, signal: AbortSignal) => {
    const response = await commercialApi.searchPlansForPicker(
      { q: query, isActive: true },
      { signal },
    );
    return mapPickerSearchResponse(response);
  }, []);

  const searchProducts = useCallback(async (query: string, signal: AbortSignal) => {
    const response = await commercialApi.searchAdditionalProductsForPicker(
      { q: query, isActive: true },
      { signal },
    );
    return mapPickerSearchResponse(response);
  }, []);

  const searchServices = useCallback(async (query: string, signal: AbortSignal) => {
    const response = await commercialApi.searchAdditionalServicesForPicker(
      { q: query, isActive: true },
      { signal },
    );
    return mapPickerSearchResponse(response);
  }, []);

  return (
    <div className="space-y-4">
      <div className="grid gap-4">
        <Select
          id="commercial-customerSegment"
          label={FIELD_LABELS.customerSegment!}
          value={draftValues.customerSegment ?? EMPTY_VALUE}
          onChange={(event) => onChange('customerSegment', event.target.value)}
          placeholder="Selecciona una opción"
          disabled={saving}
        >
          {CUSTOMER_SEGMENT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
        <SearchablePicker
          id="commercial-interestedPlanId"
          label={FIELD_LABELS.interestedPlanId}
          resource={{ singular: 'plan', plural: 'planes' }}
          value={planId}
          selectedItem={selectedPlanItem}
          onChange={(item) => {
            if (!item) {
              setSelectedPlanItem(null);
              onChange('interestedPlanId', '');
              return;
            }
            setSelectedPlanItem({ label: planDisplayLabel(item), sublabel: null });
            onChange('interestedPlanId', item.id);
          }}
          onSearch={searchPlans}
          minChars={0}
          placeholder="Buscar plan…"
          disabled={saving}
        />
      </div>

      <SearchableMultiPicker
        label={FIELD_LABELS.additionalProductIds}
        resource={{ singular: 'producto adicional', plural: 'productos adicionales' }}
        value={selectedProducts}
        onChange={(next) => {
          setSelectedProducts(next);
          onChange('additionalProductIds', JSON.stringify(next.map((item) => item.id)));
        }}
        onSearch={searchProducts}
        minChars={0}
        placeholder="Buscar producto adicional…"
        disabled={saving}
      />

      <SearchableMultiPicker
        label={FIELD_LABELS.additionalServiceIds}
        resource={{ singular: 'servicio adicional', plural: 'servicios adicionales' }}
        value={selectedServices}
        onChange={(next) => {
          setSelectedServices(next);
          onChange('additionalServiceIds', JSON.stringify(next.map((item) => item.id)));
        }}
        onSearch={searchServices}
        minChars={0}
        placeholder="Buscar servicio adicional…"
        disabled={saving}
      />
    </div>
  );
}
