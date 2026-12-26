import type { Tone } from '@iwana/ui';
/**
 * Composición tipada del inicio `/dashboard` por permiso efectivo (ADR-120, F-06).
 *
 * Cada pieza (celda, fila de atención, área, pestaña, bloque) se compone si la persona tiene la clave
 * de la fuente que la sostiene; ninguna se decide por rol ni por categoría. El orden y los topes de
 * cada lista son el catálogo del inicio completo (el de quien tiene todas las claves).
 *
 * UX spec §4 / §5.3 · HLD-MOD02-DASHBOARD-EMPRESA-v2.0 §5.2
 */
import { AccessPermissionKey } from '@iwana/shared';
import type { ComponentType } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  ClipboardList,
  HandCoins,
  LifeBuoy,
  ReceiptText,
  Timer,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';

/**
 * Celdas de la franja de pulso (dirección «Pulso y atención» §5.1): `P-1` base activa de
 * suscriptores, `P-2` recaudo del mes y `P-3` cartera vencida (HLD-MOD02 v3.0 §6).
 */
export type DashboardMetricId =
  | 'P-1'
  | 'P-2'
  | 'P-3'
  | 'I-1'
  | 'I-2'
  | 'I-3'
  | 'I-4'
  | 'I-5'
  | 'I-6'
  | 'I-7';

export type DashboardMetricSourceStatus = 'idle' | 'loading' | 'updating' | 'success' | 'error';

/** Bloques de detalle bajo las áreas (B4). */
export type DashboardBlockId =
  | 'today-agenda'
  | 'field-attention'
  | 'commercial-attention'
  | 'change-history';

/** Filas posibles de la cola «Requiere tu atención» (B2). El orden del tipo no es prioridad. */
export type DashboardAttentionId =
  | 'cases-breached'
  | 'visits-overdue'
  | 'requests-overdue'
  | 'provisioning-failed'
  | 'offers-at-risk'
  | 'cases-at-risk'
  | 'cutoff-today'
  | 'provisioning-unfinished'
  | 'requests-ready'
  | 'plans-without-price'
  | 'fiscal-incomplete'
  | 'stock-below-minimum'
  | 'configuration-pending';

/** Chips de B1b — salud de módulos (centro de mando). */
export type DashboardModuleHealthId =
  | 'scheduling'
  | 'help-desk'
  | 'commercial'
  | 'opportunities'
  | 'inventory'
  | 'configuration'
  | 'operations';

export type DashboardModuleHealthStatus = 'ok' | 'attention' | 'at-risk' | 'unknown';

/** Cards «Por área» (B3): un módulo, un estado y una sola visual. */
export type DashboardAreaId =
  | 'help-desk'
  | 'scheduling'
  | 'opportunities'
  | 'billing'
  | 'subscribers'
  | 'provisioning'
  | 'inventory';

/** Pestañas del bloque Tendencia (contrato DS de gráficas §6). */
export type DashboardTrendId = 'subscribers' | 'collections' | 'cases';

export interface DashboardComposition {
  /** Celdas de la franja de pulso (B1), máximo 5. */
  metricIds: readonly DashboardMetricId[];
  /** Filas que la cola de atención (B2) puede mostrar. */
  attentionIds: readonly DashboardAttentionId[];
  /** Cards «Por área» (B3). */
  areaIds: readonly DashboardAreaId[];
  /** Pestañas de Tendencia (B2 izquierda), en el orden en que se ofrecen. */
  trendIds: readonly DashboardTrendId[];
  /** Chips de navegación: solo cuando no hay composición operativa. */
  moduleHealthIds: readonly DashboardModuleHealthId[];
  dominantBlockId: DashboardBlockId | null;
  supportBlockIds: readonly DashboardBlockId[];
  /** Ficha de la empresa: solo cuando no se compone nada operativo. */
  showOperationalTenantCard: boolean;
  /** Historial de cambios sin «ver todo» (UX §4.9 B2b; C-13 / D-SEC-01). */
  historyMinimized: boolean;
  /** Filas de «Atención de campo» (CA-DELTA-05). */
  fieldAttentionMax: number;
  /** «Atención comercial» muestra solo planes sin precio vigente (perfil sin ofertas). */
  commercialAttentionPlansOnly: boolean;
}

/** Tono de la métrica: `Tone` del DS sin `success` (contrato DS 2026-11-21 §2; danger → error). */
export type DashboardMetricAccent = Exclude<Tone, 'success'>;

