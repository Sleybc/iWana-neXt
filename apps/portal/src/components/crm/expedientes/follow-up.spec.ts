import { dateShortcuts, emptyNextContact, formatDayHeading, resolveNextContact } from './follow-up';

const ZONE = 'America/Bogota';
// 12 de agosto de 2026, 20:00 en Bogotá: en UTC ya es el día 13.
const NOW = new Date('2026-08-13T01:00:00.000Z');

describe('follow-up · fechas en la zona de la empresa', () => {
  it('calcula los atajos desde el día de la empresa, no el de UTC', () => {
    expect(dateShortcuts(ZONE, NOW).map((item) => item.label)).toEqual([
      'Mañana, jue 13',
      'En 2 días, vie 14',
      'En una semana, mié 19',
    ]);
    expect(resolveNextContact(emptyNextContact('d1'), ZONE, NOW)).toEqual({
      ok: true,
      value: '2026-08-13T14:00:00.000Z',
    });
  });

  it('distingue conservar, quitar y sin elegir', () => {
    expect(resolveNextContact(emptyNextContact('keep'), ZONE, NOW)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(resolveNextContact(emptyNextContact('none'), ZONE, NOW)).toEqual({
      ok: true,
      value: null,
    });
    expect(resolveNextContact(emptyNextContact(), ZONE, NOW)).toMatchObject({ field: 'choice' });
  });

  it('rechaza fecha u hora vacías y momentos pasados', () => {
    const other = emptyNextContact('other');
    expect(resolveNextContact(other, ZONE, NOW)).toMatchObject({ field: 'date' });
    expect(resolveNextContact({ ...other, date: '2026-08-20', time: '' }, ZONE, NOW)).toMatchObject(
      { field: 'time' },
    );
    expect(resolveNextContact({ ...other, date: '2026-08-12' }, ZONE, NOW)).toMatchObject({
      ok: false,
      message: 'Elige un momento futuro.',
    });
  });

  it('agrupa como «Hoy», «Ayer» o con el día completo', () => {
    expect(formatDayHeading('2026-08-12', '2026-08-12')).toBe('Hoy');
    expect(formatDayHeading('2026-08-11', '2026-08-12')).toBe('Ayer');
    expect(formatDayHeading('2026-08-08', '2026-08-12')).toBe('Sábado 8 de agosto');
  });
});
