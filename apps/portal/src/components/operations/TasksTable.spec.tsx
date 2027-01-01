// apps/portal/src/components/operations/TasksTable.spec.tsx
// Tabla operativa de la bandeja de tareas — contrato de componente
// docs/specs/2026-09-13-mod11-operaciones-tablas-operativas-contrato-componente.md
// v1.0 (congelado). Cubre CA-09 (columna «Vence» y sus estados, UX spec §7.3),
// CA-05 (un solo pie por `randomAccess`), CA-10 (§8.1: sin `aria-sort` con la
// lista blanca vacía) y CA-04 (apertura de fila hacia el detalle en URL).
import type { ComponentProps } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TaskPriority, TaskStatus, TaskType } from '@iwana/shared';
import type { OperationalTaskRecord } from '@/lib/api-client';
import {
  setTestCompanyTimeZone,
  setTestCompanyZoneUnavailable,
} from '@/components/shared/company-zone.test-double';
import { TasksTable } from './TasksTable';
import type { OperationsTablePagination } from './operations-table-pagination';

jest.mock('@/components/shared/company-zone', () =>
  require('@/components/shared/company-zone.test-double').companyZoneDouble(),
);

function buildTask(overrides: Partial<OperationalTaskRecord> = {}): OperationalTaskRecord {
  return {
    id: 'task-001',
    taskNumber: 'TSK-0001',
    title: 'Tarea operativa',
    type: TaskType.INTERNAL_OPERATION,
    status: TaskStatus.OPEN,
    priority: TaskPriority.NORMAL,
    recipientLabel: 'Operaciones',
    responsibleRefId: 'user-001',
    responsibleLabel: 'Laura Ruiz',
    createdAt: '2026-09-13T10:00:00.000Z',
    ...overrides,
  } as OperationalTaskRecord;
}

