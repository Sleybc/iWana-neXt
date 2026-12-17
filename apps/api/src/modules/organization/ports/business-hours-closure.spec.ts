import {
  type BusinessHoursClosureRow,
  exceptionDateKey,
  findClosureForDate,
  listClosuresInRange,
} from './business-hours-closure';

const SITE_A = '22222222-2222-4222-8222-222222222222';
const SITE_B = '33333333-3333-4333-8333-333333333333';

const row = (overrides: Partial<BusinessHoursClosureRow> = {}): BusinessHoursClosureRow => ({
  id: 'e-1',
  organizationSiteId: null,
  exceptionDate: '2026-12-25',
  isRecurring: false,
  isOpen: false,
  name: 'Navidad',
  ...overrides,
});

describe('exceptionDateKey', () => {
  it('acepta cadena o Date', () => {
    expect(exceptionDateKey('2026-12-25')).toBe('2026-12-25');
    expect(exceptionDateKey(new Date('2026-12-25T00:00:00.000Z'))).toBe('2026-12-25');
  });
});

describe('findClosureForDate', () => {
  it('encuentra el cierre de fecha exacta y no el de otra fecha', () => {
    const rows = [row()];
    expect(findClosureForDate(rows, '2026-12-25', null)?.name).toBe('Navidad');
    expect(findClosureForDate(rows, '2026-12-24', null)).toBeNull();
  });

  it('ignora las aperturas extraordinarias', () => {
    expect(findClosureForDate([row({ isOpen: true })], '2026-12-25', null)).toBeNull();
  });

  it('el recurrente guardado con otro año sale en el año pedido', () => {
    const rows = [row({ exceptionDate: '2000-12-25', isRecurring: true })];
    expect(findClosureForDate(rows, '2031-12-25', null)?.name).toBe('Navidad');
  });

  it('un 29 de febrero recurrente solo cae en año bisiesto', () => {
    const rows = [row({ exceptionDate: '2000-02-29', isRecurring: true, name: 'Bisiesto' })];
    expect(findClosureForDate(rows, '2028-02-29', null)?.name).toBe('Bisiesto');
    expect(findClosureForDate(rows, '2027-02-28', null)).toBeNull();
    expect(findClosureForDate(rows, '2027-03-01', null)).toBeNull();
  });

  it('sin sede cuentan solo los cierres de toda la empresa; con sede, también los suyos', () => {
    const rows = [row({ organizationSiteId: SITE_A, name: 'Sede A' })];
    expect(findClosureForDate(rows, '2026-12-25', null)).toBeNull();
    expect(findClosureForDate(rows, '2026-12-25', SITE_A)?.name).toBe('Sede A');
    expect(findClosureForDate(rows, '2026-12-25', SITE_B)).toBeNull();
  });

  it('el cierre de la sede pedida gana al de toda la empresa', () => {
    const rows = [
      row({ id: 'a', name: 'Empresa' }),
      row({ id: 'b', organizationSiteId: SITE_A, name: 'Sede A' }),
    ];
    expect(findClosureForDate(rows, '2026-12-25', SITE_A)?.name).toBe('Sede A');
    expect(findClosureForDate([...rows].reverse(), '2026-12-25', SITE_A)?.name).toBe('Sede A');
  });

  it('el empate se resuelve igual sin importar el orden de las filas', () => {
    const rows = [
      row({ id: 'c', name: 'Beta', isRecurring: true, exceptionDate: '2000-12-25' }),
      row({ id: 'b', name: 'Zeta' }),
      row({ id: 'a', name: 'Alfa' }),
      row({ id: 'd', name: 'Alfa' }),
    ];
    const winners = [rows, [...rows].reverse(), [rows[2]!, rows[0]!, rows[3]!, rows[1]!]].map(
      (order) => findClosureForDate(order, '2026-12-25', null)?.id,
    );
    // Exacto antes que recurrente; luego nombre; luego id.
    expect(winners).toEqual(['a', 'a', 'a']);
  });

  it('lee la fecha de una fila que llega como Date', () => {
    const rows = [row({ exceptionDate: new Date('2026-12-25T00:00:00.000Z') })];
    expect(findClosureForDate(rows, '2026-12-25', null)?.name).toBe('Navidad');
  });
});

describe('listClosuresInRange', () => {
  it('devuelve una fila por fecha, en orden, con los extremos incluidos', () => {
    const rows = [
      row({ id: 'a', exceptionDate: '2026-12-25', name: 'Navidad' }),
      row({ id: 'b', exceptionDate: '2026-12-08', name: 'Inmaculada' }),
    ];
    expect(listClosuresInRange(rows, '2026-12-08', '2026-12-25', null)).toEqual([
      { date: '2026-12-08', name: 'Inmaculada' },
      { date: '2026-12-25', name: 'Navidad' },
    ]);
  });

  it('un recurrente sale en cada año cuando el rango cruza diciembre y enero', () => {
    const rows = [
      row({ id: 'a', exceptionDate: '2000-12-31', isRecurring: true, name: 'Fin de año' }),
      row({ id: 'b', exceptionDate: '2000-01-01', isRecurring: true, name: 'Año nuevo' }),
    ];
    expect(listClosuresInRange(rows, '2026-12-30', '2027-01-02', null)).toEqual([
      { date: '2026-12-31', name: 'Fin de año' },
      { date: '2027-01-01', name: 'Año nuevo' },
    ]);
  });

  it('un rango de un solo día y uno sin cierres', () => {
    expect(listClosuresInRange([row()], '2026-12-25', '2026-12-25', null)).toHaveLength(1);
    expect(listClosuresInRange([row()], '2026-01-01', '2026-01-31', null)).toEqual([]);
  });

  it('un rango en el límite del calendario termina y no se cuelga (9999-12-31)', () => {
    const started = Date.now();
    const result = listClosuresInRange([row()], '9999-12-31', '9999-12-31', null);
    expect(result).toEqual([]);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('acota el recorrido a 62 días aunque el rango pedido sea enorme', () => {
    const rows = [row({ exceptionDate: '2000-01-01', isRecurring: true, name: 'Año nuevo' })];
    const result = listClosuresInRange(rows, '2026-01-01', '2126-01-01', null);
    expect(result).toEqual([{ date: '2026-01-01', name: 'Año nuevo' }]);
  });

  it('fechas inválidas o invertidas dan una lista vacía', () => {
    expect(listClosuresInRange([row()], 'no-fecha', '2026-12-25', null)).toEqual([]);
    expect(listClosuresInRange([row()], '2026-12-26', '2026-12-25', null)).toEqual([]);
  });
});
