// Vigencia de promociones y combos en la zona de la empresa (CA-1).
import {
  deriveValidity,
  isNearUseLimit,
  validityBoundaryIso,
  validityDay,
} from './commercial-validity';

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

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// 16 dic 2026, 10:00 en Bogotá.
const NOW = new Date('2026-12-16T15:00:00.000Z');
const FROM = '2026-01-01T05:00:00.000Z';
const after = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

const derive = (
  overrides: Partial<Parameters<typeof deriveValidity>[0]> & { validTo: string | null },
) =>
  deriveValidity({
    isActive: true,
    validFrom: FROM,
    timeZone: BOGOTA,
    now: NOW,
    ...overrides,
  });

describe('deriveValidity', () => {
  it('el primer renglón que se cumple gana: inactiva aunque esté vencida', () => {
    expect(derive({ isActive: false, validTo: after(-DAY) })).toEqual({
      state: 'inactive',
      label: 'Inactivo',
      support: null,
    });
    expect(derive({ isActive: false, validTo: null, feminine: true }).label).toBe('Inactiva');
  });

  it('vencida: fin anterior a ahora, con la fecha de la empresa y género', () => {
    expect(derive({ validTo: '2026-12-01T04:59:59.000Z' })).toEqual({
      state: 'expired',
      label: 'Vencido',
      support: 'Venció el 30 nov 2026',
    });
    expect(derive({ validTo: after(-1), feminine: true }).label).toBe('Vencida');
  });

  it('un fin exactamente igual a ahora no está vencido: vence hoy', () => {
    expect(derive({ validTo: NOW.toISOString() })).toMatchObject({
      state: 'expiring',
      support: 'Vence hoy',
    });
  });

  it('inicio futuro: programada, aunque el fin esté a menos de 7 días', () => {
    expect(derive({ validFrom: '2027-01-20T05:00:00.000Z', validTo: after(2 * DAY) })).toEqual({
      state: 'scheduled',
      label: 'Programado',
      support: 'Desde el 20 ene 2027',
    });
    expect(derive({ validFrom: after(1), validTo: null, feminine: true }).label).toBe('Programada');
  });

  it('por vencer incluye los 7 días exactos y excluye un milisegundo más', () => {
    expect(derive({ validTo: after(7 * DAY) }).state).toBe('expiring');
    expect(derive({ validTo: after(7 * DAY + 1) }).state).toBe('valid');
  });

  it('el apoyo de por vencer cuenta días civiles de la empresa', () => {
    // 22:00 de Bogotá del 16: el fin de dos horas después ya es el 17 → mañana.
    const lateNow = new Date('2026-12-17T03:00:00.000Z');
    const at = (iso: string) =>
      deriveValidity({
        isActive: true,
        validFrom: FROM,
        validTo: iso,
        timeZone: BOGOTA,
        now: lateNow,
      });
    expect(at('2026-12-17T05:00:00.000Z').support).toBe('Vence mañana');
    expect(at('2026-12-17T03:30:00.000Z').support).toBe('Vence hoy');
    expect(at('2026-12-19T20:00:00.000Z').support).toBe('Vence en 3 días');
    expect(at('2026-12-24T02:59:59.000Z')).toMatchObject({
      state: 'expiring',
      support: 'Vence en 7 días',
    });
  });

  it('vigente: hasta la fecha o, sin fin, sin vencimiento', () => {
    expect(derive({ validTo: '2027-03-14T04:59:59.000Z' })).toEqual({
      state: 'valid',
      label: 'Vigente',
      support: 'Hasta el 13 mar 2027',
    });
    expect(derive({ validTo: null })).toEqual({
      state: 'valid',
      label: 'Vigente',
      support: 'Sin vencimiento',
    });
  });

  it('sin zona el estado sale igual y el apoyo con fecha dice «Fecha no disponible»', () => {
    expect(derive({ timeZone: null, validTo: after(3 * DAY) })).toMatchObject({
      state: 'expiring',
      support: 'Fecha no disponible',
    });
    expect(derive({ timeZone: null, validTo: after(-DAY) })).toMatchObject({
      state: 'expired',
      support: 'Fecha no disponible',
    });
    expect(derive({ timeZone: null, validTo: after(30 * DAY) }).support).toBe(
      'Fecha no disponible',
    );
    expect(derive({ timeZone: null, validTo: null }).support).toBe('Sin vencimiento');
    expect(derive({ timeZone: null, isActive: false, validTo: null }).support).toBeNull();
  });

  it('usa la zona de la empresa y no la del navegador, en la misma instancia', () => {
    // Fin del 30 nov en Bogotá = 1 dic en Madrid: el día depende de la zona de la empresa.
    const validTo = '2026-12-01T04:59:59.000Z';
    expect(derive({ validTo }).support).toBe('Venció el 30 nov 2026');
    expect(derive({ validTo, timeZone: 'Europe/Madrid' }).support).toBe('Venció el 1 dic 2026');
  });
});

describe('isNearUseLimit', () => {
  const near = (maxUses: number | null, currentUses: number, state = 'valid' as const) =>
    isNearUseLimit({ maxUses, currentUses }, state);

  it('80 % exacto o 2 usos restantes entran; 79 % o 70 % con 3 restantes no', () => {
    expect(near(100, 80)).toBe(true);
    expect(near(100, 79)).toBe(false);
    expect(near(500, 498)).toBe(true);
    expect(near(10, 7)).toBe(false);
  });

  it('sin límite, agotada o sin regir hoy no lo es', () => {
    expect(near(null, 10)).toBe(false);
    expect(near(10, 10)).toBe(false);
    expect(isNearUseLimit({ maxUses: 10, currentUses: 9 }, 'expired')).toBe(false);
    expect(isNearUseLimit({ maxUses: 10, currentUses: 9 }, 'inactive')).toBe(false);
    expect(isNearUseLimit({ maxUses: 10, currentUses: 9 }, 'scheduled')).toBe(false);
    expect(isNearUseLimit({ maxUses: 10, currentUses: 9 }, 'expiring')).toBe(true);
  });
});
