// apps/portal/src/components/operations/ExecutionOrdersToolbar.spec.tsx
// Filtros de la bandeja de órdenes (spec 2027-01-01 §5): qué queda en la fila y qué en «Más
// filtros» según el ancho, los parches que van a la URL, los chips y la fuente de «Asignado a».
// CA-01 (filtrar la bandeja) y CA-04 (todo cambio se refleja en la URL) siguen valiendo.
import { createRef, type ComponentProps } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ExecutionOrderResult, ExecutionOrderStatus, WfmWorkType } from '@iwana/shared';
import { assuranceApi, organizationApi, usersApi, wfmApi } from '@/lib/api-client';
import { ExecutionOrdersToolbar } from './ExecutionOrdersToolbar';

let mockPermissions = new Set<string>(['users.read']);

// Valor estable entre renders; `hasPermission` lee el conjunto vigente de cada prueba.
const mockPermissionsContext = {
  status: 'ready',
  hasPermission: (permission: string) => mockPermissions.has(permission),
  hasAnyPermission: () => false,
};

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissionsContext,
}));

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, code: string, message: string) {
      super(message);
      this.status = status;
      void code;
    }
  },
  assuranceApi: { tickets: { get: jest.fn() } },
  organizationApi: { list: jest.fn() },
  usersApi: { searchForPicker: jest.fn() },
  wfmApi: { eligibleAssignees: { list: jest.fn() } },
}));

const TICKET_ID = '11111111-1111-4111-8111-111111111111';

function setViewport(desktop: boolean) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: desktop,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
  })) as unknown as typeof window.matchMedia;
}

function renderToolbar(props: Partial<ComponentProps<typeof ExecutionOrdersToolbar>> = {}) {
  const onFilterChange = jest.fn();
  const onClearFilters = jest.fn();
  const onRefresh = jest.fn();
  const view = render(
    <ExecutionOrdersToolbar
      filters={{}}
      onFilterChange={onFilterChange}
      onClearFilters={onClearFilters}
      onRefresh={onRefresh}
      assigneeLabel={null}
      moreFiltersRef={createRef<HTMLButtonElement>()}
      {...props}
    />,
  );
  return { onFilterChange, onClearFilters, onRefresh, ...view };
}

async function openMoreFilters(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /^Más filtros/ }));
  return within(await screen.findByRole('dialog', { name: 'Más filtros' }));
}

/** Elige un día de septiembre de 2026 en el calendario del campo. */
async function pickDay(user: ReturnType<typeof userEvent.setup>, field: HTMLElement, day: number) {
  await user.click(field);
  await user.click(
    await screen.findByRole('button', { name: new RegExp(`, ${day} de septiembre de 2026`) }),
  );
}

