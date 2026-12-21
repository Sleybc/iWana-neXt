/** @jest-environment jsdom */
import { act } from 'react';
import type { ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PulseStrip, type PulseCellData } from './PulseStrip';
import { StackedBar } from './StackedBar';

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

const mount = (element: ReactElement) => act(() => root.render(element));
const LABELS = {
  unavailable: 'No disponible',
  noData: 'Sin dato',
  retry: 'Reintentar',
  updating: 'Actualizando',
};
const cell = (overrides: Partial<PulseCellData> = {}): PulseCellData => ({
  id: 'abiertas',
  label: 'Abiertas',
  value: 12,
  state: 'idle',
  hint: 'En seguimiento',
  ...overrides,
});
const strip = (
  cells: PulseCellData[],
  props: { density?: 'default' | 'compact'; loading?: boolean } = {},
) => mount(<PulseStrip cells={cells} ariaLabel="Cifras" labels={LABELS} {...props} />);
const section = () => container.querySelector('section') as HTMLElement;

describe('PulseStrip: superficie suave (v2.53)', () => {
  it('la franja lleva la sombra de superficie en reposo, no la de elementos pequeños', () => {
    strip([cell()]);
    expect(section().className).toContain('shadow-iwana-soft');
    expect(section().className).not.toContain('shadow-iwana-rest');
  });
});

describe('PulseStrip: cantidad impar en la retícula de dos columnas', () => {
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) => cell({ id: `c${i}`, label: `C${i}` }));
  const spans = () =>
    Array.from(container.querySelectorAll('article')).map((el) =>
      el.className.includes('sm:col-span-2 xl:col-span-1'),
    );

  it('con cinco cifras la última ocupa las dos columnas de sm a xl: sin celda vacía', () => {
    strip(many(5));
    expect(spans()).toEqual([false, false, false, false, true]);
  });

  it('con cantidad par ninguna celda se ensancha', () => {
    strip(many(4));
    expect(spans()).toEqual([false, false, false, false]);
  });

  it('la franja compacta no cambia', () => {
    strip(many(3), { density: 'compact' });
    expect(spans()).toEqual([false, false, false]);
  });
});

