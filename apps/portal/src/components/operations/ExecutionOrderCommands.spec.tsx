// Acciones de la orden (spec 2027-01-01 §1, §1.1, §3 A, §5.3 y §2 «anulada»):
// asignar, reasignar, bloquear y desbloquear desde la consola real.
import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ExecutionOrderStatus, WfmWorkType } from '@iwana/shared';
import type { ExecutionOrderAllowedAction } from '@iwana/shared';
import { ApiError, tasksApi, wfmApi } from '@/lib/api-client';
import type { ExecutionOrderDetailResponse } from '@/lib/api-client';
import { ExecutionOrderCommitmentSection } from './ExecutionOrderCommitmentSection';
import { ExecutionOrdersClient } from './ExecutionOrdersClient';

jest.mock('@/components/shared/company-zone', () =>
  require('@/components/shared/company-zone.test-double').companyZoneDouble(),
);
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const mockSearchParams = new URLSearchParams({ executionOrderId: 'eo-1' });
const mockRouter = { push: jest.fn(), replace: jest.fn() };
jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => mockSearchParams,
}));

let mockPermissions = new Set<string>();
const mockHasPermission = (permission: string) => mockPermissions.has(permission);
jest.mock('@/components/access-control/permissions-context', () => ({
  // ctx-inestable-intencional: los permisos cambian por prueba.
  usePermissions: () => ({
    status: 'ready',
    hasPermission: mockHasPermission,
    hasAnyPermission: () => false,
  }),
}));

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  inventoryApi: {
    listItems: jest.fn().mockResolvedValue({ data: [] }),
    listLocations: jest.fn().mockResolvedValue({ data: [] }),
    getExecutorCustody: jest.fn().mockResolvedValue(null),
  },
  organizationApi: { list: jest.fn().mockResolvedValue({ data: [], meta: {} }) },
  usersApi: { searchForPicker: jest.fn().mockResolvedValue({ data: [], total: 0 }) },
  wfmApi: {
    nonRealizationCauses: { list: jest.fn().mockResolvedValue([]) },
    eligibleAssignees: { list: jest.fn() },
  },
  tasksApi: {
    executionOrders: {
      list: jest.fn(),
      get: jest.fn(),
      listActivities: jest.fn().mockResolvedValue([]),
      listItemUsage: jest.fn().mockResolvedValue([]),
      listEvidence: jest.fn().mockResolvedValue({ data: [] }),
      assign: jest.fn(),
      block: jest.fn(),
      unblock: jest.fn(),
    },
  },
}));

const api = jest.mocked(tasksApi.executionOrders);
const SUPERVISE = 'operations.execution_orders.supervise';
const PLANNING = 'wfm.planning.read';
const PRIVACY = 'No escribas nombres, documentos, teléfonos ni direcciones de clientes.';

function detail(
  overrides: Partial<ExecutionOrderDetailResponse> = {},
): ExecutionOrderDetailResponse {
  return {
    id: 'eo-1',
    number: 'OTE-ACC-001',
    version: 3,
    status: ExecutionOrderStatus.ASSIGNED,
    annulled: false,
    workType: WfmWorkType.TECHNICAL_VISIT,
    template: null,
    schedule: { eventId: 'event-1', window: null },
    assignee: { type: 'TECHNICIAN', id: 'tech-current', displayLabel: 'Persona Actual' },
    site: { id: 'site-1', label: 'Sitio ficticio' },
    completion: { progress: 0 },
    syncState: 'IN_SYNC',
    inventoryReconciliation: 'NOT_REQUIRED',
    allowedActions: ['REASSIGN', 'CREATE_FOLLOW_UP'],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  } as ExecutionOrderDetailResponse;
}

const person = (
  id: string,
  firstName: string,
  isOperationalResource: boolean,
  jobTitle: string | null,
) => ({
  id,
  firstName,
  lastName: 'Ficticia',
  status: 'ACTIVE',
  deletedAt: null,
  isOperationalResource,
  jobTitle,
});

