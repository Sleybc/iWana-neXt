import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DataSubjectRequestDetail, ErasurePreview } from '@iwana/shared';
import { ApiError, privacyApi } from '@/lib/api-client';
import { PrivacyRequestDetail } from './PrivacyRequestDetail';

const requestId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const candidateId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const requestDetail: DataSubjectRequestDetail = {
  request: {
    id: requestId,
    partyId: null,
    requesterKind: 'TITULAR',
    kind: 'RECLAMO',
    right: 'SUPRIMIR',
    purpose: null,
    status: 'EN_TRAMITE',
    receivedAt: '2026-10-15T15:00:00.000Z',
    completeAt: null,
    dueAt: '2026-10-30',
    impersonationComplaintDueAt: null,
    suspendedContractIds: [],
    extendedUntil: null,
    infoRequiredAt: null,
    desistAt: null,
    responseText: null,
    responseChannel: null,
    resolvedAt: null,
    resolvedBy: null,
    transferredTo: null,
    legalBasis: null,
    transferDueAt: '2026-10-19',
    transferredLate: null,
    erasedAt: null,
    erasureCategories: [],
    identityStatus: 'VERIFICADA',
    identityVerificationMethod: null,
    identityVerifiedAt: null,
    hasRequesterEvidence: false,
    requester: null,
  },
  events: [],
  tasks: [],
};

const eligiblePreview: ErasurePreview = {
  eligible: true,
  blockers: [],
  candidateExpedienteIds: [candidateId],
  counts: {
    IDENTIFICACION: 1,
    CONTACTO: 2,
    UBICACION: 0,
    FISCAL: 0,
    COMERCIAL: 1,
    EVIDENCIA_CONSENTIMIENTO: 0,
    CUENTA_USUARIO: 0,
    EVIDENCIA_DOCUMENTAL: 0,
    OPERACION_CAMPO: 0,
  },
  categories: ['IDENTIFICACION', 'CONTACTO', 'COMERCIAL'],
};

const getRequestMock = jest.spyOn(privacyApi, 'getRequest');
const getErasurePreviewMock = jest.spyOn(privacyApi, 'getErasurePreview');
const resolveRequestMock = jest.spyOn(privacyApi, 'resolveRequest');
const completeTaskMock = jest.spyOn(privacyApi, 'completeTask');

function renderDetail({ canViewSensitive = true, canManage = true } = {}) {
  return render(
    <PrivacyRequestDetail
      requestId={requestId}
      open
      onClose={jest.fn()}
      canManage={canManage}
      canViewSensitive={canViewSensitive}
      onChanged={jest.fn()}
    />,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  getRequestMock.mockResolvedValue(requestDetail);
  getErasurePreviewMock.mockResolvedValue(eligiblePreview);
  resolveRequestMock.mockResolvedValue(undefined);
  completeTaskMock.mockResolvedValue(undefined);
});