describe('PulseStrip density="compact" (§3.5bis, v2.53)', () => {
  const cells = [
    cell(),
    cell({ id: 'b', label: 'Pendientes' }),
    cell({ id: 'c', label: 'En instalación' }),
  ];

  it('sin density la franja no cambia: min-h-48, rótulo de dos líneas, fila de variación y hueco de 32 px', () => {
    strip(cells);
    expect(section().className).toContain('xl:grid-cols-3');
    expect(container.querySelector('article')?.className).toContain('min-h-48');
    expect(container.querySelector('.min-h-8')).not.toBeNull();
    expect(container.querySelector('.h-5')).not.toBeNull();
    expect(container.querySelector('.h-8')).not.toBeNull();
  });

  it('compact: dos columnas bajo lg, N desde lg, celda sin alto mínimo, sin fila de variación ni hueco', () => {
    strip(cells, { density: 'compact' });
    expect(section().className).toContain('grid-cols-2');
    expect(section().className).toContain('lg:grid-cols-3');
    expect(section().className).not.toContain('xl:grid-cols');
    const first = container.querySelector('article') as HTMLElement;
    expect(first.className).toContain('py-3');
    expect(first.className).toContain('gap-1');
    expect(first.className).not.toContain('min-h-48');
    expect(container.querySelector('.min-h-8')).toBeNull();
    expect(container.querySelector('.h-5')).toBeNull();
    expect(container.querySelector('.h-8')).toBeNull();
    expect(first.textContent).toBe('Abiertas12En seguimiento');
  });

  it('compact no admite delta: no se pinta ni entra en la descripción accesible', () => {
    const onClick = jest.fn();
    strip(
      [
        cell({
          delta: { value: 2, direction: 'up', tone: 'success', label: '+2 este mes' } as never,
          onClick,
          actionLabel: 'Ver abiertas',
        }),
      ],
      { density: 'compact' },
    );
    expect(container.textContent).not.toContain('+2 este mes');
    expect(container.querySelector('button')?.hasAttribute('aria-describedby')).toBe(true);
    expect(container.querySelector('button')?.getAttribute('aria-describedby')).not.toContain(
      'delta',
    );
  });

  it('compact con visual: va bajo la frase, sin hueco reservado', () => {
    strip(
      [
        cell({
          visual: (
            <StackedBar
              ariaLabel="Reparto"
              size="sm"
              showValue
              segments={[
                { key: 'a', label: 'Nueva', value: 2, ramp: 1 },
                { key: 'b', label: 'Contactada', value: 1, ramp: 2 },
              ]}
            />
          ),
        }),
      ],
      { density: 'compact' },
    );
    expect(container.querySelector('[role="img"]')?.parentElement?.className).toContain('mt-1');
  });

  it('compact con visual: el reparto de la barra entra en la descripción accesible de la celda', () => {
    strip(
      [
        cell({
          onClick: () => undefined,
          pressed: false,
          visual: (
            <StackedBar
              ariaLabel="Reparto por etapa"
              size="sm"
              segments={[
                { key: 'a', label: 'Nuevo', value: 2, ramp: 1 },
                { key: 'b', label: 'Precalificado', value: 1, ramp: 2 },
              ]}
            />
          ),
        }),
      ],
      { density: 'compact' },
    );
    const button = container.querySelector('button') as HTMLElement;
    const ids = (button.getAttribute('aria-describedby') ?? '').split(' ');
    const description = ids.map((id) => document.getElementById(id)?.textContent ?? '');
    expect(description[0]).toBe('En seguimiento');
    expect(
      document
        .getElementById(ids[1] as string)
        ?.querySelector('[role="img"]')
        ?.getAttribute('aria-label'),
    ).toBe('Reparto por etapa: Nuevo 2, Precalificado 1');
  });

  it('densidad por defecto: la barra no entra en la descripción (el Inicio no cambia)', () => {
    strip([
      cell({
        onClick: () => undefined,
        visual: <span>barra</span>,
      }),
    ]);
    const button = container.querySelector('button') as HTMLElement;
    expect((button.getAttribute('aria-describedby') ?? '').split(' ')).toHaveLength(1);
  });

  it('compact cargando: esqueleto de rótulo, cifra y frase, sin el hueco', () => {
    strip(cells, { density: 'compact', loading: true });
    expect(section().getAttribute('aria-busy')).toBe('true');
    expect(container.querySelectorAll('article')).toHaveLength(3);
    expect(container.querySelector('.h-8')).toBeNull();
  });
});