const pagedPagination: OperationsTablePagination = {
  randomAccess: true,
  page: 1,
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

function renderTable(props: Partial<ComponentProps<typeof TasksTable>> = {}) {
  return render(
    <TasksTable
      tasks={[buildTask()]}
      total={45}
      isLoading={false}
      from={1}
      to={20}
      onOpenRow={jest.fn()}
      pagination={pagedPagination}
      {...props}
    />,
  );
}

// La tabla y las tarjetas conviven en jsdom: se alternan por CSS.
const table = () => within(screen.getByRole('table'));
const card = () => within(screen.getByRole('list', { name: 'Tareas' }));
const dueCell = () => document.querySelectorAll('tbody td')[5];

describe('TasksTable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  it('pinta las 6 columnas de la spec, en orden, con número y tipo bajo el título', () => {
    renderTable();

    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Tarea',
      'Estado',
      'Prioridad',
      'Responsable',
      'Destinatario',
      'Vence',
    ]);

    expect(table().getByText('TSK-0001')).toHaveClass('whitespace-nowrap', 'font-mono');
    expect(table().getByRole('button', { name: 'Tarea operativa' })).toBeInTheDocument();
    expect(table().getByText('Operación interna')).toBeInTheDocument();
    expect(table().getByText('Laura Ruiz')).toBeInTheDocument();
    expect(table().getByText('Operaciones')).toBeInTheDocument();
  });

  it('estado y prioridad van con texto e icono', () => {
    renderTable({
      tasks: [buildTask({ status: TaskStatus.BLOCKED, priority: TaskPriority.URGENT })],
    });

    for (const label of ['Bloqueada', 'Urgente']) {
      const [first] = table().getAllByText(label);
      expect(first?.querySelector('svg')).not.toBeNull();
    }
  });

  it('sin nombre del responsable no muestra el identificador', () => {
    const userId = '6f1c2b4e-9a3d-4c7e-8f21-5b0d9e4a7c13';
    const { container } = renderTable({
      tasks: [buildTask({ responsibleRefId: userId, responsibleLabel: null })],
    });

    expect(table().getByText('Responsable asignado')).toBeInTheDocument();
    expect(card().getByText('Responsable asignado')).toBeInTheDocument();
    expect(container.innerHTML).not.toContain(userId);
  });

  it('bajo md la misma tarea es una tarjeta con sus datos y abre el detalle', async () => {
    const user = userEvent.setup();
    const onOpenRow = jest.fn();
    renderTable({ onOpenRow, tasks: [buildTask({ recipientType: 'SUBSCRIBER' as never })] });

    for (const text of ['TSK-0001', 'Abierta', 'Normal', 'Laura Ruiz', 'Suscriptor', 'Sin fecha']) {
      expect(card().getByText(text)).toBeInTheDocument();
    }
    await user.click(card().getByRole('button', { name: 'Tarea operativa' }));
    expect(onOpenRow).toHaveBeenCalledWith(expect.objectContaining({ id: 'task-001' }));
  });

  it('un clic en cualquier celda abre el detalle', async () => {
    const user = userEvent.setup();
    const onOpenRow = jest.fn();
    renderTable({ onOpenRow });

    await user.click(table().getByText('Laura Ruiz'));

    expect(onOpenRow).toHaveBeenCalledTimes(1);
  });

  it('el destinatario «NOC» guardado y el de etiqueta nula se ven con el nombre vigente del área', () => {
    renderTable({
      tasks: [
        buildTask({
          id: 'task-noc',
          title: 'Tarea antigua',
          recipientType: 'INTERNAL_AREA',
          recipientRefId: 'noc-area',
          recipientLabel: 'NOC',
        } as never),
        buildTask({
          id: 'task-agenda',
          title: 'Visita de agenda',
          recipientType: 'INTERNAL_AREA',
          recipientRefId: 'operations-area',
          recipientLabel: null,
        } as never),
      ],
    });

    expect(table().getByText('Monitoreo operativo')).toBeInTheDocument();
    expect(table().getByText('Operaciones')).toBeInTheDocument();
    expect(screen.queryByText('NOC')).not.toBeInTheDocument();
  });

  it('abre el detalle de la tarea con el callback onOpenRow (spec §4.6)', async () => {
    const user = userEvent.setup();
    const onOpenRow = jest.fn();
    renderTable({ onOpenRow });

    await user.click(table().getByRole('button', { name: 'Tarea operativa' }));

    expect(onOpenRow).toHaveBeenCalledWith(expect.objectContaining({ id: 'task-001' }));
  });

  describe('columna «Vence» (UX spec §7.3)', () => {
    const NOW = new Date('2026-09-13T15:00:00.000Z');

    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(NOW);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    afterEach(() => {
      setTestCompanyTimeZone(null);
      setTestCompanyZoneUnavailable(false);
    });

    it('«Hoy» y «Mañana» son los de la empresa, no los del navegador', () => {
      // 23:30 UTC del 14 son las 01:30 del 15 en Madrid (UTC+2) y las 18:30 del 14 en Bogotá:
      // con el día de Bogotá esta tarea sería «Mañana»; en Madrid ya es «Hoy».
      setTestCompanyTimeZone('Europe/Madrid');
      jest.setSystemTime(new Date('2026-09-14T23:30:00.000Z'));
      renderTable({ tasks: [buildTask({ dueAt: '2026-09-15T14:00:00.000Z' })] });

      expect(table().getByText('Hoy · 4:00 p. m.')).toBeInTheDocument();
    });

    it('a las 20:00 de Bogotá «hoy» sigue siendo el día de Bogotá, no el de UTC', () => {
      // 01:00 UTC del 14 son las 20:00 del 13 en Bogotá (la empresa de la prueba).
      jest.setSystemTime(new Date('2026-09-14T01:00:00.000Z'));
      renderTable({
        tasks: [
          // 18:00 del 13 en Bogotá: con el día de UTC estaría «Vencida».
          buildTask({ id: 'task-hoy', title: 'Tarea de hoy', dueAt: '2026-09-13T23:00:00.000Z' }),
          // 09:00 del 14 en Bogotá: con el día de UTC sería «Hoy».
          buildTask({
            id: 'task-manana',
            title: 'Tarea de mañana',
            dueAt: '2026-09-14T14:00:00.000Z',
          }),
        ],
      });

      expect(table().getByText('Hoy · 6:00 p. m.')).toBeInTheDocument();
      expect(table().getByText('Mañana · 9:00 a. m.')).toBeInTheDocument();
      expect(screen.queryByText(/^Vencida/)).not.toBeInTheDocument();
    });

    it('sin la zona de la empresa no pinta la hora ni compara con la del navegador', () => {
      setTestCompanyZoneUnavailable(true);
      renderTable({ tasks: [buildTask({ dueAt: '2026-09-14T14:00:00.000Z' })] });

      expect(table().getByText('Hora no disponible')).toBeInTheDocument();
      expect(screen.queryByText(/Hoy|Mañana|Vencida/)).not.toBeInTheDocument();
    });

    it('sin fecha límite dice «Sin fecha»', () => {
      renderTable({ tasks: [buildTask({ dueAt: null })] });

      expect(table().getByText('Sin fecha')).toBeInTheDocument();
    });

    it('vencida se señala con «Vencida ·» y texto (nunca solo color)', () => {
      renderTable({
        tasks: [buildTask({ dueAt: new Date(NOW.getTime() - 24 * 60 * 60 * 1000).toISOString() })],
      });

      expect(table().getByText(/^Vencida · /)).toBeInTheDocument();
    });

    it('con vencimiento hoy usa la escala de atención «Hoy ·»', () => {
      renderTable({
        tasks: [buildTask({ dueAt: new Date(NOW.getTime() + 60 * 60 * 1000).toISOString() })],
      });

      expect(table().getByText(/^Hoy · /)).toBeInTheDocument();
    });

    it('con vencimiento mañana usa la señal neutra «Mañana ·»', () => {
      renderTable({
        tasks: [buildTask({ dueAt: new Date(NOW.getTime() + 24 * 60 * 60 * 1000).toISOString() })],
      });

      expect(table().getByText(/^Mañana · /)).toBeInTheDocument();
    });

    it('una fecha futura lejana se pinta neutra, sin señales de vencimiento', () => {
      renderTable({
        tasks: [
          buildTask({ dueAt: new Date(NOW.getTime() + 4 * 24 * 60 * 60 * 1000).toISOString() }),
        ],
      });

      const cell = dueCell();
      expect(cell?.textContent).toBeTruthy();
      expect(cell?.textContent).not.toMatch(/Vencida|Hoy|Mañana/);
    });

    it('una tarea resuelta conserva la fecha sin señal de vencimiento', () => {
      renderTable({
        tasks: [
          buildTask({
            status: TaskStatus.RESOLVED,
            dueAt: new Date(NOW.getTime() - 48 * 60 * 60 * 1000).toISOString(),
          }),
        ],
      });

      const cell = dueCell();
      expect(cell?.textContent).not.toMatch(/Vencida|Hoy|Mañana/);
    });
  });

  it('CA-05 / ADR-065 §6: con randomAccess true monta SOLO el pager numerado', () => {
    renderTable();

    expect(screen.getByText('Mostrando 1–20 de 45 tareas')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Paginación de tareas' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
  });

  it('CA-05 / ADR-065 §6: con randomAccess false monta SOLO «Cargar más»', () => {
    renderTable({ pagination: loadMorePagination });

    expect(screen.getByRole('button', { name: 'Cargar más' })).toBeInTheDocument();
    expect(
      screen.queryByRole('navigation', { name: 'Paginación de tareas' }),
    ).not.toBeInTheDocument();
  });

  it('sin resultados no monta pie (el vacío lo resuelve el contenedor)', () => {
    renderTable({ tasks: [], total: 0 });

    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('navigation', { name: 'Paginación de tareas' }),
    ).not.toBeInTheDocument();
  });

  it('en carga inicial pinta filas skeleton con la forma de la tabla (contrato §6.5)', () => {
    renderTable({ isLoading: true, tasks: [] });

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
    expect(table().getByText('TSK-0001')).toBeInTheDocument();
  });

  it('CA-10 / contrato §8.1: sin aria-sort ni encabezado ordenable con la lista blanca vacía', () => {
    renderTable();

    expect(document.querySelectorAll('th[aria-sort]').length).toBe(0);
    expect(document.querySelectorAll('thead button').length).toBe(0);
  });
});
