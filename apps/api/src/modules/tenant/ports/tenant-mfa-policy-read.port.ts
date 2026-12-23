/**
 * Política de empresa «MFA obligatorio para todos» (`settings.features.mfa_required_all`).
 * La consume `auth` para exigir MFA en login, refresh y desactivación (SEC-01, DA-MOD02-03).
 */
export abstract class TenantMfaPolicyReadPort {
  abstract isMfaRequiredForAll(tenantId: string): Promise<boolean>;
}
