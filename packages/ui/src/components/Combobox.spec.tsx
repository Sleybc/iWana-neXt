/** @jest-environment jsdom */
import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { pressKey, typeText } from '../lib/keyboard-testing';
import { listboxSurfaceClassName } from '../lib/listbox';
import {
  Combobox,
  ComboboxMulti,
  type ComboboxMultiProps,
  type ComboboxProps,
  type ComboboxResult,
} from './Combobox';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from './Dialog';
import { FormField } from './FormField';
import { OperationalSidePeek } from './OperationalSidePeek';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Supplier {
  id: string;
  name: string;
}

const ITEMS: Supplier[] = [
  { id: '1', name: 'Alfa' },
  { id: '2', name: 'Beta' },
  { id: '3', name: 'Gamma' },
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  jest.useFakeTimers();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.useRealTimers();
});

const render = (node: ReactNode) => act(() => root.render(node));
const input = () => document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
const listbox = () => document.querySelector<HTMLElement>('[role="listbox"]');
/** La caja flotante en cualquier fase: `listbox` con opciones y panel de mensaje sin ellas. */
const surface = () =>
  document.querySelector<HTMLElement>('[role="listbox"], [role="group"][aria-label="Resultados"]');
const options = () => Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
const flush = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
const focusField = () => act(() => input().focus());

function search(result: ComboboxResult<Supplier> | Error = { items: ITEMS }) {
  return jest.fn(async (_query: string, _signal: AbortSignal) => {
    if (result instanceof Error) throw result;
    return result;
  });
}

const base = {
  getKey: (item: Supplier) => item.id,
  getLabel: (item: Supplier) => item.name,
};

function Single(
  props: Partial<ComboboxProps<Supplier>> & Pick<ComboboxProps<Supplier>, 'onSearch'>,
) {
  const [value, setValue] = useState<Supplier | null>(props.value ?? null);
  return (
    <Combobox<Supplier>
      {...base}
      label="Proveedor"
      {...props}
      value={value}
      onValueChange={(next) => {
        setValue(next);
        props.onValueChange?.(next);
      }}
    />
  );
}

function Multi(
  props: Partial<ComboboxMultiProps<Supplier>> & Pick<ComboboxMultiProps<Supplier>, 'onSearch'>,
) {
  const [value, setValue] = useState<Supplier[]>(props.value ?? []);
  return (
    <ComboboxMulti<Supplier>
      {...base}
      label="Proveedores"
      {...props}
      value={value}
      onValueChange={(next) => {
        setValue(next);
        props.onValueChange?.(next);
      }}
    />
  );
}

/** Escribe y deja pasar el debounce y la respuesta. */
async function typeAndSettle(text: string, ms = 300) {
  focusField();
  typeText(input(), text);
  await flush(ms);
}