export interface DashboardMetricDefinition {
  id: DashboardMetricId;
  label: string;
  description: string;
  accent: DashboardMetricAccent;
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  /**
   * Destino con filtros de UX §3.2.
   * `null` = excepción I-6 (despliega atención comercial en el propio inicio).
   */
  buildHref: (todayLocalDate: string) => string | null;
  /** Fuentes remotas requeridas para resolver la cifra */
  sources: readonly DashboardDataSourceId[];
}

export interface DashboardBlockDefinition {
  id: DashboardBlockId;
  title: string;
  sources: readonly DashboardDataSourceId[];
}

/** Fuentes remotas del fan-out (HLD §4.2 + branding público). */
export type DashboardDataSourceId =
  | 'public-branding'
  | 'tenant-summary'
  | 'tenant-me'
  | 'wfm'
  | 'today-agenda'
  | 'assurance'
  | 'commercial'
  | 'inventory'
  | 'crm'
  | 'audit'
  | 'subscribers'
  | 'cutoff'
  | 'provisioning'
  | 'replenishment'
  /**
   * N1 · `GET /billing/dashboard/summary` (`billing.dashboard.read`).
   */
  | 'billing-summary'
  /** N2 · `GET /crm/subscribers/dashboard/summary`. */
  | 'subscribers-summary'
  /** N3 · `GET /assurance/dashboard/series`. */
  | 'cases-series';

export const DASHBOARD_METRIC_REGISTRY: Record<DashboardMetricId, DashboardMetricDefinition> = {
  'P-1': {
    id: 'P-1',
    label: 'Suscriptores activos',
    description: 'Base con servicio activo',
    accent: 'primary',
    icon: UserCheck,
    buildHref: () => '/dashboard/crm/subscribers?queue=active',
    sources: ['subscribers'],
  },
  'P-2': {
    id: 'P-2',
    label: 'Recaudo del mes',
    description: 'Pagos registrados en el mes',
    accent: 'primary',
    icon: Wallet,
    buildHref: () => '/dashboard/billing/payments',
    sources: ['billing-summary'],
  },
  'P-3': {
    id: 'P-3',
    label: 'Cartera vencida',
    description: 'Saldo de facturas vencidas',
    accent: 'warning',
    icon: ReceiptText,
    buildHref: () => '/dashboard/billing/documents?paymentState=VENCIDO',
    sources: ['billing-summary'],
  },
  'I-1': {
    id: 'I-1',
    label: 'Visitas de hoy',
    description: 'Agenda del día en curso',
    accent: 'primary',
    icon: CalendarClock,
    buildHref: agendaDayHref,
    sources: ['wfm'],
  },
  'I-2': {
    id: 'I-2',
    label: 'Solicitudes por programar',
    description: 'Listas para agenda',
    accent: 'warning',
    icon: ClipboardList,
    buildHref: () => '/dashboard/scheduling/pending-visits?status=READY_TO_SCHEDULE',
    sources: ['wfm'],
  },
  'I-3': {
    id: 'I-3',
    label: 'Casos abiertos',
    description: 'Casos en atención',
    accent: 'primary',
    icon: LifeBuoy,
    buildHref: () => '/dashboard/assurance?status=OPEN',
    sources: ['assurance'],
  },
  'I-4': {
    id: 'I-4',
    label: 'Casos en riesgo de incumplir',
    description: 'Acuerdo de servicio en riesgo',
    accent: 'error',
    icon: AlertTriangle,
    buildHref: () => '/dashboard/assurance?slaBreachStatus=AT_RISK',
    sources: ['assurance'],
  },
  'I-5': {
    id: 'I-5',
    label: 'Planes sin precio vigente',
    description: 'Catálogo incompleto para facturar',
    accent: 'warning',
    icon: HandCoins,
    buildHref: () => '/dashboard/commercial?tab=plans&missingPrice=1',
    sources: ['commercial'],
  },
  'I-6': {
    id: 'I-6',
    label: 'Ofertas en riesgo',
    description: 'Vencen pronto o cerca del cupo',
    accent: 'warning',
    icon: Timer,
    // Excepción UX §3.4: no hay filtro único en destino.
    buildHref: () => null,
    sources: ['commercial'],
  },
  'I-7': {
    id: 'I-7',
    label: 'Oportunidades en seguimiento',
    description: 'Embudo abierto',
    accent: 'primary',
    icon: Users,
    buildHref: () => '/dashboard/crm/expedientes?view=open',
    sources: ['crm'],
  },
};

