/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { FieldList, FieldRow } from './FieldList';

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

describe('FieldList / FieldRow (§4.4, contrato congelado MOD05 v1.0 y v1.1)', () => {
  it('es una lista de definición: cada fila une su dt con su dd', () => {
    render(
      <FieldList>
        <FieldRow label="Documento">••••0000</FieldRow>
        <FieldRow label="Ciudad">Bogotá</FieldRow>
      </FieldList>,
    );

    const dl = container.querySelector('dl')!;
    expect(dl.querySelectorAll('dt')).toHaveLength(2);
    expect(dl.querySelector('dt')!.textContent).toBe('Documento');
    expect(dl.querySelector('dd')!.textContent).toBe('••••0000');
    expect(dl.className).toContain('divide-y');
  });

  it('columns=2 reparte en dos columnas desde sm sin divide-y', () => {
    render(
      <FieldList columns={2}>
        <FieldRow label="A">1</FieldRow>
      </FieldList>,
    );

    const dl = container.querySelector('dl')!;
    expect(dl.className).toContain('sm:grid-cols-2');
    expect(dl.className).not.toContain('divide-y');
  });

  it('empty pinta «Sin dato» y emptyLabel lo reemplaza; sin empty se ignora', () => {
    render(
      <FieldList>
        <FieldRow label="Área" empty />
        <FieldRow label="Equipo" empty emptyLabel="No requiere" />
        <FieldRow label="Plan" emptyLabel="No requiere">
          Hogar 300
        </FieldRow>
      </FieldList>,
    );

    const values = [...container.querySelectorAll('dd')].map((dd) => dd.textContent);
    expect(values).toEqual(['Sin dato', 'No requiere', 'Hogar 300']);
  });

  it('mono aplica font-mono y action va al final del dd', () => {
    render(
      <FieldList>
        <FieldRow
          label="ID"
          mono
          action={
            <button type="button" aria-label="Copiar ID">
              c
            </button>
          }
        >
          AB-123
        </FieldRow>
      </FieldList>,
    );

    const dd = container.querySelector('dd')!;
    expect(dd.querySelector('.font-mono')!.textContent).toBe('AB-123');
    expect(dd.lastElementChild!.querySelector('button')!.getAttribute('aria-label')).toBe(
      'Copiar ID',
    );
  });
});
