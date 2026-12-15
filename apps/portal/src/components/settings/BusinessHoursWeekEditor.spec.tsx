import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BusinessHoursWeekday } from '@iwana/shared';
import {
  BusinessHoursWeekEditor,
  buildBusinessHoursDraft,
  normalizeBusinessHourTime,
  validateBusinessHours,
  type BusinessHourDay,
} from './BusinessHoursWeekEditor';

type MatchMediaListener = (event: MediaQueryListEvent) => void;

function mockMatchMedia(matches: boolean) {
  let currentMatches = matches;
  const listeners = new Set<MatchMediaListener>();

  const mediaQuery = {
    get matches() {
      return currentMatches;
    },
    media: '(max-width: 767px)',
    onchange: null,
    addEventListener: jest.fn((_event: 'change', listener: MatchMediaListener) => {
      listeners.add(listener);
    }),
    removeEventListener: jest.fn((_event: 'change', listener: MatchMediaListener) => {
      listeners.delete(listener);
    }),
    addListener: jest.fn((listener: MatchMediaListener) => {
      listeners.add(listener);
    }),
    removeListener: jest.fn((listener: MatchMediaListener) => {
      listeners.delete(listener);
    }),
    dispatchEvent: jest.fn(),
  } as MediaQueryList;

  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: jest.fn().mockImplementation(() => mediaQuery),
  });

  return {
    mediaQuery,
    setMatches(nextMatches: boolean) {
      currentMatches = nextMatches;
      const event = { matches: nextMatches, media: mediaQuery.media } as MediaQueryListEvent;

      listeners.forEach((listener) => listener(event));
      mediaQuery.onchange?.call(mediaQuery, event);
    },
  };
}

function renderEditor({
  days = FULL_WEEK,
  canEdit = true,
  onChange = jest.fn(),
  isMobile = false,
}: {
  days?: BusinessHourDay[];
  canEdit?: boolean;
  onChange?: jest.Mock;
  isMobile?: boolean;
} = {}) {
  mockMatchMedia(isMobile);

  return {
    onChange,
    ...render(<BusinessHoursWeekEditor days={days} canEdit={canEdit} onChange={onChange} />),
  };
}

// ─── Fixtures ────────────────────────────────────────────────────────────────

