/** @jest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TablePageSizeSelect, TablePager } from './TablePager';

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

const resource = { singular: 'suscriptor', plural: 'suscriptores' };
const nav = () => container.querySelector('nav');
const byLabel = (label: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const count = () => container.querySelector('p[aria-live="polite"]')!;

function Harness({ pageCount = 12, start = 1 }: { pageCount?: number; start?: number }) {
  const [page, setPage] = useState(start);
  return (
    <TablePager
      page={page}
      pageCount={pageCount}
      onPageChange={setPage}
      from={(page - 1) * 10 + 1}
      to={page * 10}
      total={pageCount * 10}
      resource={resource}
    />
  );
}

describe('TablePager (§3.12 «Paginación»)', () => {
  it('lleva el conteo con aria-live atómico y la navegación con su nombre', () => {
    act(() => root.render(<Harness />));

    expect(count().textContent).toBe('Mostrando 1–10 de 120 suscriptores');
    expect(count().getAttribute('aria-atomic')).toBe('true');
    expect(nav()?.getAttribute('aria-label')).toBe('Paginación de suscriptores');
    expect(byLabel('Página anterior').disabled).toBe(true);
    expect(byLabel('Página siguiente').disabled).toBe(false);
  });

  it('muestra la ventana con frontera 1 y vecinos 1, con los puntos suspensivos ocultos', () => {
    act(() => root.render(<Harness start={5} />));
    const labels = Array.from(nav()!.querySelectorAll('button')).map((b) =>
      b.getAttribute('aria-label'),
    );

    expect(labels).toEqual([
      'Página anterior',
      'Página 1',
      'Página 4',
      'Página 5',
      'Página 6',
      'Página 12',
      'Página siguiente',
    ]);
    const gaps = Array.from(nav()!.querySelectorAll('[aria-hidden="true"]')).filter(
      (n) => n.textContent === '…',
    );
    expect(gaps).toHaveLength(2);
  });

  it('un hueco de una sola página se muestra como número', () => {
    act(() => root.render(<Harness pageCount={6} start={4} />));
    const labels = Array.from(nav()!.querySelectorAll('button')).map((b) =>
      b.getAttribute('aria-label'),
    );
    expect(labels).toContain('Página 2');
    expect(nav()!.textContent).not.toContain('…2');
  });

  it('marca la página actual con aria-current y primary, sin lima', () => {
    act(() => root.render(<Harness start={5} />));
    const current = byLabel('Página 5');

    expect(current.getAttribute('aria-current')).toBe('page');
    expect(current.className).toContain('bg-iwana-primary');
    expect(current.className).toContain('dark:bg-iwana-primary-500');
    expect(current.className).not.toContain('secondary');
    expect(byLabel('Página 4').hasAttribute('aria-current')).toBe(false);
  });

  it('bajo sm reemplaza los números por «Página X de Y» y deja anterior y siguiente', () => {
    act(() => root.render(<Harness start={5} />));
    const position = Array.from(nav()!.querySelectorAll('span')).find((s) =>
      s.textContent?.startsWith('Página 5 de'),
    )!;

    expect(position.textContent).toBe('Página 5 de 12');
    expect(position.className).toContain('sm:hidden');
    expect(byLabel('Página 4').className).toContain('max-sm:hidden');
    expect(byLabel('Página anterior').className).toContain('pointer-coarse:size-11');
  });

  it('el foco se queda en el mismo botón y, si queda disabled, pasa al número actual', () => {
    act(() => root.render(<Harness pageCount={3} start={2} />));
    const next = byLabel('Página siguiente');
    next.focus();

    act(() => next.click());
    // Página 3: «Siguiente» queda disabled y el foco pasa al número actual.
    expect(byLabel('Página siguiente').disabled).toBe(true);
    expect(document.activeElement).toBe(byLabel('Página 3'));

    act(() => byLabel('Página anterior').click());
    expect(document.activeElement).toBe(byLabel('Página anterior'));
  });

  it('con una sola página no pinta la navegación y deja el conteo', () => {
    act(() =>
      root.render(
        <TablePager
          page={1}
          pageCount={1}
          onPageChange={() => undefined}
          from={1}
          to={5}
          total={5}
          resource={resource}
        />,
      ),
    );
    expect(nav()).toBeNull();
    expect(count().textContent).toBe('5 suscriptores');
  });

  it('usa el singular con un solo registro y no se pinta sin resultados', () => {
    act(() =>
      root.render(
        <TablePager
          page={1}
          pageCount={1}
          onPageChange={() => undefined}
          from={1}
          to={1}
          total={1}
          resource={resource}
        />,
      ),
    );
    expect(count().textContent).toBe('1–1 de 1 suscriptor');

    act(() =>
      root.render(
        <TablePager
          page={1}
          pageCount={0}
          onPageChange={() => undefined}
          from={0}
          to={0}
          total={0}
          resource={resource}
        />,
      ),
    );
    expect(container.innerHTML).toBe('');
  });

  it('con total estimado dice «de más de»', () => {
    act(() =>
      root.render(
        <TablePager
          page={1}
          pageCount={3}
          onPageChange={() => undefined}
          from={1}
          to={10}
          total={30}
          totalIsEstimate
          resource={resource}
        />,
      ),
    );
    expect(count().textContent).toBe('Mostrando 1–10 de más de 30 suscriptores');
  });

  it('cargando deshabilita la navegación, la marca busy y no emite cambios', () => {
    const onPageChange = jest.fn();
    act(() =>
      root.render(
        <TablePager
          page={2}
          pageCount={5}
          onPageChange={onPageChange}
          from={11}
          to={20}
          total={50}
          loading
          resource={resource}
        />,
      ),
    );

    expect(nav()?.getAttribute('aria-busy')).toBe('true');
    expect(Array.from(nav()!.querySelectorAll('button')).every((b) => b.disabled)).toBe(true);
    act(() => byLabel('Página 3').click());
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it('acepta etiquetas propias y el control de tamaño junto al conteo', () => {
    act(() =>
      root.render(
        <TablePager
          page={2}
          pageCount={3}
          onPageChange={() => undefined}
          from={11}
          to={20}
          total={30}
          resource={resource}
          labels={{ previous: 'Atrás' }}
          pageSizeControl={<span>control</span>}
        />,
      ),
    );
    expect(byLabel('Atrás')).not.toBeNull();
    expect(container.textContent).toContain('control');
  });
});

describe('TablePageSizeSelect', () => {
  it('nombra el selector «Filas por página» y emite el tamaño elegido como número', () => {
    const onChange = jest.fn();
    act(() => root.render(<TablePageSizeSelect value={20} onChange={onChange} />));
    const combobox = container.querySelector<HTMLButtonElement>('[role="combobox"]')!;

    expect(container.querySelector('label')?.textContent).toBe('Filas por página');
    expect(combobox.getAttribute('aria-labelledby')).toContain('-label');
    expect(combobox.textContent).toContain('20');

    act(() => combobox.click());
    const options = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'));
    expect(options.map((o) => o.textContent)).toEqual(['10', '20', '50']);
    act(() => options[2]!.click());
    expect(onChange).toHaveBeenCalledWith(50);
  });

  it('con disabled no abre el menú', () => {
    act(() => root.render(<TablePageSizeSelect value={20} onChange={() => undefined} disabled />));
    expect(container.querySelector<HTMLButtonElement>('[role="combobox"]')!.disabled).toBe(true);
  });
});
