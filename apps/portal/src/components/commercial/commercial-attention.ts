import type { AttentionRow } from '@iwana/ui';
import { COMMERCIAL_EXPIRING_WINDOW_DAYS } from '@iwana/shared';
import type { CommercialDashboardSummary } from '@/lib/api-client';
import { buildRulesSettingsHref } from '@/components/settings/rules/rules-settings-params';

const COMMERCIAL_PATH = '/dashboard/commercial';

export interface CommercialAttentionAccess {
  /** `commercial.offers.read`: sin ella ninguna fila nombra ofertas (CA 14). */
  canReadOffers: boolean;
  /** `taxation.read`: sin ella «Reglas incompletas» informa y no enlaza. */
  canReadTax: boolean;
}

function commercialHref(params: Record<string, string>): string {
  return `${COMMERCIAL_PATH}?${new URLSearchParams(params).toString()}`;
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`;
}

/**
 * Filas de «Requiere atención» desde los conteos del resumen (no desde las 5 filas de
 * `attentionItems`, que son solo una muestra). Lo que dice la cola es lo pendiente hoy.
 */
export function buildCommercialAttentionRows(
  summary: CommercialDashboardSummary,
  access: CommercialAttentionAccess,
): AttentionRow[] {
  const rows: AttentionRow[] = [];

  const missingPrice = [
    {
      id: 'missing-price-plans',
      count: summary.missingPricePlansCount,
      one: 'plan sin precio vigente',
      many: 'planes sin precio vigente',
      action: 'Ver planes',
      href: commercialHref({ tab: 'plans', missingPrice: '1' }),
    },
    {
      id: 'missing-price-products',
      count: summary.missingPriceProductsCount,
      one: 'producto sin precio vigente',
      many: 'productos sin precio vigente',
      action: 'Ver productos',
      href: commercialHref({ tab: 'products' }),
    },
    {
      id: 'missing-price-services',
      count: summary.missingPriceServicesCount,
      one: 'servicio sin precio vigente',
      many: 'servicios sin precio vigente',
      action: 'Ver servicios',
      href: commercialHref({ tab: 'services' }),
    },
  ];
  for (const item of missingPrice) {
    if (item.count > 0) {
      rows.push({
        id: item.id,
        severity: 'at-risk',
        title: plural(item.count, item.one, item.many),
        area: 'Catálogo',
        actionLabel: item.action,
        href: item.href,
      });
    }
  }

  if (access.canReadOffers && summary.activeBundlesWithInactiveItemsCount > 0) {
    rows.push({
      id: 'bundle-inactive-items',
      severity: 'at-risk',
      title: plural(
        summary.activeBundlesWithInactiveItemsCount,
        'combo activo con ítems inactivos',
        'combos activos con ítems inactivos',
      ),
      area: 'Ofertas',
      actionLabel: 'Ver combos',
      href: commercialHref({ tab: 'bundles', state: 'active' }),
    });
  }

  if (summary.taxRulesCoverageGapCount > 0) {
    rows.push({
      id: 'tax-rules-gap',
      severity: 'at-risk',
      title: 'Faltan reglas de aplicación de impuestos',
      area: 'Configuración · Reglas',
      actionLabel: 'Revisar reglas',
      ...(access.canReadTax ? { href: buildRulesSettingsHref('tax-rules-app') } : {}),
    });
  }

  const expiring = [
    {
      id: 'bundles-expiring',
      count: summary.bundlesExpiringSoonCount,
      one: 'combo por vencer',
      many: 'combos por vencer',
      action: 'Ver combos',
      tab: 'bundles',
    },
    {
      id: 'promotions-expiring',
      count: summary.promotionsExpiringSoonCount,
      one: 'promoción por vencer',
      many: 'promociones por vencer',
      action: 'Ver promociones',
      tab: 'promotions',
    },
  ];
  for (const item of expiring) {
    if (access.canReadOffers && item.count > 0) {
      rows.push({
        id: item.id,
        severity: 'attention',
        title: plural(item.count, item.one, item.many),
        area: `Vencen en ${COMMERCIAL_EXPIRING_WINDOW_DAYS} días o menos`,
        actionLabel: item.action,
        href: commercialHref({ tab: item.tab, status: 'expiring' }),
      });
    }
  }

  if (access.canReadOffers && summary.offersNearUseLimitCount > 0) {
    rows.push({
      id: 'offers-near-limit',
      severity: 'attention',
      title: plural(
        summary.offersNearUseLimitCount,
        'promoción cerca del límite de usos',
        'promociones cerca del límite de usos',
      ),
      area: 'Quedan pocos usos',
      actionLabel: 'Ver promociones',
      href: commercialHref({ tab: 'promotions', status: 'expiring' }),
    });
  }

  return rows;
}