export const DASHBOARD_BLOCK_REGISTRY: Record<DashboardBlockId, DashboardBlockDefinition> = {
  'today-agenda': {
    id: 'today-agenda',
    title: 'Hoy en agenda',
    sources: ['today-agenda', 'cutoff'],
  },
  'field-attention': {
    id: 'field-attention',
    title: 'Atención de campo',
    sources: ['wfm'],
  },
  'commercial-attention': {
    id: 'commercial-attention',
    title: 'Atención comercial',
    sources: ['commercial'],
  },
  'change-history': {
    id: 'change-history',
    title: 'Actividad reciente',
    sources: ['audit'],
  },
};

export interface DashboardAreaDefinition {
  id: DashboardAreaId;
  /** Rótulo igual al del menú. */
  label: string;
  sources: readonly DashboardDataSourceId[];
  href: string;
}

export const DASHBOARD_AREA_REGISTRY: Record<DashboardAreaId, DashboardAreaDefinition> = {
  'help-desk': {
    id: 'help-desk',
    label: 'Mesa de ayuda',
    sources: ['assurance'],
    href: '/dashboard/assurance',
  },
  scheduling: {
    id: 'scheduling',
    label: 'Programación',
    sources: ['wfm'],
    href: '/dashboard/scheduling',
  },
  opportunities: {
    id: 'opportunities',
    label: 'Oportunidades',
    sources: ['crm'],
    href: '/dashboard/crm/expedientes?view=open',
  },
  billing: {
    id: 'billing',
    label: 'Facturación',
    sources: ['billing-summary'],
    href: '/dashboard/billing/documents',
  },
  subscribers: {
    id: 'subscribers',
    label: 'Suscriptores',
    sources: ['subscribers'],
    href: '/dashboard/crm/subscribers',
  },
  provisioning: {
    id: 'provisioning',
    label: 'Aprovisionamiento',
    sources: ['provisioning'],
    href: '/dashboard/network/provisioning',
  },
  inventory: {
    id: 'inventory',
    label: 'Inventario',
    sources: ['inventory'],
    href: '/dashboard/inventory',
  },
};

export interface DashboardTrendDefinition {
  id: DashboardTrendId;
  /** Rótulo de la pestaña. */
  label: string;
  /** Una fuente por pestaña: si falla o no está autorizada, la pestaña no se ofrece. */
  source: DashboardDataSourceId;
}

/** Pestañas de Tendencia y su contrato (HLD-MOD02 v3.0 §3; contrato DS de gráficas §6). */
export const DASHBOARD_TREND_REGISTRY: Record<DashboardTrendId, DashboardTrendDefinition> = {
  subscribers: { id: 'subscribers', label: 'Suscriptores', source: 'subscribers-summary' },
  collections: { id: 'collections', label: 'Recaudo', source: 'billing-summary' },
  cases: { id: 'cases', label: 'Casos', source: 'cases-series' },
};

/** Fuente remota que sostiene cada fila de la cola de atención (una por fila). */
export const DASHBOARD_ATTENTION_SOURCES: Record<DashboardAttentionId, DashboardDataSourceId> = {
  'cases-breached': 'assurance',
  'visits-overdue': 'wfm',
  'requests-overdue': 'wfm',
  'provisioning-failed': 'provisioning',
  'offers-at-risk': 'commercial',
  'cases-at-risk': 'assurance',
  'cutoff-today': 'cutoff',
  'provisioning-unfinished': 'provisioning',
  'requests-ready': 'wfm',
  'plans-without-price': 'commercial',
  'fiscal-incomplete': 'subscribers',
  'stock-below-minimum': 'replenishment',
  'configuration-pending': 'tenant-summary',
};

export interface DashboardModuleHealthDefinition {
  id: DashboardModuleHealthId;
  label: string;
  /** Fuentes remotas; vacío = chip de navegación honesto (Sin dato). */
  sources: readonly DashboardDataSourceId[];
  /** Destino cuando no hay señal que reconcilie un filtro. */
  fallbackHref: string;
}

export const DASHBOARD_MODULE_HEALTH_REGISTRY: Record<
  DashboardModuleHealthId,
  DashboardModuleHealthDefinition
