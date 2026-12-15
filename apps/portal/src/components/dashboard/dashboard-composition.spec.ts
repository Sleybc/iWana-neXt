import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { STANDARD_TEMPLATE_DASHBOARD_KEYS } from './dashboard-template-fixtures';
import {
  DASHBOARD_AREA_REGISTRY,
  DASHBOARD_ATTENTION_SOURCES,
  DASHBOARD_BLOCK_REGISTRY,
  DASHBOARD_METRIC_REGISTRY,
  DASHBOARD_MODULE_HEALTH_REGISTRY,
  DASHBOARD_SOURCE_PERMISSIONS,
  DASHBOARD_TREND_REGISTRY,
  composeDashboard,
  listCompositionBlockIds,
  resolveDashboardBlock,
  resolveDashboardDataSources,
  resolveDashboardMetric,
  resolveDashboardMetricAccent,
  resolvePresentationProfile,
  resolveDashboardModuleHealth,
  splitDashboardModuleHealthIds,
  agendaDayHref,
  type DashboardDataSourceId,
  type DashboardMetricId,
} from './dashboard-composition';

const K = AccessPermissionKey;
const grant =
  (...keys: AccessPermissionKey[]) =>
  (permission: AccessPermissionKey) =>
    keys.includes(permission);
const ALL_SOURCES = Object.keys(DASHBOARD_SOURCE_PERMISSIONS) as DashboardDataSourceId[];
const ALL_KEYS = Array.from(new Set(ALL_SOURCES.flatMap((s) => DASHBOARD_SOURCE_PERMISSIONS[s])));
const ALL_DASHBOARD_KEYS = [...ALL_KEYS, K.COMMERCIAL_OFFERS_READ];

describe('composeDashboard (por clave efectiva, F-06)', () => {
  it('sin claves no compone nada operativo y muestra la ficha de la empresa', () => {
    const c = composeDashboard(grant());
    expect(c.metricIds).toEqual([]);
    expect(c.attentionIds).toEqual([]);
    expect(c.areaIds).toEqual([]);
    expect(c.trendIds).toEqual([]);
    expect(c.dominantBlockId).toBeNull();
    expect(c.supportBlockIds).toEqual([]);
    expect(c.showOperationalTenantCard).toBe(true);
  });

  it('con todas las claves del inicio compone la vista completa', () => {
    const c = composeDashboard(grant(...ALL_DASHBOARD_KEYS));
    expect(c.metricIds).toHaveLength(5);
    expect(c.attentionIds).toHaveLength(13);
    expect(c.areaIds).toEqual([
      'help-desk',
      'scheduling',
      'opportunities',
      'billing',
      'provisioning',
      'inventory',
    ]);
    expect(c.trendIds).toEqual(['subscribers', 'collections', 'cases']);
    expect(c.dominantBlockId).toBe('today-agenda');
    expect(c.supportBlockIds).toEqual(['change-history']);
    expect(c.showOperationalTenantCard).toBe(false);
  });

  it('cada fila de atención compuesta exige la clave de su fuente', () => {
    const c = composeDashboard(grant(...ALL_DASHBOARD_KEYS));
    for (const id of c.attentionIds) {
      const source = DASHBOARD_ATTENTION_SOURCES[id];
      expect(DASHBOARD_SOURCE_PERMISSIONS[source].every((key) => ALL_KEYS.includes(key))).toBe(
        true,
      );
    }
    const onlyAssurance = composeDashboard(grant(K.ASSURANCE_DASHBOARD_READ));
    expect(onlyAssurance.attentionIds).toEqual(['cases-breached', 'cases-at-risk']);
    expect(onlyAssurance.showOperationalTenantCard).toBe(false);
  });

  it('una pieza no se compone si falta la clave de alguna de sus fuentes', () => {
    const withoutAssurance = composeDashboard(
      grant(...ALL_DASHBOARD_KEYS.filter((k) => k !== K.ASSURANCE_DASHBOARD_READ)),
    );
    expect(withoutAssurance.areaIds).not.toContain('help-desk');
    expect(withoutAssurance.attentionIds).not.toContain('cases-breached');
  });

  it('las ofertas en riesgo exigen leer ofertas además del catálogo comercial', () => {
    const catalogOnly = composeDashboard(grant(K.COMMERCIAL_CATALOG_READ));
    expect(catalogOnly.attentionIds).not.toContain('offers-at-risk');
    expect(catalogOnly.metricIds).not.toContain('I-6');
    const withOffers = composeDashboard(grant(K.COMMERCIAL_CATALOG_READ, K.COMMERCIAL_OFFERS_READ));
    expect(withOffers.attentionIds).toContain('offers-at-risk');
  });

  it('la agenda del día depende de leer la programación, no del perfil', () => {
    // Sola, la lectura de programación es la presentación de campo; con otras claves la agenda se compone por clave.
    expect(composeDashboard(grant(K.WFM_SCHEDULE_READ)).dominantBlockId).toBeNull();
    expect(
      composeDashboard(grant(K.WFM_SCHEDULE_READ, K.ASSURANCE_DASHBOARD_READ)).dominantBlockId,
    ).toBe('today-agenda');
    expect(composeDashboard(grant()).dominantBlockId).toBeNull();
  });

  it('el historial de cambios depende de la clave de auditoría', () => {
    expect(composeDashboard(grant(K.AUDIT_LOGS_READ)).supportBlockIds).toEqual(['change-history']);
    expect(composeDashboard(grant(K.AUDIT_LOGS_READ)).showOperationalTenantCard).toBe(true);
    expect(composeDashboard(grant(K.WFM_SCHEDULE_READ)).supportBlockIds).toEqual([]);
  });

  it('quien solo puede abrir solicitudes de visita entra por el chip de Programación', () => {
    const c = composeDashboard(grant(K.WFM_VISIT_REQUESTS_READ));
    expect(c.moduleHealthIds).toEqual(['scheduling']);
    expect(composeDashboard(grant(...ALL_DASHBOARD_KEYS)).moduleHealthIds).toEqual([]);
  });

  it('no compone el panel Accesos rápidos (CA-CM-09)', () => {
    expect(Object.keys(DASHBOARD_BLOCK_REGISTRY)).not.toContain('quick-actions');
    const ids = listCompositionBlockIds(composeDashboard(grant(...ALL_DASHBOARD_KEYS)));
    expect(ids as readonly string[]).not.toContain('quick-actions');
  });
});

