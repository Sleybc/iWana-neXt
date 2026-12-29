'use client';

import { useCallback } from 'react';
import { useMarkTouched } from '@iwana/ui';
import { purchasingApi, mapPickerSearchResponse, type PickerSearchItemDto } from '@/lib/api-client';
import {
  SearchablePicker,
  type SearchablePickerItem,
  blockDisabledOptions,
} from '@/components/shared/SearchablePicker';
import { getPartyStatusLabel } from './inventory-labels';
import { NEW_PURCHASE_BLOCK_REASON, supplierOptionName } from './purchase-supplier-labels';

interface SupplierPickerProps {
  id?: string;
  label?: string;
  value: string | null;
  selectedLabel?: string | null;
  placeholder?: string;
  disabled?: boolean;
  onChange: (partyRefId: string | null, displayName: string | null) => void;
  onPreview?: (partyRefId: string) => void;
  /** Bloqueados que sí se pueden elegir: la orden de quien ya tiene adjudicación. */
  allowedRestrictedIds?: readonly string[];
}

/**
 * Thin wrapper E-4 sobre `SearchablePicker`.
 * Typeahead vía `GET /purchasing/providers?search=` (list/search usable).
 * No usa `/purchasing/suppliers/lookup` — ese endpoint es lookup exacto por documento
 * para alta, no typeahead por nombre (gap F4 documentado).
 */
export function SupplierPicker({
  id,
  label = 'Proveedor',
  value,
  selectedLabel,
  placeholder = 'Buscar proveedor por nombre',
  disabled = false,
  onChange,
  onPreview,
  allowedRestrictedIds,
}: SupplierPickerProps) {
  const searchSuppliers = useCallback(
    async (query: string, signal: AbortSignal) => {
      const response = await purchasingApi.searchSuppliers({ search: query, page: 1 }, undefined, {
        signal,
      });

      const items: PickerSearchItemDto[] = response.data.map((option) => ({
        id: option.partyRefId,
        label: supplierOptionName(option),
        sublabel: getPartyStatusLabel(option.status),
        disabledReason:
          option.privacyRestricted && !allowedRestrictedIds?.includes(option.partyRefId)
            ? NEW_PURCHASE_BLOCK_REASON
            : null,
      }));

      return mapPickerSearchResponse({ data: items, total: response.total });
    },
    [allowedRestrictedIds],
  );

  // Elegir una opción no despacha `input`/`change`: se marca la capa a mano (§3.16 req. 5).
  const markTouched = useMarkTouched();
  const handleChange = useCallback(
    (item: SearchablePickerItem | null) => {
      markTouched();
      onChange(item?.id ?? null, item?.label ?? null);
      if (item) {
        onPreview?.(item.id);
      }
    },
    [markTouched, onChange, onPreview],
  );

  return (
    <div className="w-full min-w-0" {...blockDisabledOptions}>
      <SearchablePicker
        id={id}
        label={label}
        resource={{ singular: 'proveedor', plural: 'proveedores' }}
        value={value}
        selectedItem={selectedLabel ? { label: selectedLabel } : null}
        onChange={handleChange}
        onSearch={searchSuppliers}
        placeholder={placeholder}
        disabled={disabled}
      />
    </div>
  );
}
