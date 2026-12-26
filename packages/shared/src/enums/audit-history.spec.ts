import { AuditAction } from './audit-action.enum';
import {
  AUDIT_AUTH_ACTIONS,
  AUDIT_HISTORY_PARTS,
  AUDIT_SECURITY_ACTIONS,
  AUDIT_TENANT_ACTIONS,
  deriveAuditSeverity,
  isAuditHistoryFilter,
  type AuditSeverity,
} from './audit-history';

/**
 * Valores que da hoy la consola (`deriveSeverity.ts` y `actionLabel.ts` de `apps/web`), fijados
 * acción por acción: la clasificación se trasladó sin cambiar la regla.
 */
const WEB: Record<AuditAction, [severity: AuditSeverity, auth: boolean, security: boolean]> = {
  CREATE: ['info', false, false],
  UPDATE: ['info', false, false],
  DELETE: ['critical', false, false],
  LOGIN: ['info', true, false],
  LOGOUT: ['info', true, false],
  LOGIN_FAILED: ['critical', true, false],
  ACCOUNT_LOCKED: ['critical', true, false],
  PASSWORD_CHANGED: ['medium', false, true],
  PASSWORD_RESET_REQUESTED: ['medium', false, true],
  MFA_ENABLED: ['medium', false, true],
  MFA_DISABLED: ['critical', false, true],
  MFA_SETUP_INITIATED: ['medium', false, true],
  TENANT_PROVISIONED: ['medium', false, true],
  TENANT_SUSPENDED: ['critical', false, true],
  TENANT_ACTIVATED: ['info', false, true],
  REFRESH: ['info', true, false],
  EMAIL_VERIFIED: ['info', true, false],
  PASSWORD_RESET_COMPLETED: ['medium', false, true],
  LIST_ACCESS: ['info', false, false],
  RECORD_ACCESS: ['info', false, false],
};

describe('clasificación del historial', () => {
  it.each(Object.values(AuditAction))('%s se clasifica como en la consola', (action) => {
    const security: readonly AuditAction[] = [...AUDIT_SECURITY_ACTIONS, ...AUDIT_TENANT_ACTIONS];
    expect([
      deriveAuditSeverity(action),
      (AUDIT_AUTH_ACTIONS as readonly AuditAction[]).includes(action),
      security.includes(action),
    ]).toEqual(WEB[action]);
  });

  it.each([
    ...[
      'role',
      'mfaEnabled',
      'mfaRequired',
      'mfa_required_all',
      'status',
      'isActive',
      'password',
      'permissions',
      'accessProfiles',
    ].map((f) => [f, 'critical']),
    ...['email', 'name', 'firstName', 'lastName', 'slug', 'schemaName', 'plan'].map((f) => [
      f,
      'medium',
    ]),
    ['other', 'info'],
  ])('un UPDATE de %s es %s', (field, severity) => {
    expect(deriveAuditSeverity(AuditAction.UPDATE, [field])).toBe(severity);
  });

  it('el campo crítico pesa más que el medio y solo se mira en UPDATE', () => {
    expect(deriveAuditSeverity(AuditAction.UPDATE, ['name', 'status'])).toBe('critical');
    expect(deriveAuditSeverity(AuditAction.CREATE, ['status'])).toBe('info');
  });

  it('admite una parte solo con su grupo, y sin grupo solo las del total', () => {
    for (const part of AUDIT_HISTORY_PARTS.total) {
      expect(isAuditHistoryFilter(undefined, part)).toBe(true);
    }
    expect(isAuditHistoryFilter('security', 'passwords')).toBe(true);
    expect(isAuditHistoryFilter('access', undefined)).toBe(true);
    expect(isAuditHistoryFilter('access', 'passwords')).toBe(false);
    expect(isAuditHistoryFilter(undefined, 'failed')).toBe(false);
  });
});
