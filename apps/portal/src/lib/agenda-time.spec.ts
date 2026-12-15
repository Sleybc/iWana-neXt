import { addCivilDays, startOfZonedDay } from '@iwana/shared';
import { agendaZoneLabel, dayKeyOf, dayRangeInstants, zoneOffsetLabel } from './agenda-time';

// Casos que cubría `dashboard-day.spec.ts` (retirado): ahora los resuelve `zoned-time`.
describe('día civil de la empresa', () => {
  it('usa la fecha de la empresa aunque en UTC ya sea el día siguiente', () => {
    expect(dayKeyOf(new Date('2026-11-18T02:00:00Z'), 'America/Bogota')).toBe('2026-11-17');
  });

  it('calcula ambas medianoches aunque el día tenga 23 horas', () => {
    const day = '2026-03-08';
    expect(startOfZonedDay(day, 'America/New_York').toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(startOfZonedDay(addCivilDays(day, 1), 'America/New_York').toISOString()).toBe(
      '2026-03-09T04:00:00.000Z',
    );
    expect(dayRangeInstants(day, day, 'America/New_York').to.toISOString()).toBe(
      '2026-03-09T03:59:59.999Z',
    );
  });
});

describe('rótulo de zona', () => {
  it('usa la ciudad del catálogo o el último segmento IANA', () => {
    expect(agendaZoneLabel('America/Mexico_City')).toBe('Hora de Ciudad de México');
    expect(agendaZoneLabel('Europe/Madrid')).toBe('Hora de Madrid');
  });
});

describe('desfase de la zona', () => {
  it.each([
    ['UTC', 'UTC'],
    ['Europe/London', 'UTC'],
    ['America/Bogota', 'UTC−5'],
    ['Asia/Kolkata', 'UTC+5:30'],
  ])('%s se muestra como %s', (zone, label) => {
    expect(zoneOffsetLabel(zone, new Date('2026-12-16T12:00:00Z'))).toBe(label);
  });
});
