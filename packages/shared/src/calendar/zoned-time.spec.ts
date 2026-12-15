import {
  addCivilDays,
  isValidTimeZone,
  startOfZonedDay,
  zonedInstant,
  zonedParts,
} from './zoned-time';

const iso = (value: Date) => value.toISOString();

// Estas pruebas no dependen de TZ del proceso: se corren con TZ=UTC, America/Los_Angeles y Europe/Madrid.
describe('zonedParts', () => {
  it('da la fecha y los minutos de la zona, no los del proceso', () => {
    expect(zonedParts('2026-12-16T01:00:00Z', 'America/Bogota')).toEqual({
      date: '2026-12-15',
      minutes: 20 * 60,
    });
    expect(zonedParts('2026-12-16T01:00:00Z', 'Europe/Madrid')).toEqual({
      date: '2026-12-16',
      minutes: 2 * 60,
    });
    expect(zonedParts('2026-12-16T01:00:00Z', 'America/Los_Angeles')).toEqual({
      date: '2026-12-15',
      minutes: 17 * 60,
    });
  });

  it('refleja el horario de verano de Nueva York a ambos lados del cambio', () => {
    expect(zonedParts('2027-03-14T06:59:00Z', 'America/New_York')).toEqual({
      date: '2027-03-14',
      minutes: 1 * 60 + 59,
    });
    expect(zonedParts('2027-03-14T07:00:00Z', 'America/New_York')).toEqual({
      date: '2027-03-14',
      minutes: 3 * 60,
    });
  });

  it('rechaza un instante inválido', () => {
    expect(() => zonedParts('no-es-fecha', 'America/Bogota')).toThrow(RangeError);
  });
});

describe('zonedInstant', () => {
  it.each([
    ['America/Bogota', '2026-12-16', '09:00', '2026-12-16T14:00:00.000Z'],
    ['America/New_York', '2026-12-16', '09:00', '2026-12-16T14:00:00.000Z'],
    ['America/New_York', '2026-07-16', '09:00', '2026-07-16T13:00:00.000Z'],
    ['Europe/Madrid', '2026-12-16', '09:00', '2026-12-16T08:00:00.000Z'],
    ['Europe/Madrid', '2026-07-16', '09:00', '2026-07-16T07:00:00.000Z'],
    ['America/Los_Angeles', '2026-12-16', '09:00', '2026-12-16T17:00:00.000Z'],
  ])('%s %s %s', (zone, date, time, expected) => {
    expect(iso(zonedInstant(date, time, zone))).toBe(expected);
  });

  it('hora inexistente (2027-03-14 02:30 en Nueva York): cae después del hueco', () => {
    expect(iso(zonedInstant('2027-03-14', '02:30', 'America/New_York'))).toBe(
      '2027-03-14T07:30:00.000Z',
    );
  });

  it('hora repetida (2026-11-01 01:30 en Nueva York): gana la primera ocurrencia', () => {
    expect(iso(zonedInstant('2026-11-01', '01:30', 'America/New_York'))).toBe(
      '2026-11-01T05:30:00.000Z',
    );
  });

  it('las horas vecinas al cambio no se alteran', () => {
    expect(iso(zonedInstant('2027-03-14', '01:59', 'America/New_York'))).toBe(
      '2027-03-14T06:59:00.000Z',
    );
    expect(iso(zonedInstant('2027-03-14', '03:00', 'America/New_York'))).toBe(
      '2027-03-14T07:00:00.000Z',
    );
    expect(iso(zonedInstant('2026-11-01', '02:00', 'America/New_York'))).toBe(
      '2026-11-01T07:00:00.000Z',
    );
  });

  it('en Madrid aplica la misma política (cambio del 2027-03-28)', () => {
    expect(iso(zonedInstant('2027-03-28', '02:30', 'Europe/Madrid'))).toBe(
      '2027-03-28T01:30:00.000Z',
    );
    expect(iso(zonedInstant('2026-10-25', '02:30', 'Europe/Madrid'))).toBe(
      '2026-10-25T00:30:00.000Z',
    );
  });

  it('acepta segundos y milisegundos', () => {
    expect(iso(zonedInstant('2026-12-15', '23:59:59.999', 'America/Bogota'))).toBe(
      '2026-12-16T04:59:59.999Z',
    );
  });

  it('ida y vuelta: la pared elegida es la que se lee de vuelta', () => {
    const instant = zonedInstant('2026-12-16', '09:00', 'America/Bogota');
    expect(zonedParts(instant, 'America/Bogota')).toEqual({ date: '2026-12-16', minutes: 540 });
  });

  it('rechaza fecha u hora que no existen', () => {
    expect(() => zonedInstant('2026-02-31', '09:00', 'America/Bogota')).toThrow(RangeError);
    expect(() => zonedInstant('2026-12-16', '24:00', 'America/Bogota')).toThrow(RangeError);
    expect(() => zonedInstant('16/12/2026', '09:00', 'America/Bogota')).toThrow(RangeError);
    expect(() => zonedInstant('2026-12-16', '9:00', 'America/Bogota')).toThrow(RangeError);
  });
});

