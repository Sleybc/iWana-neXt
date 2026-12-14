import { actionBadgeVariant } from './actionLabel';
import { severityTone } from './deriveSeverity';

describe('tonos del DS del historial', () => {
  it('severityTone: crítico es error, medio es advertencia y normal es neutro', () => {
    expect(severityTone('critical')).toBe('error');
    expect(severityTone('medium')).toBe('warning');
    expect(severityTone('info')).toBe('neutral');
  });

  it('actionBadgeVariant: una sola fuente para las filas de Lectura y Detalle', () => {
    expect(actionBadgeVariant('CREATE')).toBe('success');
    expect(actionBadgeVariant('UPDATE')).toBe('warning');
    expect(actionBadgeVariant('DELETE')).toBe('error');
    expect(actionBadgeVariant('LOGIN')).toBe('primary');
    expect(actionBadgeVariant('TENANT_SUSPENDED')).toBe('neutral');
  });
});
