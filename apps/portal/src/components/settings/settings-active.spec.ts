import { AccessPermissionKey as P } from '@iwana/shared';
import { getActiveSettingsTab, isSettingsRouteDenied } from './settings-active';
import { getVisibleSettingsAreas } from './settings-map';

const all = getVisibleSettingsAreas(() => true);
const only = (...keys: P[]) => getVisibleSettingsAreas((key) => keys.includes(key));
const BASE = '/dashboard/settings';

describe('pestaña actual de Configuración', () => {
  it.each([
    ['/branding', null, 'marca'],
    ['/calendar', null, 'horarios'],
    ['/billing', null, 'facturacion'],
    ['/subscriber-tags', null, 'etiquetas'],
    ['/imports', null, 'importaciones'],
    ['/imports/lote-1', null, 'importaciones'],
    // Dos filas en una pantalla: una pestaña, con el id de la primera.
    ['/organization', null, 'datos'],
    ['/access', null, 'perfiles'],
    ['/rules', null, 'impuestos'],
    ['/rules', 'tax-rules-app', 'aplicacion-impuestos'],
    ['/rules', 'tax-simulator', 'simulador'],
    ['/rules', 'compatibility', 'reemplazos'],
    ['/rules', 'no-existe', 'impuestos'],
    ['/inventory', null, undefined],
  ])('%s con tab %s marca %s', (path, tab, row) => {
    expect(getActiveSettingsTab(all, `${BASE}${path}`, tab)).toBe(row);
  });

  it('sin la fila de la pantalla entera marca la que la persona ve', () => {
    const areas = only(P.ORGANIZATION_SITES_READ);
    expect(getActiveSettingsTab(areas, `${BASE}/organization`, null)).toBe('sedes');
  });

  it('en Reglas sigue a la pestaña que la pantalla abre cuando la pedida no se ve', () => {
    const areas = only(P.COMMERCIAL_COMPATIBILITY_READ, P.TAXATION_SIMULATE);
    expect(getActiveSettingsTab(areas, `${BASE}/rules`, null)).toBe('reemplazos');
  });

  it('una ruta se niega solo si tiene filas y ninguna es visible', () => {
    const tags = (key: P) => key === P.CRM_SUBSCRIBERS_TAGS_READ;
    expect(isSettingsRouteDenied(`${BASE}/subscriber-tags`, tags)).toBe(false);
    expect(isSettingsRouteDenied(`${BASE}/branding`, tags)).toBe(true);
    expect(isSettingsRouteDenied(`${BASE}/imports/lote-1`, tags)).toBe(true);
    expect(isSettingsRouteDenied(`${BASE}/inventory`, tags)).toBe(false);
  });
});