describe('Combobox: búsqueda (§3.41.1, CA 1, 2 y 6)', () => {
  it('CA 1: «abc» escrito sin pausa lanza una sola búsqueda tras debounceMs', async () => {
    const onSearch = search();
    render(<Single onSearch={onSearch} />);
    focusField();

    typeText(input(), 'a');
    typeText(input(), 'ab');
    typeText(input(), 'abc');
    await flush(299);
    expect(onSearch).not.toHaveBeenCalled();
    await flush(1);

    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenCalledWith('abc', expect.any(AbortSignal));
  });

  it('CA 1: una consulta nueva cancela la anterior con AbortSignal', async () => {
    const signals: AbortSignal[] = [];
    const onSearch = jest.fn((_query: string, signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<ComboboxResult<Supplier>>(() => undefined);
    });
    render(<Single onSearch={onSearch} />);

    await typeAndSettle('al');
    await typeAndSettle('alf');

    expect(onSearch).toHaveBeenCalledTimes(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
  });

  it('CA 1: sin debounce, la consulta nueva también cancela la anterior', async () => {
    const signals: AbortSignal[] = [];
    const onSearch = jest.fn((_query: string, signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<ComboboxResult<Supplier>>(() => undefined);
    });
    render(<Single onSearch={onSearch} debounceMs={0} />);
    focusField();

    typeText(input(), 'al');
    await flush(0);
    typeText(input(), 'alf');
    await flush(0);

    expect(onSearch).toHaveBeenCalledTimes(2);
    expect(signals[0]?.aborted).toBe(true);
  });

  it('CA 2: bajo minChars no consulta y muestra la pista del mínimo', async () => {
    const onSearch = search();
    render(<Single onSearch={onSearch} />);

    await typeAndSettle('a', 600);

    expect(onSearch).not.toHaveBeenCalled();
    expect(surface()?.textContent).toContain('Escribe al menos 2 caracteres');
  });

  it('minChars y debounceMs se pueden cambiar (defectos 2 y 300)', async () => {
    const onSearch = search();
    render(<Single onSearch={onSearch} minChars={1} debounceMs={0} />);
    focusField();

    typeText(input(), 'a');
    await flush(0);

    expect(onSearch).toHaveBeenCalledWith('a', expect.any(AbortSignal));
  });

  it('muestra filas de carga (aria-busy) mientras espera, nunca solo un spinner', async () => {
    const onSearch = jest.fn(() => new Promise<ComboboxResult<Supplier>>(() => undefined));
    render(<Single onSearch={onSearch} />);

    await typeAndSettle('al');

    expect(surface()?.getAttribute('aria-busy')).toBe('true');
    expect(surface()?.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(0);
  });

  it('sin coincidencias muestra «Sin resultados»', async () => {
    render(<Single onSearch={search({ items: [] })} />);

    await typeAndSettle('zz');

    expect(surface()?.textContent).toContain('Sin resultados');
  });

  it('con hasMore, la banda «Afina la búsqueda» no sustituye la lista', async () => {
    render(<Single onSearch={search({ items: ITEMS.slice(0, 2), hasMore: true })} />);

    await typeAndSettle('al');

    expect(options()).toHaveLength(2);
    expect(surface()?.textContent).toContain('Mostrando los 2 más relevantes. Afina la búsqueda.');
  });

  it('CA 6: un error deja el campo editable y ofrece «Reintentar»', async () => {
    const onSearch = jest
      .fn<(query: string, signal: AbortSignal) => Promise<ComboboxResult<Supplier>>>()
      .mockRejectedValueOnce(new Error('red'))
      .mockResolvedValue({ items: ITEMS });
    render(<Single onSearch={onSearch} />);

    await typeAndSettle('al');

    expect(surface()?.textContent).toContain('No fue posible buscar.');
    expect(input().disabled).toBe(false);
    expect(input().readOnly).toBe(false);
    expect(document.activeElement).toBe(input());
    const retry = Array.from(surface()!.querySelectorAll('button')).find(
      (button) => button.textContent === 'Reintentar',
    )!;
    await act(async () => retry.click());
    await flush(0);

    expect(onSearch).toHaveBeenCalledTimes(2);
    expect(onSearch).toHaveBeenLastCalledWith('al', expect.any(AbortSignal));
    expect(options()).toHaveLength(3);
  });

  it('CA 6: si el reintento también falla, el foco pasa a «Reintentar»', async () => {
    render(<Single onSearch={search(new Error('red'))} />);

    await typeAndSettle('al');
    const retry = () =>
      Array.from(surface()!.querySelectorAll('button')).find(
        (button) => button.textContent === 'Reintentar',
      )!;
    expect(document.activeElement).toBe(input());
    await act(async () => retry().click());
    await flush(0);

    expect(document.activeElement).toBe(retry());
  });
});

describe('Combobox: teclado y ARIA (§3.41.1, CA 3, 4 y 5)', () => {
  it('CA 3: ↓ mueve la opción activa y el foco real no sale del input', async () => {
    render(<Single onSearch={search()} />);
    await typeAndSettle('al');

    expect(input().getAttribute('role')).toBe('combobox');
    expect(input().getAttribute('aria-expanded')).toBe('true');
    expect(input().getAttribute('aria-autocomplete')).toBe('list');
    expect(input().getAttribute('aria-controls')).toBe(listbox()?.id);
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[0]?.id);

    pressKey('ArrowDown');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[1]?.id);
    pressKey('End');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[2]?.id);
    pressKey('Home');
    pressKey('ArrowUp');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[2]?.id);
    expect(document.activeElement).toBe(input());
  });

  it('CA 3: ↓ con la lista cerrada la abre', async () => {
    render(<Single onSearch={search()} minChars={0} debounceMs={0} />);
    await flush(0);
    focusField();
    pressKey('Escape');
    expect(surface()).toBeNull();

    pressKey('ArrowDown');

    expect(listbox()).not.toBeNull();
  });

  it('Enter elige la opción activa, cierra y deja el foco en el campo', async () => {
    const onValueChange = jest.fn();
    render(<Single onSearch={search()} onValueChange={onValueChange} />);
    await typeAndSettle('al');

    pressKey('ArrowDown');
    pressKey('Enter');

    expect(onValueChange).toHaveBeenCalledWith(ITEMS[1]);
    expect(surface()).toBeNull();
    expect(input().value).toBe('Beta');
    expect(document.activeElement).toBe(input());
  });

  it('CA 4: Escape cierra sin llamar a onValueChange', async () => {
    const onValueChange = jest.fn();
    render(<Single onSearch={search()} value={ITEMS[0]!} onValueChange={onValueChange} />);
    focusField();
    typeText(input(), 'be');
    onValueChange.mockClear();
    await flush(300);

    pressKey('Escape');

    expect(surface()).toBeNull();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('CA 4: Tab cierra sin elegir', async () => {
    const onValueChange = jest.fn();
    render(<Single onSearch={search()} onValueChange={onValueChange} />);
    await typeAndSettle('al');

    pressKey('Tab');

    expect(surface()).toBeNull();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('con la lista cerrada, Escape no se cancela: sigue hacia la capa que contiene al campo', async () => {
    render(<Single onSearch={search()} />);
    focusField();
    pressKey('Escape');

    const canceled = pressKey('Escape');

    expect(canceled).toBe(false);
  });

  it('CA 5: el recuento se anuncia una vez por búsqueda en una sola región viva', async () => {
    render(<Single onSearch={search()} />);
    await typeAndSettle('al');

    const live = document.querySelectorAll('[aria-live="polite"]');
    expect(live).toHaveLength(1);
    expect(live[0]?.textContent).toBe('3 resultados');
    expect(input().getAttribute('aria-describedby')).toContain(live[0]!.id);
  });

  it('el anuncio usa labels.count y la lista, labels.listbox', async () => {
    render(
      <Single
        onSearch={search()}
        labels={{
          count: ({ items }) => `${items.length} proveedores`,
          listbox: 'Resultados de proveedores',
        }}
      />,
    );
    await typeAndSettle('al');

    expect(document.querySelector('[aria-live]')?.textContent).toBe('3 proveedores');
    expect(listbox()?.getAttribute('aria-label')).toBe('Resultados de proveedores');
  });

  it('pulsar una opción la elige sin quitarle el foco al campo', async () => {
    const onValueChange = jest.fn();
    render(<Single onSearch={search()} onValueChange={onValueChange} />);
    await typeAndSettle('al');

    const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => void options()[2]!.dispatchEvent(mouseDown));
    expect(mouseDown.defaultPrevented).toBe(true);
    // Pulsar dentro de la lista (en su portal) no cuenta como pulsar fuera.
    expect(listbox()).not.toBeNull();
    act(() => options()[2]!.click());

    expect(onValueChange).toHaveBeenCalledWith(ITEMS[2]);
    expect(document.activeElement).toBe(input());
  });

  it('pulsar fuera cierra la lista', async () => {
    render(<Single onSearch={search()} />);
    await typeAndSettle('al');

    act(() => void document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));

    expect(surface()).toBeNull();
  });

  it('renderOption pinta el contenido de la opción', async () => {
    render(
      <Single
        onSearch={search()}
        renderOption={({ item, selected }) => (
          <span>
            {item.name}
            <em>{selected ? ' (elegido)' : ' · NIT'}</em>
          </span>
        )}
      />,
    );
    await typeAndSettle('al');

    expect(options()[0]?.textContent).toBe('Alfa · NIT');
  });
});

