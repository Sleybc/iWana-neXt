// «Nueva visita» como página (spec 2026-12-13 §5.4). Reúne lo que antes probaban
// `CreateTaskSchedulingDialog.spec` y los bloques de creación de `SchedulingClient.spec`
// (llave e idempotencia, reanudación, zona horaria, vínculo con CRM) más la ola 5: R4, R6, CA-TR-11..16 (CA-TR-13, las redirecciones, en `redirects.spec.tsx`).
import { StrictMode } from 'react';
import type { ChangeEvent } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastRegion } from '@iwana/ui';
import { AccessPermissionKey, TaskExecutionMode, UserRole } from '@iwana/shared';
import { wfmPermissionsTestState } from '@/test-utils/wfm-permissions';
import { assuranceApi, crmApi, tasksApi, wfmApi } from '@/lib/api-client';
import { setTestAgendaTimeZone } from './agenda-zone.test-double';
import { NewVisitClient } from './NewVisitClient';

jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble());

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

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={typeof href === 'string' ? href : '#'} {...props}>
      {children}
    </a>
  ),
}));

// Permisos de un usuario de despacho; cada prueba puede fijar un conjunto exacto con `override`.
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () =>
    jest
      .requireActual<typeof import('@/test-utils/wfm-permissions')>('@/test-utils/wfm-permissions')
      .wfmPermissionsContextFor('ADMIN'),
}));

// Referencia estable: la ventana operativa no es lo que se prueba aquí.
const OPERATING_WINDOW = {
  operatingWindow: {
    status: 'OPEN',
    source: 'COMPANY_HOURS',
    startTime: '00:00',
    endTime: '23:45',
    reason: null,
  },
  isLoadingOperatingWindow: false,
  operatingWindowError: null,
};
jest.mock('./useOperatingWindow', () => ({
  useOperatingWindow: () => OPERATING_WINDOW,
  getOperatingWindowMessage: () => null,
}));

jest.mock('@/lib/api-client', () => {
  class MockApiError extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string, message: string) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
    }
  }
  return {
    ApiError: MockApiError,
    assuranceApi: { tickets: { findOrCreateInstallation: jest.fn(), linkWorkOrder: jest.fn() } },
    crmApi: {
      getExpediente: jest.fn(),
      linkInstallationOperationalRefs: jest.fn(),
      transitionExpedienteStatus: jest.fn(),
      listExpedientes: jest.fn().mockResolvedValue({ data: [], total: 0 }),
    },
    subscribersApi: { list: jest.fn().mockResolvedValue({ data: [], total: 0 }) },
    tasksApi: { create: jest.fn(), linkScheduleEvent: jest.fn(), linkWorkOrder: jest.fn() },
    usersApi: {
      searchForPicker: jest.fn().mockResolvedValue({
        data: [{ id: 'user-123', label: 'Laura Ruiz', sublabel: 'laura@demo.co' }],
        total: 1,
      }),
    },
    wfmApi: {
      eligibleAssignees: { list: jest.fn() },
      events: { create: jest.fn(), list: jest.fn() },
    },
  };
});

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
      disabled,
    }: {
      disabled?: boolean;
      id?: string;
      label?: string;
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
      </div>
    ),
  };
});

const ApiErrorMock = jest.requireMock('@/lib/api-client').ApiError as new (
  status: number,
  code: string,
  message: string,
) => Error;

const TECHNICIAN_ID = '11111111-1111-4111-8111-111111111111';
const EXPEDIENTE_ID = '550e8400-e29b-41d4-a716-446655440111';
const AGENDA = '/dashboard/scheduling/agenda';
const SLOT = `date=2026-12-17&start=09:00&duration=60&technicianId=${TECHNICIAN_ID}&returnTo=${encodeURIComponent(`${AGENDA}?view=day&fromDate=2026-12-17`)}`;
const CRM_LINK = `type=INSTALLATION&expedienteId=${EXPEDIENTE_ID}`;

const technician = {
  id: TECHNICIAN_ID,
  email: 'tecnico@demo.co',
  role: UserRole.TECHNICIAN,
  status: 'ACTIVE',
  tenantId: 'tenant-1',
  isOperationalResource: true,
  firstName: 'Luisa',
  lastName: 'Campos',
};

const tasksApiMock = tasksApi as unknown as Record<
  'create' | 'linkScheduleEvent' | 'linkWorkOrder',
  jest.Mock
