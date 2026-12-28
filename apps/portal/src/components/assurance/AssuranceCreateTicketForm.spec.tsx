import type { ChangeEvent, ComponentProps } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  TicketFieldDecision,
  TicketPriority,
  TicketRequesterType,
  TicketSource,
  TicketSubjectType,
  TicketType,
  PersonType,
} from '@iwana/shared';
import { subscribersApi } from '@/lib/api-client';
import { AssuranceCreateTicketForm } from './AssuranceCreateTicketForm';
import { toBogotaDateTimeInputValue } from './assurance-ticket-model';

jest.mock('@/lib/api-client', () => ({
  subscribersApi: { list: jest.fn() },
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
      error,
      disabled,
    }: {
      id?: string;
      label?: string;
      value?: string;
      onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
      options?: Array<{ value: string; label: string }>;
      placeholder?: string;
      error?: string;
      disabled?: boolean;
    }) => (
      <div>
        {label && <label htmlFor={id}>{label}</label>}
        <select id={id} value={value} onChange={onChange} disabled={disabled}>
          <option value="">{placeholder ?? 'Selecciona'}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {error && <span>{error}</span>}
      </div>
    ),
  };
});

function buildAssignee() {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'soporte@demo.co',
    role: 'SUPPORT',
    status: 'ACTIVE',
    tenantId: 'tenant-1',
    mfaEnabled: true,
    mfaRequired: false,
    isOperationalResource: false,
    emailVerified: true,
    passwordResetRequired: false,
    lastLoginAt: null,
    createdAt: '2026-05-01T00:00:00.000Z',
    updatedAt: '2026-05-01T00:00:00.000Z',
    deletedAt: null,
    firstName: 'Laura',
    lastName: 'Ruiz',
    phone: null,
    jobTitle: 'Soporte',
    documentType: null,
    documentNumber: null,
    avatarUrl: null,
  };
}

const SUBSCRIBER_ID = '22222222-2222-4222-8222-222222222222';
const CONTRACT_ID = '33333333-3333-4333-8333-333333333333';

function buildPolicy() {
  return {
    id: 'policy-1',
    tenantId: 'tenant-1',
    name: 'Default',
    appliesToType: null,
    appliesToPriority: null,
    firstResponseMinutes: 60,
    resolutionMinutes: 240,
    isActive: true,
    createdAt: '2026-05-01T00:00:00.000Z',
    updatedAt: '2026-05-01T00:00:00.000Z',
  };
}

function buildSubscriberListResponse() {
  return {
    data: [
      {
        id: SUBSCRIBER_ID,
        personType: PersonType.JURIDICA,
        commercialName: 'Acme Colombia',
        businessName: 'Acme Colombia SAS',
        firstName: null,
        lastName: null,
        city: 'Bogotá',
        email: 'soporte@acme.example',
        documentNumber: '900123456',
      },
    ],
    total: 1,
    meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
  };
}

// El selector espera 300 ms antes de buscar: se adelanta ese reloj para que la opción no dependa
// de lo rápido que vaya la máquina (con `findBy` solo quedaban 700 ms de margen).
async function searchSubscriber() {
  jest.useFakeTimers();
  fireEvent.change(screen.getByRole('combobox', { name: 'Suscriptor' }), {
    target: { value: 'Acme' },
  });
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  jest.useRealTimers();
}

async function chooseSubscriber() {
  await searchSubscriber();
  fireEvent.click(screen.getByRole('option', { name: 'Acme Colombia — Bogotá' }));
}

function fillSubject() {
  fireEvent.change(screen.getByLabelText('Asunto'), {
    target: { value: 'Sin conectividad en bodega principal' },
  });
}

