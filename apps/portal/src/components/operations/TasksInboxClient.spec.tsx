// apps/portal/src/components/operations/TasksInboxClient.spec.tsx
// Casos de montaje de la bandeja de tareas re-apuntados desde
// OperationsClient.spec.tsx (D-A2, split F2). Integración F5: el pie se rige
// por `meta.capabilities.randomAccess` (ADR-065 — un solo pie; el caso
// «Cargar más» ADR-064 deja de ser válido porque el listado declara
// randomAccess: true), el estado de página vive en la URL (página → push,
// filtro → replace + página 1) y los vacíos E1/E2 llevan acción (UX spec §6.1).
// QA-49 se conserva íntegro. Se mantienen los dos casos de acreditación del
// deep link `?taskId=` (spec 2026-09-13 §4.6).
import type { ReactNode } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey, TaskExecutionMode, TaskStatus } from '@iwana/shared';
import { emptyPageListMeta } from '@/lib/list-meta';
import { TasksInboxClient } from './TasksInboxClient';
import { ApiError, tasksApi } from '@/lib/api-client';

jest.mock('@/components/shared/company-zone', () =>
  require('@/components/shared/company-zone.test-double').companyZoneDouble(),
);

const mockPush = jest.fn();
const mockReplace = jest.fn();
// Patrón AssuranceClient.spec: instancia estable de params que el router
// mockeado reescribe, de modo que el componente URL-driven re-renderiza con
// la query nueva (ADR-065 §9).
let searchParamsMock = new URLSearchParams();

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () =>
      (router ??= {
        push: mockPush,
        replace: mockReplace,
      });
  })(),
  useSearchParams: () => searchParamsMock,
}));

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: (() => {
    let ctx: Record<string, unknown> | undefined;
    return () => (ctx ??= { user: { id: 'user-123', role: 'ADMIN' } });
  })(),
}));

// Permisos mutables: por defecto sin permiso de creación (conducta previa del
// spec); el caso M3.1 lo concede para observar el CTA del vacío.
const mockUsePermissions = jest.fn();
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockUsePermissions(),
}));

// La tabla y las tarjetas conviven en jsdom (se alternan por CSS): las filas se buscan en la tabla.
const findInTable = async (text: string) =>
  within(await screen.findByRole('table')).findByText(text);

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
  assuranceApi: { tickets: { get: jest.fn() } },
  tasksApi: {
    list: jest.fn().mockResolvedValue({ data: [], total: 0, page: 1, limit: 20 }),
    search: jest.fn(),
    links: jest.fn().mockResolvedValue({}),
    get: jest.fn(),
    create: jest.fn(),
    timeline: jest.fn().mockResolvedValue([]),
    assignmentHistory: jest.fn().mockResolvedValue([]),
    transition: jest.fn(),
    executionOrders: {
      get: jest.fn(),
      listActivities: jest.fn().mockResolvedValue([]),
      listItemUsage: jest.fn().mockResolvedValue([]),
      listEvidence: jest.fn().mockResolvedValue({ data: [] }),
      listTemplateVersions: jest.fn(),
    },
  },
}));

const TASKS_PATH = '/dashboard/operations/tasks';

const taskUuid = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DEEP_ID = taskUuid(901);
const GHOST_ID = taskUuid(902);

function buildTask(index: number) {
  return {
    id: taskUuid(index),
    taskNumber: `TSK-${String(index).padStart(3, '0')}`,
    type: 'INTERNAL_OPERATION',
    status: TaskStatus.OPEN,
    priority: 'NORMAL',
    title: `Tarea operativa ${index}`,
    responsibleRefId: 'user-123',
    responsibleLabel: 'Laura Ruiz',
    recipientType: 'INTERNAL_AREA',
    recipientRefId: 'operations-area',
    recipientLabel: 'Operaciones',
    executionMode: TaskExecutionMode.IMMEDIATE,
    scheduledRequired: false,
    createdAt: '2026-07-24T14:00:00.000Z',
  };
}

function buildPageMeta(overrides: { total: number; page?: number; totalPages?: number }) {
  return emptyPageListMeta({
    total: overrides.total,
    page: overrides.page ?? 1,
    totalPages: overrides.totalPages ?? 1,
    hasMore: false,
  });
}

