/** @jest-environment jsdom */
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ListToolbar, type ListToolbarProps } from './ListToolbar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const render = (props: ListToolbarProps) => act(() => root.render(<ListToolbar {...props} />));
const input = () => container.querySelector<HTMLInputElement>('input[type="search"]')!;
const type = (value: string) =>
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
const button = (text: string) =>
  Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    b.textContent?.includes(text),
  )!;
const settle = () => act(() => void jest.advanceTimersByTime(20));

const sortOptions = [
  { value: 'recent', label: 'Más recientes primero' },
  { value: 'name', label: 'Nombre, A a Z' },
  { value: 'balance', label: 'Saldo, mayor a menor' },
];

describe('ListToolbar · buscador', () => {
  it('al desmontar antes del debounce no emite: si es una navegación, el `replace` tardío la revertiría', () => {
    const onSearchChange = jest.fn();
    render({ search: { value: '', onSearchChange, label: 'Buscar' } });

    type('fibra');
    act(() => void jest.advanceTimersByTime(100));
    act(() => root.unmount());
    act(() => void jest.advanceTimersByTime(500));

    expect(onSearchChange).not.toHaveBeenCalled();
    root = createRoot(container);
  });

  it('al perder el foco antes del debounce confirma el valor al instante y una sola vez', () => {
    const onSearchChange = jest.fn();
    render({ search: { value: '', onSearchChange, label: 'Buscar' } });

    act(() => input().focus());
    type('fibra');
    act(() => void jest.advanceTimersByTime(100));
    expect(onSearchChange).not.toHaveBeenCalled();

    act(() => input().blur());
    expect(onSearchChange).toHaveBeenCalledTimes(1);
    expect(onSearchChange).toHaveBeenCalledWith('fibra');

    act(() => void jest.advanceTimersByTime(500));
    act(() => root.unmount());
    expect(onSearchChange).toHaveBeenCalledTimes(1);
    root = createRoot(container);
  });

  it('perder el foco sin haber tecleado no emite', () => {
    const onSearchChange = jest.fn();
    render({ search: { value: 'ana', onSearchChange, label: 'Buscar' } });

    act(() => input().focus());
    act(() => input().blur());
    expect(onSearchChange).not.toHaveBeenCalled();
  });

  it('es un campo de búsqueda con nombre accesible y placeholder del dominio', () => {
    render({
      search: {
        value: '',
        onSearchChange: () => undefined,
        label: 'Buscar suscriptor',
        placeholder: 'Nombre, documento, teléfono o correo',
      },
    });

    expect(input().getAttribute('aria-label')).toBe('Buscar suscriptor');
    expect(input().placeholder).toBe('Nombre, documento, teléfono o correo');
    expect(input().autocomplete).toBe('off');
  });

  it('maxLength (v2.35, E7) llega al campo para que el tope sea visible; sin él no hay límite', () => {
    render({
      search: { value: '', onSearchChange: () => undefined, label: 'Buscar', maxLength: 500 },
    });
    expect(input().maxLength).toBe(500);

    render({ search: { value: '', onSearchChange: () => undefined, label: 'Buscar' } });
    expect(input().hasAttribute('maxlength')).toBe(false);
  });

  it('emite una sola vez, 200 ms después de la última tecla', () => {
    const onSearchChange = jest.fn();
    render({ search: { value: '', onSearchChange, label: 'Buscar' } });

    type('a');
    act(() => void jest.advanceTimersByTime(150));
    type('an');
    act(() => void jest.advanceTimersByTime(199));
    expect(onSearchChange).not.toHaveBeenCalled();
    act(() => void jest.advanceTimersByTime(1));
    expect(onSearchChange).toHaveBeenCalledTimes(1);
    expect(onSearchChange).toHaveBeenCalledWith('an');
  });

  it('un cambio externo (Limpiar filtros) reemplaza el texto y cancela lo pendiente', () => {
    const onSearchChange = jest.fn();
    render({ search: { value: 'ana', onSearchChange, label: 'Buscar' } });
    expect(input().value).toBe('ana');

    type('anab');
    render({ search: { value: '', onSearchChange, label: 'Buscar' } });
    expect(input().value).toBe('');
    act(() => void jest.advanceTimersByTime(300));
    expect(onSearchChange).not.toHaveBeenCalled();
  });

  it('el eco del valor ya emitido no pisa lo que se sigue tecleando', () => {
    const onSearchChange = jest.fn();
    render({ search: { value: '', onSearchChange, label: 'Buscar' } });
    type('an');
    act(() => void jest.advanceTimersByTime(200));
    type('ana');
    // La URL devuelve «an» mientras el usuario ya escribió «ana».
    render({ search: { value: 'an', onSearchChange, label: 'Buscar' } });
    expect(input().value).toBe('ana');
  });

  it('expone el campo por ref para devolverle el foco', () => {
    const inputRef = createRef<HTMLInputElement>();
    render({ search: { value: '', onSearchChange: () => undefined, label: 'Buscar', inputRef } });
    expect(inputRef.current).toBe(input());
  });
});