/** `get` responde la orden vigente; cada prueba la cambia como lo haría el servidor. */
let server = detail();
let uuid = 0;

beforeEach(() => {
  jest.clearAllMocks();
  // jsdom no trae randomUUID; cada llamada da una clave distinta.
  Object.defineProperty(globalThis.crypto, 'randomUUID', {
    configurable: true,
    value: () => `key-${++uuid}`,
  });
  mockPermissions = new Set([SUPERVISE, PLANNING, 'operations.execution_orders.read']);
  server = detail();
  api.get.mockImplementation(async () => server);
  api.list.mockResolvedValue({ data: [], meta: {} } as never);
  api.assign.mockResolvedValue({} as never);
  api.block.mockResolvedValue({} as never);
  api.unblock.mockResolvedValue({} as never);
  jest
    .mocked(wfmApi.eligibleAssignees.list)
    .mockResolvedValue([
      person('office', 'Ana', false, 'Coordinadora'),
      person('tech-current', 'Persona', true, null),
      person('field', 'Zoe', true, 'Técnica de campo'),
    ] as never);
});

afterEach(() => {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
});

const apiError = (status: number, code: string) =>
  new ApiError(status, code, 'mensaje crudo del servidor');

async function openDialog(trigger: string) {
  const user = userEvent.setup();
  render(<ExecutionOrdersClient />);
  await user.click(await screen.findByRole('button', { name: trigger }));
  return { user, dialog: () => screen.getByRole('dialog', { name: trigger }) };
}

type User = ReturnType<typeof userEvent.setup>;

async function choose(user: User, field: string, option: string) {
  await user.click(screen.getByRole('combobox', { name: field }));
  await user.click(await screen.findByRole('option', { name: option }));
}

const FIELD = 'Zoe Ficticia · Técnica de campo';
const confirmButton = (name: string) => screen.getByRole('button', { name });

