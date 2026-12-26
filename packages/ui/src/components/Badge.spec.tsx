import { describe, expect, it } from '@jest/globals';
import { renderToStaticMarkup } from 'react-dom/server';
import { Badge } from './Badge';

describe('Badge size (§3.11)', () => {
  it('sm es el defecto: h-5 px-2', () => {
    const html = renderToStaticMarkup(<Badge>Activo</Badge>);

    expect(html).toContain('h-5 px-2');
    expect(html).not.toContain('h-6');
  });

  it('md es el chip de etiqueta de EntityHeader: h-6 px-3, con los mismos pares de color', () => {
    const sm = renderToStaticMarkup(<Badge variant="success">Activo</Badge>);
    const md = renderToStaticMarkup(
      <Badge variant="success" size="md">
        Activo
      </Badge>,
    );

    expect(md).toContain('h-6 px-3');
    expect(md).not.toContain('h-5');
    expect(md).toContain('bg-success-50 text-success-700');
    expect(sm).toContain('bg-success-50 text-success-700');
  });
});

describe('Badge dataColor (§3.11, v2.35 E4b)', () => {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = (r: number, g: number, b: number) =>
    0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  const hex = (r: number, g: number, b: number) =>
    `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}` as const;

  it('pinta el color del dato con texto blanco sobre uno oscuro y negro sobre uno claro', () => {
    const dark = renderToStaticMarkup(<Badge dataColor="#1D4ED8">Etiqueta</Badge>);
    const light = renderToStaticMarkup(<Badge dataColor="#FDE68A">Etiqueta</Badge>);

    expect(dark).toContain('text-white');
    expect(dark).toContain('background-color:#1D4ED8');
    expect(light).toContain('text-black');
    expect(light).toContain('background-color:#FDE68A');
  });

  it('el dato reemplaza al variant: sin pares de color de marca', () => {
    const html = renderToStaticMarkup(
      <Badge variant="success" dataColor="#336699">
        Etiqueta
      </Badge>,
    );

    expect(html).not.toContain('bg-success-50');
    expect(html).not.toContain('bg-iwana-neutral-100');
  });

  it.each(['red', '#12345', '#GG0000', '#1234567', 'javascript:alert(1)'])(
    'un valor que no es #RRGGBB (%s) cae a neutral y no entra en style',
    (value) => {
      const html = renderToStaticMarkup(<Badge dataColor={value as `#${string}`}>Etiqueta</Badge>);

      expect(html).toContain('bg-iwana-neutral-100');
      expect(html).not.toContain('style=');
    },
  );

  it('el texto elegido cumple 4,5:1 con cualquier color (barrido de 6³ combinaciones y los bordes)', () => {
    const steps = [0, 51, 102, 153, 204, 255];
    // Los canales que más acercan la luminancia al cruce de 0,179.
    const extra = [0, 119, 120, 121, 130, 140, 150, 255];
    const values = [...new Set([...steps, ...extra])];
    let worst = Infinity;
    for (const r of values) {
      for (const g of values) {
        for (const b of values) {
          const color = hex(r, g, b);
          const html = renderToStaticMarkup(<Badge dataColor={color}>Etiqueta</Badge>);
          const l = luminance(r, g, b);
          const text = html.includes('text-black') ? 0 : 1;
          const ratio = (Math.max(l, text) + 0.05) / (Math.min(l, text) + 0.05);
          worst = Math.min(worst, ratio);
        }
      }
    }
    expect(worst).toBeGreaterThanOrEqual(4.5);
  });
});

describe('Badge mono (§3.11, v2.38 d.3)', () => {
  it('suma font-mono sin cambiar color, alto ni tamaño; sin mono no hay font-mono', () => {
    const base = renderToStaticMarkup(<Badge variant="neutral">PROMO10</Badge>);
    const mono = renderToStaticMarkup(
      <Badge variant="neutral" mono>
        PROMO10
      </Badge>,
    );
    expect(base).not.toContain('font-mono');
    expect(mono).toContain('font-mono');
    expect(mono).toContain('h-5 px-2');
    expect(mono).toContain('bg-iwana-neutral-100 text-iwana-neutral-800');
  });

  it('también con dataColor', () => {
    const html = renderToStaticMarkup(
      <Badge dataColor="#112233" mono>
        X
      </Badge>,
    );
    expect(html).toContain('font-mono');
  });
});

describe('Badge icono', () => {
  it('da tamaño por defecto al icono sin clase, con una regla que cualquier clase suya gana', () => {
    const html = renderToStaticMarkup(
      <Badge>
        <svg aria-hidden="true" />
        En espera
      </Badge>,
    );

    expect(html).toContain('[:where(&amp;_svg)]:size-3');
    expect(html).toContain('[:where(&amp;_svg)]:shrink-0');
  });
});
