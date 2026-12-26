/** @jest-environment jsdom */
import { act, createRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { FilterChip } from './FilterChip';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('FilterChip', () => {
  it('es un botón con aria-pressed y el conteo tabular', () => {
    act(() =>
      root.render(
        <FilterChip pressed count={14} aria-label="Activos, 14 suscriptores">
          Activos
        </FilterChip>,
      ),
    );
    const chip = container.querySelector('button')!;

    expect(chip.type).toBe('button');
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    // 2.5.3: el nombre accesible empieza por el texto visible.
    expect(chip.querySelector('.tabular-nums')?.textContent).toBe('14');
    expect(chip.className).toContain('border-iwana-primary');
  });

  it('el conteo numérico lleva separador de miles; un texto se pinta tal cual', () => {
    act(() => root.render(<FilterChip count={10348}>Nuevo</FilterChip>));
    expect(container.querySelector('.tabular-nums')?.textContent).toBe('10.348');
    act(() => root.render(<FilterChip count="2026">Nuevo</FilterChip>));
    expect(container.querySelector('.tabular-nums')?.textContent).toBe('2026');
  });

  it('con series pinta un punto decorativo del color del tramo, sin cambiar el texto (v2.61)', () => {
    act(() =>
      root.render(
        <FilterChip series="chart-3" count={2}>
          Precalificado
        </FilterChip>,
      ),
    );
    const chip = container.querySelector('button')!;
    const dot = chip.firstElementChild as HTMLElement;
    expect(dot.getAttribute('aria-hidden')).toBe('true');
    for (const name of ['size-2', 'rounded-full', 'bg-(--chart-3)']) {
      expect(dot.classList).toContain(name);
    }
    expect(chip.textContent).toBe('Precalificado2');

    act(() => root.render(<FilterChip>Todos</FilterChip>));
    expect(container.querySelector('[data-series]')).toBeNull();
  });

  it('en reposo declara aria-pressed false con borde de control y foco compartido', () => {
    act(() => root.render(<FilterChip>Todos</FilterChip>));
    const chip = container.querySelector('button')!;

    expect(chip.getAttribute('aria-pressed')).toBe('false');
    expect(chip.className).toContain('border-line-control');
    expect(chip.className).toContain('focus-visible:ring-focus');
    expect(chip.className).toContain('pointer-coarse:h-11');
  });

  it('varios chips pulsados a la vez son multiselección independiente', () => {
    function Harness() {
      const [on, setOn] = useState<string[]>([]);
      return (
        <div role="group" aria-label="Filtrar por estado">
          {['Activos', 'Suspendidos'].map((name) => (
            <FilterChip
              key={name}
              pressed={on.includes(name)}
              onClick={() =>
                setOn((list) =>
                  list.includes(name) ? list.filter((i) => i !== name) : [...list, name],
                )
              }
            >
              {name}
            </FilterChip>
          ))}
        </div>
      );
    }
    act(() => root.render(<Harness />));
    const [a, b] = Array.from(container.querySelectorAll('button'));

    act(() => a!.click());
    act(() => b!.click());
    expect(a!.getAttribute('aria-pressed')).toBe('true');
    expect(b!.getAttribute('aria-pressed')).toBe('true');
    act(() => a!.click());
    expect(a!.getAttribute('aria-pressed')).toBe('false');
  });

  it('inactivo: disabled, opacity-50 y sin respuesta', () => {
    const onClick = jest.fn();
    act(() =>
      root.render(
        <FilterChip disabled onClick={onClick}>
          Activos
        </FilterChip>,
      ),
    );
    const chip = container.querySelector('button')!;

    act(() => chip.click());
    expect(chip.disabled).toBe(true);
    expect(chip.className).toContain('disabled:opacity-50');
    expect(onClick).not.toHaveBeenCalled();
  });

  it('removable: sin aria-pressed, botón × con nombre «Quitar filtro: …» y área táctil', () => {
    const onRemove = jest.fn();
    act(() =>
      root.render(
        <FilterChip removable onRemove={onRemove}>
          Segmento: Comercial
        </FilterChip>,
      ),
    );
    const remove = container.querySelector('button')!;

    expect(container.querySelector('[aria-pressed]')).toBeNull();
    expect(remove.getAttribute('aria-label')).toBe('Quitar filtro: Segmento: Comercial');
    expect(remove.className).toContain('pointer-coarse:size-11');
    expect(remove.className).toContain('focus-visible:ring-focus');
    expect(container.firstElementChild?.className).toContain('bg-iwana-primary-100');
    expect(container.firstElementChild?.className).not.toContain('border');

    act(() => remove.click());
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('removable acepta nombre propio y expone el botón para mover el foco', () => {
    const ref = createRef<HTMLButtonElement>();
    act(() =>
      root.render(
        <FilterChip
          removable
          onRemove={() => undefined}
          removeLabel="Quitar la búsqueda"
          removeButtonRef={ref}
        >
          <b>Búsqueda</b>
        </FilterChip>,
      ),
    );

    expect(ref.current?.getAttribute('aria-label')).toBe('Quitar la búsqueda');
    act(() => ref.current?.focus());
    expect(document.activeElement).toBe(ref.current);
  });

  it('removable inactivo no se puede quitar', () => {
    const onRemove = jest.fn();
    act(() =>
      root.render(
        <FilterChip removable disabled onRemove={onRemove}>
          Zona norte
        </FilterChip>,
      ),
    );

    act(() => container.querySelector('button')!.click());
    expect(onRemove).not.toHaveBeenCalled();
  });
});

describe('FilterChip size="lg" (v2.39, A)', () => {
  it('el interruptor mide h-11 con cualquier puntero y md conserva h-8 con 44 táctil', () => {
    act(() => root.render(<FilterChip size="lg">Activos</FilterChip>));
    const lg = container.querySelector('button') as HTMLButtonElement;
    expect(lg.className).toMatch(/(?<![:-])h-11\b/);
    expect(lg.className).not.toMatch(/(?<![:-])h-8\b/);
    act(() => root.render(<FilterChip>Activos</FilterChip>));
    expect((container.querySelector('button') as HTMLElement).className).toContain(
      'h-8 pointer-coarse:h-11',
    );
  });

  it('removable: el chip mide h-11 y el «×» size-11', () => {
    act(() =>
      root.render(
        <FilterChip removable size="lg" onRemove={() => undefined}>
          Zona norte
        </FilterChip>,
      ),
    );
    const chip = container.firstElementChild as HTMLElement;
    expect(chip.className).toMatch(/(?<![:-])h-11\b/);
    const remove = container.querySelector('button') as HTMLButtonElement;
    expect(remove.className).toMatch(/(?<![:-])size-11\b/);
    expect(remove.className).not.toContain('size-6');
  });
});
