'use client';

import { useCallback, useRef } from 'react';
import { Combobox } from '@iwana/ui';
import type { InventoryCatalogOptionRecord } from '@/lib/api-client';
import {
  buildCatalogBulkRowLabel,
  filterCatalogOptions,
  resolveCatalogSupplierLabel,
} from './purchase-catalog-selector';

interface PurchaseProductSearchProps {
  id?: string;
  label?: string;
  placeholder?: string;
  catalogOptions: InventoryCatalogOptionRecord[];
  supplierLabels?: Record<string, string>;
  isSearching?: boolean;
  disabled?: boolean;
  /**
   * Trae del servidor el catálogo que coincide con el texto y lo devuelve; vacío = catálogo completo.
   * Si rechaza, el buscador muestra el error con «Reintentar». Sin él, filtra `catalogOptions`.
   */
  onSearch?: (search: string) => Promise<InventoryCatalogOptionRecord[]>;
  onSelect: (option: InventoryCatalogOptionRecord) => void;
}

const RESULT_LIMIT = 8;

const getKey = (option: InventoryCatalogOptionRecord) => option.id;
const getLabel = (option: InventoryCatalogOptionRecord) => buildCatalogBulkRowLabel(option);

/** Buscador de productos del catálogo de compras, sobre `Combobox` (§3.41.1). */
export function PurchaseProductSearch({
  id,
  label = 'Buscar producto',
  placeholder = 'Código o nombre',
  catalogOptions,
  supplierLabels = {},
  isSearching = false,
  disabled = false,
  onSearch,
  onSelect,
}: PurchaseProductSearchProps) {
  const catalogRef = useRef(catalogOptions);
  catalogRef.current = catalogOptions;
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;

  const handleSearch = useCallback(async (query: string, signal: AbortSignal) => {
    const found = onSearchRef.current ? await onSearchRef.current(query) : catalogRef.current;
    const items = signal.aborted ? [] : filterCatalogOptions(found, query).slice(0, RESULT_LIMIT);
    return { items };
  }, []);

  // Al vaciar el texto o elegir, el catálogo del padre vuelve a estar completo.
  const restoreCatalog = () => {
    onSearchRef.current?.('').catch(() => undefined);
  };

  return (
    // El campo es del `Combobox`; este contenedor solo oye lo escrito para detectar que se vació.
    <div
      className="text-sm"
      onInput={(event) => {
        if ((event.target as HTMLInputElement).value.trim() === '') restoreCatalog();
      }}
    >
      <Combobox<InventoryCatalogOptionRecord>
        id={id}
        label={label}
        placeholder={placeholder}
        disabled={disabled}
        value={null}
        onValueChange={(option) => {
          if (option) {
            onSelect(option);
            restoreCatalog();
          }
        }}
        getKey={getKey}
        getLabel={getLabel}
        renderOption={({ item }) => (
          <span className="flex items-center justify-between gap-3">
            <span className="font-medium text-iwana-primary dark:text-white/90">
              {getLabel(item)}
            </span>
            <span className="shrink-0 text-xs text-iwana-secondary-700 dark:text-iwana-secondary-400">
              {resolveCatalogSupplierLabel(item, supplierLabels)}
            </span>
          </span>
        )}
        onSearch={handleSearch}
        minChars={1}
        // Con el servidor de por medio, el debounce evita una petición por tecla; sin él, el filtro es local.
        debounceMs={onSearch ? 300 : 0}
        labels={{
          // atajo: `isSearching` solo decide este texto; la cadena de props cae cuando Compras deje de exponerlo.
          empty: isSearching ? 'Buscando en catálogo...' : 'No hay productos que coincidan.',
          error: 'No fue posible buscar en el catálogo.',
          listbox: `Resultados de ${label}`,
          minChars: 'Escribe el código o el nombre del producto',
        }}
      />
    </div>
  );
}