describe('startOfZonedDay', () => {
  it.each([
    ['America/Bogota', '2026-12-15', '2026-12-15T05:00:00.000Z'],
    ['America/Los_Angeles', '2026-12-15', '2026-12-15T08:00:00.000Z'],
    ['Europe/Madrid', '2026-12-15', '2026-12-14T23:00:00.000Z'],
    ['America/New_York', '2026-11-01', '2026-11-01T04:00:00.000Z'],
    ['America/New_York', '2026-11-02', '2026-11-02T05:00:00.000Z'],
    ['America/New_York', '2027-03-14', '2027-03-14T05:00:00.000Z'],
    ['America/New_York', '2027-03-15', '2027-03-15T04:00:00.000Z'],
  ])('%s %s', (zone, date, expected) => {
    expect(iso(startOfZonedDay(date, zone))).toBe(expected);
  });

  it('el día del cambio dura 23 h y el del retroceso 25 h', () => {
    const hours = (from: string) =>
      (startOfZonedDay(addCivilDays(from, 1), 'America/New_York').getTime() -
        startOfZonedDay(from, 'America/New_York').getTime()) /
      3_600_000;
    expect(hours('2027-03-14')).toBe(23);
    expect(hours('2026-11-01')).toBe(25);
  });

  it('si la medianoche no existe, el día empieza en el instante posterior al hueco', () => {
    // La Habana adelanta de 00:00 a 01:00 el 2027-03-14.
    expect(iso(startOfZonedDay('2027-03-14', 'America/Havana'))).toBe('2027-03-14T05:00:00.000Z');
  });
});

describe('addCivilDays', () => {
  it('suma y resta días civiles cruzando mes, año y bisiesto', () => {
    expect(addCivilDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addCivilDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addCivilDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addCivilDays('2026-12-15', 7)).toBe('2026-12-22');
  });

  it('rechaza una fecha que no existe', () => {
    expect(() => addCivilDays('2026-13-01', 1)).toThrow(RangeError);
  });
});

describe('isValidTimeZone', () => {
  it('distingue identificadores IANA válidos de basura', () => {
    expect(isValidTimeZone('America/Bogota')).toBe(true);
    expect(isValidTimeZone('Marte/Olympus')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });
});

describe('zona ausente', () => {
  const missing = [undefined, '', '   '] as unknown as string[];

  it.each(missing.map((zone) => [JSON.stringify(zone ?? null), zone]))(
    'no cae a la zona del navegador con %s',
    (_label, zone) => {
      expect(isValidTimeZone(zone as string)).toBe(false);
      expect(() => zonedParts('2026-12-16T01:00:00Z', zone as string)).toThrow(RangeError);
      expect(() => zonedInstant('2026-12-16', '09:00', zone as string)).toThrow(RangeError);
      expect(() => startOfZonedDay('2026-12-16', zone as string)).toThrow(RangeError);
    },
  );
});
