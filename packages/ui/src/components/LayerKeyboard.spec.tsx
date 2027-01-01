/** @jest-environment jsdom */
import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { pressKey } from '../lib/keyboard-testing';
import { DatePicker } from './DatePicker';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from './Dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './DropdownMenu';
import { OperationalSidePeek } from './OperationalSidePeek';
import { Select } from './Select';

/**
 * Teclado de las listas y los calendarios dentro de capas modales (ola 6b1, B2a). Causa raíz en el
 * código compartido: el `Select` enfocaba una opción antes de que su lista existiera, los
 * desplegables en portal quedaban fuera del contenedor que vigila la trampa de Tab de la capa, y el
 * foco inicial caía en el `<select>` nativo oculto del `Select`.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let frames: Map<number, FrameRequestCallback>;

const runFrames = () =>
  act(() => {
    const pending = Array.from(frames.values());
    frames.clear();
    pending.forEach((callback) => callback(0));
  });

beforeEach(() => {
  frames = new Map();
  let frameId = 0;
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => void frames.delete(id));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.restoreAllMocks();
});

const ONE = [{ value: 'a', label: 'Única' }];
const THREE = [
  { value: 'a', label: 'Uno' },
  { value: 'b', label: 'Dos' },
  { value: 'c', label: 'Tres' },
];

function TechnicianSelect({
  options,
  onPick,
  initial = '',
}: {
  options: Array<{ value: string; label: string }>;
  onPick?: (value: string) => void;
  initial?: string;
}) {
  const [value, setValue] = useState(initial);
  return (
    <Select
      label="Técnico"
      value={value}
      placeholder="Elige uno"
      options={options}
      onChange={(event) => {
        setValue(event.target.value);
        onPick?.(event.target.value);
      }}
    />
  );
}

type Layer = 'Dialog' | 'OperationalSidePeek';

function inLayer(layer: Layer, children: ReactNode, onClose: () => void = () => undefined) {
  return (
    <>
      <button type="button">Fuera</button>
      {layerOf(layer, children, onClose)}
    </>
  );
}

function layerOf(layer: Layer, children: ReactNode, onClose: () => void) {
  return layer === 'Dialog' ? (
    <Dialog defaultOpen>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Despacho</DialogTitle>
        </DialogHeader>
        <DialogBody>{children}</DialogBody>
      </DialogContent>
    </Dialog>
  ) : (
    <OperationalSidePeek open onOpenChange={onClose} title="Despacho">
      {children}
    </OperationalSidePeek>
  );
}

const render = (node: ReactNode) => act(() => root.render(node));
const trigger = (name: string) =>
  document.querySelector<HTMLButtonElement>(`button[role="combobox"][aria-labelledby$="-label"]`) ??
  (() => {
    throw new Error(`Sin disparador ${name}`);
  })();
const options = () => Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
const layerOpen = () => document.querySelector('[aria-modal="true"]') !== null;
const labelOf = (el: Element | null) => el?.textContent?.trim();

describe.each<Layer>(['Dialog', 'OperationalSidePeek'])('%s: teclado del Select', (layer) => {
  it('con una sola opción habilitada, ↓ abre y el foco entra en la opción', () => {
    render(inLayer(layer, <TechnicianSelect options={ONE} />));
    runFrames();
    const select = trigger('Técnico');
    act(() => select.focus());

    pressKey('ArrowDown');

    expect(options()).toHaveLength(1);
    expect(document.activeElement).toBe(options()[0]);
  });

  it('con varias opciones, ↓ abre en la primera y la siguiente ↓ baja una sola', () => {
    render(inLayer(layer, <TechnicianSelect options={THREE} />));
    runFrames();
    act(() => trigger('Técnico').focus());

    pressKey('ArrowDown');
    expect(labelOf(document.activeElement)).toBe('Uno');

    pressKey('ArrowDown');
    expect(labelOf(document.activeElement)).toBe('Dos');
  });

  it('Enter elige, cierra la lista y devuelve el foco al disparador', () => {
    const onPick = jest.fn();
    render(inLayer(layer, <TechnicianSelect options={THREE} onPick={onPick} />));
    runFrames();
    act(() => trigger('Técnico').focus());

    pressKey('ArrowDown');
    pressKey('ArrowDown');
    pressKey('Enter');

    expect(onPick).toHaveBeenCalledWith('b');
    expect(options()).toHaveLength(0);
    expect(document.activeElement).toBe(trigger('Técnico'));
    expect(layerOpen()).toBe(true);
  });

  it('Escape cierra la lista, devuelve el foco y no cierra la capa', () => {
    render(inLayer(layer, <TechnicianSelect options={THREE} />));
    runFrames();
    act(() => trigger('Técnico').focus());

    pressKey('ArrowDown');
    pressKey('Escape');

    expect(options()).toHaveLength(0);
    expect(document.activeElement).toBe(trigger('Técnico'));
    expect(layerOpen()).toBe(true);
  });

  it('Tab desde una opción cierra la lista y sigue al control posterior, no al primero de la capa', () => {
    render(
      inLayer(
        layer,
        <>
          <TechnicianSelect options={THREE} />
          <button type="button">Después</button>
        </>,
      ),
    );
    runFrames();
    act(() => trigger('Técnico').focus());

    pressKey('ArrowDown');
    pressKey('Tab');

    expect(options()).toHaveLength(0);
    expect(labelOf(document.activeElement)).toBe('Después');
    expect(layerOpen()).toBe(true);
  });

  it('Tab desde la lista del último control no saca el foco de la capa', () => {
    render(inLayer(layer, <TechnicianSelect options={THREE} />));
    runFrames();
    act(() => trigger('Técnico').focus());

    pressKey('ArrowDown');
    pressKey('Tab');

    expect(options()).toHaveLength(0);
    expect(document.activeElement?.closest('[aria-modal="true"]')).not.toBeNull();
    expect(labelOf(document.activeElement)).not.toBe('Fuera');
  });

  it('la lista se monta dentro de la capa, para que su trampa de Tab la vea', () => {
    render(inLayer(layer, <TechnicianSelect options={THREE} />));
    runFrames();
    act(() => trigger('Técnico').focus());
    pressKey('ArrowDown');

    expect(
      document.querySelector('[role="listbox"]')?.closest('[aria-modal="true"]'),
    ).not.toBeNull();
  });
});

describe.each<Layer>(['Dialog', 'OperationalSidePeek'])('%s: teclado del DatePicker', (layer) => {
  // «Hoy» fijo en otro mes y en un día distinto de 15: el calendario debe abrir en el mes del valor
  // (enero 2026), no en el actual; antes pasaba solo cuando hoy era día 15.
  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date(2026, 5, 20),
      doNotFake: [
        'nextTick',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'setImmediate',
        'clearImmediate',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'performance',
        'hrtime',
      ],
    });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const openCalendar = () => {
    render(
      inLayer(
        layer,
        <DatePicker id="fecha" label="Fecha" value={new Date(2026, 0, 15)} onChange={() => {}} />,
      ),
    );
    runFrames();
    const field = document.querySelector<HTMLButtonElement>('#fecha') as HTMLButtonElement;
    act(() => field.focus());
    act(() => field.click());
    runFrames();
    return field;
  };

  it('al abrir, el foco cae en el día elegido y no en «Ir al mes anterior»', () => {
    openCalendar();

    expect(document.activeElement?.closest('[role="grid"]')).not.toBeNull();
    expect(labelOf(document.activeElement)).toBe('15');
    expect(document.querySelector('[role="grid"]')?.getAttribute('aria-label')).toMatch(
      /enero 2026/i,
    );
  });

  it('las flechas mueven el día y la semana', () => {
    openCalendar();

    pressKey('ArrowRight');
    expect(labelOf(document.activeElement)).toBe('16');
    pressKey('ArrowDown');
    expect(labelOf(document.activeElement)).toBe('23');
    pressKey('ArrowLeft');
    expect(labelOf(document.activeElement)).toBe('22');
    pressKey('ArrowUp');
    expect(labelOf(document.activeElement)).toBe('15');
  });

  it('Tab desde el calendario no devuelve el foco al primer control de la capa', () => {
    openCalendar();
    const previous = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Ir al mes anterior"]',
    ) as HTMLButtonElement;
    act(() => previous.focus());

    pressKey('Tab');

    expect(document.activeElement?.closest('[data-radix-popper-content-wrapper]')).not.toBeNull();
    expect(document.querySelector('[role="grid"]')).not.toBeNull();
  });

  it('Escape cierra el calendario, devuelve el foco al campo y no cierra la capa', async () => {
    const field = openCalendar();

    pressKey('Escape');
    // Radix devuelve el foco en un `setTimeout(0)` al desmontar el calendario.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(document.querySelector('[role="grid"]')).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(layerOpen()).toBe(true);
  });
});

describe.each<Layer>(['Dialog', 'OperationalSidePeek'])('%s: teclado del menú', (layer) => {
  it('Escape cierra solo el menú y devuelve el foco a su botón', () => {
    // El panel es controlado: si recibiera el Escape, pediría cerrarse.
    const onClose = jest.fn();
    render(
      inLayer(
        layer,
        <DropdownMenu>
          <DropdownMenuTrigger>Más acciones</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Anular</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>,
        onClose,
      ),
    );
    runFrames();
    const button = document.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
    act(() => button.focus());
    pressKey('ArrowDown');
    runFrames();
    expect(labelOf(document.activeElement)).toBe('Anular');

    pressKey('Escape');

    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(onClose).not.toHaveBeenCalled();
    expect(layerOpen()).toBe(true);
  });
});

describe('Dialog: foco inicial', () => {
  it('con un Select como primer campo, el foco entra en su disparador y no cae en body', () => {
    render(
      inLayer(
        'Dialog',
        <>
          <TechnicianSelect options={THREE} />
          <input aria-label="Notas" />
        </>,
      ),
    );
    runFrames();

    expect(document.activeElement).toBe(trigger('Técnico'));
  });
});
