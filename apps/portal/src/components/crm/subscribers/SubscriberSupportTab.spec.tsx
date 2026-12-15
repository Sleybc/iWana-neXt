import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import userEvent from '@testing-library/user-event';
import {
  AccessPermissionKey,
  TicketFieldDecision,
  TicketPriority,
  TicketRequesterType,
  SlaBreachStatus,
  TicketSource,
  TicketStatus,
  TicketType,
} from '@iwana/shared';
import type { ContractResponse } from '@iwana/shared';
import type { AssuranceTicket, AssuranceTicketComment, SubscriberRecord } from '@/lib/api-client';
import { ApiError, assuranceApi, usersApi, wfmApi } from '@/lib/api-client';
import { createAssuranceVisitRequestAndRoute } from '@/components/scheduling/visit-request-origin-orchestration';
import { useRouter } from 'next/navigation';
import { SubscriberSupportTab } from './SubscriberSupportTab';

jest.mock('@/components/scheduling/agenda-zone', () =>
  require('@/components/scheduling/agenda-zone.test-double').agendaZoneDouble(),
);

const mockPermissions = { current: new Set<AccessPermissionKey>() };

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: (() => {
    let ctx: Record<string, unknown> | undefined;
    return () =>
      (ctx ??= {
        hasPermission: (permission: AccessPermissionKey) => mockPermissions.current.has(permission),
      });
  })(),
}));

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: jest.fn() });
  })(),
}));

jest.mock('@/components/scheduling/visit-request-origin-orchestration', () => ({
  createAssuranceVisitRequestAndRoute: jest.fn(),
}));

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    constructor(
      public readonly status: number,
      public readonly code: string,
      message: string,
    ) {
      super(message);
    }
  },
  assuranceApi: {
    tickets: {
      list: jest.fn(),
      get: jest.fn(),
      listComments: jest.fn(),
      listTimeline: jest.fn(),
      create: jest.fn(),
      submitComment: jest.fn(),
      transitionStatus: jest.fn(),
      assign: jest.fn(),
      requestFieldService: jest.fn(),
      linkWorkOrder: jest.fn(),
    },
    slaPolicies: { list: jest.fn() },
  },
  usersApi: { list: jest.fn() },
  wfmApi: {
    visitRequests: { list: jest.fn() },
    events: { list: jest.fn() },
  },
}));

const subscriber = {
  id: '8d4943a8-a7d8-4053-942f-a99a0dd16603',
  tenantId: 'tenant-a',
  personType: 'NATURAL',
  firstName: 'Ada',
  lastName: 'Lovelace',
  businessName: null,
  city: 'Bogotá',
  privacyRestricted: false,
} as SubscriberRecord;

function createdTicket(): AssuranceTicket {
  return {
    id: 'ticket-created',
    tenantId: 'tenant-a',
    ticketNumber: 'TK-2026-1001',
    type: TicketType.CUSTOMER_INCIDENT,
    status: TicketStatus.OPEN,
    priority: TicketPriority.NORMAL,
    source: TicketSource.PORTAL,
    subject: 'Sin conexión',
    description: null,
    requesterType: TicketRequesterType.SUBSCRIBER,
    requesterRefId: subscriber.id,
    subjectType: null,
    subjectRefId: null,
    assignedUserId: null,
    queueName: null,
    slaPolicyId: null,
    slaFirstResponseAt: null,
    slaResolveByAt: null,
    firstRespondedAt: null,
    resolvedAt: null,
    closedAt: null,
    slaBreachStatus: SlaBreachStatus.OK,
    fieldDecision: TicketFieldDecision.NOT_REQUIRED,
    workOrderId: null,
    createdByUserId: 'user-a',
    createdAt: '2026-10-20T10:00:00.000Z',
    updatedAt: '2026-10-20T10:00:00.000Z',
  };
}

