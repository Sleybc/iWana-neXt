// Vigencia de promociones y combos en la zona de la empresa (CA-1).
import { formatValidityRange, validityBoundaryIso, validityDay } from './commercial-validity';

const BOGOTA = 'America/Bogota';

describe('validityDay', () => {
  it('lee el día de la empresa, no el UTC', () => {
    // Fin del 30 de abril en Bogotá: en UTC ya es el 1 de mayo.
    expect(validityDay('2026-05-01T04:59:59.000Z', BOGOTA)).toBe('2026-04-30');
    expect(validityDay('2026-05-01T04:59:59.000Z', 'Europe/Madrid')).toBe('2026-05-01');
  });

  it('sin vigencia o inválida queda vacío', () => {
    expect(validityDay(null, BOGOTA)).toBe('');
    expect(validityDay('no-es-fecha', BOGOTA)).toBe('');
  });
});

describe('validityBoundaryIso', () => {
  it('inicio a las 00:00:00 y fin a las 23:59:59 de la empresa', () => {
    expect(validityBoundaryIso('2026-12-16', null, 'start', BOGOTA)).toBe(
      '2026-12-16T05:00:00.000Z',
    );
    expect(validityBoundaryIso('2026-12-16', null, 'end', BOGOTA)).toBe('2026-12-17T04:59:59.000Z');
    expect(validityBoundaryIso('2026-12-16', null, 'end', 'America/Mexico_City')).toBe(
      '2026-12-17T05:59:59.000Z',
    );
  });

  it('al editar, un día sin cambios no se reenvía: conserva el instante guardado', () => {
    // Guardado con la hora exacta de Los Ángeles; en Bogotá cae el 21 a las 02:59:59.
    const saved = '2026-12-21T07:59:59.000Z';
    expect(validityBoundaryIso('2026-12-21', saved, 'end', BOGOTA)).toBeUndefined();
    expect(validityBoundaryIso('2026-12-22', saved, 'end', BOGOTA)).toBe(
      '2026-12-23T04:59:59.000Z',
    );
  });

  it('sin día no hay instante', () => {
    expect(validityBoundaryIso('', null, 'end', BOGOTA)).toBeUndefined();
    expect(validityBoundaryIso(undefined, null, 'start', BOGOTA)).toBeUndefined();
  });
});

describe('formatValidityRange', () => {
  it('pinta los días de la empresa', () => {
    expect(
      formatValidityRange('2026-04-01T05:00:00.000Z', '2026-05-01T04:59:59.000Z', BOGOTA),
    ).toBe('1/4/2026 - 30/4/2026');
  });

  it('un combo sin fin lo dice', () => {
    expect(formatValidityRange('2026-04-01T05:00:00.000Z', null, BOGOTA)).toBe(
      '1/4/2026 - Sin vencimiento',
    );
  });

  it('sin la zona de la empresa no pinta fechas', () => {
    expect(formatValidityRange('2026-04-01T05:00:00.000Z', null, null)).toBe('Fecha no disponible');
  });
});
