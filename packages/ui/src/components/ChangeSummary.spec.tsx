/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { ChangeSummary, type ChangeSummaryProps } from './ChangeSummary';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const items: ChangeSummaryProps['items'] = [
  { id: 'grace', label: 'Días de gracia', before: '3 días', after: '5 días' },
  { id: 'prefix', label: 'Prefijo', before: '', after: '  ' },
];

const render = (props: Partial<ChangeSummaryProps> = {}) =>
  act(() => root.render(<ChangeSummary items={items} errorId="resumen-error" {...props} />));
const alert = () => container.querySelector<HTMLElement>('[role="alert"]')!;
const region = () => container.querySelector<HTMLElement>('[role="group"]');

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('ChangeSummary (spec MOD00 §13)', () => {
  it('sin cambios no se ve nada y el alert queda montado', () => {
    render({ items: [], effect: 'Se aplicará desde ahora.' });

    expect(container.textContent).toBe('');
    expect(region()).toBeNull();
    expect(alert().className).toContain('empty:sr-only');
  });

  it('lista antes y ahora con del/ins, «Sin definir» y el efecto en un grupo desplazable', () => {
    render({ effect: 'Se aplicará desde ahora.' });

    const group = region()!;
    expect(group.tabIndex).toBe(0);
    expect(document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'Antes → Después',
    );
    expect(group.className).toContain('max-h-[28dvh]');
    expect(group.className).toContain('overflow-y-auto');
    expect(Array.from(group.querySelectorAll('del'), (el) => el.textContent)).toEqual([
      '3 días',
      'Sin definir',
    ]);
    expect(Array.from(group.querySelectorAll('ins'), (el) => el.textContent)).toEqual([
      '5 días',
      'Sin definir',
    ]);
    expect(group.querySelector('dd')!.textContent).toBe('antes 3 días → , ahora 5 días');
    expect(group.textContent).toContain('Se aplicará desde ahora.');
  });

  it('el error se anuncia fuera del desplazamiento, con su id, en el mismo alert', () => {
    render();
    const mounted = alert();

    render({ error: 'Los días de gracia no pueden ser negativos.' });

    expect(alert()).toBe(mounted);
    expect(alert().id).toBe('resumen-error');
    expect(alert().textContent).toBe('Los días de gracia no pueden ser negativos.');
    expect(region()!.contains(alert())).toBe(false);
  });
});
