/**
 * Doble de `company-zone` para las pruebas de pantallas que no ejercitan la carga de la zona: la
 * zona ya viene resuelta. Se usa con
 * `jest.mock('@/components/shared/company-zone', () => require('@/components/shared/company-zone.test-double').companyZoneDouble())`.
 * La carga real (cargando, error, reintento, una sola petición) se prueba en `company-zone.spec.tsx`
 * y en las pruebas `*.zone.spec.tsx` de cada pantalla, que no usan este doble.
 */
import type { ReactNode } from 'react';

export const TEST_COMPANY_TIME_ZONE = 'America/Bogota';

// Empresa de la prueba en curso: una spec que necesite otra la fija con `setTestCompanyTimeZone`
// y la restablece en `afterEach` con `setTestCompanyTimeZone(null)`.
let companyOverride: string | null = null;

export function setTestCompanyTimeZone(timeZone: string | null): void {
  companyOverride = timeZone;
}

// Pantallas de solo lectura sin zona (cargando, fallo o sin permiso): el hook opcional da `null`.
let zoneUnavailable = false;

export function setTestCompanyZoneUnavailable(unavailable: boolean): void {
  zoneUnavailable = unavailable;
}

// Zona leyéndose todavía: el hook con estado da `loading`.
let zoneLoading = false;

export function setTestCompanyZoneLoading(loading: boolean): void {
  zoneLoading = loading;
}

export function companyZoneDouble(defaultTimeZone: string = TEST_COMPANY_TIME_ZONE) {
  const current = () => companyOverride ?? defaultTimeZone;
  // `requireActual` queda dentro de la función: `jest.mock` se eleva sobre los imports.
  const actual = jest.requireActual<typeof import('./company-zone')>('./company-zone');
  const state = () =>
    zoneUnavailable
      ? ({ status: 'loading' } as const)
      : ({ status: 'ready', timeZone: current() } as const);
  const Resolved = ({ children }: { children: ReactNode }) => <>{children}</>;
  return {
    ...actual,
    CompanyZoneScope: Resolved,
    CompanyZoneGate: Resolved,
    useCompanyZoneState: state,
    useCompanyTimeZone: () => current(),
    useOptionalCompanyTimeZone: () => (zoneUnavailable || zoneLoading ? null : current()),
    useOptionalCompanyZone: () => ({
      timeZone: zoneUnavailable || zoneLoading ? null : current(),
      loading: zoneLoading && !zoneUnavailable,
    }),
  };
}
