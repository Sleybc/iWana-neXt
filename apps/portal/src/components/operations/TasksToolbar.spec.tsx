// Colas, orden y filtros de la bandeja de tareas (spec 2027-01-01 §3).
import type { ComponentProps } from 'react';
import { cleanup, act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey, TaskPriority, TaskStatus, TaskType } from '@iwana/shared';
import { assuranceApi, usersApi } from '@/lib/api-client';
import { TasksToolbar, type TasksToolbarFilters } from './TasksToolbar';

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {},
  assuranceApi: { tickets: { get: jest.fn() } },
  usersApi: { searchForPicker: jest.fn() },
}));

let granted: AccessPermissionKey[] = [];
const mockPermissions = {
  status: 'ready',
  hasPermission: (permission: AccessPermissionKey) => granted.includes(permission),
};
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

const TICKET_ID = '6f1c2b4e-9a3d-4c7e-8f21-5b0d9e4a7c13';

const EMPTY_FILTERS: TasksToolbarFilters = {
  status: '',
  type: '',
  responsibleRefId: '',
  ticketId: '',
  priority: '',
  due: '',
};

function renderToolbar(
  filters: Partial<TasksToolbarFilters> = {},
  props: Partial<ComponentProps<typeof TasksToolbar>> = {},
) {
  const handlers = {
    onQueueChange: jest.fn(),
    onSearchChange: jest.fn(),
    onFilterChange: jest.fn(),
    onClearFilters: jest.fn(),
    onRefresh: jest.fn(),
  };
  render(
    <TasksToolbar
      filters={{ ...EMPTY_FILTERS, ...filters }}
      queue="ALL"
      queueCounts={null}
      sort="createdAt"
      search=""
      responsibleLabel={null}
      hasResults
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

const queues = () => within(screen.getByRole('group', { name: 'Colas de tareas' }));

describe('TasksToolbar', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    granted = [];
    jest.mocked(usersApi.searchForPicker).mockResolvedValue({ data: [], total: 0 } as never);
  });

  it('pinta las colas en orden, sin conteo si no llega, con buscador y sin campo de ticket', () => {
    renderToolbar();

    expect(
      queues()
        .getAllByRole('button')
        .map((chip) => chip.textContent),
    ).toEqual(['Activas', 'Mías', 'Vencidas', 'Vencen hoy', 'Bloqueadas', 'Todas']);
    expect(queues().getByRole('button', { name: 'Todas' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('searchbox', { name: 'Buscar tarea' })).toHaveAttribute(
      'maxlength',
      '100',
    );
    expect(screen.queryByLabelText('Ticket')).not.toBeInTheDocument();
    expect(screen.getByText('Orden: Más recientes primero')).toBeInTheDocument();
  });

  it('con conteos los muestra, incluidos los ceros del servidor', () => {
    renderToolbar(
      {},
      {
        queue: 'ACTIVE',
        sort: 'dueAt',
        queueCounts: { ACTIVE: 18, MINE: 4, OVERDUE: 0, DUE_TODAY: 2, BLOCKED: 1, ALL: 52 },
      },
    );

    expect(
      queues()
        .getAllByRole('button')
        .map((chip) => chip.textContent),
    ).toEqual(['Activas18', 'Mías4', 'Vencidas0', 'Vencen hoy2', 'Bloqueadas1', 'Todas52']);
    expect(screen.getByText('Orden: Vencen primero')).toBeInTheDocument();
  });

  it('pulsar una cola la pide al contenedor', async () => {
    const user = userEvent.setup();
    const { onQueueChange } = renderToolbar();

    await user.click(queues().getByRole('button', { name: 'Vencidas' }));

    expect(onQueueChange).toHaveBeenCalledWith('OVERDUE');
  });

  it('«Ordenar» ofrece los dos órdenes', async () => {
    const user = userEvent.setup();
    const { onFilterChange } = renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Ordenar' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Vencen primero' }));

    expect(onFilterChange).toHaveBeenCalledWith({ sortBy: 'dueAt' });
  });

  it('prioridad y vencimiento salen como chips removibles', async () => {
    const user = userEvent.setup();
    const { onFilterChange } = renderToolbar({
      priority: TaskPriority.HIGH,
      due: 'NEXT_7_DAYS',
    });

    await user.click(screen.getByRole('button', { name: 'Quitar filtro: Prioridad: Alta' }));
    expect(onFilterChange).toHaveBeenCalledWith({ priority: '' });
    await user.click(
      screen.getByRole('button', { name: 'Quitar filtro: Vence: En los próximos 7 días' }),
    );
    expect(onFilterChange).toHaveBeenCalledWith({ due: '' });
    expect(screen.getByRole('button', { name: /Más filtros.*2 activos/u })).toBeInTheDocument();
  });

  it('un filtro fuera de las colas se ve como chip removible', async () => {
    const user = userEvent.setup();
    const { onFilterChange, onClearFilters } = renderToolbar({ status: TaskStatus.RESOLVED });

    await user.click(screen.getByRole('button', { name: 'Quitar filtro: Estado: Resuelta' }));
    expect(onFilterChange).toHaveBeenCalledWith({ status: '' });
    await user.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });

  it('el responsable sin nombre conocido no muestra el identificador', () => {
    renderToolbar({ responsibleRefId: '6f1c2b4e-9a3d-4c7e-8f21-5b0d9e4a7c13' });

    expect(screen.getByText('Responsable: Responsable asignado')).toBeInTheDocument();
    expect(screen.queryByText(/6f1c2b4e/)).not.toBeInTheDocument();
  });

  it('con el nombre del responsable conocido lo dice en el chip y lo precarga sin buscar', async () => {
    const user = userEvent.setup();
    granted = [AccessPermissionKey.USERS_READ];
    renderToolbar({ responsibleRefId: 'user-001' }, { responsibleLabel: 'Laura Ruiz' });

    expect(screen.getByText('Responsable: Laura Ruiz')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Más filtros/u }));
    const panel = within(await screen.findByRole('dialog', { name: 'Más filtros' }));

    expect(panel.getByRole('combobox', { name: 'Responsable' })).toHaveValue('Laura Ruiz');
    expect(usersApi.searchForPicker).not.toHaveBeenCalled();
  });

  it('sin filtros no ofrece «Limpiar filtros»', () => {
    renderToolbar();

    expect(screen.queryByRole('button', { name: 'Limpiar filtros' })).not.toBeInTheDocument();
  });

  it('«Más filtros» aplica de una vez los radios de estado y tipo', async () => {
    const user = userEvent.setup();
    const { onFilterChange } = renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Más filtros' }));
    const panel = within(await screen.findByRole('dialog', { name: 'Más filtros' }));
    await user.click(panel.getByRole('radio', { name: 'Resuelta' }));
    await user.click(panel.getByRole('radio', { name: 'Visita de campo' }));
    await user.click(panel.getByRole('radio', { name: 'Urgente' }));
    await user.click(panel.getByRole('radio', { name: 'Sin fecha' }));
    expect(onFilterChange).not.toHaveBeenCalled();
    await user.click(panel.getByRole('button', { name: 'Aplicar' }));

    expect(onFilterChange).toHaveBeenCalledWith({
      status: TaskStatus.RESOLVED,
      type: TaskType.FIELD_VISIT,
      responsibleRefId: '',
      priority: TaskPriority.URGENT,
      due: 'NONE',
    });
  });

  it('sin permiso de consultar usuarios no pinta «Responsable»', async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Más filtros' }));
    const panel = within(await screen.findByRole('dialog', { name: 'Más filtros' }));

    expect(panel.queryByRole('combobox', { name: 'Responsable' })).not.toBeInTheDocument();
  });

  it('con permiso busca personas y aplica el responsable elegido', async () => {
    const user = userEvent.setup();
    granted = [AccessPermissionKey.USERS_READ];
    jest.mocked(usersApi.searchForPicker).mockResolvedValue({
      data: [{ id: 'user-001', label: 'Laura Ruiz' }],
      total: 1,
    } as never);
    const { onFilterChange } = renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Más filtros' }));
    const panel = within(await screen.findByRole('dialog', { name: 'Más filtros' }));
    await user.type(panel.getByRole('combobox', { name: 'Responsable' }), 'lau');
    await user.click(await screen.findByRole('option', { name: 'Laura Ruiz' }));
    await user.click(panel.getByRole('button', { name: 'Aplicar' }));

    expect(onFilterChange).toHaveBeenCalledWith({
      status: '',
      type: '',
      responsibleRefId: 'user-001',
      priority: '',
      due: '',
    });
  });

  describe('chip del caso (?ticketId=)', () => {
    it('con permiso de leer casos dice su número', async () => {
      granted = [AccessPermissionKey.ASSURANCE_TICKETS_READ];
      jest
        .mocked(assuranceApi.tickets.get)
        .mockResolvedValue({ ticketNumber: 'TCK-0007' } as never);
      renderToolbar({ ticketId: TICKET_ID });

      expect(await screen.findByText('Caso TCK-0007')).toBeInTheDocument();
      expect(assuranceApi.tickets.get).toHaveBeenCalledWith(TICKET_ID);
    });

    it('sin permiso no llama a la API y dice «Caso vinculado»', async () => {
      const user = userEvent.setup();
      const { onFilterChange } = renderToolbar({ ticketId: TICKET_ID });

      expect(screen.getByText('Caso vinculado')).toBeInTheDocument();
      expect(assuranceApi.tickets.get).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Quitar filtro: Caso vinculado' }));
      expect(onFilterChange).toHaveBeenCalledWith({ ticketId: '' });
    });

    it('con la clave de asignados no lo consulta: la API puede negarlo', () => {
      granted = [AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED];
      renderToolbar({ ticketId: TICKET_ID });

      expect(screen.getByText('Caso vinculado')).toBeInTheDocument();
      expect(assuranceApi.tickets.get).not.toHaveBeenCalled();
    });

    it('si la consulta falla queda «Caso vinculado»', async () => {
      granted = [AccessPermissionKey.ASSURANCE_TICKETS_READ];
      jest.mocked(assuranceApi.tickets.get).mockRejectedValue(new Error('sin acceso'));
      renderToolbar({ ticketId: TICKET_ID });

      await waitFor(() => expect(assuranceApi.tickets.get).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.getByText('Caso vinculado')).toBeInTheDocument();
    });
  });

  it('«Actualizar» pide una vez y, mientras recarga, conserva el foco sin volver a pedir', async () => {
    const user = userEvent.setup();
    const idle = renderToolbar();
    await user.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(idle.onRefresh).toHaveBeenCalledTimes(1);
    cleanup();

    const { onRefresh } = renderToolbar({}, { isRefreshing: true });
    const button = screen.getByRole('button', { name: 'Actualizando…' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    // Un botón `disabled` perdería el foco en el navegador.
    expect(button).toBeEnabled();
    button.focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');

    expect(button).toHaveFocus();
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
