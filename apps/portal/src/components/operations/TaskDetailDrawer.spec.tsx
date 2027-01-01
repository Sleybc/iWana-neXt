// apps/portal/src/components/operations/TaskDetailDrawer.spec.tsx
// Detalle de la tarea: cierre visible (UX spec §8.2/§11.3), hora de la empresa y las reglas de la
// spec 2027-01-01 §6.
import type { ReactNode } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AccessPermissionKey,
  ExecutionOrderStatus,
  ScheduleEventStatus,
  TASK_BLOCK_REASON_MAX_LENGTH,
  TaskExecutionMode,
  TaskStatus,
  TaskType,
  VisitRequestStatus,
} from '@iwana/shared';
import { CompanyZoneProvider } from '@/components/shared/company-zone';
import { createTaskVisitRequestAndRoute } from '@/components/scheduling/visit-request-origin-orchestration';
import { ApiError, tasksApi, usersApi, wfmApi, type TaskLinks } from '@/lib/api-client';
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
  usersApi: { searchForPicker: jest.fn() },
  wfmApi: { agendaSettings: jest.fn() },
  tasksApi: {
    timeline: jest.fn(),
    assignmentHistory: jest.fn(),
    transition: jest.fn(),
    update: jest.fn(),
    assign: jest.fn(),
    links: jest.fn(),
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

const NO_LINKS: TaskLinks = {
  visit: { state: 'NONE' },
  executionOrder: { state: 'NONE' },
  supportTicket: { state: 'NONE' },
};
const HIDDEN_LINKS: TaskLinks = {
  visit: { state: 'HIDDEN' },
  executionOrder: { state: 'HIDDEN' },
  supportTicket: { state: 'HIDDEN' },
};
const OPEN_ORDER: TaskLinks['executionOrder'] = {
  state: 'FOUND',
  id: ORDER_ID,
  number: 'OTE-0007',
  status: ExecutionOrderStatus.IN_PROGRESS,
  total: 1,
};
const visitFound = (
  patch: Partial<Extract<TaskLinks['visit'], { state: 'FOUND' }>> = {},
): TaskLinks['visit'] => ({
  state: 'FOUND',
  requestStatus: VisitRequestStatus.SCHEDULED,
  appointmentStatus: null,
  scheduledStartAt: null,
  visitRequestId: null,
  scheduleEventId: null,
  ...patch,
});

const links = (patch: Partial<TaskLinks> = {}) =>
  jest.mocked(tasksApi.links).mockResolvedValue({ ...NO_LINKS, ...patch });

beforeEach(() => {
  jest.clearAllMocks();
  granted = [];
  jest.mocked(wfmApi.agendaSettings).mockResolvedValue({ timezone: 'America/Bogota' } as never);
  jest.mocked(tasksApi.timeline).mockResolvedValue([]);
  jest.mocked(tasksApi.assignmentHistory).mockResolvedValue([]);
  links();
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
  it('sin permisos lee historial y vínculos, y no muestra identificadores', async () => {
    jest.mocked(tasksApi.links).mockResolvedValue(HIDDEN_LINKS);
    renderDrawer({ ticketId: TICKET_ID });

    expect(await screen.findByText('Sin eventos registrados.')).toBeInTheDocument();
    expect(await screen.findByText('Caso vinculado')).toBeInTheDocument();
    expect(tasksApi.links).toHaveBeenCalledTimes(1);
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
    granted = [K.OPERATIONS_TASKS_TRANSITION, K.OPERATIONS_EXECUTION_ORDERS_READ];
    links({ executionOrder: OPEN_ORDER });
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
    jest.mocked(tasksApi.links).mockResolvedValue(HIDDEN_LINKS);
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
    const reason = status === TaskStatus.BLOCKED ? 'Falta material en bodega' : null;

    await user.click((await choose()).getByRole('button', { name: dismiss }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(tasksApi.transition).not.toHaveBeenCalled();

    const confirm = await choose();
    if (reason) {
      await user.type(confirm.getByRole('textbox', { name: /Motivo del bloqueo/u }), reason);
    }
    await user.click(confirm.getByRole('button', { name: action }));
    await waitFor(() => expect(tasksApi.transition).toHaveBeenCalledTimes(1));
    expect(tasksApi.transition).toHaveBeenCalledWith(TASK_ID, {
      status,
      ...(reason ? { notes: reason } : {}),
    });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  });

  it('sin nada abierto resuelve directo y dice a qué estado pasó', async () => {
    const user = userEvent.setup();
    granted = [K.OPERATIONS_TASKS_TRANSITION];
    jest
      .mocked(tasksApi.transition)
      .mockResolvedValue({ ...TASK, status: TaskStatus.RESOLVED } as never);
    const { onTaskChange } = renderDrawer();
    await waitFor(() => expect(tasksApi.links).toHaveBeenCalled());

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

    // La primaria espera a saber si hay una orden abierta.
    await user.click(await screen.findByRole('button', { name: 'Marcar en progreso' }));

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
    links({ visit: visitFound() });
    renderDrawer({ status: TaskStatus.OPEN });

    expect(await screen.findByText('Agendada')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pedir visita' })).not.toBeInTheDocument();
  });

  describe('vínculos (GET /tasks/:id/links)', () => {
    beforeEach(() => {
      granted = [K.WFM_SCHEDULE_MANAGE, K.WFM_DISPATCH_READ, K.WFM_SCHEDULE_READ];
    });

    it.each<[string, TaskLinks['visit'], string | null, boolean]>([
      ['FOUND', visitFound(), 'Agendada', false],
      ['NONE', { state: 'NONE' }, 'Sin solicitud', true],
      ['HIDDEN', { state: 'HIDDEN' }, null, false],
      ['UNAVAILABLE', { state: 'UNAVAILABLE' }, 'No pudimos consultar la visita', false],
    ])('visita %s: qué dice y si deja pedirla', async (_state, visit, text, offers) => {
      links({ visit });
      renderDrawer({ status: TaskStatus.OPEN });
      await waitFor(() => expect(tasksApi.links).toHaveBeenCalled());
      await act(async () => {});

      expect(screen.queryByRole('button', { name: 'Pedir visita' }) !== null).toBe(offers);
      if (text) expect(screen.getByText(text)).toBeInTheDocument();
      else {
        expect(screen.queryByText('Visita', { selector: 'dt' })).not.toBeInTheDocument();
        expect(screen.queryByText('Sin solicitud')).not.toBeInTheDocument();
      }
    });

    it('reintentar repite solo el bloque que falló', async () => {
      const user = userEvent.setup();
      granted.push(K.OPERATIONS_EXECUTION_ORDERS_READ);
      links({ visit: { state: 'UNAVAILABLE' }, executionOrder: OPEN_ORDER });
      renderDrawer({ status: TaskStatus.OPEN });
      await screen.findByText('OTE-0007');
      links({ visit: visitFound(), executionOrder: { state: 'NONE' } });

      await user.click(screen.getByRole('button', { name: 'Reintentar' }));

      expect(await screen.findByText('Agendada')).toBeInTheDocument();
      expect(screen.getByText('OTE-0007')).toBeInTheDocument();
    });

    it('si toda la consulta falla no ofrece pedir visita', async () => {
      jest.mocked(tasksApi.links).mockRejectedValue(new Error('red'));
      renderDrawer({ status: TaskStatus.OPEN });

      expect(await screen.findByText('No pudimos consultar la visita')).toBeInTheDocument();
      expect(screen.getByText('No pudimos consultar la orden')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Pedir visita' })).not.toBeInTheDocument();
      expect(screen.queryByText('Sin solicitud')).not.toBeInTheDocument();
    });

    it('cita terminada con solicitud agendada ya no cuenta como abierta', async () => {
      links({
        visit: visitFound({ appointmentStatus: ScheduleEventStatus.COMPLETED }),
      });
      renderDrawer({ status: TaskStatus.OPEN });

      expect(await screen.findByRole('button', { name: 'Pedir visita' })).toBeInTheDocument();
    });

    it('solo es enlace lo que trae identificador', async () => {
      granted.push(K.OPERATIONS_EXECUTION_ORDERS_READ, K.OPERATIONS_TASKS_TRANSITION);
      links({
        visit: visitFound(),
        executionOrder: { ...OPEN_ORDER, id: null } as TaskLinks['executionOrder'],
        supportTicket: { state: 'FOUND', id: TICKET_ID, number: 'TCK-0003' },
      });
      renderDrawer({ ticketId: TICKET_ID });

      expect(await screen.findByRole('link', { name: 'TCK-0003' })).toHaveAttribute(
        'href',
        expect.stringContaining(TICKET_ID),
      );
      expect(screen.queryByRole('link', { name: 'Ver visita' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Abrir orden' })).not.toBeInTheDocument();
      // Sin enlace a la orden, la transición sigue siendo la primaria.
      expect(screen.getByRole('button', { name: 'Resolver' })).toBeInTheDocument();
    });

    it('orden y visita abiertas sin identificador: «Resolver» avisa sin enlaces', async () => {
      const user = userEvent.setup();
      granted.push(K.OPERATIONS_EXECUTION_ORDERS_READ, K.OPERATIONS_TASKS_TRANSITION);
      links({
        visit: visitFound(),
        executionOrder: { ...OPEN_ORDER, id: null } as TaskLinks['executionOrder'],
      });
      renderDrawer();
      await screen.findByText('OTE-0007');

      // Sin enlace a la orden, «Resolver» es la primaria.
      await user.click(screen.getByRole('button', { name: 'Resolver' }));

      const confirm = within(screen.getByRole('alertdialog'));
      expect(
        confirm.getByText(/La visita y la orden de esta tarea siguen abiertas/u),
      ).toBeInTheDocument();
      expect(confirm.queryByRole('link')).not.toBeInTheDocument();
    });

    it('una solicitud cancelada deja pedir visita', async () => {
      links({ visit: visitFound({ requestStatus: VisitRequestStatus.CANCELLED }) });
      renderDrawer({ status: TaskStatus.OPEN });

      expect(await screen.findByRole('button', { name: 'Pedir visita' })).toBeInTheDocument();
    });

    it('una cita sin solicitud no deja pedir otra', async () => {
      links({
        visit: visitFound({
          requestStatus: null,
          appointmentStatus: ScheduleEventStatus.SCHEDULED,
        }),
      });
      renderDrawer({ status: TaskStatus.OPEN });
      await screen.findByText('Visita', { selector: 'dt' });
      await act(async () => {});

      expect(screen.queryByRole('button', { name: 'Pedir visita' })).not.toBeInTheDocument();
    });

    it('una orden terminada no avisa al resolver', async () => {
      const user = userEvent.setup();
      granted.push(K.OPERATIONS_EXECUTION_ORDERS_READ, K.OPERATIONS_TASKS_TRANSITION);
      links({
        executionOrder: {
          ...OPEN_ORDER,
          status: ExecutionOrderStatus.COMPLETED,
        } as TaskLinks['executionOrder'],
      });
      jest
        .mocked(tasksApi.transition)
        .mockResolvedValue({ ...TASK, status: TaskStatus.RESOLVED } as never);
      renderDrawer();
      await screen.findByText('OTE-0007');

      await user.click(screen.getByRole('button', { name: 'Resolver' }));

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(tasksApi.transition).toHaveBeenCalledTimes(1);
    });

    it('resolver con visita y orden abiertas avisa y enlaza (CA-9)', async () => {
      const user = userEvent.setup();
      granted.push(K.OPERATIONS_EXECUTION_ORDERS_READ, K.OPERATIONS_TASKS_TRANSITION);
      links({
        visit: visitFound({
          appointmentStatus: ScheduleEventStatus.SCHEDULED,
          scheduleEventId: ORDER_ID,
        }),
        executionOrder: OPEN_ORDER,
      });
      renderDrawer();
      await screen.findByText('OTE-0007');

      await user.click((await openMenu(user)).getByRole('menuitem', { name: 'Resolver' }));

      const confirm = within(screen.getByRole('alertdialog'));
      expect(
        confirm.getByText(/La visita y la orden de esta tarea siguen abiertas/u),
      ).toBeInTheDocument();
      expect(confirm.getByRole('link', { name: 'Ver visita' })).toBeInTheDocument();
      expect(confirm.getByRole('link', { name: 'Abrir orden' })).toBeInTheDocument();
    });
  });

  describe('reintentar no pierde el foco (CA-11, spec §7)', () => {
    const row = (label: string) =>
      (screen.queryByText(label, { selector: 'dt' })?.nextElementSibling ??
        null) as HTMLElement | null;

    /** Falla una vez y deja la segunda consulta en manos de la prueba. */
    async function retry(
      user: ReturnType<typeof userEvent.setup>,
      key: keyof TaskLinks,
      label: string,
    ) {
      let answer: (value: TaskLinks) => void = () => {};
      links({ [key]: { state: 'UNAVAILABLE' } });
      renderDrawer({ status: TaskStatus.OPEN });
      const button = await screen.findByRole('button', { name: 'Reintentar' });
      jest.mocked(tasksApi.links).mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      button.focus();
      await user.keyboard('{Enter}');
      // Mientras carga, el bloque sigue a la vista con el foco.
      expect(row(label)).toHaveTextContent('Cargando…');
      expect(row(label)).toHaveAttribute('aria-busy', 'true');
      expect(row(label)).toHaveFocus();
      return (block: TaskLinks[keyof TaskLinks]) =>
        act(async () => answer({ ...NO_LINKS, [key]: block }));
    }

    beforeEach(() => {
      granted = [K.OPERATIONS_EXECUTION_ORDERS_READ, K.WFM_SCHEDULE_MANAGE, K.WFM_DISPATCH_READ];
    });

    it('si vuelve a fallar, queda en «Reintentar»', async () => {
      const answer = await retry(userEvent.setup(), 'executionOrder', 'Orden de trabajo');
      await answer({ state: 'UNAVAILABLE' });

      expect(screen.getByRole('button', { name: 'Reintentar' })).toHaveFocus();
    });

    it('si carga, pasa al enlace del bloque', async () => {
      const answer = await retry(userEvent.setup(), 'executionOrder', 'Orden de trabajo');
      await answer(OPEN_ORDER);

      expect(
        within(row('Orden de trabajo')!).getByRole('link', { name: 'Abrir orden' }),
      ).toHaveFocus();
    });

    it('si carga sin enlace, se queda en la fila', async () => {
      const answer = await retry(userEvent.setup(), 'visit', 'Visita');
      await answer(visitFound());

      expect(row('Visita')).toHaveTextContent('Agendada');
      expect(row('Visita')).toHaveFocus();
    });

    it('una visita sin solicitud conserva la fila y el foco', async () => {
      const answer = await retry(userEvent.setup(), 'visit', 'Visita');
      await answer({ state: 'NONE' });

      expect(row('Visita')).toHaveTextContent('Sin solicitud');
      expect(row('Visita')).toHaveFocus();
    });

    it.each(['NONE', 'HIDDEN'] as const)(
      'si resulta %s y la fila se va, pasa al título del detalle',
      async (state) => {
        const answer = await retry(userEvent.setup(), 'executionOrder', 'Orden de trabajo');
        await answer({ state });

        expect(row('Orden de trabajo')).toBeNull();
        expect(screen.getByRole('heading', { name: TASK.title })).toHaveFocus();
      },
    );

    it('no roba el foco a quien ya se movió a otra cosa', async () => {
      const answer = await retry(userEvent.setup(), 'executionOrder', 'Orden de trabajo');
      const close = screen.getByRole('button', { name: 'Cerrar detalle de la tarea' });
      close.focus();
      await answer(OPEN_ORDER);

      expect(close).toHaveFocus();
    });

    it('en la primera carga no reserva la fila de una orden que quizá no exista', async () => {
      jest.mocked(tasksApi.links).mockReturnValue(new Promise(() => {}));
      renderDrawer({ status: TaskStatus.OPEN });
      await act(async () => {});

      expect(row('Visita')).toHaveTextContent('Cargando…');
      expect(row('Orden de trabajo')).toBeNull();
    });

    it.each([
      ['carga', true],
      ['vuelve a fallar', false],
    ])('el historial, cuando %s, no deja el foco en la página', async (_, succeeds) => {
      const user = userEvent.setup();
      jest.mocked(tasksApi.timeline).mockRejectedValueOnce(new Error('red'));
      renderDrawer();
      const button = await screen.findByRole('button', { name: 'Reintentar' });
      let settle: () => void = () => {};
      jest.mocked(tasksApi.timeline).mockReturnValue(
        new Promise((resolve, reject) => {
          settle = () => (succeeds ? resolve([]) : reject(new Error('red')));
        }),
      );

      button.focus();
      await user.keyboard('{Enter}');
      const region = screen.getByRole('group', { name: 'Historial' });
      expect(region).toHaveFocus();
      await act(async () => settle());

      if (succeeds) expect(region).toHaveFocus();
      else expect(screen.getByRole('button', { name: 'Reintentar' })).toHaveFocus();
    });
  });

  describe('motivo del bloqueo (CA-14, C10-7)', () => {
    async function openBlock(user: ReturnType<typeof userEvent.setup>) {
      granted = [K.OPERATIONS_TASKS_TRANSITION];
      const handlers = renderDrawer();
      await user.click((await openMenu(user)).getByRole('menuitem', { name: 'Bloquear' }));
      const dialog = within(screen.getByRole('alertdialog'));
      return {
        ...handlers,
        dialog,
        field: dialog.getByRole('textbox', { name: /Motivo del bloqueo/u }),
        confirm: dialog.getByRole('button', { name: 'Bloquear' }),
      };
    }

    it('lo exige, pide no escribir datos del cliente y topa en el máximo del contrato', async () => {
      const user = userEvent.setup();
      const { dialog, field, confirm } = await openBlock(user);

      await waitFor(() => expect(field).toHaveFocus());
      expect(field).toHaveAttribute('maxlength', String(TASK_BLOCK_REASON_MAX_LENGTH));
      expect(dialog.getByText(/No escribas datos del cliente/u)).toBeInTheDocument();
      await user.click(confirm);
      expect(tasksApi.transition).not.toHaveBeenCalled();
    });

    it.each([
      [400, 'UNKNOWN', /no tenga datos personales/u],
      [429, 'RATE_LIMIT_EXCEEDED', /muchas consultas seguidas/u],
    ])('un %i se explica, conserva lo escrito y no ofrece «Reintentar»', async (st, code, text) => {
      const user = userEvent.setup();
      jest.mocked(tasksApi.transition).mockRejectedValue(new ApiError(st, code, 'detalle interno'));
      const { dialog, field, confirm, onTaskChange } = await openBlock(user);

      await user.type(field, 'Falta material en bodega');
      await user.click(confirm);

      expect(await dialog.findByText(text)).toBeInTheDocument();
      expect(field).toHaveValue('Falta material en bodega');
      expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
      expect(screen.queryByText('detalle interno')).not.toBeInTheDocument();
      expect(onTaskChange).not.toHaveBeenCalled();
    });

    it('el motivo, el autor y los nombres se ven en el historial', async () => {
      jest.mocked(tasksApi.timeline).mockResolvedValue([
        {
          id: 'ev-2',
          eventType: 'BLOCKED',
          occurredAt: '2026-09-14T10:00:00.000Z',
          payload: { to: 'BLOCKED', notes: 'Falta material en bodega' },
          actorUserId: TASK_ID,
          actorLabel: 'Ana Gil',
        },
      ] as never);
      jest.mocked(tasksApi.assignmentHistory).mockResolvedValue([
        {
          id: 'h-1',
          newResponsibleRefId: TICKET_ID,
          reason: null,
          createdAt: '2026-09-13T10:00:00.000Z',
          actorLabel: null,
          previousResponsibleLabel: null,
          newResponsibleLabel: 'Laura Ruiz',
        },
      ] as never);
      renderDrawer();

      expect(await screen.findByText('Motivo: Falta material en bodega')).toBeInTheDocument();
      expect(screen.getByText('Por Ana Gil')).toBeInTheDocument();
      expect(
        screen.getByText('Antes: Responsable asignado · Ahora: Laura Ruiz'),
      ).toBeInTheDocument();
      expect(screen.getByRole('dialog').textContent).not.toMatch(UUID);
    });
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

  it('reasigna con motivo, usa el nombre del servidor y vuelve a pedir los vínculos', async () => {
    const user = userEvent.setup();
    granted = [K.OPERATIONS_TASKS_MANAGE, K.USERS_READ];
    jest.mocked(usersApi.searchForPicker).mockResolvedValue({
      data: [{ id: 'user-002', label: 'Ana Gil' }],
      total: 1,
    } as never);
    jest
      .mocked(tasksApi.assign)
      .mockRejectedValueOnce(new ApiError(400, 'BAD_REQUEST', 'detalle interno'))
      .mockResolvedValue({
        ...TASK,
        responsibleRefId: 'user-002',
        responsibleLabel: 'Ana María Gil',
      } as never);
    const { onTaskChange } = renderDrawer();

    await user.click((await openMenu(user)).getByRole('menuitem', { name: 'Reasignar' }));
    await user.type(screen.getByRole('combobox', { name: /Nuevo responsable/u }), 'ana');
    await user.click(await screen.findByRole('option', { name: 'Ana Gil' }));
    await user.type(screen.getByRole('textbox', { name: /Motivo/u }), 'Turno');
    await user.click(screen.getByRole('button', { name: 'Reasignar' }));

    expect(await screen.findByText('No pudimos reasignar la tarea')).toBeInTheDocument();
    expect(screen.queryByText('detalle interno')).not.toBeInTheDocument();
    expect(screen.getByText(/revisa que el motivo no tenga datos personales/u)).toBeInTheDocument();
    expect(screen.getByText(/No escribas datos del cliente/u)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Reasignar' }));
    expect(await screen.findByText('Tarea reasignada.')).toBeInTheDocument();
    expect(tasksApi.assign).toHaveBeenLastCalledWith(TASK_ID, {
      responsibleType: 'USER',
      responsibleRefId: 'user-002',
      reason: 'Turno',
    });
    expect(onTaskChange).toHaveBeenCalledWith(
      expect.objectContaining({ responsibleLabel: 'Ana María Gil' }),
    );
    expect(tasksApi.links).toHaveBeenCalledTimes(2);
  });
});
