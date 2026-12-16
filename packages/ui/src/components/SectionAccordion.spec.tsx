import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from '@jest/globals';
import { SectionAccordion } from './SectionAccordion';

const items = [
  { id: 'a', label: 'Más opciones', description: 'Detalle', progress: 40, children: 'x' },
];

describe('SectionAccordion en oscuro', () => {
  it.each([
    ['lista', undefined],
    ['tarjeta', 'card' as const],
  ])('la variante %s no deja texto ni superficie solo en claro', (_n, variant) => {
    const html = renderToStaticMarkup(
      <SectionAccordion items={items} {...(variant ? { variant } : {})} />,
    );
    expect(html).toContain('dark:bg-dark-surface-2');
    expect(html).toContain('dark:text-iwana-neutral-300');
    expect(html).toContain('focus-visible:ring-focus');
    expect(html).not.toMatch(/dark:text-gray-/);
  });

  it('el título de la variante lista lleva el par fuerte en oscuro', () => {
    const html = renderToStaticMarkup(<SectionAccordion items={items} />);
    expect(html).toMatch(/<h3 class="[^"]*dark:text-white\/90/);
  });
});