> = {
  scheduling: {
    id: 'scheduling',
    label: 'Programación',
    sources: ['wfm'],
    fallbackHref: '/dashboard/scheduling',
  },
  'help-desk': {
    id: 'help-desk',
    label: 'Mesa de ayuda',
    sources: ['assurance'],
    fallbackHref: '/dashboard/assurance',
  },
  commercial: {
    id: 'commercial',
    label: 'Comercial',
    sources: ['commercial'],
    fallbackHref: '/dashboard/commercial',
  },
  opportunities: {
    id: 'opportunities',
    label: 'Oportunidades',
    sources: ['crm'],
    fallbackHref: '/dashboard/crm/expedientes?view=open',
  },
  inventory: {
    id: 'inventory',
    label: 'Inventario',
    sources: ['inventory'],
    fallbackHref: '/dashboard/inventory',
  },
  configuration: {
    id: 'configuration',
    label: 'Configuración',
    sources: ['tenant-summary'],
    fallbackHref: '/dashboard/settings',
  },
  operations: {
    id: 'operations',
    label: 'Operaciones',
    sources: [],
    fallbackHref: '/dashboard/operations',
  },
};

/** Tope visual B1b. Los chips de overflow salen tras «Ver más módulos». */
export const DASHBOARD_MODULE_HEALTH_VISIBLE_CAP = 8;
export const DASHBOARD_MODULE_HEALTH_OVERFLOW_IDS: readonly DashboardModuleHealthId[] = [
  'operations',
];

export function resolveDashboardMetric(id: DashboardMetricId): DashboardMetricDefinition {
  return DASHBOARD_METRIC_REGISTRY[id];
}

export function resolveDashboardBlock(id: DashboardBlockId): DashboardBlockDefinition {
  return DASHBOARD_BLOCK_REGISTRY[id];
}

/**
 * Enlace a la Agenda del día. `today` es el día de la empresa; vacío (la zona aún no llega) abre
 * la Agenda sin fecha: ella resuelve su «hoy» con la zona de la empresa, nunca la del navegador.
 */
/** «Por agendar»: el alcance sobre el que se cuentan las solicitudes con atención vencida. */
export const OPEN_REQUESTS_HREF = '/dashboard/scheduling/pending-visits?status=OPEN';

export function agendaDayHref(today: string): string {
  return today
    ? `/dashboard/scheduling/agenda?view=day&fromDate=${encodeURIComponent(today)}`
    : '/dashboard/scheduling/agenda?view=day';
}

/** Piezas de una composición (o del techo) que piden datos remotos. */
export interface DashboardSourceParts {
  metricIds: readonly DashboardMetricId[];
  attentionIds: readonly DashboardAttentionId[];
  areaIds: readonly DashboardAreaId[];
  trendIds: readonly DashboardTrendId[];
  blockIds: readonly DashboardBlockId[];
}

/**
 * Fuentes que exigen las piezas dadas. Los chips de navegación no añaden peticiones (técnico no
 * pide el resumen de campo). Sirve a la composición y, en pruebas, al techo de autorización.
 */
export function collectDashboardPartSources(
  parts: DashboardSourceParts,
): ReadonlySet<DashboardDataSourceId> {
  const sources = new Set<DashboardDataSourceId>();
  for (const metricId of parts.metricIds) {
    for (const source of resolveDashboardMetric(metricId).sources) sources.add(source);
  }
  for (const attentionId of parts.attentionIds) {
    sources.add(DASHBOARD_ATTENTION_SOURCES[attentionId]);
  }
  for (const areaId of parts.areaIds) {
    for (const source of DASHBOARD_AREA_REGISTRY[areaId].sources) sources.add(source);
  }
  for (const trendId of parts.trendIds) {
    sources.add(DASHBOARD_TREND_REGISTRY[trendId].source);
  }
  for (const blockId of parts.blockIds) {
    for (const source of resolveDashboardBlock(blockId).sources) sources.add(source);
  }
  return sources;
}

/**
 * Clave que abre cada fuente del inicio: la misma que exige su endpoint. Es la única autoridad de la
 * composición; sin la clave la fuente no se pide ni se compone la pieza que la usa. `[]` = pública.
 */
export const DASHBOARD_SOURCE_PERMISSIONS: Record<
  DashboardDataSourceId,
  readonly AccessPermissionKey[]
