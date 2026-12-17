// «Nueva tarea» como página (spec 2026-12-13 §5.3). Reúne los casos de `TaskForm.spec` (formulario),
// los de `TaskIntakeClient.spec` anterior (D-A3, M3.1, returnTo) y los de la ola 5: R4, R6, D5-3,
// «atrás», foco, CA-TR-01..07.
import type { ChangeEvent } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastRegion } from '@iwana/ui';
import { TaskExecutionMode, TaskOriginContext, TaskRecipientType } from '@iwana/shared';
import { TaskIntakeClient } from './TaskIntakeClient';
import { ApiError, crmApi, subscribersApi, tasksApi } from '@/lib/api-client';
import { createTaskVisitRequestAndRoute } from '@/components/scheduling/visit-request-origin-orchestration';
import { setTestCompanyTimeZone } from '@/components/shared/company-zone.test-double';

jest.mock('@/components/shared/company-zone', () =>
  require('@/components/shared/company-zone.test-double').companyZoneDouble(),
);

const mockPush = jest.fn();
const mockReplace = jest.fn();
let searchParamsMock = new URLSearchParams();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: mockPush, replace: mockReplace });
  })(),
  useSearchParams: () => searchParamsMock,
}));

jest.mock('@/components/scheduling/visit-request-origin-orchestration', () => ({
  createTaskVisitRequestAndRoute: jest.fn(),
}));

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    status: number;
    code: string | undefined;
    constructor(message: string, status: number, code?: string) {
      super(message);
      this.status = status;
      this.code = code;
    }
  },
  crmApi: {
    listExpedientes: jest.fn().mockResolvedValue({
      data: [
        {
          id: 'pros-1',
          fullName: 'Acme Prospecto',
          municipality: 'Bogota',
          emailPrimary: 'prospecto@acme.co',
          documentNumber: '123',
        },
        { id: 'pros-2', fullName: '', municipality: '', emailPrimary: 'sin-nombre@acme.co' },
      ],
      total: 2,
    }),
  },
  subscribersApi: {
    list: jest.fn().mockResolvedValue({
      data: [
        {
          id: 'sub-1',
          commercialName: 'Suscriptor Demo',
          businessName: null,
          firstName: null,
          lastName: null,
          email: 'suscriptor@demo.co',
          documentNumber: '9001',
          city: 'Medellin',
        },
        {
          id: 'sub-2',
          commercialName: null,
          businessName: null,
          firstName: null,
          lastName: null,
          email: 'solo-correo@demo.co',
          documentNumber: '9002',
          city: null,
        },
      ],
      total: 2,
    }),
  },
  tasksApi: { create: jest.fn() },
  usersApi: {
    searchForPicker: jest.fn().mockResolvedValue({
      data: [{ id: 'user-123', label: 'Laura Ruiz', sublabel: 'laura@demo.co' }],
      total: 1,
    }),
  },
}));

jest.mock('@iwana/ui', () => {
  const actual = jest.requireActual('@iwana/ui');
  return {
    ...actual,
    Select: ({
      id,
      label,
      value,
      onChange,
      options = [],
      placeholder,
      helperText,
      disabled,
    }: {
      disabled?: boolean;
      id?: string;
      label?: string;
      helperText?: string;
      value?: string;
      onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
      options?: Array<{ value: string; label: string }>;
      placeholder?: string;
    }) => (
      <div>
        {label && <label htmlFor={id}>{label}</label>}
        <select id={id} aria-label={label} value={value} onChange={onChange} disabled={disabled}>
          <option value="">{placeholder ?? 'Selecciona'}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {helperText && <p>{helperText}</p>}
      </div>
    ),
  };
});

const CREATED_TASK = {
  id: 'task-new-001',
  taskNumber: 'TSK-20260913-001',
  type: 'INTERNAL_OPERATION',
  status: 'OPEN',
  priority: 'NORMAL',
  title: 'Validar equipo retirado',
  responsibleRefId: 'user-123',
  recipientType: 'INTERNAL_AREA',
  recipientRefId: 'operations-area',
  recipientLabel: 'Operaciones',
  executionMode: TaskExecutionMode.IMMEDIATE,
  scheduledRequired: false,
  originContext: TaskOriginContext.MANUAL,
  ticketId: null,
  createdAt: '2026-09-13T14:00:00.000Z',
  updatedAt: '2026-09-13T14:00:00.000Z',
} as never;