describe('TasksInboxClient', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockUsePermissions.mockReturnValue({
      status: 'ready',
      hasPermission: () => false,
      hasAnyPermission: () => false,
    });
    searchParamsMock = new URLSearchParams();
    mockPush.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    mockReplace.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    jest.mocked(tasksApi.list).mockResolvedValue({
      data: [buildTask(1)],
      total: 1,
      page: 1,
      limit: 20,
      meta: buildPageMeta({ total: 1 }),
    } as never);
  });

  it('muestra la bandeja de tareas con su lista y su pie numerado ADR-065', async () => {
    render(<TasksInboxClient />);

    expect(screen.queryByRole('link', { name: 'Abrir Programación' })).not.toBeInTheDocument();

    expect(await findInTable('Tarea operativa 1')).toBeInTheDocument();

    // Un solo pie: paginado numerado con la cuenta del pager (ADR-065).
    expect(screen.getByText('1–1 de 1 tarea')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    // Sin strip de conteo duplicado (contrato de componente §3.2).
    expect(screen.queryByText('1 tarea')).not.toBeInTheDocument();
  });

  it('ADR-065: navega a la página 2 y la URL conserva page=2', async () => {
    const user = userEvent.setup();
    const page1 = Array.from({ length: 20 }, (_, index) => buildTask(index + 1));
    const page2 = [buildTask(21)];

    jest.mocked(tasksApi.list).mockImplementation(async (params?: { page?: number }) => {
      if (params?.page === 2) {
        return {
          data: page2,
          total: 21,
          page: 2,
          limit: 20,
          meta: buildPageMeta({ total: 21, page: 2, totalPages: 2 }),
        } as never;
      }
      return {
        data: page1,
        total: 21,
        page: 1,
        limit: 20,
        meta: buildPageMeta({ total: 21, totalPages: 2 }),
      } as never;
    });

    const { rerender } = render(<TasksInboxClient />);

    expect(await findInTable('Tarea operativa 1')).toBeInTheDocument();
    expect(screen.queryByText('Tarea operativa 21')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Página 2' }));
    // El router real re-renderiza con la URL nueva; el mock exige el mismo
    // impulso (patrón AssuranceClient.spec).
    rerender(<TasksInboxClient />);

    // ADR-065 §9: el cambio de página hace push (el botón Atrás vuelve) y la
    // URL conserva page=2.
    await waitFor(() => {
      expect(tasksApi.list).toHaveBeenCalledWith(expect.objectContaining({ page: 2, limit: 20 }));
    });
    expect(mockPush).toHaveBeenCalledWith(
      expect.stringMatching(/^\/dashboard\/operations\/tasks\?.*page=2/),
      expect.objectContaining({ scroll: false }),
    );
    expect(await findInTable('Tarea operativa 21')).toBeInTheDocument();
  });

  it('el tamaño de página de la URL manda sobre el de la respuesta anterior', async () => {
    searchParamsMock = new URLSearchParams({ limit: '50' });
    const { rerender } = render(<TasksInboxClient />);
    expect(await findInTable('Tarea operativa 1')).toBeInTheDocument();
    expect(tasksApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 50 }));

    searchParamsMock = new URLSearchParams();
    rerender(<TasksInboxClient />);

    await waitFor(() =>
      expect(tasksApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 20 })),
    );
  });

  it('tras «Reintentar» la carga el foco no queda en el body', async () => {
    const user = userEvent.setup();
    jest.mocked(tasksApi.list).mockRejectedValueOnce(new Error('red'));
    render(<TasksInboxClient />);

    await user.click(await screen.findByRole('button', { name: 'Reintentar' }));

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Tareas' })).toHaveFocus());
  });

  it('si la tarea sale de la cola, cerrar el detalle enfoca los resultados', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<TasksInboxClient />);
    await user.click(await findInTable('Tarea operativa 1'));
    jest.mocked(tasksApi.list).mockResolvedValue({
      data: [],
      total: 0,
      page: 1,
      limit: 20,
      meta: buildPageMeta({ total: 0 }),
    } as never);
    searchParamsMock = new URLSearchParams({ taskId: taskUuid(1), status: 'OPEN' });
    rerender(<TasksInboxClient />);
    await waitFor(() => expect(screen.queryByRole('table')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Cerrar detalle de la tarea' }));

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Tareas' })).toHaveFocus());
  });

  it('tras un cambio de estado manda el nombre que devuelve el servidor', async () => {
    const user = userEvent.setup();
    mockUsePermissions.mockReturnValue({
      status: 'ready',
      hasPermission: (permission: AccessPermissionKey) =>
        permission === AccessPermissionKey.OPERATIONS_TASKS_TRANSITION,
      hasAnyPermission: () => false,
    });
    const row = { ...buildTask(1), responsibleRefId: 'user-777' };
    const page = { data: [row], total: 1, meta: buildPageMeta({ total: 1 }) };
    jest.mocked(tasksApi.list).mockResolvedValue(page as never);
    jest.mocked(tasksApi.transition).mockResolvedValue({
      ...row,
      status: TaskStatus.IN_PROGRESS,
      responsibleLabel: 'Ana Gil',
    } as never);
    render(<TasksInboxClient />);
    await user.click(await findInTable('Tarea operativa 1'));
    // La recarga posterior no responde: el nombre sale de la respuesta del cambio.
    jest.mocked(tasksApi.list).mockReturnValue(new Promise(() => {}) as never);

    await user.click(await screen.findByRole('button', { name: 'Marcar en progreso' }));

    const drawer = within(screen.getByRole('dialog'));
    expect(
      await drawer.findByText('La tarea pasó de «Abierta» a «En progreso».'),
    ).toBeInTheDocument();
    expect(drawer.getByText('Ana Gil')).toBeInTheDocument();
    expect(drawer.queryByText('Responsable asignado')).not.toBeInTheDocument();
  });

  it('ADR-065: al cambiar de cola reinicia en página 1 y lo refleja con replace', async () => {
    const user = userEvent.setup();
    searchParamsMock = new URLSearchParams({ page: '3', type: 'COLLECTION' });
    const { rerender } = render(<TasksInboxClient />);
    await findInTable('Tarea operativa 1');

    await user.click(screen.getByRole('button', { name: 'Bloqueadas' }));
    rerender(<TasksInboxClient />);

    await waitFor(() => {
      expect(tasksApi.list).toHaveBeenCalledWith(
        expect.objectContaining({
          queue: 'BLOCKED',
          type: 'COLLECTION',
          page: 1,
          limit: 20,
        }),
      );
    });
    expect(mockReplace).toHaveBeenCalledWith(
      '/dashboard/operations/tasks?queue=BLOCKED&type=COLLECTION',
      expect.objectContaining({ scroll: false }),
    );
  });

  it('la cola «Mías» la resuelve el servidor: no viaja el identificador', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<TasksInboxClient />);
    await findInTable('Tarea operativa 1');

    await user.click(screen.getByRole('button', { name: 'Mías' }));
    rerender(<TasksInboxClient />);

    await waitFor(() => {
      expect(tasksApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ queue: 'MINE' }));
    });
    expect(jest.mocked(tasksApi.list).mock.calls.at(-1)![0]).not.toHaveProperty('responsibleRefId');
    expect(screen.getByRole('button', { name: 'Mías' })).toHaveAttribute('aria-pressed', 'true');
  });

  it.each([
    [{ queue: 'BLOCKED' }, 'No hay tareas en esta cola'],
    [{ queue: 'MINE' }, 'No tienes tareas asignadas'],
  ])('cola vacía %o: lo dice y ofrece «Ver todas»', async (params, title) => {
    const user = userEvent.setup();
    jest.mocked(tasksApi.list).mockResolvedValue({
      data: [],
      total: 0,
      meta: buildPageMeta({ total: 0 }),
    } as never);
    searchParamsMock = new URLSearchParams(params);

    render(<TasksInboxClient />);

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.getByText('Las demás están en «Todas».')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ver todas' }));
    expect(mockReplace).toHaveBeenCalledWith(
      '/dashboard/operations/tasks?queue=ALL',
      expect.anything(),
    );
  });

  it('E2: un filtro que no es de ninguna cola queda en «Todas» con «Limpiar filtros»', async () => {
    jest.mocked(tasksApi.list).mockResolvedValue({
      data: [],
      total: 0,
      meta: buildPageMeta({ total: 0 }),
    } as never);
    searchParamsMock = new URLSearchParams({ status: 'RESOLVED' });

    render(<TasksInboxClient />);

    expect(await screen.findByText('No hay tareas con estos filtros')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Todas' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('button', { name: 'Limpiar filtros' }).length).toBeGreaterThan(0);
  });

  it('muestra el vacío E1 con acción cuando el alcance no tiene tareas (UX spec §6.1)', async () => {
    jest.mocked(tasksApi.list).mockResolvedValue({
      data: [],
      total: 0,
      page: 1,
      limit: 20,
      meta: buildPageMeta({ total: 0 }),
    } as never);

    render(<TasksInboxClient />);

    expect(await screen.findByText('Aún no hay tareas')).toBeInTheDocument();
    // Sin permiso de creación el vacío no ofrece acción; «Actualizar» queda en la barra.
    expect(screen.queryByRole('link', { name: 'Nueva tarea' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actualizar' })).toBeInTheDocument();
  });

  it('DS P1-1: un fallo de refresco conserva las filas y no co-renderiza el vacío', async () => {
    const user = userEvent.setup();
    render(<TasksInboxClient />);
    expect(await findInTable('Tarea operativa 1')).toBeInTheDocument();

    jest.mocked(tasksApi.list).mockRejectedValueOnce(new Error('Fallo transitorio de red'));
    await user.click(screen.getByRole('button', { name: 'Actualizar' }));

    expect(await screen.findByText('No pudimos cargar la información')).toBeInTheDocument();
    // El último dato válido se conserva en pantalla (§6.7 del contrato v1.1).
    expect(await findInTable('Tarea operativa 1')).toBeInTheDocument();
    expect(screen.queryByText('Aún no hay tareas')).not.toBeInTheDocument();
  });

  it('DS P1-1: sin filas previas el error sustituye la composición vacía y «Reintentar» recupera', async () => {
    const user = userEvent.setup();
    jest.mocked(tasksApi.list).mockRejectedValueOnce(new Error('Fallo transitorio de red'));

    render(<TasksInboxClient />);

    expect(await screen.findByText('No pudimos cargar la información')).toBeInTheDocument();
    expect(screen.queryByText('Aún no hay tareas')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await findInTable('Tarea operativa 1')).toBeInTheDocument();
    expect(screen.queryByText('No pudimos cargar la información')).not.toBeInTheDocument();
  });

  it('E3: el vacío del caso no pide referencias ni identificadores', async () => {
    jest.mocked(tasksApi.list).mockResolvedValue({
      data: [],
      total: 0,
      page: 1,
      limit: 20,
      meta: buildPageMeta({ total: 0 }),
    } as never);
    searchParamsMock = new URLSearchParams({ ticketId: 'TCK-0007' });

    render(<TasksInboxClient />);

    expect(await screen.findByText('No hay tareas para ese caso')).toBeInTheDocument();
    expect(screen.getByText('Limpia los filtros para ver todas las tareas.')).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'Limpiar filtros' }).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('M3.1: el CTA del vacío lleva el estado vigente de la bandeja como returnTo', async () => {
    mockUsePermissions.mockReturnValue({
      status: 'ready',
      hasPermission: (permission: AccessPermissionKey) =>
        permission === AccessPermissionKey.OPERATIONS_TASKS_CREATE,
      hasAnyPermission: () => false,
    });
    jest.mocked(tasksApi.list).mockResolvedValue({
      data: [],
      total: 0,
      page: 3,
      limit: 20,
      meta: buildPageMeta({ total: 0, page: 3 }),
    } as never);
    searchParamsMock = new URLSearchParams({ page: '3' });

    render(<TasksInboxClient />);

    const action = await screen.findByRole('link', { name: 'Nueva tarea' });
    const href = action.getAttribute('href') ?? '';
    expect(href).toContain('/dashboard/operations/tasks/new?returnTo=');
    expect(decodeURIComponent(href.split('returnTo=')[1] ?? '')).toBe(
      '/dashboard/operations/tasks?page=3',
    );
  });

  it('QA-49: no persiste OT en el almacenamiento del navegador al operar la consola', async () => {
    const setItem = jest.spyOn(Storage.prototype, 'setItem');
    const removeItem = jest.spyOn(Storage.prototype, 'removeItem');
    const clear = jest.spyOn(Storage.prototype, 'clear');
    // jsdom no implementa IndexedDB: si el entorno no la expone, no existe
    // superficie de escritura que vigilar.
    const open = typeof indexedDB === 'undefined' ? null : jest.spyOn(indexedDB, 'open');
    const user = userEvent.setup();

    render(<TasksInboxClient />);
    await findInTable('Tarea operativa 1');

    // Cambio de cola: dispara la recarga de la lista sin tocar storage.
    await user.click(screen.getByRole('button', { name: 'Bloqueadas' }));

    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    if (open) expect(open).not.toHaveBeenCalled();

    setItem.mockRestore();
    removeItem.mockRestore();
    clear.mockRestore();
    open?.mockRestore();
  });

  const page = (rows: unknown[], extra: Record<string, unknown> = {}) =>
    ({
      data: rows,
      total: rows.length,
      meta: buildPageMeta({ total: rows.length }),
      ...extra,
    }) as never;
  const COUNTS = { ACTIVE: 18, MINE: 4, OVERDUE: 3, DUE_TODAY: 2, BLOCKED: 1, ALL: 52 };
  const lastList = () => jest.mocked(tasksApi.list).mock.calls.at(-1)![0];
  const searchBox = () => screen.getByRole('searchbox', { name: 'Buscar tarea' });

  describe('colas del servidor (CA-5, CA-13)', () => {
    it('sin parámetros abre «Activas», lo que vence primero', async () => {
      render(<TasksInboxClient />);
      await findInTable('Tarea operativa 1');

      expect(lastList()).toEqual({
        queue: 'ACTIVE',
        sortBy: 'dueAt',
        sortDir: 'asc',
        page: 1,
        limit: 20,
      });
      expect(screen.getByRole('button', { name: 'Activas' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });

    it.each([
      [{ status: 'IN_PROGRESS' }, { status: 'IN_PROGRESS' }],
      [{ responsibleRefId: 'user-123' }, { responsibleRefId: 'user-123' }],
      [{ ticketId: 'TCK-1' }, { ticketId: 'TCK-1' }],
    ])('el enlace %o sigue filtrando en «Todas», sin reinterpretarse', async (url, params) => {
      searchParamsMock = new URLSearchParams(url as Record<string, string>);
      render(<TasksInboxClient />);
      await findInTable('Tarea operativa 1');

      expect(lastList()).toEqual({ ...params, queue: 'ALL', page: 1, limit: 20 });
    });

    it('los conteos se conservan mientras recarga y se ocultan si no llegan', async () => {
      const user = userEvent.setup();
      jest.mocked(tasksApi.list).mockResolvedValue(page([buildTask(1)], { queueCounts: COUNTS }));
      render(<TasksInboxClient />);
      expect(await screen.findByRole('button', { name: /^Activas\s*18$/u })).toBeInTheDocument();

      let respond: (value: never) => void = () => {};
      jest.mocked(tasksApi.list).mockReturnValue(
        new Promise((resolve) => {
          respond = resolve;
        }) as never,
      );
      await user.click(screen.getByRole('button', { name: 'Actualizar' }));
      expect(screen.getByRole('button', { name: /^Activas\s*18$/u })).toBeInTheDocument();

      respond(page([buildTask(1)]));
      expect(await screen.findByRole('button', { name: 'Activas' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /\d$/u, pressed: true })).not.toBeInTheDocument();
    });
  });

  it('«Mías» con un filtro sin resultados no dice que no tengas tareas', async () => {
    searchParamsMock = new URLSearchParams({ queue: 'MINE', priority: 'HIGH' });
    jest.mocked(tasksApi.list).mockResolvedValue(page([]));
    render(<TasksInboxClient />);

    expect(await screen.findByRole('button', { name: 'Limpiar filtros' })).toBeInTheDocument();
    expect(screen.queryByText('No tienes tareas asignadas')).not.toBeInTheDocument();
  });

  it.each([
    [{ status: 'RESOLVED', priority: 'HIGH' }],
    [{ responsibleRefId: 'user-123', priority: 'HIGH' }],
  ])(
    'pulsar «Activas» desde %o quita el filtro de la cola y conserva la prioridad',
    async (url) => {
      const user = userEvent.setup();
      searchParamsMock = new URLSearchParams(url);
      const { rerender } = render(<TasksInboxClient />);
      await findInTable('Tarea operativa 1');

      await user.click(screen.getByRole('button', { name: 'Activas' }));
      rerender(<TasksInboxClient />);

      expect(mockReplace).toHaveBeenLastCalledWith(
        '/dashboard/operations/tasks?queue=ACTIVE&priority=HIGH',
        expect.anything(),
      );
      await waitFor(() => expect(lastList()).toMatchObject({ queue: 'ACTIVE', priority: 'HIGH' }));
      expect(lastList()).not.toHaveProperty('status');
      expect(lastList()).not.toHaveProperty('responsibleRefId');
    },
  );

  it('elegir «Estado: Resuelta» desde «Activas» pasa a «Todas»', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<TasksInboxClient />);
    await findInTable('Tarea operativa 1');

    await user.click(screen.getByRole('button', { name: 'Más filtros' }));
    const panel = within(await screen.findByRole('dialog', { name: 'Más filtros' }));
    await user.click(panel.getByRole('radio', { name: 'Resuelta' }));
    await user.click(panel.getByRole('button', { name: 'Aplicar' }));
    rerender(<TasksInboxClient />);

    await waitFor(() =>
      expect(lastList()).toMatchObject({ queue: 'ALL', status: TaskStatus.RESOLVED }),
    );
    expect(screen.getByRole('button', { name: 'Todas' })).toHaveAttribute('aria-pressed', 'true');
  });

  it.each([
    [0, 'Aún no hay tareas'],
    [5, 'No hay tareas en esta cola'],
  ])('sin parámetros y sin filas, con ALL %i dice «%s»', async (all, title) => {
    const counts = { ACTIVE: 0, MINE: 0, OVERDUE: 0, DUE_TODAY: 0, BLOCKED: 0, ALL: all };
    jest.mocked(tasksApi.list).mockResolvedValue(page([], { queueCounts: counts }));
    render(<TasksInboxClient />);

    expect(await screen.findByText(title)).toBeInTheDocument();
  });

  it('un error sin código usa el texto de la bandeja, nunca el de la API', async () => {
    const user = userEvent.setup();
    render(<TasksInboxClient />);
    await findInTable('Tarea operativa 1');
    jest.mocked(tasksApi.list).mockRejectedValue(new ApiError(500, 'UNKNOWN', 'detalle interno'));

    await user.click(screen.getByRole('button', { name: 'Actualizar' }));

    expect(await screen.findByText('Revisa tu conexión e inténtalo de nuevo.')).toBeInTheDocument();
    expect(screen.queryByText(/detalle interno/u)).not.toBeInTheDocument();
    expect(screen.queryByText(/lista anterior/u)).not.toBeInTheDocument();
  });

  it('una búsqueda fallida con filas dice que la lista es la anterior', async () => {
    const user = userEvent.setup();
    const failure = new ApiError(503, 'TASK_SEARCH_HOLDER_CHECK_UNAVAILABLE', 'x');
    Object.assign(failure, { code: 'TASK_SEARCH_HOLDER_CHECK_UNAVAILABLE' });
    jest.mocked(tasksApi.search).mockRejectedValue(failure);
    render(<TasksInboxClient />);
    await findInTable('Tarea operativa 1');

    await user.type(searchBox(), 'caja');

    expect(await screen.findByText('No pudimos buscar')).toBeInTheDocument();
    expect(screen.getByText(/Abajo sigue la lista anterior/u)).toBeInTheDocument();
    expect(screen.queryByText(/no hay resultados/iu)).not.toBeInTheDocument();
  });

  it('un 503 de zona horaria en la primera carga muestra su texto y «Reintentar»', async () => {
    const user = userEvent.setup();
    const failure = new ApiError(503, 'TASK_TIMEZONE_UNAVAILABLE', 'x');
    Object.assign(failure, { code: 'TASK_TIMEZONE_UNAVAILABLE' });
    jest.mocked(tasksApi.list).mockRejectedValueOnce(failure);
    render(<TasksInboxClient />);

    expect(await screen.findByText(/zona horaria de la empresa/u)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await findInTable('Tarea operativa 1')).toBeInTheDocument();
  });

  it('un `taskId` que no es UUID avisa del enlace roto sin pedirlo', async () => {
    searchParamsMock = new URLSearchParams({ taskId: '../users' });
    render(<TasksInboxClient />);

    expect(await screen.findByText('No pudimos abrir esta tarea')).toBeInTheDocument();
    expect(tasksApi.get).not.toHaveBeenCalled();
  });

  describe('buscador (C6-8)', () => {
    beforeEach(() => {
      jest.mocked(tasksApi.search).mockReset();
      jest.mocked(tasksApi.search).mockResolvedValue(page([buildTask(2)]));
    });

    it('con un carácter sigue el listado; desde dos busca, sin URL ni almacenamiento', async () => {
      const user = userEvent.setup();
      const setItem = jest.spyOn(Storage.prototype, 'setItem');
      render(<TasksInboxClient />);
      await findInTable('Tarea operativa 1');

      await user.type(searchBox(), 'c');
      await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
      expect(tasksApi.search).not.toHaveBeenCalled();

      await user.type(searchBox(), 'aja ');
      expect(await findInTable('Tarea operativa 2')).toBeInTheDocument();
      expect(tasksApi.search).toHaveBeenLastCalledWith({
        search: 'caja',
        queue: 'ACTIVE',
        sortBy: 'dueAt',
        sortDir: 'asc',
        page: 1,
        limit: 20,
      });
      expect(mockPush).not.toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalled();
      expect(setItem).not.toHaveBeenCalled();
      setItem.mockRestore();
    });

    it('combina con la cola y vuelve a la página 1', async () => {
      const user = userEvent.setup();
      searchParamsMock = new URLSearchParams({ queue: 'OVERDUE', page: '3' });
      const { rerender } = render(<TasksInboxClient />);
      await findInTable('Tarea operativa 1');

      await user.type(searchBox(), 'caja');
      await waitFor(() => expect(mockReplace).toHaveBeenCalled());
      rerender(<TasksInboxClient />);

      expect(mockReplace).toHaveBeenLastCalledWith(
        '/dashboard/operations/tasks?queue=OVERDUE',
        expect.anything(),
      );
      await waitFor(() =>
        expect(tasksApi.search).toHaveBeenLastCalledWith(
          expect.objectContaining({ search: 'caja', queue: 'OVERDUE', page: 1 }),
        ),
      );
    });

    it('descarta la respuesta atrasada', async () => {
      const user = userEvent.setup();
      let resolveFirst: (value: never) => void = () => {};
      jest.mocked(tasksApi.search).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }) as never,
      );
      render(<TasksInboxClient />);
      await findInTable('Tarea operativa 1');

      await user.type(searchBox(), 'ca');
      await waitFor(() => expect(tasksApi.search).toHaveBeenCalledTimes(1));
      await user.type(searchBox(), 'ja');
      await findInTable('Tarea operativa 2');
      resolveFirst(page([buildTask(3)]));

      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(screen.queryByText('Tarea operativa 3')).not.toBeInTheDocument();
    });

    it('«Limpiar filtros» borra también el texto', async () => {
      const user = userEvent.setup();
      jest.mocked(tasksApi.search).mockResolvedValue(page([]));
      render(<TasksInboxClient />);
      await findInTable('Tarea operativa 1');

      await user.type(searchBox(), 'nada');
      await user.click(await screen.findByRole('button', { name: 'Limpiar filtros' }));

      expect(searchBox()).toHaveValue('');
      expect(await findInTable('Tarea operativa 1')).toBeInTheDocument();
    });

    it.each([
      [422, 'TASK_SEARCH_TOO_BROAD', /demasiadas coincidencias/u, false],
      [503, 'TASK_SEARCH_HOLDER_CHECK_UNAVAILABLE', /comprobar los datos de los clientes/u, true],
      [503, 'TASK_SEARCH_TIMEOUT', /tardó demasiado/u, true],
      [500, 'TASK_SEARCH_FAILED', /No pudimos completar la búsqueda/u, true],
      [503, 'TASK_TIMEZONE_UNAVAILABLE', /zona horaria de la empresa/u, true],
      [429, 'RATE_LIMIT_EXCEEDED', /muchas consultas seguidas/u, true],
    ])('%i %s: texto propio y filas conservadas', async (status, code, text, retry) => {
      const user = userEvent.setup();
      const failure = new ApiError(status, code, 'mensaje de la API');
      Object.assign(failure, { status, code });
      jest.mocked(tasksApi.search).mockRejectedValue(failure);
      render(<TasksInboxClient />);
      await findInTable('Tarea operativa 1');

      await user.type(searchBox(), 'caja');

      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(screen.queryByText('mensaje de la API')).not.toBeInTheDocument();
      expect(screen.getByRole('table')).toHaveTextContent('Tarea operativa 1');
      expect(screen.queryByRole('button', { name: 'Reintentar' }) !== null).toBe(retry);
    });
  });

  describe('deep link ?taskId=', () => {
    it.each([
      ['propia', 'user-123', 'Tú'],
      ['ajena', 'aaaaaaaa-0000-4000-8000-000000000009', 'Responsable asignado'],
    ])(
      'sin etiqueta, una tarea %s pone «Tú» o el genérico, nunca el identificador',
      async (_c, id, name) => {
        // Ninguna fila comparte responsable: no hay nombre que tomar prestado.
        jest.mocked(tasksApi.list).mockResolvedValue({
          data: [{ ...buildTask(1), responsibleRefId: 'user-999' }],
          total: 1,
          meta: buildPageMeta({ total: 1 }),
        } as never);
        jest.mocked(tasksApi.get).mockResolvedValue({
          ...buildTask(9),
          id: DEEP_ID,
          responsibleRefId: id,
          responsibleLabel: undefined,
        } as never);
        searchParamsMock = new URLSearchParams({ taskId: DEEP_ID });

        render(<TasksInboxClient />);

        const drawer = within(await screen.findByRole('dialog'));
        expect(drawer.getByText(name)).toBeInTheDocument();
        expect(screen.getByRole('dialog').textContent).not.toContain(id);
      },
    );

    it('abre el detalle de la tarea llegada por deep link resolviéndola por id', async () => {
      const linked = { ...buildTask(9), id: DEEP_ID };
      jest.mocked(tasksApi.get).mockResolvedValue(linked as never);
      searchParamsMock = new URLSearchParams({ taskId: DEEP_ID });

      render(<TasksInboxClient />);

      await waitFor(() => {
        expect(tasksApi.get).toHaveBeenCalledWith(DEEP_ID);
      });
      // El drawer controlado por props se abre sobre la bandeja.
      expect(await screen.findByText('Tarea operativa 9')).toBeInTheDocument();
      expect(tasksApi.timeline).toHaveBeenCalledWith(DEEP_ID);
      expect(tasksApi.assignmentHistory).toHaveBeenCalledWith(DEEP_ID);
    });

    it('muestra la alerta E7 con acción cuando la tarea del enlace no está disponible', async () => {
      jest.mocked(tasksApi.get).mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'No disponible'));
      searchParamsMock = new URLSearchParams({ taskId: GHOST_ID });

      render(<TasksInboxClient />);

      expect(await screen.findByText('No pudimos abrir esta tarea')).toBeInTheDocument();
      const action = screen.getByRole('link', { name: 'Ver todas las tareas' });
      expect(action).toHaveAttribute('href', TASKS_PATH);
    });

    it('PROD-UX #4: la alerta E7 cede cuando «Ver todas las tareas» retira el parámetro', async () => {
      jest.mocked(tasksApi.get).mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'No disponible'));
      searchParamsMock = new URLSearchParams({ taskId: GHOST_ID });

      const { rerender } = render(<TasksInboxClient />);
      expect(await screen.findByText('No pudimos abrir esta tarea')).toBeInTheDocument();

      // El enlace del mock navega sin parámetros (el router real re-renderiza).
      searchParamsMock = new URLSearchParams();
      rerender(<TasksInboxClient />);

      await waitFor(() => {
        expect(screen.queryByText('No pudimos abrir esta tarea')).not.toBeInTheDocument();
      });
    });

    it('PROD-UX #1: el detalle ofrece un control «Cerrar» visible de 44 px que cierra el drawer', async () => {
      const user = userEvent.setup();
      const linked = { ...buildTask(9), id: DEEP_ID };
      jest.mocked(tasksApi.get).mockResolvedValue(linked as never);
      searchParamsMock = new URLSearchParams({ taskId: DEEP_ID });

      render(<TasksInboxClient />);
      await screen.findByRole('heading', { name: 'Tarea operativa 9' });

      const close = screen.getByRole('button', { name: 'Cerrar detalle de la tarea' });
      expect(close).toHaveClass('min-h-11', 'min-w-11');

      await user.click(close);

      // El cierre retira solo `taskId` (merge no destructivo, CA-06).
      expect(mockReplace).toHaveBeenCalledWith('/dashboard/operations/tasks');
      await waitFor(() => {
        expect(
          screen.queryByRole('heading', { name: 'Tarea operativa 9' }),
        ).not.toBeInTheDocument();
      });
    });

    it('PROD-UX #1: el cierre no reabre el detalle mientras la URL aún trae `taskId`', async () => {
      const user = userEvent.setup();
      const linked = { ...buildTask(9), id: DEEP_ID };
      jest.mocked(tasksApi.get).mockResolvedValue(linked as never);
      searchParamsMock = new URLSearchParams({ taskId: DEEP_ID });

      jest.mocked(tasksApi.get).mockClear();
      // El router real aplica `router.replace` después de que el cierre vacía el
      // detalle: este `replace` no toca la URL para reproducir ese intervalo.
      mockReplace.mockImplementationOnce(() => {});

      const { rerender } = render(<TasksInboxClient />);
      await screen.findByRole('heading', { name: 'Tarea operativa 9' });
      expect(tasksApi.get).toHaveBeenCalledTimes(1);

      await user.click(screen.getByRole('button', { name: 'Cerrar detalle de la tarea' }));
      rerender(<TasksInboxClient />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Tareas' })).toHaveFocus();
      });
      expect(tasksApi.get).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('heading', { name: 'Tarea operativa 9' })).not.toBeInTheDocument();

      // Cuando la URL por fin retira el parámetro y luego vuelve a traerlo, el
      // deep link se resuelve de nuevo.
      searchParamsMock = new URLSearchParams();
      rerender(<TasksInboxClient />);
      searchParamsMock = new URLSearchParams({ taskId: DEEP_ID });
      rerender(<TasksInboxClient />);
      expect(await screen.findByRole('heading', { name: 'Tarea operativa 9' })).toBeInTheDocument();
      expect(tasksApi.get).toHaveBeenCalledTimes(2);
    });

    it('PROD-UX #7: al cerrar por deep link el foco aterriza en el encabezado de resultados', async () => {
      const user = userEvent.setup();
      const linked = { ...buildTask(9), id: DEEP_ID };
      jest.mocked(tasksApi.get).mockResolvedValue(linked as never);
      searchParamsMock = new URLSearchParams({ taskId: DEEP_ID });

      render(<TasksInboxClient />);
      await screen.findByRole('heading', { name: 'Tarea operativa 9' });

      await user.click(screen.getByRole('button', { name: 'Cerrar detalle de la tarea' }));

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Tareas' })).toHaveFocus();
      });
    });

    it('PROD-UX #7: la apertura por fila conserva el retorno del foco al disparador', async () => {
      const user = userEvent.setup();
      render(<TasksInboxClient />);

      const rowButton = await within(await screen.findByRole('table')).findByRole('button', {
        name: 'Tarea operativa 1',
      });
      await user.click(rowButton);
      await screen.findByRole('heading', { name: 'Tarea operativa 1' });

      await user.click(screen.getByRole('button', { name: 'Cerrar detalle de la tarea' }));

      await waitFor(() => {
        expect(rowButton).toHaveFocus();
      });
    });

    it('un clic en cualquier celda abre el detalle y el foco vuelve al título de la fila', async () => {
      const user = userEvent.setup();
      render(<TasksInboxClient />);
      const cell = await findInTable('Laura Ruiz');
      const title = within(screen.getByRole('table')).getByRole('button', {
        name: 'Tarea operativa 1',
      });

      await user.click(cell);
      await screen.findByRole('heading', { name: 'Tarea operativa 1' });
      await user.click(screen.getByRole('button', { name: 'Cerrar detalle de la tarea' }));

      await waitFor(() => {
        expect(title).toHaveFocus();
      });
    });
  });
});