describe('resolveDashboardDataSources (por clave)', () => {
  it('sin claves solo pide la identidad pública', () => {
    const hasPermission = grant();
    const sources = resolveDashboardDataSources(composeDashboard(hasPermission), hasPermission);
    expect(sources).toEqual(['public-branding']);
  });

  it('pide la ficha de la empresa por su clave y las fuentes de las piezas compuestas', () => {
    const hasPermission = grant(K.TENANT_READ);
    const sources = resolveDashboardDataSources(composeDashboard(hasPermission), hasPermission);
    expect(sources).toEqual(['public-branding', 'tenant-me']);

    const withSummary = grant(K.TENANT_SUMMARY_READ, K.ASSURANCE_DASHBOARD_READ);
    expect(resolveDashboardDataSources(composeDashboard(withSummary), withSummary)).toEqual(
      expect.arrayContaining(['public-branding', 'tenant-summary', 'assurance']),
    );
  });

  it('nunca pide una fuente cuya clave no se tiene', () => {
    const hasPermission = grant(K.ASSURANCE_DASHBOARD_READ, K.CRM_SUBSCRIBERS_LIST);
    const sources = resolveDashboardDataSources(composeDashboard(hasPermission), hasPermission);
    for (const source of sources) {
      expect(DASHBOARD_SOURCE_PERMISSIONS[source].every((key) => hasPermission(key))).toBe(true);
    }
  });

  it('el fan-out no pide una fuente cuya clave no se tiene, ni siquiera la opcional de un bloque', () => {
    const hasPermission = grant(K.WFM_SCHEDULE_READ, K.ASSURANCE_DASHBOARD_READ);
    const sources = resolveDashboardDataSources(composeDashboard(hasPermission), hasPermission);
    expect(sources).toContain('today-agenda');
    expect(sources).not.toContain('cutoff');
  });

  it('con todas las claves el fan-out cubre toda fuente del espejo sin inventar otras', () => {
    const hasPermission = grant(...ALL_DASHBOARD_KEYS);
    const sources = resolveDashboardDataSources(composeDashboard(hasPermission), hasPermission);
    for (const source of sources) expect(ALL_SOURCES).toContain(source);
  });
});

describe('registros del inicio', () => {
  it('cada métrica del registro tiene id estable I-1…I-7 y P-1…P-3', () => {
    const ids = Object.keys(DASHBOARD_METRIC_REGISTRY) as DashboardMetricId[];
    expect(ids.sort()).toEqual([
      'I-1',
      'I-2',
      'I-3',
      'I-4',
      'I-5',
      'I-6',
      'I-7',
      'P-1',
      'P-2',
      'P-3',
    ]);
  });

  it('resuelve cada definición desde su registro correspondiente', () => {
    for (const d of Object.values(DASHBOARD_METRIC_REGISTRY)) {
      expect(resolveDashboardMetric(d.id)).toBe(d);
    }
    for (const d of Object.values(DASHBOARD_BLOCK_REGISTRY)) {
      expect(resolveDashboardBlock(d.id)).toBe(d);
    }
  });

  it('las áreas y pestañas de tendencia solo leen fuentes con clave declarada', () => {
    for (const area of Object.values(DASHBOARD_AREA_REGISTRY)) {
      for (const source of area.sources) expect(ALL_SOURCES).toContain(source);
    }
    for (const trend of Object.values(DASHBOARD_TREND_REGISTRY)) {
      expect(ALL_SOURCES).toContain(trend.source);
    }
    expect(DASHBOARD_MODULE_HEALTH_REGISTRY.scheduling).toBeDefined();
    expect(resolveDashboardModuleHealth('scheduling')).toBeDefined();
  });

  it('enlaza la Agenda con el día de la empresa y, sin él, sin fecha', () => {
    expect(agendaDayHref('2026-12-16')).toBe(
      '/dashboard/scheduling/agenda?view=day&fromDate=2026-12-16',
    );
    expect(agendaDayHref('')).toBe('/dashboard/scheduling/agenda?view=day');
  });
});

