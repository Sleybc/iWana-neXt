import { AccessPermissionKey } from '@iwana/shared';
import { MIGRATION_PAGE_PERMISSIONS, MIGRATION_SETTINGS_HREF } from './migration/migration-labels';
import { buildRulesSettingsHref } from './rules/rules-settings-params';
import type { SettingsValueId } from './settings-values';

/**
 * Mapa único de Configuración (spec 2026-12-26 §2, D3): áreas, filas, permisos, sinónimos y fuente
 * del valor. Solo entran las secciones con pantalla. Las filas alimentan el inicio; las
 * subpantallas reciben las pestañas de `getSettingsTabs` (§16.1).
 */
export type SettingsRowId =
  | 'datos'
  | 'sedes'
  | 'horarios'
  | 'marca'
  | 'usuarios'
  | 'perfiles'
  | 'verificacion'
  | 'historial'
  | 'plantillas'
  | 'catalogo'
  | 'etiquetas'
  | 'reemplazos'
  | 'tiempos'
  | 'facturacion'
  | 'impuestos'
  | 'aplicacion-impuestos'
  | 'simulador'
  | 'red'
  | 'importaciones'
  | 'privacidad'
  | 'conservacion';

export type SettingsPermissionRule =
  | { all: readonly AccessPermissionKey[] }
  | { any: readonly AccessPermissionKey[] };

export interface SettingsRow {
  id: SettingsRowId;
  label: string;
  /** Rótulo de la pestaña cuando reúne esta fila y otra de su misma pantalla. */
  tabLabel?: string;
  description: string;
  href: string;
  permission: SettingsPermissionRule;
  synonyms: readonly string[];
  value?: SettingsValueId;
}

export interface SettingsArea {
  id: string;
  label: string;
  items: readonly SettingsRow[];
}

/** Entrada a Configuración (spec §2). */
export const SETTINGS_ENTRY_PERMISSION = AccessPermissionKey.SETTINGS_READ;

const requires = (...all: AccessPermissionKey[]): SettingsPermissionRule => ({ all });