describe('ExecutionOrdersToolbar', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPermissions = new Set(['users.read']);
    setViewport(true);
    jest.mocked(organizationApi.list).mockResolvedValue({ data: [], meta: {} } as never);
    jest.mocked(usersApi.searchForPicker).mockResolvedValue({ data: [], total: 0 } as never);
    jest.mocked(wfmApi.eligibleAssignees.list).mockResolvedValue([] as never);
  });

  afterAll(() => {
    window.matchMedia = originalMatchMedia;
  });

  describe('reparto por ancho', () => {
    it('desde md: número, Estado, Asignado a, «Más filtros» y «Actualizar»; el resto en el panel', async () => {
      const user = userEvent.setup();
      renderToolbar();

      expect(screen.getByRole('searchbox', { name: 'Número de orden' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Estado' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Asignado a' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Actualizar' })).toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: 'Resultado' })).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Desde')).not.toBeInTheDocument();

      const panel = await openMoreFilters(user);
      // §11 V2: Resultado y Tipo de trabajo en píldoras; Sede sigue como lista.
      for (const name of ['Resultado', 'Tipo de trabajo']) {
        expect(panel.getByRole('radiogroup', { name })).toBeInTheDocument();
      }
      expect(panel.getByRole('combobox', { name: 'Sede' })).toBeInTheDocument();
      expect(panel.getByRole('group', { name: 'Ventana planificada' })).toBeInTheDocument();
      expect(panel.getByLabelText('Desde')).toBeInTheDocument();
      expect(panel.getByLabelText('Hasta')).toBeInTheDocument();
      // Ni control ni `id` repetidos.
      expect(panel.queryByRole('radiogroup', { name: 'Estado' })).not.toBeInTheDocument();
      expect(panel.queryByRole('combobox', { name: 'Asignado a' })).not.toBeInTheDocument();
      expect(document.querySelectorAll('#execution-orders-status-filter')).toHaveLength(1);
      expect(document.querySelectorAll('#execution-orders-assignee-filter')).toHaveLength(1);
    });

    it('bajo md: Estado y Asignado a pasan al panel y aplican con «Aplicar»', async () => {
      setViewport(false);
      const user = userEvent.setup();
      const { onFilterChange } = renderToolbar();

      expect(screen.getByRole('searchbox', { name: 'Número de orden' })).toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: 'Estado' })).not.toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: 'Asignado a' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Actualizar' })).toBeInTheDocument();

      const panel = await openMoreFilters(user);
      expect(panel.getByRole('combobox', { name: 'Asignado a' })).toBeInTheDocument();
      await user.click(panel.getByRole('radio', { name: 'Asignada' }));
      expect(onFilterChange).not.toHaveBeenCalled();
      await user.click(panel.getByRole('button', { name: 'Aplicar' }));

      expect(onFilterChange).toHaveBeenCalledWith(
        expect.objectContaining({ status: ExecutionOrderStatus.ASSIGNED }),
      );
    });

    it('«Más filtros» cuenta los activos del panel según el ancho', () => {
      const filters = {
        status: ExecutionOrderStatus.ASSIGNED,
        result: ExecutionOrderResult.EXECUTED,
        ticketId: 'ticket-1',
      };
      const desktop = renderToolbar({ filters });
      expect(screen.getByRole('button', { name: 'Más filtros , 1 activo' })).toBeInTheDocument();
      desktop.unmount();

      setViewport(false);
      renderToolbar({ filters });
      expect(screen.getByRole('button', { name: 'Más filtros , 2 activos' })).toBeInTheDocument();
    });
  });

  it('el filtro Estado usa la etiqueta única y emite el enum del contrato', async () => {
    const user = userEvent.setup();
    const { onFilterChange } = renderToolbar();

    await user.click(screen.getByRole('combobox', { name: 'Estado' }));
    const options = (await screen.findAllByRole('option')).map((option) => option.textContent);
    expect(options).toEqual([
      'Todos los estados',
      'Creada',
      'Asignada',
      'En ruta',
      'En progreso',
      'Bloqueada',
      'Ejecutada',
      'Ejecutada con observaciones',
      'No ejecutada',
      'Cancelada',
    ]);
    await user.click(screen.getByRole('option', { name: 'Ejecutada con observaciones' }));

    expect(onFilterChange).toHaveBeenCalledWith({
      status: ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
    });
  });

  it('el panel emite resultado, tipo y ventana en fecha-only al aplicar', async () => {
    const user = userEvent.setup();
    // Los dos filtros de la fila van activos: aplicar el panel no debe tocarlos.
    const { onFilterChange } = renderToolbar({
      filters: {
        status: ExecutionOrderStatus.ASSIGNED,
        assigneeId: 'tech-001',
        windowFrom: '2026-09-02',
        windowTo: '2026-09-29',
      },
    });
    const panel = await openMoreFilters(user);

    await user.click(panel.getByRole('radio', { name: 'Requiere seguimiento' }));
    await user.click(panel.getByRole('radio', { name: 'Mantenimiento' }));
    await pickDay(user, panel.getByLabelText('Desde'), 1);
    await pickDay(user, panel.getByLabelText('Hasta'), 30);
    await user.click(panel.getByRole('button', { name: 'Aplicar' }));

    // Estado y Asignado a no viajan desde el panel en escritorio: viven en la fila.
    expect(onFilterChange).toHaveBeenCalledWith({
      result: ExecutionOrderResult.REQUIRES_FOLLOW_UP,
      workType: WfmWorkType.MAINTENANCE,
      organizationSiteId: undefined,
      windowFrom: '2026-09-01',
      windowTo: '2026-09-30',
    });
    // `toHaveBeenCalledWith` no distingue una clave ausente de una en `undefined`,
    // y `undefined` en el parche borraría el filtro.
    const patch = onFilterChange.mock.calls[0]?.[0];
    expect(patch).not.toHaveProperty('status');
    expect(patch).not.toHaveProperty('assigneeId');
  });

  it('«Limpiar» del panel vacía sus campos; cerrar sin aplicar descarta', async () => {
    const user = userEvent.setup();
    const { onFilterChange } = renderToolbar({ filters: { windowFrom: '2026-09-01' } });
    let panel = await openMoreFilters(user);

    await user.click(panel.getByRole('button', { name: 'Limpiar' }));
    expect(panel.getByLabelText('Desde')).toHaveTextContent('Seleccionar fecha');
    await user.click(panel.getByRole('button', { name: 'Cerrar filtros' }));
    expect(onFilterChange).not.toHaveBeenCalled();

    panel = await openMoreFilters(user);
    expect(panel.getByLabelText('Desde')).toHaveTextContent('01/09/2026');
    await user.click(panel.getByRole('button', { name: 'Limpiar' }));
    await user.click(panel.getByRole('button', { name: 'Aplicar' }));
    expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({ windowFrom: undefined }));
  });

  it('elegir una fecha marca el panel como tocado: el velo ya no lo cierra', async () => {
    const user = userEvent.setup();
    renderToolbar({ filters: { windowFrom: '2026-09-02' } });
    const panel = await openMoreFilters(user);

    await pickDay(user, panel.getByLabelText('Desde'), 1);
    await user.click(document.querySelector('[data-portal-veil]') as HTMLElement);

    expect(screen.getByRole('dialog', { name: 'Más filtros' })).toBeInTheDocument();
  });

  it('P-4: la ayuda del rango es visible y describe el grupo de sus dos campos', async () => {
    const user = userEvent.setup();
    renderToolbar();
    const panel = await openMoreFilters(user);

    const help = panel.getByText('Filtra por la fecha de inicio planificada.');
    expect(help.className).not.toMatch(/sr-only/);
    // `DatePicker` no admite `aria-describedby`: la ayuda describe el grupo de los dos campos.
    expect(panel.getByRole('group', { name: 'Ventana planificada' })).toHaveAccessibleDescription(
      'Filtra por la fecha de inicio planificada.',
    );
  });

  it('carga las sedes del tenant y emite el site id al aplicar', async () => {
    const user = userEvent.setup();
    jest.mocked(organizationApi.list).mockResolvedValue({
      data: [
        { id: 'site-001', name: 'Sede Norte' },
        { id: 'site-002', name: 'Sede Sur' },
      ],
      meta: {},
    } as never);
    const { onFilterChange } = renderToolbar();

    await waitFor(() => {
      expect(organizationApi.list).toHaveBeenCalledWith({ page: 1, limit: 100 });
    });
    const panel = await openMoreFilters(user);
    await user.click(panel.getByRole('combobox', { name: 'Sede' }));
    await user.click(await screen.findByRole('option', { name: 'Sede Norte' }));
    await user.click(panel.getByRole('button', { name: 'Aplicar' }));

    expect(onFilterChange).toHaveBeenCalledWith(
      expect.objectContaining({ organizationSiteId: 'site-001' }),
    );
  });

  it('si el catálogo de sedes falla, el selector queda operable sin bloquear la bandeja', async () => {
    const user = userEvent.setup();
    jest.mocked(organizationApi.list).mockRejectedValue(new Error('red caída'));
    renderToolbar();

    const panel = await openMoreFilters(user);
    const siteFilter = panel.getByRole('combobox', { name: 'Sede' });
    expect(siteFilter).toBeEnabled();
    await user.click(siteFilter);
    expect(await screen.findByRole('option', { name: 'Todas las sedes' })).toBeInTheDocument();
  });

  describe('chips de filtros activos', () => {
    it('cada filtro sale como chip y quita solo su parámetro; los del enlace no enseñan identificadores', async () => {
      jest.mocked(organizationApi.list).mockResolvedValue({
        data: [{ id: 'site-001', name: 'Sede Norte' }],
        meta: {},
      } as never);
      const user = userEvent.setup();
      const { onFilterChange } = renderToolbar({
        filters: {
          status: ExecutionOrderStatus.ASSIGNED,
          result: ExecutionOrderResult.EXECUTED,
          workType: WfmWorkType.SUPPORT,
          assigneeId: 'tech-001',
          organizationSiteId: 'site-001',
          windowFrom: '2026-09-01',
          windowTo: '2026-09-30',
          ticketId: 'ticket-77',
          taskId: 'task-88',
          visitRequestId: 'visit-99',
          number: 'OTE-1',
        },
        assigneeLabel: 'Carlos López',
      });

      const expected: Array<[string, Record<string, undefined>]> = [
        ['Estado: Asignada', { status: undefined }],
        ['Resultado: Ejecutada', { result: undefined }],
        ['Tipo: Soporte', { workType: undefined }],
        ['Asignado a: Carlos López', { assigneeId: undefined }],
        ['Sede: Sede Norte', { organizationSiteId: undefined }],
        ['Ventana desde: 01/09/2026', { windowFrom: undefined }],
        ['Ventana hasta: 30/09/2026', { windowTo: undefined }],
        ['Caso vinculado', { ticketId: undefined }],
        ['Tarea vinculada', { taskId: undefined }],
        ['Visita vinculada', { visitRequestId: undefined }],
      ];
      await screen.findByRole('button', { name: 'Quitar filtro: Sede: Sede Norte' });
      const strip = within(screen.getByRole('group', { name: 'Filtros activos' }));
      expect(strip.getAllByRole('button', { name: /^Quitar filtro/ })).toHaveLength(
        expected.length,
      );
      for (const [label, patch] of expected) {
        await user.click(strip.getByRole('button', { name: `Quitar filtro: ${label}` }));
        expect(onFilterChange).toHaveBeenLastCalledWith(patch);
      }
      expect(screen.getByRole('group', { name: 'Filtros activos' }).textContent).not.toMatch(
        /ticket-77|task-88|visit-99|tech-001|OTE-1/,
      );
    });

    it('el caso se nombra por su número cuando el perfil puede leerlo', async () => {
      mockPermissions = new Set(['assurance.tickets.read']);
      jest
        .mocked(assuranceApi.tickets.get)
        .mockResolvedValue({ ticketNumber: 'CAS-0042' } as never);
      renderToolbar({ filters: { ticketId: TICKET_ID } });

      expect(
        await screen.findByRole('button', { name: 'Quitar filtro: Caso CAS-0042' }),
      ).toBeInTheDocument();
    });

    it('«Limpiar filtros» aparece solo con chips; el número se borra en su campo', async () => {
      const user = userEvent.setup();
      const empty = renderToolbar({ filters: { number: 'OTE-1' } });
      expect(screen.queryByRole('button', { name: 'Limpiar filtros' })).not.toBeInTheDocument();
      empty.unmount();

      const { onClearFilters } = renderToolbar({ filters: { taskId: 'task-1' } });
      await user.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
      expect(onClearFilters).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: 'Más filtros' })).toHaveFocus();
    });
  });

  it('J: un número inválido se explica a la vista y no llega a la URL', () => {
    jest.useFakeTimers();
    try {
      const { onFilterChange } = renderToolbar();
      const field = screen.getByRole('searchbox', { name: 'Número de orden' });
      fireEvent.change(field, { target: { value: 'OTE 1!' } });
      act(() => jest.advanceTimersByTime(1000));

      expect(field).toBeInvalid();
      expect(field).toHaveAccessibleDescription(
        'Usa solo letras, números y . _ / - (hasta 40 caracteres).',
      );
      expect(onFilterChange).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  describe('«Asignado a»', () => {
    const PEOPLE = [
      {
        id: 'tec-1',
        firstName: 'Zoe',
        lastName: 'Ficticia',
        jobTitle: 'Técnica de campo',
        status: 'ACTIVE',
      },
    ];

    it('con users.read busca personas y emite el id, sin pedir la lista de la agenda', async () => {
      const user = userEvent.setup();
      mockPermissions = new Set(['users.read', 'wfm.planning.read']);
      jest.mocked(usersApi.searchForPicker).mockResolvedValue({
        data: [{ id: 'tech-001', label: 'Carlos López' }],
        total: 1,
      } as never);
      const { onFilterChange } = renderToolbar({
        filters: { assigneeId: 'tech-001' },
        assigneeLabel: 'Carlos López',
      });

      const picker = screen.getByRole('combobox', { name: 'Asignado a' });
      expect(picker).toHaveValue('Carlos López');
      await user.type(picker, 'car');
      await user.click(await screen.findByRole('option', { name: 'Carlos López' }));

      expect(onFilterChange).toHaveBeenCalledWith({ assigneeId: 'tech-001' });
      expect(wfmApi.eligibleAssignees.list).not.toHaveBeenCalled();
    });

    it('sin users.read usa la lista de la agenda, pedida al usar el campo', async () => {
      const user = userEvent.setup();
      mockPermissions = new Set(['wfm.planning.read']);
      jest.mocked(wfmApi.eligibleAssignees.list).mockResolvedValue(PEOPLE as never);
      const { onFilterChange } = renderToolbar();
      expect(wfmApi.eligibleAssignees.list).not.toHaveBeenCalled();
      // Sin petición en curso no hay aviso de carga.
      expect(screen.queryByText('Cargando personas…')).not.toBeInTheDocument();

      await user.click(screen.getByRole('combobox', { name: 'Asignado a' }));
      await user.click(await screen.findByRole('option', { name: 'Zoe Ficticia' }));

      expect(onFilterChange).toHaveBeenCalledWith({ assigneeId: 'tec-1' });
      expect(usersApi.searchForPicker).not.toHaveBeenCalled();
    });

    it('avisa «Cargando personas…» solo mientras la lista está pedida', async () => {
      mockPermissions = new Set(['wfm.planning.read']);
      let resolve: (value: never) => void = () => {};
      jest.mocked(wfmApi.eligibleAssignees.list).mockReturnValue(
        new Promise((done) => {
          resolve = done;
        }) as never,
      );
      renderToolbar();
      expect(screen.queryByText('Cargando personas…')).not.toBeInTheDocument();

      fireEvent.focus(screen.getByRole('combobox', { name: 'Asignado a' }));
      expect(await screen.findByText('Cargando personas…')).toBeInTheDocument();

      await act(async () => resolve(PEOPLE as never));
      expect(screen.queryByText('Cargando personas…')).not.toBeInTheDocument();
    });

    it('sin users.read nombra en el chip a quien viene en la URL', async () => {
      mockPermissions = new Set(['wfm.planning.read']);
      jest.mocked(wfmApi.eligibleAssignees.list).mockResolvedValue(PEOPLE as never);
      renderToolbar({ filters: { assigneeId: 'tec-1' } });

      expect(
        await screen.findByRole('button', { name: 'Quitar filtro: Asignado a: Zoe Ficticia' }),
      ).toBeInTheDocument();
    });

    it('si la lista de la agenda falla, lo dice y permite reintentar', async () => {
      const user = userEvent.setup();
      mockPermissions = new Set(['wfm.planning.read']);
      jest.mocked(wfmApi.eligibleAssignees.list).mockRejectedValueOnce(new Error('network'));
      renderToolbar({ filters: { assigneeId: 'tec-1' } });

      expect(await screen.findByText('No pudimos cargar las personas.')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Reintentar' }));
      await waitFor(() => expect(wfmApi.eligibleAssignees.list).toHaveBeenCalledTimes(2));
    });
  });

  it('«Actualizar» se deshabilita y rotula durante el refresco', async () => {
    const user = userEvent.setup();
    const { onRefresh } = renderToolbar({ isRefreshing: true });

    const refreshButton = screen.getByRole('button', { name: 'Actualizando…' });
    expect(refreshButton).toBeDisabled();
    await user.click(refreshButton);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('«Actualizar» emite onRefresh cuando está habilitado', async () => {
    const user = userEvent.setup();
    const { onRefresh } = renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});

describe('ExecutionOrdersToolbar · «Historial por vencer»', () => {
  const SUPERVISE = 'operations.execution_orders.supervise';
  const CHECKBOX = { name: 'Historial por vencer' } as const;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPermissions = new Set(['users.read', SUPERVISE]);
    setViewport(true);
    jest.mocked(organizationApi.list).mockResolvedValue({ data: [], meta: {} } as never);
  });

  it.each([true, false])(
    'quien supervisa lo tiene en «Más filtros» (escritorio: %s)',
    async (desktop) => {
      setViewport(desktop);
      const user = userEvent.setup();
      const { onFilterChange } = renderToolbar();
      const panel = await openMoreFilters(user);

      const checkbox = panel.getByRole('checkbox', CHECKBOX);
      expect(checkbox).not.toBeChecked();
      expect(checkbox).toHaveAccessibleDescription(
        'Órdenes terminadas cuyo historial vence en los próximos 30 días. Se muestran en la cola «Todas».',
      );
      await user.click(checkbox);
      await user.click(panel.getByRole('button', { name: 'Aplicar' }));

      expect(onFilterChange).toHaveBeenCalledWith(
        expect.objectContaining({ historyRetention: 'EXPIRING_30_DAYS' }),
      );
    },
  );

  it('sin permiso de supervisión no aparece y «Aplicar» no toca el que venga en la URL', async () => {
    mockPermissions = new Set(['users.read']);
    const user = userEvent.setup();
    const { onFilterChange } = renderToolbar({
      filters: { historyRetention: 'EXPIRING_30_DAYS' },
    });
    const chip = screen.getByRole('button', { name: 'Quitar filtro: Historial por vencer' });

    await user.click(chip);
    expect(onFilterChange).toHaveBeenLastCalledWith({ historyRetention: undefined });

    const panel = await openMoreFilters(user);
    expect(panel.queryByRole('checkbox', CHECKBOX)).toBeNull();
    await user.click(panel.getByRole('button', { name: 'Aplicar' }));
    expect(onFilterChange.mock.calls.at(-1)?.[0]).not.toHaveProperty('historyRetention');
  });

  it('desmarcarlo y «Aplicar» lo retira', async () => {
    const user = userEvent.setup();
    const { onFilterChange } = renderToolbar({
      filters: { historyRetention: 'EXPIRING_30_DAYS' },
    });
    const panel = await openMoreFilters(user);

    await user.click(panel.getByRole('checkbox', CHECKBOX));
    await user.click(panel.getByRole('button', { name: 'Aplicar' }));

    expect(onFilterChange.mock.calls.at(-1)?.[0]).toHaveProperty('historyRetention', undefined);
  });
});
