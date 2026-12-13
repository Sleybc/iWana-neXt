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