describe('SubscriberSupportTab', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPermissions.current = new Set();
    (assuranceApi.tickets.list as jest.Mock).mockResolvedValue({ data: [] });
    (assuranceApi.slaPolicies.list as jest.Mock).mockResolvedValue([]);
    (usersApi.list as jest.Mock).mockResolvedValue({ data: [], meta: { nextCursor: null } });
    (wfmApi.visitRequests.list as jest.Mock).mockResolvedValue({ items: [] });
    (wfmApi.events.list as jest.Mock).mockResolvedValue({ data: [] });
    (assuranceApi.tickets.create as jest.Mock).mockResolvedValue(createdTicket());
  });

  it('mantiene la lectura de módulos independiente y no lista cuando solo se concede gestión', async () => {
    mockPermissions.current = new Set([AccessPermissionKey.ASSURANCE_TICKETS_MANAGE]);
    render(<SubscriberSupportTab subscriber={subscriber} />);

    expect(await screen.findByText('No tienes acceso a los tickets')).toBeInTheDocument();
    expect(screen.getByText('No tienes acceso a las visitas')).toBeInTheDocument();
    expect(assuranceApi.tickets.list).not.toHaveBeenCalled();
    expect(wfmApi.visitRequests.list).not.toHaveBeenCalled();
    expect(wfmApi.events.list).not.toHaveBeenCalled();
  });

  it('crea el ticket con el suscriptor fijado y no consulta la lista sin permiso de lectura', async () => {
    mockPermissions.current = new Set([AccessPermissionKey.ASSURANCE_TICKETS_MANAGE]);
    render(<SubscriberSupportTab subscriber={subscriber} />);

    fireEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));
    const dialog = await screen.findByRole('dialog');
    // Spec §8 (H14): el suscriptor va en el encabezado, no como campo.
    expect(
      within(dialog).getByRole('heading', { name: 'Crear ticket para Ada Lovelace' }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Suscriptor')).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Asunto'), {
      target: { value: 'Sin conexión' },
    });
    fireEvent.change(within(dialog).getByLabelText('Visita técnica'), {
      target: { value: TicketFieldDecision.FIELD_SERVICE_REQUIRED },
    });
    expect(within(dialog).queryByLabelText('Siguiente paso')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /^Crear ticket$/u }));

    await waitFor(() => expect(assuranceApi.tickets.create).toHaveBeenCalled());
    expect(assuranceApi.tickets.create).toHaveBeenCalledWith(
      expect.objectContaining({
        requesterType: TicketRequesterType.SUBSCRIBER,
        requesterRefId: subscriber.id,
        subject: 'Sin conexión',
      }),
    );
    expect(await screen.findByText('Ticket creado', { exact: true })).toBeInTheDocument();
    expect(assuranceApi.tickets.list).not.toHaveBeenCalled();
  });

  it('ofrece en «Relacionado con» los servicios ya cargados en la ficha', async () => {
    mockPermissions.current = new Set([AccessPermissionKey.ASSURANCE_TICKETS_MANAGE]);
    render(
      <SubscriberSupportTab
        subscriber={subscriber}
        contracts={[{ id: 'contract-1', alias: 'hogar_fibra_300' } as ContractResponse]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Asunto'), {
      target: { value: 'Sin conexión' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Más opciones' }));
    fireEvent.click(within(dialog).getByRole('combobox', { name: 'Relacionado con' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Hogar Fibra 300' }));
    fireEvent.click(within(dialog).getByRole('button', { name: /^Crear ticket$/u }));

    await waitFor(() =>
      expect(assuranceApi.tickets.create).toHaveBeenCalledWith(
        expect.objectContaining({ subjectType: 'CONTRACT', subjectRefId: 'contract-1' }),
      ),
    );
  });

  it('refresca solo Tickets cuando el perfil tiene permiso de lectura y gestión', async () => {
    mockPermissions.current = new Set([
      AccessPermissionKey.ASSURANCE_TICKETS_READ,
      AccessPermissionKey.ASSURANCE_TICKETS_MANAGE,
    ]);
    render(<SubscriberSupportTab subscriber={subscriber} />);

    await waitFor(() => expect(assuranceApi.tickets.list).toHaveBeenCalledTimes(1));
    expect(wfmApi.visitRequests.list).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Asunto'), {
      target: { value: 'Sin conexión' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /^Crear ticket$/u }));

    await waitFor(() => expect(assuranceApi.tickets.list).toHaveBeenCalledTimes(2));
    expect(wfmApi.visitRequests.list).not.toHaveBeenCalled();
    expect(wfmApi.events.list).not.toHaveBeenCalled();
    expect(
      await screen.findByText('Ticket creado y vinculado al suscriptor', { exact: true }),
    ).toBeInTheDocument();
  });

  it('no monta la pestaña ni solicita datos cuando la ficha está restringida', () => {
    const restrictedSubscriber = { ...subscriber, privacyRestricted: true } as SubscriberRecord;
    const { container } = render(<SubscriberSupportTab subscriber={restrictedSubscriber} />);

    expect(container).toBeEmptyDOMElement();
    expect(assuranceApi.tickets.list).not.toHaveBeenCalled();
    expect(wfmApi.visitRequests.list).not.toHaveBeenCalled();
    expect(wfmApi.events.list).not.toHaveBeenCalled();
  });

  describe('comentario desde la pestaña (MOD09 adjuntos)', () => {
    const ticket = { ...createdTicket(), id: 'ticket-1', ticketNumber: 'TK-1', subject: 'Caso 1' };

    function comment(id: string, body: string): AssuranceTicketComment {
      return {
        id,
        ticketId: ticket.id,
        authorUserId: 'user-a',
        body,
        isInternal: false,
        createdAt: '2026-11-16T10:00:00.000Z',
        attachments: [],
      } as unknown as AssuranceTicketComment;
    }

    async function openTicketAndComment(text: string) {
      mockPermissions.current = new Set([
        AccessPermissionKey.ASSURANCE_TICKETS_READ,
        AccessPermissionKey.ASSURANCE_TICKETS_MANAGE,
      ]);
      (assuranceApi.tickets.list as jest.Mock).mockResolvedValue({ data: [ticket] });
      (assuranceApi.tickets.get as jest.Mock).mockResolvedValue(ticket);
      (assuranceApi.tickets.listComments as jest.Mock).mockResolvedValue([]);
      (assuranceApi.tickets.listTimeline as jest.Mock).mockResolvedValue([]);
      const user = userEvent.setup();
      render(<SubscriberSupportTab subscriber={subscriber} />);

      await user.click(await screen.findByRole('button', { name: /^Abrir ticket TK-1/u }));
      const box = await screen.findByLabelText('Nuevo comentario');
      await waitFor(() => expect(assuranceApi.tickets.listComments).toHaveBeenCalledTimes(1));
      await user.type(box, text);
      await user.click(screen.getByRole('button', { name: 'Agregar comentario' }));
    }

    it('no ofrece «Abrir en página»: la página filtra por rol y esta pestaña por permiso (MOD10 P2a)', async () => {
      mockPermissions.current = new Set([
        AccessPermissionKey.ASSURANCE_TICKETS_READ,
        AccessPermissionKey.ASSURANCE_TICKETS_MANAGE,
      ]);
      (assuranceApi.tickets.list as jest.Mock).mockResolvedValue({ data: [ticket] });
      (assuranceApi.tickets.get as jest.Mock).mockResolvedValue(ticket);
      (assuranceApi.tickets.listComments as jest.Mock).mockResolvedValue([]);
      (assuranceApi.tickets.listTimeline as jest.Mock).mockResolvedValue([]);
      const user = userEvent.setup();
      render(<SubscriberSupportTab subscriber={subscriber} />);
      await user.click(await screen.findByRole('button', { name: /^Abrir ticket TK-1/u }));
      expect(await screen.findByRole('dialog', { name: 'TK-1' })).toBeInTheDocument();
      await waitFor(() => expect(assuranceApi.tickets.get).toHaveBeenCalled());
      expect(await screen.findByLabelText('Nuevo comentario')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Abrir en página/u })).not.toBeInTheDocument();
    });

    it('tras otra acción relee el detalle: destinos de estado del servidor (MOD10 P2b §3 L)', async () => {
      mockPermissions.current = new Set([
        AccessPermissionKey.ASSURANCE_TICKETS_READ,
        AccessPermissionKey.ASSURANCE_TICKETS_MANAGE,
      ]);
      const detail = {
        ...ticket,
        allowedTransitions: [
          { status: 'PENDING_INTERNAL', requiresNote: false, blockedReason: null },
        ],
      };
      const reloaded = {
        ...ticket,
        queueName: 'SUPPORT',
        allowedTransitions: [{ status: 'RESOLVED', requiresNote: true, blockedReason: null }],
      };
      (assuranceApi.tickets.list as jest.Mock).mockResolvedValue({ data: [ticket] });
      (assuranceApi.tickets.get as jest.Mock)
        .mockResolvedValueOnce(detail)
        .mockResolvedValueOnce(reloaded);
      (assuranceApi.tickets.listComments as jest.Mock).mockResolvedValue([]);
      (assuranceApi.tickets.listTimeline as jest.Mock).mockResolvedValue([]);
      // La respuesta de la acción es la entidad, sin los datos del detalle.
      (assuranceApi.tickets.assign as jest.Mock).mockResolvedValue({
        ...ticket,
        queueName: 'SUPPORT',
      });
      const user = userEvent.setup();
      render(<SubscriberSupportTab subscriber={subscriber} />);
      await user.click(await screen.findByRole('button', { name: /^Abrir ticket TK-1/u }));
      const dialog = await screen.findByRole('dialog', { name: 'TK-1' });
      await waitFor(() => expect(assuranceApi.tickets.get).toHaveBeenCalledTimes(1));

      await user.click(await within(dialog).findByRole('combobox', { name: 'Área' }));
      await user.click(
        within(await screen.findByRole('listbox', { name: 'Área' })).getByRole('option', {
          name: 'Soporte',
        }),
      );
      await user.click(within(dialog).getByRole('button', { name: 'Guardar asignación' }));

      expect(await screen.findByText('Cambios guardados.')).toBeInTheDocument();
      expect(assuranceApi.tickets.get).toHaveBeenCalledTimes(2);
      await user.click(within(dialog).getByRole('combobox', { name: 'Nuevo estado' }));
      const options = within(await screen.findByRole('listbox', { name: 'Nuevo estado' }))
        .getAllByRole('option')
        .map((option) => option.textContent?.trim());
      expect(options).toEqual(['Resuelto']);
    });

    it('guarda el comentario y recarga el listado y el ticket abierto', async () => {
      (assuranceApi.tickets.submitComment as jest.Mock).mockResolvedValue(
        comment('c1', 'Se cambió la ONU'),
      );
      await openTicketAndComment('Se cambió la ONU');
      (assuranceApi.tickets.listComments as jest.Mock).mockResolvedValue([
        comment('c1', 'Se cambió la ONU'),
      ]);

      await waitFor(() =>
        expect(assuranceApi.tickets.submitComment).toHaveBeenCalledWith(
          'ticket-1',
          expect.objectContaining({ body: 'Se cambió la ONU' }),
        ),
      );
      expect(await screen.findByText('Cambios guardados.')).toBeInTheDocument();
      // Listado (clip y «Adjuntos (N)») y ticket abierto se releen; sin sondeo.
      await waitFor(() => expect(assuranceApi.tickets.list).toHaveBeenCalledTimes(2));
      expect(assuranceApi.tickets.get).toHaveBeenCalledTimes(2);
      expect(assuranceApi.tickets.listComments).toHaveBeenCalledTimes(2);
      expect(assuranceApi.tickets.listTimeline).toHaveBeenCalledTimes(2);
    });

    it('muestra el motivo de la API cuando rechaza un archivo y no recarga', async () => {
      (assuranceApi.tickets.submitComment as jest.Mock).mockRejectedValue(
        Object.assign(new Error('El archivo acta.exe no es un tipo permitido.'), {
          status: 400,
          code: 'TICKET_ATTACHMENT_REJECTED',
        }),
      );
      await openTicketAndComment('Con archivo');

      expect(
        await screen.findByText('El archivo acta.exe no es un tipo permitido.'),
      ).toBeInTheDocument();
      expect(screen.queryByText('Cambios guardados.')).not.toBeInTheDocument();
      expect(assuranceApi.tickets.list).toHaveBeenCalledTimes(1);
      expect(assuranceApi.tickets.get).toHaveBeenCalledTimes(1);
    });

    it('muestra el mensaje genérico ante otro error', async () => {
      (assuranceApi.tickets.submitComment as jest.Mock).mockRejectedValue(
        Object.assign(new Error('Internal'), { status: 500, code: 'INTERNAL_ERROR' }),
      );
      await openTicketAndComment('Texto');

      expect(
        await screen.findByText('No fue posible guardar los cambios. Intenta de nuevo.'),
      ).toBeInTheDocument();
      expect(screen.queryByText('Internal')).not.toBeInTheDocument();
      expect(assuranceApi.tickets.list).toHaveBeenCalledTimes(1);
    });
  });

  describe('visita sin servicio disponible', () => {
    const VISIT_UNAVAILABLE =
      'No fue posible enviar la solicitud de visita. Intenta de nuevo en unos minutos.';

    it('muestra el mensaje del servidor al solicitar la visita desde el ticket abierto', async () => {
      mockPermissions.current = new Set([
        AccessPermissionKey.ASSURANCE_TICKETS_READ,
        AccessPermissionKey.ASSURANCE_TICKETS_MANAGE,
      ]);
      const ticket = {
        ...createdTicket(),
        id: 'ticket-1',
        ticketNumber: 'TK-1',
        subject: 'Caso 1',
        status: TicketStatus.IN_PROGRESS,
      };
      (assuranceApi.tickets.list as jest.Mock).mockResolvedValue({ data: [ticket] });
      (assuranceApi.tickets.get as jest.Mock).mockResolvedValue(ticket);
      (assuranceApi.tickets.listComments as jest.Mock).mockResolvedValue([]);
      (assuranceApi.tickets.listTimeline as jest.Mock).mockResolvedValue([]);
      (assuranceApi.tickets.requestFieldService as jest.Mock).mockRejectedValue(
        new ApiError(503, 'SERVICE_UNAVAILABLE', VISIT_UNAVAILABLE),
      );
      const user = userEvent.setup();
      render(<SubscriberSupportTab subscriber={subscriber} />);

      await user.click(await screen.findByRole('button', { name: /^Abrir ticket TK-1/u }));
      const dialog = await screen.findByRole('dialog', { name: 'TK-1' });
      await user.click(await within(dialog).findByRole('button', { name: 'Solicitar visita' }));
      await user.click(within(dialog).getByRole('button', { name: 'Confirmar solicitud' }));

      expect(await screen.findByText(VISIT_UNAVAILABLE)).toBeInTheDocument();
      expect(
        screen.queryByText('No fue posible guardar los cambios. Intenta de nuevo.'),
      ).not.toBeInTheDocument();
      expect(screen.queryByText('Cambios guardados.')).not.toBeInTheDocument();
    });

    it('al crear un ticket con visita avisa que el ticket se creó y la visita no', async () => {
      mockPermissions.current = new Set([
        AccessPermissionKey.ASSURANCE_TICKETS_MANAGE,
        AccessPermissionKey.WFM_SCHEDULE_MANAGE,
      ]);
      (createAssuranceVisitRequestAndRoute as jest.Mock).mockRejectedValue(
        new ApiError(503, 'SERVICE_UNAVAILABLE', VISIT_UNAVAILABLE),
      );
      const user = userEvent.setup();
      render(<SubscriberSupportTab subscriber={subscriber} />);

      await user.click(screen.getByRole('button', { name: 'Crear ticket' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText('Asunto'), 'Sin conexión');
      await user.click(within(dialog).getByRole('combobox', { name: 'Visita técnica' }));
      await user.click(await screen.findByRole('option', { name: 'Requerida' }));
      await user.click(await within(dialog).findByRole('combobox', { name: 'Siguiente paso' }));
      await user.click(await screen.findByRole('option', { name: 'Enviar a pendientes' }));
      await user.click(within(dialog).getByRole('button', { name: /^Crear ticket$/u }));

      await waitFor(() => expect(createAssuranceVisitRequestAndRoute).toHaveBeenCalled());
      expect(
        await within(dialog).findByText(
          'El ticket se creó, pero no se pudo solicitar la visita. Cierra esta ventana y pídela de nuevo desde el ticket en unos minutos.',
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByText('Revisa la información e inténtalo de nuevo.'),
      ).not.toBeInTheDocument();
      // No se puede crear otro ticket desde este diálogo.
      expect(within(dialog).queryByRole('button', { name: /^Crear ticket$/u })).toBeNull();
      expect(within(dialog).getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
      expect(assuranceApi.tickets.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('PQR con visita: el CUN antes de agendar (spec MOD10 2026-11-29 §3.1.7)', () => {
    const pqr = (pqrCun: string | null) => ({
      ...createdTicket(),
      type: TicketType.PQR,
      pqrCun,
    });

    async function submitWithVisit() {
      mockPermissions.current = new Set([
        AccessPermissionKey.ASSURANCE_TICKETS_MANAGE,
        AccessPermissionKey.WFM_SCHEDULE_MANAGE,
      ]);
      const user = userEvent.setup();
      render(<SubscriberSupportTab subscriber={subscriber} />);
      await user.click(screen.getByRole('button', { name: 'Crear ticket' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText('Asunto'), 'Cobro');
      await user.click(within(dialog).getByRole('combobox', { name: 'Visita técnica' }));
      await user.click(await screen.findByRole('option', { name: 'Requerida' }));
      await user.click(await within(dialog).findByRole('combobox', { name: 'Siguiente paso' }));
      await user.click(await screen.findByRole('option', { name: 'Enviar a pendientes' }));
      await user.click(within(dialog).getByRole('button', { name: /^Crear ticket$/u }));
      return { user, dialog };
    }

    it('no navega: muestra el CUN y agenda solo con «Continuar a agendar»', async () => {
      (assuranceApi.tickets.create as jest.Mock).mockResolvedValue(pqr('0042260000000007'));
      (createAssuranceVisitRequestAndRoute as jest.Mock).mockResolvedValue({
        visitRequest: { id: 'vr-1' },
        href: '/dashboard/scheduling/pending-visits?selectedVisitRequestId=vr-1',
      });
      const push = useRouter().push as jest.Mock;
      push.mockClear();
      const { user } = await submitWithVisit();

      expect(await screen.findByText('PQR radicada con CUN 0042260000000007')).toBeVisible();
      expect(push).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Continuar a agendar' }));
      expect(push).toHaveBeenCalledWith(
        '/dashboard/scheduling/pending-visits?selectedVisitRequestId=vr-1',
      );
    });

    it('si la visita falla, el diálogo entrega el CUN y no permite radicar otra PQR', async () => {
      (assuranceApi.tickets.create as jest.Mock).mockResolvedValue(pqr('0042260000000008'));
      (createAssuranceVisitRequestAndRoute as jest.Mock).mockRejectedValue(
        new ApiError(503, 'SERVICE_UNAVAILABLE', 'Servicio no disponible'),
      );
      const { dialog } = await submitWithVisit();

      expect(
        await within(dialog).findByText(
          'PQR radicada con CUN 0042260000000008. No se pudo solicitar la visita: pídela desde el ticket en unos minutos.',
        ),
      ).toBeInTheDocument();
      expect(within(dialog).queryByRole('button', { name: /^Crear ticket$/u })).toBeNull();
      expect(assuranceApi.tickets.create).toHaveBeenCalledTimes(1);
    });

    it('la advertencia de CUN pendiente se puede cerrar', async () => {
      (assuranceApi.tickets.create as jest.Mock).mockResolvedValue(pqr(null));
      (createAssuranceVisitRequestAndRoute as jest.Mock).mockResolvedValue({
        visitRequest: { id: 'vr-2' },
        href: '/dashboard/scheduling/pending-visits?selectedVisitRequestId=vr-2',
      });
      const { user } = await submitWithVisit();

      const warning =
        'PQR radicada. El CUN está pendiente porque falta el código de operador; avisa al administrador.';
      expect(await screen.findByText(warning)).toBeVisible();
      await user.click(screen.getByRole('button', { name: 'Cerrar' }));
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
    });
  });
});