describe('Combobox: estados y campo (§3.41.1, CA 7 y 8)', () => {
  it('muestra el texto de la selección y «Limpiar selección» la quita', async () => {
    const onValueChange = jest.fn();
    render(<Single onSearch={search()} value={ITEMS[0]!} onValueChange={onValueChange} />);

    expect(input().value).toBe('Alfa');
    const clear = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Limpiar selección"]',
    )!;
    act(() => clear.click());

    expect(onValueChange).toHaveBeenCalledWith(null);
    expect(input().value).toBe('');
  });

  it('CA 7: con invalid, aria-invalid y el borde de error de §3.2', () => {
    render(<Single onSearch={search()} invalid />);

    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(input().className).toContain('border-error-600');
  });

  it('el FormField le pone id, aria-describedby y aria-invalid', () => {
    render(
      <FormField label="Proveedor" error="Elige un proveedor">
        <Combobox<Supplier>
          {...base}
          value={null}
          onValueChange={() => undefined}
          onSearch={search()}
        />
      </FormField>,
    );

    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(input().getAttribute('aria-describedby')).toContain('-error');
    expect(document.querySelector('label')?.getAttribute('for')).toBe(input().id);
  });

  it('disabled no abre la lista ni consulta', async () => {
    const onSearch = search();
    render(<Single onSearch={onSearch} disabled />);

    await typeAndSettle('al', 600);

    expect(input().disabled).toBe(true);
    expect(surface()).toBeNull();
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('readOnly muestra el valor sin abrir la lista ni ofrecer limpiar', async () => {
    const onSearch = search();
    render(<Single onSearch={onSearch} value={ITEMS[1]!} readOnly />);
    focusField();
    pressKey('ArrowDown');
    await flush(600);

    expect(input().readOnly).toBe(true);
    expect(input().value).toBe('Beta');
    expect(surface()).toBeNull();
    expect(onSearch).not.toHaveBeenCalled();
    expect(document.querySelector('button[aria-label="Limpiar selección"]')).toBeNull();
  });

  it('CA 8: la lista no pasa del viewport (390 px) aunque el campo sea más ancho', async () => {
    window.innerWidth = 390;
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 8,
      y: 100,
      left: 8,
      top: 100,
      right: 608,
      bottom: 140,
      width: 600,
      height: 40,
      toJSON: () => ({}),
    });
    render(<Single onSearch={search()} />);
    await typeAndSettle('al');

    const style = listbox()!.style;
    expect(parseFloat(style.width)).toBeLessThanOrEqual(390 - 16);
    expect(parseFloat(style.left) + parseFloat(style.width)).toBeLessThanOrEqual(390);
  });

  // ADR-075: la lista pinta sobre los modales (`--z-modal`) que la contienen; con `--z-modal` pasaba todo.
  it('la lista usa la capa popover, por encima de la del modal', async () => {
    render(<Single onSearch={search()} />);
    await typeAndSettle('al');

    expect(listbox()!.getAttribute('style')).toContain('z-index: var(--z-popover)');
    expect(listbox()!.getAttribute('style')).not.toContain('--z-modal');
  });

  it('minChars 0 precarga al montar y conserva la lista al enfocar con una selección', async () => {
    const onSearch = search();
    render(<Single onSearch={onSearch} minChars={0} value={ITEMS[0]!} />);
    await flush(0);
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenCalledWith('', expect.any(AbortSignal));

    focusField();
    await flush(600);

    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(options()).toHaveLength(3);
  });

  it('dentro de un Dialog, la lista va en la capa y la trampa de Tab la ve', async () => {
    render(
      <Dialog defaultOpen>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Despacho</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Single onSearch={search()} />
          </DialogBody>
        </DialogContent>
      </Dialog>,
    );
    await typeAndSettle('al');

    expect(listbox()?.closest('[aria-modal="true"]')).not.toBeNull();
  });
});