describe('resolveDashboardMetricAccent', () => {
  it('conserva primary y neutral aunque el valor sea 0', () => {
    expect(resolveDashboardMetricAccent({ declared: 'primary', value: 0, hasDelta: false })).toBe(
      'primary',
    );
    expect(
      resolveDashboardMetricAccent({ declared: 'neutral', value: null, hasDelta: false }),
    ).toBe('neutral');
  });

  it('apaga warning/error sin señal y los conserva con valor o delta', () => {
    expect(resolveDashboardMetricAccent({ declared: 'warning', value: 0, hasDelta: false })).toBe(
      'neutral',
    );
    expect(resolveDashboardMetricAccent({ declared: 'error', value: null, hasDelta: false })).toBe(
      'neutral',
    );
    expect(resolveDashboardMetricAccent({ declared: 'warning', value: 2, hasDelta: false })).toBe(
      'warning',
    );
    expect(resolveDashboardMetricAccent({ declared: 'error', value: 0, hasDelta: true })).toBe(
      'error',
    );
  });

  it('el overflow recorta Operaciones y conserva los chips con contrato', () => {
    const nine = [
      'scheduling',
      'help-desk',
      'commercial',
      'opportunities',
      'inventory',
      'configuration',
      'operations',
      'scheduling',
      'help-desk',
    ] as const;
    const split = splitDashboardModuleHealthIds(nine);
    expect(split.visibleIds).not.toContain('operations');
    expect(split.overflowIds).toEqual(['operations']);
    expect(split.visibleIds).toHaveLength(8);
  });
});

