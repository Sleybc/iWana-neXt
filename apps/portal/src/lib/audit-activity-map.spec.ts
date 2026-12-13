import { auditActivityPresentation } from './audit-activity-map';

describe('auditActivityPresentation (§3.26 «Campana»)', () => {
  it.each([
    ['CREATE', 'primary'],
    ['UPDATE', 'primary'],
    ['MFA_ENABLED', 'warning'],
    ['DELETE', 'error'],
    ['LOGIN_FAILED', 'error'],
    ['ACCOUNT_LOCKED', 'error'],
    ['MFA_DISABLED', 'error'],
    ['LOGIN', 'neutral'],
    ['LOGOUT', 'neutral'],
    ['RECORD_ACCESS', 'neutral'],
    ['LIST_ACCESS', 'neutral'],
  ])('%s usa el tono %s del mapa del contrato', (action, tone) => {
    expect(auditActivityPresentation(action).tone).toBe(tone);
  });

  it('una acción desconocida cae a neutral con icono y no lanza', () => {
    const presentation = auditActivityPresentation('ACCION_NUEVA');

    expect(presentation.tone).toBe('neutral');
    expect(presentation.icon).toBeDefined();
  });
});
