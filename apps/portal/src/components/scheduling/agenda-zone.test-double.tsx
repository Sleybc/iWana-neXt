/**
 * Doble de `agenda-zone` para las pruebas de pantallas que no ejercitan la carga de la zona:
 * la zona ya viene resuelta y el `AgendaZoneGate` la aporta con el `AgendaZoneProvider` real. Se usa con
 * `jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble())`.
 * La carga real de la zona (cargando, error, reintento) se prueba en `agenda-zone.spec.tsx`.
 */
import type { ReactNode } from 'react';
import { agendaZoneLabel } from '@/lib/agenda-time';

export const TEST_AGENDA_TIME_ZONE = 'America/Bogota';

// Empresa de la prueba en curso: una spec que necesite otra (p. ej. Nueva York) la fija con
// `setTestAgendaTimeZone` y la restablece en `afterEach` con `setTestAgendaTimeZone(null)`.
let companyOverride: string | null = null;

export function setTestAgendaTimeZone(timeZone: string | null): void {
  companyOverride = timeZone;
}

// Pantallas de CRM sin zona (cargando, fallo o sin permiso): `useOptionalAgendaTimeZone` da `null`.
// Se restablece con `setTestAgendaZoneUnavailable(false)` en `afterEach`.
let zoneUnavailable = false;

export function setTestAgendaZoneUnavailable(unavailable: boolean): void {
  zoneUnavailable = unavailable;
}

export function agendaZoneDouble(defaultTimeZone: string = TEST_AGENDA_TIME_ZONE) {
  const current = () => companyOverride ?? defaultTimeZone;
  // `requireActual` queda dentro de la función: `jest.mock` se eleva sobre los imports.
  const actual = jest.requireActual<typeof import('./agenda-zone')>('./agenda-zone');
  const { AgendaZoneProvider } = actual;
  return {
    ...actual,
    useAgendaTimeZone: () => current(),
    useOptionalAgendaTimeZone: () => (zoneUnavailable ? null : current()),
    OptionalAgendaZoneProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
    // El Gate aporta la zona con el proveedor real; `useAgendaTimeZone` sigue sustituido porque
    // estas specs montan los componentes sin su Gate ancestro (lo cierra sr-qa).
    AgendaZoneGate: ({ children }: { children: ReactNode }) => (
      <AgendaZoneProvider timeZone={current()}>{children}</AgendaZoneProvider>
    ),
    AgendaZoneLabel: () => <span>{agendaZoneLabel(current())}</span>,
  };
}
