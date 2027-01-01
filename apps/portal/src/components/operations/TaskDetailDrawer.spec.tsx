// apps/portal/src/components/operations/TaskDetailDrawer.spec.tsx
// Detalle de la tarea: cierre visible (UX spec §8.2/§11.3), hora de la empresa y las reglas de la
// spec 2027-01-01 §6.
import type { ReactNode } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AccessPermissionKey,
  ExecutionOrderStatus,
  TaskExecutionMode,
  TaskStatus,
  TaskType,
  VisitRequestStatus,
} from '@iwana/shared';
import { CompanyZoneProvider } from '@/components/shared/company-zone';
import { createTaskVisitRequestAndRoute } from '@/components/scheduling/visit-request-origin-orchestration';
import { ApiError, assuranceApi, tasksApi, usersApi, wfmApi } from '@/lib/api-client';
import { TaskDetailDrawer, type TaskDetailDrawerProps } from './TaskDetailDrawer';

const mockPush = jest.fn();
const mockRouter = { push: mockPush };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
jest.mock('@/components/scheduling/visit-request-origin-orchestration', () => ({
  createTaskVisitRequestAndRoute: jest.fn(),
}));

let granted: AccessPermissionKey[] = [];
const mockPermissions = {
  status: 'ready',
  hasPermission: (permission: AccessPermissionKey) => granted.includes(permission),
};
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  },
  assuranceApi: { tickets: { get: jest.fn() } },
  usersApi: { searchForPicker: jest.fn() },
  wfmApi: { agendaSettings: jest.fn(), visitRequests: { list: jest.fn() } },
  tasksApi: {
    timeline: jest.fn(),
    assignmentHistory: jest.fn(),
    transition: jest.fn(),
    update: jest.fn(),
    assign: jest.fn(),
    executionOrders: { list: jest.fn() },
  },
}));

const K = AccessPermissionKey;
const TASK_ID = '11111111-1111-4111-8111-111111111111';
const ORDER_ID = '22222222-2222-4222-8222-222222222222';
const TICKET_ID = '33333333-3333-4333-8333-333333333333';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-/u;

const TASK = {
  id: TASK_ID,
  taskNumber: 'TSK-001',
  type: TaskType.FIELD_VISIT,
  status: TaskStatus.IN_PROGRESS,
  priority: 'NORMAL',
  title: 'Revisar inventario',
  description: null,
  ticketId: null,
  responsibleType: 'USER',
  responsibleRefId: 'user-001',
  recipientType: 'INTERNAL_AREA',
  recipientRefId: 'operations-area',
  recipientLabel: 'Operaciones',
  executionMode: TaskExecutionMode.FIELD_SERVICE,
  dueAt: null,
  createdAt: '2026-09-13T10:00:00.000Z',
};

function renderDrawer(
  task: Record<string, unknown> = {},
  props: Partial<TaskDetailDrawerProps> = {},
) {
  const handlers = { onClose: jest.fn(), onTaskChange: jest.fn() };
  const element = (patch: Record<string, unknown>) => (
    <TaskDetailDrawer
      open
      task={{ ...TASK, ...patch } as never}
      responsibleName="Laura Ruiz"
      userId="user-001"
      {...handlers}
      {...props}
    />
  );
  const view = render(element(task));
  return { ...handlers, ...view, element };
}

const openMenu = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Más acciones' }));
  return within(await screen.findByRole('menu'));
};

const visitList = (status?: VisitRequestStatus) =>
  jest.mocked(wfmApi.visitRequests.list).mockResolvedValue({
    items: status
      ? [{ id: 'visit', status, scheduleEventId: null, createdAt: '2026-12-01T00:00:00.000Z' }]
      : [],
  } as never);

const orderList = (status?: ExecutionOrderStatus) =>
  jest.mocked(tasksApi.executionOrders.list).mockResolvedValue({
    data: status ? [{ id: ORDER_ID, number: 'OTE-0007', status, annulled: false }] : [],
  } as never);

beforeEach(() => {
  jest.clearAllMocks();
  granted = [];
  jest.mocked(wfmApi.agendaSettings).mockResolvedValue({ timezone: 'America/Bogota' } as never);
  jest.mocked(tasksApi.timeline).mockResolvedValue([]);
  jest.mocked(tasksApi.assignmentHistory).mockResolvedValue([]);
  visitList();
  orderList();
});

