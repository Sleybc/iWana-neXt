import {
  canScheduleInstallation,
  describeInstallationBlock,
  getInstallationBlockedMessage,
  hasMissingOperationalRefsForInstallation,
} from './expediente-scheduling';

describe('expediente-scheduling', () => {
  it.each([
    ['LISTO_PARA_INSTALACION', true, true],
    ['EN_COTIZACION', true, false],
    ['LISTO_PARA_INSTALACION', false, false],
  ] as const)(
    'en %s con canTransition=%s habilita la coordinación: %s, sin mínimo de avance',
    (status, canTransition, expected) => {
      expect(canScheduleInstallation({ status, canTransition })).toBe(expected);
    },
  );

  const need = (fieldKey: string, fieldLabel: string) => ({
    sectionKey: 's',
    sectionLabel: 'S',
    fieldKey,
    fieldLabel,
  });
  const ADDRESS = need('address', 'Dirección principal');
  const NOT_VIABLE = need('feasibilityNotViable', 'La viabilidad técnica es «No viable»');

  it.each([
    [[ADDRESS], 'Para coordinar la visita falta: dirección principal.'],
    [
      [ADDRESS, need('municipality', 'Municipio'), need('stratum', 'Estrato')],
      'Para coordinar la visita falta: dirección principal, municipio y estrato.',
    ],
    [
      [NOT_VIABLE],
      'La viabilidad técnica es «No viable». Corrige la evaluación o descarta la oportunidad.',
    ],
    [
      [ADDRESS, NOT_VIABLE],
      'La viabilidad técnica es «No viable». Corrige la evaluación o descarta la oportunidad. Además falta: dirección principal.',
    ],
  ])('nombra lo que bloquea %#', (blockers, text) => {
    expect(describeInstallationBlock('coordinar la visita', blockers)).toBe(text);
  });

  const STRATUM = need('stratum', 'Estrato');
  const STAGE = 'Para coordinar la visita, la oportunidad debe pasar a Listo para instalación.';

  it.each([
    [[ADDRESS, STRATUM], `${STAGE} Falta: dirección principal y estrato.`],
    [
      [NOT_VIABLE],
      `${STAGE} La viabilidad técnica es «No viable». Corrige la evaluación o descarta la oportunidad.`,
    ],
    [[], STAGE],
  ])('fuera de «Listo» el aviso de Programación dice la etapa y lo que falta %#', (list, text) => {
    expect(getInstallationBlockedMessage('EN_COTIZACION', list)).toBe(text);
  });

  it('en «Listo» el aviso de Programación solo dice lo que falta', () => {
    expect(getInstallationBlockedMessage('LISTO_PARA_INSTALACION', [ADDRESS])).toBe(
      'Para coordinar la visita falta: dirección principal.',
    );
    expect(getInstallationBlockedMessage('LISTO_PARA_INSTALACION')).toBe(
      'No se puede coordinar la visita. Revisa los datos en la ficha de la oportunidad.',
    );
  });

  it('should detectar faltantes operativos para redirigir a scheduling', () => {
    expect(
      hasMissingOperationalRefsForInstallation(['Ticket vinculado', 'Orden de trabajo vinculada']),
    ).toBe(true);

    expect(hasMissingOperationalRefsForInstallation(['orden de trabajo vinculada'])).toBe(true);
    expect(hasMissingOperationalRefsForInstallation(['Ticket Vinculado'])).toBe(true);
    expect(hasMissingOperationalRefsForInstallation(['Dirección de instalación'])).toBe(false);
  });
});