describe('ComboboxMulti', () => {
  it('elegir añade, cierra la lista y vacía el campo; escribir la reabre (CA-PICK-16)', async () => {
    const onValueChange = jest.fn();
    render(<Multi onSearch={search()} onValueChange={onValueChange} />);
    await typeAndSettle('al');
    expect(listbox()?.getAttribute('aria-multiselectable')).toBe('true');

    act(() => options()[0]!.click());

    expect(onValueChange).toHaveBeenCalledWith([ITEMS[0]]);
    expect(surface()).toBeNull();
    expect(input().value).toBe('');
    expect(document.querySelector('button[aria-label="Quitar Alfa"]')).not.toBeNull();

    typeText(input(), 'be');
    await flush(300);
    expect(options().length).toBeGreaterThan(0);
  });

  it('elegir uno ya elegido lo quita', async () => {
    const onValueChange = jest.fn();
    render(<Multi onSearch={search()} value={[ITEMS[0]!]} onValueChange={onValueChange} />);
    await typeAndSettle('al');

    expect(options()[0]?.getAttribute('aria-selected')).toBe('true');
    act(() => options()[0]!.click());

    expect(onValueChange).toHaveBeenCalledWith([]);
  });

  it('enfocar el campo vacío no abre la lista ni consulta', async () => {
    const onSearch = search();
    render(<Multi onSearch={onSearch} />);
    focusField();
    await flush(600);

    expect(surface()).toBeNull();
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('Backspace con el campo vacío quita el último elemento', () => {
    const onValueChange = jest.fn();
    render(
      <Multi onSearch={search()} value={[ITEMS[0]!, ITEMS[1]!]} onValueChange={onValueChange} />,
    );
    focusField();

    pressKey('Backspace');

    expect(onValueChange).toHaveBeenCalledWith([ITEMS[0]]);
  });

  it('backspaceRemovesLast={false} no quita nada', () => {
    const onValueChange = jest.fn();
    render(
      <Multi
        onSearch={search()}
        value={[ITEMS[0]!]}
        onValueChange={onValueChange}
        backspaceRemovesLast={false}
      />,
    );
    focusField();

    pressKey('Backspace');

    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('«Quitar {nombre}» quita ese elemento', () => {
    const onValueChange = jest.fn();
    render(
      <Multi onSearch={search()} value={[ITEMS[0]!, ITEMS[1]!]} onValueChange={onValueChange} />,
    );

    act(() =>
      document.querySelector<HTMLButtonElement>('button[aria-label="Quitar Alfa"]')!.click(),
    );

    expect(onValueChange).toHaveBeenCalledWith([ITEMS[1]]);
  });

  it('disabled y readOnly no ofrecen quitar', () => {
    render(<Multi onSearch={search()} value={[ITEMS[0]!]} readOnly />);

    expect(document.querySelector('button[aria-label="Quitar Alfa"]')).toBeNull();
    expect(input().readOnly).toBe(true);
  });

  it('Escape cierra la lista sin cambiar la selección', async () => {
    const onValueChange = jest.fn();
    render(<Multi onSearch={search()} onValueChange={onValueChange} />);
    await typeAndSettle('al');

    pressKey('Escape');

    expect(surface()).toBeNull();
    expect(onValueChange).not.toHaveBeenCalled();
  });
});

describe('Combobox: «vacío» solo tras buscar ese texto (§5, S2 y S4)', () => {
  const NOTHING: ComboboxResult<Supplier> = { items: [] };
  const busy = () => surface()?.getAttribute('aria-busy') === 'true';
  const announced = () => document.querySelector('[aria-live="polite"]')?.textContent;

  async function type(text: string) {
    await act(async () => {
      typeText(input(), text);
    });
  }

  it.each([
    ['simple', Single],
    ['múltiple', Multi],
  ])('%s: carga durante la espera y «Sin resultados» solo al terminar', async (_, Field) => {
    const onSearch = search(NOTHING);
    render(<Field onSearch={onSearch} />);
    await focusField();
    await type('zz');

    await flush(100);
    expect(onSearch).not.toHaveBeenCalled();
    expect(busy()).toBe(true);
    expect(surface()?.textContent).not.toContain('Sin resultados');
    expect(announced()).toBe('');

    await flush(200);
    expect(busy()).toBe(false);
    expect(surface()?.textContent).toContain('Sin resultados');
    expect(announced()).toBe('0 resultados');
  });

  it('de un vacío a otro texto vuelve a cargar, sin anunciar en cada tecla', async () => {
    render(<Single onSearch={search(NOTHING)} />);
    await focusField();
    await type('zz');
    await flush(300);
    await type('zzz');

    expect(busy()).toBe(true);
    expect(surface()?.textContent).not.toContain('Sin resultados');
    expect(announced()).toBe('0 resultados');

    await flush(300);
    expect(surface()?.textContent).toContain('Sin resultados');
  });

  it('múltiple: cerrar durante la espera y reabrir busca y termina', async () => {
    const onSearch = search(NOTHING);
    render(<Multi onSearch={onSearch} />);
    await focusField();
    await type('zz');
    await flush(100);
    await act(async () => {
      pressKey('Escape');
    });
    await flush(1000);
    expect(surface()).toBeNull();
    expect(onSearch).not.toHaveBeenCalled();

    await act(async () => {
      pressKey('ArrowDown');
    });
    expect(busy()).toBe(true);
    await flush(300);
    expect(surface()?.textContent).toContain('Sin resultados');
  });

  it('simple: cerrar durante la espera y reabrir vuelve al umbral, sin quedar cargando', async () => {
    const onSearch = search(NOTHING);
    render(<Single onSearch={onSearch} />);
    await focusField();
    await type('zz');
    await act(async () => {
      pressKey('Escape');
    });
    await flush(1000);
    await act(async () => {
      pressKey('ArrowDown');
    });

    expect(busy()).toBe(false);
    expect(surface()?.textContent).toContain('Escribe al menos 2 caracteres');
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('bajar del umbral y volver a escribir lo mismo carga, no muestra el vacío anterior', async () => {
    render(<Single onSearch={search(NOTHING)} />);
    await focusField();
    await type('zz');
    await flush(300);
    await type('z');
    expect(surface()?.textContent).toContain('Escribe al menos 2 caracteres');
    await type('zz');

    expect(busy()).toBe(true);
  });

  it('un espacio tras un error lo conserva; otro texto carga de nuevo', async () => {
    render(<Single onSearch={search(new Error('sin red'))} />);
    await focusField();
    await type('zz');
    await flush(300);
    await type('zz ');
    await flush(1000);
    expect(busy()).toBe(false);
    expect(surface()?.textContent).toContain('No fue posible buscar.');

    await type('zza');
    expect(busy()).toBe(true);
    await flush(300);
    expect(surface()?.textContent).toContain('No fue posible buscar.');
  });
});

describe('Combobox: opciones de un texto anterior (§5, S3)', () => {
  const single = (onValueChange: () => void, onSearch = search()) => (
    <Single onSearch={onSearch} onValueChange={onValueChange} />
  );
  const multi = (onValueChange: () => void, onSearch = search()) => (
    <Multi onSearch={onSearch} onValueChange={onValueChange} />
  );

  async function type(text: string) {
    await act(async () => {
      typeText(input(), text);
    });
  }
  async function enter() {
    let prevented = false;
    await act(async () => {
      prevented = pressKey('Enter');
    });
    return prevented;
  }
  const click = () => act(async () => options()[0]!.click());
  const disabledOptions = () => options().filter((o) => o.getAttribute('aria-disabled') === 'true');
  const activeDescendant = () => input().getAttribute('aria-activedescendant');

  async function answeredThenTypedMore(node: ReactNode) {
    render(node);
    await focusField();
    await type('al');
    await flush(300);
    await type('alf');
    await flush(100);
  }

  it.each([
    ['simple', single],
    ['múltiple', multi],
  ])('%s: durante la espera se ven pero ni Enter ni clic eligen', async (_, field) => {
    const onValueChange = jest.fn();
    await answeredThenTypedMore(field(onValueChange));

    expect(options()).toHaveLength(3);
    expect(disabledOptions()).toHaveLength(3);
    expect(activeDescendant()).toBeNull();
    // Enter se consume: tampoco envía el formulario que contenga al campo.
    expect(await enter()).toBe(true);
    await click();
    expect(onValueChange).not.toHaveBeenCalled();
    expect(listbox()).not.toBeNull();
    expect(document.activeElement).toBe(input());

    // La pulsación no se guarda: al llegar la respuesta no se aplica sola.
    await flush(200);
    expect(onValueChange).not.toHaveBeenCalled();
    expect(disabledOptions()).toHaveLength(0);
    expect(activeDescendant()).not.toBeNull();
    await enter();
    expect(onValueChange).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['simple', single],
    ['múltiple', multi],
  ])('%s: con la respuesta del texto, el clic elige', async (_, field) => {
    const onValueChange = jest.fn();
    await answeredThenTypedMore(field(onValueChange));
    await flush(200);
    await click();

    expect(onValueChange).toHaveBeenCalledTimes(1);
  });

  it('un espacio de más no cambia el texto buscado: se sigue pudiendo elegir', async () => {
    const onValueChange = jest.fn();
    render(single(onValueChange));
    await focusField();
    await type('al');
    await flush(300);
    await type('al ');

    expect(disabledOptions()).toHaveLength(0);
    await click();
    expect(onValueChange).toHaveBeenCalledTimes(1);
  });

  it('múltiple: quitar lo ya elegido sigue funcionando durante la espera', async () => {
    const onValueChange = jest.fn();
    render(<Multi onSearch={search()} value={[ITEMS[2]!]} onValueChange={onValueChange} />);
    await focusField();
    await type('al');
    await flush(100);
    await act(async () => {
      document.querySelector<HTMLButtonElement>('button[aria-label="Quitar Gamma"]')!.click();
    });

    expect(onValueChange).toHaveBeenCalledWith([]);
  });
});

describe('Combobox: Enter mientras se espera la respuesta a lo escrito', () => {
  async function type(text: string) {
    await act(async () => {
      typeText(input(), text);
    });
  }
  async function consumed() {
    let prevented = false;
    await act(async () => {
      prevented = pressKey('Enter');
    });
    return prevented;
  }
  const never = () =>
    jest.fn((_query: string, _signal: AbortSignal) => new Promise<never>(() => undefined));
  it.each([
    [
      'simple',
      (onValueChange: () => void, onSearch: ReturnType<typeof never>) => (
        <Single onSearch={onSearch} onValueChange={onValueChange} />
      ),
    ],
    [
      'múltiple',
      (onValueChange: () => void, onSearch: ReturnType<typeof never>) => (
        <Multi onSearch={onSearch} onValueChange={onValueChange} />
      ),
    ],
  ])('%s: se consume en la espera previa y con la petición en curso', async (_, field) => {
    const onSearch = never();
    const onValueChange = jest.fn();
    render(field(onValueChange, onSearch));
    await focusField();
    await type('al');

    await flush(100);
    expect(onSearch).not.toHaveBeenCalled();
    expect(await consumed()).toBe(true);

    await flush(200);
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(await consumed()).toBe(true);
    expect(surface()).not.toBeNull();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it.each([
    ['simple', Single],
    ['múltiple', Multi],
  ])('%s: sigue su camino bajo el umbral, en «vacío» y cerrada', async (_, Field) => {
    render(<Field onSearch={search({ items: [] })} />);
    await focusField();
    await type('a');
    expect(await consumed()).toBe(false);

    await type('al');
    await flush(300);
    expect(await consumed()).toBe(false);

    await act(async () => {
      pressKey('Escape');
    });
    expect(surface()).toBeNull();
    expect(await consumed()).toBe(false);
  });

  it.each([
    ['simple', Single],
    ['múltiple', Multi],
  ])('%s: con error sigue su camino', async (_, Field) => {
    render(<Field onSearch={search(new Error('sin red'))} />);
    await focusField();
    await type('al');
    await flush(300);

    expect(await consumed()).toBe(false);
  });

  it('con opciones locales y mientras carga la precarga sin texto, sigue su camino', async () => {
    render(<Single onSearch={never()} minChars={0} />);
    await focusField();

    expect(surface()?.getAttribute('aria-busy')).toBe('true');
    expect(await consumed()).toBe(false);
  });
});

// --- Superficie por fase (§3.41.1 v2.70, CA 11 a 14) --------------------------------------------

const liveRegion = () => document.querySelector<HTMLElement>('[aria-live]')!;
const never = () =>
  jest.fn((_query: string, _signal: AbortSignal) => new Promise<never>(() => undefined));
const FIELDS: Array<[string, typeof Single | typeof Multi]> = [
  ['simple', Single],
  ['múltiple', Multi],
];

async function write(text: string, ms = 300) {
  await act(async () => {
    typeText(input(), text);
  });
  await flush(ms);
}
async function press(key: string) {
  await act(async () => {
    pressKey(key);
  });
}

type SearchFn = NonNullable<ComboboxProps<Supplier>['onSearch']>;
const PHASES: Array<[string, string, () => SearchFn, string]> = [
  ['threshold', 'a', () => search(), 'Escribe al menos 2 caracteres'],
  ['loading', 'al', never, 'Buscando…'],
  ['results', 'al', () => search(), '3 resultados'],
  ['empty', 'al', () => search({ items: [] }), '0 resultados'],
  ['error', 'al', () => search(new Error('red')), 'No fue posible buscar.'],
];

describe.each(FIELDS)('%s: superficie por fase (§3.41.1, CA 11 a 14)', (_, Field) => {
  it.each(PHASES)(
    '%s: rol, ARIA del campo y región viva',
    async (phase, text, makeSearch, said) => {
      render(<Field onSearch={makeSearch()} />);
      const region = liveRegion();
      await focusField();
      await write(text);

      const isList = phase === 'results';
      expect(surface()?.getAttribute('role')).toBe(isList ? 'listbox' : 'group');
      expect(surface()?.tagName).toBe(isList ? 'UL' : 'DIV');
      expect(surface()?.getAttribute('aria-busy')).toBe(phase === 'loading' ? 'true' : null);
      expect(listbox() !== null).toBe(isList);
      expect(input().getAttribute('aria-expanded')).toBe(String(isList));
      expect(input().getAttribute('aria-controls')).toBe(isList ? surface()!.id : null);
      expect(input().hasAttribute('aria-activedescendant')).toBe(isList);
      expect(liveRegion()).toBe(region);
      expect(region.textContent).toBe(said);
      // La misma caja anclada en todas las fases, y pulsar en ella no cuenta como pulsar fuera.
      expect(surface()!.className).toBe(listboxSurfaceClassName);
      expect(surface()!.style.position).toBe('fixed');
      act(() => void surface()!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
      expect(surface()).not.toBeNull();
      if (!isList) {
        expect(surface()!.id).toBe('');
        expect(
          surface()!.querySelector('[aria-live], [role="status"], [role="alert"], li'),
        ).toBeNull();
      }
    },
  );

  it.each(PHASES.filter(([phase]) => phase !== 'results'))(
    '%s: Escape cierra la superficie sin cerrar el diálogo; la segunda sí lo cierra (CA 14)',
    async (_phase, text, makeSearch) => {
      render(
        <Dialog defaultOpen>
          <DialogContent size="md">
            <DialogHeader>
              <DialogTitle>Despacho</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <Field onSearch={makeSearch()} />
            </DialogBody>
          </DialogContent>
        </Dialog>,
      );
      await focusField();
      await write(text);
      expect(surface()).not.toBeNull();

      await press('Escape');
      expect(surface()).toBeNull();
      expect(liveRegion().textContent).toBe('');
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();

      await press('Escape');
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    },
  );

  it('Escape desde «Reintentar» cierra y vuelve al campo', async () => {
    render(<Field onSearch={search(new Error('red'))} />);
    await focusField();
    await write('al');
    act(() => surface()!.querySelector('button')!.focus());

    await press('Escape');

    expect(surface()).toBeNull();
    expect(document.activeElement).toBe(input());
  });

  it('bajo el mínimo no cambia con cada tecla y al reabrir vuelve a anunciar', async () => {
    render(<Field onSearch={search()} minChars={3} />);
    await focusField();
    await write('a', 0);
    const said = liveRegion().firstChild;
    expect(said?.textContent).toBe('Escribe al menos 3 caracteres');

    await write('ab', 0);
    expect(liveRegion().firstChild).toBe(said);

    await press('Escape');
    expect(liveRegion().textContent).toBe('');
    await press('ArrowDown');
    expect(liveRegion().textContent).toBe('Escribe al menos 3 caracteres');
  });

  it('en la espera previa, tras cerrar o tras un error la región queda vacía', async () => {
    const onSearch = jest
      .fn<(query: string, signal: AbortSignal) => Promise<ComboboxResult<Supplier>>>()
      .mockResolvedValueOnce({ items: [] })
      .mockRejectedValueOnce(new Error('red'));
    render(<Field onSearch={onSearch} />);
    await focusField();
    await write('al');
    await write('alf', 100);
    expect(liveRegion().textContent).toBe('0 resultados');
    await press('Escape');
    await press('ArrowDown');
    // El simple sin selección vacía el texto al cerrar; el múltiple lo conserva.
    await write('alf', 0);
    expect(liveRegion().textContent).toBe('');

    await flush(300);
    expect(liveRegion().textContent).toBe('No fue posible buscar.');
    await write('alfa', 100);
    expect(liveRegion().textContent).toBe('');
  });
});

describe('Combobox: región viva cerrada y con la precarga (§3.41.1, CA 13)', () => {
  it('cerrada queda vacía con la precarga en curso; al abrir, cargando', async () => {
    render(<Single onSearch={never()} minChars={0} />);
    await flush(0);
    expect(liveRegion().textContent).toBe('');

    await focusField();
    expect(liveRegion().textContent).toBe('Buscando…');
  });

  it.each([
    ['disabled', { disabled: true }],
    ['readOnly', { readOnly: true }],
  ])('%s queda vacía aunque la precarga responda', async (_, state) => {
    render(<Single onSearch={search()} minChars={0} {...state} />);
    await flush(0);
    await focusField();
    await press('ArrowDown');

    expect(liveRegion().textContent).toBe('');
  });

  it('valor puesto desde fuera y sin ninguna búsqueda: al enfocar no anuncia recuento', async () => {
    const onSearch = search();
    render(<Single onSearch={onSearch} value={ITEMS[0]!} />);
    await focusField();
    await flush(600);

    expect(onSearch).not.toHaveBeenCalled();
    expect(liveRegion().textContent).toBe('');
  });

  it('con la precarga vacía sí anuncia el 0', async () => {
    render(<Single onSearch={search({ items: [] })} minChars={0} value={ITEMS[0]!} />);
    await flush(0);
    await focusField();

    expect(liveRegion().textContent).toBe('0 resultados');
  });

  it('tras elegir y volver a enfocar anuncia el recuento de las opciones cargadas', async () => {
    render(<Single onSearch={search()} />);
    await focusField();
    await write('al');
    await press('Enter');
    // `queueMicrotask` va con los temporizadores falsos: sin avanzarlos, el foco no reabre.
    await flush(0);
    await act(async () => input().blur());
    await focusField();

    expect(liveRegion().textContent).toBe('3 resultados');
  });

  it('al abrir con opciones ya cargadas anuncia el recuento y elegir la vacía', async () => {
    render(<Single onSearch={search()} minChars={0} />);
    await flush(0);
    expect(liveRegion().textContent).toBe('');

    await focusField();
    expect(liveRegion().textContent).toBe('3 resultados');
    await press('Enter');
    expect(liveRegion().textContent).toBe('');
  });
});

// --- Foco y «Reintentar» (§3.41.1 v2.71, CA 15 a 19) --------------------------------------------

/** Cajón abierto de verdad: si Escape lo cerrara, desaparecería. */
function Drawer({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <OperationalSidePeek open={open} onOpenChange={setOpen} title="Despacho">
      {children}
    </OperationalSidePeek>
  );
}

describe.each(FIELDS)('%s: foco y «Reintentar» (§3.41.1 v2.71)', (_, Field) => {
  // `queueMicrotask` real, como en el navegador: corre antes de que React vuelva a pintar.
  beforeEach(() => {
    jest.useRealTimers();
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  });

  const button = (name: string) =>
    Array.from(document.querySelectorAll('button')).find((node) => node.textContent === name)!;
  const retry = () => button('Reintentar');
  const focused = () => document.activeElement;
  async function tab(shiftKey = false) {
    await act(async () => {
      pressKey('Tab', { shiftKey });
    });
  }
  /** Activar un botón: la persona lo enfoca y el navegador emite `click` (también con Enter y Espacio). */
  async function activate(node: HTMLButtonElement) {
    await act(async () => node.focus());
    await act(async () => node.click());
  }

  function deferred() {
    const pending: Array<{
      resolve: (result: ComboboxResult<Supplier>) => void;
      reject: (error: Error) => void;
    }> = [];
    const onSearch = jest.fn(
      (_query: string, _signal: AbortSignal) =>
        new Promise<ComboboxResult<Supplier>>((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
    );
    return {
      onSearch,
      fail: () => act(async () => pending.at(-1)!.reject(new Error('red'))),
      answer: () => act(async () => pending.at(-1)!.resolve({ items: ITEMS })),
    };
  }

  const PLACES: Array<[string, (node: ReactNode) => ReactNode]> = [
    ['suelto', (node) => node],
    [
      'en un diálogo',
      (node) => (
        <Dialog defaultOpen>
          <DialogContent size="md">
            <DialogBody>{node}</DialogBody>
          </DialogContent>
        </Dialog>
      ),
    ],
    ['en un cajón', (node) => <Drawer>{node}</Drawer>],
  ];

  describe.each(PLACES)('%s', (place, wrap) => {
    /** Monta y deja que la capa ponga su foco inicial antes de actuar. */
    async function mount(node: ReactNode) {
      render(wrap(node));
      await flush(100);
    }

    async function failedSearch(onSearch: SearchFn) {
      await mount(
        <>
          <button type="button">Antes</button>
          <Field onSearch={onSearch} />
          <button type="button">Después</button>
        </>,
      );
      await focusField();
      await write('al');
      expect(surface()?.textContent).toContain('No fue posible buscar.');
    }

    it('CA 15: activar «Reintentar» lleva el foco al campo y deja la superficie abierta', async () => {
      const server = deferred();
      await mount(<Field onSearch={server.onSearch} />);
      await focusField();
      await write('al');
      await server.fail();
      expect(focused()).toBe(input());
      await act(async () => retry().focus());
      expect(pressKey('Enter')).toBe(false);
      expect(pressKey(' ')).toBe(false);

      await activate(retry());

      expect(focused()).toBe(input());
      expect(surface()?.getAttribute('aria-busy')).toBe('true');
      expect(server.onSearch).toHaveBeenCalledTimes(2);

      await server.answer();
      expect(focused()).toBe(input());
      expect(options()).toHaveLength(3);
    });

    it('CA 16: si falla el reintento, el foco pasa a «Reintentar» y Escape no cierra la capa', async () => {
      await failedSearch(search(new Error('red')));
      expect(focused()).toBe(input());

      await activate(retry());
      expect(focused()).toBe(retry());

      await activate(retry());
      expect(focused()).toBe(retry());

      await press('Escape');
      expect(surface()).toBeNull();
      expect(focused()).toBe(input());
      expect(document.querySelector('[role="dialog"]') !== null).toBe(place !== 'suelto');
    });

    it('CA 17: Tab entra a «Reintentar», Mayús+Tab vuelve y desde el campo va al anterior', async () => {
      const onSearch = search(new Error('red'));
      await failedSearch(onSearch);

      await tab();
      expect(focused()).toBe(retry());
      expect(surface()).not.toBeNull();

      await tab(true);
      expect(focused()).toBe(input());
      expect(surface()).not.toBeNull();
      await flush(600);
      expect(onSearch).toHaveBeenCalledTimes(1);

      await tab(true);
      expect(surface()).toBeNull();
      expect(focused()).toBe(button('Antes'));
    });

    it('CA 18: Tab desde «Reintentar» cierra y sigue al control posterior sin reabrir', async () => {
      await failedSearch(search(new Error('red')));
      await tab();

      await tab();

      expect(surface()).toBeNull();
      expect(focused()).toBe(button('Después'));
    });

    it('con el campo como único control, Mayús+Tab cierra y el foco no se pierde (trampa de foco)', async () => {
      await mount(<Field onSearch={search(new Error('red'))} />);
      await focusField();
      await write('al');

      await tab(true);

      expect(surface()).toBeNull();
      expect(focused()).not.toBe(document.body);
    });

    it('CA 19: Escape desde «Reintentar» cierra solo la superficie, sin reabrir', async () => {
      await failedSearch(search(new Error('red')));
      await tab();

      await press('Escape');

      expect(surface()).toBeNull();
      expect(focused()).toBe(input());
      expect(document.querySelector('[role="dialog"]') !== null).toBe(place !== 'suelto');

      // La segunda pulsación ya sigue su camino y cierra la capa.
      await press('Escape');
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    });
  });

  it('si la persona movió el foco durante el reintento, no se le quita', async () => {
    const server = deferred();
    render(
      <>
        <Field onSearch={server.onSearch} />
        <button type="button">Después</button>
      </>,
    );
    await focusField();
    await write('al');
    await server.fail();
    await activate(retry());
    await act(async () => button('Después').focus());

    await server.fail();

    expect(retry()).toBeDefined();
    expect(focused()).toBe(button('Después'));
  });

  it('si la persona cambió el texto durante el reintento, el foco sigue en el campo', async () => {
    const server = deferred();
    render(<Field onSearch={server.onSearch} />);
    await focusField();
    await write('al');
    await server.fail();
    await activate(retry());

    await write('alf', 0);
    await server.fail();
    expect(focused()).toBe(input());

    await flush(300);
    await server.fail();
    expect(focused()).toBe(input());
  });

  it('un texto nuevo que falla tras un reintento fallido no mueve el foco', async () => {
    render(<Field onSearch={search(new Error('red'))} />);
    await focusField();
    await write('al');
    await activate(retry());
    await act(async () => input().focus());

    await write('alf');

    expect(surface()?.textContent).toContain('No fue posible buscar.');
    expect(focused()).toBe(input());
  });
});

describe('Combobox: reintento de la precarga con selección (§3.41.1 v2.71, CA 16 y 18)', () => {
  beforeEach(() => {
    jest.useRealTimers();
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  });

  it('falla y enfoca «Reintentar»; Tab cierra y deja el foco en «Limpiar selección»', async () => {
    render(<Single onSearch={search(new Error('red'))} minChars={0} value={ITEMS[0]!} />);
    await flush(0);
    await focusField();
    const retry = () => surface()!.querySelector('button')!;

    await act(async () => retry().focus());
    await act(async () => retry().click());
    expect(document.activeElement).toBe(retry());

    await act(async () => {
      pressKey('Tab');
    });
    expect(surface()).toBeNull();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Limpiar selección');
  });
});