describe('TaskDetailDrawer — cierre visible (OLA 4.1)', () => {
  it('expone «Cerrar» con nombre accesible y objetivo de 44 px', async () => {
    const user = userEvent.setup();
    const { onClose } = renderDrawer();

    const close = screen.getByRole('button', { name: 'Cerrar detalle de la tarea' });
    expect(close).toHaveClass('min-h-11', 'min-w-11');
    await user.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('el destinatario guardado como «NOC» se ve como «Monitoreo operativo»; sin etiqueta, el área', () => {
    const { rerender, element } = renderDrawer({
      recipientRefId: 'noc-area',
      recipientLabel: 'NOC',
    });
    expect(screen.getByText('Monitoreo operativo')).toBeInTheDocument();
    expect(screen.queryByText('NOC')).not.toBeInTheDocument();

    rerender(element({ recipientLabel: null }));
    expect(screen.getByText('Operaciones')).toBeInTheDocument();
    expect(screen.queryByText('operations-area')).not.toBeInTheDocument();
  });
});

describe('TaskDetailDrawer — hora de la empresa (CA-3)', () => {
  beforeEach(() => {
    jest
      .mocked(tasksApi.timeline)
      .mockResolvedValue([
        { id: 'ev-1', eventType: 'CREATED', occurredAt: '2026-09-13T10:00:00.000Z', payload: {} },
      ] as never);
    jest.mocked(tasksApi.assignmentHistory).mockResolvedValue([
      {
        id: 'h-1',
        newResponsibleRefId: 'user-002',
        reason: null,
        createdAt: '2026-09-13T10:00:00.000Z',
      },
    ] as never);
  });

  const drawer = (
    <TaskDetailDrawer
      open
      task={TASK as never}
      responsibleName="Laura Ruiz"
      userId={null}
      onClose={jest.fn()}
      onTaskChange={jest.fn()}
    />
  );

  it('pinta creación, historial y reasignaciones en la zona de la empresa', async () => {
    // 10:00Z son las 12:00 en Madrid (UTC+2 en septiembre), sea cual sea la zona del navegador.
    render(<CompanyZoneProvider timeZone="Europe/Madrid">{drawer}</CompanyZoneProvider>);

    await screen.findByRole('list', { name: /Historial de la tarea/u });
    expect(screen.getAllByText('13/09/2026, 12:00 p. m.')).toHaveLength(3);
  });

  it('«Vence» dice fecha y hora en la zona de la empresa', () => {
    render(
      <CompanyZoneProvider timeZone="Europe/Madrid">
        <TaskDetailDrawer
          open
          task={{ ...TASK, dueAt: '2026-09-13T14:30:00.000Z' } as never}
          responsibleName="Laura Ruiz"
          userId={null}
          onClose={jest.fn()}
          onTaskChange={jest.fn()}
        />
      </CompanyZoneProvider>,
    );

    const due = screen.getByText('Vence', { selector: 'dt' }).parentElement!;
    expect(within(due).getByText('13/09/2026, 4:30 p. m.')).toBeInTheDocument();
  });

  it('sin la zona de la empresa no pinta ninguna hora', async () => {
    render(drawer);

    await screen.findByRole('list', { name: /Historial de la tarea/u });
    expect(screen.getAllByText('Hora no disponible')).toHaveLength(3);
  });
});

describe('TaskDetailDrawer — permisos y consultas', () => {
  it('sin permisos solo lee el historial y no muestra identificadores', async () => {
    renderDrawer({ ticketId: TICKET_ID });

    expect(await screen.findByText('Sin eventos registrados.')).toBeInTheDocument();
    expect(screen.getByText('Caso vinculado')).toBeInTheDocument();
    expect(wfmApi.visitRequests.list).not.toHaveBeenCalled();
    expect(tasksApi.executionOrders.list).not.toHaveBeenCalled();
    expect(assuranceApi.tickets.get).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Más acciones' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resolver' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog').textContent).not.toMatch(UUID);
  });

  it('una tarea terminada no ofrece acciones y lo dice', () => {
    granted = [K.OPERATIONS_TASKS_TRANSITION, K.OPERATIONS_TASKS_MANAGE];
    renderDrawer({ status: TaskStatus.RESOLVED });

    expect(
      screen.getByText('Esta tarea está cerrada: ya no cambia de estado.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Más acciones' })).not.toBeInTheDocument();
  });

  it('con orden abierta ofrece «Abrir orden» y avisa al resolver', async () => {
    const user = userEvent.setup();
    granted = [
      K.OPERATIONS_TASKS_TRANSITION,
      K.OPERATIONS_EXECUTION_ORDERS_READ,
      K.WFM_DISPATCH_READ,
    ];
    orderList(ExecutionOrderStatus.IN_PROGRESS);
    renderDrawer();

    expect(await screen.findAllByRole('link', { name: 'Abrir orden' })).toHaveLength(2);
    await user.click((await openMenu(user)).getByRole('menuitem', { name: 'Resolver' }));

    const confirm = within(screen.getByRole('alertdialog', { name: '¿Resolver «TSK-001»?' }));
    expect(
      confirm.getByText(/La orden de trabajo de esta tarea sigue abierta\. Resolver/u),
    ).toBeInTheDocument();
    expect(confirm.getByRole('link', { name: 'Abrir orden' })).toHaveAttribute(
      'href',
      `/dashboard/operations/execution-orders?executionOrderId=${ORDER_ID}`,
    );
    expect(tasksApi.transition).not.toHaveBeenCalled();
  });

  it('cancelar sin poder consultar avisa, con el foco en «Mantener la tarea»', async () => {
    const user = userEvent.setup();
    granted = [K.OPERATIONS_TASKS_TRANSITION];
    renderDrawer();

    await user.click((await openMenu(user)).getByRole('menuitem', { name: 'Cancelar tarea' }));

    const confirm = within(screen.getByRole('alertdialog', { name: '¿Cancelar «TSK-001»?' }));
    expect(
      confirm.getByText('Si tiene una visita o una orden abierta, seguirán abiertas.'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(confirm.getByRole('button', { name: 'Mantener la tarea' })).toHaveFocus(),
    );
  });

  it.each([
    ['Bloquear', TaskStatus.BLOCKED, 'Cancelar'],
    ['Cancelar tarea', TaskStatus.CANCELLED, 'Mantener la tarea'],
  ])('«%s» solo cambia el estado al confirmar', async (action, status, dismiss) => {
    const user = userEvent.setup();
    granted = [K.OPERATIONS_TASKS_TRANSITION];
    jest.mocked(tasksApi.transition).mockResolvedValue({ ...TASK, status } as never);
    renderDrawer();
    const choose = async () => {
      await user.click((await openMenu(user)).getByRole('menuitem', { name: action }));
      return within(screen.getByRole('alertdialog'));
    };

    await user.click((await choose()).getByRole('button', { name: dismiss }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(tasksApi.transition).not.toHaveBeenCalled();

    await user.click((await choose()).getByRole('button', { name: action }));
    await waitFor(() => expect(tasksApi.transition).toHaveBeenCalledTimes(1));
    expect(tasksApi.transition).toHaveBeenCalledWith(TASK_ID, { status });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('sin nada abierto resuelve directo y dice a qué estado pasó', async () => {
    const user = userEvent.setup();
    granted = [
      K.OPERATIONS_TASKS_TRANSITION,
      K.OPERATIONS_EXECUTION_ORDERS_READ,
      K.WFM_DISPATCH_READ,
    ];
    jest
      .mocked(tasksApi.transition)
      .mockResolvedValue({ ...TASK, status: TaskStatus.RESOLVED } as never);
    const { onTaskChange } = renderDrawer();
    await waitFor(() => expect(wfmApi.visitRequests.list).toHaveBeenCalled());

    await user.click(await screen.findByRole('button', { name: 'Resolver' }));

    expect(
      await screen.findByText('La tarea pasó de «En progreso» a «Resuelta».'),
    ).toBeInTheDocument();
    expect(tasksApi.transition).toHaveBeenCalledWith(TASK_ID, { status: TaskStatus.RESOLVED });
    expect(onTaskChange).toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('un cambio de estado que falla no cambia nada y deja reintentar', async () => {
    const user = userEvent.setup();
    granted = [K.OPERATIONS_TASKS_TRANSITION];
    jest
      .mocked(tasksApi.transition)
      .mockRejectedValue(new ApiError(400, 'BAD_REQUEST', 'La transición A -> B'));
    const { onTaskChange } = renderDrawer({ status: TaskStatus.OPEN });

    await user.click(screen.getByRole('button', { name: 'Marcar en progreso' }));

    expect(
      await screen.findByText(/No se cambió nada: la tarea sigue en «Abierta»/u),
    ).toBeInTheDocument();
    expect(screen.queryByText(/La transición/u)).not.toBeInTheDocument();
    expect(onTaskChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(tasksApi.transition).toHaveBeenCalledTimes(2);
  });

  it('Escape cierra solo el menú y devuelve el foco a «Más acciones»', async () => {
    const user = userEvent.setup();
    granted = [K.OPERATIONS_TASKS_TRANSITION];
    const { onClose } = renderDrawer();

    const menu = await openMenu(user);
    await waitFor(() => expect(menu.getAllByRole('menuitem')[0]).toHaveFocus());
    expect(screen.getByRole('menu').style.position).toBe('fixed');
    expect(screen.getByRole('dialog')).toContainElement(screen.getByRole('menu'));
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Más acciones' })).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('pide la visita de una tarea de campo sin visita (CA-10)', async () => {
    const user = userEvent.setup();
    granted = [K.WFM_SCHEDULE_MANAGE, K.WFM_DISPATCH_READ];
    jest
      .mocked(createTaskVisitRequestAndRoute)
      .mockResolvedValue({ href: '/dashboard/scheduling' });
    renderDrawer({ status: TaskStatus.OPEN });

    await user.click(await screen.findByRole('button', { name: 'Pedir visita' }));
    expect(screen.queryByRole('button', { name: 'Agendar ahora' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Enviar a pendientes' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard/scheduling'));
    expect(createTaskVisitRequestAndRoute).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: TASK_ID, nextAction: 'send-to-pending' }),
    );
  });

  it('con una solicitud ya agendada no ofrece pedir visita', async () => {
    granted = [K.WFM_SCHEDULE_MANAGE, K.WFM_DISPATCH_READ];
    visitList(VisitRequestStatus.SCHEDULED);
    renderDrawer({ status: TaskStatus.OPEN });

    expect(await screen.findByText('Agendada')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pedir visita' })).not.toBeInTheDocument();
  });

  it('si la consulta de visita falla lo dice y no la ofrece', async () => {
    const user = userEvent.setup();
    granted = [K.WFM_SCHEDULE_MANAGE, K.WFM_DISPATCH_READ];
    jest.mocked(wfmApi.visitRequests.list).mockRejectedValue(new Error('red'));
    renderDrawer({ status: TaskStatus.OPEN });

    expect(await screen.findByText('No pudimos consultar la visita')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pedir visita' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(wfmApi.visitRequests.list).toHaveBeenCalledTimes(2);
  });

  it('el fallo del historial no bloquea el resto', async () => {
    jest.mocked(tasksApi.timeline).mockRejectedValue(new Error('red'));
    renderDrawer();

    expect(await screen.findByText('No pudimos cargar el historial')).toBeInTheDocument();
    expect(screen.getByText('Datos clave')).toBeInTheDocument();
  });

  it('una respuesta tardía de otra tarea no se pinta', async () => {
    let resolveFirst: (value: never) => void = () => {};
    jest.mocked(tasksApi.timeline).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const { rerender, element } = renderDrawer();
    rerender(element({ id: ORDER_ID, title: 'Otra tarea' }));
    await screen.findByText('Sin eventos registrados.');

    resolveFirst([
      { id: 'old', eventType: 'CREATED', occurredAt: '2026-09-13T10:00:00.000Z', payload: {} },
    ] as never);

    await waitFor(() => expect(screen.getByText('Sin eventos registrados.')).toBeInTheDocument());
    expect(screen.queryByRole('list', { name: /Historial/u })).not.toBeInTheDocument();
  });
});

describe('TaskDetailDrawer — editar y reasignar', () => {
  it('edita enviando solo lo cambiado', async () => {
    const user = userEvent.setup();
    granted = [K.OPERATIONS_TASKS_MANAGE];
    jest.mocked(tasksApi.update).mockResolvedValue({ ...TASK, title: 'Revisar bodega' } as never);
    const { onTaskChange } = renderDrawer();

    await user.click((await openMenu(user)).getByRole('menuitem', { name: 'Editar' }));
    const title = screen.getByRole('textbox', { name: /Título/u });
    await user.clear(title);
    await user.type(title, 'Revisar bodega');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    expect(await screen.findByText('Cambios guardados.')).toBeInTheDocument();
    expect(tasksApi.update).toHaveBeenCalledWith(TASK_ID, { title: 'Revisar bodega' });
    expect(onTaskChange).toHaveBeenCalled();
  });

  it('al editar enfoca el título y al descartar sin cambios vuelve a «Más acciones»', async () => {
    const user = userEvent.setup();
    granted = [K.OPERATIONS_TASKS_MANAGE];
    renderDrawer();

    await user.click((await openMenu(user)).getByRole('menuitem', { name: 'Editar' }));
    expect(screen.getByRole('textbox', { name: /Título/u })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Descartar' }));

    expect(screen.getByRole('button', { name: 'Más acciones' })).toHaveFocus();
  });

  it('sin permiso de suscriptores conserva el destinatario como texto y no lo ofrece', async () => {
    const user = userEvent.setup();
    granted = [K.OPERATIONS_TASKS_MANAGE];
    renderDrawer({
      recipientType: 'SUBSCRIBER',
      recipientRefId: TICKET_ID,
      recipientLabel: 'Ana Gil',
    });

    await user.click((await openMenu(user)).getByRole('menuitem', { name: 'Editar' }));
    expect(screen.getByText('Destinatario: Ana Gil')).toBeInTheDocument();

    const type = screen.getByRole('combobox', { name: /Tipo de destinatario/u });
    await user.click(type);
    expect(screen.queryByRole('option', { name: 'Prospecto' })).not.toBeInTheDocument();
  });

  it('salir con cambios pide confirmación', async () => {
    const user = userEvent.setup();
    granted = [K.OPERATIONS_TASKS_MANAGE];
    const { onClose } = renderDrawer();

    await user.click((await openMenu(user)).getByRole('menuitem', { name: 'Editar' }));
    await user.type(screen.getByRole('textbox', { name: /Título/u }), ' ya');
    await user.click(screen.getByRole('button', { name: 'Cerrar detalle de la tarea' }));

    expect(screen.getByRole('alertdialog', { name: '¿Salir sin guardar?' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('reasigna con motivo y conserva el nombre elegido', async () => {
    const user = userEvent.setup();
    granted = [K.OPERATIONS_TASKS_MANAGE, K.USERS_READ];
    jest.mocked(usersApi.searchForPicker).mockResolvedValue({
      data: [{ id: 'user-002', label: 'Ana Gil' }],
      total: 1,
    } as never);
    jest
      .mocked(tasksApi.assign)
      .mockRejectedValueOnce(new ApiError(400, 'BAD_REQUEST', 'detalle interno'))
      .mockResolvedValue({ ...TASK, responsibleRefId: 'user-002' } as never);
    const { onTaskChange } = renderDrawer();

    await user.click((await openMenu(user)).getByRole('menuitem', { name: 'Reasignar' }));
    await user.type(screen.getByRole('combobox', { name: /Nuevo responsable/u }), 'ana');
    await user.click(await screen.findByRole('option', { name: 'Ana Gil' }));
    await user.type(screen.getByRole('textbox', { name: /Motivo/u }), 'Turno');
    await user.click(screen.getByRole('button', { name: 'Reasignar' }));

    expect(await screen.findByText('No pudimos reasignar la tarea')).toBeInTheDocument();
    expect(screen.queryByText('detalle interno')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Reasignar' }));
    expect(await screen.findByText('Tarea reasignada.')).toBeInTheDocument();
    expect(tasksApi.assign).toHaveBeenLastCalledWith(TASK_ID, {
      responsibleType: 'USER',
      responsibleRefId: 'user-002',
      reason: 'Turno',
    });
    expect(onTaskChange).toHaveBeenCalledWith(
      expect.objectContaining({ responsibleLabel: 'Ana Gil' }),
    );
  });
});
