/**
 * Edición simultánea de Configuración (spec 2026-12-26 §15). El cliente envía lo que tenía cargado;
 * si otra persona cambió esa sección, el servidor no escribe y responde 409 `SECTION_CHANGED`.
 */

import type { BusinessHoursWeekday } from '../../enums/wfm/business-hours-weekday.enum';

export const SECTION_CHANGED = 'SECTION_CHANGED';
export const SECTION_CHANGED_MESSAGE = 'Otra persona cambió esta sección. No guardamos nada.';

/** Un día de `expectedBusinessHours`, tal como lo devolvió el GET del horario. */
export interface ExpectedBusinessHour {
  weekday: BusinessHoursWeekday;
  isOpen: boolean;
  opensAt?: string | null | undefined;
  closesAt?: string | null | undefined;
}

/** Campos de `PATCH /tenants/me/profile` que se comparan. */
export const TENANT_PROFILE_SECTION_FIELDS = [
  'contactEmail',
  'legalName',
  'nit',
  'nitDv',
  'city',
  'department',
  'countryCode',
  'phone',
  'website',
] as const;

/** Campos de `PATCH /tenants/me/settings` que se comparan; `features` queda fuera. */
export const TENANT_SETTINGS_SECTION_FIELDS = [
  'timezone',
  'currency',
  'language',
  'country',
  'pqrOperatorCode',
] as const;

export type TenantProfileExpected = Partial<
  Record<(typeof TENANT_PROFILE_SECTION_FIELDS)[number], string | null>
>;
export type TenantSettingsExpected = Partial<
  Record<(typeof TENANT_SETTINGS_SECTION_FIELDS)[number], string | null>
>;
