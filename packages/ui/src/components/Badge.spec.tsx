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