> = {
  'public-branding': [],
  'tenant-summary': [AccessPermissionKey.TENANT_SUMMARY_READ],
  'tenant-me': [AccessPermissionKey.TENANT_READ],
  wfm: [AccessPermissionKey.WFM_DISPATCH_READ],
  'today-agenda': [AccessPermissionKey.WFM_SCHEDULE_READ],
  assurance: [AccessPermissionKey.ASSURANCE_DASHBOARD_READ],
  commercial: [AccessPermissionKey.COMMERCIAL_CATALOG_READ],
  inventory: [AccessPermissionKey.INVENTORY_STOCK_READ],
  crm: [AccessPermissionKey.CRM_EXPEDIENTES_READ],
  audit: [AccessPermissionKey.AUDIT_LOGS_READ],
  subscribers: [AccessPermissionKey.CRM_SUBSCRIBERS_LIST],
  cutoff: [AccessPermissionKey.CRM_BILLING_CYCLES_READ],
  provisioning: [AccessPermissionKey.NETWORK_PROVISIONING_READ],
  replenishment: [AccessPermissionKey.INVENTORY_STOCK_READ],
  'billing-summary': [AccessPermissionKey.BILLING_DASHBOARD_READ],
  'subscribers-summary': [AccessPermissionKey.CRM_SUBSCRIBERS_DASHBOARD_READ],
  'cases-series': [AccessPermissionKey.ASSURANCE_DASHBOARD_SERIES_READ],
};

/** Orden del inicio completo; cada composición es este catálogo filtrado por clave. */
const METRIC_ORDER: readonly DashboardMetricId[] = [
  'P-1',
  'P-2',
  'P-3',
  'I-3',
  'I-1',
  'I-7',
  'I-2',
  'I-4',
  'I-5',
  'I-6',
];
const METRIC_CAP = 5;
const ATTENTION_ORDER: readonly DashboardAttentionId[] = [
  'cases-breached',
  'visits-overdue',
  'requests-overdue',
  'provisioning-failed',
  'offers-at-risk',
  'cases-at-risk',
  'cutoff-today',
  'provisioning-unfinished',
  'requests-ready',
  'plans-without-price',
  'fiscal-incomplete',
  'stock-below-minimum',
  'configuration-pending',
];
const AREA_ORDER: readonly DashboardAreaId[] = [
  'help-desk',
  'scheduling',
  'opportunities',
  'billing',
  'provisioning',
  'inventory',
  'subscribers',
];
const TREND_ORDER: readonly DashboardTrendId[] = ['subscribers', 'collections', 'cases'];
const DOMINANT_BLOCK_ORDER: readonly DashboardBlockId[] = [
  'today-agenda',
  'field-attention',
  'commercial-attention',
];

/** Las ofertas en riesgo exigen además leer ofertas: el catálogo solo no las abre. */
const OFFERS_PIECES: ReadonlySet<string> = new Set(['I-6', 'offers-at-risk']);

type HasPermission = (permission: AccessPermissionKey) => boolean;

const canOpenSource = (hasPermission: HasPermission, source: DashboardDataSourceId): boolean =>
  DASHBOARD_SOURCE_PERMISSIONS[source].every((key) => hasPermission(key));

const canOpenSources = (
  hasPermission: HasPermission,
  sources: readonly DashboardDataSourceId[],
): boolean => sources.every((source) => canOpenSource(hasPermission, source));

type ProfileComposition = Omit<
  DashboardComposition,
  'historyMinimized' | 'fieldAttentionMax' | 'commercialAttentionPlansOnly'
> &
  Partial<
    Pick<
      DashboardComposition,
      'historyMinimized' | 'fieldAttentionMax' | 'commercialAttentionPlansOnly'
    >
  >;

interface PresentationProfile {
  /** Nombre de la presentación (no es un rol: se reconoce por las claves de la persona). */
  id: string;
  composition: ProfileComposition;
  /** Claves que la plantilla del perfil tiene además de las que piden sus piezas. */
  alsoRequires?: readonly AccessPermissionKey[];
  /** Claves que descartan la presentación (evita que un perfil mínimo absorba a uno más amplio). */
  unless?: readonly AccessPermissionKey[];
}

const EMPTY_COMPOSITION = {
  metricIds: [],
  attentionIds: [],
  areaIds: [],
  trendIds: [],
  moduleHealthIds: [],
  dominantBlockId: null,
  supportBlockIds: [],
} as const;

/**
 * Presentaciones curadas de los perfiles estándar (UX U-D5 §3; ADR-120 F-06). El orden de las
 * celdas, la pieza dominante y los topes no se derivan de una clave suelta: se reconocen por la
 * firma de claves de la plantilla (todas las que piden sus piezas) y se aplican tal cual. Va de lo
 * más amplio a lo más estrecho, así un perfil que incluye al otro gana la presentación completa.
 * Quien no completa ninguna firma recibe la composición genérica por clave (`composeByKeys`).
 * Nunca se lee el rol de la sesión.
 */
