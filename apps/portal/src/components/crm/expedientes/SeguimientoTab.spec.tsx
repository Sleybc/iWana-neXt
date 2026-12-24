import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { SeguimientoTab } from './SeguimientoTab';
import {
  ApiError,
  type ExpedienteRecord,
  type ExpedienteTimelinePageResponse,
} from '@/lib/api-client';
import { clearExpedienteDetailCache } from './expediente-detail-cache';
import { dedupeTimelineEvents } from './ExpedienteTimelinePanel';

type CrmApi = typeof import('@/lib/api-client').crmApi;

const mockGetTimelinePage: jest.MockedFunction<CrmApi['getExpedienteTimelinePage']> = jest.fn();
const mockCreateContactAttempt: jest.MockedFunction<CrmApi['createContactAttempt']> = jest.fn();
const mockUpdateNextContact: jest.MockedFunction<CrmApi['updateNextContact']> = jest.fn();
let mockContactAllowed = true;

// Objeto estable: un literal nuevo por render dispara efectos que no existen en la app.
const mockPermissions = {
  status: 'ready',
  effectivePermissions: new Set(['x']),
  hasPermission: () => mockContactAllowed,
};
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));
jest.mock('@/lib/api-client', () => ({
  ApiError: jest.requireActual('@/lib/api-client').ApiError,
  crmApi: {
    getExpedienteTimelinePage: (...args: Parameters<CrmApi['getExpedienteTimelinePage']>) =>
      mockGetTimelinePage(...args),
    createContactAttempt: (...args: Parameters<CrmApi['createContactAttempt']>) =>
      mockCreateContactAttempt(...args),
    updateNextContact: (...args: Parameters<CrmApi['updateNextContact']>) =>
      mockUpdateNextContact(...args),
  },
}));

const response = (
  meta: Partial<ExpedienteTimelinePageResponse['meta']> = {},
  events: ExpedienteTimelinePageResponse['data']['events'] = [],
): ExpedienteTimelinePageResponse => ({
  data: {
    events,
    metadata: {
      createdBy: { userId: null, name: null, role: null },
      lastEditedBy: { userId: null, name: null, role: null },
      lastActivityAt: null,
    },
  },
  meta: { page: 1, limit: 8, total: 0, totalPages: 0, truncated: false, hasMore: false, ...meta },
});

const loadDetail = jest.fn(async () => ({ phonePrimary: '3000000001' }) as ExpedienteRecord);

type Props = ComponentProps<typeof SeguimientoTab>;

function createProps(overrides: Partial<Props> = {}): Props {
  return {
    expedienteId: 'expediente-1',
    tenantScope: 'tenant-id:t1',
    contactSummary: { lastContact: null, nextContactAt: null },
    loadDetail,
    zone: { status: 'ready', timeZone: 'America/Bogota' },
    stageClosed: false,
    canManageExpediente: true,
    editing: null,
    editDisabled: false,
    onEdit: jest.fn(),
    onClose: jest.fn(),
    onDirtyChange: jest.fn(),
    notice: null,
    onDismissNotice: jest.fn(),
    onSaved: jest.fn(),
    ...overrides,
  };
}

/** La edición abierta vive en la ficha: aquí se simula ese dueño. */
function renderTab(overrides: Partial<Props> = {}) {
  let props = createProps(overrides);
  const view = render(<SeguimientoTab {...props} />);
  const update = (patch: Partial<Props>) => {
    props = { ...props, ...patch };
    view.rerender(<SeguimientoTab {...props} />);
  };
  (props.onEdit as jest.Mock).mockImplementation((editing) => update({ editing }));
  (props.onClose as jest.Mock).mockImplementation(() => update({ editing: null }));
  return { props, update };
}

const openContact = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Registrar primer contacto' }));
const choose = (group: string, option: string) =>
  fireEvent.click(
    within(screen.getByRole('radiogroup', { name: group })).getByRole('radio', { name: option }),
  );
const submit = (name = 'Guardar contacto') => fireEvent.click(screen.getByRole('button', { name }));