export const SETTINGS_AREAS: readonly SettingsArea[] = [
  {
    id: 'empresa',
    label: 'Empresa',
    items: [
      {
        id: 'datos',
        label: 'Datos de la empresa',
        tabLabel: 'Datos y sedes',
        description: 'Identificación y contacto',
        href: '/dashboard/settings/organization',
        permission: requires(AccessPermissionKey.TENANT_READ),
        synonyms: ['nit', 'razón social', 'dirección', 'contacto'],
        value: 'companyName',
      },
      {
        id: 'sedes',
        label: 'Sedes',
        description: 'Oficinas, bodegas y puntos de atención',
        href: '/dashboard/settings/organization#sedes',
        permission: requires(AccessPermissionKey.ORGANIZATION_SITES_READ),
        synonyms: ['oficina', 'bodega', 'sucursal', 'punto de recaudo'],
        value: 'sites',
      },
      {
        id: 'horarios',
        label: 'Horarios y calendario',
        description: 'Atención, operaciones de campo, cierres y festivos',
        href: '/dashboard/settings/calendar',
        permission: requires(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE),
        synonyms: ['festivos', 'jornada', 'cierre', 'atención', 'operaciones de campo'],
        value: 'hours',
      },
      {
        id: 'marca',
        label: 'Marca',
        description: 'Logo y apariencia',
        href: '/dashboard/settings/branding',
        permission: requires(AccessPermissionKey.TENANT_READ),
        synonyms: ['logo', 'color', 'imagen', 'sello'],
        value: 'brand',
      },
    ],
  },
  {
    id: 'equipo-seguridad',
    label: 'Equipo y seguridad',
    items: [
      {
        id: 'usuarios',
        label: 'Usuarios',
        description: 'Personas con acceso al portal',
        href: '/dashboard/users',
        permission: requires(AccessPermissionKey.USERS_READ),
        synonyms: ['personas', 'equipo', 'invitar', 'cuenta'],
      },
      {
        id: 'perfiles',
        label: 'Perfiles de acceso',
        description: 'Qué puede hacer cada persona',
        href: '/dashboard/settings/access',
        permission: requires(
          AccessPermissionKey.ACCESS_PERMISSIONS_READ,
          AccessPermissionKey.ACCESS_PROFILES_READ,
        ),
        synonyms: ['permisos', 'accesos', 'roles'],
        value: 'profiles',
      },
      {
        id: 'verificacion',
        label: 'Verificación en dos pasos',
        description: 'Protección del ingreso',
        href: '/dashboard/settings/access#politicas-de-autenticacion',
        // Los de su pantalla: sin las dos lecturas de accesos, Accesos no se abre.
        permission: requires(
          AccessPermissionKey.TENANT_READ,
          AccessPermissionKey.ACCESS_PERMISSIONS_READ,
          AccessPermissionKey.ACCESS_PROFILES_READ,
        ),
        synonyms: ['2fa', 'mfa', 'contraseña', 'seguridad'],
        value: 'twoStep',
      },
      {
        id: 'historial',
        label: 'Historial de cambios',
        description: 'Quién hizo qué y cuándo',
        href: '/dashboard/actividad',
        permission: requires(AccessPermissionKey.AUDIT_LOGS_READ),
        synonyms: ['auditoría', 'registro', 'actividad'],
      },
    ],
  },
  {
    id: 'clientes-ventas',
    label: 'Clientes y ventas',
    items: [
      {
        id: 'catalogo',
        label: 'Catálogo comercial',
        description: 'Planes, adicionales y precios',
        href: '/dashboard/commercial',
        permission: requires(AccessPermissionKey.COMMERCIAL_CATALOG_READ),
        synonyms: ['precios', 'planes', 'servicios'],
      },
      {
        id: 'etiquetas',
        label: 'Etiquetas de suscriptor',
        description: 'Marcas para clasificar y filtrar',
        href: '/dashboard/settings/subscriber-tags',
        permission: requires(AccessPermissionKey.CRM_SUBSCRIBERS_TAGS_READ),
        synonyms: ['marcas', 'clasificar', 'filtrar'],
        value: 'tags',
      },
      {
        id: 'reemplazos',
        label: 'Reemplazos de catálogo',
        description: 'Qué producto puede sustituir a otro',
        href: buildRulesSettingsHref('compatibility'),
        permission: requires(AccessPermissionKey.COMMERCIAL_COMPATIBILITY_READ),
        synonyms: ['sustitución', 'cambio de plan'],
      },
    ],
  },
  {
    id: 'atencion',
    label: 'Atención',
    items: [
      {
        id: 'tiempos',
        label: 'Tiempos de atención',
        description: 'Plazos de respuesta y de solución',
        href: '/dashboard/settings/service-times',
        permission: requires(AccessPermissionKey.ASSURANCE_SLA_POLICIES_READ),
        synonyms: ['sla', 'pqr', 'plazo', 'respuesta', 'reclamos', 'quejas'],
        value: 'slaPolicies',
      },
    ],
  },
  {
    id: 'campo',
    label: 'Campo',
    items: [
      {
        id: 'plantillas',
        label: 'Plantillas de órdenes de trabajo',
        description: 'Qué se registra para cerrar cada trabajo',
        href: '/dashboard/settings/work-templates',
        permission: requires(AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_READ),
        synonyms: ['ot', 'instalación', 'mantenimiento'],
        value: 'workTemplates',
      },
    ],
  },
  {
    id: 'facturacion-impuestos',
    label: 'Facturación e impuestos',
    items: [
      {
        id: 'facturacion',
        label: 'Política de facturación',
        description: 'Cobro, vencimiento y corte',
        href: '/dashboard/settings/billing',
        permission: requires(AccessPermissionKey.BILLING_INVOICES_READ),
        synonyms: [
          'mora',
          'corte',
          'suspensión',
          'vencimiento',
          'gracia',
          'iva',
          'prorrateo',
          'prefijo',
          'saldo',
        ],
        value: 'billing',
      },
      {
        id: 'impuestos',
        label: 'Impuestos',
        description: 'Tributos y tarifas',
        href: buildRulesSettingsHref('tax-catalog'),
        permission: requires(AccessPermissionKey.TAXATION_READ),
        synonyms: ['iva', 'tributo', 'tarifa', 'retención'],
        value: 'taxes',
      },
      {
        id: 'aplicacion-impuestos',
        label: 'Aplicación de impuestos',
        description: 'A quién y cuándo se cobra cada impuesto',
        href: buildRulesSettingsHref('tax-rules-app'),
        permission: requires(AccessPermissionKey.TAXATION_READ),
        synonyms: ['iva', 'estrato', 'exento', 'excluido'],
      },
      {
        id: 'simulador',
        label: 'Simulador',
        description: 'Calcula un caso antes de facturar',
        href: buildRulesSettingsHref('tax-simulator'),
        permission: requires(AccessPermissionKey.TAXATION_SIMULATE),
        synonyms: ['probar', 'cálculo', 'iva'],
      },
    ],
  },
  {
    id: 'red',
    label: 'Red',
    items: [
      {
        id: 'red',
        label: 'Ajustes de red',
        description: 'Valores base de los equipos',
        href: '/dashboard/network/settings',
        permission: requires(AccessPermissionKey.NETWORK_CATALOG_READ),
        synonyms: ['router', 'ip', 'aprovisionamiento', 'monitoreo'],
      },
    ],
  },
  {
    id: 'datos-cumplimiento',
    label: 'Datos y cumplimiento',
    items: [
      {
        id: 'importaciones',
        label: 'Importaciones',
        description: 'Trae datos desde otro sistema',
        href: MIGRATION_SETTINGS_HREF,
        permission: { any: MIGRATION_PAGE_PERMISSIONS },
        synonyms: ['migración', 'cargar', 'excel', 'csv'],
      },
      {
        id: 'privacidad',
        label: 'Privacidad',
        description: 'Solicitudes, textos legales e incidentes',
        href: '/dashboard/privacy',
        permission: requires(AccessPermissionKey.PRIVACY_READ),
        synonyms: ['habeas data', 'datos personales', 'consentimiento'],
      },
      {
        id: 'conservacion',
        label: 'Conservación de datos',
        description: 'Cuánto tiempo se guarda cada dato',
        href: '/dashboard/settings/retention',
        permission: requires(AccessPermissionKey.PRIVACY_READ),
        synonyms: ['retención', 'borrado', 'archivo'],
      },
    ],
  },
];