const PRESENTATION_PROFILES: readonly PresentationProfile[] = [
  {
    id: 'administración',
    alsoRequires: [AccessPermissionKey.TENANT_SUMMARY_READ],
    composition: {
      metricIds: ['P-1', 'P-2', 'P-3', 'I-3', 'I-1'],
      attentionIds: [
        'cases-breached',
        'visits-overdue',
        'requests-overdue',
        'provisioning-failed',
        'offers-at-risk',
        'cases-at-risk',
        'cutoff-today',
        'provisioning-unfinished',
        'requests-ready',
        'plans-without-price',
        'fiscal-incomplete',
        'stock-below-minimum',
        'configuration-pending',
      ],
      areaIds: ['help-desk', 'scheduling', 'opportunities', 'billing', 'provisioning', 'inventory'],
      trendIds: ['subscribers', 'collections', 'cases'],
      moduleHealthIds: [],
      dominantBlockId: 'today-agenda',
      supportBlockIds: ['change-history'],
      showOperationalTenantCard: false,
    },
  },
  {
    id: 'comercial',
    composition: {
      // Tope de 5 celdas: «Planes sin precio» cede su lugar a Recaudo y Cartera y sigue en la cola.
      metricIds: ['I-7', 'P-1', 'P-2', 'P-3', 'I-6'],
      attentionIds: ['offers-at-risk', 'plans-without-price'],
      areaIds: ['opportunities', 'subscribers', 'billing'],
      trendIds: ['subscribers', 'collections'],
      moduleHealthIds: [],
      dominantBlockId: 'commercial-attention',
      supportBlockIds: [],
      showOperationalTenantCard: false,
    },
  },
  {
    id: 'finanzas',
    composition: {
      metricIds: ['P-2', 'P-3', 'P-1', 'I-5'],
      attentionIds: ['plans-without-price', 'fiscal-incomplete', 'cutoff-today'],
      areaIds: ['billing', 'subscribers'],
      trendIds: ['collections', 'subscribers'],
      moduleHealthIds: [],
      dominantBlockId: 'commercial-attention',
      supportBlockIds: [],
      showOperationalTenantCard: false,
      commercialAttentionPlansOnly: true,
    },
  },
  {
    id: 'monitoreo',
    composition: {
      metricIds: ['I-1', 'I-2', 'I-3', 'I-4'],
      attentionIds: [
        'cases-breached',
        'visits-overdue',
        'requests-overdue',
        'provisioning-failed',
        'cases-at-risk',
        'cutoff-today',
        'provisioning-unfinished',
        'requests-ready',
        'stock-below-minimum',
      ],
      areaIds: ['help-desk', 'scheduling', 'provisioning', 'inventory'],
      trendIds: ['cases'],
      moduleHealthIds: [],
      dominantBlockId: 'field-attention',
      supportBlockIds: [],
      showOperationalTenantCard: false,
    },
  },
  {
    id: 'soporte',
    composition: {
      metricIds: ['I-3', 'I-4', 'I-1', 'I-2'],
      attentionIds: [
        'cases-breached',
        'visits-overdue',
        'requests-overdue',
        'cases-at-risk',
        'cutoff-today',
        'requests-ready',
      ],
      areaIds: ['help-desk', 'scheduling'],
      trendIds: ['cases'],
      moduleHealthIds: [],
      dominantBlockId: 'field-attention',
      supportBlockIds: [],
      showOperationalTenantCard: false,
      fieldAttentionMax: 3,
    },
  },
  {
    id: 'auditoría',
    unless: [
      AccessPermissionKey.WFM_DISPATCH_READ,
      AccessPermissionKey.BILLING_DASHBOARD_READ,
      AccessPermissionKey.NETWORK_PROVISIONING_READ,
      AccessPermissionKey.TENANT_SUMMARY_READ,
    ],
    composition: {
      ...EMPTY_COMPOSITION,
      // Solo el historial minimizado, aunque tenga claves de lectura comercial u operativa.
      supportBlockIds: ['change-history'],
      showOperationalTenantCard: true,
      historyMinimized: true,
    },
  },
  {
    id: 'campo',
    alsoRequires: [AccessPermissionKey.WFM_SCHEDULE_READ],
    unless: [
      AccessPermissionKey.ASSURANCE_DASHBOARD_READ,
      AccessPermissionKey.WFM_DISPATCH_READ,
      AccessPermissionKey.AUDIT_LOGS_READ,
      AccessPermissionKey.BILLING_DASHBOARD_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
      AccessPermissionKey.COMMERCIAL_CATALOG_READ,
    ],
    composition: {
      ...EMPTY_COMPOSITION,
      // Chip de navegación a la agenda: no pide el resumen de campo ni los cortes del día.
      moduleHealthIds: ['scheduling'],
      showOperationalTenantCard: true,
    },
  },
];

