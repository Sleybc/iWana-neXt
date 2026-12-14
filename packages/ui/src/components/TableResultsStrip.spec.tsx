/** @jest-environment jsdom */
import { act, createRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TableResultsStrip, type TableActiveFilter } from './TableResultsStrip';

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

const group = () => container.querySelector('[role="group"][aria-label="Filtros activos"]');
const removeButtons = () =>
  Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-label^="Quitar"]'));
const status = () => container.querySelector('[role="status"]')!;

describe('TableResultsStrip (§3.15 «Franja»)', () => {
  it('sin filtros oculta el grupo y deja el orden vigente a la derecha', () => {
    act(() => root.render(<TableResultsStrip sortLabel="Más recientes primero" />));

    expect(group()).toBeNull();
    const order = Array.from(container.querySelectorAll('p')).find((p) =>
      p.textContent?.startsWith('Orden:'),
    )!;
    expect(order.textContent).toBe('Orden: Más recientes primero');
    expect(order.className).toContain('ml-auto');
  });

  it('un chip removible por filtro con «Quitar filtro: …» y Limpiar filtros', () => {
    const filters: TableActiveFilter[] = [
      { key: 'q', label: 'Búsqueda: “ana”', onRemove: jest.fn() },
      { key: 'segment', label: 'Segmento: Comercial', onRemove: jest.fn() },
    ];
    const onClear = jest.fn();
    act(() => root.render(<TableResultsStrip activeFilters={filters} onClearFilters={onClear} />));

    expect(removeButtons().map((b) => b.getAttribute('aria-label'))).toEqual([
      'Quitar filtro: Búsqueda: “ana”',
      'Quitar filtro: Segmento: Comercial',
    ]);
    act(() => removeButtons()[1]!.click());
    expect(filters[1]!.onRemove).toHaveBeenCalledTimes(1);

    const clear = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Limpiar filtros',
    )!;
    act(() => clear.click());
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('quitar un chip pasa el foco al primer × que quede y, sin ninguno, a Más filtros', () => {
    const moreFilters = createRef<HTMLButtonElement>();
    function Harness() {
      const [keys, setKeys] = useState(['q', 'segment']);
      return (
        <>
          <button ref={moreFilters} type="button">
            Más filtros
          </button>
          <TableResultsStrip
            focusAfterLastRemove={moreFilters}
            activeFilters={keys.map((key) => ({
              key,
              label: key === 'q' ? 'Búsqueda: “ana”' : 'Segmento: Comercial',
              onRemove: () => setKeys((list) => list.filter((k) => k !== key)),
            }))}
          />
        </>
      );
    }
    act(() => root.render(<Harness />));

    act(() => removeButtons()[1]!.click());
    expect(removeButtons()).toHaveLength(1);
    expect(document.activeElement).toBe(removeButtons()[0]);

    act(() => removeButtons()[0]!.click());
    expect(removeButtons()).toHaveLength(0);
    expect(document.activeElement).toBe(moreFilters.current);
  });

  it('Limpiar filtros lleva el foco al buscador', () => {
    const search = createRef<HTMLInputElement>();
    act(() =>
      root.render(
        <>
          <input ref={search} aria-label="Buscar" />
          <TableResultsStrip
            focusAfterClear={search}
            onClearFilters={() => undefined}
            activeFilters={[{ key: 'q', label: 'Búsqueda: “ana”', onRemove: () => undefined }]}
          />
        </>,
      ),
    );
    act(() =>
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.textContent === 'Limpiar filtros')!
        .click(),
    );
    expect(document.activeElement).toBe(search.current);
  });

  it('anuncia el orden al cambiar (no al montar), vaciando y reescribiendo a los 30 ms', () => {
    act(() => root.render(<TableResultsStrip sortLabel="Más recientes primero" />));
    expect(status().textContent).toBe('');

    act(() => root.render(<TableResultsStrip sortLabel="Nombre, A a Z" />));
    expect(status().textContent).toBe('');
    act(() => void jest.advanceTimersByTime(30));
    expect(status().textContent).toBe('Orden: Nombre, A a Z.');
  });

  it('en «Cargar más» conserva el conteo cargado de total y lo anuncia en aria-live', () => {
    const resource = { singular: 'usuario', plural: 'usuarios' };
    act(() =>
      root.render(<TableResultsStrip loadMoreCount={{ shown: 20, total: 128, resource }} />),
    );
    const count = container.querySelector('p[aria-live="polite"]')!;

    expect(count.textContent).toBe('20 de 128 usuarios');
    expect(count.getAttribute('aria-atomic')).toBe('true');

    act(() =>
      root.render(<TableResultsStrip loadMoreCount={{ shown: 128, total: 128, resource }} />),
    );
    expect(container.querySelector('p[aria-live="polite"]')!.textContent).toBe('128 usuarios');
  });

  it('el conteo del modo numerado no sale de la franja', () => {
    act(() => root.render(<TableResultsStrip sortLabel="Nombre, A a Z" />));
    expect(container.querySelector('[aria-live="polite"]')).toBeNull();
  });
});

describe('TableResultsStrip size="lg" (v2.39, G)', () => {
  const filters: TableActiveFilter[] = [
    { key: 'a', label: 'Estado: Activas', onRemove: jest.fn() },
  ];

  it('lg: el chip removible mide h-11 y su «×» size-11', () => {
    act(() => root.render(<TableResultsStrip size="lg" activeFilters={filters} />));
    const chip = removeButtons()[0]!.parentElement!;
    expect(chip.className).toMatch(/(?<![:-])h-11\b/);
    expect(removeButtons()[0]!.className).toMatch(/(?<![:-])size-11\b/);
  });

  it('sin size conserva md: h-8 con 44 táctil', () => {
    act(() => root.render(<TableResultsStrip activeFilters={filters} />));
    expect(removeButtons()[0]!.parentElement!.className).toContain('h-8 pointer-coarse:h-11');
  });
});