/** Áreas y filas que la sesión puede ver; sin permiso no se pintan y el área vacía desaparece. */
export function getVisibleSettingsAreas(
  hasPermission: (permission: AccessPermissionKey) => boolean,
): SettingsArea[] {
  const allows = (rule: SettingsPermissionRule) =>
    'all' in rule ? rule.all.every(hasPermission) : rule.any.some(hasPermission);

  return SETTINGS_AREAS.map((area) => ({
    ...area,
    items: area.items.filter((row) => allows(row.permission)),
  })).filter((area) => area.items.length > 0);
}

/** Solo las pantallas bajo esta ruta son pestañas; el resto abre su módulo (§16.1). */
const SETTINGS_SCREENS_PATH = '/dashboard/settings/';

/** Pantalla de una fila: la ruta y la consulta; el ancla solo señala una sección dentro de ella. */
const screenOf = (href: string) => href.split('#')[0]!;

/**
 * Grupos y pestañas de las subpantallas a partir de las áreas visibles (spec §16.1): las filas de
 * una misma pantalla comparten pestaña, con el id y el enlace de la primera, y un grupo sin
 * pantallas no se ofrece.
 */
export function getSettingsTabs(areas: readonly SettingsArea[]) {
  return areas
    .map((area) => {
      const screens = new Map<string, SettingsRow[]>();
      for (const row of area.items) {
        if (!row.href.startsWith(SETTINGS_SCREENS_PATH)) continue;
        const screen = screenOf(row.href);
        screens.set(screen, [...(screens.get(screen) ?? []), row]);
      }
      return {
        id: area.id,
        label: area.label,
        items: Array.from(screens.values(), (rows) => {
          const first = rows[0]!;
          return {
            id: first.id,
            label: rows.length > 1 ? (first.tabLabel ?? first.label) : first.label,
            href: first.href,
          };
        }),
      };
    })
    .filter((area) => area.items.length > 0);
}