const profileRequiredKeys = (profile: PresentationProfile): readonly AccessPermissionKey[] => {
  const c = profile.composition;
  const sources = collectDashboardPartSources({
    ...c,
    blockIds: [...(c.dominantBlockId ? [c.dominantBlockId] : []), ...c.supportBlockIds],
  });
  const keys = new Set<AccessPermissionKey>(profile.alsoRequires ?? []);
  for (const source of sources) {
    for (const key of DASHBOARD_SOURCE_PERMISSIONS[source]) keys.add(key);
  }
  const usesOffers = [...c.metricIds, ...c.attentionIds].some((id) => OFFERS_PIECES.has(id));
  if (usesOffers) keys.add(AccessPermissionKey.COMMERCIAL_OFFERS_READ);
  // La agenda del día muestra los cortes si puede; no se exigen para reconocer el perfil.
  if (c.dominantBlockId === 'today-agenda') {
    keys.delete(AccessPermissionKey.CRM_BILLING_CYCLES_READ);
  }
  return Array.from(keys);
};

const findProfile = (hasPermission: HasPermission) =>
  PRESENTATION_PROFILES.find(
    (candidate) =>
      profileRequiredKeys(candidate).every((key) => hasPermission(key)) &&
      !(candidate.unless ?? []).some((key) => hasPermission(key)),
  );

/** Presentación que corresponde a las claves de la persona, o `null` si no completa ninguna firma. */
export function resolvePresentationProfile(hasPermission: HasPermission): string | null {
  return findProfile(hasPermission)?.id ?? null;
}

/** Compone el inicio con las claves de la persona: presentación del perfil estándar o, si no, por clave. */
export function composeDashboard(hasPermission: HasPermission): DashboardComposition {
  const profile = findProfile(hasPermission);
  if (profile) {
    return {
      historyMinimized: false,
      fieldAttentionMax: 5,
      commercialAttentionPlansOnly: false,
      ...profile.composition,
    };
  }
  return composeByKeys(hasPermission);
}

/** Composición genérica para quien no completa la firma de un perfil estándar: solo lo que sus claves abren. */
function composeByKeys(hasPermission: HasPermission): DashboardComposition {
  const canOffers = hasPermission(AccessPermissionKey.COMMERCIAL_OFFERS_READ);
  const allowedPiece = (id: string) => !OFFERS_PIECES.has(id) || canOffers;

  const metricIds = METRIC_ORDER.filter(
    (id) =>
      allowedPiece(id) && canOpenSources(hasPermission, DASHBOARD_METRIC_REGISTRY[id].sources),
  ).slice(0, METRIC_CAP);
  const attentionIds = ATTENTION_ORDER.filter(
    (id) => allowedPiece(id) && canOpenSource(hasPermission, DASHBOARD_ATTENTION_SOURCES[id]),
  );
  const areaIds = AREA_ORDER.filter((id) =>
    canOpenSources(hasPermission, DASHBOARD_AREA_REGISTRY[id].sources),
  );
  const trendIds = TREND_ORDER.filter((id) =>
    canOpenSource(hasPermission, DASHBOARD_TREND_REGISTRY[id].source),
  );

  // La agenda se compone con las visitas (`schedule.read`); los cortes del día son parte del bloque.
  const dominantBlockId =
    DOMINANT_BLOCK_ORDER.find((id) => {
      const sources = DASHBOARD_BLOCK_REGISTRY[id].sources;
      return id === 'today-agenda'
        ? canOpenSource(hasPermission, 'today-agenda')
        : canOpenSources(hasPermission, sources);
    }) ?? null;
  const supportBlockIds: DashboardBlockId[] = canOpenSource(hasPermission, 'audit')
    ? ['change-history']
    : [];

  const hasOperational =
    metricIds.length > 0 ||
    attentionIds.length > 0 ||
    areaIds.length > 0 ||
    trendIds.length > 0 ||
    dominantBlockId !== null;
  // Quien solo puede abrir Programación (p. ej. solicitudes de visita) entra por el chip de navegación.
  const moduleHealthIds: DashboardModuleHealthId[] =
    !hasOperational &&
    (hasPermission(AccessPermissionKey.WFM_VISIT_REQUESTS_READ) ||
      hasPermission(AccessPermissionKey.WFM_SCHEDULE_READ))
      ? ['scheduling']
      : [];

  return {
    metricIds,
    attentionIds,
    areaIds,
    trendIds,
    moduleHealthIds,
    dominantBlockId,
    supportBlockIds,
    showOperationalTenantCard: !hasOperational,
    historyMinimized: !hasOperational,
    fieldAttentionMax: 5,
    commercialAttentionPlansOnly: !canOffers,
  };
}