describe('ListToolbar · chips de estado', () => {
  it('sin buscador, más filtros, orden ni densidad no pinta la primera fila vacía', () => {
    render({ statusFilter: statusFilter() });
    expect(container.querySelector('.flex-wrap.items-center.gap-2:empty')).toBeNull();
    expect(container.firstElementChild?.children).toHaveLength(1);
  });

  const statusFilter = (onValueChange = jest.fn()) => ({
    label: 'Filtrar por estado',
    value: 'all',
    onValueChange,
    options: [
      { value: 'all', label: 'Todos', count: 120 },
      { value: 'active', label: 'Activos', count: 14, ariaLabel: 'Activos, 14 suscriptores' },
    ],
  });

  it('es un grupo con un chip por estado, exactamente uno pulsado y el conteo tabular', () => {
    render({ statusFilter: statusFilter() });
    const group = container.querySelector('[role="group"]')!;
    const chips = Array.from(group.querySelectorAll('button'));

    expect(group.getAttribute('aria-label')).toBe('Filtrar por estado');
    expect(chips.map((c) => c.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    expect(chips[1]!.getAttribute('aria-label')).toBe('Activos, 14 suscriptores');
    expect(chips[1]!.querySelector('.tabular-nums')?.textContent).toBe('14');
  });

  it('pulsar otro estado lo elige; pulsar el activo no lo apaga', () => {
    const onValueChange = jest.fn();
    render({ statusFilter: statusFilter(onValueChange) });

    act(() => button('Todos').click());
    expect(onValueChange).not.toHaveBeenCalled();
    act(() => button('Activos').click());
    expect(onValueChange).toHaveBeenCalledWith('active');
  });
});

describe('ListToolbar · chips de estado con multiple (v2.38, d.4)', () => {
  const multiple = (value: string[], onValueChange = jest.fn()) => ({
    multiple: true as const,
    label: 'Filtrar por estado',
    value,
    onValueChange,
    options: [
      { value: 'active', label: 'Activos', count: 14 },
      { value: 'inactive', label: 'Inactivos', count: 3 },
      { value: 'draft', label: 'Borrador' },
    ],
  });
  const pressed = () =>
    Array.from(container.querySelectorAll('[role="group"] button')).map((chip) =>
      chip.getAttribute('aria-pressed'),
    );

  it('cada chip es un aria-pressed independiente: puede haber 0, 1 o varios', () => {
    render({ statusFilter: multiple([]) });
    expect(pressed()).toEqual(['false', 'false', 'false']);
    render({ statusFilter: multiple(['active', 'draft']) });
    expect(pressed()).toEqual(['true', 'false', 'true']);
  });

  it('pulsar uno suma al conjunto y pulsar uno activo lo quita, siempre con string[]', () => {
    const onValueChange = jest.fn();
    render({ statusFilter: multiple(['active'], onValueChange) });

    act(() => button('Inactivos').click());
    expect(onValueChange).toHaveBeenLastCalledWith(['active', 'inactive']);
    act(() => button('Activos').click());
    expect(onValueChange).toHaveBeenLastCalledWith([]);
  });

  it('sin multiple conserva el valor único: pulsar el activo no lo apaga', () => {
    const onValueChange = jest.fn();
    render({
      statusFilter: {
        label: 'Filtrar por estado',
        value: 'active',
        onValueChange,
        options: [
          { value: 'active', label: 'Activos' },
          { value: 'inactive', label: 'Inactivos' },
        ],
      },
    });
    act(() => button('Activos').click());
    expect(onValueChange).not.toHaveBeenCalled();
  });
});

describe('ListToolbar · más filtros', () => {
  it('es un botón con haspopup dialog y sin badge cuando no hay filtros secundarios', () => {
    const onOpen = jest.fn();
    render({ moreFilters: { activeCount: 0, onOpen } });

    expect(button('Más filtros').getAttribute('aria-haspopup')).toBe('dialog');
    expect(container.querySelector('[aria-hidden="true"].rounded-full')).toBeNull();
    expect(container.querySelector('.sr-only')).toBeNull();
    act(() => button('Más filtros').click());
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('con filtros activos el número es decorativo y el lector oye «, N activos»', () => {
    render({ moreFilters: { activeCount: 2, onOpen: () => undefined } });
    const badge = container.querySelector('[aria-hidden="true"].rounded-full')!;

    expect(badge.textContent).toBe('2');
    expect(container.querySelector('.sr-only')?.textContent).toBe(', 2 activos');

    render({ moreFilters: { activeCount: 1, onOpen: () => undefined } });
    expect(container.querySelector('.sr-only')?.textContent).toBe(', 1 activo');
  });
});

describe('ListToolbar · filters (v2.53)', () => {
  it('pinta los controles del dominio en la primera fila, entre el buscador y «Más filtros»', () => {
    render({
      search: { value: '', onSearchChange: () => undefined, label: 'Buscar' },
      filters: <button type="button">Etapa</button>,
      moreFilters: { activeCount: 0, onOpen: () => undefined },
    });

    const row = input().closest('div.flex-wrap')!;
    const texts = Array.from(row.querySelectorAll('button')).map((b) => b.textContent);
    expect(texts).toEqual(['Etapa', 'Más filtros']);
    expect(row.contains(input())).toBe(true);
  });

  it('solo con `filters` la primera fila existe; sin nada no se pinta', () => {
    render({ filters: <button type="button">Etapa</button> });
    expect(button('Etapa')).toBeDefined();

    render({});
    expect(container.querySelector('button')).toBeNull();
  });
});

describe('ListToolbar · orden', () => {
  const sort = (onValueChange = jest.fn()) => ({
    options: sortOptions,
    value: 'name',
    onValueChange,
  });
  const menu = () => document.body.querySelector<HTMLElement>('[role="menu"]');
  const radios = () =>
    Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));

  it('desde md es un menú de menuitemradio con check y el foco inicial en la opción marcada', () => {
    render({ sort: sort() });
    const trigger = button('Ordenar');

    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.className).toContain('max-md:hidden');

    act(() => trigger.click());
    settle();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(radios().map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    expect(radios()[1]!.querySelector('svg')).not.toBeNull();
    expect(document.activeElement).toBe(radios()[1]);
  });

  it('las flechas, Inicio y Fin recorren las opciones y Esc cierra devolviendo el foco', () => {
    render({ sort: sort() });
    act(() => button('Ordenar').click());
    settle();
    const press = (key: string) =>
      act(() => {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });

    press('ArrowDown');
    expect(document.activeElement).toBe(radios()[2]);
    press('ArrowDown');
    expect(document.activeElement).toBe(radios()[0]);
    press('ArrowUp');
    expect(document.activeElement).toBe(radios()[2]);
    press('Home');
    expect(document.activeElement).toBe(radios()[0]);
    press('End');
    expect(document.activeElement).toBe(radios()[2]);

    press('Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(button('Ordenar'));
  });

  it('elegir una opción informa el valor y cierra el menú', () => {
    const onValueChange = jest.fn();
    render({ sort: sort(onValueChange) });
    act(() => button('Ordenar').click());
    settle();

    act(() => radios()[2]!.click());
    expect(onValueChange).toHaveBeenCalledWith('balance');
    expect(menu()).toBeNull();
  });

  it.each([false, true])(
    'elegir con teclado deja el foco en «Ordenar» (busy tras elegir: %s)',
    (busy) => {
      const props = (isBusy: boolean) => ({ busy: isBusy, sort: sort() });
      render(props(false));
      act(() => button('Ordenar').focus());
      act(() => button('Ordenar').click());
      settle();
      expect(document.activeElement).toBe(radios()[1]);

      // Intro o Espacio sobre la opción llegan como clic.
      act(() => (document.activeElement as HTMLElement).click());
      render(props(busy));

      expect(menu()).toBeNull();
      expect(document.activeElement).toBe(button('Ordenar'));
      // Un botón `disabled` perdería el foco en el navegador.
      expect(button('Ordenar').disabled).toBe(false);
      expect(button('Ordenar').getAttribute('aria-disabled')).toBe(busy ? 'true' : null);
    },
  );

  it('ocupado, «Ordenar» no abre con clic ni con las flechas', () => {
    render({ busy: true, sort: sort() });

    act(() => button('Ordenar').click());
    for (const key of ['ArrowDown', 'ArrowUp']) {
      act(() => {
        button('Ordenar').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    }
    settle();

    expect(menu()).toBeNull();
    expect(button('Ordenar').getAttribute('aria-expanded')).toBe('false');
  });

  it('ocupado, cancela solo las teclas que abren: Escape y los atajos pasan', () => {
    render({ busy: true, sort: sort() });
    const cancelled = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });
      act(() => {
        button('Ordenar').dispatchEvent(event);
      });
      return event.defaultPrevented;
    };

    for (const key of ['ArrowDown', 'ArrowUp', 'Enter', ' ']) {
      expect(cancelled({ key })).toBe(true);
    }
    for (const init of [
      { key: 'Escape' },
      { key: 'Tab' },
      { key: 'F5' },
      { key: 'f', ctrlKey: true },
      { key: 'Enter', ctrlKey: true },
    ]) {
      expect(cancelled(init)).toBe(false);
    }
    // Aun con modificador, ocupado no abre.
    cancelled({ key: 'ArrowDown', altKey: true });
    settle();
    expect(menu()).toBeNull();
  });

  it('bajo md ofrece un Select «Ordenar por» con las mismas opciones', () => {
    const onValueChange = jest.fn();
    render({ sort: sort(onValueChange) });
    const combobox = container.querySelector<HTMLButtonElement>('[role="combobox"]')!;

    expect(combobox.getAttribute('aria-label')).toBe('Ordenar por');
    expect(combobox.closest('.md\\:hidden')).not.toBeNull();
    expect(combobox.textContent).toContain('Nombre, A a Z');

    act(() => combobox.click());
    const options = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'));
    expect(options.map((o) => o.textContent)).toEqual(sortOptions.map((o) => o.label));
    act(() => options[0]!.click());
    expect(onValueChange).toHaveBeenCalledWith('recent');
  });
});

describe('ListToolbar · densidad y carga', () => {
  it('la densidad es un radiogroup en píldora, oculto bajo md', () => {
    const onValueChange = jest.fn();
    render({ density: { value: 'comfy', onValueChange } });
    const group = container.querySelector<HTMLElement>('[role="radiogroup"]')!;

    expect(group.getAttribute('aria-label')).toBe('Densidad de filas');
    expect(group.className).toContain('rounded-full');
    expect(group.className).toContain('max-md:hidden');
    const radios = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]'));
    expect(radios.map((r) => r.textContent)).toEqual(['Cómoda', 'Compacta']);
    expect(radios[0]!.getAttribute('aria-checked')).toBe('true');

    act(() => radios[1]!.click());
    expect(onValueChange).toHaveBeenCalledWith('compact');
  });

  it('cargando deshabilita Más filtros, orden y densidad, pero no el buscador ni los chips', () => {
    render({
      busy: true,
      search: { value: '', onSearchChange: () => undefined, label: 'Buscar' },
      moreFilters: { activeCount: 0, onOpen: () => undefined },
      sort: { options: sortOptions, value: 'name', onValueChange: () => undefined },
      density: { value: 'comfy', onValueChange: () => undefined },
      statusFilter: {
        label: 'Filtrar por estado',
        value: 'all',
        onValueChange: () => undefined,
        options: [{ value: 'all', label: 'Todos', count: 120 }],
      },
    });

    expect(button('Más filtros').disabled).toBe(true);
    expect(button('Ordenar').getAttribute('aria-disabled')).toBe('true');
    expect(container.querySelector<HTMLButtonElement>('[role="combobox"]')!.disabled).toBe(true);
    expect(
      Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]')).every(
        (r) => r.disabled,
      ),
    ).toBe(true);
    expect(input().disabled).toBe(false);
    expect(button('Todos').disabled).toBe(false);
    // Los conteos se conservan mientras carga.
    expect(button('Todos').querySelector('.tabular-nums')?.textContent).toBe('120');
  });
});

