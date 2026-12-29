import type { PurchaseRequestDetailRecord, SupplierSummaryRecord } from '@/lib/api-client';
import { purchasingApi } from '@/lib/api-client';
import { privacyErrorMessage } from '@/lib/privacy-error-message';

/** IDs de proveedor presentes en el detalle de compra (órdenes, cotizaciones, awards, invitaciones). */
export function collectPurchaseDetailSupplierIds(
  detail: PurchaseRequestDetailRecord | null,
): string[] {
  if (!detail) {
    return [];
  }

  const ids = new Set<string>();

  // El sugerido de una línea se resuelve para saber si el borrador puede volver a cargarlo.
  for (const line of detail.lines ?? []) {
    if (line.suggestedPartyRefId) {
      ids.add(line.suggestedPartyRefId);
    }
  }
  for (const order of detail.orders) {
    if (order.partyRefId) {
      ids.add(order.partyRefId);
    }
  }
  for (const quote of detail.quotes) {
    if (quote.partyRefId) {
      ids.add(quote.partyRefId);
    }
  }
  for (const award of detail.awards) {
    if (award.awardedPartyRefId) {
      ids.add(award.awardedPartyRefId);
    }
  }
  for (const invitation of detail.rfq?.invitations ?? []) {
    if (invitation.partyRefId) {
      ids.add(invitation.partyRefId);
    }
  }

  return [...ids];
}

/** Texto fijo con el que la API nombra a un proveedor con datos bloqueados. */
export const RESTRICTED_SUPPLIER_NAME = 'Datos bloqueados';

export const NEW_PURCHASE_BLOCK_REASON = 'No disponible para compras nuevas';

const RESTRICTED_PURCHASE_MESSAGE =
  'Los datos de este proveedor están bloqueados. No es posible iniciar compras nuevas con él.';

const ERASED_PURCHASE_MESSAGE =
  'Los datos de este proveedor fueron eliminados. No es posible iniciar compras nuevas con él.';

/** `null` si el error no es por protección de datos del proveedor. */
export function restrictedPurchaseMessage(error: unknown): string | null {
  return privacyErrorMessage(error, RESTRICTED_PURCHASE_MESSAGE, ERASED_PURCHASE_MESSAGE);
}

export function isRestrictedPurchaseMessage(message: string | null | undefined): boolean {
  return message === RESTRICTED_PURCHASE_MESSAGE || message === ERASED_PURCHASE_MESSAGE;
}

export function isRestrictedSupplierName(name: string | null | undefined): boolean {
  return Boolean(name?.startsWith(RESTRICTED_SUPPLIER_NAME));
}

const restrictedTags = new Map<string, string>();
let unnamedCount = 0;

/**
 * Los bloqueados comparten nombre: se distinguen por código y, sin él, por un número que no cambia
 * entre pantallas. El código ya visto se conserva para las respuestas que no lo traen.
 */
export function restrictedSupplierName(
  partyRefId: string,
  displayName: string,
  supplierCode?: string | null,
): string {
  const tag = supplierCode || restrictedTags.get(partyRefId) || String(++unnamedCount);
  restrictedTags.set(partyRefId, tag);
  return `${displayName} (${tag})`;
}

export function supplierOptionName(option: {
  partyRefId: string;
  displayName: string;
  privacyRestricted: boolean;
  supplierCode?: string | null;
}): string {
  return option.privacyRestricted
    ? restrictedSupplierName(option.partyRefId, option.displayName, option.supplierCode)
    : option.displayName;
}

/** Ficha resumida con el nombre ya distinguible; el código de un bloqueado vive en su perfil. */
export async function fetchSupplierSummary(partyRefId: string): Promise<SupplierSummaryRecord> {
  const summary = await purchasingApi.getProviderSummary(partyRefId);
  if (!summary.privacyRestricted) return summary;
  let supplierCode: string | null = null;
  try {
    supplierCode = (await purchasingApi.getSupplier(partyRefId)).supplierCode;
  } catch {
    // Sin perfil comercial: se distingue por número.
  }
  return {
    ...summary,
    displayName: restrictedSupplierName(partyRefId, summary.displayName, supplierCode),
  };
}

/** Labels inmediatos desde invitaciones RFQ (sin round-trip). */
export function seedSupplierLabelsFromDetail(
  detail: PurchaseRequestDetailRecord | null,
): Record<string, string> {
  if (!detail?.rfq?.invitations?.length) {
    return {};
  }

  const labels: Record<string, string> = {};
  for (const invitation of detail.rfq.invitations) {
    const name = invitation.displayName?.trim();
    // Un bloqueado se resuelve aparte, porque la invitación no trae su código.
    if (invitation.partyRefId && name && !invitation.privacyRestricted) {
      labels[invitation.partyRefId] = name;
    }
  }
  return labels;
}

export async function resolveMissingSupplierLabels(
  partyRefIds: string[],
  existing: Record<string, string>,
): Promise<Record<string, string>> {
  const missing = [...new Set(partyRefIds.filter(Boolean))].filter((id) => !existing[id]?.trim());

  if (missing.length === 0) {
    return {};
  }

  const entries = await Promise.all(
    missing.map(async (partyRefId) => {
      try {
        const summary = await fetchSupplierSummary(partyRefId);
        return [partyRefId, summary.displayName] as const;
      } catch {
        return [partyRefId, 'Proveedor asignado'] as const;
      }
    }),
  );

  return Object.fromEntries(entries);
}
