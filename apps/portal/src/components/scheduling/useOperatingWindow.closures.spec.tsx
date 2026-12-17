import { act, renderHook, waitFor } from '@testing-library/react';
import { calendarClosuresRange, useCalendarClosures } from './useOperatingWindow';
import { WFM_CALENDAR_CLOSURES_MAX_DAYS } from '@iwana/shared';
import { wfmApi } from '@/lib/api-client';
import { buildSchedulingRangeForView } from './scheduling-ui';

jest.mock('@/lib/api-client', () => ({
  ApiError: class extends Error {},
  wfmApi: { calendarClosures: { list: jest.fn() }, operatingWindow: { resolve: jest.fn() } },
}));

const listMock = wfmApi.calendarClosures.list as unknown as jest.Mock;
const resolveMock = wfmApi.operatingWindow.resolve as unknown as jest.Mock;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('calendarClosuresRange', () => {
  it('Mes cubre las 42 celdas de la rejilla, con los días de otros meses', () => {
    // Diciembre de 2026 empieza en martes: la rejilla va del lunes 30-nov al domingo 10-ene.
    expect(calendarClosuresRange('month', ['2026-12-01', '2026-12-31'])).toEqual({
      from: '2026-11-30',
      to: '2027-01-10',
    });
    // Un mes que empieza en lunes no retrocede.
    expect(calendarClosuresRange('month', ['2026-06-01'])).toEqual({
      from: '2026-06-01',
      to: '2026-07-12',
    });
  });

  it('Día y Semana usan los días visibles; sin días no hay rango', () => {
    expect(calendarClosuresRange('week', ['2026-06-01', '2026-06-07'])).toEqual({
      from: '2026-06-01',
      to: '2026-06-07',
    });
    expect(calendarClosuresRange('day', [])).toBeNull();
  });

  it('los rangos que arma la interfaz caben en el tope del servidor', () => {
    for (const view of ['day', 'list', 'week', 'month'] as const) {
      const { fromDate, toDate } = buildSchedulingRangeForView(view, '2026-12-16');
      const range = calendarClosuresRange(
        view === 'month' ? 'month' : view === 'week' ? 'week' : 'day',
        [fromDate, toDate],
      )!;
      const days =
        (Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 864e5 + 1;
      expect(days).toBeLessThanOrEqual(WFM_CALENDAR_CLOSURES_MAX_DAYS);
    }
  });
});

describe('useCalendarClosures', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const mes = { from: '2026-11-30', to: '2027-01-10' };

  it('Mes hace una sola lectura por rango y devuelve el cierre de un día de otro mes', async () => {
    listMock.mockResolvedValue({
      data: [
        { date: '2026-11-30', name: 'Festivo de noviembre' },
        { date: '2027-01-01', name: 'Año nuevo' },
      ],
    });
    const { result, rerender } = renderHook(() => useCalendarClosures({ range: mes }));

    await waitFor(() =>
      expect(result.current.closures).toEqual({
        '2026-11-30': 'Festivo de noviembre',
        '2027-01-01': 'Año nuevo',
      }),
    );
    rerender();
    expect(listMock).toHaveBeenCalledTimes(1);
    expect(listMock).toHaveBeenCalledWith({
      from: '2026-11-30',
      to: '2027-01-10',
      organizationSiteId: undefined,
    });
    expect(resolveMock).not.toHaveBeenCalled();
  });

  it('descarta una respuesta vieja tras un cambio rápido de rango', async () => {
    const first = deferred<{ data: { date: string; name: string }[] }>();
    const second = deferred<{ data: { date: string; name: string }[] }>();
    listMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result, rerender } = renderHook(({ range }) => useCalendarClosures({ range }), {
      initialProps: { range: mes },
    });
    rerender({ range: { from: '2027-01-01', to: '2027-02-11' } });

    await act(async () => {
      second.resolve({ data: [{ date: '2027-01-06', name: 'Reyes' }] });
    });
    await act(async () => {
      first.resolve({ data: [{ date: '2026-12-25', name: 'Navidad' }] });
    });

    expect(result.current.closures).toEqual({ '2027-01-06': 'Reyes' });
  });

  it('no muestra los cierres de otro rango mientras llega la respuesta del nuevo', async () => {
    const pending = deferred<{ data: { date: string; name: string }[] }>();
    listMock
      .mockResolvedValueOnce({ data: [{ date: '2026-12-25', name: 'Navidad' }] })
      .mockReturnValueOnce(pending.promise);
    const { result, rerender } = renderHook(({ range }) => useCalendarClosures({ range }), {
      initialProps: { range: mes },
    });
    await waitFor(() => expect(result.current.closures).toEqual({ '2026-12-25': 'Navidad' }));

    rerender({ range: { from: '2027-01-01', to: '2027-02-11' } });
    expect(result.current.closures).toEqual({});
  });

  it('si la lectura falla lo dice y no aparenta que no hay festivos', async () => {
    listMock.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useCalendarClosures({ range: mes }));
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.closures).toEqual({});
  });

  it('sin permiso (enabled false) no lee; con refreshKey nuevo vuelve a leer', async () => {
    listMock.mockResolvedValue({ data: [] });
    const { rerender } = renderHook(
      ({ enabled, refreshKey }) => useCalendarClosures({ range: mes, enabled, refreshKey }),
      { initialProps: { enabled: false, refreshKey: 0 } },
    );
    expect(listMock).not.toHaveBeenCalled();

    rerender({ enabled: true, refreshKey: 0 });
    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(1));
    rerender({ enabled: true, refreshKey: 1 });
    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(2));
  });
});
