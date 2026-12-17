/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { DraftEventBlock, DRAFT_STEP_MINUTES, type DraftEventBlockProps } from './DraftEventBlock';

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

const callbacks = () => ({
  onMove: jest.fn<DraftEventBlockProps['onMove']>(),
  onChangeResource: jest.fn<DraftEventBlockProps['onChangeResource']>(),
  onResize: jest.fn<DraftEventBlockProps['onResize']>(),
});

const renderDraft = (props: Partial<DraftEventBlockProps> = {}) => {
  const spies = callbacks();
  act(() =>
    root.render(
      <DraftEventBlock
        title="Nueva visita"
        time={{ start: '09:00', end: '10:00' }}
        {...spies}
        {...props}
      />,
    ),
  );
  return spies;
};
const group = () => container.querySelector<HTMLElement>('[role="group"]')!;
const press = (key: string, init: KeyboardEventInit = {}, target: HTMLElement = group()) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
};

describe('DraftEventBlock: nombre y semántica (§3.19, §3.41.14)', () => {
  it('es un grupo con un solo tab stop, nombre «{título}, {inicio} a {fin}» y ayuda nativa igual', () => {
    renderDraft();
    expect(group().getAttribute('tabindex')).toBe('0');
    expect(group().getAttribute('aria-label')).toBe('Nueva visita, 09:00 a 10:00');
    expect(group().getAttribute('title')).toBe('Nueva visita, 09:00 a 10:00');
    expect(group().dataset['est']).toBe('draft');
  });

  it('anuncia sus seis atajos con `aria-keyshortcuts`', () => {
    renderDraft();
    expect(group().getAttribute('aria-keyshortcuts')?.split(' ')).toEqual([
      'Alt+ArrowLeft',
      'Alt+ArrowRight',
      'Alt+ArrowUp',
      'Alt+ArrowDown',
      'Alt+Shift+ArrowLeft',
      'Alt+Shift+ArrowRight',
    ]);
  });

  it('muestra la hora y el título sin depender del lector, y se actualiza al cambiar el horario', () => {
    renderDraft();
    expect(group().textContent).toContain('09:00–10:00');
    expect(group().textContent).toContain('Nueva visita');
    renderDraft({ time: { start: '09:30', end: '10:30' } });
    expect(group().textContent).toContain('09:30–10:30');
    expect(group().getAttribute('aria-label')).toBe('Nueva visita, 09:30 a 10:30');
  });

  it('con un arrastre en curso no pone ayuda nativa (taparía el borrador), pero conserva el nombre', () => {
    renderDraft({ dragging: true });
    expect(group().hasAttribute('title')).toBe(false);
    expect(group().getAttribute('aria-label')).toBe('Nueva visita, 09:00 a 10:00');
  });

  it('pinta el contenido adicional y las acciones, y reenvía referencia, clase y atributos', () => {
    const ref = React.createRef<HTMLDivElement>();
    renderDraft({
      ref,
      className: 'h-full',
      children: <span>Falta el técnico</span>,
      actions: <button type="button">Quitar borrador</button>,
      'data-testid': 'borrador',
    } as Partial<DraftEventBlockProps>);
    expect(ref.current).toBe(group());
    expect(group().textContent).toContain('Falta el técnico');
    expect(group().querySelector('button')?.textContent).toBe('Quitar borrador');
    expect(group().getAttribute('data-testid')).toBe('borrador');
    expect(group().className).toContain('h-full');
  });
});

