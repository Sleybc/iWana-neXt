/** @jest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createPortal } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableGroupRow,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeletonRows,
  TableSortableHead,
  type TableSort,
} from './Table';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { TablePager } from './TablePager';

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

function Listado({
  onActivate,
  selected,
  inactive = false,
  tabIndex,
}: {
  onActivate?: () => void;
  selected?: boolean | undefined;
  inactive?: boolean;
  tabIndex?: number;
}) {
  const [sort, setSort] = useState<TableSort | null>(null);
  return (
    <Table caption="Listado de suscriptores" fixedColumn="wide">
      <TableHeader>
        <tr>
          <TableSortableHead field="name" activeSort={sort} onSortChange={setSort} fixed>
            Nombre
          </TableSortableHead>
          <TableSortableHead field="balance" align="right" activeSort={sort} onSortChange={setSort}>
            Saldo
          </TableSortableHead>
          <TableHead>
            <span className="sr-only">Acciones</span>
          </TableHead>
        </tr>
      </TableHeader>
      <TableBody>
        <TableRow
          selected={selected}
          inactive={inactive}
          {...(onActivate ? { onActivate } : {})}
          {...(tabIndex !== undefined ? { tabIndex } : {})}
        >
          <TableCell rowHeader fixed>
            <a href="/ana">Ana Pérez</a>
          </TableCell>
          <TableCell numeric>$ 169.800</TableCell>
          <TableCell>
            <button type="button">Cambiar plan</button>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}

describe('Table (§3.12)', () => {
  it('se publica con caption sr-only como nombre y cabeceras con scope', () => {
    act(() => root.render(<Listado />));
    const caption = q<HTMLElement>('caption');

    expect(caption.className).toContain('sr-only');
    expect(caption.textContent).toBe('Listado de suscriptores');
    expect(q('table').className).toContain('border-separate');
    expect(
      Array.from(container.querySelectorAll('thead th')).every(
        (th) => th.getAttribute('scope') === 'col',
      ),
    ).toBe(true);
    // La primera celda de la fila es th scope="row".
    expect(q('tbody th').getAttribute('scope')).toBe('row');
  });

  it('la cabecera va en versalitas con espaciado por CSS, sin mayúsculas en el texto (v2.53)', () => {
    act(() => root.render(<Listado />));
    const th = q<HTMLElement>('thead th');

    expect(th.className).toMatch(/\btext-xs\b/);
    // Peso 500 y `tracking-wide`: con 600 y `tracking-widest` la tabla de routers se ensanchaba 109 px y desbordaba a 1280 px.
    expect(th.className).toContain('font-medium');
    expect(th.className).not.toContain('font-semibold');
    expect(th.className).toContain('uppercase');
    expect(th.className).toContain('tracking-wide');
    expect(th.className).not.toContain('tracking-widest');
    expect(th.textContent).not.toBe(th.textContent?.toUpperCase());
  });

  it('la densidad cómoda es la predeterminada y la compacta viaja por data-density', () => {
    act(() => root.render(<Listado />));
    expect(q('table').getAttribute('data-density')).toBe('comfy');
    expect(q('tbody tr').className).toContain('h-14');
    expect(q('tbody tr').className).toContain('group-data-[density=compact]/table:h-10');

    act(() =>
      root.render(
        <Table caption="Reporte" density="compact">
          <TableBody>
            <TableRow>
              <TableCell>x</TableCell>
            </TableRow>
          </TableBody>
        </Table>,
      ),
    );
    expect(q('table').getAttribute('data-density')).toBe('compact');
  });

  it('la columna fija declara su ancho, el relleno de scroll y la sombra solo con desplazamiento', () => {
    act(() => root.render(<Listado />));
    const scroller = q<HTMLElement>('.group\\/scroller');
    const cell = q<HTMLElement>('tbody th');

    expect(scroller.className).toContain('scroll-pl-72');
    expect(cell.className).toContain('sticky');
    expect(cell.className).toContain('left-0');
    expect(cell.className).toContain('min-w-72');
    expect(cell.className).toContain('max-w-72');
    expect(cell.className).toContain('bg-inherit');
    expect(cell.className).toContain('group-data-[scrolled=true]/scroller');
    expect(scroller.getAttribute('data-scrolled')).toBe('false');

    scroller.scrollLeft = 24;
    act(() => {
      scroller.dispatchEvent(new Event('scroll'));
    });
    expect(scroller.getAttribute('data-scrolled')).toBe('true');
    scroller.scrollLeft = 0;
    act(() => {
      scroller.dispatchEvent(new Event('scroll'));
    });
    expect(scroller.getAttribute('data-scrolled')).toBe('false');
  });

  it('con cabecera fija es una región con nombre y enfocable; la fija sube a z-30', () => {
    act(() =>
      root.render(
        <>
          <h3 id="recaudo">Recaudo por zona y mes</h3>
          <Table
            caption="Recaudo por zona y mes, en millones de pesos"
            fixedHead
            regionLabelledBy="recaudo"
            fixedColumn="narrow"
            wide
          >
            <TableHeader>
              <tr>
                <TableHead fixed>Zona</TableHead>
                <TableHead align="right">Enero</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell rowHeader fixed>
                  Norte
                </TableCell>
                <TableCell numeric>120</TableCell>
              </TableRow>
            </TableBody>
            <TableFooter>
              <tr>
                <TableCell rowHeader fixed>
                  Total
                </TableCell>
                <TableCell numeric>120</TableCell>
              </tr>
            </TableFooter>
          </Table>
        </>,
      ),
    );
    const region = q<HTMLElement>('[role="region"]');
    const [fixedHead, otherHead] = Array.from(container.querySelectorAll('thead th'));

    expect(region.getAttribute('aria-labelledby')).toBe('recaudo');
    expect(region.tabIndex).toBe(0);
    expect(region.className).toContain('max-h-80');
    expect(region.className).toContain('scroll-pl-40');
    expect(q('table').className).toContain('min-w-256');
    expect(fixedHead!.className).toContain('z-30');
    expect(otherHead!.className).toContain('z-20');
    expect(otherHead!.className).toContain('sticky');
    // Pie de totales: th de fila con fondo y borde propios; la columna fija no hereda del tr.
    const total = q<HTMLElement>('tfoot th');
    expect(total.getAttribute('scope')).toBe('row');
    expect(total.className).toContain('bg-iwana-surface-soft');
    expect(total.className).toContain('border-t');
    expect(total.className).not.toContain('bg-inherit');
    expect(q('tfoot td').className).toContain('font-semibold');
  });

  it('las cifras van a la derecha en mono tabular', () => {
    act(() => root.render(<Listado />));
    const money = q<HTMLElement>('tbody td');
    expect(money.className).toContain('text-right');
    expect(money.className).toContain('font-mono');
    expect(money.className).toContain('tabular-nums');
  });
});

describe('TableCell mono (§3.12, v2.38 d.2)', () => {
  it('suma font-mono tabular-nums sin alinear a la derecha; sin mono no hay font-mono', () => {
    act(() =>
      root.render(
        <Table caption="Códigos">
          <TableBody>
            <TableRow>
              <TableCell mono>SKU-001</TableCell>
              <TableCell>Normal</TableCell>
            </TableRow>
          </TableBody>
        </Table>,
      ),
    );
    const [mono, plain] = Array.from(container.querySelectorAll<HTMLElement>('tbody td'));
    expect(mono!.className).toContain('font-mono');
    expect(mono!.className).toContain('tabular-nums');
    expect(mono!.className).not.toContain('text-right');
    expect(plain!.className).not.toContain('font-mono');
  });
});

describe('TableSortableHead (ADR-065 §17-22)', () => {
  const head = (index: number) => container.querySelectorAll('thead th')[index] as HTMLElement;
  const sortButton = (index: number) => head(index).querySelector('button')!;

  it('el botón de la cabecera ordenable repite la receta del encabezado (mayúsculas y tracking)', () => {
    act(() => root.render(<Listado />));
    const plain = q<HTMLElement>('thead th:nth-child(3)');
    expect(plain.className).toContain('uppercase');
    expect(plain.className).toContain('tracking-wide');
    for (const index of [0, 1]) {
      const button = q<HTMLElement>(`thead th:nth-child(${index + 1}) button`);
      expect(button.className).toContain('uppercase');
      expect(button.className).toContain('tracking-wide');
    }
  });

  it('emite aria-sort none en las ordenables inactivas y nombra la acción siguiente', () => {
    act(() => root.render(<Listado />));

    expect(head(0).getAttribute('aria-sort')).toBe('none');
    expect(sortButton(0).getAttribute('aria-label')).toBe('Ordenar por Nombre, ascendente');
    // La columna de acciones es un th plano, sin botón ni aria-sort.
    expect(head(2).querySelector('button')).toBeNull();
    expect(head(2).hasAttribute('aria-sort')).toBe(false);
  });

  it('cicla ascendente, descendente y orden por defecto; solo una columna queda activa', () => {
    act(() => root.render(<Listado />));

    act(() => sortButton(0).click());
    expect(head(0).getAttribute('aria-sort')).toBe('ascending');
    expect(sortButton(0).getAttribute('aria-label')).toBe('Ordenar por Nombre, descendente');
    expect(sortButton(0).className).toContain('font-semibold');

    act(() => sortButton(1).click());
    expect(head(0).getAttribute('aria-sort')).toBe('none');
    expect(head(1).getAttribute('aria-sort')).toBe('ascending');

    act(() => sortButton(1).click());
    expect(head(1).getAttribute('aria-sort')).toBe('descending');
    expect(sortButton(1).getAttribute('aria-label')).toBe('Quitar orden por Saldo');

    act(() => sortButton(1).click());
    expect(head(1).getAttribute('aria-sort')).toBe('none');
  });

  it('informa la elección por callback con el campo y la dirección', () => {
    const onSortChange = jest.fn();
    act(() =>
      root.render(
        <Table caption="Reporte">
          <TableHeader>
            <tr>
              <TableSortableHead field="name" activeSort={null} onSortChange={onSortChange}>
                Nombre
              </TableSortableHead>
            </tr>
          </TableHeader>
        </Table>,
      ),
    );
    act(() => sortButton(0).click());
    expect(onSortChange).toHaveBeenCalledWith({ by: 'name', dir: 'asc' });
  });

  it('es un botón nativo: se activa con teclado y el foco va con anillo interior', () => {
    act(() => root.render(<Listado />));
    const button = sortButton(0);

    expect(button.tagName).toBe('BUTTON');
    expect(button.type).toBe('button');
    expect(button.className).toContain('focus-visible:ring-inset');
    expect(button.className).toContain('pointer-coarse:h-11');
    expect(button.className).toContain('pointer-coarse:min-w-11');
  });

  it('con la tabla cargando deshabilita el orden', () => {
    act(() =>
      root.render(
        <Table caption="Reporte" busy busyLabel="Cargando suscriptores…">
          <TableHeader>
            <tr>
              <TableSortableHead field="name" activeSort={null} onSortChange={() => undefined}>
                Nombre
              </TableSortableHead>
            </tr>
          </TableHeader>
        </Table>,
      ),
    );
    expect(sortButton(0).disabled).toBe(true);
  });
});

describe('TableRow (§3.12 «Estados de fila»)', () => {
  it('en reposo tiene fondo opaco con hover y no es focusable ni lleva role', () => {
    act(() => root.render(<Listado />));
    const row = q<HTMLElement>('tbody tr');

    expect(row.className).toContain('bg-white');
    expect(row.className).toContain('hover:bg-iwana-surface-soft');
    expect(row.className).toContain('dark:bg-dark-surface-2');
    expect(row.hasAttribute('tabindex')).toBe(false);
    expect(row.hasAttribute('role')).toBe(false);
    expect(row.hasAttribute('aria-selected')).toBe(false);
  });

  it('seleccionada: aria-selected, fondo opaco del token y sin cambio en hover', () => {
    act(() => root.render(<Listado selected />));
    const row = q<HTMLElement>('tbody tr');

    expect(row.getAttribute('aria-selected')).toBe('true');
    expect(row.className).toContain('bg-(--color-row-selected)');
    expect(row.className).not.toContain('hover:bg-iwana-surface-soft');
  });

  it('es el grupo `row` del `link` de la fila seleccionada (v2.38, d.1)', () => {
    act(() => root.render(<Listado selected />));
    expect(q<HTMLElement>('tbody tr').className).toContain('group/row');
  });

  it('una fila selectable no seleccionada declara aria-selected false', () => {
    act(() =>
      root.render(
        <Table caption="Reporte">
          <TableBody>
            <TableRow selected={false}>
              <TableCell>x</TableCell>
            </TableRow>
          </TableBody>
        </Table>,
      ),
    );
    expect(q('tbody tr').getAttribute('aria-selected')).toBe('false');
  });

  it('inactiva: atenúa las celdas con escalón de token, no con opacidad', () => {
    act(() => root.render(<Listado inactive />));
    const row = q<HTMLElement>('tbody tr');

    expect(row.className).toContain('[&_td]:text-iwana-neutral-700');
    expect(row.className).not.toContain('opacity');
  });

  it('el clic abre el detalle salvo sobre enlace, botón o casilla', () => {
    const onActivate = jest.fn();
    act(() => root.render(<Listado onActivate={onActivate} />));

    expect(q('tbody tr').className).toContain('cursor-pointer');
    act(() => q<HTMLElement>('tbody td').click());
    expect(onActivate).toHaveBeenCalledTimes(1);

    const link = q<HTMLAnchorElement>('tbody a');
    link.addEventListener('click', (event) => event.preventDefault());
    act(() => link.click());
    act(() => q<HTMLElement>('tbody button').click());
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('un clic en contenido de la fila montado en un portal no abre el detalle', () => {
    const onActivate = jest.fn();
    const onClick = jest.fn();
    act(() =>
      root.render(
        <Table caption="Listado">
          <TableBody>
            <TableRow onActivate={onActivate} onClick={onClick}>
              <TableCell>
                {createPortal(<div data-testid="menu">Suspender</div>, document.body)}
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>,
      ),
    );
    act(() => document.querySelector<HTMLElement>('[data-testid="menu"]')!.click());

    // El evento sube por React hasta la fila, pero no activa.
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('una fila sin detalle no es clicable', () => {
    act(() => root.render(<Listado />));
    expect(q('tbody tr').className).not.toContain('cursor-pointer');
  });

  it('v2.41 §3.41.12: con onActivate y foco por código lleva el contorno del token focus y no es tab stop', () => {
    act(() => root.render(<Listado onActivate={jest.fn()} tabIndex={-1} />));
    const row = q<HTMLElement>('tbody tr');

    expect(row.getAttribute('tabindex')).toBe('-1');
    expect(row.className).toContain('focus-visible:ring-2');
    expect(row.className).toContain('focus-visible:ring-focus');
    expect(row.className).toContain('focus-visible:outline-none');
    // Hacia dentro (v2.42): fuera de la fila el contenedor recorta los lados y la fila siguiente tapa el inferior.
    expect(row.className).toContain('focus-visible:ring-inset');

    // La fila activa de un recorrido con flechas (tabIndex 0) conserva el mismo contorno.
    act(() => root.render(<Listado onActivate={jest.fn()} tabIndex={0} />));
    expect(q('tbody tr').className).toContain('focus-visible:ring-focus');
  });

  it('v2.41 §3.41.12: sin onActivate o sin tabIndex no añade contorno', () => {
    act(() => root.render(<Listado tabIndex={-1} />));
    expect(q('tbody tr').className).not.toContain('focus-visible:ring');

    act(() => root.render(<Listado onActivate={jest.fn()} />));
    expect(q('tbody tr').className).not.toContain('focus-visible:ring');
    expect(q('tbody tr').hasAttribute('tabindex')).toBe(false);
  });
});

describe('Table cargando y fila de grupo', () => {
  it('cargando: cuerpo aria-busy con cursor-progress, status anunciado y filas skeleton aria-hidden', () => {
    act(() =>
      root.render(
        <Table caption="Listado" busy busyLabel="Cargando suscriptores…">
          <TableBody>
            <TableSkeletonRows columns={4} identity selectable />
          </TableBody>
        </Table>,
      ),
    );

    expect(q('tbody').getAttribute('aria-busy')).toBe('true');
    expect(q('tbody').className).toContain('cursor-progress');
    expect(q('[role="status"]').textContent).toBe('Cargando suscriptores…');
    const rows = container.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(6);
    expect(rows[0]!.getAttribute('aria-hidden')).toBe('true');
    // Sin opacidad: la señal es el cursor y el anuncio.
    expect(container.innerHTML).not.toContain('opacity');
  });

  it('sin carga el status queda en el árbol vacío y el cuerpo no es busy', () => {
    act(() =>
      root.render(
        <Table caption="Listado" busyLabel="Cargando suscriptores…">
          <TableBody />
        </Table>,
      ),
    );
    expect(q('[role="status"]').textContent).toBe('');
    expect(q('tbody').hasAttribute('aria-busy')).toBe(false);
  });

  it('la fila de grupo es un th colgroup con el conteo atenuado', () => {
    act(() =>
      root.render(
        <Table caption="Reportes por área">
          <TableBody>
            <TableGroupRow colSpan={4} count="2 reportes">
              Cobranza
            </TableGroupRow>
          </TableBody>
        </Table>,
      ),
    );
    const th = q<HTMLTableCellElement>('th');

    expect(th.getAttribute('scope')).toBe('colgroup');
    expect(th.colSpan).toBe(4);
    expect(th.textContent).toBe('Cobranza2 reportes');
    expect(th.className).toContain('bg-iwana-surface-soft');
    expect(th.querySelector('span')?.className).toContain('font-normal');
  });
});

describe('Estados del listado (§3.15)', () => {
  const resource = { singular: 'suscriptor', plural: 'suscriptores' };

  it('vacío y sin resultados reemplazan al cuerpo con EmptyState embebido y sin pie', () => {
    act(() =>
      root.render(
        <>
          <EmptyState
            variant="embedded"
            title="No se encontraron resultados"
            message="Ajusta la búsqueda o limpia los filtros para ver otros suscriptores."
          />
          <TablePager
            page={1}
            pageCount={0}
            onPageChange={() => undefined}
            from={0}
            to={0}
            total={0}
            resource={resource}
          />
        </>,
      ),
    );
    expect(container.textContent).toContain('No se encontraron resultados');
    expect(container.querySelector('table')).toBeNull();
    expect(container.querySelector('nav')).toBeNull();
  });

  it('error reemplaza al cuerpo con un aviso de rol alert y reintento', () => {
    const onRetry = jest.fn();
    act(() =>
      root.render(
        <ErrorState
          message="No fue posible cargar los suscriptores."
          retryLabel="Reintentar"
          onRetry={onRetry}
        />,
      ),
    );
    expect(q('[role="alert"]').textContent).toContain('No fue posible cargar los suscriptores.');
    act(() => q<HTMLButtonElement>('button').click());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('TableSortableHead size="lg" (v2.39, A)', () => {
  const renderHead = (size?: 'md' | 'lg') =>
    act(() =>
      root.render(
        <Table caption="Empresas">
          <TableHeader>
            <TableRow>
              <TableSortableHead
                field="name"
                activeSort={null}
                onSortChange={() => undefined}
                {...(size ? { size } : {})}
              >
                Nombre
              </TableSortableHead>
            </TableRow>
          </TableHeader>
        </Table>,
      ),
    );

  it('lg: el botón mide h-11 min-w-11 con cualquier puntero', () => {
    renderHead('lg');
    const cls = q<HTMLButtonElement>('th button').className;
    expect(cls).toMatch(/(?<![:-])h-11\b/);
    expect(cls).toMatch(/(?<![:-])min-w-11\b/);
  });

  it('sin size conserva 44 solo con puntero grueso', () => {
    renderHead();
    const cls = q<HTMLButtonElement>('th button').className;
    expect(cls).toContain('pointer-coarse:h-11 pointer-coarse:min-w-11');
    expect(cls).not.toMatch(/(?<![:-])h-11\b/);
  });
});