describe('SeguimientoTab', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearExpedienteDetailCache();
    mockContactAllowed = true;
    mockGetTimelinePage.mockResolvedValue(response());
    mockCreateContactAttempt.mockResolvedValue({ data: {} } as never);
    mockUpdateNextContact.mockResolvedValue({ data: { nextContactAt: null } });
  });

  it('abre con una sola lectura del historial, de 8 líneas', async () => {
    renderTab();
    await waitFor(() => expect(mockGetTimelinePage).toHaveBeenCalledTimes(1));
    expect(mockGetTimelinePage).toHaveBeenCalledWith('expediente-1', {
      page: 1,
      limit: 8,
      filter: 'all',
    });
  });

  it('envía filtro y página al servidor y vuelve a la página 1 al filtrar', async () => {
    mockGetTimelinePage.mockResolvedValue(response({ total: 20, totalPages: 3 }));
    renderTab();
    fireEvent.click(await screen.findByRole('button', { name: 'Página 2' }));
    await waitFor(() =>
      expect(mockGetTimelinePage).toHaveBeenLastCalledWith('expediente-1', {
        page: 2,
        limit: 8,
        filter: 'all',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Contactos' }));
    await waitFor(() =>
      expect(mockGetTimelinePage).toHaveBeenLastCalledWith('expediente-1', {
        page: 1,
        limit: 8,
        filter: 'contact',
      }),
    );
  });

  it('limita la navegación a los 500 eventos aunque la API reporte más páginas', async () => {
    mockGetTimelinePage.mockResolvedValue(response({ total: 500, totalPages: 140 }));
    renderTab();
    expect(await screen.findByText('Página 1 de 62')).toBeInTheDocument();
    expect(screen.getByText('Mostrando 1–8 de 496 eventos')).toBeInTheDocument();
  });

  it('sin más de una página no muestra el paginador', async () => {
    mockGetTimelinePage.mockResolvedValue(response({ total: 3, totalPages: 1 }));
    renderTab();
    await waitFor(() => expect(screen.queryByText('Cargando el historial…')).toBeNull());
    expect(screen.queryByRole('navigation', { name: 'Paginación del historial' })).toBeNull();
  });

  it('§5: al paginar el foco sigue en el paginador durante la carga y después', async () => {
    let resolve: (value: ExpedienteTimelinePageResponse) => void = () => undefined;
    mockGetTimelinePage.mockResolvedValueOnce(response({ total: 20, totalPages: 3 }));
    mockGetTimelinePage.mockImplementationOnce(
      () => new Promise<ExpedienteTimelinePageResponse>((done) => (resolve = done)),
    );
    renderTab();
    const second = await screen.findByRole('button', { name: 'Página 2' });
    second.focus();
    fireEvent.click(second);
    const nav = screen.getByRole('navigation', { name: 'Paginación del historial' });
    expect(nav).toHaveAttribute('aria-busy', 'true');
    expect(nav).toContainElement(document.activeElement as HTMLElement);

    await act(async () => resolve(response({ total: 20, totalPages: 3 })));
    expect(screen.getByRole('button', { name: 'Página 2' })).toHaveFocus();
  });

  it('§5: un cambio en la ficha vuelve a «Todo», página 1', async () => {
    mockGetTimelinePage.mockResolvedValue(response({ total: 20, totalPages: 3 }));
    const { update } = renderTab();
    await screen.findByRole('button', { name: 'Página 2' });
    fireEvent.click(screen.getByRole('button', { name: 'Contactos' }));
    // Hasta que llega la respuesta del filtro, el paginador está deshabilitado.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Página 2' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Página 2' }));
    await waitFor(() =>
      expect(mockGetTimelinePage).toHaveBeenLastCalledWith('expediente-1', {
        page: 2,
        limit: 8,
        filter: 'contact',
      }),
    );

    update({ timelineRevision: 1 });
    await waitFor(() =>
      expect(mockGetTimelinePage).toHaveBeenLastCalledWith('expediente-1', {
        page: 1,
        limit: 8,
        filter: 'all',
      }),
    );
    expect(screen.getByRole('button', { name: 'Todo' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('con datos bloqueados se lee el teléfono, sin enlaces ni acciones', async () => {
    renderTab({ readOnly: true });
    expect(await screen.findByText('3000000001')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Llamar|WhatsApp/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Registrar|Programar|Cambiar/ })).toBeNull();
  });

  it('descarta la carga anterior y relee la página 1 cuando cambia la revisión', async () => {
    const resolvers: Array<(value: ExpedienteTimelinePageResponse) => void> = [];
    mockGetTimelinePage.mockImplementation(
      () => new Promise<ExpedienteTimelinePageResponse>((resolve) => resolvers.push(resolve)),
    );
    const { update } = renderTab();
    await waitFor(() => expect(mockGetTimelinePage).toHaveBeenCalledTimes(1));
    update({ timelineRevision: 1 });
    await waitFor(() => expect(mockGetTimelinePage).toHaveBeenCalledTimes(2));

    const base = {
      kind: 'system' as const,
      occurredAt: '2026-08-24T12:00:00.000Z',
      reason: null,
      actor: { userId: null, name: null, role: null },
    };
    await act(async () => {
      resolvers[1]?.(
        response({ total: 1 }, [{ ...base, id: 'new', type: 'CREATED', sectionLabel: null }]),
      );
    });
    expect(await screen.findByText('Se creó la oportunidad')).toBeInTheDocument();
    await act(async () => {
      resolvers[0]?.(
        response({ total: 1 }, [
          { ...base, id: 'old', type: 'SECTION_UPDATED', sectionLabel: 'Contacto' },
        ]),
      );
    });
    expect(screen.queryByText('Contacto', { selector: 'b' })).toBeNull();
    expect(screen.getByText('Se creó la oportunidad')).toBeInTheDocument();
  });

  it('CA-04: sin canal ni resultado marca los campos y no llama a la API', async () => {
    renderTab();
    openContact();
    for (const radio of screen.getAllByRole('radio', { name: /Llamada|Exitoso/ })) {
      expect(radio).not.toBeChecked();
    }
    submit();
    expect(await screen.findByText('Elige por dónde contactaste.')).toBeInTheDocument();
    expect(screen.getByText('Elige qué pasó.')).toBeInTheDocument();
    expect(mockCreateContactAttempt).not.toHaveBeenCalled();
  });

  it('CA-05: «Reprogramado» no ofrece conservar ni quitar y sin fecha nueva no llama', async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    renderTab({ contactSummary: { lastContact: null, nextContactAt: future } });
    openContact();
    choose('¿Por dónde?', 'Llamada');
    choose('¿Qué pasó?', 'Reprogramado');
    expect(screen.queryByRole('radio', { name: /^Mantener/ })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Sin próximo contacto' })).toBeNull();
    submit();
    expect(await screen.findByText('Elige la nueva fecha.')).toBeInTheDocument();
    expect(mockCreateContactAttempt).not.toHaveBeenCalled();

    // Otro resultado: vuelven las opciones con lo que estaba elegido.
    choose('¿Qué pasó?', 'No contesta');
    expect(screen.getByRole('radio', { name: /^Mantener/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Sin próximo contacto' })).not.toBeChecked();
    expect(screen.queryByText('Elige la nueva fecha.')).toBeNull();
  });

  it('envía minutos solo con «Exitoso» por teléfono y la fecha elegida', async () => {
    const { props } = renderTab();
    openContact();
    choose('¿Por dónde?', 'Llamada');
    expect(screen.queryByLabelText('Minutos (opcional)')).toBeNull();
    choose('¿Qué pasó?', 'Exitoso');
    fireEvent.change(screen.getByLabelText('Minutos (opcional)'), { target: { value: '481' } });
    submit();
    expect(await screen.findByText('Escribe entre 1 y 480.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Minutos (opcional)'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('radio', { name: /^Mañana/ }));
    submit();

    await waitFor(() => expect(props.onSaved).toHaveBeenCalledTimes(1));
    expect(mockCreateContactAttempt).toHaveBeenCalledWith('expediente-1', {
      channel: 'TELEFONO',
      result: 'EXITOSO',
      durationMinutes: 12,
      nextContactAt: expect.stringMatching(/T14:00:00\.000Z$/),
    });
  });

  it('«Mantener» no envía el próximo contacto y «Sin próximo contacto» lo quita', async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    renderTab({ contactSummary: { lastContact: null, nextContactAt: future } });
    openContact();
    expect(screen.getByRole('radio', { name: /^Mantener/ })).toBeChecked();
    choose('¿Por dónde?', 'Correo');
    choose('¿Qué pasó?', 'No contesta');
    submit();
    await waitFor(() => expect(mockCreateContactAttempt).toHaveBeenCalledTimes(1));
    expect(mockCreateContactAttempt.mock.calls[0]![1]).toEqual({
      channel: 'EMAIL',
      result: 'NO_CONTESTA',
    });
  });

  it('CA-06: una fecha pasada dice «Atrasado» y al registrar propone quitarla', () => {
    renderTab({
      contactSummary: { lastContact: null, nextContactAt: '2020-01-01T15:00:00.000Z' },
    });
    expect(screen.getByText('Atrasado')).toBeInTheDocument();
    openContact();
    expect(screen.getByRole('radio', { name: 'Sin próximo contacto' })).toBeChecked();
  });

  it('CA-06: en una etapa cerrada no hay próximo contacto al leer ni al registrar', () => {
    renderTab({ stageClosed: true });
    expect(screen.queryByText('Próximo contacto')).toBeNull();
    openContact();
    expect(screen.queryByRole('radiogroup', { name: 'Próximo contacto' })).toBeNull();
  });

  it('cambia solo la fecha y muestra bajo el campo el rechazo de la API', async () => {
    mockUpdateNextContact.mockRejectedValueOnce(
      new ApiError(400, 'NEXT_CONTACT_IN_PAST', 'fecha pasada'),
    );
    const { props } = renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'Programar próximo contacto' }));
    expect(screen.queryByRole('radio', { name: 'Sin próximo contacto' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /^En 2 días/ }));
    submit('Guardar fecha');
    expect(await screen.findByText('Elige un momento futuro.')).toBeInTheDocument();
    submit('Guardar fecha');
    await waitFor(() => expect(props.onSaved).toHaveBeenCalledTimes(1));
    expect(mockCreateContactAttempt).not.toHaveBeenCalled();
  });

  it('un fallo al guardar queda dentro de la tarjeta con lo escrito', async () => {
    mockCreateContactAttempt.mockRejectedValueOnce(new Error('red'));
    const { props } = renderTab();
    openContact();
    choose('¿Por dónde?', 'SMS');
    choose('¿Qué pasó?', 'Ocupado');
    fireEvent.change(screen.getByLabelText('Notas (opcional)'), { target: { value: 'nota' } });
    submit();
    expect(await screen.findByText('No fue posible registrar el contacto.')).toBeInTheDocument();
    expect(screen.getByLabelText('Notas (opcional)')).toHaveValue('nota');
    expect(props.onSaved).not.toHaveBeenCalled();
  });

  it('conserva el éxito de la escritura si falla la relectura del historial', async () => {
    mockGetTimelinePage
      .mockResolvedValueOnce(response())
      .mockRejectedValueOnce(new Error('lectura'));
    const { props, update } = renderTab();
    openContact();
    choose('¿Por dónde?', 'WhatsApp');
    choose('¿Qué pasó?', 'Número inválido');
    submit();
    await waitFor(() => expect(props.onSaved).toHaveBeenCalled());
    const { message } = (props.onSaved as jest.Mock).mock.calls[0]![0] as { message: string };
    expect(message).toBe('Contacto registrado. Corrige el teléfono en Gestión.');
    update({ notice: message, timelineRevision: 1 });

    expect(await screen.findByText('No fue posible cargar el historial')).toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByText('No fue posible registrar el contacto.')).toBeNull();
  });

  it('ofrece Llamar y WhatsApp con dígitos validados y abre con el canal marcado', async () => {
    renderTab();
    const whatsapp = await screen.findByRole('link', { name: 'WhatsApp' });
    expect(whatsapp).toHaveAttribute('href', 'https://wa.me/573000000001');
    expect(whatsapp).toHaveAttribute('rel', 'noopener noreferrer');
    const call = screen.getByRole('link', { name: 'Llamar' });
    expect(call).toHaveAttribute('href', 'tel:+573000000001');
    call.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(call);
    expect(screen.getByRole('radio', { name: 'Llamada' })).toBeChecked();
  });

  it.each([
    ['restringido', false, async () => ({}) as ExpedienteRecord, 'Restringido por tu rol'],
    [
      'sin registrar',
      true,
      async () => ({ phonePrimary: null }) as ExpedienteRecord,
      'Sin registrar',
    ],
    [
      'sin poder consultarse',
      true,
      async () => Promise.reject(new Error('x')),
      'No se pudo consultar.',
    ],
  ])('teléfono %s: se dice, sin enlaces', async (_case, allowed, load, text) => {
    mockContactAllowed = allowed;
    renderTab({ loadDetail: load as Props['loadDetail'] });
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Llamar' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Registrar primer contacto' })).toBeInTheDocument();
  });

  it('CA-10: sin permiso no hay acciones; con datos bloqueados no hay contactos', () => {
    renderTab({ canManageExpediente: false, contactSummary: null });
    expect(screen.queryByRole('button', { name: /Registrar|Programar|Cambiar/ })).toBeNull();
    expect(screen.getAllByText('No disponible')).toHaveLength(2);
  });

  it('elimina eventos repetidos antes de pintarlos', () => {
    const event = {
      kind: 'system' as const,
      id: 'system-1',
      occurredAt: '2026-08-24T10:00:00.000Z',
      type: 'CREATED' as const,
      sectionLabel: null,
      reason: null,
      actor: { userId: null, name: null, role: null },
    };
    expect(dedupeTimelineEvents([event, event])).toHaveLength(1);
  });
});