const FULL_WEEK: BusinessHourDay[] = [
  { weekday: BusinessHoursWeekday.MONDAY, isOpen: true, opensAt: '07:00', closesAt: '17:00' },
  { weekday: BusinessHoursWeekday.TUESDAY, isOpen: true, opensAt: '07:00', closesAt: '17:00' },
  { weekday: BusinessHoursWeekday.WEDNESDAY, isOpen: true, opensAt: '07:00', closesAt: '17:00' },
  { weekday: BusinessHoursWeekday.THURSDAY, isOpen: true, opensAt: '07:00', closesAt: '17:00' },
  { weekday: BusinessHoursWeekday.FRIDAY, isOpen: true, opensAt: '07:00', closesAt: '17:00' },
  { weekday: BusinessHoursWeekday.SATURDAY, isOpen: false, opensAt: null, closesAt: null },
  { weekday: BusinessHoursWeekday.SUNDAY, isOpen: false, opensAt: null, closesAt: null },
];

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('BusinessHoursWeekEditor', () => {
  beforeEach(() => {
    mockMatchMedia(false);
  });

  describe('renderizado', () => {
    it('muestra la variante desktop en tabla cuando el viewport es amplio', () => {
      renderEditor();

      expect(screen.getByTestId('bh-layout-desktop')).toBeInTheDocument();
      expect(screen.getByTestId('bh-row-monday')).toBeInTheDocument();
      expect(screen.getByTestId('bh-row-sunday')).toBeInTheDocument();
      expect(screen.getByText('Inicio')).toBeInTheDocument();
      expect(screen.getByText('Fin')).toBeInTheDocument();
    });

    it('muestra la variante mobile en tarjetas cuando el viewport es estrecho', () => {
      renderEditor({ isMobile: true });

      expect(screen.getByTestId('bh-layout-mobile')).toBeInTheDocument();
      expect(screen.queryByTestId('bh-layout-desktop')).not.toBeInTheDocument();
      expect(screen.getByTestId('bh-row-monday')).toBeInTheDocument();
      expect(screen.getAllByText('Horario activo').length).toBeGreaterThan(0);
    });

    it('actualiza la variante cuando cambia el viewport tras montar', () => {
      const viewport = mockMatchMedia(false);

      render(<BusinessHoursWeekEditor days={FULL_WEEK} canEdit={true} onChange={jest.fn()} />);

      expect(screen.getByTestId('bh-layout-desktop')).toBeInTheDocument();

      act(() => {
        viewport.setMatches(true);
      });

      expect(screen.getByTestId('bh-layout-mobile')).toBeInTheDocument();
      expect(screen.queryByTestId('bh-layout-desktop')).not.toBeInTheDocument();
      expect(viewport.mediaQuery.addEventListener).toHaveBeenCalledWith(
        'change',
        expect.any(Function),
      );
    });

    it('muestra los valores guardados en los triggers de hora', () => {
      renderEditor();

      const opensTrigger = screen.getByTestId('bh-opens-monday');
      const closesTrigger = screen.getByTestId('bh-closes-monday');

      expect(opensTrigger).toHaveTextContent('07:00');
      expect(closesTrigger).toHaveTextContent('17:00');
      expect(opensTrigger).not.toHaveAttribute('type', 'time');
      expect(opensTrigger).not.toHaveTextContent('Selecciona una hora');
    });

    it('usa una tabla con título accesible y placeholder compacto en desktop', () => {
      renderEditor();

      const layout = screen.getByTestId('bh-layout-desktop');
      const saturdayOpens = screen.getByTestId('bh-opens-saturday');

      expect(
        within(layout).getByRole('table', { name: 'Horario semanal de apertura' }),
      ).toBeInTheDocument();
      expect(within(layout).getByRole('columnheader', { name: 'Abierto' })).toBeInTheDocument();
      expect(saturdayOpens).toHaveTextContent('--:--');
      expect(saturdayOpens).not.toHaveTextContent('Selecciona una hora');
    });

    it('deshabilita los triggers de tiempo cuando el día está cerrado', () => {
      renderEditor();

      const satOpens = screen.getByTestId('bh-opens-saturday');
      const satCloses = screen.getByTestId('bh-closes-saturday');

      expect(satOpens).toBeDisabled();
      expect(satCloses).toBeDisabled();
    });

    it('deshabilita todos los inputs cuando canEdit=false en mobile', () => {
      renderEditor({ canEdit: false, isMobile: true });

      const checkboxes = screen.getAllByRole('checkbox');
      checkboxes.forEach((cb) => expect(cb).toBeDisabled());

      const mondayOpens = screen.getByTestId('bh-opens-monday');
      expect(mondayOpens).toBeDisabled();
    });

    it('expone nombres accesibles por día para checkbox y triggers de hora', () => {
      renderEditor({ isMobile: true });

      // 2.5.3: el nombre accesible contiene el texto visible de la casilla («Sí»).
      expect(screen.getByRole('checkbox', { name: 'Lunes, abierto: Sí' })).toBeInTheDocument();
      // v2.41 §3.41.2: el disparador de `TimePicker` es `role="combobox"` (antes, un botón); el nombre no cambia.
      expect(screen.getByRole('combobox', { name: 'Lunes, desde' })).toHaveTextContent('07:00');
      expect(screen.getByRole('combobox', { name: 'Lunes, hasta' })).toHaveTextContent('17:00');
    });

    it('muestra correctamente los límites 00:00 y 23:59', () => {
      const days = FULL_WEEK.map((day) =>
        day.weekday === BusinessHoursWeekday.MONDAY
          ? { ...day, opensAt: '00:00', closesAt: '23:59' }
          : day,
      );
      renderEditor({ days });

      expect(screen.getByTestId('bh-opens-monday')).toHaveTextContent('00:00');
      expect(screen.getByTestId('bh-closes-monday')).toHaveTextContent('23:59');
    });
  });

  describe('interacción', () => {
    // v2.41 §3.41.2 y §3.41.16: una sola lista «HH:mm» con una opción cada 5 min (Decisión 1); ya no
    // hay el diálogo «Selecciona una hora» ni las listas «Hora» y «Minutos».
    it('permite elegir una hora de la lista por click', async () => {
      const user = userEvent.setup();
      const { onChange } = renderEditor();

      await user.click(screen.getByTestId('bh-opens-monday'));
      expect(screen.getAllByRole('listbox')).toHaveLength(1);
      await user.click(screen.getByRole('option', { name: '08:35' }));

      expect(onChange).toHaveBeenCalledTimes(1);
      const result = onChange.mock.calls[0][0] as BusinessHourDay[];
      const monday = result.find((d) => d.weekday === BusinessHoursWeekday.MONDAY);
      expect(monday?.opensAt).toBe('08:35');
    });

    it('permite confirmar la hora siguiente (5 min) con el teclado', async () => {
      const user = userEvent.setup();
      const { onChange } = renderEditor();

      await user.click(screen.getByTestId('bh-opens-monday'));
      await waitFor(() => expect(screen.getByRole('option', { name: '07:00' })).toHaveFocus());
      await user.keyboard('{ArrowDown}{Enter}');

      expect(onChange).toHaveBeenCalledTimes(1);
      const result = onChange.mock.calls[0][0] as BusinessHourDay[];
      const monday = result.find((d) => d.weekday === BusinessHoursWeekday.MONDAY);
      expect(monday?.opensAt).toBe('07:05');
    });

    it('conserva el cierre de fin de día: 23:59 se puede elegir aunque no caiga en paso', async () => {
      const user = userEvent.setup();
      const { onChange } = renderEditor();

      await user.click(screen.getByTestId('bh-closes-monday'));
      await user.click(screen.getByRole('option', { name: '23:59' }));

      const result = onChange.mock.calls[0][0] as BusinessHourDay[];
      const monday = result.find((d) => d.weekday === BusinessHoursWeekday.MONDAY);
      expect(monday?.closesAt).toBe('23:59');
    });

    it('un valor guardado fuera de paso (08:37) se muestra, se ofrece marcado y se puede elegir', async () => {
      const user = userEvent.setup();
      const days = FULL_WEEK.map((day) =>
        day.weekday === BusinessHoursWeekday.MONDAY ? { ...day, opensAt: '08:37' } : day,
      );
      const { onChange } = renderEditor({ days });

      // §3.41.2 CA-4: no se redondea al paso de 5 min: el disparador sigue diciendo 08:37.
      expect(screen.getByTestId('bh-opens-monday')).toHaveTextContent('08:37');
      await user.click(screen.getByTestId('bh-opens-monday'));
      expect(screen.getByRole('option', { name: '08:37' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      expect(screen.getByRole('option', { name: '08:35' })).toHaveAttribute(
        'aria-selected',
        'false',
      );
      expect(screen.getByRole('option', { name: '08:40' })).toBeInTheDocument();
      expect(onChange).not.toHaveBeenCalled();

      await user.click(screen.getByRole('option', { name: '08:37' }));
      const result = onChange.mock.calls[0][0] as BusinessHourDay[];
      const monday = result.find((d) => d.weekday === BusinessHoursWeekday.MONDAY);
      expect(monday?.opensAt).toBe('08:37');
    });

    it('cierra con Escape sin cambiar el horario', async () => {
      const user = userEvent.setup();
      const { onChange } = renderEditor();

      await user.click(screen.getByTestId('bh-opens-monday'));
      await user.keyboard('{ArrowDown}{ArrowDown}{Escape}');

      await waitFor(() => {
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      });
      expect(screen.getByTestId('bh-opens-monday')).toHaveFocus();
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByTestId('bh-opens-monday')).toHaveTextContent('07:00');
    });

    it('al desmarcar un día limpia opensAt y closesAt', () => {
      const { onChange } = renderEditor();

      fireEvent.click(screen.getByTestId('bh-open-monday'));

      expect(onChange).toHaveBeenCalledTimes(1);
      const result = onChange.mock.calls[0][0] as BusinessHourDay[];
      const monday = result.find((d) => d.weekday === BusinessHoursWeekday.MONDAY);
      expect(monday?.isOpen).toBe(false);
      expect(monday?.opensAt).toBeNull();
      expect(monday?.closesAt).toBeNull();
    });

    it('al marcar un día cerrado habilita los inputs de tiempo', () => {
      const { onChange, rerender } = renderEditor({ isMobile: true });

      fireEvent.click(screen.getByTestId('bh-open-saturday'));

      const updatedDays = onChange.mock.calls[0][0] as BusinessHourDay[];
      rerender(<BusinessHoursWeekEditor days={updatedDays} canEdit={true} onChange={onChange} />);

      const satOpens = screen.getByTestId('bh-opens-saturday');
      expect(satOpens).not.toBeDisabled();
    });
  });
});

// ─── buildBusinessHoursDraft ──────────────────────────────────────────────────

describe('buildBusinessHoursDraft', () => {
  it('rellena los 7 días aunque la entrada esté vacía', () => {
    const draft = buildBusinessHoursDraft([]);
    expect(draft).toHaveLength(7);
    draft.forEach((d) => {
      expect(d.isOpen).toBe(false);
      expect(d.opensAt).toBeNull();
      expect(d.closesAt).toBeNull();
    });
  });

  it('preserva los valores existentes', () => {
    const input: BusinessHourDay[] = [
      {
        weekday: BusinessHoursWeekday.WEDNESDAY,
        isOpen: true,
        opensAt: '09:00',
        closesAt: '18:00',
      },
    ];
    const draft = buildBusinessHoursDraft(input);
    const wed = draft.find((d) => d.weekday === BusinessHoursWeekday.WEDNESDAY);
    expect(wed?.isOpen).toBe(true);
    expect(wed?.opensAt).toBe('09:00');
    expect(wed?.closesAt).toBe('18:00');
  });

  it('normaliza horarios con segundos a HH:mm', () => {
    const input: BusinessHourDay[] = [
      {
        weekday: BusinessHoursWeekday.FRIDAY,
        isOpen: true,
        opensAt: '07:00:00',
        closesAt: '17:00:00',
      },
    ];
    const draft = buildBusinessHoursDraft(input);
    const fri = draft.find((d) => d.weekday === BusinessHoursWeekday.FRIDAY);
    expect(fri?.opensAt).toBe('07:00');
    expect(fri?.closesAt).toBe('17:00');
  });

  it('descarta horarios inválidos al construir el draft', () => {
    const input: BusinessHourDay[] = [
      {
        weekday: BusinessHoursWeekday.TUESDAY,
        isOpen: true,
        opensAt: 'hora-invalida',
        closesAt: '17:00',
      },
    ];

    const draft = buildBusinessHoursDraft(input);
    const tue = draft.find((d) => d.weekday === BusinessHoursWeekday.TUESDAY);

    expect(tue?.opensAt).toBeNull();
    expect(tue?.closesAt).toBe('17:00');
  });
});

// ─── normalizeBusinessHourTime ────────────────────────────────────────────────

describe('normalizeBusinessHourTime', () => {
  it('devuelve vacío para null', () => {
    expect(normalizeBusinessHourTime(null)).toBe('');
  });

  it('devuelve vacío para undefined', () => {
    expect(normalizeBusinessHourTime(undefined)).toBe('');
  });

  it('recorta segundos de HH:mm:ss a HH:mm', () => {
    expect(normalizeBusinessHourTime('08:30:00')).toBe('08:30');
  });

  it('devuelve HH:mm sin cambios', () => {
    expect(normalizeBusinessHourTime('14:45')).toBe('14:45');
  });

  it('devuelve vacío para formato inválido', () => {
    expect(normalizeBusinessHourTime('hora-invalida')).toBe('');
  });
});

describe('validateBusinessHours', () => {
  it('marca cada campo requerido de un día abierto', () => {
    const errors = validateBusinessHours([
      {
        weekday: BusinessHoursWeekday.MONDAY,
        isOpen: true,
        opensAt: null,
        closesAt: null,
      },
    ]);

    expect(errors[BusinessHoursWeekday.MONDAY]).toEqual({
      opensAt: 'required',
      closesAt: 'required',
    });
  });

  it('marca el cierre cuando no es posterior al inicio', () => {
    const errors = validateBusinessHours([
      {
        weekday: BusinessHoursWeekday.TUESDAY,
        isOpen: true,
        opensAt: '18:00',
        closesAt: '08:00',
      },
    ]);

    expect(errors[BusinessHoursWeekday.TUESDAY]).toEqual({ closesAt: 'order' });
  });

  it('no exige horas para un día cerrado', () => {
    expect(
      validateBusinessHours([
        {
          weekday: BusinessHoursWeekday.SUNDAY,
          isOpen: false,
          opensAt: null,
          closesAt: null,
        },
      ]),
    ).toEqual({});
  });
});
