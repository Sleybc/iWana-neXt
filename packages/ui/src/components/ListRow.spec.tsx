/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ListRow } from './ListRow';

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

describe('ListRow (§3.15, v2.35 E5)', () => {
  it('es un botón sin enviar formularios, de varias líneas, con foco único y 44 px táctil', () => {
    act(() =>
      root.render(
        <ListRow>
          <span>Asunto largo</span>
          <span>Plazo</span>
        </ListRow>,
      ),
    );

    const row = container.querySelector('button')!;
    expect(row.getAttribute('type')).toBe('button');
    expect(row.className).toContain('flex-col');
    expect(row.className).toContain('whitespace-normal');
    expect(row.className).toContain('pointer-coarse:min-h-11');
    expect(row.className).toContain('focus-visible');
    expect(row.className).toContain('hover:bg-iwana-surface-soft');
    expect(row.className).not.toContain('hover:bg-iwana-neutral-100');
    expect(row.hasAttribute('aria-current')).toBe(false);
    expect(row.className).not.toContain('border-iwana-primary ');
  });

  it('selected pone aria-current y el borde izquierdo con fondo surface-soft', () => {
    act(() => root.render(<ListRow selected>Fila</ListRow>));

    const row = container.querySelector('button')!;
    expect(row.getAttribute('aria-current')).toBe('true');
    expect(row.className).toContain('border-iwana-primary');
    expect(row.className).toContain('bg-iwana-surface-soft');
    expect(row.className).toContain('dark:border-iwana-primary-300');
  });

  it('asChild pinta un enlace con la misma receta y sin type', () => {
    act(() =>
      root.render(
        <ListRow asChild selected>
          <a href="/casos/1">Caso 1</a>
        </ListRow>,
      ),
    );

    const link = container.querySelector('a')!;
    expect(container.querySelector('button')).toBeNull();
    expect(link.hasAttribute('type')).toBe(false);
    expect(link.getAttribute('aria-current')).toBe('true');
    expect(link.className).toContain('flex-col');
  });

  it('dispara onClick y disabled lo impide con opacity-50', () => {
    const onClick = jest.fn();
    act(() =>
      root.render(
        <>
          <ListRow onClick={onClick}>Activa</ListRow>
          <ListRow disabled onClick={onClick}>
            Inactiva
          </ListRow>
        </>,
      ),
    );

    const [active, disabled] = Array.from(container.querySelectorAll('button')) as [
      HTMLButtonElement,
      HTMLButtonElement,
    ];
    act(() => active.click());
    act(() => disabled.click());
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(disabled.disabled).toBe(true);
    expect(disabled.className).toContain('disabled:opacity-50');
  });
});

describe('ListRow size="lg" (v2.39, A)', () => {
  it('lg suma min-h-11 con cualquier puntero y sin size no lo trae', () => {
    act(() => root.render(<ListRow size="lg">Perfil</ListRow>));
    const row = container.querySelector('button') as HTMLButtonElement;
    expect(row.className).toMatch(/(?<![:-])min-h-11\b/);
    act(() => root.render(<ListRow>Perfil</ListRow>));
    expect((container.querySelector('button') as HTMLElement).className).not.toMatch(
      /(?<![:-])min-h-11\b/,
    );
  });
});