describe('ListToolbar size="lg" (v2.39, G)', () => {
  const props: ListToolbarProps = {
    search: { value: '', onSearchChange: jest.fn(), label: 'Buscar' },
    statusFilter: {
      label: 'Estado',
      value: 'all',
      onValueChange: jest.fn(),
      options: [
        { value: 'all', label: 'Todas' },
        { value: 'active', label: 'Activas' },
      ],
    },
    moreFilters: { activeCount: 0, onOpen: jest.fn() },
    sort: { value: 'recent', onValueChange: jest.fn(), options: sortOptions },
  };
  const hasH11 = (el: Element) => /(?<![:-])h-11\b/.test(el.className);

  it('el buscador y cada chip de estado miden h-11 con cualquier puntero', () => {
    render({ ...props, size: 'lg' });
    expect(hasH11(input())).toBe(true);
    const chips = container.querySelectorAll<HTMLButtonElement>('[aria-pressed]');
    expect(chips).toHaveLength(2);
    chips.forEach((chip) => expect(hasH11(chip)).toBe(true));
  });

  it('«Más filtros» y «Ordenar» no cambian', () => {
    render({ ...props, size: 'lg' });
    expect(hasH11(button('Más filtros'))).toBe(false);
    expect(hasH11(button('Ordenar'))).toBe(false);
  });

  it('sin size conserva md: h-10 en el buscador y h-8 en los chips', () => {
    render(props);
    expect(input().className).toContain('h-10 pointer-coarse:h-11');
    container
      .querySelectorAll<HTMLButtonElement>('[aria-pressed]')
      .forEach((chip) => expect(chip.className).toContain('h-8 pointer-coarse:h-11'));
  });
});

