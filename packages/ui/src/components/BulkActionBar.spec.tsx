/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { BulkActionBar } from './BulkActionBar';
import { Button } from './Button';
import type { TableResource } from './Table';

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

const subscribers: TableResource = { singular: 'suscriptor', plural: 'suscriptores' };
const toolbar = () => container.querySelector<HTMLElement>('[role="toolbar"]')!;
const status = () => container.querySelector('[role="status"]')!;

function render(
  count: number,
  onClear: () => void = () => undefined,
  resource: TableResource = subscribers,
) {
  act(() =>
    root.render(
      <BulkActionBar count={count} resource={resource} onClear={onClear}>
        <Button variant="secondary" size="sm">
          Cambiar plan
        </Button>
        <Button variant="softDestructive" size="sm">
          Suspender
        </Button>
      </BulkActionBar>,
    ),
  );
}

describe('BulkActionBar (§3.15)', () => {
  it('sin selección está oculta pero el status queda en el árbol, fuera de la barra', () => {
    render(0);

    expect(toolbar().hidden).toBe(true);
    expect(status().textContent).toBe('');
    expect(toolbar().contains(status())).toBe(false);
  });

  it('es un toolbar con nombre, pegada bajo el header con fondo opaco y cuenta aria-hidden', () => {
    render(3);

    expect(toolbar().hidden).toBe(false);
    expect(toolbar().getAttribute('aria-label')).toBe(
      'Acciones sobre los suscriptores seleccionados',
    );
    expect(toolbar().className).toContain('sticky');
    expect(toolbar().className).toContain('top-(--portal-sticky-offset)');
    expect(toolbar().className).toContain('z-(--z-sticky)');
    expect(toolbar().className).toContain('bg-iwana-primary-50');
    expect(toolbar().className).toContain('dark:bg-dark-surface-4');
    const countLabel = toolbar().querySelector('[aria-hidden="true"]')!;
    expect(countLabel.textContent).toBe('3 seleccionados');
  });

  it('anuncia la selección y su borrado solo cuando cambia', () => {
    render(1);
    expect(status().textContent).toBe('1 suscriptor seleccionado. Acciones en bloque disponibles.');
    render(3);
    expect(status().textContent).toBe(
      '3 suscriptores seleccionados. Acciones en bloque disponibles.',
    );
    render(0);
    expect(status().textContent).toBe('Selección borrada.');
  });

  it('concuerda en femenino', () => {
    render(2, undefined, { singular: 'factura', plural: 'facturas', feminine: true });
    expect(toolbar().getAttribute('aria-label')).toBe('Acciones sobre las facturas seleccionadas');
    expect(status().textContent).toBe('2 facturas seleccionadas. Acciones en bloque disponibles.');
  });

  it('las acciones son botones en orden de tabulación y Deseleccionar limpia', () => {
    const onClear = jest.fn();
    render(2, onClear);
    const buttons = Array.from(toolbar().querySelectorAll('button')).map((b) => b.textContent);

    expect(buttons).toEqual(['Cambiar plan', 'Suspender', 'Deseleccionar']);
    const clear = toolbar().querySelectorAll('button')[2]!;
    expect(clear.className).toContain('ml-auto');
    act(() => clear.click());
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
