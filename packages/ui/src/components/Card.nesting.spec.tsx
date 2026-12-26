/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from '@jest/globals';
import { Card, CardContent, CardHeader } from './Card';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* jsdom no calcula estilos: la variable que manda es la que declara la tarjeta más cercana. */
describe('Card anidada', () => {
  it('declara su propio espaciado y sus partes no miran a las tarjetas de fuera', () => {
    const container = document.createElement('div');
    act(() =>
      createRoot(container).render(
        <Card padding="none" density="compact" id="outer">
          <Card id="inner">
            <CardHeader>Cabecera</CardHeader>
            <CardContent>Cuerpo</CardContent>
          </Card>
        </Card>,
      ),
    );
    const inner = container.querySelector('#inner')!;
    expect(inner.className).toContain('[--card-pad:calc(var(--spacing)*5)]');
    expect(inner.className).toContain('[--card-px:calc(var(--spacing)*5)]');
    expect(container.querySelector('#outer')!.className).toContain('[--card-pad:0px]');
    expect(inner.innerHTML).not.toContain('group-data-');
  });
});
