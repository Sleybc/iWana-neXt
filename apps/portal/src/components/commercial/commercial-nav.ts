import { Boxes, LayoutDashboard, Layers, Package, Sparkles, Tag } from 'lucide-react';
import type { ModuleSubnavGroup } from '@iwana/ui';
import type { CommercialTab, TaxationSubTab } from '@/components/commercial/commercial-tab-params';

export type CommercialNavId =
  | 'dashboard'
  | 'plans'
  | 'products'
  | 'services'
  | 'bundles'
  | 'promotions';

export const COMMERCIAL_NAV_GROUPS: ModuleSubnavGroup[] = [
  {
    // Grupo anclado sin eyebrow, como la vista general de Inventario; el tablero es un panel, no una ruta.
    id: 'overview',
    label: 'Tablero',
    hideLabel: true,
    items: [{ id: 'dashboard', label: 'Tablero', icon: LayoutDashboard }],
  },
  {
    id: 'catalog',
    label: 'Catálogo',
    items: [
      { id: 'plans', label: 'Planes', icon: Layers },
      { id: 'products', label: 'Productos', icon: Package },
      { id: 'services', label: 'Servicios', icon: Sparkles },
    ],
  },
  {
    id: 'offers',
    label: 'Ofertas',
    items: [
      { id: 'bundles', label: 'Combos', icon: Boxes },
      { id: 'promotions', label: 'Promociones', icon: Tag },
    ],
  },
];

export function resolveCommercialNavId(
  tab: CommercialTab,
  _taxationSubTab: TaxationSubTab,
): CommercialNavId {
  if (
    tab === 'dashboard' ||
    tab === 'plans' ||
    tab === 'products' ||
    tab === 'services' ||
    tab === 'bundles' ||
    tab === 'promotions'
  ) {
    return tab;
  }

  return 'plans';
}

/** Ofertas (combos y promociones) solo con `commercial.offers.read`; sin ella no hay pestaña que lleve a un 403. */
export function getCommercialNavGroups(canReadOffers: boolean): ModuleSubnavGroup[] {
  return COMMERCIAL_NAV_GROUPS.filter((group) => group.id !== 'offers' || canReadOffers);
}
