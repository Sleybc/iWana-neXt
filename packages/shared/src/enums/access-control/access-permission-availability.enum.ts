export enum AccessPermissionAvailability {
  ASSIGNABLE = 'ASSIGNABLE',
  RESERVED = 'RESERVED',
  /** Gobierno del acceso: solo lo da el acceso completo de ADMIN, nunca un rol de empresa (ADR-120 D3.1). */
  ADMIN_ONLY = 'ADMIN_ONLY',
}
