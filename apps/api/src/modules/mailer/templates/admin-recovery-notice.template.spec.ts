import { adminRecoveryNoticeTemplate } from './admin-recovery-notice.template';

const AT = '2026-12-04T12:00:00.000Z';

describe('adminRecoveryNoticeTemplate', () => {
  it('sin kind avisa la recuperación del principal (comportamiento heredado)', () => {
    const mail = adminRecoveryNoticeTemplate({ occurredAt: AT });
    expect(mail.subject).toContain('restableció el acceso');
    expect(mail.text).toContain('administrador principal');
  });

  it.each([
    ['SUSPEND', 'desactivó la cuenta'],
    ['DEMOTE', 'quitó la categoría de administrador'],
  ] as const)('%s avisa el hecho y el momento, sin datos de la cuenta', (kind, fact) => {
    const mail = adminRecoveryNoticeTemplate({ occurredAt: AT, kind });
    for (const body of [mail.html, mail.text]) {
      expect(body).toContain(fact);
      expect(body).toContain(AT);
      expect(body).not.toMatch(/@|contraseña temporal/);
    }
  });
});
