import { TENANT_TIME_ZONES, tenantTimeZoneOptions } from './tenant-time-zones';

describe('tenantTimeZoneOptions', () => {
  it('ofrece las 5 zonas del catálogo', () => {
    expect(tenantTimeZoneOptions()).toHaveLength(TENANT_TIME_ZONES.length);
    expect(tenantTimeZoneOptions('America/Lima')).toHaveLength(5);
  });

  it('conserva y muestra una zona guardada que no está en el catálogo', () => {
    const options = tenantTimeZoneOptions('Europe/Madrid');
    expect(options).toHaveLength(6);
    expect(options[5]).toEqual({ value: 'Europe/Madrid', label: 'Europe/Madrid' });
  });

  it('ignora un valor vacío o nulo', () => {
    expect(tenantTimeZoneOptions('')).toHaveLength(5);
    expect(tenantTimeZoneOptions(null)).toHaveLength(5);
  });
});