>;
const wfmApiMock = wfmApi as unknown as {
  eligibleAssignees: { list: jest.Mock };
  events: { create: jest.Mock; list: jest.Mock };
};
const crmApiMock = crmApi as unknown as Record<
  'getExpediente' | 'linkInstallationOperationalRefs' | 'transitionExpedienteStatus',
  jest.Mock
>;
const assuranceApiMock = assuranceApi as unknown as {
  tickets: { findOrCreateInstallation: jest.Mock; linkWorkOrder: jest.Mock };
};

// Los avisos viven en un almacén del módulo: sin esto, el de una prueba aparece en la siguiente.
function clearToasts() {
  const { unmount } = render(<ToastRegion />);
  screen
    .queryAllByRole('button', { name: 'Cerrar aviso' })
    .forEach((button) => fireEvent.click(button));
  unmount();
}

function setup(search = SLOT, strict = false) {
  searchParamsMock = new URLSearchParams(search);
  const tree = (
    <>
      <NewVisitClient />
      <ToastRegion />
    </>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

// Los campos con asterisco llevan «*» (decorativo) dentro de su etiqueta; `$` evita «Tipo» ↔ «Tipo de trabajo».
const field = (name: string) => screen.getByLabelText(new RegExp(`^${name}\\s*\\*?$`));

async function ready() {
  await screen.findByRole('heading', { name: 'Tarea' });
}

async function fillTask(user: ReturnType<typeof userEvent.setup>) {
  await user.type(field('Título'), 'Visita de revisión');
  await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
}

const submit = () => screen.getByRole('button', { name: 'Crear tarea y visita' });

function buildExpediente(status: string) {
  return {
    data: {
      id: EXPEDIENTE_ID,
      status,
      fullName: 'Cliente sintético',
      address: 'Calle 1 # 2 - 3',
      municipality: 'Bogotá',
      neighborhood: 'Centro',
      completenessOverall: 90,
      email: 'cliente@demo.co',
    },
    completeness: { overall: 90, installationReadiness: { canTransition: true } },
  };
}

describe('NewVisitClient', () => {
  beforeEach(() => {
    clearToasts();
    jest.clearAllMocks();
    // La llave del envío usa `crypto.randomUUID`, que jsdom no trae.
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      value: () => '00000000-0000-4000-8000-000000000001',
    });
    window.history.replaceState(null, '', `${AGENDA}/new`);
    wfmApiMock.eligibleAssignees.list.mockResolvedValue([technician]);
    wfmApiMock.events.list.mockResolvedValue({ data: [] });
    tasksApiMock.create.mockResolvedValue({ id: 'task-1', taskNumber: 'TAR-001' });
    tasksApiMock.linkScheduleEvent.mockResolvedValue({});
    tasksApiMock.linkWorkOrder.mockResolvedValue({});
    wfmApiMock.events.create.mockResolvedValue({ id: 'evt-new', workOrderId: null });
  });

  afterEach(() => {
    wfmPermissionsTestState.override = null;
    Reflect.deleteProperty(globalThis.crypto, 'randomUUID');
    setTestAgendaTimeZone(null);
  });

  describe('estructura y campos (CA-TR-15)', () => {
    it('h1 «Nueva visita» con el foco, sección «Tarea» con los 9 campos y sección «Visita»', async () => {
      setup();
      await ready();

      expect(screen.getByRole('heading', { level: 1, name: 'Nueva visita' })).toHaveFocus();
      expect(
        screen.getByText(
          'Registra la tarea, la visita y, si hace falta, su orden de trabajo en un solo paso. Los campos con * son obligatorios.',
        ),
      ).toBeInTheDocument();
      for (const label of [
        'Título',
        'Tipo',
        'Prioridad',
        'Modo de ejecución',
        'Responsable',
        'Tipo de destinatario',
      ]) {
        expect(field(label)).toBeInTheDocument();
      }
      expect(screen.getByRole('heading', { name: 'Visita' })).toBeInTheDocument();
      expect(screen.getByText(/^Hora de llegada/)).toBeInTheDocument();
      expect(screen.getByLabelText('Tipo de trabajo')).toBeInTheDocument();
      expect(screen.getByLabelText('Responsable de agenda')).toBeInTheDocument();
    });

    it('con un modo sin visita oculta «Visita» y «Orden de trabajo»', async () => {
      const user = userEvent.setup();
      setup();
      await ready();

      await user.selectOptions(
        screen.getByLabelText('Modo de ejecución'),
        TaskExecutionMode.IMMEDIATE,
      );

      expect(screen.queryByRole('heading', { name: 'Visita' })).not.toBeInTheDocument();
      expect(screen.queryByText(/^Hora de llegada/)).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: /Orden de trabajo/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Crear tarea' })).toBeInTheDocument();
    });

    it('CA-TR-15: el interruptor «Crear orden de trabajo» solo existe en trabajo de campo', async () => {
      const user = userEvent.setup();
      setup();
      await ready();

      expect(screen.queryByRole('switch')).not.toBeInTheDocument();
      await user.selectOptions(
        screen.getByLabelText('Modo de ejecución'),
        TaskExecutionMode.FIELD_SERVICE,
      );

      const toggle = screen.getByRole('switch', { name: 'Crear orden de trabajo' });
      expect(toggle).toHaveAttribute('aria-checked', 'false');
      expect(screen.queryByLabelText(/^Resumen de la orden/)).not.toBeInTheDocument();
      await user.click(toggle);
      expect(field('Resumen de la orden')).toBeRequired();
      expect(screen.getByLabelText('Notas para campo')).toBeInTheDocument();

      // Al salir de trabajo de campo la sección y el interruptor desaparecen.
      await user.selectOptions(
        screen.getByLabelText('Modo de ejecución'),
        TaskExecutionMode.SCHEDULED,
      );
      expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    });
  });

  describe('parámetros de la URL (CA-TR-12, entrada no confiable)', () => {
    it('prellena el responsable de agenda con el técnico de la celda y descarta lo inválido', async () => {
      setup(
        `date=2026-02-31&start=25:00&duration=5&technicianId=${TECHNICIAN_ID}&returnTo=${encodeURIComponent('https://example.test/x')}`,
      );
      await ready();

      expect(screen.getByRole('combobox', { name: /^Responsable$/ })).toHaveValue('Luisa Campos');
      // Fecha, hora y duración inválidas se descartan en silencio: el campo queda vacío y la
      // duración vuelve a su valor por omisión.
      expect(document.getElementById('schedule-event-time')).not.toHaveTextContent(/\d\d:\d\d/);
      expect(screen.queryByText(/no es válido/)).not.toBeInTheDocument();
    });

    it('un técnico que no es UUID no prellena nada', async () => {
      setup('technicianId=otro');
      await ready();

      expect(screen.getByRole('combobox', { name: /^Responsable$/ })).toHaveValue('');
    });
  });

  describe('envío (R6, CA-TR-16, CA-TR-17: orquestador sin cambios)', () => {
    it('crea la tarea, el evento y los vínculos en su orden, avisa con un Toast y vuelve con el evento abierto', async () => {
      const user = userEvent.setup();
      setup();
      await ready();

      await fillTask(user);
      await user.click(submit());

      expect(await screen.findByText('Visita creada.')).toBeInTheDocument();
      expect(
        screen.getByText(/La tarea TAR-001 quedó creada con la agenda vinculada\./),
      ).toBeInTheDocument();
      expect(tasksApiMock.create).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Visita de revisión',
          responsibleRefId: TECHNICIAN_ID,
          recipientRefId: 'operations-area',
          executionMode: TaskExecutionMode.SCHEDULED,
          scheduledRequired: true,
        }),
        '00000000-0000-4000-8000-000000000001',
      );
      expect(wfmApiMock.events.create).toHaveBeenCalledWith(
        expect.objectContaining({
          scheduledStartAt: '2026-12-17T14:00:00.000Z',
          scheduledEndAt: '2026-12-17T15:00:00.000Z',
          assignedUserId: TECHNICIAN_ID,
          expedienteId: null,
        }),
      );
      expect(tasksApiMock.linkScheduleEvent).toHaveBeenCalledWith('task-1', {
        scheduleEventId: 'evt-new',
      });
      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith(
          `${AGENDA}?view=day&fromDate=2026-12-17&eventId=evt-new`,
        ),
      );
      expect(mockPush).not.toHaveBeenCalled();
    });

    // La hora de la franja es la de la pared de la empresa; el navegador de Jest no entra.
    // Nueva York el 14-mar-2027 es el día del cambio de horario (UTC−5 → UTC−4).
    it.each([
      ['Bogotá', 'America/Bogota', '2026-12-17', '2026-12-17T12:00:00.000Z'],
      ['Nueva York (14-mar-2027)', 'America/New_York', '2027-03-14', '2027-03-14T11:00:00.000Z'],
    ])(
      'la franja de las 07:00 de la empresa en %s se guarda en su hora',
      async (_name, zone, date, expectedStart) => {
        setTestAgendaTimeZone(zone);
        const user = userEvent.setup();
        setup(`date=${date}&start=07:00&duration=60&technicianId=${TECHNICIAN_ID}`);
        await ready();

        await fillTask(user);
        await user.click(submit());

        await screen.findByText('Visita creada.');
        expect(wfmApiMock.events.create).toHaveBeenCalledTimes(1);
        expect(wfmApiMock.events.create).toHaveBeenCalledWith(
          expect.objectContaining({
            scheduledStartAt: expectedStart,
            scheduledEndAt: new Date(new Date(expectedStart).getTime() + 3_600_000).toISOString(),
          }),
        );
      },
    );

    it('ante un 409 de llave con otro cuerpo muestra que la tarea ya existe y no crea otra', async () => {
      const user = userEvent.setup();
      tasksApiMock.create.mockRejectedValue(
        new ApiErrorMock(
          409,
          'IDEMPOTENCY_CONFLICT',
          'Idempotency-Key reutilizada con otro cuerpo',
        ),
      );
      setup();
      await ready();

      await fillTask(user);
      await user.click(submit());

      expect(
        await screen.findByText(
          'La tarea ya se creó en un intento anterior y no se creará otra. Revísala en Tareas.',
        ),
      ).toBeInTheDocument();
      expect(tasksApiMock.create).toHaveBeenCalledTimes(1);
      expect(tasksApiMock.linkScheduleEvent).not.toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it('un fallo antes de terminar conserva la llave y el progreso: reenviar reanuda sin duplicar la tarea', async () => {
      const user = userEvent.setup();
      wfmApiMock.events.create
        .mockRejectedValueOnce(new ApiErrorMock(503, 'UNAVAILABLE', 'Servicio no disponible'))
        .mockResolvedValueOnce({ id: 'evt-new', workOrderId: null });
      setup();
      await ready();

      await fillTask(user);
      await user.click(submit());
      expect(
        await screen.findByText('La tarea se creó, pero falta completar la visita'),
      ).toBeInTheDocument();
      expect(screen.getByText('Servicio no disponible')).toBeInTheDocument();
      expect(mockReplace).not.toHaveBeenCalled();

      // La tarea ya existe: «Tarea» se bloquea con sus valores; «Visita» sigue editable.
      expect(field('Título')).toBeDisabled();
      expect(field('Título')).toHaveValue('Visita de revisión');
      expect(screen.getByLabelText('Modo de ejecución')).toBeDisabled();
      expect(screen.getByLabelText('Dirección')).toBeEnabled();
      expect(
        screen.queryByRole('button', { name: 'Crear tarea y visita' }),
      ).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Completar visita' }));

      await screen.findByText('Visita creada.');
      // La tarea se creó una sola vez; el evento se reintentó.
      expect(tasksApiMock.create).toHaveBeenCalledTimes(1);
      expect(wfmApiMock.events.create).toHaveBeenCalledTimes(2);
      expect(tasksApiMock.linkScheduleEvent).toHaveBeenCalledTimes(1);
    });

    it('con el evento ya creado bloquea también «Visita» y reenviar solo termina los vínculos', async () => {
      const user = userEvent.setup();
      tasksApiMock.linkScheduleEvent
        .mockRejectedValueOnce(new ApiErrorMock(503, 'UNAVAILABLE', 'Servicio no disponible'))
        .mockResolvedValueOnce({});
      setup();
      await ready();

      await fillTask(user);
      await user.click(submit());
      await screen.findByText('La tarea se creó, pero falta completar la visita');

      expect(field('Título')).toBeDisabled();
      expect(screen.getByLabelText('Dirección')).toBeDisabled();
      expect(screen.getByLabelText('Tipo de trabajo')).toBeDisabled();

      await user.click(screen.getByRole('button', { name: 'Completar visita' }));

      await screen.findByText('Visita creada.');
      expect(tasksApiMock.create).toHaveBeenCalledTimes(1);
      expect(wfmApiMock.events.create).toHaveBeenCalledTimes(1);
      expect(tasksApiMock.linkScheduleEvent).toHaveBeenCalledTimes(2);
    });

    it('tras un error del servidor el foco se queda en el botón', async () => {
      const user = userEvent.setup();
      tasksApiMock.create.mockRejectedValue(new ApiErrorMock(500, 'ERROR', 'Falló el servicio'));
      setup();
      await ready();

      await fillTask(user);
      await user.click(submit());

      // §5.6, CA-TR-09: antes de que exista la tarea el título es el de «Nueva tarea».
      await screen.findByText('No se pudo crear la tarea');
      expect(screen.queryByText('No se pudo crear la visita')).not.toBeInTheDocument();
      expect(submit()).toHaveFocus();
    });

    it('el aviso de contexto (instalación) va antes que el error del servidor', async () => {
      const user = userEvent.setup();
      assuranceApiMock.tickets.findOrCreateInstallation.mockResolvedValue({
        ticket: { id: 'ticket-sintetico' },
      });
      crmApiMock.getExpediente.mockResolvedValue(buildExpediente('LISTO_PARA_INSTALACION'));
      tasksApiMock.create.mockRejectedValue(new ApiErrorMock(500, 'ERROR', 'Falló el servicio'));
      setup(`${CRM_LINK}&date=2026-12-17&start=09:00&technicianId=${TECHNICIAN_ID}`);
      const context = await screen.findByText('Agendando instalación para Cliente sintético.');

      await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
      await user.click(submit());
      const failure = await screen.findByText('No se pudo crear la tarea');

      expect(
        context.compareDocumentPosition(failure) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });
  });

  describe('salir de la página (R8)', () => {
    it('«Cancelar» sin cambios vuelve a la agenda de origen con replace', async () => {
      const user = userEvent.setup();
      setup();
      await ready();

      await user.click(screen.getByRole('button', { name: 'Cancelar' }));

      expect(mockReplace).toHaveBeenCalledWith(`${AGENDA}?view=day&fromDate=2026-12-17`);
    });

    it('con cambios pide confirmar la salida', async () => {
      const user = userEvent.setup();
      setup();
      await ready();

      await user.type(field('Título'), 'A medias');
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
      expect(mockReplace).toHaveBeenCalledWith(`${AGENDA}?view=day&fromDate=2026-12-17`);
    });

    it('si la tarea ya existe, salir pide confirmar aunque no haya cambios nuevos', async () => {
      const user = userEvent.setup();
      wfmApiMock.events.create.mockRejectedValue(
        new ApiErrorMock(503, 'UNAVAILABLE', 'Servicio no disponible'),
      );
      setup();
      await ready();
      await fillTask(user);
      await user.click(submit());
      await screen.findByText('La tarea se creó, pero falta completar la visita');

      // Se vuelve a la forma «limpia» tras el fallo: aun así existe una tarea a medio crear.
      const beforeUnload = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(beforeUnload);
      expect(beforeUnload.defaultPrevented).toBe(true);
    });
  });

  describe('validación (R4)', () => {
    it('con dos o más errores enfoca el resumen y no cuenta los campos ocultos', async () => {
      const user = userEvent.setup();
      setup('');
      await ready();

      await user.click(submit());

      const summary = await screen.findByRole('group', { name: /campos por corregir/ });
      await waitFor(() => expect(summary).toHaveFocus());
      // Sin título, responsable, destinatario, fecha y hora; «Vence» y la orden de trabajo no se ven.
      expect(within(summary).getByText('Hay 5 campos por corregir')).toBeInTheDocument();
      expect(within(summary).queryByText('Resumen de la orden')).not.toBeInTheDocument();
      expect(tasksApiMock.create).not.toHaveBeenCalled();
    });

    it('con un solo error enfoca ese campo', async () => {
      const user = userEvent.setup();
      setup();
      await ready();
      await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');

      await user.click(submit());

      expect(await screen.findByText('El título es obligatorio.')).toBeInTheDocument();
      await waitFor(() => expect(field('Título')).toHaveFocus());
    });
  });

  describe('instalación desde CRM (CA-TR-14, CA-TR-16)', () => {
    beforeEach(() => {
      assuranceApiMock.tickets.findOrCreateInstallation.mockResolvedValue({
        ticket: { id: 'ticket-sintetico' },
      });
      crmApiMock.getExpediente.mockResolvedValue(buildExpediente('LISTO_PARA_INSTALACION'));
      crmApiMock.transitionExpedienteStatus.mockResolvedValue({});
      crmApiMock.linkInstallationOperationalRefs.mockResolvedValue({});
      assuranceApiMock.tickets.linkWorkOrder.mockResolvedValue({});
    });

    it('con un identificador de expediente inválido avisa, no consulta y ofrece volver', async () => {
      setup(
        `type=INSTALLATION&expedienteId=x&returnTo=${encodeURIComponent(`${AGENDA}?view=week`)}`,
      );

      expect(
        await screen.findByText(
          'El identificador de la oportunidad no es válido para abrir el agendamiento.',
        ),
      ).toBeInTheDocument();
      expect(crmApiMock.getExpediente).not.toHaveBeenCalled();
      expect(screen.queryByRole('heading', { name: 'Tarea' })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Volver a la agenda' })).toHaveAttribute(
        'href',
        `${AGENDA}?view=week`,
      );
    });

    it('en «Listo» sin cumplir nombra lo que falta y no menciona el avance', async () => {
      crmApiMock.getExpediente.mockResolvedValue({
        ...buildExpediente('LISTO_PARA_INSTALACION'),
        completeness: {
          overall: 100,
          installationReadiness: {
            canTransition: false,
            blockingRequirements: [
              {
                sectionKey: 'address',
                sectionLabel: 'Dirección',
                fieldKey: 'address',
                fieldLabel: 'Dirección principal',
              },
            ],
          },
        },
      });
      setup(CRM_LINK);

      expect(
        await screen.findByText('Para coordinar la visita falta: dirección principal.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(/%|avance/u)).not.toBeInTheDocument();
      expect(assuranceApiMock.tickets.findOrCreateInstallation).not.toHaveBeenCalled();
    });

    it('con un avance bajo y los requisitos cumplidos sí abre el formulario', async () => {
      crmApiMock.getExpediente.mockResolvedValue({
        ...buildExpediente('LISTO_PARA_INSTALACION'),
        completeness: {
          overall: 40,
          installationReadiness: { canTransition: true, blockingRequirements: [] },
        },
      });
      assuranceApiMock.tickets.findOrCreateInstallation.mockResolvedValue({
        ticket: { id: 'TK-1' },
      });
      setup(CRM_LINK);

      expect(await screen.findByRole('heading', { name: 'Tarea' })).toBeInTheDocument();
    });

    it('con un expediente que aún no está listo avisa, sin formulario ni ticket', async () => {
      crmApiMock.getExpediente.mockResolvedValue(buildExpediente('EN_REVISION'));
      setup(CRM_LINK);

      const notice = await screen.findByText(/debe pasar a Listo para instalación/);
      expect(notice).toBeInTheDocument();
      expect(assuranceApiMock.tickets.findOrCreateInstallation).not.toHaveBeenCalled();
      expect(screen.queryByRole('heading', { name: 'Tarea' })).not.toBeInTheDocument();
      // El foco va a la alerta del bloqueo.
      await waitFor(() => expect(notice.closest('[tabindex="-1"]')).toHaveFocus());
    });

    it('con un evento activo avisa y ofrece «Ver evento»', async () => {
      wfmApiMock.events.list.mockResolvedValue({
        data: [{ id: 'evt-activo', status: 'SCHEDULED' }],
      });
      setup(CRM_LINK);

      expect(
        await screen.findByText(/Esta oportunidad ya tiene una visita activa en Programación/),
      ).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Ver visita' })).toHaveAttribute(
        'href',
        expect.stringContaining('eventId=evt-activo'),
      );
      expect(assuranceApiMock.tickets.findOrCreateInstallation).not.toHaveBeenCalled();
    });

    it('si falla asegurar el ticket de instalación avisa y no abre el formulario', async () => {
      assuranceApiMock.tickets.findOrCreateInstallation.mockRejectedValue(
        new ApiErrorMock(500, 'ERROR', 'Sin servicio'),
      );
      setup(CRM_LINK);

      expect(
        await screen.findByText(/No fue posible asegurar el ticket de instalación\. Sin servicio/),
      ).toBeInTheDocument();
    });

    it('con un expediente listo asegura el ticket UNA vez (también con Strict Mode) y precarga el formulario', async () => {
      setup(CRM_LINK, true);

      expect(
        await screen.findByText('Agendando instalación para Cliente sintético.'),
      ).toBeInTheDocument();
      expect(crmApiMock.getExpediente).toHaveBeenCalledTimes(1);
      expect(crmApiMock.getExpediente).toHaveBeenCalledWith(EXPEDIENTE_ID);
      expect(assuranceApiMock.tickets.findOrCreateInstallation).toHaveBeenCalledTimes(1);
      expect(wfmApiMock.events.list).toHaveBeenCalledWith(
        expect.objectContaining({ expedienteId: EXPEDIENTE_ID }),
      );
      expect(field('Título')).toHaveValue('Instalación - Cliente sintético');
      expect(screen.getByLabelText('Modo de ejecución')).toHaveValue(
        TaskExecutionMode.FIELD_SERVICE,
      );
      expect(screen.getByRole('switch', { name: 'Crear orden de trabajo' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      expect(field('Resumen de la orden')).toHaveValue(
        'Instalación asociada a la oportunidad de Cliente sintético',
      );
      expect(screen.getByLabelText('Dirección')).toHaveValue('Calle 1 # 2 - 3');
      // Nunca el correo ni el documento del cliente.
      expect(screen.queryByText(/cliente@demo\.co/)).not.toBeInTheDocument();
    });

    it('en una instalación de CRM «Referencia externa» no se pinta y el payload conserva el mismo `sourceRef`', async () => {
      const user = userEvent.setup();
      wfmApiMock.events.create.mockResolvedValue({ id: 'evt-new', workOrderId: 'wo-1' });
      setup(`${CRM_LINK}&date=2026-12-17&start=09:00&technicianId=${TECHNICIAN_ID}`);
      await screen.findByText('Agendando instalación para Cliente sintético.');

      expect(screen.queryByLabelText(/Referencia externa/)).not.toBeInTheDocument();
      // El identificador viaja en un campo oculto; no hay ningún campo visible que lo muestre.
      expect(
        Array.from(document.querySelectorAll('input:not([type="hidden"])')).some(
          (input) => (input as HTMLInputElement).value === EXPEDIENTE_ID,
        ),
      ).toBe(false);

      await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
      await user.click(submit());
      await screen.findByText('Visita creada.');

      expect(wfmApiMock.events.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workOrder: expect.objectContaining({ sourceContext: 'CRM', sourceRef: EXPEDIENTE_ID }),
        }),
      );
    });

    it('al crear vincula ticket y expediente, marca la instalación agendada y navega con el evento abierto', async () => {
      const user = userEvent.setup();
      wfmApiMock.events.create.mockResolvedValue({ id: 'evt-new', workOrderId: 'wo-1' });
      setup(`${CRM_LINK}&date=2026-12-17&start=09:00&technicianId=${TECHNICIAN_ID}`);
      await screen.findByText('Agendando instalación para Cliente sintético.');

      await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
      await user.click(submit());

      expect(await screen.findByText('Visita creada.')).toBeInTheDocument();
      expect(tasksApiMock.create).toHaveBeenCalledWith(
        expect.objectContaining({
          originContext: 'CRM',
          originRefId: EXPEDIENTE_ID,
          ticketId: 'ticket-sintetico',
        }),
        expect.any(String),
      );
      expect(wfmApiMock.events.create).toHaveBeenCalledWith(
        expect.objectContaining({
          expedienteId: EXPEDIENTE_ID,
          ticketId: 'ticket-sintetico',
          type: 'INSTALLATION',
          workOrder: expect.objectContaining({ sourceContext: 'CRM', sourceRef: EXPEDIENTE_ID }),
        }),
      );
      expect(tasksApiMock.linkWorkOrder).toHaveBeenCalledWith('task-1', { workOrderId: 'wo-1' });
      expect(assuranceApiMock.tickets.linkWorkOrder).toHaveBeenCalledWith('ticket-sintetico', {
        workOrderId: 'wo-1',
      });
      expect(crmApiMock.linkInstallationOperationalRefs).toHaveBeenCalledWith(EXPEDIENTE_ID, {
        ticketId: 'ticket-sintetico',
        workOrderId: 'wo-1',
      });
      expect(crmApiMock.transitionExpedienteStatus).toHaveBeenCalledWith(
        EXPEDIENTE_ID,
        expect.objectContaining({ targetStatus: 'INSTALACION_AGENDADA' }),
      );
      expect(
        screen.getByText(/La oportunidad quedó marcada como instalación agendada\./),
      ).toBeInTheDocument();
      await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`${AGENDA}?eventId=evt-new`));
    });

    it('CA-TR-16: si falla la transición del expediente, la página se queda con el aviso y no deja reenviar', async () => {
      const user = userEvent.setup();
      crmApiMock.transitionExpedienteStatus.mockRejectedValue(
        new ApiErrorMock(500, 'ERROR', 'Sin servicio'),
      );
      setup(`${CRM_LINK}&date=2026-12-17&start=09:00&technicianId=${TECHNICIAN_ID}`);
      await screen.findByText('Agendando instalación para Cliente sintético.');

      await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
      await user.click(submit());

      expect(
        await screen.findByText(
          'La tarea se creó, pero no fue posible actualizar la oportunidad automáticamente. Sin servicio',
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Ir a la agenda' })).toHaveAttribute(
        'href',
        `${AGENDA}?eventId=evt-new`,
      );
      expect(screen.getByRole('link', { name: 'Ver tarea' })).toHaveAttribute(
        'href',
        '/dashboard/operations/tasks?taskId=task-1',
      );
      // Sin reenvío: ya no hay botón de envío y la página no navega sola.
      expect(
        screen.queryByRole('button', { name: 'Crear tarea y visita' }),
      ).not.toBeInTheDocument();
      expect(mockReplace).not.toHaveBeenCalled();
      expect(screen.queryByText('Visita creada.')).not.toBeInTheDocument();
      expect(tasksApiMock.create).toHaveBeenCalledTimes(1);
      // El botón que tenía el foco desaparece: el foco pasa al aviso, no a `body`.
      await waitFor(() =>
        expect(
          screen.getByText('La visita se creó con un aviso').closest('[tabindex="-1"]'),
        ).toHaveFocus(),
      );
    });
  });

  describe('responsables de agenda y permisos', () => {
    it('sin `wfm.planning.read` no consulta los responsables, no avisa y el formulario se puede enviar', async () => {
      wfmPermissionsTestState.override = new Set([
        AccessPermissionKey.WFM_SCHEDULE_READ,
        AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
        AccessPermissionKey.OPERATIONS_TASKS_CREATE,
        AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
      ]);
      const user = userEvent.setup();
      setup('date=2026-12-17&start=09:00&duration=60');
      await ready();

      expect(wfmApiMock.eligibleAssignees.list).not.toHaveBeenCalled();
      expect(
        screen.queryByText('No se pudo cargar la lista de responsables de agenda'),
      ).not.toBeInTheDocument();

      await user.type(field('Título'), 'Visita sin lista');
      await user.type(field('Responsable'), 'Lau');
      await user.click(await screen.findByRole('option', { name: /Laura Ruiz/ }));
      await user.click(submit());

      await screen.findByText('Visita creada.');
      // La visita va al responsable de la tarea.
      expect(wfmApiMock.events.create).toHaveBeenCalledWith(
        expect.objectContaining({ assignedUserId: 'user-123' }),
      );
      expect(wfmApiMock.eligibleAssignees.list).not.toHaveBeenCalled();
    });

    it('con la clave consulta la lista una vez', async () => {
      setup();
      await ready();

      expect(wfmApiMock.eligibleAssignees.list).toHaveBeenCalledTimes(1);
    });
  });

  describe('destinatario y duración al llegar', () => {
    it('desde una celda libre el destinatario ya es «Operaciones» y el alta viaja como en el alta rápida anterior', async () => {
      const user = userEvent.setup();
      setup(SLOT);
      await ready();

      expect(screen.getByLabelText('Destinatario')).toHaveValue('operations-area');
      await user.type(field('Título'), 'Visita desde la celda');
      await user.click(submit());

      await screen.findByText('Visita creada.');
      expect(tasksApiMock.create).toHaveBeenCalledWith(
        expect.objectContaining({
          recipientType: 'INTERNAL_AREA',
          recipientRefId: 'operations-area',
          recipientLabel: null,
        }),
        expect.any(String),
      );
    });

    it.each([
      ['el botón «Nueva visita» (sin celda)', ''],
      ['una instalación de CRM', CRM_LINK],
    ])('desde %s el destinatario no se prellena', async (_name, search) => {
      if (search) {
        assuranceApiMock.tickets.findOrCreateInstallation.mockResolvedValue({
          ticket: { id: 'ticket-sintetico' },
        });
        crmApiMock.getExpediente.mockResolvedValue(buildExpediente('LISTO_PARA_INSTALACION'));
      }
      setup(search ? `${search}&date=2026-12-17&start=09:00` : search);
      await ready();

      expect(screen.getByLabelText('Destinatario')).toHaveValue('');
    });

    it('la duración «2 h» elegida llega al fin del evento', async () => {
      const user = userEvent.setup();
      setup(`date=2026-12-17&start=09:00&technicianId=${TECHNICIAN_ID}`);
      await ready();

      await user.click(screen.getByRole('radio', { name: '2 h' }));
      await fillTask(user);
      await user.click(submit());

      await screen.findByText('Visita creada.');
      expect(wfmApiMock.events.create).toHaveBeenCalledWith(
        expect.objectContaining({
          scheduledStartAt: '2026-12-17T14:00:00.000Z',
          scheduledEndAt: '2026-12-17T16:00:00.000Z',
        }),
      );
    });
  });

  describe('lista de responsables', () => {
    it('si no carga, avisa y la página sigue siendo usable', async () => {
      wfmApiMock.eligibleAssignees.list.mockRejectedValue(new Error('caído'));
      setup('');

      expect(
        await screen.findByText('No se pudo cargar la lista de responsables de agenda'),
      ).toBeInTheDocument();
      expect(field('Título')).toBeInTheDocument();
    });
  });
});