/**
 * Fuentes a pedir en el fan-out (R-1): la identidad pública, la ficha de la empresa que su clave
 * abre y las de las piezas compuestas. Nunca una fuente sin su clave.
 */
export function resolveDashboardDataSources(
  composition: DashboardComposition,
  hasPermission: HasPermission,
): readonly DashboardDataSourceId[] {
  const sources = new Set<DashboardDataSourceId>(['public-branding']);

  if (canOpenSource(hasPermission, 'tenant-summary')) {
    sources.add('tenant-summary');
  } else if (composition.showOperationalTenantCard && canOpenSource(hasPermission, 'tenant-me')) {
    sources.add('tenant-me');
  }

  const parts = collectDashboardPartSources({
    ...composition,
    blockIds: listCompositionBlockIds(composition),
  });
  // Una pieza puede nombrar una fuente opcional (cortes del día): sin su clave no se pide.
  for (const source of parts) {
    if (canOpenSource(hasPermission, source)) sources.add(source);
  }

  return Array.from(sources);
}

export function listCompositionBlockIds(
  composition: DashboardComposition,
): readonly DashboardBlockId[] {
  const ids: DashboardBlockId[] = [];
  if (composition.dominantBlockId) ids.push(composition.dominantBlockId);
  ids.push(...composition.supportBlockIds);
  return ids;
}
/**
 * Tinte de métrica del inicio (UX U-D / DS v1.4).
 * `warning`/`error` solo si hay señal (`value > 0` o delta). Cero no es urgencia.
 * `primary`/`neutral` se conservan.
 */
export function resolveDashboardMetricAccent(options: {
  declared: DashboardMetricAccent;
  value: number | null;
  hasDelta: boolean;
}): DashboardMetricAccent {
  const { declared, value, hasDelta } = options;
  if (declared !== 'warning' && declared !== 'error') {
    return declared;
  }
  const hasSignal = (value != null && value > 0) || hasDelta;
  return hasSignal ? declared : 'neutral';
}

export function resolveDashboardModuleHealth(
  id: DashboardModuleHealthId,
): DashboardModuleHealthDefinition {
  return DASHBOARD_MODULE_HEALTH_REGISTRY[id];
}

/**
 * Parte la lista de chips en visibles vs overflow («Ver más módulos»).
 * Los chips de overflow (Operaciones) salen primero si se supera el tope.
 */
export function splitDashboardModuleHealthIds(ids: readonly DashboardModuleHealthId[]): {
  visibleIds: readonly DashboardModuleHealthId[];
  overflowIds: readonly DashboardModuleHealthId[];
} {
  if (ids.length <= DASHBOARD_MODULE_HEALTH_VISIBLE_CAP) {
    return { visibleIds: ids, overflowIds: [] };
  }

  const overflowSet = new Set<DashboardModuleHealthId>(DASHBOARD_MODULE_HEALTH_OVERFLOW_IDS);
  const pinned: DashboardModuleHealthId[] = [];
  const overflow: DashboardModuleHealthId[] = [];
  for (const id of ids) {
    if (overflowSet.has(id)) overflow.push(id);
    else pinned.push(id);
  }

  if (pinned.length <= DASHBOARD_MODULE_HEALTH_VISIBLE_CAP) {
    return { visibleIds: pinned, overflowIds: overflow };
  }

  return {
    visibleIds: pinned.slice(0, DASHBOARD_MODULE_HEALTH_VISIBLE_CAP),
    overflowIds: [...pinned.slice(DASHBOARD_MODULE_HEALTH_VISIBLE_CAP), ...overflow],
  };
}
