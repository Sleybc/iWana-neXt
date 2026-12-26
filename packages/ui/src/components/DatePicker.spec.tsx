/** @jest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { DatePicker } from './DatePicker';

describe('DatePicker', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })[
      'IS_REACT_ACT_ENVIRONMENT'
    ] = true;
  });

  afterAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })[
      'IS_REACT_ACT_ENVIRONMENT'
    ] = false;
  });

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-07-10T08:00:00'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    jest.useRealTimers();
  });

  // Regla: el calendario abre en el mes del valor y, sin valor, en el actual (DayPicker no lo deriva de
  // `selected`). Dos relojes, uno en día 15, para que no pase por coincidir con «hoy».
  const visibleMonth = () =>
    document.body.querySelector('[role="grid"]')?.getAttribute('aria-label');
  const openAt = async (today: Date, value: Date | undefined) => {
    jest.setSystemTime(today);
    await act(async () => {
      root.render(<DatePicker id="mes-date" label="Fecha" value={value} onChange={() => {}} />);
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('#mes-date')?.click();
    });
  };

  it.each([
    ['día 15', new Date(2026, 5, 15)],
    ['día 3', new Date(2026, 8, 3)],
  ])('abre en el mes del valor, no en el actual (hoy es %s)', async (_label, today) => {
    await openAt(today, new Date(2026, 0, 15));
    expect(visibleMonth()).toMatch(/enero 2026/i);
    expect(document.body.querySelector('[data-day="2026-01-15"] button')).not.toBeNull();
  });

  it.each([
    ['día 15', new Date(2026, 5, 15), /junio 2026/i],
    ['día 3', new Date(2026, 8, 3), /septiembre 2026/i],
  ])('sin valor abre en el mes actual (hoy es %s)', async (_label, today, month) => {
    await openAt(today, undefined);
    expect(visibleMonth()).toMatch(month);
  });

  it.each([
    ['día 15', new Date(2026, 5, 15)],
    ['día 3', new Date(2026, 8, 3)],
  ])(
    'al reabrir tras cambiar el valor a otro mes, abre en el nuevo mes (hoy es %s)',
    async (_l, today) => {
      jest.setSystemTime(today);
      const render = (value: Date) =>
        act(async () => {
          root.render(<DatePicker id="mes-date" label="Fecha" value={value} onChange={() => {}} />);
        });
      const toggle = () =>
        act(async () => {
          container.querySelector<HTMLButtonElement>('#mes-date')?.click();
        });
      await render(new Date(2026, 0, 15));
      await toggle();
      expect(visibleMonth()).toMatch(/enero 2026/i);
      await toggle();
      expect(document.body.querySelector('[role="grid"]')).toBeNull();
      await render(new Date(2027, 2, 10));
      await toggle();
      expect(visibleMonth()).toMatch(/marzo 2027/i);
    },
  );

  it('permite limpiar una fecha opcional al volver a elegir el mismo día', async () => {
    const onChange = jest.fn();
    const selectedDate = new Date(2026, 6, 11);

    await act(async () => {
      root.render(
        <DatePicker id="manual-date" label="Fecha" value={selectedDate} onChange={onChange} />,
      );
    });

    const trigger = container.querySelector<HTMLButtonElement>('#manual-date');
    expect(trigger?.textContent).toContain('11/07/2026');

    await act(async () => {
      trigger?.click();
    });

    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    expect(document.body.querySelector('[role="grid"]')).not.toBeNull();

    const selectedDay = document.body.querySelector<HTMLButtonElement>(
      '[data-day="2026-07-11"] button',
    );
    expect(selectedDay).not.toBeNull();

    await act(async () => {
      selectedDay?.click();
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(undefined);
  });

  it('mantiene la fecha si el consumidor opta por conservarla al volver a elegirla', async () => {
    const onChange = jest.fn();
    const selectedDate = new Date(2026, 6, 11);

    await act(async () => {
      root.render(
        <DatePicker
          id="manual-date-preserved"
          label="Fecha"
          value={selectedDate}
          onChange={onChange}
          preserveSelectionOnReselect
        />,
      );
    });

    const trigger = container.querySelector<HTMLButtonElement>('#manual-date-preserved');
    await act(async () => {
      trigger?.click();
    });

    const selectedDay = document.body.querySelector<HTMLButtonElement>(
      '[data-day="2026-07-11"] button',
    );
    await act(async () => {
      selectedDay?.click();
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toEqual(selectedDate);
  });

  it('el panel del calendario tiene nombre accesible propio', async () => {
    await act(async () => {
      root.render(<DatePicker label="Fecha de inicio" />);
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button')?.click();
    });

    expect(document.body.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe(
      'Calendario de fecha de inicio',
    );
  });

  it('genera un id accesible y cierra el calendario aunque no haya callback de cambio', async () => {
    await act(async () => {
      root.render(<DatePicker placeholder="Elige el día" />);
    });

    const trigger = container.querySelector<HTMLButtonElement>('button');
    expect(trigger?.id).toBeTruthy();
    expect(trigger?.getAttribute('aria-labelledby')).toBeNull();
    expect(trigger?.getAttribute('aria-describedby')).toBeNull();
    expect(trigger?.textContent).toContain('Elige el día');

    await act(async () => {
      trigger?.click();
    });

    const day = document.body.querySelector<HTMLButtonElement>('[data-day="2026-07-11"] button');
    expect(day).not.toBeNull();

    await act(async () => {
      day?.click();
    });

    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
  });

  it('usa la etiqueta requerida, el formato personalizado y la ayuda asociada', async () => {
    await act(async () => {
      root.render(
        <DatePicker
          label="Fecha de inicio"
          requiredIndicator
          helperText="Debe ser posterior a hoy."
          value={new Date(2026, 6, 11)}
          formatLabel={() => 'Mañana'}
        />,
      );
    });

    const trigger = container.querySelector<HTMLButtonElement>('button');
    const label = container.querySelector<HTMLLabelElement>('label');
    const helper = container.querySelector<HTMLParagraphElement>('p');

    expect(label?.textContent).toContain('Fecha de inicio');
    expect(label?.textContent).toContain('*');
    expect(trigger?.getAttribute('aria-labelledby')).toBe(label?.id);
    expect(trigger?.getAttribute('aria-describedby')).toBe(`${trigger?.id}-value ${helper?.id}`);
    expect(trigger?.textContent).toContain('Mañana');
    expect(helper?.textContent).toBe('Debe ser posterior a hoy.');
  });

  it('prioriza el error sobre la ayuda y expone el estado inválido', async () => {
    await act(async () => {
      root.render(
        <DatePicker
          id="fecha-con-error"
          label="Fecha de inicio"
          helperText="Ayuda que no aplica mientras haya un error."
          error="Selecciona una fecha válida."
          disabled
        />,
      );
    });

    const trigger = container.querySelector<HTMLButtonElement>('#fecha-con-error');
    const error = container.querySelector<HTMLParagraphElement>('[role="alert"]');

    expect(trigger?.disabled).toBe(true);
    expect(trigger?.getAttribute('aria-describedby')).toBe('fecha-con-error-error');
    expect(trigger?.getAttribute('aria-invalid')).toBe('true');
    expect(error?.textContent).toContain('Selecciona una fecha válida.');
    expect(container.querySelector('#fecha-con-error-helper')).toBeNull();
  });
  it('size="lg" (v2.39, A) mide h-11 con cualquier puntero y md conserva h-10', async () => {
    await act(async () => {
      root.render(<DatePicker id="fecha-lg" label="Fecha" size="lg" />);
    });
    const lg = container.querySelector<HTMLButtonElement>('#fecha-lg');
    expect(lg?.className).toMatch(/(?<![:-])h-11\b/);
    expect(lg?.className).not.toMatch(/(?<![:-])h-10\b/);
    await act(async () => {
      root.render(<DatePicker id="fecha-md" label="Fecha" />);
    });
    expect(container.querySelector<HTMLButtonElement>('#fecha-md')?.className).toContain(
      'h-10 pointer-coarse:h-11',
    );
  });

  it('con puntero grueso o ancho pequeño, mes y año miden 44 px y el calendario cabe en 320 px', async () => {
    await act(async () => {
      root.render(<DatePicker id="fecha-tactil" label="Fecha" />);
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('#fecha-tactil')?.click();
    });
    const monthYear = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="listbox"]'),
    );
    expect(monthYear).toHaveLength(2);
    for (const trigger of monthYear) {
      expect(trigger.className).toContain('pointer-coarse:min-h-11');
    }
    // Ancho pequeño: las celdas se reparten el ancho de la ventana (7 columnas) en vez de 44 px fijos.
    const day = document.body.querySelector('[role="gridcell"]');
    expect(day?.className).toContain('max-[24rem]:w-[calc((100vw-2.5rem)/7)]!');
    expect(day?.className).toContain('pointer-coarse:size-11');
  });

  // El nombre es el del campo y la fecha elegida va en la descripción.
  it.each([
    ['con etiqueta', { label: 'Fecha de corte' }, 'Fecha de corte'],
    ['sin etiqueta', { placeholder: 'Fecha desde' }, 'Fecha desde'],
  ])('%s conserva su nombre y anuncia la fecha elegida', (_case, props, name) => {
    act(() => root.render(<DatePicker {...props} value={new Date(2026, 4, 9)} />));

    const trigger = container.querySelector('button')!;
    const labelledBy = trigger.getAttribute('aria-labelledby');
    const accessibleName = labelledBy
      ? document.getElementById(labelledBy)?.textContent
      : trigger.getAttribute('aria-label');
    expect(accessibleName).toBe(name);
    const description = document.getElementById(trigger.getAttribute('aria-describedby')!);
    expect(description?.textContent).toBe('09/05/2026');
  });
});
