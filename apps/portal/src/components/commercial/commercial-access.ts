'use client';

import { AccessPermissionKey } from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';

/**
 * Acceso de Comercial y Reglas por permiso (ADR-120 ola 6, D-5). La API es la autoridad: el portal
 * solo muestra lo que el permiso de lectura del grupo deja abrir, para que ninguna pestaña lleve a
 * un 403, y las acciones con la clave de gestión de su grupo.
 */
export interface CommercialAccess {
  /** Permisos aún sin resolver: no se decide qué mostrar. */
  loading: boolean;
  /** Estructura del catálogo, combos y compatibilidad (`commercial.catalog.manage`). */
  canEditStructure: boolean;
  /** Precios y promociones (`commercial.pricing.manage`). */
  canEditPrice: boolean;
  /** Combos y promociones (`commercial.offers.read`). */
  canReadOffers: boolean;
  /** Historial de precios (`commercial.prices.read`); sin ella no se pide ni se pinta. */
  canReadPrices: boolean;
}

export interface RulesAccess {
  loading: boolean;
  canReadTax: boolean;
  canSimulate: boolean;
  canReadCompatibility: boolean;
  canEditTax: boolean;
  /** Borrar una definición tributaria: clave propia, separada de `taxation.manage`. */
  canDeleteTaxDefinition: boolean;
  canEditCompatibility: boolean;
}

export function useCommercialAccess(): CommercialAccess {
  const { status, hasPermission } = usePermissions();
  return {
    loading: status === 'loading',
    canEditStructure: hasPermission(AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE),
    canEditPrice: hasPermission(AccessPermissionKey.COMMERCIAL_PRICING_MANAGE),
    canReadOffers: hasPermission(AccessPermissionKey.COMMERCIAL_OFFERS_READ),
    canReadPrices: hasPermission(AccessPermissionKey.COMMERCIAL_PRICES_READ),
  };
}

export function useRulesAccess(): RulesAccess {
  const { status, hasPermission } = usePermissions();
  return {
    loading: status === 'loading',
    canReadTax: hasPermission(AccessPermissionKey.TAXATION_READ),
    canSimulate: hasPermission(AccessPermissionKey.TAXATION_SIMULATE),
    canReadCompatibility: hasPermission(AccessPermissionKey.COMMERCIAL_COMPATIBILITY_READ),
    canEditTax: hasPermission(AccessPermissionKey.TAXATION_MANAGE),
    canDeleteTaxDefinition: hasPermission(AccessPermissionKey.TAXATION_DEFINITIONS_DELETE),
    canEditCompatibility: hasPermission(AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE),
  };
}