describe('CA-1 · acciones según allowedActions (§1)', () => {
  function renderSection(
    actions: ExecutionOrderAllowedAction[],
    overrides: Partial<ExecutionOrderDetailResponse> = {},
    offline = false,
  ) {
    const onOpenCommand = jest.fn();
    render(
      <ExecutionOrderCommitmentSection
        order={detail({ allowedActions: actions, ...overrides })}
        isSubmitting={false}
        offline={offline}
        onStart={jest.fn().mockResolvedValue(undefined)}
        onOpenCommand={onOpenCommand}
      />,
    );
    return onOpenCommand;
  }
  const buttons = () => screen.queryAllByRole('button').map((button) => button.textContent);

  it.each([
    [ExecutionOrderStatus.CREATED, ['ASSIGN'], ['Asignar responsable']],
    [ExecutionOrderStatus.ASSIGNED, ['REASSIGN'], ['Reasignar responsable']],
    [
      ExecutionOrderStatus.EN_ROUTE,
      ['START', 'REASSIGN'],
      ['Iniciar ejecución', 'Reasignar responsable'],
    ],
    [ExecutionOrderStatus.IN_PROGRESS, ['BLOCK'], ['Reportar bloqueo']],
    [ExecutionOrderStatus.BLOCKED, ['UNBLOCK'], ['Desbloquear orden']],
    [ExecutionOrderStatus.IN_PROGRESS, ['CREATE_FOLLOW_UP'], []],
    [ExecutionOrderStatus.COMPLETED, ['CREATE_FOLLOW_UP'], []],
  ] as const)('%s con %j pinta %j', (status, actions, expected) => {
    mockPermissions = new Set([PLANNING]);
    renderSection([...actions], { status });
    expect(buttons()).toEqual(expected);
    expect(screen.queryByText(/[Dd]esbloqueo no disponible|Bloqueo no disponible/)).toBeNull();
  });

  it('con dos secundarias las agrupa en «Más acciones», operable con teclado', async () => {
    const user = userEvent.setup();
    mockPermissions = new Set([PLANNING]);
    const onOpenCommand = renderSection(['START', 'REASSIGN', 'BLOCK']);
    screen.getByRole('button', { name: 'Más acciones' }).focus();
    await user.keyboard('{ArrowDown}');
    const item = await screen.findByRole('menuitem', { name: 'Reasignar responsable' });
    await waitFor(() => expect(item).toHaveFocus());
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onOpenCommand).toHaveBeenCalledWith('block');
  });

  it('CA-7 · sin wfm.planning.read explica el motivo y no pinta botón de asignar', () => {
    mockPermissions = new Set([SUPERVISE]);
    renderSection(['ASSIGN'], { status: ExecutionOrderStatus.CREATED });
    expect(buttons()).toEqual([]);
    expect(
      screen.getByText(
        'Para asignar desde aquí necesitas acceso a la planificación de la agenda. Pídelo a quien administra los accesos.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Asigna o cambia el responsable/)).toBeNull();
  });

  it('supervisión se reconoce por su permiso aunque la API no ofrezca seguimiento', () => {
    renderSection([], { status: ExecutionOrderStatus.BLOCKED });
    expect(
      screen.getByText('Solo quien la ejecuta puede desbloquearla. Coordina el siguiente paso.'),
    ).toBeInTheDocument();
  });

  it.each([
    ['sin conexión', {}, true],
    ['sin sincronizar', { syncState: 'PENDING' as const }, false],
  ])('%s no pinta acciones', (_name, overrides, offline) => {
    mockPermissions = new Set([PLANNING]);
    renderSection(['UNBLOCK'], { status: ExecutionOrderStatus.BLOCKED, ...overrides }, offline);
    expect(buttons()).toEqual([]);
  });

  it('sin ayuda, aviso ni acciones el bloque no se pinta (§5.3)', () => {
    mockPermissions = new Set();
    renderSection([], { status: ExecutionOrderStatus.COMPLETED });
    expect(screen.queryByText('Siguiente paso')).toBeNull();
  });
});

describe('Asignar y reasignar desde la consola', () => {
  it('lista recursos operativos primero, con cargo, sin la persona actual', async () => {
    const { user, dialog } = await openDialog('Reasignar responsable');
    expect(
      within(dialog()).getByText(
        'Si la visita sigue abierta, también pasa a la agenda de la nueva persona.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog()).getByText(PRIVACY, { exact: false })).toBeInTheDocument();
    await waitFor(() => expect(wfmApi.eligibleAssignees.list).toHaveBeenCalled());
    await user.click(screen.getByRole('combobox', { name: 'Persona' }));
    const options = await screen.findAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      FIELD,
      'Ana Ficticia · Coordinadora',
    ]);
  });

  it('CA-3 y CA-6 · un doble clic envía una sola petición y al terminar relee, anuncia y conserva el foco', async () => {
    server = detail({ status: ExecutionOrderStatus.CREATED, allowedActions: ['ASSIGN'] });
    let resolve!: () => void;
    api.assign.mockImplementation(() => new Promise((done) => (resolve = () => done({} as never))));
    const { user, dialog } = await openDialog('Asignar responsable');
    expect(within(dialog()).queryByRole('textbox')).toBeNull();
    await choose(user, 'Persona', FIELD);
    const readsBefore = api.get.mock.calls.length;
    const listsBefore = api.list.mock.calls.length;

    await user.dblClick(confirmButton('Asignar'));

    expect(api.assign).toHaveBeenCalledTimes(1);
    expect(api.assign).toHaveBeenCalledWith(
      'eo-1',
      { assigneeType: 'TECHNICIAN', assigneeId: 'field' },
      3,
      expect.any(String),
    );
    expect(within(dialog()).getByRole('button', { name: 'Cancelar' })).toBeDisabled();

    server = detail({ version: 4 });
    await act(async () => resolve());

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Asignar responsable' })).toBeNull(),
    );
    expect(screen.getByText('Responsable asignado.').closest('[role="status"]')).not.toBeNull();
    expect(api.get.mock.calls.length).toBeGreaterThan(readsBefore);
    await waitFor(() => expect(api.list.mock.calls.length).toBeGreaterThan(listsBefore));
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Siguiente paso' })).toHaveFocus(),
    );
  });

  it('envía el motivo al reasignar y Escape devuelve el foco al disparador', async () => {
    const { user } = await openDialog('Reasignar responsable');
    await user.keyboard('{Escape}');
    const trigger = screen.getByRole('button', { name: 'Reasignar responsable' });
    await waitFor(() => expect(trigger).toHaveFocus());

    await user.click(trigger);
    await choose(user, 'Persona', FIELD);
    const reason = screen.getByRole('textbox', { name: 'Motivo (opcional)' });
    // El servidor guarda 255; el motivo aún no se lee en la orden.
    expect(reason).toHaveAttribute('maxlength', '255');
    expect(reason).toHaveAccessibleDescription(
      expect.stringContaining(`El motivo todavía no se muestra en la orden. ${PRIVACY}`),
    );
    await user.type(reason, 'Cambio de turno');
    await user.click(confirmButton('Reasignar'));

    expect(api.assign).toHaveBeenCalledWith(
      'eo-1',
      { assigneeType: 'TECHNICIAN', assigneeId: 'field', reason: 'Cambio de turno' },
      3,
      expect.any(String),
    );
    expect(await screen.findByText('Responsable cambiado.')).toBeInTheDocument();
  });

  it('sin respuesta conserva la clave al reintentar y la cambia si cambian los datos', async () => {
    api.assign.mockRejectedValue(new Error('network'));
    const { user } = await openDialog('Reasignar responsable');
    await choose(user, 'Persona', FIELD);
    await user.click(confirmButton('Reasignar'));
    expect(
      await screen.findByText(
        'No pudimos guardar el cambio. Lo que escribiste sigue aquí: inténtalo de nuevo.',
      ),
    ).toBeInTheDocument();
    await user.click(confirmButton('Reasignar'));
    await user.type(screen.getByRole('textbox', { name: 'Motivo (opcional)' }), 'Turno');
    await user.click(confirmButton('Reasignar'));

    const keys = api.assign.mock.calls.map((call) => call[3]);
    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('CA-4 · ante VERSION_CONFLICT sigue abierto, con lo escrito, la orden releída y otra clave', async () => {
    api.assign.mockImplementationOnce(async () => {
      server = detail({ version: 8 });
      throw apiError(409, 'VERSION_CONFLICT');
    });
    const { user, dialog } = await openDialog('Reasignar responsable');
    await choose(user, 'Persona', FIELD);
    await user.type(screen.getByRole('textbox', { name: 'Motivo (opcional)' }), 'Cambio');
    await user.click(confirmButton('Reasignar'));

    expect(
      await within(dialog()).findByText(
        'La orden cambió mientras trabajabas. Ya cargamos la versión actual: revisa y vuelve a confirmar.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Motivo (opcional)' })).toHaveValue('Cambio');

    await user.click(confirmButton('Reasignar'));
    expect(api.assign.mock.calls.map((call) => call[2])).toEqual([3, 8]);
    expect(api.assign.mock.calls[1]![3]).not.toBe(api.assign.mock.calls[0]![3]);
  });

  it('si no se puede releer tras el conflicto no afirma que cargó la versión actual', async () => {
    api.assign.mockImplementationOnce(async () => {
      api.get.mockRejectedValue(new Error('network'));
      throw apiError(409, 'VERSION_CONFLICT');
    });
    const { user, dialog } = await openDialog('Reasignar responsable');
    await choose(user, 'Persona', FIELD);
    await user.click(confirmButton('Reasignar'));

    expect(await within(dialog()).findByText(/No pudimos guardar el cambio/)).toBeInTheDocument();
    expect(within(dialog()).queryByText(/Ya cargamos la versión actual/)).toBeNull();
  });

  it('si tras releer la acción ya no está, deja lo escrito a la vista y solo «Cerrar»', async () => {
    api.assign.mockImplementationOnce(async () => {
      server = detail({ version: 8, status: ExecutionOrderStatus.IN_PROGRESS, allowedActions: [] });
      throw apiError(409, 'VERSION_CONFLICT');
    });
    const { user, dialog } = await openDialog('Reasignar responsable');
    await choose(user, 'Persona', FIELD);
    await user.type(screen.getByRole('textbox', { name: 'Motivo (opcional)' }), 'Cambio');
    await user.click(confirmButton('Reasignar'));

    expect(
      await within(dialog()).findByText('La orden cambió y esta acción ya no está disponible.'),
    ).toBeInTheDocument();
    const reason = screen.getByRole('textbox', { name: 'Motivo (opcional)' });
    expect(reason).toHaveValue('Cambio');
    expect(reason).toHaveAttribute('readonly');
    expect(within(dialog()).queryByRole('button', { name: 'Reasignar' })).toBeNull();
    await user.click(within(dialog()).getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByRole('dialog', { name: 'Reasignar responsable' })).toBeNull();
  });

  it.each([
    [
      apiError(409, 'SCHEDULE_EVENT_CONFLICT'),
      'Zoe Ficticia ya tiene una visita a esa hora. Elige otra persona o cambia el horario en la agenda.',
      false,
    ],
    [
      apiError(409, 'INSTALLATION_OUTSIDE_WINDOW'),
      'La visita queda fuera del horario operativo de Zoe Ficticia. Elige otra persona o cambia el horario en la agenda.',
      false,
    ],
    [
      apiError(409, 'SCHEDULE_ASSIGNEE_NOT_ELIGIBLE'),
      'Esa persona ya no puede recibir visitas. Elige otra.',
      false,
    ],
    [
      apiError(409, 'EXECUTION_ORDER_EVENT_MISMATCH'),
      'La visita de esta orden cambió. Revisa la agenda antes de reintentar.',
      false,
    ],
    [
      apiError(409, 'TERMINAL_EXECUTION_ORDER'),
      'La orden ya está cerrada y no admite cambios.',
      true,
    ],
    [
      apiError(404, 'NOT_FOUND'),
      'No puedes hacer este cambio en la sede de esta orden. Pídelo a quien la supervisa.',
      true,
    ],
    [
      apiError(403, 'FORBIDDEN'),
      'Ya no tienes permiso para hacer este cambio. Pídelo a quien administra los accesos.',
      true,
    ],
    [
      apiError(503, 'SERVICE_UNAVAILABLE'),
      'No pudimos guardar el cambio. Lo que escribiste sigue aquí: inténtalo de nuevo.',
      false,
    ],
  ])('CA-5 · %#: muestra su texto sin códigos', async (error, message, closeOnly) => {
    api.assign.mockRejectedValue(error);
    const { user, dialog } = await openDialog('Reasignar responsable');
    await choose(user, 'Persona', FIELD);
    await user.click(confirmButton('Reasignar'));

    expect(await within(dialog()).findByText(message)).toBeInTheDocument();
    expect(dialog().textContent).not.toMatch(/[A-Z]{3,}_|mensaje crudo/);
    expect(within(dialog()).queryByRole('button', { name: 'Cancelar' }) === null).toBe(closeOnly);
  });

  it('una persona que dejó de ser elegible recarga la lista y pide elegir otra', async () => {
    api.assign.mockRejectedValue(apiError(409, 'SCHEDULE_ASSIGNEE_NOT_ELIGIBLE'));
    const { user } = await openDialog('Reasignar responsable');
    await choose(user, 'Persona', FIELD);
    await user.click(confirmButton('Reasignar'));

    await waitFor(() => expect(wfmApi.eligibleAssignees.list).toHaveBeenCalledTimes(2));
    expect(confirmButton('Reasignar')).toBeDisabled();
  });

  it('si la lista falla ofrece reintentar, y si está vacía lo dice', async () => {
    jest.mocked(wfmApi.eligibleAssignees.list).mockRejectedValueOnce(new Error('network'));
    jest.mocked(wfmApi.eligibleAssignees.list).mockResolvedValueOnce([]);
    const { user, dialog } = await openDialog('Reasignar responsable');

    expect(
      await within(dialog()).findByText('No pudimos cargar las personas.'),
    ).toBeInTheDocument();
    await user.click(within(dialog()).getByRole('button', { name: 'Reintentar' }));
    expect(
      await within(dialog()).findByText('No hay otras personas que puedan recibir visitas.'),
    ).toBeInTheDocument();
  });

  it('sin conexión con el diálogo abierto conserva lo escrito y no deja confirmar', async () => {
    const { user, dialog } = await openDialog('Reasignar responsable');
    await choose(user, 'Persona', FIELD);
    await user.type(screen.getByRole('textbox', { name: 'Motivo (opcional)' }), 'Cambio');

    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    fireEvent(window, new Event('offline'));

    expect(
      within(dialog()).getByText('Sin conexión; vuelve a intentar cuando recuperes la red.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Motivo (opcional)' })).toHaveValue('Cambio');
    expect(confirmButton('Reasignar')).toBeDisabled();
  });
});

