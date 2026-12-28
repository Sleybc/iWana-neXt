import { AccessPermissionKey as P } from '@iwana/shared';
import { getSettingsTabs, getVisibleSettingsAreas, SETTINGS_AREAS } from './settings-map';
import { MIGRATION_COPY, MIGRATION_PAGE_PERMISSIONS } from './migration/migration-labels';
import {
  ACCESS_SETTINGS_COPY,
  BRANDING_SETTINGS_COPY,
  CALENDAR_SETTINGS_COPY,
  ORGANIZATION_SETTINGS_COPY,
} from './mod00-settings-labels';
import { RETENTION_COPY } from './retention-catalog';
import { SERVICE_TIMES_COPY } from './service-times-model';
import { WORK_TEMPLATES_COPY } from './work-templates-model';

const rows = SETTINGS_AREAS.flatMap((area) => area.items);
const visible = (...granted: P[]) =>
  getVisibleSettingsAreas((key) => granted.includes(key)).map((area) => ({
    area: area.label,
    rows: area.items.map((row) => row.id),
  }));

describe('mapa de Configuración (spec §2)', () => {
  it('cada subpantalla se titula como su fila', () => {
    const label = (id: string) => rows.find((row) => row.id === id)?.label;
    expect({
      datos: ORGANIZATION_SETTINGS_COPY.pageTitle,
      horarios: CALENDAR_SETTINGS_COPY.pageTitle,
      marca: BRANDING_SETTINGS_COPY.pageTitle,
      perfiles: ACCESS_SETTINGS_COPY.pageTitle,
      verificacion: ACCESS_SETTINGS_COPY.authPolicyTitle,
      importaciones: MIGRATION_COPY.pageTitle,
      tiempos: SERVICE_TIMES_COPY.title,
      plantillas: WORK_TEMPLATES_COPY.title,
      conservacion: RETENTION_COPY.title,
    }).toEqual({
      datos: label('datos'),
      horarios: label('horarios'),
      marca: label('marca'),
      perfiles: label('perfiles'),
      verificacion: label('verificacion'),
      importaciones: label('importaciones'),
      tiempos: label('tiempos'),
      plantillas: label('plantillas'),
      conservacion: label('conservacion'),
    });
  });

  it('contiene solo las filas con pantalla hoy, con su ruta y su permiso exacto', () => {
    expect(rows.map((row) => [row.id, row.href, row.permission])).toEqual([
      ['datos', '/dashboard/settings/organization', { all: [P.TENANT_READ] }],
      ['sedes', '/dashboard/settings/organization#sedes', { all: [P.ORGANIZATION_SITES_READ] }],
      ['horarios', '/dashboard/settings/calendar', { all: [P.ORGANIZATION_HOURS_MANAGE] }],
      ['marca', '/dashboard/settings/branding', { all: [P.TENANT_READ] }],
      ['usuarios', '/dashboard/users', { all: [P.USERS_READ] }],
      [
        'perfiles',
        '/dashboard/settings/access',
        { all: [P.ACCESS_PERMISSIONS_READ, P.ACCESS_PROFILES_READ] },
      ],
      [
        'verificacion',
        '/dashboard/settings/access#politicas-de-autenticacion',
        { all: [P.TENANT_READ, P.ACCESS_PERMISSIONS_READ, P.ACCESS_PROFILES_READ] },
      ],
      ['historial', '/dashboard/actividad', { all: [P.AUDIT_LOGS_READ] }],
      ['catalogo', '/dashboard/commercial', { all: [P.COMMERCIAL_CATALOG_READ] }],
      ['etiquetas', '/dashboard/settings/subscriber-tags', { all: [P.CRM_SUBSCRIBERS_TAGS_READ] }],
      [
        'reemplazos',
        '/dashboard/settings/rules?tab=compatibility',
        { all: [P.COMMERCIAL_COMPATIBILITY_READ] },
      ],
      ['tiempos', '/dashboard/settings/service-times', { all: [P.ASSURANCE_SLA_POLICIES_READ] }],
      [
        'plantillas',
        '/dashboard/settings/work-templates',
        { all: [P.OPERATIONS_EXECUTION_ORDER_TEMPLATES_READ] },
      ],
      ['facturacion', '/dashboard/settings/billing', { all: [P.BILLING_INVOICES_READ] }],
      ['impuestos', '/dashboard/settings/rules', { all: [P.TAXATION_READ] }],
      [
        'aplicacion-impuestos',
        '/dashboard/settings/rules?tab=tax-rules-app',
        { all: [P.TAXATION_READ] },
      ],
      ['simulador', '/dashboard/settings/rules?tab=tax-simulator', { all: [P.TAXATION_SIMULATE] }],
      ['red', '/dashboard/network/settings', { all: [P.NETWORK_CATALOG_READ] }],
      ['importaciones', '/dashboard/settings/imports', { any: MIGRATION_PAGE_PERMISSIONS }],
      ['privacidad', '/dashboard/privacy', { all: [P.PRIVACY_READ] }],
      ['conservacion', '/dashboard/settings/retention', { all: [P.PRIVACY_READ] }],
    ]);
  });

  it('CA-12: no muestra áreas ni filas propuestas, ni Inventario', () => {
    expect(SETTINGS_AREAS.map((area) => area.label)).toEqual([
      'Empresa',
      'Equipo y seguridad',
      'Clientes y ventas',
      'Atención',
      'Campo',
      'Facturación e impuestos',
      'Red',
      'Datos y cumplimiento',
    ]);
    expect(rows.map((row) => row.href).join()).not.toContain('inventory');
  });

  it('solo llevan valor las filas que la spec indica', () => {
    expect(rows.filter((row) => row.value).map((row) => row.id)).toEqual([
      'datos',
      'sedes',
      'horarios',
      'marca',
      'perfiles',
      'verificacion',
      'etiquetas',
      'tiempos',
      'plantillas',
      'facturacion',
      'impuestos',
    ]);
  });

  it('sin permiso la fila no existe y el área sin filas tampoco', () => {
    expect(visible()).toEqual([]);
    expect(visible(P.TAXATION_SIMULATE)).toEqual([
      { area: 'Facturación e impuestos', rows: ['simulador'] },
    ]);
  });

  it('exige todas las claves, o cualquiera, según la fila', () => {
    expect(visible(P.ACCESS_PERMISSIONS_READ)).toEqual([]);
    expect(visible(P.ACCESS_PERMISSIONS_READ, P.ACCESS_PROFILES_READ)).toEqual([
      { area: 'Equipo y seguridad', rows: ['perfiles'] },
    ]);
    expect(visible(P.TENANT_READ, P.ACCESS_PERMISSIONS_READ, P.ACCESS_PROFILES_READ)).toEqual([
      { area: 'Empresa', rows: ['datos', 'marca'] },
      { area: 'Equipo y seguridad', rows: ['perfiles', 'verificacion'] },
    ]);
    for (const key of MIGRATION_PAGE_PERMISSIONS) {
      expect(visible(key)).toEqual([{ area: 'Datos y cumplimiento', rows: ['importaciones'] }]);
    }
  });
});

