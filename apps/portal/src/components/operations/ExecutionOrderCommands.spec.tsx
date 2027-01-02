// Acciones de la orden (spec 2027-01-01 §1 a §5.3): asignar, reasignar, bloquear,
// desbloquear, anular y devolver a programación desde la consola real.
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
      unblockSupervised: jest.fn(),
      annul: jest.fn(),
      createFollowUp: jest.fn(),
      extendRetention: jest.fn(),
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
  api.unblockSupervised.mockResolvedValue({} as never);
  api.annul.mockResolvedValue({} as never);
  api.createFollowUp.mockResolvedValue({} as never);
  api.extendRetention.mockResolvedValue({} as never);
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
    [
      ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
      ['CREATE_FOLLOW_UP'],
      ['Devolver a programación'],
    ],
    [ExecutionOrderStatus.ASSIGNED, ['ANNUL'], ['Más acciones']],
    [
      ExecutionOrderStatus.ASSIGNED,
      ['REASSIGN', 'ANNUL'],
      ['Reasignar responsable', 'Más acciones'],
    ],
    [
      ExecutionOrderStatus.BLOCKED,
      ['UNBLOCK_SUPERVISED', 'REASSIGN', 'ANNUL'],
      ['Desbloquear orden', 'Reasignar responsable', 'Más acciones'],
    ],
    [ExecutionOrderStatus.COMPLETED, ['ASSIGN', 'ANNUL', 'UNBLOCK_SUPERVISED'], []],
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

  it('anular va siempre en el menú, separada de las demás', async () => {
    const user = userEvent.setup();
    mockPermissions = new Set([SUPERVISE, PLANNING]);
    const onOpenCommand = renderSection(['START', 'REASSIGN', 'BLOCK', 'ANNUL']);
    await user.click(screen.getByRole('button', { name: 'Más acciones' }));
    const menu = within(screen.getByRole('menu'));
    expect(menu.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Reasignar responsable',
      'Reportar bloqueo',
      'Anular orden',
    ]);
    expect(menu.getByRole('separator')).toBeInTheDocument();
    await user.click(menu.getByRole('menuitem', { name: 'Anular orden' }));
    expect(onOpenCommand).toHaveBeenCalledWith('annul');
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
    expect(screen.getByText('Coordina el siguiente paso.')).toBeInTheDocument();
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
  it('envía el código elegido, sin nota si queda vacía, y ofrece el paso siguiente', async () => {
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
    expect(within(dialog()).queryByText(/todavía no se muestra/)).toBeNull();
    const note = within(dialog()).getByRole('textbox', { name: 'Nota (opcional)' });
    expect(note).toHaveAttribute('maxlength', '500');
    expect(note).toHaveAccessibleDescription(expect.stringContaining(PRIVACY));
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

const note = (name: string) => screen.getByRole('textbox', { name });

describe('Entrega B · notas del bloqueo (§3)', () => {
  beforeEach(() => {
    mockPermissions = new Set(['operations.execution_orders.read_assigned']);
  });

  it('«Otro motivo» exige la nota y la envía recortada', async () => {
    server = detail({ status: ExecutionOrderStatus.IN_PROGRESS, allowedActions: ['BLOCK'] });
    const { user } = await openDialog('Reportar bloqueo');
    await choose(user, 'Motivo', 'Otro motivo');
    expect(note('Nota')).toBeRequired();
    expect(confirmButton('Bloquear orden')).toBeDisabled();
    await user.type(note('Nota'), '  Calle cerrada  ');
    await user.click(confirmButton('Bloquear orden'));

    expect(api.block).toHaveBeenCalledWith(
      'eo-1',
      { reasonCode: 'OTHER', note: 'Calle cerrada' },
      3,
      expect.any(String),
    );
  });

  it('una nota rechazada se explica en su campo y conserva lo escrito', async () => {
    server = detail({ status: ExecutionOrderStatus.IN_PROGRESS, allowedActions: ['BLOCK'] });
    api.block.mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'mensaje crudo del servidor', {
        formErrors: [],
        fieldErrors: { note: ['mensaje crudo'] },
      }),
    );
    const { user, dialog } = await openDialog('Reportar bloqueo');
    await choose(user, 'Motivo', 'Falla en la red');
    await user.type(note('Nota (opcional)'), 'Dato de prueba');
    await user.click(confirmButton('Bloquear orden'));

    await waitFor(() => expect(note('Nota (opcional)')).toHaveFocus());
    expect(note('Nota (opcional)')).toHaveAttribute('aria-invalid', 'true');
    expect(note('Nota (opcional)')).toHaveValue('Dato de prueba');
    expect(dialog().textContent).not.toMatch(/mensaje crudo|No pudimos guardar/);
  });

  it('supervisión desbloquea por su ruta, con la nota obligatoria', async () => {
    mockPermissions = new Set([SUPERVISE]);
    server = detail({
      status: ExecutionOrderStatus.BLOCKED,
      allowedActions: ['UNBLOCK_SUPERVISED'],
    });
    const { user } = await openDialog('Desbloquear orden');
    await choose(user, 'Solución', 'Ya hay acceso al sitio');
    expect(confirmButton('Desbloquear')).toBeDisabled();
    await user.type(note('Nota'), 'Confirmado por teléfono');
    await user.click(confirmButton('Desbloquear'));

    expect(api.unblockSupervised).toHaveBeenCalledWith(
      'eo-1',
      { resolutionCode: 'ACCESS_RESTORED', note: 'Confirmado por teléfono' },
      3,
      expect.any(String),
    );
    expect(api.unblock).not.toHaveBeenCalled();
    expect(await screen.findByText('Orden desbloqueada.')).toBeInTheDocument();
  });

  it('reasignar una bloqueada exige el motivo y avisa que sigue bloqueada', async () => {
    mockPermissions = new Set([SUPERVISE, PLANNING]);
    server = detail({ status: ExecutionOrderStatus.BLOCKED, allowedActions: ['REASSIGN'] });
    const { user, dialog } = await openDialog('Reasignar responsable');
    expect(
      within(dialog()).getByText('La orden sigue bloqueada hasta que alguien la desbloquee.'),
    ).toBeInTheDocument();
    await choose(user, 'Persona', FIELD);
    expect(note('Motivo')).toBeRequired();
    expect(confirmButton('Reasignar')).toBeDisabled();
    await user.type(note('Motivo'), 'Cambio de turno');
    await user.click(confirmButton('Reasignar'));

    expect(api.assign).toHaveBeenCalledWith(
      'eo-1',
      { assigneeType: 'TECHNICIAN', assigneeId: 'field', reason: 'Cambio de turno' },
      3,
      expect.any(String),
    );
  });

  it('REASSIGN_REASON_REQUIRED relee la orden y pide el motivo en su campo', async () => {
    mockPermissions = new Set([SUPERVISE, PLANNING]);
    server = detail({ allowedActions: ['REASSIGN'] });
    api.assign.mockImplementationOnce(async () => {
      server = detail({
        version: 5,
        status: ExecutionOrderStatus.BLOCKED,
        allowedActions: ['REASSIGN'],
      });
      throw apiError(400, 'REASSIGN_REASON_REQUIRED');
    });
    const { user, dialog } = await openDialog('Reasignar responsable');
    await choose(user, 'Persona', FIELD);
    await user.click(confirmButton('Reasignar'));

    expect(
      await within(dialog()).findByText('Escribe el motivo: la orden está bloqueada.'),
    ).toBeInTheDocument();
    expect(note('Motivo')).toHaveAttribute('aria-invalid', 'true');
    expect(dialog().textContent).not.toMatch(/mensaje crudo/);
  });

  it('EXECUTION_ORDER_STATUS_NOT_ALLOWED relee y deja solo «Cerrar»', async () => {
    server = detail({ status: ExecutionOrderStatus.IN_PROGRESS, allowedActions: ['BLOCK'] });
    api.block.mockRejectedValue(apiError(409, 'EXECUTION_ORDER_STATUS_NOT_ALLOWED'));
    const { user, dialog } = await openDialog('Reportar bloqueo');
    const reads = api.get.mock.calls.length;
    await choose(user, 'Motivo', 'Falla en la red');
    await user.click(confirmButton('Bloquear orden'));

    expect(
      await within(dialog()).findByText('La orden cambió y esta acción ya no está disponible.'),
    ).toBeInTheDocument();
    expect(api.get.mock.calls.length).toBeGreaterThan(reads);
    expect(within(dialog()).queryByRole('button', { name: 'Bloquear orden' })).toBeNull();
  });
});

const DOUBT =
  'Úsalo solo si esta orden no debió existir. No es cancelar la visita: una cancelación cuenta como trabajo que no se hará. No se puede deshacer.';
const VISIT_NOTE =
  'Si la visita sigue abierta, se cancela y su solicitud vuelve a quedar por programar.';
const MATERIAL_NOTE = 'El material ya registrado no vuelve solo al inventario.';
const REASON = 'Orden creada dos veces';

async function openAnnul() {
  const user = userEvent.setup();
  render(<ExecutionOrdersClient />);
  await user.click(await screen.findByRole('button', { name: 'Más acciones' }));
  await user.click(screen.getByRole('menuitem', { name: 'Anular orden' }));
  const dialog = () => screen.getByRole('alertdialog', { name: '¿Anular la orden OTE-ACC-001?' });
  return { user, dialog };
}

describe('CA-14 · anular (§2)', () => {
  beforeEach(() => {
    server = detail({ allowedActions: ['ANNUL'] });
  });

  it('muestra las consecuencias, exige el motivo y anuncia el éxito', async () => {
    api.annul.mockImplementation(async () => {
      server = detail({
        version: 4,
        status: ExecutionOrderStatus.CANCELLED,
        annulled: true,
        allowedActions: [],
      });
      return {} as never;
    });
    const { user, dialog } = await openAnnul();
    expect(dialog()).toHaveAccessibleDescription(
      expect.stringMatching(
        new RegExp(`${DOUBT.slice(0, 40)}[\\s\\S]*${VISIT_NOTE}[\\s\\S]*${MATERIAL_NOTE}`),
      ),
    );
    const reason = within(dialog()).getByRole('textbox', { name: /Motivo/ });
    expect(reason).toHaveAccessibleDescription(expect.stringContaining(PRIVACY));
    await waitFor(() => expect(reason).toHaveFocus());

    await user.type(reason, 'Corto');
    await user.click(within(dialog()).getByRole('button', { name: 'Anular orden' }));
    expect(api.annul).not.toHaveBeenCalled();
    expect(reason).toHaveAttribute('aria-invalid', 'true');

    await user.clear(reason);
    await user.type(reason, REASON);
    await user.click(within(dialog()).getByRole('button', { name: 'Anular orden' }));

    expect(api.annul).toHaveBeenCalledWith('eo-1', { reason: REASON }, 3, expect.any(String));
    expect(await screen.findByText('Orden anulada.')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByText('Siguiente paso')).toBeNull();
    // CA-6: el botón ya no existe y el foco se queda dentro del panel.
    await waitFor(() =>
      expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement),
    );
  });

  it('sin visita no habla de la visita y Escape devuelve el foco a «Más acciones»', async () => {
    server = detail({ allowedActions: ['ANNUL'], schedule: { eventId: null, window: null } });
    const { user, dialog } = await openAnnul();
    expect(within(dialog()).getByText(MATERIAL_NOTE)).toBeInTheDocument();
    expect(within(dialog()).queryByText(VISIT_NOTE)).toBeNull();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Más acciones' })).toHaveFocus());
  });

  it('si la orden ya está cerrada deja el motivo a la vista y solo «Cerrar»', async () => {
    api.annul.mockRejectedValue(apiError(409, 'TERMINAL_EXECUTION_ORDER'));
    const { user, dialog } = await openAnnul();
    await user.type(within(dialog()).getByRole('textbox', { name: /Motivo/ }), REASON);
    await user.click(within(dialog()).getByRole('button', { name: 'Anular orden' }));

    const closing = await screen.findByRole('dialog', {
      name: '¿Anular la orden OTE-ACC-001?',
    });
    expect(
      within(closing).getByText('La orden ya está cerrada y no admite cambios.'),
    ).toBeInTheDocument();
    expect(within(closing).getByRole('textbox', { name: 'Motivo' })).toHaveValue(REASON);
    expect(within(closing).queryByRole('button', { name: 'Anular orden' })).toBeNull();
    await user.click(within(closing).getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByRole('dialog', { name: '¿Anular la orden OTE-ACC-001?' })).toBeNull();
  });

  it('ante un rechazo pasajero conserva el motivo y reintenta con la misma clave', async () => {
    api.annul.mockRejectedValue(new Error('network'));
    const { user, dialog } = await openAnnul();
    await user.type(within(dialog()).getByRole('textbox', { name: /Motivo/ }), REASON);
    await user.click(within(dialog()).getByRole('button', { name: 'Anular orden' }));
    expect(await within(dialog()).findByText(/No pudimos guardar el cambio/)).toBeInTheDocument();
    await user.click(within(dialog()).getByRole('button', { name: 'Anular orden' }));

    const keys = api.annul.mock.calls.map((call) => call[3]);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(within(dialog()).getByRole('textbox', { name: /Motivo/ })).toHaveValue(REASON);
  });

  it('sin conexión dice por qué y no envía', async () => {
    const { user, dialog } = await openAnnul();
    await user.type(within(dialog()).getByRole('textbox', { name: /Motivo/ }), REASON);
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    fireEvent(window, new Event('offline'));

    expect(
      within(dialog()).getByText('Sin conexión; vuelve a intentar cuando recuperes la red.'),
    ).toBeInTheDocument();
    await user.click(within(dialog()).getByRole('button', { name: 'Anular orden' }));
    expect(api.annul).not.toHaveBeenCalled();
  });
});