describe('PrivacyRequestDetail · tareas de suplantación', () => {
  it('muestra los cuatro tipos de tarea y marca como tardía solo la comunicación posterior al vencimiento', async () => {
    getRequestMock.mockResolvedValueOnce({
      ...requestDetail,
      request: { ...requestDetail.request, right: 'CONOCER', status: 'EN_TRAMITE' },
      tasks: [
        {
          id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          kind: 'SUSPENDER_COBRO_EXTERNO',
          dueAt: '2026-10-15',
          doneAt: null,
          doneBy: null,
          note: null,
        },
        {
          id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          kind: 'ENTREGAR_COPIA_DOCUMENTOS',
          dueAt: '2026-10-30',
          doneAt: null,
          doneBy: null,
          note: null,
        },
        {
          id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
          kind: 'FORMULAR_DENUNCIA_OPERADOR',
          dueAt: '2026-11-12',
          doneAt: null,
          doneBy: null,
          note: null,
        },
        {
          id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          kind: 'COMUNICAR_PLAZO_DENUNCIA',
          dueAt: '2026-10-15',
          doneAt: '2026-10-16T15:00:00.000Z',
          doneBy: candidateId,
          note: 'Correo, 2026-10-16',
        },
        {
          id: '11111111-1111-4111-8111-111111111111',
          kind: 'COMUNICAR_PLAZO_DENUNCIA',
          dueAt: '2026-10-15',
          doneAt: '2026-10-15T15:00:00.000Z',
          doneBy: candidateId,
          note: 'Correo, 2026-10-15',
        },
      ],
    });

    renderDetail();

    expect(
      await screen.findByText('Suspender el cobro en el sistema de facturación de la empresa'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Entregar copia de los documentos de aprobación')).toHaveLength(1);
    expect(screen.getByText('Formular la denuncia penal de la empresa')).toBeInTheDocument();
    expect(screen.getAllByText('Comunicar al titular el plazo para denunciar')).toHaveLength(2);
    expect(screen.getByText('Comunicación tardía')).toBeInTheDocument();
  });

  it('no marca como tardía una comunicación hecha en la noche del día límite', async () => {
    getRequestMock.mockResolvedValueOnce({
      ...requestDetail,
      request: { ...requestDetail.request, right: 'CONOCER', status: 'EN_TRAMITE' },
      tasks: [
        {
          id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          kind: 'COMUNICAR_PLAZO_DENUNCIA',
          dueAt: '2026-10-15',
          // 15 de octubre a las 9 p. m. en Colombia.
          doneAt: '2026-10-16T02:00:00.000Z',
          doneBy: candidateId,
          note: null,
        },
      ],
    });
    renderDetail();
    expect(
      await screen.findByText('Comunicar al titular el plazo para denunciar'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Comunicación tardía')).not.toBeInTheDocument();
  });

  it.each([
    ['FORMULAR_DENUNCIA_OPERADOR', 'Número de radicado o noticia criminal'],
    ['COMUNICAR_PLAZO_DENUNCIA', 'Canal y fecha de la comunicación'],
  ] as const)('muestra la ayuda de nota para %s y guarda la nota', async (kind, helpText) => {
    const user = userEvent.setup();
    const taskId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    getRequestMock.mockResolvedValue({
      ...requestDetail,
      request: { ...requestDetail.request, right: 'CONOCER', status: 'EN_TRAMITE' },
      tasks: [
        {
          id: taskId,
          kind,
          dueAt: '2026-10-15',
          doneAt: null,
          doneBy: null,
          note: null,
        },
      ],
    });
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Marcar como completada' }));

    expect(await screen.findByRole('dialog', { name: 'Completar tarea' })).toBeVisible();
    expect(screen.getByText(helpText)).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Nota de cierre' }), 'Radicado 123');
    await user.click(screen.getByRole('button', { name: 'Completar tarea' }));

    await waitFor(() =>
      expect(completeTaskMock).toHaveBeenCalledWith(requestId, taskId, 'Radicado 123'),
    );
  });
});

describe('PrivacyRequestDetail · historial', () => {
  it('lista las actuaciones en el orden que entrega la API (ascendente), con el rótulo original', async () => {
    getRequestMock.mockResolvedValueOnce({
      ...requestDetail,
      events: [
        {
          id: '60000000-0000-4000-8000-000000000001',
          fromStatus: null,
          toStatus: 'RADICADA',
          reason: 'RADICACION',
          occurredAt: '2026-10-14T17:00:00.000Z',
        },
        {
          id: '60000000-0000-4000-8000-000000000002',
          fromStatus: 'RADICADA',
          toStatus: 'EN_TRAMITE',
          reason: 'INICIO_TRAMITE',
          occurredAt: '2026-10-15T17:00:00.000Z',
        },
      ],
    } as never);
    renderDetail();

    const timeline = await screen.findByRole('list', { name: 'Historial de actuaciones' });
    const items = within(timeline).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Recibida');
    expect(items[1]).toHaveTextContent('En trámite');
    // Registro regulatorio: ningún evento lleva la marca «actual» (pastilla rellena `bg-iwana-primary`).
    for (const item of items) {
      expect(item.querySelector('span[aria-hidden="true"]')).not.toHaveClass('bg-iwana-primary');
    }
  });
});

describe('PrivacyRequestDetail · supresión', () => {
  it('muestra el conteo por categoría y habilita la confirmación solo al aceptar la irreversibilidad', async () => {
    const user = userEvent.setup();
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Resolver' }));

    expect(await screen.findByRole('dialog', { name: 'Revisar supresión de datos' })).toBeVisible();
    expect(getErasurePreviewMock).toHaveBeenCalledWith(requestId);
    expect(screen.getByText('Expedientes encontrados:')).toBeInTheDocument();
    expect(screen.getByText('Identificación')).toBeInTheDocument();
    expect(screen.getByText('Contacto')).toBeInTheDocument();

    const submit = screen.getByRole('button', { name: 'Resolver y anonimizar' });
    expect(submit).toBeDisabled();

    await user.click(
      screen.getByRole('checkbox', {
        name: /entiendo que los datos personales se anonimizarán de forma irreversible/i,
      }),
    );
    expect(submit).toBeEnabled();

    await user.click(submit);
    await waitFor(() =>
      expect(resolveRequestMock).toHaveBeenCalledWith(
        requestId,
        expect.objectContaining({
          responseChannel: 'EMAIL',
          erasure: { confirm: true, expedienteIds: [candidateId] },
        }),
      ),
    );
  });

  it('mantiene deshabilitada la resolución cuando hay bloqueos y muestra sus rótulos en español', async () => {
    const user = userEvent.setup();
    getErasurePreviewMock.mockResolvedValueOnce({
      ...eligiblePreview,
      eligible: false,
      blockers: [
        'UNRECONCILED_TITULAR',
        'ACTIVE_USER_ACCOUNT',
        'TOO_MANY_CANDIDATES',
        'SUPPLIER_PROFILE_LINKED',
      ],
    });
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Resolver' }));

    expect(
      await screen.findByText('No fue posible conciliar los datos con una única persona titular.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('La persona titular tiene una cuenta de usuario activa.'),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Hay demasiados expedientes para resolver desde la pantalla. Usa el procedimiento de emergencia del Oficial de protección de datos',
      ),
    ).toBeVisible();
    expect(
      screen.getByText('La persona titular también es proveedor; requiere resolución manual.'),
    ).toBeVisible();
    expect(screen.queryByText('SUPPLIER_PROFILE_LINKED')).not.toBeInTheDocument();
    expect(screen.queryByText('ACTIVE_USER_ACCOUNT')).not.toBeInTheDocument();
    expect(screen.queryByText('TOO_MANY_CANDIDATES')).not.toBeInTheDocument();

    await user.click(
      screen.getByRole('checkbox', {
        name: /entiendo que los datos personales se anonimizarán de forma irreversible/i,
      }),
    );
    expect(screen.getByRole('button', { name: 'Resolver y anonimizar' })).toBeDisabled();
    expect(resolveRequestMock).not.toHaveBeenCalled();
  });

  it('recarga la vista previa y exige una nueva confirmación si cambian los expedientes', async () => {
    const user = userEvent.setup();
    getErasurePreviewMock
      .mockResolvedValueOnce(eligiblePreview)
      .mockResolvedValueOnce({ ...eligiblePreview, candidateExpedienteIds: [] });
    resolveRequestMock.mockRejectedValueOnce(
      new ApiError(409, 'PRIVACY_ERASURE_CANDIDATES_CHANGED', 'El alcance cambió.'),
    );
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Resolver' }));
    await screen.findByText('Conteo por categoría');
    await user.click(
      screen.getByRole('checkbox', {
        name: /entiendo que los datos personales se anonimizarán de forma irreversible/i,
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Resolver y anonimizar' }));

    await waitFor(() => expect(getErasurePreviewMock).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByText(
        'El alcance cambió mientras revisabas la solicitud. Revisa el resumen actualizado antes de confirmar.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', {
        name: /entiendo que los datos personales se anonimizarán de forma irreversible/i,
      }),
    ).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Resolver y anonimizar' })).toBeDisabled();
  });

  it('traduce el plazo, el traslado extemporáneo y las categorías de una supresión ejecutada', async () => {
    getRequestMock.mockResolvedValueOnce({
      ...requestDetail,
      request: {
        ...requestDetail.request,
        status: 'RESUELTA',
        erasedAt: '2026-10-16T12:00:00.000Z',
        erasureCategories: ['IDENTIFICACION', 'OPERACION_CAMPO'],
        transferredLate: true,
      },
    });
    renderDetail();

    expect(await screen.findByText('Plazo de traslado')).toBeInTheDocument();
    expect(screen.getByText('Traslado extemporáneo')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Supresión ejecutada' })).toBeInTheDocument();
    expect(screen.getByText('Identificación')).toBeInTheDocument();
    expect(screen.getByText('Operación y soporte')).toBeInTheDocument();
    expect(screen.queryByText('IDENTIFICACION')).not.toBeInTheDocument();
  });

  describe('lectura sensible', () => {
    const withRequester = {
      ...requestDetail,
      request: {
        ...requestDetail.request,
        hasRequesterEvidence: true,
        requester: {
          name: 'Persona de prueba',
          documentType: 'CC' as const,
          document: '0000000000',
          contact: 'prueba@example.test',
        },
      },
    } as DataSubjectRequestDetail;

    it('con la clave muestra la identidad de quien solicita y ofrece ver la evidencia', async () => {
      getRequestMock.mockResolvedValueOnce(withRequester);
      renderDetail();
      expect(await screen.findByText('Persona de prueba')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Ver evidencia' })).toBeInTheDocument();
      expect(
        screen.queryByText('Tu usuario no puede ver los datos de quien solicita.'),
      ).not.toBeInTheDocument();
    });

    it('sin la clave explica la falta de acceso y no ofrece evidencia ni vista previa de supresión', async () => {
      getRequestMock.mockResolvedValueOnce(withRequester);
      const user = userEvent.setup();
      renderDetail({ canViewSensitive: false });
      expect(
        await screen.findByText('Tu usuario no puede ver los datos de quien solicita.'),
      ).toBeInTheDocument();
      expect(screen.getByText('Evidencia adjunta')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Ver evidencia' })).not.toBeInTheDocument();
      const resolve = screen.getByRole('button', { name: 'Resolver' });
      expect(resolve).toBeDisabled();
      expect(resolve).toHaveAccessibleDescription(/debe poder ver los datos de quien solicita/);
      await user.click(resolve);
      expect(getErasurePreviewMock).not.toHaveBeenCalled();
    });

    it('sin la clave, una solicitud que no es de supresión se sigue pudiendo responder', async () => {
      getRequestMock.mockResolvedValueOnce({
        ...requestDetail,
        request: { ...requestDetail.request, right: 'CONOCER' },
      });
      renderDetail({ canViewSensitive: false });
      expect(await screen.findByRole('button', { name: 'Responder y cerrar' })).toBeEnabled();
    });

    it('lector sin gestión: ve la identidad de quien solicita y no tiene acciones de gestión', async () => {
      getRequestMock.mockResolvedValueOnce(withRequester);
      renderDetail({ canManage: false, canViewSensitive: true });
      expect(await screen.findByText('Persona de prueba')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Ver evidencia' })).toBeInTheDocument();
      expect(screen.queryByLabelText('Acciones disponibles')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Resolver' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Responder y cerrar' })).not.toBeInTheDocument();
    });
  });
});

describe('PrivacyRequestDetail · capas (§3.16)', () => {
  const taskId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const pendingTask = {
    id: taskId,
    kind: 'FORMULAR_DENUNCIA_OPERADOR' as const,
    dueAt: '2026-10-15',
    doneAt: null,
    doneBy: null,
    note: null,
  };
  const withTask = {
    ...requestDetail,
    request: { ...requestDetail.request, right: 'CONOCER' as const },
    tasks: [pendingTask],
  };

  // El velo de la capa más alta es el último montado (el peek va primero y el diálogo después).
  const pressTopVeil = () => {
    const veils = document.querySelectorAll<HTMLElement>('[data-portal-veil]');
    act(() => {
      veils[veils.length - 1]?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
  };

  it('el panel se cierra con la × «Cerrar Detalle de solicitud»', async () => {
    const onClose = jest.fn();
    const user = userEvent.setup();
    render(
      <PrivacyRequestDetail
        requestId={requestId}
        open
        onClose={onClose}
        canManage
        canViewSensitive
        onChanged={jest.fn()}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Cerrar Detalle de solicitud' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('en «Completar tarea» el velo cierra sin cambios y no cierra con la nota tocada', async () => {
    getRequestMock.mockResolvedValue(withTask);
    const user = userEvent.setup();
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Marcar como completada' }));
    await screen.findByRole('dialog', { name: 'Completar tarea' });
    pressTopVeil();
    expect(screen.queryByRole('dialog', { name: 'Completar tarea' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Marcar como completada' }));
    await user.type(await screen.findByRole('textbox', { name: 'Nota de cierre' }), 'Radicado 1');
    pressTopVeil();
    expect(screen.getByRole('dialog', { name: 'Completar tarea' })).toBeInTheDocument();
  });

  it('al cancelar «Completar tarea» el foco vuelve al botón que la abrió', async () => {
    getRequestMock.mockResolvedValue(withTask);
    const user = userEvent.setup();
    renderDetail();

    const opener = await screen.findByRole('button', { name: 'Marcar como completada' });
    await user.click(opener);
    await user.click(await screen.findByRole('button', { name: 'Cancelar' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Marcar como completada' })).toHaveFocus(),
    );
  });

  it('si la tarea ya no tiene botón tras completarla, el foco va al título de la identidad', async () => {
    getRequestMock.mockResolvedValueOnce(withTask).mockResolvedValue({
      ...withTask,
      tasks: [{ ...pendingTask, doneAt: '2026-10-16T15:00:00.000Z' }],
    });
    const user = userEvent.setup();
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Marcar como completada' }));
    await user.type(await screen.findByRole('textbox', { name: 'Nota de cierre' }), 'Radicado 1');
    await user.click(screen.getByRole('button', { name: 'Completar tarea' }));

    await waitFor(() => expect(completeTaskMock).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Identidad de quien solicita' })).toHaveFocus(),
    );
  });

  it('en la supresión el velo no cierra el diálogo con la casilla marcada', async () => {
    const user = userEvent.setup();
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Resolver' }));
    await user.click(
      await screen.findByRole('checkbox', { name: /entiendo que los datos personales/i }),
    );
    pressTopVeil();
    expect(screen.getByRole('dialog', { name: 'Revisar supresión de datos' })).toBeInTheDocument();
  });
});

describe('PrivacyRequestDetail · CA-UX-PRIV-42, campos y casillas de 44 px (lg)', () => {
  const pendingDetail: DataSubjectRequestDetail = {
    ...requestDetail,
    request: {
      ...requestDetail.request,
      right: 'ACTUALIZAR',
      status: 'RADICADA',
      identityStatus: 'PENDIENTE',
    },
  };

  it('los formularios de acción miden h-11 en selectores y campos', async () => {
    const user = userEvent.setup();
    getRequestMock.mockResolvedValue(pendingDetail);
    renderDetail();

    // Verificación: método.
    await user.click(await screen.findByRole('button', { name: 'Verificar identidad' }));
    expect(await screen.findByRole('combobox', { name: 'Método de verificación' })).toHaveClass(
      'h-11',
    );

    // Traslado: destinatario.
    await user.click(screen.getByRole('button', { name: 'Trasladar' }));
    expect(
      await screen.findByRole('textbox', { name: /Entidad o persona destinataria/ }),
    ).toHaveClass('h-11');

    // Rechazo: motivo.
    await user.click(screen.getByRole('button', { name: 'Indicar que no procede' }));
    expect(
      await screen.findByRole('combobox', { name: /Motivo por el que no procede/ }),
    ).toHaveClass('h-11');
  });

  it('responder: el canal de respuesta y el dato corregido miden h-11', async () => {
    const user = userEvent.setup();
    getRequestMock.mockResolvedValue({
      ...pendingDetail,
      request: { ...pendingDetail.request, status: 'EN_TRAMITE', identityStatus: 'VERIFICADA' },
    });
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Responder y cerrar' }));
    const region = await screen.findByRole('region', { name: 'Datos del cambio' });
    const channel = within(region).getAllByRole('combobox');
    expect(channel.length).toBeGreaterThanOrEqual(1);
    channel.forEach((select) => expect(select).toHaveClass('h-11'));
    const fields = within(region)
      .getAllByRole('textbox')
      .filter((el) => el.tagName === 'INPUT');
    expect(fields.length).toBeGreaterThanOrEqual(1);
    fields.forEach((input) => expect(input).toHaveClass('h-11'));
  });

  it('la casilla de supresión tiene zona size-11 con la casilla visible de 20 px', async () => {
    const user = userEvent.setup();
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Resolver' }));
    const box = await screen.findByRole('checkbox', {
      name: /entiendo que los datos personales se anonimizarán de forma irreversible/i,
    });
    expect(box.parentElement).toHaveClass('size-11');
    expect(box).toHaveClass('size-5');
  });

  it('«Nota de cierre» de la tarea mide h-11', async () => {
    const user = userEvent.setup();
    getRequestMock.mockResolvedValue({
      ...requestDetail,
      request: { ...requestDetail.request, right: 'CONOCER', status: 'EN_TRAMITE' },
      tasks: [
        {
          id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          kind: 'FORMULAR_DENUNCIA_OPERADOR',
          dueAt: '2026-10-15',
          doneAt: null,
          doneBy: null,
          note: null,
        },
      ],
    });
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Marcar como completada' }));
    expect(await screen.findByRole('textbox', { name: 'Nota de cierre' })).toHaveClass('h-11');
  });
});
