// apps/portal/src/components/operations/ExecutionOrdersTable.spec.tsx
// Tabla operativa de la bandeja de OT — contrato de componente
// docs/specs/2026-09-13-mod11-operaciones-tablas-operativas-contrato-componente.md
// v1.0 (congelado). Cubre CA-05 (un solo pie elegido por
// `meta.capabilities.randomAccess` — un único ternario), CA-01 (listado de OT)
// y CA-10 (§8.1: encabezados no ordenables mientras `sortableFields` esté
// vacío; prohibido `TableSortableHead`).
// Ola 4: la tabla es `Table*` del DS y bajo `md` la misma lista se pinta como
// `DataList`; en jsdom ambas están en el árbol (el CSS oculta una), así que los
// casos de la tabla consultan dentro de ella y los de la tarjeta, dentro de la lista.
import type { ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  addCivilDays,
  ExecutionOrderResult,
  ExecutionOrderStatus,
  WfmWorkType,
} from '@iwana/shared';
import type { ExecutionOrderListItem } from '@/lib/api-client';
import { toZonedIso, todayKey } from '@/lib/agenda-time';
import { ExecutionOrdersTable } from './ExecutionOrdersTable';

const COMPANY_ZONE = 'America/Bogota';
import type { OperationsTablePagination } from './operations-table-pagination';

jest.mock('@/components/shared/company-zone', () =>
  require('@/components/shared/company-zone.test-double').companyZoneDouble(),
);

type OrderOverrides = Partial<Omit<ExecutionOrderListItem, 'result' | 'assignee'>> & {
  result?: ExecutionOrderListItem['result'] | undefined;
  assignee?: ExecutionOrderListItem['assignee'] | undefined;
};

function buildOrder(overrides: OrderOverrides = {}): ExecutionOrderListItem {
  return {
    id: 'eo-001',
    number: 'OT-0001',
    status: ExecutionOrderStatus.ASSIGNED,
    result: undefined,
    workType: WfmWorkType.INSTALLATION,
    schedule: {
      eventId: 'event-001',
      window: {
        startAt: '2026-09-13T14:00:00.000Z',
        endAt: '2026-09-13T16:00:00.000Z',
      },
    },
    assignee: { type: 'TECHNICIAN', id: 'tech-001', displayLabel: 'Carlos López' },
    customerDisplayLabel: 'Cliente Ejemplo',
    municipality: 'Bogotá',
    ticketId: null,
    taskId: null,
    visitRequestId: null,
    createdAt: '2026-09-13T10:00:00.000Z',
    updatedAt: '2026-09-13T10:00:00.000Z',
    ...overrides,
  } as ExecutionOrderListItem;
}

const pagedPagination: OperationsTablePagination = {
  randomAccess: true,
  page: 2,
  pageCount: 3,
  pageSize: 20,
  onPageChange: jest.fn(),
  onPageSizeChange: jest.fn(),
};

const loadMorePagination: OperationsTablePagination = {
  randomAccess: false,
  hasMore: true,
  onLoadMore: jest.fn(),
};

const tableName = 'Bandeja de órdenes de trabajo';
const getTable = () => within(screen.getByRole('table', { name: tableName }));
const getList = () => within(screen.getByRole('list', { name: 'Órdenes de trabajo' }));

function renderTable(props: Partial<ComponentProps<typeof ExecutionOrdersTable>> = {}) {
  return render(
    <ExecutionOrdersTable
      orders={[buildOrder()]}
      total={45}
      isLoading={false}
      from={21}
      to={40}
      onOpenRow={jest.fn()}
      pagination={pagedPagination}
      {...props}
    />,
  );
}