describe('Devolver a programación (§4 B)', () => {
  const TITLE = '¿Devolver la visita a programación?';

  beforeEach(() => {
    server = detail({
      status: ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
      allowedActions: ['CREATE_FOLLOW_UP'],
    });
  });

  async function openFollowUp() {
    const user = userEvent.setup();
    render(<ExecutionOrdersClient />);
    await user.click(await screen.findByRole('button', { name: 'Devolver a programación' }));
    const dialog = () => screen.getByRole('alertdialog', { name: TITLE });
    const confirm = () => within(dialog()).getByRole('button', { name: 'Devolver a programación' });
    return { user, dialog, confirm };
  }

  it('confirma sin pedir datos, envía el motivo fijo solo con la clave y lo anuncia', async () => {
    api.createFollowUp.mockImplementation(async () => {
      server = detail({
        version: 4,
        status: ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
        allowedActions: [],
      });
      return {} as never;
    });
    const { user, dialog, confirm } = await openFollowUp();
    expect(dialog()).toHaveAccessibleDescription(
      'La orden sigue cerrada como está. La solicitud de visita vuelve a la lista por reprogramar y, al agendarla, se crea una orden nueva.',
    );
    expect(within(dialog()).queryByRole('textbox')).toBeNull();
    await user.click(confirm());

    expect(api.createFollowUp).toHaveBeenCalledWith(
      'eo-1',
      { reasonCode: 'RETURN_TO_SCHEDULING' },
      expect.any(String),
    );
    expect(await screen.findByText('Visita devuelta a programación.')).toBeInTheDocument();
  });

  it('FOLLOW_UP_NOT_ALLOWED relee la orden y deja solo «Cerrar», sin códigos', async () => {
    api.createFollowUp.mockRejectedValue(apiError(409, 'FOLLOW_UP_NOT_ALLOWED'));
    const { user, confirm } = await openFollowUp();
    const reads = api.get.mock.calls.length;
    await user.click(confirm());

    const closing = await screen.findByRole('dialog', { name: TITLE });
    expect(
      within(closing).getByText('La orden cambió y esta acción ya no está disponible.'),
    ).toBeInTheDocument();
    expect(closing.textContent).not.toMatch(/[A-Z]{3,}_|mensaje crudo/);
    expect(api.get.mock.calls.length).toBeGreaterThan(reads);
    expect(within(closing).getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
  });
});

describe('CA-15 · último bloqueo en la consola', () => {
  const block = {
    reasonCode: 'MISSING_MATERIAL' as const,
    note: 'Faltan dos <b>conectores</b>',
    blockedAt: '2026-12-02T15:00:00.000Z',
    blockedBy: { id: 'tech-current', displayLabel: 'Persona Actual' },
    resolution: null,
  };

  async function peekLastBlock(overrides: Partial<ExecutionOrderDetailResponse>) {
    server = detail(overrides);
    render(<ExecutionOrdersClient />);
    const heading = await screen.findByRole('heading', { name: 'Último bloqueo' });
    return within(heading.closest('section')!);
  }

  it('dice motivo, nota como texto, fecha y quién', async () => {
    const section = await peekLastBlock({
      status: ExecutionOrderStatus.BLOCKED,
      allowedActions: [],
      lastBlock: block,
    });
    expect(section.getByText('Falta material o equipo')).toBeInTheDocument();
    expect(section.getByText(block.note)).toBeInTheDocument();
    expect(section.getByText(/2026.*· Persona Actual/)).toBeInTheDocument();
    expect(section.queryByText('Solución')).toBeNull();
    expect(section.queryByText('MISSING_MATERIAL')).toBeNull();
  });

  it('con solución la muestra; los registros antiguos tienen texto legible', async () => {
    const section = await peekLastBlock({
      status: ExecutionOrderStatus.IN_PROGRESS,
      allowedActions: [],
      lastBlock: {
        ...block,
        reasonCode: null,
        note: null,
        blockedBy: null,
        resolution: {
          resolutionCode: null,
          note: 'Ya se pudo entrar',
          resolvedAt: '2026-12-03T15:00:00.000Z',
          resolvedBy: { id: 'someone' },
        },
      },
    });
    expect(section.getByText('Sin motivo registrado')).toBeInTheDocument();
    expect(section.getByText('Sin solución registrada')).toBeInTheDocument();
    expect(section.getByText('Ya se pudo entrar')).toBeInTheDocument();
    expect(section.getAllByText(/· Sin nombre disponible/)).toHaveLength(2);
    expect(section.queryByText('Nota')).toBeNull();
  });

  it('una anulada mientras estaba bloqueada lo conserva sin decir que sigue bloqueada', async () => {
    const section = await peekLastBlock({
      status: ExecutionOrderStatus.CANCELLED,
      annulled: true,
      allowedActions: [],
      lastBlock: block,
    });
    expect(section.getByText('Falta material o equipo')).toBeInTheDocument();
    expect(screen.queryByText('Orden bloqueada')).toBeNull();
  });
});

describe('Ampliar el plazo del historial (spec 2027-01-01 ampliar plazo §2)', () => {
  const GONE = 'El historial ya no conserva motivos, autores ni notas.';
  const CURRENT =
    'El historial conserva motivos, autores y notas hasta el 22 de diciembre de 2028.';
  // Fecha corta: la larga se cortaba en el campo a 375 px.
  const SIX = '6 meses · hasta el 22/06/2029';
  const TWELVE = '12 meses · hasta el 22/12/2029';
  // Las 03:00 UTC del 23 son todavía el 22 en la zona de la empresa.
  const retention = {
    expiresAt: '2028-12-23T03:00:00.000Z',
    maxExpiresAt: '2030-12-23T03:00:00.000Z',
    available: true,
    options: [
      { months: 6 as const, expiresAt: '2029-06-23T03:00:00.000Z' },
      { months: 12 as const, expiresAt: '2029-12-23T03:00:00.000Z' },
    ],
  };
  const purged = { ...retention, available: false, options: [] };
  const closed = (overrides: Partial<ExecutionOrderDetailResponse> = {}) =>
    detail({
      status: ExecutionOrderStatus.COMPLETED,
      allowedActions: ['EXTEND_RETENTION'],
      historyRetention: retention,
      ...overrides,
    });
  const peek = async () => within(await screen.findByRole('dialog', { name: 'OTE-ACC-001' }));

  async function openExtend() {
    const user = userEvent.setup();
    render(<ExecutionOrdersClient />);
    await user.click(await screen.findByRole('button', { name: 'Más acciones' }));
    await user.click(screen.getByRole('menuitem', { name: 'Ampliar plazo' }));
    const dialog = () => screen.getByRole('dialog', { name: 'Ampliar plazo' });
    return { user, dialog };
  }

  async function fill(user: User, months = SIX) {
    await choose(user, 'Tiempo que se amplía', months);
    await choose(user, 'Motivo', 'Garantía');
  }

  beforeEach(() => {
    server = closed();
  });

  it('el detalle dice hasta cuándo se conserva, en la fecha de la empresa', async () => {
    render(<ExecutionOrdersClient />);
    expect(await (await peek()).findByText(CURRENT)).toBeInTheDocument();
  });

  it('con el plazo vencido lo dice y no ofrece ampliar', async () => {
    server = closed({ allowedActions: [], historyRetention: purged });
    render(<ExecutionOrdersClient />);

    expect(await (await peek()).findByText(GONE)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Más acciones' })).toBeNull();
  });

  it('una orden abierta no habla del historial ni ofrece ampliar', async () => {
    server = detail();
    render(<ExecutionOrdersClient />);

    await screen.findByRole('button', { name: 'Reasignar responsable' });
    expect(screen.queryByText(/El historial (ya no )?conserva/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Más acciones' })).toBeNull();
  });

  it('sin la acción del servidor se ve la fecha pero no el botón, aun con permiso', async () => {
    server = closed({ allowedActions: [] });
    render(<ExecutionOrdersClient />);

    expect(await (await peek()).findByText(CURRENT)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Más acciones' })).toBeNull();
  });

  it('va en «Más acciones», junto a devolver a programación, y se abre con teclado', async () => {
    const user = userEvent.setup();
    server = closed({ allowedActions: ['CREATE_FOLLOW_UP', 'EXTEND_RETENTION'] });
    render(<ExecutionOrdersClient />);
    expect(
      await screen.findByRole('button', { name: 'Devolver a programación' }),
    ).toBeInTheDocument();

    screen.getByRole('button', { name: 'Más acciones' }).focus();
    await user.keyboard('{ArrowDown}');
    const item = await screen.findByRole('menuitem', { name: 'Ampliar plazo' });
    await waitFor(() => expect(item).toHaveFocus());
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('dialog', { name: 'Ampliar plazo' })).toBeInTheDocument();
  });

  it('si es la única acción el bloque se titula «Acciones»', async () => {
    render(<ExecutionOrdersClient />);
    const drawer = await peek();

    expect(await drawer.findByRole('region', { name: 'Acciones' })).toBeInTheDocument();
    expect(drawer.queryByText('Siguiente paso')).toBeNull();
    expect(
      drawer.getByText(
        'La orden está cerrada. Solo puedes consultarla y ampliar el plazo de su historial.',
      ),
    ).toBeInTheDocument();
  });

  it('con otra acción además conserva «Siguiente paso»', async () => {
    server = closed({ allowedActions: ['CREATE_FOLLOW_UP', 'EXTEND_RETENTION'] });
    render(<ExecutionOrdersClient />);
    const drawer = await peek();

    expect(await drawer.findByRole('region', { name: 'Siguiente paso' })).toBeInTheDocument();
    expect(drawer.queryByRole('region', { name: 'Acciones' })).toBeNull();
  });

  it('sin la acción, «Cierre» conserva su texto', async () => {
    server = closed({ allowedActions: [] });
    render(<ExecutionOrdersClient />);

    expect(
      await (await peek()).findByText('La orden está cerrada y solo puede consultarse.'),
    ).toBeInTheDocument();
  });

  it('una anulada también la ofrece y avisa que es lo único que admite', async () => {
    server = closed({ status: ExecutionOrderStatus.CANCELLED, annulled: true });
    render(<ExecutionOrdersClient />);
    const drawer = await peek();

    expect(
      await drawer.findByText(
        'Orden anulada porque no debió existir. Solo puedes consultarla y ampliar el plazo de su historial.',
      ),
    ).toBeInTheDocument();
    expect(drawer.getByText(CURRENT)).toBeInTheDocument();
    expect(drawer.getByRole('region', { name: 'Acciones' })).toBeInTheDocument();
    expect(drawer.getByRole('button', { name: 'Más acciones' })).toBeInTheDocument();
  });

  it('pide tiempo y motivo, con las fechas del servidor, y advierte que no se deshace', async () => {
    const { user, dialog } = await openExtend();
    expect(within(dialog()).getByText(CURRENT)).toBeInTheDocument();
    expect(within(dialog()).getByText(/No se puede deshacer\./)).toBeInTheDocument();
    expect(confirmButton('Ampliar plazo')).toBeDisabled();

    await user.click(screen.getByRole('combobox', { name: 'Tiempo que se amplía' }));
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(
      expect.arrayContaining([SIX, TWELVE]),
    );
    await user.click(screen.getByRole('option', { name: TWELVE }));
    expect(confirmButton('Ampliar plazo')).toBeDisabled();

    await user.click(screen.getByRole('combobox', { name: 'Motivo' }));
    for (const name of [
      'Reclamo en curso',
      'Garantía',
      'Revisión interna',
      'Requerimiento de una autoridad',
    ]) {
      expect(await screen.findByRole('option', { name })).toBeInTheDocument();
    }
    await user.click(screen.getByRole('option', { name: 'Requerimiento de una autoridad' }));
    expect(confirmButton('Ampliar plazo')).toBeEnabled();
  });

  it('solo ofrece los tiempos que el servidor dice que caben', async () => {
    server = closed({ historyRetention: { ...retention, options: [retention.options[0]!] } });
    const { user } = await openExtend();

    await user.click(screen.getByRole('combobox', { name: 'Tiempo que se amplía' }));
    expect(await screen.findByRole('option', { name: SIX })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /^12 meses/ })).toBeNull();
  });

  it('envía meses, motivo, versión y clave; relee y anuncia', async () => {
    api.extendRetention.mockImplementationOnce(async () => {
      server = closed({
        version: 4,
        historyRetention: { ...retention, expiresAt: '2029-06-23T03:00:00.000Z' },
      });
      return {} as never;
    });
    const { user } = await openExtend();
    await fill(user);
    await user.click(confirmButton('Ampliar plazo'));

    expect(api.extendRetention).toHaveBeenCalledWith(
      'eo-1',
      { months: 6, reason: 'WARRANTY' },
      3,
      expect.any(String),
    );
    expect(await screen.findByText('Plazo del historial ampliado.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'El historial conserva motivos, autores y notas hasta el 22 de junio de 2029.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Ampliar plazo' })).toBeNull();
  });

  it('sin respuesta reintenta con la misma clave', async () => {
    api.extendRetention.mockRejectedValue(new Error('network'));
    const { user } = await openExtend();
    await fill(user);
    await user.click(confirmButton('Ampliar plazo'));
    await screen.findByText(/No pudimos guardar el cambio/);
    await user.click(confirmButton('Ampliar plazo'));

    const keys = api.extendRetention.mock.calls.map((call) => call[3]);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it('VERSION_CONFLICT relee, conserva lo elegido y confirma con la versión nueva', async () => {
    api.extendRetention.mockImplementationOnce(async () => {
      server = closed({ version: 8 });
      throw apiError(409, 'VERSION_CONFLICT');
    });
    const { user, dialog } = await openExtend();
    await fill(user);
    await user.click(confirmButton('Ampliar plazo'));

    expect(await within(dialog()).findByText(/Ya cargamos la versión actual/)).toBeInTheDocument();
    await user.click(confirmButton('Ampliar plazo'));
    expect(api.extendRetention.mock.calls.map((call) => call[2])).toEqual([3, 8]);
    expect(api.extendRetention.mock.calls[1]![3]).not.toBe(api.extendRetention.mock.calls[0]![3]);
  });

  it.each([
    [
      'EXECUTION_ORDER_HISTORY_PURGED',
      'El historial ya no conserva motivos, autores ni notas, así que el plazo no se puede ampliar.',
      closed({ version: 4, allowedActions: [], historyRetention: purged }),
    ],
    [
      'EXECUTION_ORDER_STATUS_NOT_ALLOWED',
      'La orden cambió y esta acción ya no está disponible.',
      detail({ version: 4, status: ExecutionOrderStatus.IN_PROGRESS, allowedActions: [] }),
    ],
  ])('%s relee y deja solo «Cerrar», sin códigos', async (code, message, next) => {
    api.extendRetention.mockImplementationOnce(async () => {
      server = next;
      throw apiError(409, code);
    });
    const { user, dialog } = await openExtend();
    const reads = api.get.mock.calls.length;
    await fill(user);
    await user.click(confirmButton('Ampliar plazo'));

    expect(await within(dialog()).findByText(message)).toBeInTheDocument();
    expect(api.get.mock.calls.length).toBeGreaterThan(reads);
    expect(within(dialog()).queryByRole('button', { name: 'Ampliar plazo' })).toBeNull();
    expect(dialog().textContent).not.toMatch(/mensaje crudo|EXECUTION_/);
    await user.click(within(dialog()).getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByRole('dialog', { name: 'Ampliar plazo' })).toBeNull();
  });

  it('EXECUTION_ORDER_RETENTION_LIMIT_REACHED relee y pide elegir entre lo que queda', async () => {
    api.extendRetention.mockImplementationOnce(async () => {
      server = closed({ historyRetention: { ...retention, options: [retention.options[0]!] } });
      throw apiError(409, 'EXECUTION_ORDER_RETENTION_LIMIT_REACHED');
    });
    const { user, dialog } = await openExtend();
    await fill(user, TWELVE);
    await user.click(confirmButton('Ampliar plazo'));

    expect(
      await within(dialog()).findByText(
        'Ese tiempo supera el máximo que admite esta orden. Elige otro.',
      ),
    ).toBeInTheDocument();
    // Lo elegido ya no cabe: no se puede confirmar sin elegir de nuevo.
    expect(confirmButton('Ampliar plazo')).toBeDisabled();
    await choose(user, 'Tiempo que se amplía', SIX);
    expect(confirmButton('Ampliar plazo')).toBeEnabled();
  });

  it('sin conexión con el diálogo abierto dice por qué y no envía', async () => {
    const { user, dialog } = await openExtend();
    await fill(user);
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });

    expect(
      await within(dialog()).findByText('Sin conexión; vuelve a intentar cuando recuperes la red.'),
    ).toBeInTheDocument();
    expect(confirmButton('Ampliar plazo')).toBeDisabled();
    expect(api.extendRetention).not.toHaveBeenCalled();
  });
});