/** Composición que mostraba cada perfil estándar antes de F-06 (`git show HEAD:…/dashboard-role-composition.ts`). */
const ADMIN_ATTENTION = [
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
] as const;
const NONE = {
  metricIds: [],
  attentionIds: [],
  areaIds: [],
  trendIds: [],
  moduleHealthIds: [],
  dominantBlockId: null,
  supportBlockIds: [],
};
const PREVIOUS_COMPOSITION = {
  [UserRole.ADMIN]: {
    metricIds: ['P-1', 'P-2', 'P-3', 'I-3', 'I-1'],
    attentionIds: ADMIN_ATTENTION,
    areaIds: ['help-desk', 'scheduling', 'opportunities', 'billing', 'provisioning', 'inventory'],
    trendIds: ['subscribers', 'collections', 'cases'],
    moduleHealthIds: [],
    dominantBlockId: 'today-agenda',
    supportBlockIds: ['change-history'],
    showOperationalTenantCard: false,
    historyMinimized: false,
    fieldAttentionMax: 5,
  },
  [UserRole.NOC]: {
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
    historyMinimized: false,
    fieldAttentionMax: 5,
  },
  [UserRole.SUPPORT]: {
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
    historyMinimized: false,
    fieldAttentionMax: 3,
  },
  [UserRole.SALES]: {
    metricIds: ['I-7', 'P-1', 'P-2', 'P-3', 'I-6'],
    attentionIds: ['offers-at-risk', 'plans-without-price'],
    areaIds: ['opportunities', 'subscribers', 'billing'],
    trendIds: ['subscribers', 'collections'],
    moduleHealthIds: [],
    dominantBlockId: 'commercial-attention',
    supportBlockIds: [],
    showOperationalTenantCard: false,
    commercialAttentionPlansOnly: false,
  },
  [UserRole.ACCOUNTANT]: {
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
  [UserRole.TECHNICIAN]: {
    ...NONE,
    moduleHealthIds: ['scheduling'],
    showOperationalTenantCard: true,
  },
  [UserRole.CONTRACTOR]: {
    ...NONE,
    moduleHealthIds: ['scheduling'],
    showOperationalTenantCard: true,
  },
  [UserRole.AUDITOR]: {
    ...NONE,
    supportBlockIds: ['change-history'],
    showOperationalTenantCard: true,
    historyMinimized: true,
  },
} as const;

describe('equivalencia por perfil estándar (F-06: el inicio igual que antes)', () => {
  it.each(Object.entries(PREVIOUS_COMPOSITION))(
    'con las claves de la plantilla de %s la composición es la de antes',
    (role, expected) => {
      const keys = STANDARD_TEMPLATE_DASHBOARD_KEYS[role as UserRole] ?? [];
      expect(composeDashboard(grant(...keys))).toMatchObject(expected);
    },
  );

  it('reconoce cada plantilla por sus claves, sin leer el rol', () => {
    const profileOf = (role: UserRole) =>
      resolvePresentationProfile(grant(...(STANDARD_TEMPLATE_DASHBOARD_KEYS[role] ?? [])));
    expect(profileOf(UserRole.ADMIN)).toBe('administración');
    expect(profileOf(UserRole.NOC)).toBe('monitoreo');
    expect(profileOf(UserRole.SUPPORT)).toBe('soporte');
    expect(profileOf(UserRole.SALES)).toBe('comercial');
    expect(profileOf(UserRole.ACCOUNTANT)).toBe('finanzas');
    expect(profileOf(UserRole.AUDITOR)).toBe('auditoría');
    expect(profileOf(UserRole.TECHNICIAN)).toBe('campo');
    expect(profileOf(UserRole.CONTRACTOR)).toBe('campo');
  });

  it('el técnico no pide agenda, cortes ni resumen de campo (chip de navegación)', () => {
    const hasPermission = grant(...(STANDARD_TEMPLATE_DASHBOARD_KEYS[UserRole.TECHNICIAN] ?? []));
    const sources = resolveDashboardDataSources(composeDashboard(hasPermission), hasPermission);
    expect(sources).toEqual(['public-branding']);
  });

  it('NOC y SUPPORT conservan Atención de campo aunque lean la programación', () => {
    for (const role of [UserRole.NOC, UserRole.SUPPORT]) {
      const hasPermission = grant(...(STANDARD_TEMPLATE_DASHBOARD_KEYS[role] ?? []));
      expect(hasPermission(K.WFM_SCHEDULE_READ)).toBe(true);
      expect(composeDashboard(hasPermission).dominantBlockId).toBe('field-attention');
    }
  });

  it('quien no completa ninguna plantilla recibe la composición por clave', () => {
    expect(resolvePresentationProfile(grant(K.ASSURANCE_DASHBOARD_READ))).toBeNull();
    expect(
      resolvePresentationProfile(grant(K.AUDIT_LOGS_READ, K.BILLING_DASHBOARD_READ)),
    ).toBeNull();
  });
});

describe('espejo clave ↔ endpoint (decoradores reales del API)', () => {
  const API_MODULES = join(__dirname, '../../../../api/src/modules');
  /** Controlador que sirve cada fuente del inicio. */
  const SOURCE_CONTROLLER: Partial<Record<DashboardDataSourceId, string>> = {
    'tenant-summary': 'tenant/tenant.controller.ts',
    'tenant-me': 'tenant/tenant.controller.ts',
    wfm: 'wfm/wfm.controller.ts',
    'today-agenda': 'wfm/wfm.controller.ts',
    assurance: 'assurance/assurance.controller.ts',
    commercial: 'commercial/controllers/commercial-dashboard.controller.ts',
    inventory: 'inventory/inventory.controller.ts',
    replenishment: 'inventory/inventory.controller.ts',
    audit: 'audit/audit.controller.ts',
    subscribers: 'crm/subscribers/subscribers.controller.ts',
    cutoff: 'crm/contracts/billing-cycles.controller.ts',
    provisioning: 'network/network-provisioning.controller.ts',
    'billing-summary': 'billing/dashboard/billing-dashboard.controller.ts',
    'subscribers-summary': 'crm/subscribers/dashboard/subscribers-dashboard.controller.ts',
    'cases-series': 'assurance/dashboard/assurance-dashboard-series.controller.ts',
    crm: 'crm/opportunities/opportunities.controller.ts',
  };
  const enumName = (key: AccessPermissionKey) =>
    Object.entries(AccessPermissionKey).find(([, value]) => value === key)?.[0];

  it('cada fuente con clave declara esa clave en el decorador de su controlador', () => {
    for (const source of ALL_SOURCES) {
      const keys = DASHBOARD_SOURCE_PERMISSIONS[source];
      if (keys.length === 0) continue;
      const file = SOURCE_CONTROLLER[source];
      expect(file).toBeDefined();
      const code = readFileSync(join(API_MODULES, file as string), 'utf8');
      for (const key of keys) {
        expect({
          source,
          decorated: code.includes(`AccessPermissionKey.${enumName(key)}`),
        }).toEqual({ source, decorated: true });
      }
    }
  });
});
