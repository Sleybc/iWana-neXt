/**
 * Resultado de llevar el correo de acceso confirmado al contacto de la empresa
 * (`PATCH /users/:id/login-email`). El cambio del correo de acceso ya está hecho
 * en los tres casos.
 *
 * - `SYNCED`: el contacto quedó con el correo confirmado.
 * - `FAILED`: la sincronización falló y no se pudo confirmar.
 * - `NOT_APPLICABLE`: el correo no cambió o el usuario no es el administrador principal.
 */
export const COMPANY_CONTACT_SYNC_RESULTS = ['SYNCED', 'FAILED', 'NOT_APPLICABLE'] as const;

export type CompanyContactSyncResult = (typeof COMPANY_CONTACT_SYNC_RESULTS)[number];
