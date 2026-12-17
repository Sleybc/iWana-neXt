export type CommercialTab =
  | 'dashboard'
  | 'plans'
  | 'products'
  | 'services'
  | 'bundles'
  | 'promotions'
  | 'compatibility'
  | 'taxation';

export type TaxationSubTab = 'tax-catalog' | 'tax-rules-app' | 'tax-simulator';

/** @deprecated Subtab legacy; Combos/Promociones son tabs de primer nivel (H9). */
export type OffersSubTab = 'bundles' | 'promotions';

/** Filtro de listado de ofertas (query `status`); no colisiona con ACTIVE/INACTIVE del catálogo. */
export type CommercialOfferStatusFilter = 'expiring';

const COMMERCIAL_TABS: CommercialTab[] = [
  'dashboard',
  'plans',
  'products',
  'services',
  'bundles',
  'promotions',
  'compatibility',
  'taxation',
];

/** Alias legacy de deep-links `?tab=offers` y `?tab=offers/promotions`. */
const LEGACY_OFFERS_BASE = 'offers';

/** Alias legacy del tab retirado `?tab=summary` (Fase G). */
const LEGACY_SUMMARY_BASE = 'summary';

const TAXATION_SUB_TABS: TaxationSubTab[] = ['tax-catalog', 'tax-rules-app', 'tax-simulator'];

const OFFERS_SUB_TABS: OffersSubTab[] = ['bundles', 'promotions'];

export interface ResolvedCommercialRoute {
  tab: CommercialTab;
  taxationSubTab: TaxationSubTab;
  /** Solo `expiring`; otros valores de `status` (p. ej. catálogo) se ignoran. */
  status?: CommercialOfferStatusFilter | null;
  /** UUID de entidad a enfocar (peek / highlight); inválido se ignora. */
  focus?: string | null;
}

const PLANS_ROUTE: ResolvedCommercialRoute = {
  tab: 'plans',
  taxationSubTab: 'tax-catalog',
  status: null,
};

const DASHBOARD_ROUTE: ResolvedCommercialRoute = { ...PLANS_ROUTE, tab: 'dashboard' };

/** Parámetros de un listado: un marcador viejo sin `tab` que los trae abre Planes, no el tablero. */
const LISTING_PARAM_KEYS = [
  'q',
  'status',
  'missingPrice',
  'missingVatConcept',
  'focus',
  'page',
  'size',
  'sortBy',
  'sortDir',
] as const;

export function hasCommercialListingParams(params: { get(name: string): string | null }): boolean {
  return LISTING_PARAM_KEYS.some((key) => params.get(key) !== null);
}

const FOCUS_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseCommercialFocusId(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  return FOCUS_UUID_RE.test(trimmed) ? trimmed : null;
}

/**
 * Escribe/limpia solo `focus`.
 */
export function applyCommercialFocusToSearchParams(
  params: URLSearchParams,
  focus: string | null | undefined,
): void {
  if (focus) {
    params.set('focus', focus);
    return;
  }

  params.delete('focus');
}

function parseTaxationSubTab(value: string | undefined): TaxationSubTab {
  if (value && TAXATION_SUB_TABS.includes(value as TaxationSubTab)) {
    return value as TaxationSubTab;
  }

  return 'tax-catalog';
}

function parseOffersAliasSubTab(value: string | undefined): OffersSubTab {
  if (value && OFFERS_SUB_TABS.includes(value as OffersSubTab)) {
    return value as OffersSubTab;
  }

  return 'bundles';
}

/**
 * Resuelve `?tab=` a ruta canónica. Sin `tab` abre el tablero, salvo que la URL traiga parámetros
 * de listado (marcadores viejos), que abren Planes. Mapa legacy → canónico:
 * - `offers` | `offers/bundles` → `bundles`
 * - `offers/promotions` → `promotions`
 */
export function resolveCommercialRoute(
  value: string | null | undefined,
  options: { hasListingParams?: boolean } = {},
): ResolvedCommercialRoute {
  if (!value) {
    return options.hasListingParams ? PLANS_ROUTE : DASHBOARD_ROUTE;
  }

  const decoded = decodeURIComponent(value.trim());
  const [baseTab, subTab] = decoded.split('/');

  if (!baseTab || baseTab === LEGACY_SUMMARY_BASE) {
    return PLANS_ROUTE;
  }

  if (baseTab === LEGACY_OFFERS_BASE) {
    return {
      tab: parseOffersAliasSubTab(subTab),
      taxationSubTab: 'tax-catalog',
      status: null,
    };
  }

  if (!COMMERCIAL_TABS.includes(baseTab as CommercialTab)) {
    return PLANS_ROUTE;
  }

  const tab = baseTab as CommercialTab;

  if (tab === 'taxation') {
    return {
      tab,
      taxationSubTab: parseTaxationSubTab(subTab),
      status: null,
    };
  }

  return {
    tab,
    taxationSubTab: 'tax-catalog',
    status: null,
  };
}

/**
 * Escribe/limpia `status=expiring` (§3.40 «Ola 3», el mismo que escribe «En riesgo»). El
 * `offerStatus=expiring` anterior se lee, pero al escribir o limpiar se borra.
 */
export function applyCommercialOfferStatusToSearchParams(
  params: URLSearchParams,
  status: CommercialOfferStatusFilter | null | undefined,
): void {
  params.delete('offerStatus');
  if (status === 'expiring') {
    params.set('status', 'expiring');
  } else if (params.get('status') === 'expiring') {
    params.delete('status');
  }
}

export function parseCommercialOfferStatus(
  value: string | null | undefined,
): CommercialOfferStatusFilter | null {
  if (value === 'expiring') {
    return 'expiring';
  }

  return null;
}

/** Lee `status=expiring` o el `offerStatus=expiring` anterior. */
export function parseCommercialOfferStatusFromSearchParams(
  params: URLSearchParams,
): CommercialOfferStatusFilter | null {
  return (
    parseCommercialOfferStatus(params.get('offerStatus')) ??
    parseCommercialOfferStatus(params.get('status') === 'expiring' ? 'expiring' : null)
  );
}

export function extractCommercialTabBase(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  const decoded = decodeURIComponent(value.trim());
  const [baseTab] = decoded.split('/');
  return baseTab || null;
}

export function isCommercialTabParam(value: string | null | undefined): boolean {
  const baseTab = extractCommercialTabBase(value);
  if (!baseTab) {
    return false;
  }

  if (baseTab === LEGACY_OFFERS_BASE) {
    return true;
  }

  return COMMERCIAL_TABS.includes(baseTab as CommercialTab);
}

/** Query canónica: `bundles` / `promotions` (no reescribe a `offers`). */
export function buildCommercialTabQuery(route: ResolvedCommercialRoute): string | undefined {
  // El tablero es la entrada sin `tab`; Planes lo lleva explícito para no confundirse con ella.
  if (route.tab === 'dashboard') {
    return undefined;
  }

  if (route.tab === 'taxation') {
    if (route.taxationSubTab === 'tax-catalog') {
      return 'taxation';
    }

    return `taxation/${route.taxationSubTab}`;
  }

  return route.tab;
}

/**
 * True si el `tab` de la URL no coincide con la forma canónica de la ruta resuelta
 * (p. ej. `?tab=summary` → `plans`, `?tab=dashboard` → sin `tab`, `?tab=offers` → `bundles`).
 */
export function needsCommercialUrlCanonicalization(
  rawTabParam: string | null,
  route: ResolvedCommercialRoute,
): boolean {
  const canonicalTab = buildCommercialTabQuery(route) ?? null;
  return rawTabParam !== canonicalTab;
}
