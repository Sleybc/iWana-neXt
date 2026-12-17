/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { PageHeader, type PageHeaderProps } from './PageHeader';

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

const render = (props: Partial<PageHeaderProps> = {}) =>
  act(() => root.render(<PageHeader title="Suscriptores" {...props} />));

describe('PageHeader (contrato DS §3.5ter, E9)', () => {
  it('un solo h1 con el título dentro de un header', () => {
    render({ description: 'Última lectura a las 10:30' });

    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(container.querySelector('header > div > h1')?.textContent).toBe('Suscriptores');
  });

  it('la receta de E9: fila envolvente, h1 text-2xl y apoyo muted con AA', () => {
    render({ description: 'Apoyo', actions: <button type="button">Actualizar</button> });

    const header = container.querySelector('header')!;
    expect(header.className).toBe('flex flex-wrap items-start justify-between gap-4');
    expect(container.querySelector('h1')!.className).toBe(
      'text-2xl font-semibold text-iwana-primary dark:text-white/90',
    );
    expect(container.querySelector('p')!.className).toBe(
      'mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400',
    );
    expect(container.querySelector('button')!.parentElement!.className).toBe(
      'flex min-w-0 max-w-full flex-wrap items-center gap-2',
    );
  });

  // v2.42 §3.9 / WCAG 1.4.4 y 1.4.10: con texto ampliado el bloque de acciones cede al ancho del
  // encabezado (si no, el shell recorta lo que sobra sin dejar desplazarlo).
  it('el bloque de acciones puede encogerse al ancho del encabezado', () => {
    render({ actions: <button type="button">Actualizar</button> });

    const actions = container.querySelector('header > div:last-child')!;
    expect(actions.classList.contains('min-w-0')).toBe(true);
    expect(actions.classList.contains('max-w-full')).toBe(true);
  });

  it('sin tarjeta: ni borde, ni fondo, ni sombra (la heredada del portal los traía)', () => {
    render({ description: 'Apoyo', actions: <span>Acción</span> });

    expect(container.querySelector('header')!.className).not.toMatch(
      /\b(border|bg-|shadow|rounded|px-|py-)/,
    );
  });

  it('description admite contenido en línea y se omite si está vacío', () => {
    render({
      description: (
        <>
          Se creará en estado <strong>Borrador</strong>
        </>
      ),
    });
    expect(container.querySelector('p strong')?.textContent).toBe('Borrador');

    render({ description: '' });
    expect(container.querySelector('p')).toBeNull();
  });

  it('actions solo se dibuja cuando se pasa', () => {
    render();
    expect(container.querySelectorAll('header > div')).toHaveLength(1);

    render({ actions: <button type="button">Nuevo</button> });
    expect(container.querySelectorAll('header > div')).toHaveLength(2);
    expect(container.querySelector('header > div:last-child button')?.textContent).toBe('Nuevo');
  });

  it('headingRef y headingId: el h1 es enfocable por código (tabIndex -1) y se enlaza por id', () => {
    const ref = { current: null as HTMLHeadingElement | null };
    render({ headingRef: ref, headingId: 'titulo' });

    const h1 = container.querySelector('h1')!;
    expect(ref.current).toBe(h1);
    expect(h1.id).toBe('titulo');
    expect(h1.getAttribute('tabindex')).toBe('-1');
    act(() => ref.current?.focus());
    expect(document.activeElement).toBe(h1);
  });

  it('sin headingRef el h1 no recibe tabindex (comportamiento anterior)', () => {
    render();
    expect(container.querySelector('h1')!.hasAttribute('tabindex')).toBe(false);
  });
});
