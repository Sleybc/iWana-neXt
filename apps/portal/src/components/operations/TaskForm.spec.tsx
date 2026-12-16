import type { ChangeEvent, ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TaskExecutionMode, TaskOriginContext, TaskRecipientType } from '@iwana/shared';
import { crmApi, subscribersApi } from '@/lib/api-client';
import { setTestCompanyTimeZone } from '@/components/shared/company-zone.test-double';
import { TaskForm } from './TaskForm';

jest.mock('@/components/shared/company-zone', () =>
  require('@/components/shared/company-zone.test-double').companyZoneDouble(),
);

jest.mock('@/lib/api-client', () => ({
  // Typeahead de personas (F5): el responsable ya no llega de un directorio;
  // el picker consulta `GET /users/search` al escribir.
  usersApi: {
    searchForPicker: jest.fn().mockResolvedValue({
      data: [{ id: 'user-123', label: 'Laura Ruiz', sublabel: 'laura@demo.co' }],
      total: 1,
    }),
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
      ],
      total: 1,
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
      ],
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
    }: {
      id?: string;
      label?: string;
      value?: string;
      onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
      options?: Array<{ value: string; label: string }>;
      placeholder?: string;
    }) => (
      <div>
        {label && <label htmlFor={id}>{label}</label>}
        <select id={id} aria-label={label} value={value} onChange={onChange}>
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

describe('TaskForm', () => {
  // El typeahead de personas espera 300 ms de debounce (CA-PICK-02): reloj falso
  // para que `findByRole` no dependa de la carga del runner (ver
  // CreateTaskSchedulingDialog.spec).
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  it('submits task form with responsible and recipient fields', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    render(
      <TaskForm
        internalAreaOptions={[{ value: 'operations-area', label: 'Operaciones' }]}
        onSubmit={onSubmit}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    await user.type(screen.getByLabelText('Título'), 'Validar equipo retirado');
    // Picker de responsable (typeahead F5): escribir y elegir una persona.
    await user.type(screen.getByLabelText('Responsable'), 'Lau');
    await user.click(await screen.findByRole('option', { name: /Laura Ruiz/ }));
    await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
    await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Validar equipo retirado',
          responsibleRefId: 'user-123',
          recipientType: 'INTERNAL_AREA',
          recipientRefId: 'operations-area',
        }),
        undefined,
      );
    });
  });

  it('CA-3: la fecha objetivo se guarda en la hora de la empresa, no en la del navegador', async () => {
    // Ciudad de México es UTC−6 en diciembre; el navegador de la prueba está en Bogotá o en otra zona.
    setTestCompanyTimeZone('America/Mexico_City');
    try {
      const onSubmit = jest.fn().mockResolvedValue(undefined);
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

      render(
        <TaskForm
          internalAreaOptions={[{ value: 'operations-area', label: 'Operaciones' }]}
          onSubmit={onSubmit}
          onCancel={jest.fn()}
          isSubmitting={false}
          error={null}
        />,
      );

      await user.type(screen.getByLabelText('Título'), 'Revisar contrato');
      await user.selectOptions(
        screen.getByLabelText('Modo de ejecución'),
        TaskExecutionMode.DUE_DATE,
      );
      fireEvent.change(screen.getByLabelText('Fecha objetivo'), {
        target: { value: '2026-12-17T09:00' },
      });
      await user.type(screen.getByLabelText('Responsable'), 'Lau');
      await user.click(await screen.findByRole('option', { name: /Laura Ruiz/ }));
      await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      // 09:00 en Ciudad de México son las 15:00 UTC.
      expect(onSubmit.mock.calls[0][0].dueAt).toBe('2026-12-17T15:00:00.000Z');
    } finally {
      setTestCompanyTimeZone(null);
    }
  });

  it('una hora que el cambio de horario salta se avisa en el campo y no se envía', async () => {
    // En Madrid el 29 de marzo de 2026 los relojes pasan de 02:00 a 03:00: las 02:30 no existen.
    setTestCompanyTimeZone('Europe/Madrid');
    try {
      const onSubmit = jest.fn().mockResolvedValue(undefined);
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

      render(
        <TaskForm
          internalAreaOptions={[{ value: 'operations-area', label: 'Operaciones' }]}
          onSubmit={onSubmit}
          onCancel={jest.fn()}
          isSubmitting={false}
          error={null}
        />,
      );

      await user.type(screen.getByLabelText('Título'), 'Revisar contrato');
      await user.selectOptions(
        screen.getByLabelText('Modo de ejecución'),
        TaskExecutionMode.DUE_DATE,
      );
      fireEvent.change(screen.getByLabelText('Fecha objetivo'), {
        target: { value: '2026-03-29T02:30' },
      });
      await user.type(screen.getByLabelText('Responsable'), 'Lau');
      await user.click(await screen.findByRole('option', { name: /Laura Ruiz/ }));
      await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
      await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

      expect(
        await screen.findByText(/Esa fecha y hora no existen en la zona de la empresa/),
      ).toBeInTheDocument();
      expect(onSubmit).not.toHaveBeenCalled();
    } finally {
      setTestCompanyTimeZone(null);
    }
  });

  it('requires due date when execution mode is due date', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    render(
      <TaskForm
        internalAreaOptions={[{ value: 'operations-area', label: 'Operaciones' }]}
        onSubmit={onSubmit}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    await user.type(screen.getByLabelText('Título'), 'Programar visita');
    await user.selectOptions(
      screen.getByLabelText('Modo de ejecución'),
      TaskExecutionMode.DUE_DATE,
    );
    // Picker de responsable (typeahead F5): escribir y elegir una persona.
    await user.type(screen.getByLabelText('Responsable'), 'Lau');
    await user.click(await screen.findByRole('option', { name: /Laura Ruiz/ }));
    await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
    await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

    // La validación de react-hook-form es asíncrona; con reloj falso la
    // espera es explícita en vez de depender de un macrotask real.
    await waitFor(() => {
      expect(
        screen.getByText('La fecha objetivo es obligatoria para este modo de ejecución.'),
      ).toBeInTheDocument();
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('loads prospect recipients from existing crm records', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    render(
      <TaskForm
        internalAreaOptions={[{ value: 'operations-area', label: 'Operaciones' }]}
        onSubmit={onSubmit}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    await user.type(screen.getByLabelText('Título'), 'Llamar nuevo lead');
    // Picker de responsable (typeahead F5): escribir y elegir una persona.
    await user.type(screen.getByLabelText('Responsable'), 'Lau');
    await user.click(await screen.findByRole('option', { name: /Laura Ruiz/ }));
    await user.selectOptions(
      screen.getByLabelText('Tipo de destinatario'),
      TaskRecipientType.PROSPECT,
    );
    await user.type(screen.getByLabelText('Buscar prospecto'), 'Ac');

    await waitFor(() => {
      expect(crmApi.listExpedientes).toHaveBeenCalledWith(
        { search: 'Ac', limit: 20, view: 'all' },
        undefined,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    await user.click(await screen.findByRole('option', { name: /Acme Prospecto/i }));
    await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Llamar nuevo lead',
          recipientType: TaskRecipientType.PROSPECT,
          recipientRefId: 'pros-1',
          recipientLabel: 'Acme Prospecto',
        }),
        undefined,
      );
    });
  });

  it('loads subscriber recipients from existing records', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    render(
      <TaskForm
        internalAreaOptions={[{ value: 'operations-area', label: 'Operaciones' }]}
        onSubmit={onSubmit}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    await user.type(screen.getByLabelText('Título'), 'Confirmar visita tecnica');
    // Picker de responsable (typeahead F5): escribir y elegir una persona.
    await user.type(screen.getByLabelText('Responsable'), 'Lau');
    await user.click(await screen.findByRole('option', { name: /Laura Ruiz/ }));
    await user.selectOptions(
      screen.getByLabelText('Tipo de destinatario'),
      TaskRecipientType.SUBSCRIBER,
    );
    await user.type(screen.getByLabelText('Buscar suscriptor'), 'Su');

    await waitFor(() => {
      expect(subscribersApi.list).toHaveBeenCalledWith(
        { search: 'Su', limit: 20, page: 1 },
        undefined,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    await user.click(await screen.findByRole('option', { name: /Suscriptor Demo/i }));
    await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Confirmar visita tecnica',
          recipientType: TaskRecipientType.SUBSCRIBER,
          recipientRefId: 'sub-1',
          recipientLabel: 'Suscriptor Demo',
        }),
        undefined,
      );
    });
  });

  it('offers follow-up scheduling actions for tasks that require a visit', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    render(
      <TaskForm
        internalAreaOptions={[{ value: 'operations-area', label: 'Operaciones' }]}
        onSubmit={jest.fn()}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    await user.selectOptions(
      screen.getByLabelText('Modo de ejecución'),
      TaskExecutionMode.FIELD_SERVICE,
    );

    expect(screen.getByRole('radio', { name: 'Agendar ahora' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Enviar a pendientes' })).toBeInTheDocument();
  });

  it('shows execution mode before any scheduling fields and keeps responsible and recipient separated', async () => {
    render(
      <TaskForm
        internalAreaOptions={[{ value: 'operations-area', label: 'Operaciones' }]}
        onSubmit={jest.fn()}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    expect(screen.getByLabelText('Modo de ejecución')).toBeInTheDocument();
    expect(screen.getByLabelText('Responsable')).toBeInTheDocument();
    expect(screen.getByLabelText('Tipo de destinatario')).toBeInTheDocument();
    expect(screen.queryByLabelText('Fecha de visita')).not.toBeInTheDocument();
  });

  it('submits ticketId and assurance origin when initialized from a ticket', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    render(
      <TaskForm
        internalAreaOptions={[{ value: 'operations-area', label: 'Operaciones' }]}
        initialTicketId="ticket-123"
        initialOriginContext={TaskOriginContext.ASSURANCE}
        onSubmit={onSubmit}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    await user.type(screen.getByLabelText('Título'), 'Escalar revisión de avería');
    // Picker de responsable (typeahead F5): escribir y elegir una persona.
    await user.type(screen.getByLabelText('Responsable'), 'Lau');
    await user.click(await screen.findByRole('option', { name: /Laura Ruiz/ }));
    await user.selectOptions(screen.getByLabelText('Destinatario'), 'operations-area');
    await user.click(screen.getByRole('button', { name: 'Crear tarea' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Escalar revisión de avería',
          ticketId: 'ticket-123',
          originContext: TaskOriginContext.ASSURANCE,
          responsibleRefId: 'user-123',
          recipientRefId: 'operations-area',
        }),
        undefined,
      );
    });
  });

  it('ofrece «Cancelar» (secundaria) en el pie de creación y delega en onCancel', async () => {
    const onCancel = jest.fn();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    render(
      <TaskForm
        internalAreaOptions={[{ value: 'operations-area', label: 'Operaciones' }]}
        onSubmit={jest.fn()}
        onCancel={onCancel}
        isSubmitting={false}
        error={null}
      />,
    );

    const cancel = screen.getByRole('button', { name: 'Cancelar' });
    expect(cancel).toBeEnabled();
    await user.click(cancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
    // La primaria sigue visible y no dispara el envío al cancelar.
    expect(screen.getByRole('button', { name: 'Crear tarea' })).toBeInTheDocument();
  });

  it('deshabilita «Cancelar» mientras el alta está en envío', () => {
    render(
      <TaskForm
        internalAreaOptions={[{ value: 'operations-area', label: 'Operaciones' }]}
        onSubmit={jest.fn()}
        onCancel={jest.fn()}
        isSubmitting={true}
        error={null}
      />,
    );

    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
  });
});