describe('grupos y pestañas de las subpantallas (spec §16.1)', () => {
  const tabsFor = (hasPermission: (key: P) => boolean) =>
    getSettingsTabs(getVisibleSettingsAreas(hasPermission)).map((area) => [
      area.label,
      area.items.map((tab) => tab.label),
    ]);
  const everything = tabsFor(() => true);

  it('CA-27: con todos los permisos, las pestañas de la tabla y sin Red', () => {
    expect(everything).toEqual([
      ['Empresa', ['Datos y sedes', 'Horarios y calendario', 'Marca']],
      ['Equipo y seguridad', ['Perfiles de acceso']],
      ['Clientes y ventas', ['Etiquetas de suscriptor', 'Reemplazos de catálogo']],
      ['Atención', ['Tiempos de atención']],
      ['Campo', ['Plantillas de órdenes de trabajo']],
      [
        'Facturación e impuestos',
        ['Política de facturación', 'Impuestos', 'Aplicación de impuestos', 'Simulador'],
      ],
      ['Datos y cumplimiento', ['Importaciones', 'Conservación de datos']],
    ]);
  });

  it.each([
    [P.ORGANIZATION_HOURS_MANAGE, 'Empresa', 'Horarios y calendario'],
    [P.ASSURANCE_SLA_POLICIES_READ, 'Atención', 'Tiempos de atención'],
    [P.TAXATION_SIMULATE, 'Facturación e impuestos', 'Simulador'],
  ])('CA-27: sin %s desaparece solo lo suyo', (missing, group, tab) => {
    const expected = everything
      .map(([label, items]) => [
        label,
        label === group ? (items as string[]).filter((item) => item !== tab) : items,
      ])
      .filter(([, items]) => items!.length > 0);
    expect(tabsFor((key) => key !== missing)).toEqual(expected);
  });

  it('la pestaña compartida toma el nombre y el enlace de la única fila visible', () => {
    expect(
      getSettingsTabs(getVisibleSettingsAreas((key) => key === P.TENANT_READ))[0]!.items[0],
    ).toEqual({
      id: 'datos',
      label: 'Datos de la empresa',
      href: '/dashboard/settings/organization',
    });
    expect(
      getSettingsTabs(getVisibleSettingsAreas((key) => key === P.ORGANIZATION_SITES_READ)),
    ).toEqual([
      {
        id: 'empresa',
        label: 'Empresa',
        items: [{ id: 'sedes', label: 'Sedes', href: '/dashboard/settings/organization#sedes' }],
      },
    ]);
  });

  it('un grupo que solo abre otros módulos no se ofrece', () => {
    expect(getSettingsTabs(getVisibleSettingsAreas((key) => key === P.USERS_READ))).toEqual([]);
  });
});
