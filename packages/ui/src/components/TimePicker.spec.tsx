/** @jest-environment jsdom */
import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { pressKey } from '../lib/keyboard-testing';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from './Dialog';
import { OperationalSidePeek } from './OperationalSidePeek';
import { TimePicker, type TimePickerProps } from './TimePicker';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// `jest-axe` llega por el `public-hoist-pattern[]=jest-*` de `.npmrc`; `@iwana/ui` no lo declara ni
// tiene sus tipos, por eso el `require` tipado a mano (se comprueba `violations`, sin el matcher).
type AxeResults = { violations: { id: string; nodes: unknown[] }[] };
const { axe: runAxe } = require('jest-axe') as { axe: (node: Element) => Promise<AxeResults> };
// Dentro de `act`: Popper recalcula su posición mientras axe espera y, fuera de `act`, avisa.
const axe = async (node: Element) => {
  let results!: AxeResults;
  await act(async () => {
    results = await runAxe(node);
  });
  return results;
};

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
  jest.restoreAllMocks();
});

const render = (node: ReactNode) => act(() => root.render(node));
const trigger = () => document.querySelector<HTMLButtonElement>('#hora')!;
const listbox = () => document.querySelector<HTMLElement>('[role="listbox"]');
const options = () => Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
const texts = () => options().map((option) => option.textContent);
const focused = () => document.activeElement?.textContent;
const layerOpen = () => document.querySelector('[aria-modal="true"]') !== null;
const settle = () =>
  act(async () => {
    // Radix devuelve el foco al disparador en un `setTimeout(0)`.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

function Picker(props: Partial<TimePickerProps>) {
  const [value, setValue] = useState(props.value ?? '');
  return (
    <TimePicker
      id="hora"
      aria-label="Hora de inicio"
      {...props}
      value={value}
      onValueChange={(next) => {
        setValue(next);
        props.onValueChange?.(next);
      }}
    />
  );
}

function open() {
  act(() => trigger().focus());
  act(() => trigger().click());
}

describe('TimePicker', () => {
  it('CA 1: una sola lista con una opción cada step entre min y max, y max siempre elegible', () => {
    render(<Picker step={15} min="06:00" max="07:00" />);
    open();

    expect(document.querySelectorAll('[role="listbox"]')).toHaveLength(1);
    expect(texts()).toEqual(['06:00', '06:15', '06:30', '06:45', '07:00']);
  });

  it('el step de Ajustes (5) da 12 opciones por hora', () => {
    render(<Picker step={5} min="08:00" max="08:55" />);
    open();

    expect(options()).toHaveLength(12);
  });

  it('CA 4: con max 23:59 la lista termina en 23:45 y 23:59 y se puede elegir 23:59', () => {
    const onValueChange = jest.fn();
    render(<Picker onValueChange={onValueChange} />);
    open();

    expect(texts().slice(-2)).toEqual(['23:45', '23:59']);
    act(() => options().at(-1)!.click());

    expect(onValueChange).toHaveBeenCalledWith('23:59');
    expect(trigger().textContent).toBe('23:59');
  });

  it('CA 4: un valor fuera de paso (09:07) aparece marcado y se conserva hasta elegir otro', () => {
    const onValueChange = jest.fn();
    render(<Picker value="09:07" onValueChange={onValueChange} />);
    open();

    expect(texts()).toContain('09:07');
    const marked = options().find((option) => option.getAttribute('aria-selected') === 'true');
    expect(marked?.textContent).toBe('09:07');
    expect(onValueChange).not.toHaveBeenCalled();
    expect(trigger().textContent).toBe('09:07');
  });

  it('el foco entra en la opción elegida al abrir', () => {
    render(<Picker value="10:30" />);
    open();

    expect(focused()).toBe('10:30');
  });

  it('CA 2: ↓ en el disparador abre la lista', () => {
    render(<Picker />);
    act(() => trigger().focus());

    pressKey('ArrowDown');

    expect(listbox()).not.toBeNull();
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
  });

  it('CA 2: ↑ ↓ Inicio Fin y Re Pág Av Pág mueven la opción (8 por salto)', () => {
    render(<Picker value="10:00" />);
    open();

    pressKey('ArrowDown');
    expect(focused()).toBe('10:15');
    pressKey('ArrowUp');
    pressKey('ArrowUp');
    expect(focused()).toBe('09:45');
    pressKey('PageDown');
    expect(focused()).toBe('11:45');
    pressKey('PageUp');
    expect(focused()).toBe('09:45');
    pressKey('End');
    expect(focused()).toBe('23:59');
    pressKey('Home');
    expect(focused()).toBe('00:00');
  });

  it('Enter elige la opción enfocada, cierra y devuelve el foco al disparador', () => {
    const onValueChange = jest.fn();
    render(<Picker value="10:00" onValueChange={onValueChange} />);
    open();

    pressKey('ArrowDown');
    pressKey('Enter');

    expect(onValueChange).toHaveBeenCalledWith('10:15');
    expect(listbox()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('CA 3: Escape cierra sin cambiar el valor y devuelve el foco al disparador', async () => {
    const onValueChange = jest.fn();
    render(<Picker value="10:00" onValueChange={onValueChange} />);
    open();

    pressKey('Escape');
    await settle();

    expect(listbox()).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('Tab cierra la lista sin elegir y deja el foco en el disparador', () => {
    const onValueChange = jest.fn();
    render(<Picker value="10:00" onValueChange={onValueChange} />);
    open();

    pressKey('Tab');

    expect(listbox()).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('pulsar una opción la elige', () => {
    const onValueChange = jest.fn();
    render(<Picker onValueChange={onValueChange} step={30} />);
    open();

    act(() => options()[3]!.click());

    expect(onValueChange).toHaveBeenCalledWith('01:30');
    expect(listbox()).toBeNull();
  });

  it('CA 5 y 6: hora en mono con tabular-nums y opción de 44 px con puntero grueso', () => {
    render(<Picker value="10:00" />);
    open();

    expect(trigger().querySelector('span')?.className).toContain('font-mono');
    expect(trigger().querySelector('span')?.className).toContain('tabular-nums');
    const option = options()[0]!;
    expect(option.className).toContain('h-8');
    expect(option.className).toContain('pointer-coarse:h-11');
    expect(option.className).toContain('tabular-nums');
  });

  it('el selector compacto no pasa de 200 px: lista de 176 px más el borde y el relleno del popover', () => {
    render(<Picker value="10:00" />);
    open();

    expect(listbox()?.className).toContain('max-h-44');
    const popover = listbox()!.parentElement!;
    expect(popover.className).toContain('w-36');
    expect(popover.className).toContain('p-1');
  });

  // ADR-075: el popover pinta sobre los modales que lo contienen.
  it('el popover usa la capa popover, por encima de la del modal', () => {
    render(<Picker value="10:00" />);
    open();

    const popover = listbox()!.parentElement!;
    expect(popover.className).toContain('z-(--z-popover)');
    expect(popover.className).not.toContain('z-(--z-modal)');
  });

  it('la opción elegida usa primary-100 / primary-800/50 en semibold', () => {
    render(<Picker value="10:00" />);
    open();

    const selected = options().find((option) => option.textContent === '10:00')!;
    expect(selected.className).toContain('bg-iwana-primary-100');
    expect(selected.className).toContain('dark:bg-iwana-primary-800/50');
    expect(selected.className).toContain('font-semibold');
  });

  it('CA 7: invalid pone aria-invalid y el borde de error', () => {
    render(<Picker invalid />);

    expect(trigger().getAttribute('aria-invalid')).toBe('true');
    expect(trigger().className).toContain('border-error-600');
  });

  it('ARIA: combobox con aria-haspopup, aria-expanded y aria-controls hacia la lista', () => {
    render(<Picker aria-describedby="ayuda" />);
    expect(trigger().getAttribute('role')).toBe('combobox');
    expect(trigger().getAttribute('aria-haspopup')).toBe('listbox');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(trigger().getAttribute('aria-describedby')).toBe('ayuda');
    expect(trigger().getAttribute('aria-label')).toBe('Hora de inicio');

    open();

    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(trigger().getAttribute('aria-controls')).toBe(listbox()?.id);
  });

  it('sin valor muestra el marcador; con compact, el corto «--:--» y sin reloj', () => {
    render(<Picker />);
    expect(trigger().textContent).toBe('Selecciona una hora');
    expect(trigger().querySelectorAll('svg')).toHaveLength(2);

    render(<Picker compact />);
    expect(trigger().textContent).toBe('--:--');
    expect(trigger().querySelectorAll('svg')).toHaveLength(1);
  });

  // Repone lo que medía `TimeFieldSelect.spec`: disparador compacto de 5,5 rem x 32 px, con el valor centrado.
  it('el disparador compacto mide 5,5 rem de ancho y 32 px de alto, con el valor centrado', () => {
    render(<Picker compact value="10:00" />);

    expect(trigger().className).toContain('w-22');
    expect(trigger().className).toContain('h-8');
    expect(trigger().className).toContain('justify-center');
    expect(trigger().className).not.toContain('w-full');

    // El disparador normal conserva su alto de campo y no fija el ancho.
    render(<Picker value="10:00" />);
    expect(trigger().className).toContain('h-10');
    expect(trigger().className).not.toContain('w-22');
  });

  it('pasa data-testid al disparador', () => {
    render(<Picker data-testid="bh-open-monday" />);

    expect(trigger().getAttribute('data-testid')).toBe('bh-open-monday');
  });

  it('disabled y readOnly no abren la lista', () => {
    render(<Picker value="10:00" disabled />);
    act(() => trigger().click());
    expect(listbox()).toBeNull();
    expect(trigger().disabled).toBe(true);

    render(<Picker value="10:00" readOnly />);
    act(() => trigger().focus());
    act(() => trigger().click());
    pressKey('ArrowDown');
    expect(listbox()).toBeNull();
    expect(trigger().textContent).toBe('10:00');
  });
});

describe('TimePicker: accesibilidad (axe)', () => {
  it('no presenta violaciones con la lista cerrada', async () => {
    render(<Picker value="07:15" />);

    const results = await axe(container);

    expect(results.violations).toEqual([]);
  });

  it('no presenta violaciones con la lista abierta (disparador y lista)', async () => {
    render(<Picker value="07:15" />);
    open();
    expect(listbox()).not.toBeNull();
    expect(options().length).toBeGreaterThan(1);

    // La lista vive en un portal: se audita su superficie y el disparador por separado (la regla
    // de página `region` no aplica a un fragmento). `aria-dialog-name` se separa en su propio caso.
    const surface = listbox()!.parentElement!;
    const found = (await axe(surface)).violations.filter(({ id }) => id !== 'aria-dialog-name');
    expect(found).toEqual([]);
    expect((await axe(container)).violations).toEqual([]);
  });

  it('la superficie de la lista tiene nombre accesible (aria-dialog-name)', async () => {
    render(<Picker value="07:15" />);
    open();

    const surface = listbox()!.parentElement!;
    expect((await axe(surface)).violations.map(({ id }) => id)).not.toContain('aria-dialog-name');
  });
});

describe.each(['Dialog', 'OperationalSidePeek'] as const)('%s: teclado del TimePicker', (layer) => {
  const mount = () => {
    const field = <Picker value="10:00" />;
    render(
      <>
        <button type="button">Fuera</button>
        {layer === 'Dialog' ? (
          <Dialog defaultOpen>
            <DialogContent size="md">
              <DialogHeader>
                <DialogTitle>Visita</DialogTitle>
              </DialogHeader>
              <DialogBody>{field}</DialogBody>
            </DialogContent>
          </Dialog>
        ) : (
          <OperationalSidePeek open onOpenChange={() => undefined} title="Visita">
            {field}
          </OperationalSidePeek>
        )}
      </>,
    );
    open();
  };

  it('↓ abre, las flechas mueven y el foco no sale de la lista', () => {
    mount();

    pressKey('ArrowDown');
    expect(focused()).toBe('10:15');
    expect(listbox()?.closest('[aria-modal="true"]')).not.toBeNull();
    expect(document.activeElement?.closest('[role="listbox"]')).not.toBeNull();
  });

  it('Escape cierra la lista, devuelve el foco al disparador y no cierra la capa', async () => {
    mount();

    pressKey('Escape');
    await settle();

    expect(listbox()).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(layerOpen()).toBe(true);
  });

  it('Tab cierra la lista y el foco no escapa de la capa', () => {
    mount();

    pressKey('Tab');

    expect(listbox()).toBeNull();
    expect(document.activeElement?.closest('[aria-modal="true"]')).not.toBeNull();
    expect(document.activeElement).not.toBe(
      Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Fuera'),
    );
  });
});