const TICKET_ID = '3f2b7c1e-9a4d-4e8b-8c1f-0d5a6b7c8d9e';

function setup(search = '') {
  searchParamsMock = new URLSearchParams(search);
  return render(
    <>
      <TaskIntakeClient />
      <ToastRegion />
    </>,
  );
}

// Los campos con asterisco llevan «*» (decorativo) dentro de su etiqueta.
const field = (name: string) => screen.getByLabelText(new RegExp(`^${name}\\s*\\*?$`));

async function pickResponsible(user: ReturnType<typeof userEvent.setup>) {
  await user.type(field('Responsable'), 'Lau');
  await user.click(await screen.findByRole('option', { name: /Laura Ruiz/ }));
}

async function fillValid(
  user: ReturnType<typeof userEvent.setup>,
  title = 'Validar equipo retirado',
) {
  await user.type(field('Título'), title);
  await pickResponsible(user);
  await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
}

describe('TaskIntakeClient', () => {
  // El typeahead espera 300 ms de debounce (CA-PICK-02): reloj falso para no depender de la carga.
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    // La llave del envío usa `crypto.randomUUID`, que jsdom no trae.
    let uuidCount = 0;
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      value: () => `00000000-0000-4000-8000-${String(++uuidCount).padStart(12, '0')}`,
    });
    searchParamsMock = new URLSearchParams();
    window.history.replaceState(null, '', '/dashboard/operations/tasks/new');
    jest.mocked(tasksApi.create).mockResolvedValue(CREATED_TASK);
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    Reflect.deleteProperty(globalThis.crypto, 'randomUUID');
  });

  describe('estructura', () => {
    it('CA-TR-01: h1 «Nueva tarea», secciones y acción «Crear tarea»; el h1 recibe el foco', () => {
      setup();

      expect(screen.getByRole('heading', { level: 1, name: 'Nueva tarea' })).toHaveFocus();
      expect(
        screen.getByText(
          'Registra el trabajo, a quién se asigna y para quién es. Los campos con * son obligatorios.',
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Datos de la tarea' })).toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: 'Responsable y destinatario' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Crear tarea' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Cancelar' })).toBeEnabled();
    });

    it('muestra el modo antes que cualquier campo de agenda y separa responsable de destinatario', () => {
      setup();

      expect(screen.getByLabelText('Modo de ejecución')).toBeInTheDocument();
      expect(field('Responsable')).toBeInTheDocument();
      expect(screen.getByLabelText('Tipo de destinatario')).toBeInTheDocument();
      expect(screen.queryByLabelText('Fecha de visita')).not.toBeInTheDocument();
    });

    it('la ayuda del modo cambia con el modo elegido', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup();

      expect(screen.getByText('Se trabaja de inmediato, sin fecha ni visita.')).toBeInTheDocument();
      await user.selectOptions(
        screen.getByLabelText('Modo de ejecución'),
        TaskExecutionMode.DUE_DATE,
      );
      expect(
        screen.getByText('Se trabaja antes de la fecha de vencimiento que elijas.'),
      ).toBeInTheDocument();
    });

    it('con «Monitoreo operativo» en vez de «NOC» en las áreas internas', () => {
      setup();
      const area = screen.getByLabelText('Destinatario');
      expect(within(area).getByRole('option', { name: 'Monitoreo operativo' })).toBeInTheDocument();
      expect(within(area).queryByRole('option', { name: 'NOC' })).not.toBeInTheDocument();
    });
  });

  describe('envío y destino', () => {
    it('envía el payload de siempre con responsable y destinatario', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup();

      await fillValid(user);
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

      await waitFor(() => expect(tasksApi.create).toHaveBeenCalledTimes(1));
      expect(tasksApi.create).toHaveBeenCalledWith(
        {
          type: 'INTERNAL_OPERATION',
          priority: 'NORMAL',
          title: 'Validar equipo retirado',
          originContext: TaskOriginContext.MANUAL,
          ticketId: null,
          responsibleType: 'USER',
          responsibleRefId: 'user-123',
          recipientType: 'INTERNAL_AREA',
          recipientRefId: 'operations-area',
          recipientLabel: 'Operaciones',
          executionMode: TaskExecutionMode.IMMEDIATE,
          dueAt: null,
          scheduledRequired: false,
        },
        expect.any(String),
      );
    });

    it('D-A3 + R6: el alta exitosa avisa con un Toast y reemplaza a /tasks?taskId=<nuevo>', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup();

      await fillValid(user);
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

      expect(await screen.findByText('Tarea creada.')).toBeInTheDocument();
      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith('/dashboard/operations/tasks?taskId=task-new-001'),
      );
      // «Atrás» desde la bandeja no reabre el formulario: se reemplaza, no se apila.
      expect(mockPush).not.toHaveBeenCalled();
    });

    it('M3.1: con returnTo de la bandeja, restaura su estado con el detalle abierto', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup(`returnTo=${encodeURIComponent('/dashboard/operations/tasks?status=OPEN&page=3')}`);

      await fillValid(user);
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith(
          '/dashboard/operations/tasks?status=OPEN&page=3&taskId=task-new-001',
        ),
      );
    });

    it('descarta un returnTo fuera de la lista blanca', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup(`returnTo=${encodeURIComponent('https://example.test/phishing')}`);

      await fillValid(user);
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith('/dashboard/operations/tasks?taskId=task-new-001'),
      );
    });

    it('D5-3: desde un caso de Mesa de ayuda, el éxito abre la tarea en la bandeja, no en el caso', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const returnTo = `/dashboard/assurance/tickets/${TICKET_ID}`;
      setup(`ticketId=${TICKET_ID}&fromAssurance=1&returnTo=${encodeURIComponent(returnTo)}`);

      expect(screen.getByText('Tarea vinculada a un caso')).toBeInTheDocument();
      await fillValid(user, 'Escalar revisión de avería');
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

      await waitFor(() =>
        expect(tasksApi.create).toHaveBeenCalledWith(
          expect.objectContaining({
            ticketId: TICKET_ID,
            originContext: TaskOriginContext.ASSURANCE,
            title: 'Escalar revisión de avería',
          }),
          expect.any(String),
        ),
      );
      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith('/dashboard/operations/tasks?taskId=task-new-001'),
      );
    });

    it('«Agendar ahora» crea la solicitud de visita y sigue a la ruta que devuelve', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      jest
        .mocked(createTaskVisitRequestAndRoute)
        .mockResolvedValue({ href: '/dashboard/scheduling/agenda?visitRequestId=vr-1' } as never);
      setup();

      await fillValid(user);
      await user.selectOptions(
        screen.getByLabelText('Modo de ejecución'),
        TaskExecutionMode.FIELD_SERVICE,
      );
      await user.click(screen.getByRole('radio', { name: 'Agendar ahora' }));
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

      await waitFor(() =>
        expect(createTaskVisitRequestAndRoute).toHaveBeenCalledWith(
          expect.objectContaining({ taskId: 'task-new-001', nextAction: 'schedule-now' }),
        ),
      );
      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith(
          '/dashboard/scheduling/agenda?visitRequestId=vr-1',
        ),
      );
    });

    it('fallo a medias: con la tarea ya creada bloquea sus datos, deja editable «Visita» y reenviar la reutiliza', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      jest
        .mocked(createTaskVisitRequestAndRoute)
        .mockRejectedValueOnce(new Error('Sin servicio'))
        .mockResolvedValueOnce({
          href: '/dashboard/scheduling/agenda?visitRequestId=vr-1',
        } as never);
      setup();

      await fillValid(user);
      await user.selectOptions(
        screen.getByLabelText('Modo de ejecución'),
        TaskExecutionMode.FIELD_SERVICE,
      );
      await user.click(screen.getByRole('radio', { name: 'Agendar ahora' }));
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

      expect(
        await screen.findByText('La tarea se creó, pero no se pudo seguir con la visita'),
      ).toBeInTheDocument();
      // «Datos de la tarea» y «Responsable y destinatario» ya no se editan; los valores se conservan.
      expect(field('Título')).toBeDisabled();
      expect(field('Título')).toHaveValue('Validar equipo retirado');
      expect(screen.getByLabelText('Modo de ejecución')).toBeDisabled();
      expect(screen.getByLabelText('Destinatario')).toBeDisabled();
      expect(screen.getByLabelText('Destinatario')).toHaveValue('operations-area');
      expect(field('Responsable')).toBeDisabled();
      // «Visita» sigue editable para reintentar o terminar sin solicitud.
      expect(screen.getByRole('radio', { name: 'Enviar a pendientes' })).toBeEnabled();
      expect(screen.queryByRole('button', { name: 'Crear tarea' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Continuar' }));

      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith(
          '/dashboard/scheduling/agenda?visitRequestId=vr-1',
        ),
      );
      expect(tasksApi.create).toHaveBeenCalledTimes(1);
      expect(createTaskVisitRequestAndRoute).toHaveBeenCalledTimes(2);
      expect(createTaskVisitRequestAndRoute).toHaveBeenLastCalledWith(
        expect.objectContaining({ taskId: 'task-new-001', nextAction: 'schedule-now' }),
      );
    });

    it('ofrece «Agendar ahora» y «Enviar a pendientes» solo con una tarea que requiere visita', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup();

      expect(screen.queryByRole('radio', { name: 'Agendar ahora' })).not.toBeInTheDocument();
      await user.selectOptions(
        screen.getByLabelText('Modo de ejecución'),
        TaskExecutionMode.FIELD_SERVICE,
      );
      expect(screen.getByRole('radio', { name: 'Agendar ahora' })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Enviar a pendientes' })).toBeInTheDocument();
      // CA-TR-15: la orden de trabajo no existe en esta página.
      expect(screen.queryByText('Crear orden de trabajo')).not.toBeInTheDocument();
    });

    describe('reintentos con la misma llave', () => {
      const keyOf = (call: number) => jest.mocked(tasksApi.create).mock.calls[call]![1];

      it('un fallo de red y el reenvío mandan la misma llave y el mismo cuerpo, y navega a la tarea', async () => {
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        jest.mocked(tasksApi.create).mockRejectedValueOnce(new Error('Failed to fetch'));
        setup();

        await fillValid(user);
        await user.click(screen.getByRole('button', { name: 'Crear tarea' }));
        expect(await screen.findByText('No se pudo crear la tarea')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

        await waitFor(() =>
          expect(mockReplace).toHaveBeenCalledWith(
            '/dashboard/operations/tasks?taskId=task-new-001',
          ),
        );
        expect(tasksApi.create).toHaveBeenCalledTimes(2);
        expect(keyOf(0)).toEqual(expect.any(String));
        expect(keyOf(0)).not.toBe('');
        expect(keyOf(1)).toBe(keyOf(0));
        expect(jest.mocked(tasksApi.create).mock.calls[1]![0]).toEqual(
          jest.mocked(tasksApi.create).mock.calls[0]![0],
        );
      });

      it('editar el título entre intentos conserva la llave', async () => {
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        jest.mocked(tasksApi.create).mockRejectedValueOnce(new Error('Failed to fetch'));
        setup();

        await fillValid(user);
        await user.click(screen.getByRole('button', { name: 'Crear tarea' }));
        await screen.findByText('No se pudo crear la tarea');
        await user.type(field('Título'), ' (corregido)');
        await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

        await waitFor(() => expect(tasksApi.create).toHaveBeenCalledTimes(2));
        expect(keyOf(0)).toEqual(expect.any(String));
        expect(keyOf(1)).toBe(keyOf(0));
        expect(jest.mocked(tasksApi.create).mock.calls[1]![0]).toMatchObject({
          title: 'Validar equipo retirado (corregido)',
        });
      });

      it('dos altas a propósito con el mismo contenido usan llaves distintas', async () => {
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        const first = setup();
        await fillValid(user);
        await user.click(screen.getByRole('button', { name: 'Crear tarea' }));
        await waitFor(() => expect(tasksApi.create).toHaveBeenCalledTimes(1));
        first.unmount();

        setup();
        await fillValid(user);
        await user.click(screen.getByRole('button', { name: 'Crear tarea' }));
        await waitFor(() => expect(tasksApi.create).toHaveBeenCalledTimes(2));

        expect(keyOf(0)).toEqual(expect.any(String));
        expect(keyOf(1)).toEqual(expect.any(String));
        expect(keyOf(1)).not.toBe(keyOf(0));
      });

      it('el 409 de idempotencia avisa que la tarea ya existe, sin navegar ni decir que falló', async () => {
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        const MockApiError = ApiError as unknown as new (
          message: string,
          status: number,
          code?: string,
        ) => Error;
        jest
          .mocked(tasksApi.create)
          .mockRejectedValue(
            new MockApiError('Conflicto interno', 409, 'IDEMPOTENCY_CONFLICT') as never,
          );
        setup();

        await fillValid(user);
        await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

        expect(await screen.findByText('La tarea ya existe')).toBeInTheDocument();
        expect(
          screen.getByText(
            'La tarea ya se creó en un intento anterior y no se creará otra. Revísala en Tareas.',
          ),
        ).toBeInTheDocument();
        expect(screen.queryByText('No se pudo crear la tarea')).not.toBeInTheDocument();
        expect(mockReplace).not.toHaveBeenCalled();
      });
    });
  });

  describe('cancelar y salir (R8, M3.1)', () => {
    it('sin returnTo vuelve a la bandeja con replace', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup();

      await user.click(screen.getByRole('button', { name: 'Cancelar' }));

      expect(mockReplace).toHaveBeenCalledWith('/dashboard/operations/tasks');
    });

    it('con returnTo de la bandeja vuelve a su estado sin el parámetro de detalle', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup(
        `returnTo=${encodeURIComponent('/dashboard/operations/tasks?status=OPEN&page=3&taskId=task-previa')}`,
      );

      await user.click(screen.getByRole('button', { name: 'Cancelar' }));

      expect(mockReplace).toHaveBeenCalledWith('/dashboard/operations/tasks?status=OPEN&page=3');
    });

    it('D5-3: desde un caso, «Cancelar» vuelve al caso', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const returnTo = `/dashboard/assurance/tickets/${TICKET_ID}`;
      setup(`ticketId=${TICKET_ID}&fromAssurance=1&returnTo=${encodeURIComponent(returnTo)}`);

      await user.click(screen.getByRole('button', { name: 'Cancelar' }));

      expect(mockReplace).toHaveBeenCalledWith(returnTo);
    });

    it('con cambios pide confirmar; «Seguir editando» se queda y «Salir sin guardar» sale', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup();

      await user.type(field('Título'), 'Algo a medias');
      await user.click(screen.getByRole('button', { name: 'Cancelar' }));

      const dialog = await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' });
      await user.click(within(dialog).getByRole('button', { name: 'Seguir editando' }));
      expect(mockReplace).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Cancelar' }));
      await user.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', {
          name: 'Salir sin guardar',
        }),
      );
      await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/dashboard/operations/tasks'));
    });

    it('con cambios, cerrar la pestaña dispara el aviso nativo; sin cambios, no', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup();

      const clean = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(clean);
      expect(clean.defaultPrevented).toBe(false);

      await user.type(field('Título'), 'Algo');
      await waitFor(() => {
        const dirty = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(dirty);
        expect(dirty.defaultPrevented).toBe(true);
      });
    });
  });

  describe('validación y errores (R4)', () => {
    it('con un solo error enfoca ese campo y no pinta resumen', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup();

      await pickResponsible(user);
      await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

      expect(await screen.findByText('El título es obligatorio.')).toBeInTheDocument();
      await waitFor(() => expect(field('Título')).toHaveFocus());
      expect(screen.queryByText(/campos por corregir/)).not.toBeInTheDocument();
      expect(tasksApi.create).not.toHaveBeenCalled();
    });

    it('un buscador con error (responsable) lo marca: aria-invalid y aria-describedby al mensaje', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup();

      await user.type(field('Título'), 'Tarea sin responsable');
      await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

      const message = await screen.findByText('Selecciona un responsable.');
      const picker = field('Responsable');
      expect(picker).toHaveAttribute('aria-invalid', 'true');
      expect(picker.getAttribute('aria-describedby')?.split(' ')).toContain(message.id);
      await waitFor(() => expect(picker).toHaveFocus());
    });

    it('con dos o más errores enfoca el resumen y lista solo los campos visibles', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup();

      // Sin título, sin responsable y sin destinatario; «Vence» está oculto y no entra.
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

      const summary = await screen.findByRole('group', { name: /campos por corregir/ });
      await waitFor(() => expect(summary).toHaveFocus());
      expect(within(summary).getByText('Hay 3 campos por corregir')).toBeInTheDocument();
      expect(within(summary).queryByText('Vence')).not.toBeInTheDocument();
    });

    it('«Vence» solo existe con «Con fecha límite»: se exige ahí y su error se limpia al salir', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup();

      expect(screen.queryByLabelText(/^Vence/)).not.toBeInTheDocument();
      await fillValid(user, 'Programar visita');
      await user.selectOptions(
        screen.getByLabelText('Modo de ejecución'),
        TaskExecutionMode.DUE_DATE,
      );
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));
      expect(await screen.findByText('Elige cuándo vence la tarea.')).toBeInTheDocument();
      expect(tasksApi.create).not.toHaveBeenCalled();

      await user.selectOptions(
        screen.getByLabelText('Modo de ejecución'),
        TaskExecutionMode.IMMEDIATE,
      );
      expect(screen.queryByText('Elige cuándo vence la tarea.')).not.toBeInTheDocument();
    });

    it('tras un error del servidor el foco se queda donde estaba y la página no navega', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      // El `ApiError` de este archivo es el doble de arriba: recibe (mensaje, estado).
      const MockApiError = ApiError as unknown as new (message: string, status: number) => Error;
      jest
        .mocked(tasksApi.create)
        .mockRejectedValue(new MockApiError('El servicio no responde.', 500) as never);
      setup();

      await fillValid(user);
      const submit = screen.getByRole('button', { name: 'Crear tarea' });
      await user.click(submit);

      expect(await screen.findByText('No se pudo crear la tarea')).toBeInTheDocument();
      expect(submit).toHaveFocus();
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it('el botón queda en carga sin cambiar su texto y un segundo envío se ignora', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      let resolveCreate!: (task: never) => void;
      jest.mocked(tasksApi.create).mockReturnValue(
        new Promise((resolve) => {
          resolveCreate = resolve as never;
        }) as never,
      );
      setup();

      await fillValid(user);
      const submit = screen.getByRole('button', { name: 'Crear tarea' });
      await user.click(submit);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled());
      expect(screen.queryByText('Creando...')).not.toBeInTheDocument();
      fireEvent.submit(submit.closest('form')!);

      expect(tasksApi.create).toHaveBeenCalledTimes(1);
      resolveCreate(CREATED_TASK);
      await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    });
  });

  describe('hora de la empresa', () => {
    it('CA-3: «Vence» se guarda en la hora de la empresa, no en la del navegador', async () => {
      // Ciudad de México es UTC−6 en diciembre.
      setTestCompanyTimeZone('America/Mexico_City');
      try {
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        setup();

        await user.type(field('Título'), 'Revisar contrato');
        await user.selectOptions(
          screen.getByLabelText('Modo de ejecución'),
          TaskExecutionMode.DUE_DATE,
        );
        fireEvent.change(field('Vence'), { target: { value: '2026-12-17T09:00' } });
        await pickResponsible(user);
        await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
        await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

        await waitFor(() => expect(tasksApi.create).toHaveBeenCalledTimes(1));
        expect(jest.mocked(tasksApi.create).mock.calls[0]![0]).toMatchObject({
          dueAt: '2026-12-17T15:00:00.000Z',
        });
      } finally {
        setTestCompanyTimeZone(null);
      }
    });

    it('una hora que el cambio de horario salta se avisa en el campo y no se envía', async () => {
      // En Madrid el 29 de marzo de 2026 los relojes pasan de 02:00 a 03:00: las 02:30 no existen.
      setTestCompanyTimeZone('Europe/Madrid');
      try {
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        setup();

        await user.type(field('Título'), 'Revisar contrato');
        await user.selectOptions(
          screen.getByLabelText('Modo de ejecución'),
          TaskExecutionMode.DUE_DATE,
        );
        fireEvent.change(field('Vence'), { target: { value: '2026-03-29T02:30' } });
        await pickResponsible(user);
        await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
        await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

        expect(
          await screen.findByText(/Esa fecha y hora no existen en la zona de la empresa/),
        ).toBeInTheDocument();
        expect(tasksApi.create).not.toHaveBeenCalled();
      } finally {
        setTestCompanyTimeZone(null);
      }
    });
  });

  describe('destinatarios del catálogo (CA-TR-06)', () => {
    it('prospecto: busca en el CRM, muestra municipio y nunca correo ni documento', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup();

      await user.type(field('Título'), 'Llamar nuevo lead');
      await pickResponsible(user);
      await user.selectOptions(
        screen.getByLabelText('Tipo de destinatario'),
        TaskRecipientType.PROSPECT,
      );
      await user.type(field('Buscar prospecto'), 'Ac');

      await waitFor(() =>
        expect(crmApi.listExpedientes).toHaveBeenCalledWith(
          { search: 'Ac', limit: 20, view: 'all' },
          undefined,
          expect.objectContaining({ signal: expect.any(AbortSignal) }),
        ),
      );
      const options = await within(await screen.findByRole('listbox')).findAllByRole('option');
      expect(within(options[0]!).getByText('Bogota')).toBeInTheDocument();
      // Sin nombre: «Prospecto» y nada más (nunca el correo ni el documento).
      expect(within(options[1]!).getAllByText('Prospecto')).not.toHaveLength(0);
      expect(screen.queryByText(/acme\.co/)).not.toBeInTheDocument();
      expect(screen.queryByText('123')).not.toBeInTheDocument();

      await user.click(await screen.findByRole('option', { name: /Acme Prospecto/i }));
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

      await waitFor(() =>
        expect(tasksApi.create).toHaveBeenCalledWith(
          expect.objectContaining({
            recipientType: TaskRecipientType.PROSPECT,
            recipientRefId: 'pros-1',
            recipientLabel: 'Acme Prospecto',
          }),
          expect.any(String),
        ),
      );
    });

    it('suscriptor: busca por nombre, muestra la ciudad y sin nombre dice «Suscriptor»', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup();

      await user.type(field('Título'), 'Confirmar visita técnica');
      await pickResponsible(user);
      await user.selectOptions(
        screen.getByLabelText('Tipo de destinatario'),
        TaskRecipientType.SUBSCRIBER,
      );
      await user.type(field('Buscar suscriptor'), 'Su');

      await waitFor(() =>
        expect(subscribersApi.list).toHaveBeenCalledWith(
          { search: 'Su', limit: 20, page: 1 },
          undefined,
          expect.objectContaining({ signal: expect.any(AbortSignal) }),
        ),
      );
      const options = await within(await screen.findByRole('listbox')).findAllByRole('option');
      expect(within(options[0]!).getByText('Medellin')).toBeInTheDocument();
      expect(within(options[1]!).getAllByText('Suscriptor')).not.toHaveLength(0);
      expect(screen.queryByText(/demo\.co/)).not.toBeInTheDocument();

      await user.click(await screen.findByRole('option', { name: /Suscriptor Demo/i }));
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

      await waitFor(() =>
        expect(tasksApi.create).toHaveBeenCalledWith(
          expect.objectContaining({
            recipientType: TaskRecipientType.SUBSCRIBER,
            recipientRefId: 'sub-1',
            recipientLabel: 'Suscriptor Demo',
          }),
          expect.any(String),
        ),
      );
    });

    it('contratista: pide «Nombre del destinatario» y ofrece «Referencia externa» opcional', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      setup();

      await user.selectOptions(
        screen.getByLabelText('Tipo de destinatario'),
        TaskRecipientType.CONTRACTOR,
      );

      expect(field('Nombre del destinatario')).toBeRequired();
      expect(screen.getByLabelText('Referencia externa')).not.toBeRequired();
      expect(
        screen.getByText('Se ve en la bandeja y en el detalle de la tarea.'),
      ).toBeInTheDocument();
    });
  });
});