describe('CA-2 · bloquear y desbloquear la misma orden', () => {
  it('envía el código elegido, sin nota, y ofrece el paso siguiente', async () => {
    mockPermissions = new Set(['operations.execution_orders.read_assigned']);
    server = detail({ status: ExecutionOrderStatus.IN_PROGRESS, allowedActions: ['BLOCK'] });
    api.block.mockImplementation(async () => {
      server = detail({
        version: 4,
        status: ExecutionOrderStatus.BLOCKED,
        allowedActions: ['UNBLOCK'],
      });
      return {} as never;
    });
    const { user, dialog } = await openDialog('Reportar bloqueo');
    expect(
      within(dialog()).getByText(
        'El motivo todavía no se muestra en la orden. Avisa a supervisión.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog()).queryByRole('textbox')).toBeNull();
    expect(confirmButton('Bloquear orden')).toBeDisabled();
    await choose(user, 'Motivo', 'Falta material o equipo');
    await user.click(confirmButton('Bloquear orden'));

    expect(api.block).toHaveBeenCalledWith(
      'eo-1',
      { reasonCode: 'MISSING_MATERIAL' },
      3,
      expect.any(String),
    );
    expect(await screen.findByText('Orden bloqueada.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Desbloquear orden' }));
    await choose(user, 'Solución', 'Llegó el material, el equipo o el apoyo');
    await user.click(confirmButton('Desbloquear'));

    expect(api.unblock).toHaveBeenCalledWith(
      'eo-1',
      { resolutionCode: 'RESOURCE_AVAILABLE' },
      4,
      expect.any(String),
    );
    expect(await screen.findByText('Orden desbloqueada.')).toBeInTheDocument();
  });
});

describe('CA-13 · anulada abierta por enlace', () => {
  it('dice «Anulada», avisa y no ofrece cierre ni acciones', async () => {
    server = detail({
      status: ExecutionOrderStatus.CANCELLED,
      annulled: true,
      allowedActions: [],
      workType: WfmWorkType.INSTALLATION,
    });
    render(<ExecutionOrdersClient />);

    // Solo la consola: los filtros de la bandeja tienen sus propias opciones de estado.
    const peek = within(await screen.findByRole('dialog'));
    expect(
      await peek.findByText('Orden anulada porque no debió existir. Solo puedes consultarla.'),
    ).toBeInTheDocument();
    expect(peek.getByText('Anulada')).toBeInTheDocument();
    expect(peek.queryByText('Cancelada')).toBeNull();
    expect(peek.queryByRole('heading', { name: 'Cierre' })).toBeNull();
    expect(peek.queryByText('Siguiente paso')).toBeNull();
    expect(peek.queryByRole('button', { name: /responsable|bloque|Anular/i })).toBeNull();
  });
});