describe('ListToolbar · toggleFilters (v2.46, ola 3)', () => {
  const toggles = (value: string[], onValueChange = jest.fn()) => ({
    label: 'Filtrar por datos pendientes',
    value,
    onValueChange,
    options: [
      { value: 'missingPrice', label: 'Sin precio vigente' },
      { value: 'missingVatConcept', label: 'Sin concepto fiscal' },
    ],
  });
  const status = {
    label: 'Filtrar por estado',
    value: 'all',
    onValueChange: jest.fn(),
    options: [
      { value: 'all', label: 'Todos' },
      { value: 'active', label: 'Activos' },
    ],
  };
  const group = (name: string) =>
    container.querySelector<HTMLElement>(`[role="group"][aria-label="${name}"]`)!;

  it('es un grupo con su nombre y chips independientes: 0, 1 o varios pulsados', () => {
    render({ statusFilter: status, toggleFilters: toggles([]) });
    const chips = () =>
      Array.from(group('Filtrar por datos pendientes').querySelectorAll('button')).map((c) =>
        c.getAttribute('aria-pressed'),
      );
    expect(chips()).toEqual(['false', 'false']);
    render({ statusFilter: status, toggleFilters: toggles(['missingPrice', 'missingVatConcept']) });
    expect(chips()).toEqual(['true', 'true']);
  });

  it('entrega los pulsados en el orden de options, sin importar el orden de pulsación', () => {
    const onValueChange = jest.fn();
    render({ toggleFilters: toggles(['missingVatConcept'], onValueChange) });
    act(() => button('Sin precio vigente').click());
    expect(onValueChange).toHaveBeenLastCalledWith(['missingPrice', 'missingVatConcept']);
    act(() => button('Sin concepto fiscal').click());
    expect(onValueChange).toHaveBeenLastCalledWith([]);
  });

  it('no lleva conteo ni nombre accesible distinto del texto visible, y busy no lo deshabilita', () => {
    render({ statusFilter: status, toggleFilters: toggles([]), busy: true });
    const chip = button('Sin precio vigente');
    expect(chip.hasAttribute('aria-label')).toBe(false);
    expect(chip.querySelector('.tabular-nums')).toBeNull();
    expect(chip.disabled).toBe(false);
  });

  it('con estado, ambos grupos van en un contenedor con separador decorativo; sin estado no hay separador', () => {
    render({ statusFilter: status, toggleFilters: toggles([]) });
    const wrapper = group('Filtrar por datos pendientes').parentElement!;
    expect(wrapper.className).toContain('md:flex-row');
    expect(wrapper.contains(group('Filtrar por estado'))).toBe(true);
    expect(group('Filtrar por datos pendientes').className).toContain('md:border-l');

    render({ toggleFilters: toggles([]) });
    expect(group('Filtrar por datos pendientes').className).not.toContain('md:border-l');
  });

  it('propaga size lg a los toggles y sin toggleFilters el marcado no cambia', () => {
    render({ statusFilter: status, toggleFilters: toggles([]), size: 'lg' });
    group('Filtrar por datos pendientes')
      .querySelectorAll('button')
      .forEach((chip) => expect(/(?<![:-])h-11\b/.test(chip.className)).toBe(true));

    render({ statusFilter: status });
    expect(group('Filtrar por estado').parentElement).toBe(container.firstElementChild);
  });
});
