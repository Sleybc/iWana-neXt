import type { InventoryCatalogOptionRecord } from '@/lib/api-client';

export function filterCatalogOptions(
  options: InventoryCatalogOptionRecord[],
  search: string,
): InventoryCatalogOptionRecord[] {
  const term = search.trim().toLowerCase();
  if (!term) {
    return options;
  }

  return options.filter(
    (option) =>
      option.sku.toLowerCase().includes(term) ||
      option.name.toLowerCase().includes(term) ||
      (option.supplierSku?.toLowerCase().includes(term) ?? false),
  );
}

export function resolveCatalogSupplierPrefill(
  option: InventoryCatalogOptionRecord,
  supplierLabels: Record<string, string> = {},
): { suggestedPartyRefId: string; suggestedPartyName: string } {
  if (!option.preferredSupplierRefId) {
    return { suggestedPartyRefId: '', suggestedPartyName: '' };
  }

  return {
    suggestedPartyRefId: option.preferredSupplierRefId,
    suggestedPartyName:
      supplierLabels[option.preferredSupplierRefId] ?? option.preferredSupplierName ?? '',
  };
}

export function buildCatalogBulkRowLabel(option: InventoryCatalogOptionRecord): string {
  return `${option.sku} - ${option.name}`;
}

export function resolveCatalogSupplierLabel(
  option: InventoryCatalogOptionRecord,
  supplierLabels: Record<string, string> = {},
): string {
  const prefill = resolveCatalogSupplierPrefill(option, supplierLabels);
  return prefill.suggestedPartyName || 'Sin proveedor sugerido';
}
