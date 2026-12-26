'use client';

import { useCallback } from 'react';
import { useMarkTouched } from '@iwana/ui';
import { inventoryApi, mapPickerSearchResponse, type StockLocationRecord } from '@/lib/api-client';
import { SearchablePicker, type SearchablePickerItem } from '@/components/shared/SearchablePicker';

import { drainInventoryLocations } from './inventory-list-pagination';

const CANDIDATE_RESULTS_LIMIT = 20;

interface InventoryLocationPickerProps {
  id?: string;
  label?: string;
  value: string | null;
  selectedLabel?: string | null;
  selectedSublabel?: string | null;
  placeholder?: string;
  disabled?: boolean;
  /** Si se define, cierra el filtro `status` en el lookup F4. */
  status?: string;
  /** Mínimo de caracteres para disparar la búsqueda. Default 2. 0 = precarga al abrir. */
  minChars?: number | undefined;
  /** Debounce en ms antes de buscar. Default 300. */
  debounceMs?: number | undefined;
  /** Ubicaciones que la operación admite. Con él, solo esas se ofrecen. */
  candidates?: ((locations: StockLocationRecord[]) => StockLocationRecord[]) | undefined;
  onChange: (locationId: string | null, item: SearchablePickerItem | null) => void;
}

/**
 * Thin wrapper E-4 sobre `SearchablePicker`.
 * Typeahead vía `GET /inventory/locations/search`.
 * Nota: el lookup F4 no filtra por `type`; quien lo necesite pasa `candidates`.
 */
export function InventoryLocationPicker({
  id,
  label = 'Bodega',
  value,
  selectedLabel,
  selectedSublabel,
  placeholder = 'Buscar bodega por nombre o código',
  disabled = false,
  status,
  minChars,
  debounceMs,
  candidates,
  onChange,
}: InventoryLocationPickerProps) {
  const searchLocations = useCallback(
    async (query: string, signal: AbortSignal) => {
      if (candidates) {
        const text = query.trim().toLowerCase();
        if (!text) return { items: [], total: 0 };
        // atajo: recorre todas las ubicaciones y filtra aquí; con `type` en
        // `/inventory/locations/search` sería una sola consulta.
        const all = await drainInventoryLocations((params) => inventoryApi.listLocations(params));
        const matches = candidates(all)
          .filter((location) =>
            [location.name, location.code].some((value) => value.toLowerCase().includes(text)),
          )
          .sort((a, b) => a.name.localeCompare(b.name, 'es'));
        return {
          items: matches
            .slice(0, CANDIDATE_RESULTS_LIMIT)
            .map(({ id, name, code }) => ({ id, label: name, sublabel: code })),
          total: matches.length,
        };
      }
      const response = await inventoryApi.searchLocationsForPicker(
        { q: query, ...(status ? { status } : {}) },
        { signal },
      );
      return mapPickerSearchResponse(response);
    },
    [candidates, status],
  );

  // Elegir una opción no despacha `input`/`change`: se marca la capa a mano (§3.16 req. 5).
  const markTouched = useMarkTouched();
  const handleChange = useCallback(
    (item: SearchablePickerItem | null) => {
      markTouched();
      onChange(item?.id ?? null, item);
    },
    [markTouched, onChange],
  );

  return (
    <SearchablePicker
      id={id}
      label={label}
      resource={{ singular: 'bodega', plural: 'bodegas' }}
      value={value}
      selectedItem={
        selectedLabel
          ? { label: selectedLabel, ...(selectedSublabel ? { sublabel: selectedSublabel } : {}) }
          : null
      }
      onChange={handleChange}
      onSearch={searchLocations}
      placeholder={placeholder}
      disabled={disabled}
      {...(minChars !== undefined ? { minChars } : {})}
      {...(debounceMs !== undefined ? { debounceMs } : {})}
    />
  );
}
