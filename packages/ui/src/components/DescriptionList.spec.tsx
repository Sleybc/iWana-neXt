/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { DescriptionItem, DescriptionList } from './DescriptionList';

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

const render = (node: React.ReactNode) => act(() => root.render(node));

describe('DescriptionList (§3.14)', () => {
  it('une etiqueta y valor en un par dt/dd y pasa a dos columnas por container query', () => {
    render(
      <DescriptionList>
        <DescriptionItem label="Teléfono">300 000 0001</DescriptionItem>
      </DescriptionList>,
    );

    const dl = container.querySelector('dl')!;
    expect(dl.className).toContain('@md:grid-cols-2');
    expect(dl.querySelector('dt')!.textContent).toBe('Teléfono');
    expect(dl.querySelector('dd')!.textContent).toBe('300 000 0001');
  });

  it('columns=1 fija una columna fuera de un @container', () => {
    render(
      <DescriptionList columns={1}>
        <DescriptionItem label="A">1</DescriptionItem>
      </DescriptionList>,
    );

    expect(container.querySelector('dl')!.className).not.toContain('@md:grid-cols-2');
  });

  it('un dato ausente pinta «Sin registrar» atenuado con data-empty, nunca 0 ni «—»', () => {
    render(
      <DescriptionList>
        <DescriptionItem label="Correo" empty />
        <DescriptionItem label="Ciudad" empty emptyLabel="Sin ciudad" />
      </DescriptionList>,
    );

    const empties = [...container.querySelectorAll('[data-empty]')];
    expect(empties.map((node) => node.textContent)).toEqual(['Sin registrar', 'Sin ciudad']);
    expect(empties[0]!.className).toContain('font-normal');
    expect(container.textContent).not.toContain('—');
  });

  it('numeric aplica tabular-nums, secondary queda fijo y atenuado, wide ocupa dos columnas', () => {
    render(
      <DescriptionList>
        <DescriptionItem label="Vence" numeric secondary="10:30" wide>
          12/12/2026
        </DescriptionItem>
      </DescriptionList>,
    );

    const item = container.querySelector('dl > div')!;
    expect(item.className).toContain('@md:col-span-2');
    expect(item.querySelector('dd')!.className).toContain('tabular-nums');
    const secondary = item.querySelector('dd p')!;
    expect(secondary.textContent).toBe('10:30');
    expect(secondary.className).toContain('text-xs');
  });

  it('loading pinta un skeleton con status para el lector y sin dl', () => {
    render(<DescriptionList loading skeletonPairs={3} />);

    expect(container.querySelector('[role="status"]')!.textContent).toBe('Cargando…');
    expect(container.querySelector('dl')).toBeNull();
    expect(container.querySelectorAll('[aria-hidden="true"] > div')).toHaveLength(3);
  });
});
