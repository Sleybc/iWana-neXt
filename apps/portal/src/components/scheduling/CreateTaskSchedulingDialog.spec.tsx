import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { pressVeil } from '@/test-utils/layer-veil';
import { CreateTaskSchedulingDialog } from './CreateTaskSchedulingDialog';
import { TaskExecutionMode, TaskRecipientType, TaskType } from '@iwana/shared';

jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble());

// F5 (spec de diseño §4.8): el responsable se elige con el typeahead
// `GET /users/search`; el resto del api-client real no se invoca aquí.
jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    usersApi: {
      ...actual.usersApi,
      searchForPicker: jest.fn().mockResolvedValue({
        data: [{ id: 'user-123', label: 'Laura Ruiz', sublabel: 'laura@demo.co' }],
        total: 1,
      }),
    },
  };
});

jest.mock('@iwana/ui', () => {
  const actual = jest.requireActual('@iwana/ui');
  return {
    ...actual,
    DatePicker: ({ label, value, onChange, id }: any) => (
      <div>
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          aria-label={label}
          type="date"
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value ? new Date(e.target.value) : null)}
        />
      </div>
    ),
    Select: ({ id, label, value, onChange, options = [], placeholder }: any) => (
      <div>
        {label && <label htmlFor={id}>{label}</label>}
        <select id={id} aria-label={label} value={value} onChange={onChange}>
          <option value="">{placeholder ?? 'Selecciona'}</option>
          {options.map((option: any) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
    ),
  };
});

describe('CreateTaskSchedulingDialog', () => {
  const defaultProps = {
    open: true,
    onOpenChange: jest.fn(),
    initialValues: null,
    technicians: [],
    internalAreaOptions: [{ value: 'operations-area', label: 'Operaciones' }],
    onSubmit: jest.fn(),
    isSubmitting: false,
    error: null,
  };

  // El typeahead del responsable espera 300 ms de debounce (CA-PICK-02). Con
  // reloj real ese tiempo se come el presupuesto de 1 s de `findByRole` cuando
  // el runner va lento; con reloj falso el debounce y la espera corren en
  // tiempo virtual y la prueba no depende de la carga de la máquina.
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  it('hides agenda fields until execution mode requires scheduling', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const onSubmit = jest.fn();

    render(<CreateTaskSchedulingDialog {...defaultProps} onSubmit={onSubmit} />);

    // §3.41.5 CA-1: el indicador dice el número y el nombre del paso, no solo «Paso N de M».
    expect(screen.getByText('Paso 1 de 2 · Información de la tarea')).toBeInTheDocument();
    expect(screen.queryByLabelText('Fecha de visita')).not.toBeInTheDocument();

    // Completar Paso 1
    await user.type(screen.getByLabelText('Titulo'), 'Instalacion de servicio');
    await user.type(screen.getByLabelText('Responsable'), 'Lau');
    await user.click(await screen.findByRole('option', { name: /Laura Ruiz/ }));
    await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');

    // Click Continuar para ir al Paso 2 (Agenda)
    await user.click(screen.getByRole('button', { name: 'Continuar' }));

    await waitFor(() => {
      expect(screen.getByText('Paso 2 de 2 · Agenda')).toBeInTheDocument();
    });

    expect(screen.getByLabelText('Fecha de visita')).toBeInTheDocument();
  });

  it('skips agenda and work order steps when execution mode is immediate', async () => {
    render(
      <CreateTaskSchedulingDialog
        {...defaultProps}
        initialValues={{ executionMode: TaskExecutionMode.IMMEDIATE }}
      />,
    );

    expect(screen.getByText(/^Paso 1 de 1/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Fecha de visita')).not.toBeInTheDocument();
    expect(screen.queryByText('Continuidad operativa')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Crear tarea' })).toBeInTheDocument();
  });

  // La OT solo se ofrece en trabajo de campo: el backend rechaza vincularla a otros modos.
  it('offers the work order step only in field service mode', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const { rerender } = render(
      <CreateTaskSchedulingDialog
        {...defaultProps}
        initialValues={{
          title: 'Instalacion de servicio',
          responsibleRefId: 'user-123',
          recipientType: TaskRecipientType.INTERNAL_AREA,
          recipientRefId: 'operations-area',
          recipientLabel: 'Operaciones',
          scheduledDateLocal: '2026-06-24',
          scheduledStartTimeLocal: '09:00',
          executionMode: TaskExecutionMode.FIELD_SERVICE,
        }}
      />,
    );

    expect(screen.getByText(/^Paso 1 de 3/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    await screen.findByText(/^Paso 2 de 3/);
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    await screen.findByText(/^Paso 3 de 3/);
    expect(screen.getByRole('heading', { name: 'Continuidad operativa' })).toBeInTheDocument();

    rerender(
      <CreateTaskSchedulingDialog
        {...defaultProps}
        initialValues={{ executionMode: TaskExecutionMode.SCHEDULED }}
      />,
    );
    expect(screen.getByText(/^Paso 1 de 2/)).toBeInTheDocument();
    expect(screen.queryByText('Continuidad operativa')).not.toBeInTheDocument();
  });

  it('starts a suggestion that carries a work order in field service mode, not scheduled', () => {
    render(
      <CreateTaskSchedulingDialog
        {...defaultProps}
        initialValues={{ createWorkOrder: true, workOrderSummary: 'Instalación' }}
      />,
    );

    expect(screen.getByText(/^Paso 1 de 3/)).toBeInTheDocument();
  });

  // Ola 4 · B1 (remate): diálogo estructurado; el velo respeta el campo tocado (§3.16 req. 5).
  describe('capa del DS', () => {
    it('con el título escrito, el velo no cierra y conserva el texto', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const onOpenChange = jest.fn();
      render(<CreateTaskSchedulingDialog {...defaultProps} onOpenChange={onOpenChange} />);

      await user.type(screen.getByLabelText('Titulo'), 'Instalacion de servicio');
      pressVeil();

      expect(onOpenChange).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Titulo')).toHaveValue('Instalacion de servicio');
    });

    it.each(['2 h', 'Personalizada'])(
      'con «%s» pulsado en la agenda (botón sin eventos DOM), el velo no cierra',
      async (buttonName) => {
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        const onOpenChange = jest.fn();
        // Paso 1 ya completo desde `initialValues`: nada escrito, la capa parte limpia.
        render(
          <CreateTaskSchedulingDialog
            {...defaultProps}
            onOpenChange={onOpenChange}
            initialValues={{
              title: 'Instalacion de servicio',
              responsibleRefId: 'user-123',
              recipientType: TaskRecipientType.INTERNAL_AREA,
              recipientRefId: 'operations-area',
              recipientLabel: 'Operaciones',
            }}
          />,
        );
        await user.click(screen.getByRole('button', { name: 'Continuar' }));
        await screen.findByText(/^Paso 2 de 2/);

        fireEvent.click(screen.getByRole('button', { name: buttonName }));
        pressVeil();

        expect(onOpenChange).not.toHaveBeenCalled();
      },
    );

    it('sin cambios, el velo cierra', () => {
      const onOpenChange = jest.fn();
      render(<CreateTaskSchedulingDialog {...defaultProps} onOpenChange={onOpenChange} />);

      pressVeil();

      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('la × no colisiona por prefijo con «Crear tarea»', () => {
      render(
        <CreateTaskSchedulingDialog
          {...defaultProps}
          initialValues={{ executionMode: TaskExecutionMode.IMMEDIATE }}
        />,
      );

      expect(screen.getByRole('button', { name: 'Cerrar asistente de tarea' })).toBeVisible();
    });
  });
});
