/** Configuración de la empresa que necesita assurance, sin leer `tenants` (boundary Modulith). */
export abstract class AssuranceTenantSettingsReadPort {
  /** IO del CUN asignado por la SIC, o null si la empresa no lo ha configurado. */
  abstract getPqrOperatorCode(tenantId: string): Promise<string | null>;
}