describe('PulseCellData.pressed: celda que filtra (§3.5bis, v2.53)', () => {
  it('con onClick y pressed es un button con aria-pressed y el nombre «rótulo: cifra» más la acción', () => {
    const onClick = jest.fn();
    strip([cell({ onClick, pressed: false, actionLabel: 'Filtrar por abiertas' })], {
      density: 'compact',
    });
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.getAttribute('aria-label')).toBe('Abiertas: 12. Filtrar por abiertas');
    act(() => button.click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('sin pressed conserva el botón de acción de siempre, sin aria-pressed', () => {
    strip([cell({ onClick: () => undefined })]);
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.hasAttribute('aria-pressed')).toBe(false);
    expect(button.className).not.toContain('inset-ring');
  });

  it('seleccionada se ve por forma: fondo primary-100, borde interior de 2 px e icono de comprobado', () => {
    strip([cell({ onClick: () => undefined, pressed: true })], { density: 'compact' });
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.className).toContain('bg-iwana-primary-100');
    expect(button.className).toContain('inset-ring-2');
    expect(button.className).toContain('inset-ring-iwana-primary');
    expect(button.className).toContain('dark:inset-ring-iwana-primary-300');
    expect(button.className).toContain('color-mix(in_srgb,var(--color-iwana-primary-800)_50%');
    const check = button.querySelector('svg');
    expect(check?.getAttribute('aria-hidden')).toBe('true');
    expect(check?.getAttribute('class')).toContain('size-4');
  });

  it('accessibleName sustituye al «rótulo: cifra» y la acción se sigue añadiendo', () => {
    strip(
      [
        cell({
          onClick: () => undefined,
          pressed: false,
          accessibleName: 'Abiertas, 12 oportunidades',
          actionLabel: 'Filtrar',
        }),
      ],
      { density: 'compact' },
    );
    expect(container.querySelector('button')?.getAttribute('aria-label')).toBe(
      'Abiertas, 12 oportunidades. Filtrar',
    );
  });

  it('seleccionada, rótulo y frase de apoyo pasan AA (4,5:1) sobre primary-100; el resto, no cambia', () => {
    // neutral-800 #5c5c5c sobre primary-100 #e8e7f0 (tokens de globals.css).
    const luminance = (hex: string) => {
      const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      const [r, g, b] = channels.map((c) =>
        c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
      );
      return 0.2126 * (r as number) + 0.7152 * (g as number) + 0.0722 * (b as number);
    };
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return ((hi as number) + 0.05) / ((lo as number) + 0.05);
    };
    expect(ratio('#5c5c5c', '#e8e7f0')).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#6f6f6f', '#e8e7f0')).toBeLessThan(4.5);

    strip([cell({ onClick: () => undefined, pressed: true, hint: 'Sin instalar' })], {
      density: 'compact',
    });
    const label = container.querySelector('.portal-eyebrow-muted') as HTMLElement;
    const hint = Array.from(container.querySelectorAll('span')).find(
      (node) => node.textContent === 'Sin instalar',
    ) as HTMLElement;
    for (const node of [label, hint]) {
      expect(node.className).toContain('text-iwana-neutral-800');
    }

    strip([cell({ onClick: () => undefined, pressed: false, hint: 'Sin instalar' })], {
      density: 'compact',
    });
    expect(
      (container.querySelector('.portal-eyebrow-muted') as HTMLElement).className,
    ).not.toContain('text-iwana-neutral-800');
  });

  it('compact: las celdas de las esquinas exteriores siguen el radio de la tarjeta', () => {
    const four = ['a', 'b', 'c', 'd'].map((id) =>
      cell({ id, label: id, onClick: () => undefined, pressed: id === 'a' }),
    );
    strip(four, { density: 'compact' });
    const [a, b, c, d] = Array.from(container.querySelectorAll('button')).map((b) => b.className);
    // Bajo lg (2×2): a arriba-izquierda, b arriba-derecha, c abajo-izquierda, d abajo-derecha.
    expect(a).toContain('rounded-tl-2xl');
    expect(a).toContain('lg:rounded-bl-2xl');
    expect(b).toContain('rounded-tr-2xl');
    expect(c).toContain('rounded-bl-2xl');
    expect(c).toContain('lg:rounded-bl-none');
    expect(d).toContain('rounded-br-2xl');
    // Desde lg (una fila): solo la primera y la última tocan el borde.
    expect(a).not.toContain('lg:rounded-tl-none');
    expect(d).toContain('lg:rounded-tr-2xl');
    expect(b).toContain('lg:rounded-tr-none');
    expect(b).not.toContain('lg:rounded-tl-2xl');
  });

  it('el foco se dibuja 4 px por dentro del borde de 2 px, con el color único de foco', () => {
    strip([cell({ onClick: () => undefined, pressed: true })], { density: 'compact' });
    const className = (container.querySelector('button') as HTMLButtonElement).className;
    expect(className).toContain('focus-visible:outline-2');
    expect(className).toContain('focus-visible:-outline-offset-6');
    expect(className).toContain('focus-visible:outline-focus');
  });

  it('no seleccionada conserva el hover de superficie y no pinta el icono', () => {
    strip([cell({ onClick: () => undefined, pressed: false })], { density: 'compact' });
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.className).toContain('hover:bg-iwana-surface-soft');
    expect(button.className).not.toContain('bg-iwana-primary-100');
    expect(button.querySelector('svg')).toBeNull();
  });

  it('cargando o con error la celda no es un botón que filtra', () => {
    strip([cell({ onClick: () => undefined, pressed: true, state: 'error' })], {
      density: 'compact',
    });
    expect(container.querySelector('button[aria-pressed]')).toBeNull();
    strip([cell({ onClick: () => undefined, pressed: true, state: 'loading' })], {
      density: 'compact',
    });
    expect(container.querySelector('button')).toBeNull();
  });
});
