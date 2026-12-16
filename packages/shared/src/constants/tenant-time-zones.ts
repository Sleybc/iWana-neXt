/** Zonas que se ofrecen al elegir la de una empresa y la ciudad que se muestra de cada una (P3, plan de adopción de flujos). */
export const TENANT_TIME_ZONES = [
  { value: 'America/Bogota', city: 'Bogotá', option: 'Colombia (Bogotá)' },
  { value: 'America/Guayaquil', city: 'Guayaquil', option: 'Ecuador (Guayaquil)' },
  { value: 'America/Lima', city: 'Lima', option: 'Perú (Lima)' },
  { value: 'America/Mexico_City', city: 'Ciudad de México', option: 'México (Ciudad de México)' },
  { value: 'America/New_York', city: 'Nueva York', option: 'Estados Unidos (Nueva York)' },
] as const;

export interface TenantTimeZoneOption {
  value: string;
  label: string;
}

/**
 * Opciones del selector de zona. Una zona ya guardada que no está en el catálogo se conserva y se
 * muestra con su identificador, para que el formulario no la cambie sin que nadie lo pida.
 */
export function tenantTimeZoneOptions(current?: string | null): TenantTimeZoneOption[] {
  const options: TenantTimeZoneOption[] = TENANT_TIME_ZONES.map(({ value, option }) => ({
    value,
    label: option,
  }));
  if (current && !options.some((option) => option.value === current)) {
    options.push({ value: current, label: current });
  }
  return options;
}