describe('ExecutionOrdersTable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('pinta las 6 columnas (Orden funde tipo de trabajo; Estado, una sola etiqueta) y sus datos', () => {
    renderTable();

    expect(getTable().getAllByRole('columnheader')).toHaveLength(6);
    for (const header of [
      'Orden',
      'Estado',
      'Ventana planificada',
      'Asignado a',
      'Cliente',
      'Municipio',
    ]) {
      expect(getTable().getByRole('columnheader', { name: header })).toBeInTheDocument();
    }

    expect(getTable().getByRole('button', { name: 'OT-0001' })).toBeInTheDocument();
    expect(getTable().getByText('Asignada')).toBeInTheDocument();
    expect(getTable().getByText('Instalación')).toBeInTheDocument();
    expect(getTable().getByText('Carlos López')).toBeInTheDocument();
    expect(getTable().getByText('Cliente Ejemplo')).toBeInTheDocument();
    expect(getTable().getByText('Bogotá')).toBeInTheDocument();
  });

  it('sin municipio pinta «—» (contrato §7.2)', () => {
    renderTable({
      orders: [buildOrder({ result: undefined, municipality: null })],
    });

    // El municipio vacío sigue en «—».
    const row = getTable().getByRole('row', { name: /OT-0001/ });
    const cells = within(row).getAllByRole('cell');
    expect(within(cells[5] as HTMLElement).getByText('—')).toBeInTheDocument();
    expect(getTable().getAllByText('—')).toHaveLength(1);
    expect(screen.queryByText('Resultado:')).not.toBeInTheDocument();
  });

  // CA-9 (spec 2027-01-01 §5.2): una sola etiqueta en tabla y tarjeta.
  it.each([
    [ExecutionOrderStatus.CREATED, undefined, false, 'Creada'],
    [ExecutionOrderStatus.ASSIGNED, undefined, false, 'Asignada'],
    [ExecutionOrderStatus.EN_ROUTE, undefined, false, 'En ruta'],
    [ExecutionOrderStatus.IN_PROGRESS, undefined, false, 'En progreso'],
    [ExecutionOrderStatus.BLOCKED, undefined, false, 'Bloqueada'],
    [ExecutionOrderStatus.COMPLETED, ExecutionOrderResult.EXECUTED, false, 'Ejecutada'],
    [
      ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
      ExecutionOrderResult.EXECUTED_WITH_OBSERVATIONS,
      false,
      'Ejecutada con observaciones',
    ],
    [
      ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
      ExecutionOrderResult.REQUIRES_FOLLOW_UP,
      false,
      'Requiere seguimiento',
    ],
    [ExecutionOrderStatus.NOT_EXECUTED, ExecutionOrderResult.NOT_EXECUTED, false, 'No ejecutada'],
    [ExecutionOrderStatus.CANCELLED, ExecutionOrderResult.CANCELLED, false, 'Cancelada'],
    [ExecutionOrderStatus.CANCELLED, ExecutionOrderResult.CANCELLED, true, 'Anulada'],
  ])('%s con resultado %s (anulada: %s) dice solo «%s»', (status, result, annulled, label) => {
    renderTable({ orders: [buildOrder({ status, result, annulled })] });

    const row = getTable().getByRole('row', { name: /OT-0001/ });
    expect(within(row).getAllByRole('cell')[1]).toHaveTextContent(new RegExp(`^${label}$`));
    expect(getList().getByText(label)).toBeInTheDocument();
    expect(getList().queryAllByText(label)).toHaveLength(1);
    expect(screen.queryByText('Resultado:')).not.toBeInTheDocument();
  });

  describe('ventana nula (E4, contrato v1.2 §7.2 col. 5)', () => {
    function windowCellOf(status: ExecutionOrderStatus): HTMLElement {
      renderTable({
        orders: [buildOrder({ status, schedule: { eventId: null, window: null } })],
      });
      const row = getTable().getByRole('row', { name: /OT-0001/ });
      return within(row).getAllByRole('cell')[2] as HTMLElement;
    }

    it.each([
      ExecutionOrderStatus.CREATED,
      ExecutionOrderStatus.ASSIGNED,
      ExecutionOrderStatus.EN_ROUTE,
      ExecutionOrderStatus.IN_PROGRESS,
      ExecutionOrderStatus.BLOCKED,
    ])('estado abierto %s sin ventana pinta «Por programar»', (status) => {
      const cell = windowCellOf(status);

      expect(cell).toHaveTextContent(/^Por programar$/);
      expect(cell).not.toHaveTextContent('—');
    });

    it.each([
      ExecutionOrderStatus.COMPLETED,
      ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
      ExecutionOrderStatus.NOT_EXECUTED,
      ExecutionOrderStatus.CANCELLED,
    ])('estado terminal %s sin ventana pinta «Sin ventana planificada»', (status) => {
      const cell = windowCellOf(status);

      expect(cell).toHaveTextContent(/^Sin ventana planificada$/);
      expect(cell).not.toHaveTextContent('—');
    });

    it('los estados textuales no usan mono técnico (solo las fechas)', () => {
      const open = windowCellOf(ExecutionOrderStatus.CREATED);
      expect(open.querySelector('.font-mono')).toBeNull();
      expect(open.querySelector('.text-xs')).toBeNull();

      cleanup();
      const terminal = windowCellOf(ExecutionOrderStatus.CANCELLED);
      expect(terminal.querySelector('.font-mono')).toBeNull();
    });

    it('con ventana conserva el intervalo exacto en el aviso y el mono técnico, sin texto de estado', () => {
      const onOpenRow = jest.fn();
      renderTable({
        onOpenRow,
        orders: [buildOrder({ status: ExecutionOrderStatus.CREATED })],
      });

      const row = getTable().getByRole('row', { name: /OT-0001/ });
      const cell = within(row).getAllByRole('cell')[2] as HTMLElement;
      // La ventana se pinta en la zona de la empresa (Bogotá en estas pruebas), no en la del navegador.
      const fmt = new Intl.DateTimeFormat('es-CO', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: COMPANY_ZONE,
      });
      const label = 'Consultar ventana de trabajo de OT-0001';
      fireEvent.click(within(cell).getByRole('button', { name: label }));
      expect(screen.getByRole('dialog', { name: label })).toHaveTextContent(
        `${fmt.format(new Date('2026-09-13T14:00:00.000Z'))} – ${fmt.format(new Date('2026-09-13T16:00:00.000Z'))}`,
      );
      expect(cell).toHaveTextContent(fmt.format(new Date('2026-09-13T14:00:00.000Z')));
      expect(cell.querySelector('.font-mono')).not.toBeNull();
      expect(cell).not.toHaveTextContent('Por programar');
      expect(cell).not.toHaveTextContent('Sin ventana planificada');
      expect(onOpenRow).not.toHaveBeenCalled();
    });

    it('pinta el orden recibido del servidor: sin ventana primero, sin reordenar localmente', () => {
      renderTable({
        orders: [
          buildOrder({
            id: 'eo-a',
            number: 'OT-A',
            status: ExecutionOrderStatus.CREATED,
            schedule: { eventId: null, window: null },
          }),
          buildOrder({ id: 'eo-b', number: 'OT-B' }),
          buildOrder({
            id: 'eo-c',
            number: 'OT-C',
            status: ExecutionOrderStatus.CANCELLED,
            schedule: { eventId: null, window: null },
          }),
          buildOrder({
            id: 'eo-d',
            number: 'OT-D',
            schedule: {
              eventId: 'event-d',
              window: { startAt: '2026-01-01T14:00:00.000Z', endAt: '2026-01-01T16:00:00.000Z' },
            },
          }),
        ],
      });

      const numbers = getTable()
        .getAllByRole('button', { name: /^OT-/ })
        .map((button) => button.textContent);
      expect(numbers).toEqual(['OT-A', 'OT-B', 'OT-C', 'OT-D']);
    });
  });

  it('sin asignado pinta «Sin asignar» (pool)', () => {
    renderTable({ orders: [buildOrder({ assignee: undefined })] });

    expect(getTable().getByText('Sin asignar')).toBeInTheDocument();
  });

  it('formatea la ventana planificada con su fecha de inicio (y fin si difiere)', () => {
    const expected = new Intl.DateTimeFormat('es-CO', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: COMPANY_ZONE,
    });
    const start = expected.format(new Date('2026-09-13T14:00:00.000Z'));

    renderTable();
    expect(getTable().getByText(new RegExp(escapeRegExp(start)))).toBeInTheDocument();
    cleanup();

    renderTable({
      orders: [
        buildOrder({
          schedule: {
            eventId: 'event-002',
            window: {
              startAt: '2026-09-14T14:00:00.000Z',
              endAt: '2026-09-14T14:00:00.000Z',
            },
          },
        }),
      ],
    });
    expect(
      getTable().getAllByText(
        new RegExp(escapeRegExp(expected.format(new Date('2026-09-14T14:00:00.000Z')))),
      ).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('ventana de hoy o mañana: día relativo y hora (spec 2026-11-19 §3 E)', () => {
    // «Hoy» y «Mañana» son los de la empresa, no los del navegador.
    const todayDay = todayKey(COMPANY_ZONE);
    const today = new Date(toZonedIso(todayDay, '14:00', COMPANY_ZONE) as string);
    const tomorrow = new Date(
      toZonedIso(addCivilDays(todayDay, 1), '09:00', COMPANY_ZONE) as string,
    );
    renderTable({
      orders: [
        buildOrder({
          id: 'eo-hoy',
          number: 'OT-HOY',
          schedule: {
            eventId: 'e1',
            window: { startAt: today.toISOString(), endAt: today.toISOString() },
          },
        }),
        buildOrder({
          id: 'eo-manana',
          number: 'OT-MANANA',
          schedule: {
            eventId: 'e2',
            window: { startAt: tomorrow.toISOString(), endAt: tomorrow.toISOString() },
          },
        }),
      ],
    });

    expect(getTable().getByText('Hoy 14:00')).toBeInTheDocument();
    expect(getTable().getByText('Mañana 9:00')).toBeInTheDocument();
  });

  it('la fila entera abre la consola una sola vez (spec 2026-11-19 §3 D)', async () => {
    const user = userEvent.setup();
    const onOpenRow = jest.fn();
    renderTable({ onOpenRow });

    await user.click(getTable().getByText('Carlos López'));
    expect(onOpenRow).toHaveBeenCalledTimes(1);

    await user.click(getTable().getByRole('button', { name: 'OT-0001' }));
    expect(onOpenRow).toHaveBeenCalledTimes(2);
  });

  it('bajo 768 px la misma lista se lee como tarjetas, sin ancho mínimo (spec 2026-11-19 §3 F, CA-6)', async () => {
    const user = userEvent.setup();
    const onOpenRow = jest.fn();
    const { container } = renderTable({ onOpenRow });

    // La tabla se oculta bajo `md` y la lista de tarjetas solo existe bajo `md`.
    const table = screen.getByRole('table', { name: tableName });
    expect(table.closest('div')?.className).toMatch(/max-md:hidden/);
    expect(table.className).not.toMatch(/(^|\s)min-w-/);
    const list = screen.getByRole('list', { name: 'Órdenes de trabajo' });
    expect(list.parentElement?.className).toMatch(/(^|\s)md:hidden(\s|$)/);
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    // Sin scroll horizontal bajo `md`: el contenedor que scrollea es el de la tabla y está oculto allí.
    expect(
      container.querySelectorAll('[class*="overflow-x-auto"]:not([class*="max-md:hidden"])'),
    ).toHaveLength(0);

    // La tarjeta abre el mismo detalle.
    await user.click(getList().getByRole('button', { name: 'OT-0001' }));
    expect(onOpenRow).toHaveBeenCalledWith(expect.objectContaining({ id: 'eo-001' }));
  });

  it('CA-2: desde md Orden, Estado y Ventana van en una línea y Cliente no se recorta', () => {
    renderTable();

    // Proxy de «≥6 filas a 1440×900» (spec 2026-11-19 §5): la medición real vive en la E2E
    // `portal-operations-bandeja-ot` (CA-2, 6 filas con densidad `comfy`). Cambiar la densidad exige remedir.
    expect(screen.getByRole('table', { name: tableName })).toHaveAttribute('data-density', 'comfy');
    const row = getTable().getByText('Cliente Ejemplo').closest('tr') as HTMLElement;
    const cells = within(row).getAllByRole('cell');
    expect(cells).toHaveLength(6);
    // Orden, Estado y Ventana: una sola línea.
    for (const index of [0, 1, 2]) {
      expect(cells[index]?.className).toMatch(/whitespace-nowrap/);
    }
    // Cliente: ni nowrap ni truncado; su contenido no cambia.
    const clientCell = cells[4] as HTMLElement;
    expect(clientCell.className).not.toMatch(/whitespace-nowrap|truncate|line-clamp/);
    expect(clientCell).toHaveTextContent('Cliente Ejemplo');
  });

  it('P-1: en la tarjeta el fin de la ventana queda visible', () => {
    renderTable();

    const fmt = new Intl.DateTimeFormat('es-CO', {
      hour: 'numeric',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: COMPANY_ZONE,
    });
    const text = `hasta ${fmt.format(new Date('2026-09-13T16:00:00.000Z'))}`;
    const end = getList().getByText(text);
    // Visible bajo 768 px y oculto desde md (allí se consulta en el aviso).
    expect(end.className).toMatch(/(^|\s)md:hidden(\s|$)/);
    expect(end.className).not.toMatch(/sr-only/);
    expect(end.closest('[aria-hidden="true"]')).toBeNull();
  });

  it('P-3: cada dato de la tarjeta lleva su rótulo, sin cambiar el contenido del cliente', () => {
    renderTable({
      orders: [buildOrder({ result: undefined })],
    });

    const item = getList().getByRole('listitem');
    expect(within(item).getByText('Tipo de trabajo: Instalación')).toBeInTheDocument();
    for (const [label, value] of [
      ['Ventana', null],
      ['Asignado a', 'Carlos López'],
      ['Cliente', 'Cliente Ejemplo'],
      ['Municipio', 'Bogotá'],
    ] as const) {
      const term = within(item).getByText(label, { selector: 'dt' });
      expect(term).toBeVisible();
      if (value) expect(term.nextElementSibling).toHaveTextContent(value);
    }
  });

  it('abre el detalle de la fila con el callback onOpenRow (spec §4.6)', async () => {
    const user = userEvent.setup();
    const onOpenRow = jest.fn();
    renderTable({ onOpenRow });

    await user.click(getTable().getByRole('button', { name: 'OT-0001' }));

    expect(onOpenRow).toHaveBeenCalledWith(expect.objectContaining({ id: 'eo-001' }));
  });

  it('CA-05 / ADR-065 §6: con randomAccess true monta SOLO el pager numerado', () => {
    renderTable({ pagination: pagedPagination });

    expect(screen.getByText('Mostrando 21–40 de 45 órdenes de trabajo')).toBeInTheDocument();
    expect(
      screen.getByRole('navigation', { name: 'Paginación de órdenes de trabajo' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
  });

  it('CA-05 / ADR-065 §6: con randomAccess false monta SOLO «Cargar más»', () => {
    renderTable({ pagination: loadMorePagination, from: 1, to: 20, total: 45 });

    expect(screen.getByRole('button', { name: 'Cargar más' })).toBeInTheDocument();
    expect(
      screen.queryByRole('navigation', { name: 'Paginación de órdenes de trabajo' }),
    ).not.toBeInTheDocument();
  });

  it('el pie pierde el navegador cuando totalPages <= 1 (ADR-065 §5)', () => {
    renderTable({
      pagination: { ...pagedPagination, page: 1, pageCount: 1 },
      from: 1,
      to: 8,
      total: 8,
    });

    expect(screen.getByText('8 órdenes de trabajo')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Siguiente' })).not.toBeInTheDocument();
  });

  it('sin resultados no monta pie (el vacío lo resuelve el contenedor)', () => {
    renderTable({ orders: [], total: 0, pagination: pagedPagination });

    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('navigation', { name: 'Paginación de órdenes de trabajo' }),
    ).not.toBeInTheDocument();
  });

  it('en carga inicial pinta filas skeleton con la forma de la tabla (contrato §6.5)', () => {
    renderTable({ isLoading: true, orders: [] });

    const skeletonRows = document.querySelectorAll('tbody tr');
    expect(skeletonRows.length).toBe(8);
    skeletonRows.forEach((row) => {
      expect(row.getAttribute('aria-hidden')).toBe('true');
      expect(row.querySelectorAll('td')).toHaveLength(6);
    });
  });

  it('en refresco con datos pintados marca aria-busy (sin opacity, contrato §6.5)', () => {
    const { container } = renderTable({ refreshing: true });

    expect(container.querySelector('tbody[aria-busy="true"]')).not.toBeNull();
    expect(getTable().getByText('OT-0001')).toBeInTheDocument();
  });

  it('CA-10 / contrato §8.1: sin aria-sort ni encabezado ordenable con la lista blanca vacía', () => {
    renderTable();

    expect(document.querySelectorAll('th[aria-sort]').length).toBe(0);
    expect(document.querySelectorAll('thead button').length).toBe(0);
  });

  it('marca la fila con el detalle abierto (`activeRowId`)', () => {
    const { container } = renderTable({ activeRowId: 'eo-001' });

    // `selected` del DS: `aria-selected` y fondo opaco propio, también en la tarjeta.
    expect(container.querySelector('tbody tr')).toHaveAttribute('aria-selected', 'true');
    expect(getList().getByRole('listitem').querySelector('article')).toHaveAttribute(
      'data-selected',
      'true',
    );
  });
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
