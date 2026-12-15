import { describe, expect, it } from '@jest/globals';
import { renderToStaticMarkup } from 'react-dom/server';
import { Button } from './Button';

describe('Button variant="bare" (§3.1, v2.35 E4a)', () => {
  const html = renderToStaticMarkup(<Button variant="bare">Fila</Button>);

  it('no pone fondo, borde, relleno ni alto propios: solo foco y esquina', () => {
    expect(html).toContain('h-auto');
    expect(html).toContain('p-0');
    expect(html).toContain('justify-start');
    expect(html).toContain('whitespace-normal');
    expect(html).toContain('text-left');
    expect(html).toContain('font-normal');
    expect(html).toContain('pointer-coarse:min-h-11');
    expect(html).toContain('rounded-xl');
    expect(html).not.toMatch(/\bbg-|\bborder-|hover:/);
  });

  it('size no se aplica: ni h-10 ni px-4 del defecto md, ni los de sm', () => {
    const sized = renderToStaticMarkup(
      <Button variant="bare" size="sm">
        Fila
      </Button>,
    );
    for (const markup of [html, sized]) {
      expect(markup).not.toMatch(/\bh-(8|10)\b/);
      expect(markup).not.toMatch(/\bpx-(3|4)\b/);
    }
  });

  it('conserva el foco único y disabled con opacity-50', () => {
    expect(html).toContain('focus-visible');
    expect(html).toContain('disabled:opacity-50');
  });
});

describe('Button: las demás variantes conservan su tamaño', () => {
  it('md sigue siendo h-10 px-4', () => {
    expect(renderToStaticMarkup(<Button variant="secondary">Ok</Button>)).toContain('h-10 px-4');
  });
});

describe('Button size="icon-lg" (v2.37)', () => {
  it('mide 44×44 con cualquier puntero y no cambia icon', () => {
    const lg = renderToStaticMarkup(<Button size="icon-lg" aria-label="Más" />);
    expect(lg).toMatch(/\bsize-11\b/);
    expect(lg).toMatch(/\bp-0\b/);
    expect(lg).not.toMatch(/\bsize-10\b/);
    expect(renderToStaticMarkup(<Button size="icon" aria-label="Más" />)).toContain(
      'size-10 p-0 pointer-coarse:size-11',
    );
  });
});

describe('Button size="lg" (v2.38, §2.5 y §3.1)', () => {
  it('mide 44 px con cualquier puntero (h-11 px-4) y no cambia md', () => {
    for (const variant of [
      'primary',
      'secondary',
      'ghost',
      'destructive',
      'softDestructive',
      'lime',
    ] as const) {
      const html = renderToStaticMarkup(
        <Button variant={variant} size="lg">
          Guardar
        </Button>,
      );
      expect(html).toContain('h-11 px-4');
      expect(html).not.toMatch(/\bh-(8|10)\b/);
    }
    expect(renderToStaticMarkup(<Button>Guardar</Button>)).toContain(
      'h-10 px-4 pointer-coarse:h-11',
    );
  });

  it('en bare solo suma la caja de toque: min-h-11 min-w-11, sin h-11 ni px-4', () => {
    const html = renderToStaticMarkup(
      <Button variant="bare" size="lg">
        Fila
      </Button>,
    );
    expect(html).toMatch(/\bmin-h-11\b/);
    expect(html).toMatch(/\bmin-w-11\b/);
    expect(html).not.toMatch(/(?<![:-])h-11/);
    expect(html).not.toMatch(/\bpx-4\b/);
  });
});

describe('Button variant="link" size="lg" (v2.39, A)', () => {
  it('suelto: min-h-11 min-w-11 con cualquier puntero, sin h-11 ni px-4', () => {
    const html = renderToStaticMarkup(
      <Button variant="link" size="lg">
        Abrir
      </Button>,
    );
    expect(html).toMatch(/\bmin-h-11\b/);
    expect(html).toMatch(/\bmin-w-11\b/);
    expect(html).toMatch(/\bh-auto\b/);
    expect(html).not.toMatch(/(?<![:-])h-11/);
    expect(html).not.toMatch(/\bpx-4\b/);
  });

  it('sin size no cambia: solo 44 con puntero grueso', () => {
    const html = renderToStaticMarkup(<Button variant="link">Abrir</Button>);
    expect(html).not.toMatch(/(?<![:-])min-h-11/);
    expect(html).toContain('pointer-coarse:min-h-11');
  });

  it('inline no recibe la caja de toque', () => {
    const html = renderToStaticMarkup(
      <Button variant="link" size="lg" inline>
        Abrir
      </Button>,
    );
    expect(html).not.toMatch(/(?<![:-])min-h-11/);
  });
});

describe('Button variant="link" dentro de una fila seleccionada (v2.38, d.1)', () => {
  const html = renderToStaticMarkup(<Button variant="link">Abrir</Button>);

  it('usa secondary-800 en claro y conserva secondary-400 en oscuro, ambos por el grupo de la fila', () => {
    expect(html).toContain('group-aria-selected/row:text-iwana-secondary-800');
    expect(html).toContain('dark:group-aria-selected/row:text-iwana-secondary-400');
    expect(html).toContain('text-iwana-secondary-700');
  });

  it('responde también a data-selected de la tarjeta de DataList, con el mismo par claro/oscuro', () => {
    expect(html).toContain('group-data-[selected=true]/row:text-iwana-secondary-800');
    expect(html).toContain('dark:group-data-[selected=true]/row:text-iwana-secondary-400');
  });

  it('el resto de variantes no cambia de color en la fila seleccionada', () => {
    expect(renderToStaticMarkup(<Button variant="ghost">Ok</Button>)).not.toContain(
      'group-aria-selected',
    );
  });
});

describe('Button variant="softDestructive" en oscuro (v2.40, §3.1)', () => {
  const html = renderToStaticMarkup(<Button variant="softDestructive">Descartar</Button>);

  it('hover y pulsado usan fondo opaco mezclado con dark-surface-2', () => {
    expect(html).toContain(
      'dark:hover:bg-[color-mix(in_oklab,var(--color-error-500)_10%,var(--color-dark-surface-2))]',
    );
    expect(html).toContain(
      'dark:active:bg-[color-mix(in_oklab,var(--color-error-500)_20%,var(--color-dark-surface-2))]',
    );
  });

  it('no queda el fondo translúcido que dependía de la superficie', () => {
    expect(html).not.toContain('dark:hover:bg-error-500/10');
    expect(html).not.toContain('dark:active:bg-error-500/20');
  });
});
