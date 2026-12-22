/**
 * P2b · Riel y enlaces del detalle del ticket — spec MOD10 2026-11-16 v1.1 §3 J y L, CA-12.
 * Dos columnas con riel (Personas, Atención, Visita y orden de trabajo, Adjuntos, Registro),
 * nombres y enlaces contra el contrato del detalle (`ticket-detail.contract.ts`), búsqueda de la
 * orden por número y destinos de estado solo de `allowedTransitions`.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import userEvent from '@testing-library/user-event';
import {
  AccessPermissionKey,
  ExecutionOrderResult,
  ExecutionOrderStatus,
  SlaBreachStatus,
  TicketFieldDecision,
  TicketPriority,
  TicketRequesterType,
  TicketSource,
  TicketStatus,
  TicketSubjectType,
  TicketType,
  UserRole,
  VisitRequestStatus,
} from '@iwana/shared';
import type { AssuranceTicket, InternalUser } from '@/lib/api-client';
import { ApiError, assuranceApi } from '@/lib/api-client';
import { AssuranceTicketDrawer } from './AssuranceTicketDrawer';
import { toBogotaDateTimeInputValue } from './assurance-ticket-model';

const mockGranted: { current: ReadonlySet<AccessPermissionKey> } = { current: new Set() };
const mockPermissions = {
  status: 'ready' as const,
  hasPermission: (permission: AccessPermissionKey) => mockGranted.current.has(permission),
};

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client') as typeof import('@/lib/api-client');
  return {
    ...actual,
    assuranceApi: {
      tickets: {
        getAttachmentLink: jest.fn(),
        lookupExecutionOrder: jest.fn(),
      },
    },
  };
});

const TICKET_ID = '3d1f6c2a-0b7e-4c55-9a1d-2f0e8b6a7c11';
const SUBSCRIBER_ID = '5b2a7c3e-1d4f-4e6a-8b9c-0a1b2c3d4e5f';
const EXPEDIENTE_ID = '6c3b8d4f-2e5a-4f7b-9c0d-1b2c3d4e5f60';
const VISIT_ID = '7d4c9e5a-3f6b-4a8c-8d1e-2c3d4e5f6071';
const ORDER_ID = '8e5d0f6b-4a7c-4b9d-9e2f-3d4e5f607182';

const AGENT = {
  id: 'user-agent',
  email: 'agente@example.test',
  firstName: 'Agente',
  lastName: 'Sintético',
  role: UserRole.SUPPORT,
} as InternalUser;

const ALL_LINK_PERMISSIONS: ReadonlySet<AccessPermissionKey> = new Set([
  AccessPermissionKey.CRM_SUBSCRIBERS_READ,
  AccessPermissionKey.CRM_EXPEDIENTES_READ,
  AccessPermissionKey.WFM_SCHEDULE_READ,
  AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
]);

function makeTicket(overrides: Partial<AssuranceTicket> = {}): AssuranceTicket {
  return {
    id: TICKET_ID,
    tenantId: 'tenant-1',
    ticketNumber: 'TK-2026-0888',
    type: TicketType.CUSTOMER_INCIDENT,
    status: TicketStatus.IN_PROGRESS,
    priority: TicketPriority.HIGH,
    source: TicketSource.PORTAL,
    subject: 'Intermitencia sintética',
    description: 'Diagnóstico sintético.',
    requesterType: TicketRequesterType.SUBSCRIBER,
    requesterRefId: SUBSCRIBER_ID,
    subjectType: TicketSubjectType.EXPEDIENTE,
    subjectRefId: EXPEDIENTE_ID,
    assignedUserId: AGENT.id,
    queueName: null,
    slaPolicyId: null,
    slaFirstResponseAt: null,
    slaResolveByAt: null,
    firstRespondedAt: null,
    resolvedAt: null,
    closedAt: null,
    slaBreachStatus: SlaBreachStatus.OK,
    fieldDecision: TicketFieldDecision.FIELD_SERVICE_REQUIRED,
    workOrderId: null,
    createdByUserId: AGENT.id,
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-03T11:15:00.000Z',
    requester: {
      type: TicketRequesterType.SUBSCRIBER,
      refId: SUBSCRIBER_ID,
      displayName: 'Titular Sintético',
      nameState: 'AVAILABLE',
      profile: { kind: 'SUBSCRIBER', id: SUBSCRIBER_ID },
    },
    relatedTo: {
      type: TicketSubjectType.EXPEDIENTE,
      refId: EXPEDIENTE_ID,
      displayName: 'Expediente Sintético',
      nameState: 'AVAILABLE',
      profile: { kind: 'EXPEDIENTE', id: EXPEDIENTE_ID },
    },
    activeVisit: {
      id: VISIT_ID,
      status: VisitRequestStatus.SCHEDULED,
      windowKind: 'SCHEDULED',
      windowStartAt: '2026-11-18T13:00:00.000Z',
      windowEndAt: '2026-11-18T17:00:00.000Z',
      scheduleEventId: null,
    },
    executionOrder: {
      id: ORDER_ID,
      number: 'OTE-20261116-001',
      status: ExecutionOrderStatus.COMPLETED,
      result: ExecutionOrderResult.EXECUTED_WITH_OBSERVATIONS,
      closedAt: '2026-11-18T16:00:00.000Z',
    },
    executionOrderCount: 1,
    allowedTransitions: [
      { status: TicketStatus.PENDING_CUSTOMER, requiresNote: false, blockedReason: null },
      { status: TicketStatus.RESOLVED, requiresNote: true, blockedReason: null },
    ],
    ...overrides,
  };
}

function renderDrawer(overrides: Partial<Parameters<typeof AssuranceTicketDrawer>[0]> = {}) {
  const handlers = {
    onAddComment: jest.fn(async () => true),
    onTransitionStatus: jest.fn(async () => undefined),
    onAssign: jest.fn(async () => undefined),
    onRequestFieldService: jest.fn(async () => undefined),
    onLinkWorkOrder: jest.fn(async () => undefined),
  };
  const props = {
    open: true,
    ticket: makeTicket(),
    comments: [],
    timeline: [],
    assignees: [AGENT],
    isLoading: false,
    error: null,
    actionFeedback: null,
    actionError: null,
    isCommentSubmitting: false,
    isTransitionSubmitting: false,
    isAssignmentSubmitting: false,
    isFieldServiceSubmitting: false,
    isLinkingWorkOrder: false,
    canManage: true,
    canOperate: true,
    onClose: jest.fn(),
    ...handlers,
    ...overrides,
  };
  render(<AssuranceTicketDrawer {...props} />);
  return { dialog: screen.getByRole('dialog'), props };
}

function rail(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole('region', { name: 'Datos del caso' });
}

/**
 * Sección del riel en un panel (spec 2026-11-20 §3 A). «Datos del caso» es un grupo, no una región,
 * porque la región externa ya lleva ese nombre.
 */