describe('DraftEventBlock: teclado (§3.19 «Rejilla y teclado», v2.41)', () => {
  it(`Alt + ← → lo mueve ${DRAFT_STEP_MINUTES} minutos`, () => {
    const { onMove, onChangeResource, onResize } = renderDraft();
    const left = press('ArrowLeft', { altKey: true });
    expect(left.defaultPrevented).toBe(true);
    expect(onMove).toHaveBeenLastCalledWith(-30);
    press('ArrowRight', { altKey: true });
    expect(onMove).toHaveBeenLastCalledWith(30);
    expect(onMove).toHaveBeenCalledTimes(2);
    expect(onChangeResource).not.toHaveBeenCalled();
    expect(onResize).not.toHaveBeenCalled();
  });

  it('Alt + ↑ ↓ cambia de técnico: −1 el anterior, 1 el siguiente', () => {
    const { onMove, onChangeResource } = renderDraft();
    expect(press('ArrowUp', { altKey: true }).defaultPrevented).toBe(true);
    expect(onChangeResource).toHaveBeenLastCalledWith(-1);
    press('ArrowDown', { altKey: true });
    expect(onChangeResource).toHaveBeenLastCalledWith(1);
    expect(onMove).not.toHaveBeenCalled();
  });

  it('Alt + Mayús + ← → cambia la duración en pasos de 30 minutos', () => {
    const { onMove, onResize } = renderDraft();
    expect(press('ArrowLeft', { altKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    expect(onResize).toHaveBeenLastCalledWith(-30);
    press('ArrowRight', { altKey: true, shiftKey: true });
    expect(onResize).toHaveBeenLastCalledWith(30);
    expect(onMove).not.toHaveBeenCalled();
  });

  it('Alt + Mayús + ↑ ↓ sigue cambiando de técnico: la duración solo se estira con ← → (§3.41.14)', () => {
    const { onChangeResource, onResize } = renderDraft();
    press('ArrowDown', { altKey: true, shiftKey: true });
    expect(onChangeResource).toHaveBeenLastCalledWith(1);
    expect(onResize).not.toHaveBeenCalled();
  });

  it('un límite devuelto por la acción se anuncia de inmediato; un cambio limpio no dice nada', () => {
    const onAnnounce = jest.fn();
    const spies = renderDraft({ onAnnounce });
    spies.onMove.mockReturnValueOnce('No se puede mover antes de las 07:00');
    spies.onResize.mockReturnValueOnce('La duración mínima es de 30 minutos');
    spies.onChangeResource.mockReturnValueOnce('Ya es el primer técnico de la lista');
    press('ArrowLeft', { altKey: true });
    expect(onAnnounce).toHaveBeenLastCalledWith('No se puede mover antes de las 07:00');
    press('ArrowLeft', { altKey: true, shiftKey: true });
    expect(onAnnounce).toHaveBeenLastCalledWith('La duración mínima es de 30 minutos');
    press('ArrowUp', { altKey: true });
    expect(onAnnounce).toHaveBeenLastCalledWith('Ya es el primer técnico de la lista');
    expect(onAnnounce).toHaveBeenCalledTimes(3);
    press('ArrowRight', { altKey: true });
    expect(onAnnounce).toHaveBeenCalledTimes(3);
  });

  it('un límite sin `onAnnounce` no rompe', () => {
    const spies = renderDraft();
    spies.onMove.mockReturnValueOnce('No se puede mover antes de las 07:00');
    expect(() => press('ArrowLeft', { altKey: true })).not.toThrow();
  });

  it('sin Alt las flechas no se interceptan (son de la rejilla)', () => {
    const { onMove, onChangeResource, onResize } = renderDraft();
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
      expect(press(key).defaultPrevented).toBe(false);
      expect(press(key, { shiftKey: true }).defaultPrevented).toBe(false);
    }
    expect(onMove).not.toHaveBeenCalled();
    expect(onChangeResource).not.toHaveBeenCalled();
    expect(onResize).not.toHaveBeenCalled();
  });

  it('Alt con otra tecla no se interpreta', () => {
    const { onMove, onChangeResource, onResize } = renderDraft();
    expect(press('Enter', { altKey: true }).defaultPrevented).toBe(false);
    expect(press('Home', { altKey: true }).defaultPrevented).toBe(false);
    expect(onMove).not.toHaveBeenCalled();
    expect(onChangeResource).not.toHaveBeenCalled();
    expect(onResize).not.toHaveBeenCalled();
  });

  it('Alt + flecha dentro de un botón interno no mueve el borrador', () => {
    const { onMove } = renderDraft({ actions: <button type="button">Quitar borrador</button> });
    const inner = group().querySelector<HTMLElement>('button')!;
    expect(press('ArrowLeft', { altKey: true }, inner).defaultPrevented).toBe(false);
    expect(onMove).not.toHaveBeenCalled();
  });
});

describe('DraftEventBlock: asas de arrastre (§3.41.14 CA 5)', () => {
  const handles = () => [...group().querySelectorAll<HTMLElement>('[data-edge]')];
  const pointerDown = (el: HTMLElement) =>
    act(() => {
      el.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });

  it('lleva dos asas, una por borde, decorativas y fuera de Tab', () => {
    renderDraft();
    expect(handles().map((h) => h.dataset['edge'])).toEqual(['start', 'end']);
    for (const handle of handles()) {
      expect(handle.getAttribute('aria-hidden')).toBe('true');
      expect(handle.getAttribute('tabindex')).toBe('-1');
    }
  });

  it('pulsar un asa avisa de cuál borde se arrastra', () => {
    const onHandlePointerDown = jest.fn();
    renderDraft({ onHandlePointerDown });
    pointerDown(handles()[0]!);
    expect(onHandlePointerDown).toHaveBeenLastCalledWith('start', expect.any(Object));
    pointerDown(handles()[1]!);
    expect(onHandlePointerDown).toHaveBeenLastCalledWith('end', expect.any(Object));
    expect(onHandlePointerDown).toHaveBeenCalledTimes(2);
  });

  it('sin `onHandlePointerDown` pulsar el asa no falla', () => {
    renderDraft();
    expect(() => pointerDown(handles()[1]!)).not.toThrow();
  });

  it('Día estira el borde derecho y Semana el inferior', () => {
    renderDraft();
    expect(handles()[1]?.className).toContain('cursor-ew-resize');
    renderDraft({ orientation: 'vertical' });
    expect(handles()[1]?.className).toContain('cursor-ns-resize');
  });
});

describe('DraftEventBlock: fantasma de una visita guardada (v2.49, Reagendar visitas)', () => {
  it('se distingue del borrador de visita nueva: borde discontinuo de foco, sin asas ni lápiz de borrador', () => {
    renderDraft({ variant: 'ghost', handles: false });
    expect(group().dataset['est']).toBe('ghost');
    expect(group().className).toContain('border-2');
    expect(group().className).toContain('border-dashed');
    expect(group().className).toContain('border-focus');
    expect(group().querySelectorAll('[data-edge]')).toHaveLength(0);
    // ds-owner: sin choque lleva el icono de «Reagendada» (repetir), no el lápiz del borrador.
    expect(group().querySelector('svg.lucide-repeat-2, svg.lucide-repeat2')).not.toBeNull();
    expect(group().querySelector('svg.lucide-pencil')).toBeNull();
  });

  it('con choque conocido usa el borde de error y un icono de alerta, no solo color', () => {
    renderDraft({ variant: 'ghost', conflict: true, handles: false });
    expect(group().dataset['conflict']).toBe('true');
    expect(group().className).toContain('border-error-600');
    expect(group().className).toContain('dark:border-error-400');
    expect(
      group().querySelector('svg.lucide-triangle-alert, svg.lucide-alert-triangle'),
    ).not.toBeNull();
  });

  it('el borrador de visita nueva no cambia: sigue con asas y sin borde de foco', () => {
    renderDraft();
    expect(group().dataset['est']).toBe('draft');
    expect(group().className).not.toContain('border-focus');
    expect(group().querySelectorAll('[data-edge]')).toHaveLength(2);
  });

  it('en `layout="week"` Alt + ↑ ↓ mueven la hora y Alt + ← → cambian de día; con Mayús, ↑ ↓ cambian la duración', () => {
    const spies = renderDraft({ layout: 'week' });
    press('ArrowDown', { altKey: true });
    expect(spies.onMove).toHaveBeenLastCalledWith(DRAFT_STEP_MINUTES);
    press('ArrowUp', { altKey: true });
    expect(spies.onMove).toHaveBeenLastCalledWith(-DRAFT_STEP_MINUTES);
    press('ArrowRight', { altKey: true });
    expect(spies.onChangeResource).toHaveBeenLastCalledWith(1);
    press('ArrowLeft', { altKey: true });
    expect(spies.onChangeResource).toHaveBeenLastCalledWith(-1);
    press('ArrowDown', { altKey: true, shiftKey: true });
    expect(spies.onResize).toHaveBeenLastCalledWith(DRAFT_STEP_MINUTES);
    expect(spies.onMove).toHaveBeenCalledTimes(2);
  });
});
