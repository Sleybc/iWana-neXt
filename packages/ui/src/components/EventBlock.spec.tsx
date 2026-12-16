/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { EventBlock, EVENT_STATE_LABELS } from './EventBlock';
import { DragHandle } from './DragHandle';
import { DraftEventBlock } from './DraftEventBlock';
import type { CalendarEventState } from '../lib/calendar-time';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('EventBlock (§3.19)', () => {
  it('cada uno de los nueve estados lleva data-est, barra, icono y nombre accesible con el estado', () => {
    for (const state of Object.keys(EVENT_STATE_LABELS) as CalendarEventState[]) {
      act(() =>
        root.render(
          <EventBlock
            state={state}
            title="Ana Pérez"
            time={{ start: '08:00', end: '09:00' }}
            technician={{ initials: 'T1', name: 'Luis Gómez' }}
            typeLabel="Instalación"
          />,
        ),
      );
      const block = container.querySelector('button')!;
      expect(block.dataset['est']).toBe(state);
      expect(block.querySelector('svg')).not.toBeNull();
      expect(block.querySelector('[aria-hidden]')).not.toBeNull();
      expect(block.getAttribute('aria-label')).toBe(
        `08:00 a 09:00, Ana Pérez, Luis Gómez, ${EVENT_STATE_LABELS[state]}, Instalación`,
      );
    }
  });

  it('el borrador lleva borde discontinuo y el chip del Mes es de una línea h-6', () => {
    act(() =>
      root.render(
        <EventBlock compact state="draft" title="Nueva" time={{ start: '10:00', end: '11:00' }} />,
      ),
    );
    const block = container.querySelector('button')!;
    expect(block.innerHTML).toContain('border-dashed');
    expect(block.className).toContain('h-6');
  });

  it('no usa colores crudos ni gray', () => {
    act(() =>
      root.render(<EventBlock state="overdue" title="x" time={{ start: '08:00', end: '08:30' }} />),
    );
    expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,6}\b|gray-/i);
  });

  it('el `title` nativo repite el nombre accesible tal cual, en todas las variantes', () => {
    // Regla (coordinación B11): el recorte no esconde horario, estado ni técnico al pasar el ratón;
    // title igual al nombre no se expone como descripción aparte, así que el lector no lo repite.
    for (const props of [
      { view: 'day' as const },
      { view: 'week' as const },
      { view: 'list' as const },
      { compact: true },
    ]) {
      act(() =>
        root.render(
          <EventBlock
            state="scheduled"
            title="Cliente Demasiado Largo"
            time={{ start: '09:00', end: '09:30' }}
            technician={{ initials: 'LC', name: 'Luisa Campos' }}
            typeLabel="Instalación"
            {...props}
          />,
        ),
      );
      const block = container.querySelector('button')!;
      expect(block.getAttribute('title')).toBe(block.getAttribute('aria-label'));
      expect(block.getAttribute('title')).toBe(
        '09:00 a 09:30, Cliente Demasiado Largo, Luisa Campos, Programada, Instalación',
      );
    }
  });

  it('abre con clic', () => {
    const onClick = jest.fn();
    act(() =>
      root.render(
        <EventBlock
          state="scheduled"
          title="x"
          time={{ start: '08:00', end: '09:00' }}
          onClick={onClick}
        />,
      ),
    );
    act(() => container.querySelector('button')!.click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('DragHandle y borrador (§3.41.14)', () => {
  it('el borrador lleva `title` igual a su nombre y lo quita mientras se arrastra', () => {
    const render = (dragging: boolean) =>
      act(() =>
        root.render(
          <DraftEventBlock
            title="Nueva visita"
            time={{ start: '09:00', end: '10:00' }}
            onMove={() => undefined}
            onChangeResource={() => undefined}
            onResize={() => undefined}
            dragging={dragging}
          />,
        ),
      );
    render(false);
    const group = container.querySelector('[role="group"]')!;
    expect(group.getAttribute('title')).toBe(group.getAttribute('aria-label'));
    render(true);
    expect(container.querySelector('[role="group"]')!.hasAttribute('title')).toBe(false);
  });

  it('el asa es decorativa, de 8 px y solo con puntero fino', () => {
    act(() => root.render(<DragHandle edge="end" />));
    const handle = container.firstElementChild as HTMLElement;
    expect(handle.getAttribute('aria-hidden')).toBe('true');
    expect(handle.getAttribute('tabindex')).toBe('-1');
    expect(handle.className).toContain('hidden');
    expect(handle.className).toContain('pointer-fine:block');
    expect(handle.className).toContain('w-2');
  });

  it('Alt + flechas mueven, cambian de técnico y de duración; un límite se anuncia', () => {
    const onMove = jest.fn<(delta: number) => string | void>();
    const onChangeResource = jest.fn<(delta: -1 | 1) => string | void>();
    const onResize = jest.fn<(delta: number) => string | void>(
      () => 'La duración mínima es de 30 minutos',
    );
    const onAnnounce = jest.fn<(text: string) => void>();
    act(() =>
      root.render(
        <DraftEventBlock
          title="Nueva visita"
          time={{ start: '09:00', end: '10:00' }}
          onMove={onMove}
          onChangeResource={onChangeResource}
          onResize={onResize}
          onAnnounce={onAnnounce}
        />,
      ),
    );
    const draft = container.querySelector<HTMLElement>('[role="group"]')!;
    expect(draft.getAttribute('aria-label')).toBe('Nueva visita, 09:00 a 10:00');
    expect(draft.getAttribute('aria-keyshortcuts')).toContain('Alt+ArrowLeft');
    expect(draft.tabIndex).toBe(0);
    const press = (init: KeyboardEventInit) =>
      act(() => {
        draft.dispatchEvent(
          new KeyboardEvent('keydown', { bubbles: true, cancelable: true, altKey: true, ...init }),
        );
      });
    press({ key: 'ArrowRight' });
    expect(onMove).toHaveBeenCalledWith(30);
    press({ key: 'ArrowLeft' });
    expect(onMove).toHaveBeenCalledWith(-30);
    press({ key: 'ArrowDown' });
    expect(onChangeResource).toHaveBeenCalledWith(1);
    press({ key: 'ArrowLeft', shiftKey: true });
    expect(onResize).toHaveBeenCalledWith(-30);
    expect(onAnnounce).toHaveBeenCalledWith('La duración mínima es de 30 minutos');
    // La hora se ve (mono) sin depender del lector de pantalla.
    expect(draft.textContent).toContain('09:00–10:00');
  });
});

describe('EventBlock: refuerzo de mutaciones (B6b)', () => {
  const STATES = Object.keys(EVENT_STATE_LABELS) as CalendarEventState[];
  const VIEWS = [
    { view: 'day' as const },
    { view: 'week' as const },
    { view: 'list' as const },
    { compact: true },
  ];
  const renderState = (state: CalendarEventState, extra: Record<string, unknown> = {}) => {
    act(() =>
      root.render(
        <EventBlock
          state={state}
          title="Ana Pérez"
          time={{ start: '08:00', end: '09:00' }}
          technician={{ initials: 'LG', name: 'Luis Gómez' }}
          typeLabel="Instalación"
          {...extra}
        />,
      ),
    );
    return container.querySelector('button')!;
  };
  /** La barra de 4 px (3 px en el chip): la única franja decorativa pegada al borde izquierdo. */
  const barOf = (block: HTMLElement) =>
    block.querySelector<HTMLElement>('span[aria-hidden].absolute.inset-y-0.left-0');

  it('los nueve estados usan nueve iconos distintos (no solo cambia el color)', () => {
    const icons = STATES.map((state) => renderState(state).querySelector('svg')!.innerHTML);
    expect(new Set(icons).size).toBe(STATES.length);
    for (const markup of icons) expect(markup).not.toBe('');
  });

  it('los nueve estados llevan barra: 4 px (3 px en el chip) y un color distinto cada uno', () => {
    const colors = new Set<string>();
    for (const state of STATES) {
      for (const extra of VIEWS) {
        const bar = barOf(renderState(state, extra));
        expect(bar).not.toBeNull();
        expect(bar!.className).toContain('compact' in extra ? 'w-[3px]' : 'w-1');
        expect(bar!.className).toMatch(/\bbg-\S+/);
        if (!('compact' in extra) && extra.view === 'week') colors.add(bar!.className);
      }
    }
    expect(colors.size).toBe(STATES.length);
  });

  it('ningún estado, en ninguna vista, usa gris ni colores crudos', () => {
    for (const state of STATES) {
      for (const extra of VIEWS) {
        renderState(state, extra);
        expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,6}\b|\bgray-|\bdark:gray-/i);
      }
    }
  });

  it('la zona táctil de 44 px solo existe con puntero grueso', () => {
    const block = renderState('scheduled', { touchZone: { top: 6, bottom: 6 } });
    const zone = block.querySelector<HTMLElement>('span[aria-hidden].absolute.inset-x-0')!;
    expect(zone).not.toBeNull();
    // Oculta por defecto y visible solo bajo `pointer-coarse`: con puntero fino no tapa a la vecina.
    expect(zone.classList.contains('hidden')).toBe(true);
    expect(zone.classList.contains('pointer-coarse:block')).toBe(true);
    expect(zone.classList.contains('block')).toBe(false);
    const none = renderState('scheduled', { touchZone: { top: 0, bottom: 0 } });
    expect(none.querySelector('span.inset-x-0')).toBeNull();
  });
});

describe('DraftEventBlock: teclado, sentido de cada tecla (B6b)', () => {
  const setup = () => {
    const calls = {
      onMove: jest.fn<(delta: number) => string | void>(),
      onChangeResource: jest.fn<(delta: -1 | 1) => string | void>(),
      onResize: jest.fn<(delta: number) => string | void>(),
    };
    act(() =>
      root.render(
        <DraftEventBlock
          title="Nueva visita"
          time={{ start: '09:00', end: '10:00' }}
          {...calls}
          actions={<button type="button">Quitar borrador</button>}
        />,
      ),
    );
    const draft = container.querySelector<HTMLElement>('[role="group"]')!;
    const press = (init: KeyboardEventInit, target: HTMLElement = draft) =>
      act(() => {
        target.dispatchEvent(
          new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
        );
      });
    return { calls, press };
  };

  it('Alt + ↑ va al técnico anterior (−1) y Alt + ↓ al siguiente (1)', () => {
    const { calls, press } = setup();
    press({ key: 'ArrowUp', altKey: true });
    expect(calls.onChangeResource).toHaveBeenCalledTimes(1);
    expect(calls.onChangeResource).toHaveBeenLastCalledWith(-1);
    press({ key: 'ArrowDown', altKey: true });
    expect(calls.onChangeResource).toHaveBeenLastCalledWith(1);
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(calls.onResize).not.toHaveBeenCalled();
  });

  it('Alt + Mayús + → agranda 30 min y Alt + Mayús + ← los quita: el signo sigue a la tecla', () => {
    const { calls, press } = setup();
    press({ key: 'ArrowRight', altKey: true, shiftKey: true });
    expect(calls.onResize).toHaveBeenLastCalledWith(30);
    press({ key: 'ArrowLeft', altKey: true, shiftKey: true });
    expect(calls.onResize).toHaveBeenLastCalledWith(-30);
    expect(calls.onResize).toHaveBeenCalledTimes(2);
    expect(calls.onMove).not.toHaveBeenCalled();
  });

  it('Alt + → mueve +30 y Alt + ← mueve −30 sin tocar la duración', () => {
    const { calls, press } = setup();
    press({ key: 'ArrowRight', altKey: true });
    press({ key: 'ArrowLeft', altKey: true });
    expect(calls.onMove.mock.calls).toEqual([[30], [-30]]);
    expect(calls.onResize).not.toHaveBeenCalled();
  });

  it('sin Alt no hace nada, y un Alt + flecha en un botón interno no mueve el borrador', () => {
    const { calls, press } = setup();
    press({ key: 'ArrowRight' });
    press({ key: 'ArrowDown', shiftKey: true });
    press({ key: 'ArrowRight', altKey: true }, container.querySelector('button')!);
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(calls.onChangeResource).not.toHaveBeenCalled();
    expect(calls.onResize).not.toHaveBeenCalled();
  });
});