describe('AssuranceCreateTicketForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (subscribersApi.list as jest.Mock).mockResolvedValue(buildSubscriberListResponse());
  });

  it('valida el asunto antes de enviar', async () => {
    const onSubmit = jest.fn();

    render(
      <AssuranceCreateTicketForm
        assignees={[buildAssignee()]}
        slaPolicies={[]}
        onSubmit={onSubmit}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));

    expect(await screen.findByText('El asunto es obligatorio.')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('§3.41.13 fila 16: los botones van en el pie fijo, fuera del cuerpo que se desplaza, y siguen asociados al formulario', async () => {
    const onSubmit = jest.fn();
    const onCancel = jest.fn();
    const { container } = render(
      <AssuranceCreateTicketForm
        assignees={[buildAssignee()]}
        slaPolicies={[]}
        onSubmit={onSubmit}
        onCancel={onCancel}
        isSubmitting={false}
        error={null}
      />,
    );

    const form = container.querySelector('form') as HTMLFormElement;
    const submit = screen.getByRole('button', { name: 'Crear ticket' });
    const cancel = screen.getByRole('button', { name: 'Cancelar' });

    expect(form.contains(submit)).toBe(false);
    expect((submit as HTMLButtonElement).form).toBe(form);
    expect(form.closest('.overflow-y-auto')).not.toBeNull();
    expect(submit.closest('.overflow-y-auto')).toBeNull();
    expect(cancel.parentElement).toBe(submit.parentElement);

    await userEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
    await userEvent.click(submit);
    expect(await screen.findByText('El asunto es obligatorio.')).toBeInTheDocument();
  });

  it.each([
    ['termina en sus últimos cuatro', '900123456', 'Acme Colombia — Documento terminado en 3456'],
    ['de cuatro caracteres no se revela', '9876', 'Acme Colombia'],
  ])('sin ciudad ni correo, el documento %s', async (_case, documentNumber, option) => {
    const response = buildSubscriberListResponse();
    (subscribersApi.list as jest.Mock).mockResolvedValue({
      ...response,
      data: [{ ...response.data[0], city: null, email: null, documentNumber }],
    });
    render(
      <AssuranceCreateTicketForm
        assignees={[buildAssignee()]}
        slaPolicies={[]}
        onSubmit={jest.fn()}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    await searchSubscriber();

    expect(screen.getByRole('option', { name: option })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(documentNumber);
  });

  it('CA-SO-05 busca el suscriptor existente y envía su id seleccionado', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);

    render(
      <AssuranceCreateTicketForm
        assignees={[buildAssignee()]}
        slaPolicies={[
          {
            id: 'policy-1',
            tenantId: 'tenant-1',
            name: 'Default',
            appliesToType: null,
            appliesToPriority: null,
            firstResponseMinutes: 60,
            resolutionMinutes: 240,
            isActive: true,
            createdAt: '2026-05-01T00:00:00.000Z',
            updatedAt: '2026-05-01T00:00:00.000Z',
          },
        ]}
        onSubmit={onSubmit}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    expect(screen.queryByLabelText('Referencia del solicitante')).not.toBeInTheDocument();
    expect(
      screen.getByText('Busca y selecciona el suscriptor al que quedará vinculado este ticket'),
    ).toBeInTheDocument();
    await chooseSubscriber();
    fillSubject();
    fireEvent.change(screen.getByLabelText('Responsable'), {
      target: { value: '11111111-1111-4111-8111-111111111111' },
    });
    fireEvent.change(screen.getByLabelText('Área'), {
      target: { value: 'SUPPORT' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        ticket: {
          type: TicketType.CUSTOMER_INCIDENT,
          priority: TicketPriority.NORMAL,
          source: TicketSource.PORTAL,
          subject: 'Sin conectividad en bodega principal',
          requesterType: TicketRequesterType.SUBSCRIBER,
          requesterRefId: SUBSCRIBER_ID,
          fieldDecision: TicketFieldDecision.NOT_REQUIRED,
          assignedUserId: '11111111-1111-4111-8111-111111111111',
          queueName: 'SUPPORT',
        },
        followUpAction: 'ticket-only',
      });
    });

    expect(subscribersApi.list).toHaveBeenCalledWith(
      { search: 'Acme', limit: 20, page: 1 },
      undefined,
      { signal: expect.any(AbortSignal) },
    );
  });

  it('al abrir no muestra errores de campo antes de interactuar', async () => {
    render(
      <AssuranceCreateTicketForm
        assignees={[]}
        slaPolicies={[]}
        onSubmit={jest.fn()}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    await act(async () => {});
    expect(screen.queryByText('Selecciona un suscriptor')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('exige seleccionar un suscriptor antes de crear el ticket', async () => {
    const onSubmit = jest.fn();

    render(
      <AssuranceCreateTicketForm
        assignees={[]}
        slaPolicies={[]}
        onSubmit={onSubmit}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    fillSubject();
    fireEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));

    expect(await screen.findByText('Selecciona un suscriptor')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('limpia la selección al cambiar el tipo y conserva la referencia libre para los demás tipos', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);

    render(
      <AssuranceCreateTicketForm
        assignees={[]}
        slaPolicies={[]}
        onSubmit={onSubmit}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    await chooseSubscriber();
    fireEvent.change(screen.getByLabelText('Tipo de solicitante'), {
      target: { value: TicketRequesterType.INTERNAL_USER },
    });

    const reference = screen.getByLabelText('Referencia del solicitante');
    expect(reference).toHaveValue('');
    fireEvent.change(reference, { target: { value: 'user-123' } });
    fillSubject();
    fireEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        ticket: expect.objectContaining({
          requesterType: TicketRequesterType.INTERNAL_USER,
          requesterRefId: 'user-123',
        }),
        followUpAction: 'ticket-only',
      });
    });
  });

  it('CA-9 Mesa de ayuda conserva la disposición y los rótulos nuevos de sus campos', () => {
    render(
      <AssuranceCreateTicketForm
        assignees={[]}
        slaPolicies={[]}
        onSubmit={jest.fn()}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    const labels = Array.from(document.querySelectorAll('form label')).map((label) =>
      label.textContent?.trim(),
    );
    expect(labels).toEqual([
      'Tipo de ticket',
      'Prioridad',
      'Tipo de solicitante',
      'Suscriptor',
      'Asunto',
      'Relacionado con',
      'Referencia',
      'Origen',
      'Visita técnica',
      'Descripción',
      'Responsable',
      'Área',
      'Plazo de atención',
    ]);
    expect(screen.getByText('Número de servicio o equipo')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/service-001/u)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Plazo de atención')).toBeDisabled();
    expect(screen.queryByText('Más opciones')).not.toBeInTheDocument();
  });

  it('CA-13 Mesa de ayuda ofrece el plazo predeterminado cuando hay políticas', () => {
    render(
      <AssuranceCreateTicketForm
        assignees={[]}
        slaPolicies={[buildPolicy()]}
        onSubmit={jest.fn()}
        onCancel={jest.fn()}
        isSubmitting={false}
        error={null}
      />,
    );

    expect(
      within(screen.getByLabelText('Plazo de atención')).getByRole('option', {
        name: 'Usar el plazo predeterminado',
      }),
    ).toBeInTheDocument();
  });

  describe('desde el suscriptor (CA-9)', () => {
    const subscriberItem = { id: SUBSCRIBER_ID, label: 'Acme Colombia SAS', sublabel: 'Bogotá' };
    const services = [{ id: CONTRACT_ID, label: 'Hogar Fibra 300' }];

    function renderFromSubscriber(
      overrides: Partial<ComponentProps<typeof AssuranceCreateTicketForm>> = {},
    ) {
      const onSubmit = jest.fn().mockResolvedValue(undefined);
      render(
        <AssuranceCreateTicketForm
          assignees={[buildAssignee()]}
          slaPolicies={[]}
          onSubmit={onSubmit}
          onCancel={jest.fn()}
          isSubmitting={false}
          error={null}
          subscriber={subscriberItem}
          subscriberServices={services}
          {...overrides}
        />,
      );
      return onSubmit;
    }

    it('muestra a lo sumo seis campos al abrir y el suscriptor no es un campo', () => {
      renderFromSubscriber();

      const visible = [...screen.queryAllByRole('combobox'), ...screen.queryAllByRole('textbox')];
      expect(visible.length).toBeLessThanOrEqual(6);
      expect(screen.getByRole('combobox', { name: 'Tipo de ticket' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Prioridad' })).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Asunto' })).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Descripción' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Visita técnica' })).toBeInTheDocument();
      expect(screen.queryByLabelText('Suscriptor')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Tipo de solicitante')).not.toBeInTheDocument();
      for (const name of ['Relacionado con', 'Origen', 'Responsable', 'Área']) {
        expect(screen.queryByRole('combobox', { name })).not.toBeInTheDocument();
      }
      expect(screen.getByRole('button', { name: 'Más opciones' })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
    });

    it('muestra «Siguiente paso» solo cuando la visita es requerida', () => {
      renderFromSubscriber({ allowWfmFollowUp: true });

      expect(screen.queryByRole('combobox', { name: 'Siguiente paso' })).not.toBeInTheDocument();
      fireEvent.change(screen.getByRole('combobox', { name: 'Visita técnica' }), {
        target: { value: TicketFieldDecision.FIELD_SERVICE_REQUIRED },
      });
      expect(screen.getByRole('combobox', { name: 'Siguiente paso' })).toBeInTheDocument();
    });

    it('agrupa el resto en «Más opciones» sin referencia libre y sin plazo si no hay políticas', () => {
      renderFromSubscriber();

      fireEvent.click(screen.getByRole('button', { name: 'Más opciones' }));
      const related = screen.getByRole('combobox', { name: 'Relacionado con' });
      expect(related).toHaveDisplayValue('Este suscriptor');
      expect(within(related).getByRole('option', { name: 'Hogar Fibra 300' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Origen' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Responsable' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Área' })).toBeInTheDocument();
      expect(screen.queryByLabelText('Referencia')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Plazo de atención')).not.toBeInTheDocument();
      expect(screen.getByText('No hay plazos de atención configurados')).toBeInTheDocument();
    });

    it('ofrece el plazo predeterminado cuando hay políticas', () => {
      renderFromSubscriber({ slaPolicies: [buildPolicy()] });

      fireEvent.click(screen.getByRole('button', { name: 'Más opciones' }));
      expect(screen.getByRole('combobox', { name: 'Plazo de atención' })).toHaveDisplayValue(
        'Usar el plazo predeterminado',
      );
      expect(screen.queryByText('No hay plazos de atención configurados')).not.toBeInTheDocument();
    });

    it('envía el mismo contrato que antes con los valores por defecto', async () => {
      const onSubmit = renderFromSubscriber();

      fillSubject();
      fireEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledWith({
          ticket: {
            type: TicketType.CUSTOMER_INCIDENT,
            priority: TicketPriority.NORMAL,
            source: TicketSource.PORTAL,
            subject: 'Sin conectividad en bodega principal',
            requesterType: TicketRequesterType.SUBSCRIBER,
            requesterRefId: SUBSCRIBER_ID,
            fieldDecision: TicketFieldDecision.NOT_REQUIRED,
          },
          followUpAction: 'ticket-only',
        });
      });
    });

    it('relaciona el ticket con uno de los servicios del suscriptor', async () => {
      const onSubmit = renderFromSubscriber();

      fillSubject();
      fireEvent.click(screen.getByRole('button', { name: 'Más opciones' }));
      fireEvent.change(screen.getByRole('combobox', { name: 'Relacionado con' }), {
        target: { value: CONTRACT_ID },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledWith({
          ticket: expect.objectContaining({
            requesterRefId: SUBSCRIBER_ID,
            subjectType: TicketSubjectType.CONTRACT,
            subjectRefId: CONTRACT_ID,
          }),
          followUpAction: 'ticket-only',
        });
      });
    });
  });
  describe('fecha de presentación de la PQR (spec MOD10 2026-11-29 §3.2.1)', () => {
    function renderForm(onSubmit = jest.fn().mockResolvedValue(undefined)) {
      render(
        <AssuranceCreateTicketForm
          assignees={[buildAssignee()]}
          slaPolicies={[]}
          onSubmit={onSubmit}
          onCancel={jest.fn()}
          isSubmitting={false}
          error={null}
        />,
      );
      return onSubmit;
    }

    function choosePqrForInternalUser() {
      fireEvent.change(screen.getByLabelText('Tipo de ticket'), {
        target: { value: TicketType.PQR },
      });
      fireEvent.change(screen.getByLabelText('Tipo de solicitante'), {
        target: { value: TicketRequesterType.INTERNAL_USER },
      });
      fillSubject();
    }

    it('no muestra la fecha de presentación si el ticket no es PQR', () => {
      renderForm();
      expect(screen.queryByLabelText('Fecha de presentación')).toBeNull();
    });

    it('en una PQR precarga la fecha con la hora de Bogotá y sin cambios no envía fecha ni justificación', async () => {
      const before = toBogotaDateTimeInputValue(new Date());
      const onSubmit = renderForm();
      choosePqrForInternalUser();

      const date = screen.getByLabelText('Fecha de presentación') as HTMLInputElement;
      expect([before, toBogotaDateTimeInputValue(new Date())]).toContain(date.value);
      expect(
        screen.getByText(
          'Cuándo llegó la PQR, por cualquier canal. El plazo de 15 días hábiles corre desde aquí.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByLabelText('Justificación del cambio de fecha')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      const { ticket } = onSubmit.mock.calls[0][0];
      expect(ticket.type).toBe(TicketType.PQR);
      expect(ticket).not.toHaveProperty('pqrReceivedAt');
      expect(ticket).not.toHaveProperty('pqrReceivedAtReason');
    });

    it('exige justificación si cambias la fecha', async () => {
      const onSubmit = renderForm();
      choosePqrForInternalUser();

      fireEvent.change(screen.getByLabelText('Fecha de presentación'), {
        target: { value: '2026-11-27T16:00' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));

      expect(
        await screen.findByText('Si cambias la fecha de presentación, escribe la justificación.'),
      ).toBeVisible();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('rechaza una fecha futura', async () => {
      const onSubmit = renderForm();
      choosePqrForInternalUser();

      fireEvent.change(screen.getByLabelText('Fecha de presentación'), {
        target: { value: toBogotaDateTimeInputValue(new Date(Date.now() + 2 * 86_400_000)) },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));

      expect(
        await screen.findByText('La fecha de presentación no puede ser futura.'),
      ).toBeInTheDocument();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('con fecha anterior y justificación envía la hora de Bogotá con offset', async () => {
      const onSubmit = renderForm();
      choosePqrForInternalUser();

      fireEvent.change(screen.getByLabelText('Fecha de presentación'), {
        target: { value: '2026-11-27T16:00' },
      });
      fireEvent.change(screen.getByLabelText('Justificación del cambio de fecha'), {
        target: { value: '  Llegó por la oficina el viernes  ' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(onSubmit.mock.calls[0][0].ticket).toEqual(
        expect.objectContaining({
          type: TicketType.PQR,
          pqrReceivedAt: '2026-11-27T16:00:00-05:00',
          pqrReceivedAtReason: 'Llegó por la oficina el viernes',
        }),
      );
    });
  });
});
