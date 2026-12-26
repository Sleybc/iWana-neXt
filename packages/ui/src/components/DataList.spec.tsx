/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Badge } from './Badge';
import { Checkbox } from './Checkbox';
import { DataList, DataListItem } from './DataList';
import { EmptyState } from './EmptyState';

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

const q = <T extends Element>(selector: string) => container.querySelector<T>(selector)!;

function item(selected = false, onActivate?: () => void) {
  return (
    <DataListItem
      selected={selected}
      {...(onActivate ? { onActivate } : {})}
      select={
        <Checkbox
          aria-label="Seleccionar Ana Pérez"
          checked={selected}
          onChange={() => undefined}
        />
      }
      title={<a href="/ana">Ana Pérez</a>}
      subtitle="Documento ••••0000 · 300 000 0001"
      actions={
        <button type="button" aria-label="Más acciones de Ana Pérez">
          ⋯
        </button>
      }
      meta={
        <>
          <Badge variant="success">Activo</Badge>
          <span>Sin plan</span>
        </>
      }
      fields={[
        { label: 'Saldo', value: '$ 169.800', numeric: true },
        { label: 'Próximo corte', value: '15 dic 2026' },
      ]}
    />
  );
}

describe('DataList (§3.15 «DataList»)', () => {
  it('es una lista con nombre que solo existe bajo md', () => {
    act(() => root.render(<DataList label="Suscriptores">{item()}</DataList>));

    expect(q('ul').getAttribute('aria-label')).toBe('Suscriptores');
    expect(q('ul > li > article')).not.toBeNull();
    expect(q<HTMLElement>('div').className).toContain('md:hidden');
  });

  it('la tarjeta lleva casilla, enlace real, ⋯ y los datos en una lista de definiciones', () => {
    act(() => root.render(<DataList label="Suscriptores">{item()}</DataList>));
    const card = q<HTMLElement>('article');

    expect(card.className).toContain('rounded-2xl');
    // v2.53 (§3.15): la tarjeta móvil lleva `soft`, como toda superficie en reposo.
    expect(card.className).toContain('shadow-iwana-soft');
    expect(card.querySelector('input[type="checkbox"]')).not.toBeNull();
    expect(card.querySelector('a')?.getAttribute('href')).toBe('/ana');
    expect(card.querySelector('[aria-label="Más acciones de Ana Pérez"]')).not.toBeNull();
    const terms = Array.from(card.querySelectorAll('dt')).map((dt) => dt.textContent);
    expect(terms).toEqual(['Saldo', 'Próximo corte']);
    expect(card.querySelector('dd')?.className).toContain('font-mono');
    // La cifra no se parte; el texto sí parte dentro de su columna.
    expect(card.querySelector('dd')?.className).toContain('whitespace-nowrap');
    expect(card.querySelectorAll('dd')[1]?.className).toContain('wrap-anywhere');
  });

  it('las acciones solo bajan de línea si dejan al título menos de 9rem', () => {
    act(() => root.render(<DataList label="Suscriptores">{item()}</DataList>));
    const identity = q<HTMLElement>('article > div > div');
    expect(identity.className.split(' ')).toContain('basis-36');
  });

  it('los campos van en una columna y en dos cuando su contenedor llega a 13rem', () => {
    act(() => root.render(<DataList label="Suscriptores">{item()}</DataList>));
    const cell = q<HTMLElement>('dl > div');
    expect(cell.className.split(' ')).toEqual(
      expect.arrayContaining(['grow', 'basis-full', '@min-[13rem]:basis-[calc(50%-0.375rem)]']),
    );
    expect(q('dl').parentElement?.className).toContain('@container');
  });

  it('una cifra nunca se parte y un texto largo sí', () => {
    act(() =>
      root.render(
        <DataList label="Facturas">
          <DataListItem
            title="FE-1"
            fields={[
              { label: 'Saldo', value: '$ 1.254.803.500,50', numeric: true },
              { label: 'Plan', value: 'Fibra' },
            ]}
          />
        </DataList>,
      ),
    );
    const [amount, text] = [...container.querySelectorAll('dd')];
    expect(amount!.className).toContain('whitespace-nowrap');
    expect(amount!.className).not.toContain('wrap-anywhere');
    expect(text!.className).toContain('wrap-anywhere');
  });

  it('seleccionada marca la tarjeta con borde y fondo de selección', () => {
    act(() => root.render(<DataList label="Suscriptores">{item(true)}</DataList>));
    const card = q<HTMLElement>('article');

    expect(card.getAttribute('data-selected')).toBe('true');
    expect(card.className).toContain('border-iwana-primary');
    expect(card.className).toContain('bg-iwana-primary-50');
    expect(card.className).toContain('dark:border-iwana-primary-300');
    expect(card.className).toContain('group/row');
  });

  it('el clic abre el detalle salvo sobre el enlace, la casilla o el menú', () => {
    const onActivate = jest.fn();
    act(() => root.render(<DataList label="Suscriptores">{item(false, onActivate)}</DataList>));

    expect(q('article').className).toContain('cursor-pointer');
    act(() => q<HTMLElement>('dl').click());
    expect(onActivate).toHaveBeenCalledTimes(1);

    act(() => q<HTMLElement>('input').click());
    act(() => q<HTMLElement>('button').click());
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('la casilla maestra actúa sobre la página y queda indeterminada con selección parcial', () => {
    const onChange = jest.fn();
    act(() =>
      root.render(
        <DataList
          label="Suscriptores"
          selectAll={{
            checked: false,
            indeterminate: true,
            onChange,
            label: 'Seleccionar todos los de esta página',
          }}
        >
          {item()}
        </DataList>,
      ),
    );
    const master = q<HTMLInputElement>('input');

    expect(master.indeterminate).toBe(true);
    expect(container.textContent).toContain('Seleccionar todos los de esta página');
    act(() => master.click());
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('sin permiso de acción masiva no hay fila de selección', () => {
    act(() => root.render(<DataList label="Suscriptores">{item()}</DataList>));
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
  });

  it('cargando: 4 tarjetas skeleton aria-hidden, lista busy, status y casilla maestra deshabilitada', () => {
    act(() =>
      root.render(
        <DataList
          label="Suscriptores"
          loading
          loadingLabel="Cargando suscriptores…"
          selectAll={{
            checked: false,
            indeterminate: false,
            onChange: () => undefined,
            label: 'Todos',
          }}
        />,
      ),
    );

    expect(q('ul').getAttribute('aria-busy')).toBe('true');
    const cards = container.querySelectorAll('ul > li');
    expect(cards).toHaveLength(4);
    expect(cards[0]!.getAttribute('aria-hidden')).toBe('true');
    expect(q('[role="status"]').textContent).toBe('Cargando suscriptores…');
    expect(q<HTMLInputElement>('input').disabled).toBe(true);
  });

  it('el vacío lo pinta la pantalla en lugar de la lista, con EmptyState embebido', () => {
    act(() =>
      root.render(
        <EmptyState
          variant="embedded"
          title="Aún no hay suscriptores"
          message="Los suscriptores aparecen después de su primera activación."
        />,
      ),
    );
    expect(container.textContent).toContain('Aún no hay suscriptores');
    expect(container.querySelector('ul')).toBeNull();
  });
});
