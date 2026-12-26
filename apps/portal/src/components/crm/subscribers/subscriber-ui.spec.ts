import {
  CONTRACT_STATUS_META,
  SUBSCRIBER_STATUS_META,
  formatLocationLabel,
  formatSubscriberActivationPending,
  formatSubscriberLocation,
  formatSubscriberDate,
} from './subscriber-ui';

describe('subscriber-ui location formatting', () => {
  it('should format known municipality codes using the catalog label', () => {
    expect(formatLocationLabel('SAN_ANTONIO_DEL_TEQUENDAMA')).toBe('San Antonio del Tequendama');
    expect(formatLocationLabel('EL_COLEGIO')).toBe('El Colegio');
    expect(formatLocationLabel('VIOTA')).toBe('Viotá');
  });

  it('should format unknown snake case values with sentence case in Spanish', () => {
    expect(formatLocationLabel('PUERTO_DE_LA_CRUZ')).toBe('Puerto de la Cruz');
  });

  it('should format subscriber location with city priority and department fallback', () => {
    expect(formatSubscriberLocation('SAN_ANTONIO_DEL_TEQUENDAMA', 'CUNDINAMARCA')).toBe(
      'San Antonio del Tequendama',
    );
    expect(formatSubscriberLocation(null, 'CUNDINAMARCA')).toBe('Cundinamarca');
    expect(formatSubscriberLocation('', '')).toBe('Sin ubicación');
  });
});

describe('QW5 — escala de estados del contrato', () => {
  it.each([
    ['DRAFT', 'Borrador', 'neutral'],
    ['ACTIVE', 'Activo', SUBSCRIBER_STATUS_META.ACTIVE.variant],
    ['SUSPENDED', 'Suspendido', SUBSCRIBER_STATUS_META.SUSPENDED.variant],
    ['TERMINATED', 'Terminado', SUBSCRIBER_STATUS_META.CANCELLED.variant],
    ['ARCHIVED', 'Archivado', 'neutral'],
  ] as const)('mapea %s al badge %s', (status, label, variant) => {
    expect(CONTRACT_STATUS_META[status]).toEqual({ label, variant });
  });
});

describe('formatContractAlias', () => {
  it('quita guiones bajos y deja cada palabra con mayúscula inicial', () => {
    const { formatContractAlias } =
      jest.requireActual<typeof import('./subscriber-ui')>('./subscriber-ui');
    expect(formatContractAlias('EL_COLEGIO CR 2 2 02')).toBe('El Colegio Cr 2 2 02');
    expect(formatContractAlias('  casa__ÁLVARO  ')).toBe('Casa Álvaro');
    expect(formatContractAlias(null)).toBe('');
  });

  it('no deforma lo que escribió una persona: solo recorta y une espacios', () => {
    const { formatContractAlias } =
      jest.requireActual<typeof import('./subscriber-ui')>('./subscriber-ui');
    expect(formatContractAlias('  Sede   de prueba ')).toBe('Sede de prueba');
    expect(formatContractAlias('Finca FTTH')).toBe('Finca FTTH');
    expect(formatContractAlias('casa_principal')).toBe('Casa Principal');
  });
});

describe('formatSubscriberActivationPending', () => {
  const row = (activationRequirements?: {
    fiscalMissing: string[];
    contactMissing: boolean;
  }): Parameters<typeof formatSubscriberActivationPending>[0] =>
    ({ ...(activationRequirements ? { activationRequirements } : {}) }) as never;

  it('no afirma nada si la fila no trae los requisitos (titular restringido o lista general)', () => {
    expect(formatSubscriberActivationPending(row())).toBeNull();
  });

  it.each([
    [{ fiscalMissing: ['VAT_RESPONSIBILITY'], contactMissing: false }, 'Faltan datos fiscales'],
    [{ fiscalMissing: [], contactMissing: true }, 'Falta teléfono o correo de contacto'],
    [
      { fiscalMissing: ['VAT_RESPONSIBILITY'], contactMissing: true },
      'Faltan datos fiscales · Falta teléfono o correo de contacto',
    ],
    [{ fiscalMissing: [], contactMissing: false }, 'Sin datos pendientes'],
  ])('dice qué falta con palabras del usuario para %j', (requirements, expected) => {
    expect(formatSubscriberActivationPending(row(requirements))).toBe(expected);
  });
});

describe('formatSubscriberDate', () => {
  it('una fecha sin hora conserva su día en cualquier zona', () => {
    expect(formatSubscriberDate('2026-12-01')).toBe('1/12/2026');
  });
});
