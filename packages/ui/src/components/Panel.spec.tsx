/** @jest-environment jsdom */
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { Panel, type PanelProps } from './Panel';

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

const render = (props: Partial<PanelProps> = {}) =>
  act(() =>
    root.render(
      <Panel title="Facturación" {...props}>
        <p>Cuerpo</p>
      </Panel>,
    ),
  );

describe('Panel (§3.3, v2.35 E4c)', () => {
  it('es una región nombrada por su título, h2 por defecto', () => {
    render();

    const region = container.querySelector<HTMLElement>('[role="region"]')!;
    const heading = container.querySelector('h2')!;
    expect(heading.textContent).toBe('Facturación');
    expect(region.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(region.textContent).toContain('Cuerpo');
  });

  it('region={false} no pinta el rol: lo nombra quien lo envuelve', () => {
    render({ region: false });

    expect(container.querySelector('[role="region"]')).toBeNull();
    expect(container.querySelector('[aria-labelledby]')).toBeNull();
  });

  it('headingLevel 3 usa h3', () => {
    render({ headingLevel: 3 });

    expect(container.querySelector('h3')!.textContent).toBe('Facturación');
    expect(container.querySelector('h2')).toBeNull();
  });

  it('description, actions y footer van en su sitio y las acciones envuelven', () => {
    render({
      description: 'Resumen del mes',
      actions: <button type="button">Exportar</button>,
      footer: <span>Pie</span>,
    });

    const header = container.querySelector('h2')!.closest('div[class*="border-b"]')!;
    expect(header.className).toContain('flex-wrap');
    expect(header.textContent).toContain('Resumen del mes');
    const actions = header.querySelector('button')!.parentElement!;
    expect(actions.className).toContain('flex-wrap');
    expect(container.textContent).toContain('Pie');
  });

  it('titleRef vuelve el título enfocable por código y la pieza quita su contorno', () => {
    const titleRef = createRef<HTMLHeadingElement>();
    render({ titleRef });

    const heading = container.querySelector('h2')!;
    expect(titleRef.current).toBe(heading);
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(heading.className).toContain('outline-none');
    act(() => heading.focus());
    expect(document.activeElement).toBe(heading);
  });

  it('sin titleRef el título no es enfocable', () => {
    render();

    expect(container.querySelector('h2')!.hasAttribute('tabindex')).toBe(false);
  });

  it('pasa density, variant, busy, id y className a la Card', () => {
    render({ density: 'compact', variant: 'soft', busy: true, id: 'panel-x', className: 'w-72' });

    const card = container.querySelector<HTMLElement>('#panel-x')!;
    expect(card.getAttribute('data-density')).toBe('compact');
    expect(card.getAttribute('data-variant')).toBe('soft');
    expect(card.getAttribute('aria-busy')).toBe('true');
    expect(card.className).toContain('w-72');
  });
});
