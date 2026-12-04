export const E2E_ADMIN_RECOVERY_REASON: string;
export interface AdminRecoveryBody {
  reason: string;
  totpCode: string;
  adminEmail?: string;
}
export function adminRecoveryBody(options?: { adminEmail?: string }): Promise<AdminRecoveryBody>;
export function recoverTenantAdmin(options: {
  apiUrl: string;
  platformToken: string;
  tenantId: string;
  adminEmail?: string;
}): Promise<{ adminEmail: string; temporaryPassword: string }>;
export function clearRecoveredAdminMfa(options: {
  apiUrl: string;
  slug: string;
  email: string;
  password: string;
}): Promise<string>;
export function provisionTenantAdminAccess(options: {
  apiUrl: string;
  platformToken: string;
  tenantId: string;
  slug: string;
  newPassword: string;
  adminEmail?: string;
}): Promise<{ adminEmail: string; accessToken: string }>;