function card(dialog: HTMLElement, name: string): HTMLElement {
  return within(rail(dialog)).getByRole(name === 'Datos del caso' ? 'group' : 'region', { name });
}

/** Fila de propiedad: el contenedor del rótulo (`dt`) dentro de su tarjeta. */
function row(scope: HTMLElement, label: string): HTMLElement {
  const term = within(scope).getByText(label, { selector: 'dt' });
  return term.parentElement as HTMLElement;
}

beforeEach(() => {
  mockGranted.current = ALL_LINK_PERMISSIONS;
  jest.mocked(assuranceApi.tickets.lookupExecutionOrder).mockReset();
});

afterEach(() => {
  document.documentElement.classList.remove('dark');
});

describe('P2b · J dos columnas con riel', () => {
  // Spec 2026-11-20 / D1 §4: el corte pasa del viewport (`lg`) al contenedor (`@3xl`, 48rem).
  it('el riel trae sus cinco tarjetas en orden y se apila antes del hilo bajo @3xl', () => {
    const { dialog } = renderDrawer();
    const body = within(dialog).getByTestId('ticket-detail-body');
    expect(body.className).toContain('flex flex-col gap-4');
    expect(body.className).toContain('@3xl:grid @3xl:grid-cols-[minmax(0,1fr)_20rem] @3xl:gap-6');

    const aside = rail(dialog);
    const cards = within(aside)
      .getAllByRole('region')
      .map((region) => region.getAttribute('aria-labelledby'))
      .map((id) => document.getElementById(id ?? '')?.textContent);
    // Spec 2026-11-20 §3 A: un panel con cuatro secciones; «Datos del caso» es grupo (la región
    // externa ya se llama así) y los adjuntos pasan al hilo (§3 F).
    expect(cards).toEqual(['Estado y asignación', 'Visita y orden de trabajo', 'Fechas']);
    expect(within(aside).getByRole('group', { name: 'Datos del caso' })).toBeInTheDocument();

    // Orden del DOM = orden de lectura: el riel va antes del hilo; desde lg pasa a la derecha.
    const thread = within(dialog).getByRole('tablist', { name: 'Filtrar el hilo del caso' });
    expect(aside.compareDocumentPosition(thread) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(aside.className).toContain('@3xl:col-start-2');
    expect(aside.className).toContain('@3xl:row-start-1');
  });

  it('el panel usa el ancho xl de OperationalSidePeek (48 rem desde md, 56 rem desde lg)', () => {
    const { dialog } = renderDrawer();
    // v2.42 §3.41.12: `size="xl"` sustituye a `size="lg"` + `lg:max-w-4xl`; CA 4 de la ficha
    // (mod05 :220): 768 px bajo `lg` y 896 px desde `lg`.
    expect(dialog.className).toContain('md:max-w-[48rem]');
    expect(dialog.className).toContain('lg:max-w-[56rem]');
    expect(dialog.className).not.toContain('md:max-w-[56rem]');
    expect(dialog.className).not.toContain('lg:max-w-4xl');
  });

  it('Estado, Responsable y Área van en «Estado y asignación» con un solo guardado (2026-11-20 §3 B)', async () => {
    const user = userEvent.setup();
    const { dialog, props } = renderDrawer();
    const attention = card(dialog, 'Estado y asignación');
    expect(within(attention).getByRole('combobox', { name: 'Responsable' })).toBeEnabled();
    expect(within(attention).getByRole('combobox', { name: 'Área' })).toBeEnabled();
    expect(within(attention).getByRole('combobox', { name: 'Nuevo estado' })).toBeInTheDocument();
    expect(within(attention).getByRole('group', { name: 'Cambiar estado' })).toBeInTheDocument();

    await user.click(within(attention).getByRole('combobox', { name: 'Área' }));
    await user.click(
      within(await screen.findByRole('listbox', { name: 'Área' })).getAllByRole('option')[0]!,
    );
    expect(within(dialog).getAllByRole('button', { name: 'Guardar asignación' })).toHaveLength(1);
    const save = within(attention).getByRole('button', { name: 'Guardar asignación' });
    await user.click(save);
    expect(props.onAssign).toHaveBeenCalledWith(
      expect.objectContaining({ assignedUserId: AGENT.id }),
    );
  });

  it('2026-11-20 §3 B: Estado entra al riel con rótulo visible y el estado actual; la nota debajo', async () => {
    const user = userEvent.setup();
    const { dialog } = renderDrawer();
    const section = card(dialog, 'Estado y asignación');
    const control = within(section).getByRole('combobox', { name: 'Nuevo estado' });
    const headerRow = within(section).getByRole('heading', { name: 'Estado y asignación' })
      .parentElement as HTMLElement;
    // El estado actual va junto al rótulo de la sección; el rótulo del control se ve.
    expect(within(headerRow).getByText('En progreso')).toBeInTheDocument();
    expect(within(dialog).getByText('Nuevo estado')).not.toHaveClass('sr-only');

    await user.click(control);
    await user.click(
      within(await screen.findByRole('listbox', { name: 'Nuevo estado' })).getAllByRole(
        'option',
      )[0]!,
    );
    const note = within(section).getByRole('textbox', { name: 'Nota' });
    expect(control.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Guardar estado' })).toBeInTheDocument();
  });

  it('ajuste CA-10: el motivo bajo la fila describe el control Estado', () => {
    const { dialog } = renderDrawer({ ticket: makeTicket({ allowedTransitions: [] }) });
    expect(
      within(dialog).getByRole('combobox', { name: 'Nuevo estado' }),
    ).toHaveAccessibleDescription('No tienes cambios de estado disponibles para este caso.');
  });

  it('Datos del caso lleva Origen; Fechas, apertura, plazos y cierre, sin «Actualizado» (2026-11-20 §3 D–E)', () => {
    const { dialog } = renderDrawer({
      ticket: makeTicket({
        slaPolicyId: 'sla-1',
        slaFirstResponseAt: '2026-11-02T13:00:00.000Z',
        slaResolveByAt: '2026-11-04T13:00:00.000Z',
        status: TicketStatus.RESOLVED,
        resolvedAt: '2026-11-03T09:00:00.000Z',
        closedAt: '2026-11-03T10:00:00.000Z',
      }),
    });
    const caseData = card(dialog, 'Datos del caso');
    expect(within(caseData).getByText('Origen', { selector: 'dt' })).toBeInTheDocument();
    const dates = card(dialog, 'Fechas');
    for (const label of [
      'Abierto',
      'Primera respuesta',
      'Resuelto',
      'Cerrado',
      'Responder antes de',
      'Resolver antes de',
    ]) {
      expect(within(dates).getByText(label, { selector: 'dt' })).toBeInTheDocument();
    }
    expect(within(dialog).queryByText('Actualizado')).toBeNull();
  });
});

describe('P2b · L nombres con y sin dato', () => {
  it('con nombre: lo muestra y deja el tipo como texto de apoyo', () => {
    const { dialog } = renderDrawer();
    const people = card(dialog, 'Datos del caso');
    const requester = row(people, 'Solicitante');
    expect(requester).toHaveTextContent('Titular Sintético');
    expect(requester).toHaveTextContent('Suscriptor');
    const related = row(people, 'Relacionado con');
    expect(related).toHaveTextContent('Expediente Sintético');
    expect(related).toHaveTextContent('Expediente');
  });

  it.each(['PROTECTED', 'NOT_PERMITTED', 'NOT_FOUND', 'UNAVAILABLE'] as const)(
    'sin nombre (%s): muestra lo de hoy, sin enlace y sin el estado crudo',
    (nameState) => {
      const { dialog } = renderDrawer({
        ticket: makeTicket({
          requester: {
            type: TicketRequesterType.SUBSCRIBER,
            refId: SUBSCRIBER_ID,
            displayName: null,
            nameState,
            profile: nameState === 'PROTECTED' ? { kind: 'SUBSCRIBER', id: SUBSCRIBER_ID } : null,
          },
        }),
      });
      const requester = row(card(dialog, 'Datos del caso'), 'Solicitante');
      expect(requester).toHaveTextContent('Suscriptor');
      expect(requester).not.toHaveTextContent('Titular Sintético');
      expect(requester).not.toHaveTextContent(nameState);
      expect(within(requester).queryByRole('link')).toBeNull();
    },
  );

  it('sin campos del detalle (respuesta anterior al paso 2): se muestra lo de hoy', () => {
    const legacy = makeTicket();
    delete legacy.requester;
    delete legacy.relatedTo;
    const { dialog } = renderDrawer({ ticket: legacy });
    const people = card(dialog, 'Datos del caso');
    expect(row(people, 'Solicitante')).toHaveTextContent('Suscriptor');
    expect(row(people, 'Relacionado con')).toHaveTextContent('Expediente');
    expect(within(people).queryByRole('link')).toBeNull();
  });

  it('el nombre se pinta como texto: no interpreta HTML', () => {
    const { dialog } = renderDrawer({
      ticket: makeTicket({
        requester: {
          type: TicketRequesterType.SUBSCRIBER,
          refId: SUBSCRIBER_ID,
          displayName: '<img src=x onerror="alert(1)">',
          nameState: 'AVAILABLE',
          profile: { kind: 'SUBSCRIBER', id: SUBSCRIBER_ID },
        },
      }),
    });
    const requester = row(card(dialog, 'Datos del caso'), 'Solicitante');
    expect(requester.querySelector('img')).toBeNull();
    expect(requester).toHaveTextContent('<img src=x onerror="alert(1)">');
  });
});

describe('P2b · L enlaces con y sin permiso (CA-12)', () => {
  it('con permiso: cada dato enlaza a su pantalla', () => {
    const { dialog } = renderDrawer();
    const people = card(dialog, 'Datos del caso');
    expect(within(people).getByRole('link', { name: 'Titular Sintético' })).toHaveAttribute(
      'href',
      `/dashboard/crm/subscribers/${SUBSCRIBER_ID}`,
    );
    expect(within(people).getByRole('link', { name: 'Expediente Sintético' })).toHaveAttribute(
      'href',
      `/dashboard/crm/expedientes/${EXPEDIENTE_ID}`,
    );
    const field = card(dialog, 'Visita y orden de trabajo');
    expect(within(field).getByRole('link', { name: 'Ver la visita técnica' })).toHaveAttribute(
      'href',
      `/dashboard/scheduling/pending-visits?selectedVisitRequestId=${VISIT_ID}`,
    );
    expect(
      within(field).getByRole('link', { name: 'Ver la orden de trabajo OTE-20261116-001' }),
    ).toHaveAttribute(
      'href',
      `/dashboard/operations/execution-orders?executionOrderId=${ORDER_ID}`,
    );
  });

  it.each([
    ['suscriptor', AccessPermissionKey.CRM_SUBSCRIBERS_READ, 'Titular Sintético'],
    ['expediente', AccessPermissionKey.CRM_EXPEDIENTES_READ, 'Expediente Sintético'],
    ['visita', AccessPermissionKey.WFM_SCHEDULE_READ, 'Ver la visita técnica'],
    [
      'orden',
      AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
      'Ver la orden de trabajo OTE-20261116-001',
    ],
  ])('sin el permiso de lectura de %s: texto sin enlace', (_name, missing, linkName) => {
    mockGranted.current = new Set([...ALL_LINK_PERMISSIONS].filter((key) => key !== missing));
    const { dialog } = renderDrawer();
    expect(within(dialog).queryByRole('link', { name: linkName })).toBeNull();
    if (!linkName.startsWith('Ver')) {
      expect(within(dialog).getByText(linkName)).toBeInTheDocument();
    }
    // Los demás enlaces siguen.
    expect(within(rail(dialog)).getAllByRole('link')).toHaveLength(3);
  });

  it('un identificador que no es UUID no construye enlace', () => {
    const { dialog } = renderDrawer({
      ticket: makeTicket({
        requester: {
          type: TicketRequesterType.SUBSCRIBER,
          refId: 'UISP-123',
          displayName: 'Titular Sintético',
          nameState: 'AVAILABLE',
          profile: { kind: 'SUBSCRIBER', id: '../../settings' },
        },
      }),
    });
    const requester = row(card(dialog, 'Datos del caso'), 'Solicitante');
    expect(requester).toHaveTextContent('Titular Sintético');
    expect(within(requester).queryByRole('link')).toBeNull();
  });
});

describe('MOD09 agenda §3 G · visita con evento de agenda (CA-9)', () => {
  it('con scheduleEventId la visita enlaza al evento en la agenda', () => {
    const EVENT_ID = '9f6e1a7c-5b8d-4c0e-8f3a-4e5f60718293';
    const { dialog } = renderDrawer({
      ticket: makeTicket({
        activeVisit: { ...makeTicket().activeVisit!, scheduleEventId: EVENT_ID },
      }),
    });
    const field = card(dialog, 'Visita y orden de trabajo');
    expect(within(field).getByRole('link', { name: 'Ver la visita técnica' })).toHaveAttribute(
      'href',
      `/dashboard/scheduling/agenda?eventId=${EVENT_ID}`,
    );
  });

  it('una solicitud en pendientes con cita retirada enlaza a la bandeja, no a la agenda', () => {
    const EVENT_ID = '9f6e1a7c-5b8d-4c0e-8f3a-4e5f60718293';
    const { dialog } = renderDrawer({
      ticket: makeTicket({
        activeVisit: {
          ...makeTicket().activeVisit!,
          status: VisitRequestStatus.READY_TO_SCHEDULE,
          scheduleEventId: EVENT_ID,
        },
      }),
    });
    const field = card(dialog, 'Visita y orden de trabajo');
    const href = within(field)
      .getByRole('link', { name: 'Ver la visita técnica' })
      .getAttribute('href');
    expect(href).toContain(VISIT_ID);
    expect(href).not.toContain(EVENT_ID);
  });
});

describe('P2b · L visita y orden de trabajo', () => {
  it('visita: estado y ventana; orden: número, estado y resultado en español', () => {
    const { dialog } = renderDrawer();
    const field = card(dialog, 'Visita y orden de trabajo');
    const visit = row(field, 'Visita técnica');
    expect(visit).toHaveTextContent('Agendada');
    expect(visit).toHaveTextContent('18 nov');
    const order = row(field, 'Orden de trabajo');
    expect(order).toHaveTextContent('OTE-20261116-001');
    expect(order).toHaveTextContent('Ejecutada');
    expect(order).toHaveTextContent('Ejecutada con observaciones');
    expect(order).not.toHaveTextContent('EXECUTED_WITH_OBSERVATIONS');
    expect(order).not.toHaveTextContent('órdenes en este caso');
  });

  it('con más de una orden lo indica', () => {
    const { dialog } = renderDrawer({ ticket: makeTicket({ executionOrderCount: 3 }) });
    expect(row(card(dialog, 'Visita y orden de trabajo'), 'Orden de trabajo')).toHaveTextContent(
      'Hay 3 órdenes en este caso; se muestra la más reciente.',
    );
  });

  it('sin visita ni orden: se muestra lo de hoy', () => {
    const { dialog } = renderDrawer({
      ticket: makeTicket({ activeVisit: null, executionOrder: null, executionOrderCount: 0 }),
    });
    const field = card(dialog, 'Visita y orden de trabajo');
    expect(row(field, 'Visita técnica')).toHaveTextContent('Requerida');
    expect(row(field, 'Orden de trabajo')).toHaveTextContent('Sin vincular');
    expect(within(field).queryByRole('link')).toBeNull();
  });
});

describe('P2b · L vincular orden por número', () => {
  async function openForm(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
    await user.click(within(dialog).getByRole('button', { name: 'Vincular orden de trabajo' }));
    return within(dialog).getByRole('textbox', { name: 'Orden de trabajo' });
  }

  it('encontrada y libre: muestra la orden y vincula con su identificador y la nota', async () => {
    const user = userEvent.setup();
    jest.mocked(assuranceApi.tickets.lookupExecutionOrder).mockResolvedValue({
      id: ORDER_ID,
      number: 'OTE-20261116-002',
      status: ExecutionOrderStatus.ASSIGNED,
      result: null,
      closedAt: null,
      linkedTicket: 'NONE',
    });
    const { dialog, props } = renderDrawer();
    const input = await openForm(user, dialog);
    expect(within(dialog).queryByRole('button', { name: 'Confirmar vínculo' })).toBeNull();
    await user.type(input, 'ote-20261116-002');
    await user.click(within(dialog).getByRole('button', { name: 'Buscar orden' }));

    expect(assuranceApi.tickets.lookupExecutionOrder).toHaveBeenCalledWith(
      'OTE-20261116-002',
      TICKET_ID,
    );
    const found = await within(dialog).findByRole('status', { name: 'Orden encontrada' });
    expect(found).toHaveTextContent('OTE-20261116-002');
    expect(found).toHaveTextContent('Asignada');

    await user.type(within(dialog).getByRole('textbox', { name: 'Nota de vínculo' }), 'Por QA');
    await user.click(within(dialog).getByRole('button', { name: 'Confirmar vínculo' }));
    expect(props.onLinkWorkOrder).toHaveBeenCalledWith({
      executionOrderId: ORDER_ID,
      notes: 'Por QA',
    });
  });

  it('no encontrada (404): lo dice y no ofrece vincular', async () => {
    const user = userEvent.setup();
    jest
      .mocked(assuranceApi.tickets.lookupExecutionOrder)
      .mockRejectedValue(new ApiError(404, 'EXECUTION_ORDER_NOT_FOUND', 'No encontrada'));
    const { dialog, props } = renderDrawer();
    await user.type(await openForm(user, dialog), 'OTE-20261116-999');
    await user.click(within(dialog).getByRole('button', { name: 'Buscar orden' }));
    expect(
      await within(dialog).findByText('No hay una orden de trabajo con ese número.'),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Confirmar vínculo' })).toBeNull();
    expect(props.onLinkWorkOrder).not.toHaveBeenCalled();
  });

  it('formato inválido: no consulta y explica el formato', async () => {
    const user = userEvent.setup();
    const { dialog } = renderDrawer();
    await user.type(await openForm(user, dialog), '12345');
    await user.click(within(dialog).getByRole('button', { name: 'Buscar orden' }));
    expect(
      within(dialog).getByText('Escribe el número completo, por ejemplo OTE-20261116-001.'),
    ).toBeInTheDocument();
    expect(assuranceApi.tickets.lookupExecutionOrder).not.toHaveBeenCalled();
  });

  it.each([
    ['THIS', 'Esta orden ya está vinculada a este caso.'],
    ['OTHER', 'Esta orden ya está vinculada a otro caso.'],
  ] as const)('ya vinculada (%s): lo explica y no ofrece vincular', async (linked, message) => {
    const user = userEvent.setup();
    jest.mocked(assuranceApi.tickets.lookupExecutionOrder).mockResolvedValue({
      id: ORDER_ID,
      number: 'OTE-20261116-002',
      status: ExecutionOrderStatus.ASSIGNED,
      result: null,
      closedAt: null,
      linkedTicket: linked,
    });
    const { dialog } = renderDrawer();
    await user.type(await openForm(user, dialog), 'OTE-20261116-002');
    await user.click(within(dialog).getByRole('button', { name: 'Buscar orden' }));
    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Confirmar vínculo' })).toBeNull();
  });

  it('sin canManage: el formulario no se abre y no se busca', async () => {
    const user = userEvent.setup();
    const { dialog } = renderDrawer({ canManage: false });
    const toggle = within(dialog).getByRole('button', { name: 'Vincular orden de trabajo' });
    expect(toggle).toBeDisabled();
    await user.click(toggle);
    expect(within(dialog).queryByRole('textbox', { name: 'Orden de trabajo' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Buscar orden' })).toBeNull();
  });
});

describe('P2b · L destinos de estado solo de allowedTransitions', () => {
  async function offered(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
    await user.click(within(dialog).getByRole('combobox', { name: 'Nuevo estado' }));
    const listbox = await screen.findByRole('listbox', { name: 'Nuevo estado' });
    return within(listbox)
      .getAllByRole('option')
      .map((option) => option.textContent?.trim());
  }

  it('ofrece solo los destinos del servidor', async () => {
    const user = userEvent.setup();
    const { dialog } = renderDrawer();
    expect(await offered(user, dialog)).toEqual(['En espera del cliente', 'Resuelto']);
  });

  it('requiresNote: avisa y no guarda sin nota', async () => {
    const user = userEvent.setup();
    const { dialog, props } = renderDrawer();
    await offered(user, dialog);
    await user.click(screen.getByRole('option', { name: 'Resuelto' }));
    expect(within(dialog).getByText('Para resolver el caso la nota es obligatoria.')).toBeVisible();
    const save = within(dialog).getByRole('button', { name: 'Guardar estado' });
    expect(save).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox', { name: 'Nota' }), 'Se cambió la ONU');
    expect(save).toBeEnabled();
    await user.click(save);
    expect(props.onTransitionStatus).toHaveBeenCalledWith({
      status: TicketStatus.RESOLVED,
      notes: 'Se cambió la ONU',
    });
  });

  it('blockedReason: no ofrece el destino y explica por qué en lenguaje de usuario', async () => {
    const user = userEvent.setup();
    const { dialog } = renderDrawer({
      ticket: makeTicket({
        type: TicketType.PQR,
        allowedTransitions: [
          { status: TicketStatus.PENDING_CUSTOMER, requiresNote: false, blockedReason: null },
          {
            status: TicketStatus.RESOLVED,
            requiresNote: true,
            blockedReason: 'PQR_RECORD_INCOMPLETE',
          },
        ],
      }),
    });
    expect(
      within(dialog).getByText(
        'Resuelto no está disponible: primero completa el registro de la PQR.',
      ),
    ).toBeVisible();
    expect(dialog).not.toHaveTextContent('PQR_RECORD_INCOMPLETE');
    expect(await offered(user, dialog)).toEqual(['En espera del cliente']);
  });

  it('lista vacía en estado abierto: el control queda deshabilitado con su motivo', () => {
    const { dialog } = renderDrawer({ ticket: makeTicket({ allowedTransitions: [] }) });
    expect(within(dialog).getByRole('combobox', { name: 'Nuevo estado' })).toBeDisabled();
    expect(
      within(dialog).getByText('No tienes cambios de estado disponibles para este caso.'),
    ).toBeVisible();
  });

  it('no ofrece «Visita técnica solicitada» aunque lo traiga una respuesta vieja', async () => {
    const user = userEvent.setup();
    const { dialog } = renderDrawer({
      ticket: makeTicket({
        allowedTransitions: [
          {
            status: TicketStatus.FIELD_SERVICE_REQUESTED,
            requiresNote: false,
            blockedReason: null,
          },
          { status: TicketStatus.PENDING_CUSTOMER, requiresNote: false, blockedReason: null },
        ],
      }),
    });
    expect(await offered(user, dialog)).toEqual(['En espera del cliente']);
    await waitFor(() => expect(dialog).not.toHaveTextContent('Visita técnica solicitada'));
  });
});

describe('P2b · L buscador de orden exige ver órdenes de trabajo', () => {
  it('sin operations.execution_orders.read: el botón queda deshabilitado con ayuda visible', async () => {
    mockGranted.current = new Set(
      [...ALL_LINK_PERMISSIONS].filter(
        (key) => key !== AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
      ),
    );
    const user = userEvent.setup();
    const { dialog } = renderDrawer();
    const toggle = within(dialog).getByRole('button', { name: 'Vincular orden de trabajo' });
    expect(toggle).toBeDisabled();
    const hint = within(dialog).getByText(
      'Para vincular una orden necesitas acceso a las órdenes de trabajo.',
    );
    expect(hint).toBeVisible();
    expect(toggle).toHaveAttribute('aria-describedby', hint.id);
    await user.click(toggle);
    expect(within(dialog).queryByRole('textbox', { name: 'Orden de trabajo' })).toBeNull();
    expect(assuranceApi.tickets.lookupExecutionOrder).not.toHaveBeenCalled();
  });

  it('visita y orden nulas por falta de permiso: se muestra lo de hoy, sin enlaces', () => {
    mockGranted.current = new Set([AccessPermissionKey.CRM_SUBSCRIBERS_READ]);
    const { dialog } = renderDrawer({
      ticket: makeTicket({ activeVisit: null, executionOrder: null, executionOrderCount: null }),
    });
    const field = card(dialog, 'Visita y orden de trabajo');
    expect(row(field, 'Visita técnica')).toHaveTextContent('Requerida');
    expect(row(field, 'Orden de trabajo')).toHaveTextContent('Sin vincular');
    expect(within(field).queryByRole('link')).toBeNull();
  });
});

describe('CUN de la PQR (spec MOD10 2026-11-29 §3.1.5 y §3.1.7)', () => {
  const pqr = { type: TicketType.PQR };

  it('muestra el CUN en Datos del caso', () => {
    const { dialog } = renderDrawer({
      ticket: makeTicket({ ...pqr, pqrCun: '0042260000000007' }),
    });
    expect(row(card(dialog, 'Datos del caso'), 'CUN')).toHaveTextContent('0042260000000007');
    expect(
      within(dialog).queryByText('CUN pendiente: revisa el código de operador en Configuración.'),
    ).not.toBeInTheDocument();
  });

  it('avisa al administrador cuando el CUN está pendiente, con enlace a Configuración', () => {
    const { dialog } = renderDrawer({
      ticket: makeTicket({ ...pqr, pqrCun: null }),
      canConfigurePqrOperatorCode: true,
    });

    expect(row(card(dialog, 'Datos del caso'), 'CUN')).toHaveTextContent('Pendiente');
    const notice = within(dialog).getByText(
      'CUN pendiente: revisa el código de operador en Configuración.',
    );
    expect(notice).toBeVisible();
    // Aviso fijo: no se anuncia en cada render.
    expect(notice.closest('[role="status"], [role="alert"]')).toBeNull();
    expect(within(dialog).getByRole('link', { name: 'Ir a Configuración' })).toHaveAttribute(
      'href',
      '/dashboard/settings/organization',
    );
  });

  it('a quien no administra no le pide configurar nada', () => {
    const { dialog } = renderDrawer({
      ticket: makeTicket({ ...pqr, pqrCun: null }),
      canConfigurePqrOperatorCode: false,
    });

    expect(row(card(dialog, 'Datos del caso'), 'CUN')).toHaveTextContent('Pendiente');
    expect(within(dialog).queryByText(/CUN pendiente: revisa/u)).not.toBeInTheDocument();
  });

  it('un ticket que no es PQR no muestra CUN', () => {
    const { dialog } = renderDrawer();
    expect(
      within(card(dialog, 'Datos del caso')).queryByText('CUN', { selector: 'dt' }),
    ).toBeNull();
  });
});

describe('Fecha de presentación de la PQR (spec MOD10 2026-11-29 §3.2)', () => {
  const pqr = {
    type: TicketType.PQR,
    pqrCun: '0042260000000007',
    createdAt: '2026-11-30T15:00:00.000Z',
    pqrReceivedAt: '2026-11-27T21:00:00.000Z',
    slaResolveByAt: '2026-12-19T04:59:59.999Z',
  };

  it('muestra la presentación y el vencimiento en hora de Bogotá', () => {
    const { dialog } = renderDrawer({ ticket: makeTicket(pqr) });
    const dates = card(dialog, 'Fechas');

    // 27-nov 21:00Z = 16:00 en Bogotá; 19-dic 04:59Z = 18-dic 23:59 en Bogotá.
    expect(row(dates, 'Presentada el')).toHaveTextContent(/27(\/11\/| nov )2026.*4:00/u);
    expect(row(dates, 'Vence el')).toHaveTextContent(/18(\/12\/| dic )2026.*11:59/u);
  });

  it('el administrador corrige la fecha con justificación desde el detalle de una PQR abierta', async () => {
    const user = userEvent.setup();
    const onCorrectPqrReceivedAt = jest.fn(async () => undefined);
    const { dialog } = renderDrawer({
      ticket: makeTicket(pqr),
      canCorrectPqrReceivedAt: true,
      onCorrectPqrReceivedAt,
    });

    await user.click(
      within(dialog).getByRole('button', { name: 'Corregir fecha de presentación' }),
    );
    const date = within(dialog).getByLabelText('Fecha de presentación') as HTMLInputElement;
    expect(date.value).toBe('2026-11-27T16:00');
    const save = within(dialog).getByRole('button', { name: 'Guardar fecha' });
    const reason = within(dialog).getByLabelText('Justificación');
    expect(reason).toHaveAccessibleDescription(
      'Mínimo 5 caracteres. Queda en el historial del caso. No escribas datos personales del titular.',
    );
    await user.type(reason, 'Fecha del radicado físico');

    // Recién abierto: sin cambio no se guarda, pero tampoco se marca error.
    expect(save).toBeDisabled();
    expect(date).not.toHaveAttribute('aria-invalid', 'true');
    expect(
      within(dialog).queryByText('Es la fecha que ya tiene la PQR; cámbiala para corregirla.'),
    ).toBeNull();

    // Si la persona vuelve a la misma fecha, ahora sí se explica.
    fireEvent.change(date, { target: { value: '2026-11-26T09:30' } });
    fireEvent.change(date, { target: { value: '2026-11-27T16:00' } });
    expect(
      within(dialog).getByText('Es la fecha que ya tiene la PQR; cámbiala para corregirla.'),
    ).toBeInTheDocument();
    expect(save).toBeDisabled();

    // Una fecha futura tampoco.
    fireEvent.change(date, {
      target: { value: toBogotaDateTimeInputValue(new Date(Date.now() + 2 * 86_400_000)) },
    });
    expect(
      within(dialog).getByText('La fecha de presentación no puede ser futura.'),
    ).toBeInTheDocument();
    expect(save).toBeDisabled();

    fireEvent.change(date, { target: { value: '2026-11-26T09:30' } });
    expect(save).toBeEnabled();
    await user.click(save);

    expect(onCorrectPqrReceivedAt).toHaveBeenCalledWith({
      receivedAt: '2026-11-26T09:30:00-05:00',
      reason: 'Fecha del radicado físico',
    });
  });

  it('sin rol de administrador no ofrece corregir', () => {
    const { dialog } = renderDrawer({
      ticket: makeTicket(pqr),
      onCorrectPqrReceivedAt: jest.fn(async () => undefined),
    });
    expect(
      within(dialog).queryByRole('button', { name: 'Corregir fecha de presentación' }),
    ).toBeNull();
  });

  it.each([
    ['cerrada', { ...pqr, status: TicketStatus.CLOSED }],
    ['cancelada', { ...pqr, status: TicketStatus.CANCELLED }],
    ['que no es PQR', { type: TicketType.CUSTOMER_INCIDENT }],
  ])('no ofrece corregir en un ticket %s', (_name, overrides) => {
    const { dialog } = renderDrawer({
      ticket: makeTicket(overrides),
      canCorrectPqrReceivedAt: true,
      onCorrectPqrReceivedAt: jest.fn(async () => undefined),
    });
    expect(
      within(dialog).queryByRole('button', { name: 'Corregir fecha de presentación' }),
    ).toBeNull();
  });
});
