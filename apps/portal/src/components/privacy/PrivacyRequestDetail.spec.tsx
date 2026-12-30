import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DataSubjectRequestDetail, DocumentTypeParty, ErasurePreview } from '@iwana/shared';
import { ApiError, privacyApi } from '@/lib/api-client';
import { PrivacyRequestDetail } from './PrivacyRequestDetail';

const requestId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const candidateId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const assignedPartyId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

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
  additionalPartyIds: [],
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
const assignTitularMock = jest.spyOn(privacyApi, 'assignTitular');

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
  assignTitularMock.mockImplementation(async () => {
    const assigned = {
      ...requestDetail,
      request: { ...requestDetail.request, partyId: assignedPartyId },
    };
    getRequestMock.mockResolvedValue(assigned);
    return assigned;
  });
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
          erasure: { confirm: true, expedienteIds: [candidateId], additionalPartyIds: [] },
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

  it('sin ficha asignada muestra el bloqueo y no deja confirmar', async () => {
    const user = userEvent.setup();
    getErasurePreviewMock.mockResolvedValue({
      ...eligiblePreview,
      eligible: false,
      blockers: ['TITULAR_NOT_ASSIGNED'],
    });
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Resolver' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revisar supresión de datos' });
    expect(await within(dialog).findByText('Falta asignar la ficha del titular.')).toBeVisible();
    await user.click(within(dialog).getByRole('checkbox'));
    expect(within(dialog).getByRole('button', { name: 'Resolver y anonimizar' })).toBeDisabled();
  });

  const titularRequired = () =>
    new ApiError(
      409,
      'PRIVACY_REQUEST_TITULAR_REQUIRED',
      'Asigna la ficha del titular antes de resolver la solicitud.',
    );

  it('al suprimir, el rechazo por falta de ficha se ve dentro del diálogo', async () => {
    const user = userEvent.setup();
    resolveRequestMock.mockRejectedValueOnce(titularRequired());
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Resolver' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revisar supresión de datos' });
    await user.click(await within(dialog).findByRole('checkbox'));
    await user.click(within(dialog).getByRole('button', { name: 'Resolver y anonimizar' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Asigna la ficha del titular antes de resolver la solicitud.',
    );
  });

  it('al revocar, el rechazo por falta de ficha se ve en el detalle', async () => {
    const user = userEvent.setup();
    getRequestMock.mockResolvedValue({
      ...requestDetail,
      request: { ...requestDetail.request, right: 'REVOCAR' },
    });
    resolveRequestMock.mockRejectedValueOnce(titularRequired());
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Responder y cerrar' }));
    const form = screen.getByRole('region', { name: 'Datos del cambio' });
    await user.click(within(form).getByRole('button', { name: 'Insertar plantilla' }));
    await user.click(within(form).getByRole('button', { name: 'Confirmar' }));
    expect(
      await screen.findByText('Asigna la ficha del titular antes de resolver la solicitud.'),
    ).toBeVisible();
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

  describe('quién presenta la solicitud', () => {
    const notice = /se anonimizan los datos de la persona titular/i;

    async function openErasureDialog() {
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Resolver' }));
      return screen.findByRole('dialog', { name: 'Revisar supresión de datos' });
    }

    it('titular: el detalle lo dice y el diálogo de supresión no agrega aviso', async () => {
      renderDetail();
      const summary = await screen.findByRole('region', { name: 'Resumen de la solicitud' });
      expect(within(summary).getByText('Titular de los datos')).toBeInTheDocument();

      const dialog = await openErasureDialog();
      expect(await within(dialog).findByText('Expedientes encontrados:')).toBeInTheDocument();
      expect(within(dialog).queryByText(notice)).not.toBeInTheDocument();
    });

    it('apoderado: el detalle lo dice y el diálogo aclara de quién son los datos', async () => {
      getRequestMock.mockResolvedValue({
        ...requestDetail,
        request: { ...requestDetail.request, requesterKind: 'APODERADO' },
      });
      renderDetail();
      const summary = await screen.findByRole('region', { name: 'Resumen de la solicitud' });
      expect(within(summary).getByText('Apoderado')).toBeInTheDocument();

      const dialog = await openErasureDialog();
      expect(await within(dialog).findByText(notice)).toHaveTextContent(
        'La solicitud la presenta el apoderado. Se anonimizan los datos de la persona titular, no los de quien la presenta.',
      );
    });

    it('sin la clave de datos sensibles también muestra quién la presenta', async () => {
      getRequestMock.mockResolvedValue({
        ...requestDetail,
        request: { ...requestDetail.request, requesterKind: 'CAUSAHABIENTE' },
      });
      renderDetail({ canViewSensitive: false });
      const summary = await screen.findByRole('region', { name: 'Resumen de la solicitud' });
      expect(within(summary).getByText('Causahabiente')).toBeInTheDocument();
    });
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

    it.each([
      [true, true],
      [false, false],
    ])(
      'datos de quien solicita eliminados (puede verlos: %s)',
      async (canViewSensitive, showsErased) => {
        getRequestMock.mockResolvedValueOnce({
          ...requestDetail,
          request: {
            ...requestDetail.request,
            status: 'RESUELTA',
            partyId: null,
            responseText: null,
            responseChannel: null,
            suspendedContractIds: [],
            hasRequesterEvidence: false,
            requester: null,
          },
        });
        renderDetail({ canViewSensitive });

        const identity = await screen.findByRole('region', {
          name: 'Identidad de quien solicita',
        });
        expect(
          Boolean(
            within(identity).queryByText('Los datos personales de esta solicitud se eliminaron.'),
          ),
        ).toBe(showsErased);
        expect(
          Boolean(
            within(identity).queryByText('Tu usuario no puede ver los datos de quien solicita.'),
          ),
        ).toBe(!showsErased);
        expect(within(identity).queryByText('Nombre')).not.toBeInTheDocument();
        expect(screen.queryByText('Respuesta registrada')).not.toBeInTheDocument();
      },
    );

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

describe('PrivacyRequestDetail · ficha del titular', () => {
  const bannerText = 'Falta la ficha del titular';
  const documentNumber = '900123';

  function withRequest(changes: Partial<DataSubjectRequestDetail['request']>) {
    return { ...requestDetail, request: { ...requestDetail.request, ...changes } };
  }

  async function openDialog(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Asignar titular' }));
    return screen.findByRole('dialog', { name: 'Asignar titular' });
  }

  async function fill(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
    await user.type(within(dialog).getByLabelText('Número de documento'), documentNumber);
    await user.click(
      within(dialog).getByRole('checkbox', { name: /Confirmo que esta es la persona titular/ }),
    );
  }

  const confirmButton = (dialog: HTMLElement) =>
    within(dialog).getByRole('button', { name: 'Asignar titular' });

  it.each(['RADICADA', 'INCOMPLETA', 'EN_TRAMITE', 'PRORROGADA'] as const)(
    'en %s y sin ficha avisa y ofrece asignarla',
    async (status) => {
      getRequestMock.mockResolvedValue(withRequest({ status }));
      renderDetail();
      expect(await screen.findByText(bannerText)).toBeInTheDocument();
      expect(
        screen.getByText('Asígnala para poder resolver o rechazar una supresión o una revocación.'),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Asignar titular' })).toBeEnabled();
    },
  );

  it.each([
    ['desistida', { status: 'DESISTIDA' as const }],
    ['resuelta', { status: 'RESUELTA' as const }],
    ['no procedente', { status: 'NO_PROCEDENTE' as const }],
    ['trasladada', { status: 'TRASLADADA' as const }],
    ['con ficha', { partyId: assignedPartyId }],
  ])('solicitud %s: no avisa', async (_name, changes) => {
    getRequestMock.mockResolvedValue(withRequest(changes));
    renderDetail();
    await screen.findByRole('region', { name: 'Resumen de la solicitud' });
    expect(screen.queryByText(bannerText)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Asignar titular' })).not.toBeInTheDocument();
  });

  it('sin permiso de gestión avisa sin botón', async () => {
    renderDetail({ canManage: false });
    expect(await screen.findByText(bannerText)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Asignar titular' })).not.toBeInTheDocument();
  });

  it.each([
    ['TITULAR' as const, 'Debe ser el mismo documento de la solicitud.'],
    [
      'APODERADO' as const,
      'Escribe el documento de la persona titular, no el de quien presenta la solicitud.',
    ],
  ])('la ayuda del documento depende de quién presenta: %s', async (requesterKind, help) => {
    getRequestMock.mockResolvedValue(withRequest({ requesterKind }));
    const user = userEvent.setup();
    renderDetail();
    const dialog = await openDialog(user);
    expect(within(dialog).getByLabelText('Número de documento')).toHaveAccessibleDescription(help);
  });

  it('exige documento y casilla antes de confirmar', async () => {
    const user = userEvent.setup();
    renderDetail();
    const dialog = await openDialog(user);
    const checkbox = within(dialog).getByRole('checkbox', {
      name: 'Confirmo que esta es la persona titular. No se podrá cambiar después.',
    });
    expect(confirmButton(dialog)).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Número de documento'), '   ');
    await user.click(checkbox);
    expect(confirmButton(dialog)).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Número de documento'), documentNumber);
    expect(confirmButton(dialog)).toBeEnabled();
    await user.click(checkbox);
    expect(confirmButton(dialog)).toBeDisabled();
    expect(assignTitularMock).not.toHaveBeenCalled();
  });

  it('envía tipo y número, cierra, recarga el detalle y refresca la bandeja', async () => {
    const onChanged = jest.fn();
    const user = userEvent.setup();
    render(
      <PrivacyRequestDetail
        requestId={requestId}
        open
        onClose={jest.fn()}
        canManage
        canViewSensitive
        onChanged={onChanged}
      />,
    );
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole('combobox', { name: 'Tipo de documento' }));
    await user.click(await screen.findByRole('option', { name: 'Cédula de extranjería' }));
    await fill(user, dialog);
    await user.click(confirmButton(dialog));

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Asignar titular' })).toBeNull(),
    );
    expect(assignTitularMock).toHaveBeenCalledWith(requestId, {
      documentType: 'CE',
      documentNumber,
    });
    await waitFor(() => expect(screen.queryByText(bannerText)).not.toBeInTheDocument());
    expect(await screen.findByText('La ficha del titular quedó asignada.')).toBeInTheDocument();
    expect(getRequestMock).toHaveBeenCalledTimes(2);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('tras asignar vuelve a pedir el detalle y conserva los datos de quien presenta', async () => {
    const requester = {
      name: 'Persona de prueba',
      documentType: 'CC' as DocumentTypeParty,
      document: '0000000000',
      contact: 'prueba@example.test',
    };
    getRequestMock.mockResolvedValue(withRequest({ requester }));
    // La respuesta de la asignación no trae `requester`; solo la lectura del detalle.
    assignTitularMock.mockImplementation(async () => {
      getRequestMock.mockResolvedValue(withRequest({ requester, partyId: assignedPartyId }));
      return withRequest({ partyId: assignedPartyId });
    });
    const user = userEvent.setup();
    renderDetail();
    const dialog = await openDialog(user);
    await fill(user, dialog);
    await user.click(confirmButton(dialog));

    await waitFor(() => expect(screen.queryByText(bannerText)).not.toBeInTheDocument());
    expect(getRequestMock).toHaveBeenCalledTimes(2);
    expect(await screen.findByText(requester.name)).toBeInTheDocument();
    expect(screen.getByText(requester.contact)).toBeInTheDocument();
  });

  it('si la presenta un tercero exige repetir el número y que coincida', async () => {
    getRequestMock.mockResolvedValue(withRequest({ requesterKind: 'APODERADO' }));
    const user = userEvent.setup();
    renderDetail();
    let dialog = await openDialog(user);
    await user.type(within(dialog).getByLabelText('Número de documento'), documentNumber);
    await user.click(
      within(dialog).getByRole('checkbox', {
        name: 'Confirmo que esta es la persona titular que figura en los documentos presentados. No se podrá cambiar después.',
      }),
    );
    const repeat = within(dialog).getByLabelText('Repite el número de documento');
    expect(confirmButton(dialog)).toBeDisabled();
    expect(within(dialog).queryByText('Los números no coinciden.')).not.toBeInTheDocument();

    await user.type(repeat, '900132');
    expect(confirmButton(dialog)).toBeDisabled();
    expect(repeat).toHaveAccessibleDescription('Los números no coinciden.');

    await user.clear(repeat);
    await user.type(repeat, `  ${documentNumber} `);
    expect(within(dialog).queryByText('Los números no coinciden.')).not.toBeInTheDocument();
    expect(confirmButton(dialog)).toBeEnabled();

    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    dialog = await openDialog(user);
    expect(within(dialog).getByLabelText('Repite el número de documento')).toHaveValue('');
  });

  it('si la presenta el titular no pide repetir el número', async () => {
    const user = userEvent.setup();
    renderDetail();
    const dialog = await openDialog(user);
    expect(
      within(dialog).queryByLabelText('Repite el número de documento'),
    ).not.toBeInTheDocument();
  });

  it('mientras envía deshabilita el botón y no permite un segundo envío', async () => {
    assignTitularMock.mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    renderDetail();
    const dialog = await openDialog(user);
    await fill(user, dialog);
    await user.click(confirmButton(dialog));
    const busyButton = within(dialog).getByRole('button', { name: 'Asignando…' });
    expect(busyButton).toBeDisabled();
    await user.click(busyButton);
    expect(assignTitularMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [404, 'PRIVACY_REQUEST_TITULAR_NOT_FOUND', 1],
    [409, 'PRIVACY_REQUEST_TITULAR_MISMATCH', 1],
    [409, 'PRIVACY_REQUEST_TITULAR_ALREADY_ASSIGNED', 2],
    [409, 'PRIVACY_REQUEST_INVALID_TRANSITION', 2],
    [400, 'BAD_REQUEST', 1],
  ])('%s %s: muestra el mensaje y conserva lo escrito', async (status, code, loads) => {
    assignTitularMock.mockRejectedValue(new ApiError(status, code, `Mensaje de ${code}`));
    const user = userEvent.setup();
    renderDetail();
    const dialog = await openDialog(user);
    await fill(user, dialog);
    await user.click(confirmButton(dialog));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(`Mensaje de ${code}`);
    expect(within(dialog).getByLabelText('Número de documento')).toHaveValue(documentNumber);
    expect(within(dialog).getByRole('checkbox')).toBeChecked();
    await waitFor(() => expect(getRequestMock).toHaveBeenCalledTimes(loads));
  });

  it('un fallo sin respuesta de la API usa un mensaje genérico', async () => {
    assignTitularMock.mockRejectedValue(new Error('network'));
    const user = userEvent.setup();
    renderDetail();
    const dialog = await openDialog(user);
    await fill(user, dialog);
    await user.click(confirmButton(dialog));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'No fue posible asignar el titular. Inténtalo de nuevo.',
    );
  });

  it('al cancelar borra el documento, la casilla y el error', async () => {
    assignTitularMock.mockRejectedValue(new ApiError(404, 'X', 'Mensaje'));
    const user = userEvent.setup();
    renderDetail();
    let dialog = await openDialog(user);
    await fill(user, dialog);
    await user.click(confirmButton(dialog));
    await within(dialog).findByRole('alert');
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    dialog = await openDialog(user);
    expect(within(dialog).getByLabelText('Número de documento')).toHaveValue('');
    expect(within(dialog).getByRole('checkbox')).not.toBeChecked();
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('tras asignar, la supresión vuelve a pedir la vista previa', async () => {
    getErasurePreviewMock
      .mockResolvedValueOnce({ ...eligiblePreview, candidateExpedienteIds: [] })
      .mockResolvedValueOnce(eligiblePreview);
    const user = userEvent.setup();
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Resolver' }));
    const first = await screen.findByRole('dialog', { name: 'Revisar supresión de datos' });
    await user.click(await within(first).findByRole('button', { name: 'Cancelar' }));

    const dialog = await openDialog(user);
    await fill(user, dialog);
    await user.click(confirmButton(dialog));
    await waitFor(() => expect(screen.queryByText(bannerText)).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Resolver' }));
    const second = await screen.findByRole('dialog', { name: 'Revisar supresión de datos' });
    expect(await within(second).findByText('1', { selector: 'span' })).toBeInTheDocument();
    expect(getErasurePreviewMock).toHaveBeenCalledTimes(2);
  });
});

describe('PrivacyRequestDetail · otro tipo de documento', () => {
  const blockerText =
    'Hay datos que pueden ser de esta persona, pero su documento no basta para confirmarlo.';
  const help =
    'Si son de la misma persona, no marques la casilla: corrige el tipo de documento y, si no puedes, escala el caso.';
  const dialogReview = 'Revisé esos datos y son de otra persona. No se anonimizarán.';
  const formReview = 'Revisé esos datos y son de otra persona.';
  const irreversible = /se anonimizarán de forma irreversible/i;
  const reviewPreview: ErasurePreview = {
    ...eligiblePreview,
    eligible: false,
    blockers: ['TITULAR_DOCUMENT_REVIEW'],
  };
  const reviewRequired = () =>
    new ApiError(409, 'PRIVACY_REQUEST_TITULAR_REVIEW_REQUIRED', 'Revisa los otros datos.');
  const revocation = {
    ...requestDetail,
    request: { ...requestDetail.request, right: 'REVOCAR' as const },
  };

  async function openErasure(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Resolver' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revisar supresión de datos' });
    await within(dialog).findByText('Expedientes encontrados:');
    return dialog;
  }

  const submitButton = (dialog: HTMLElement) =>
    within(dialog).getByRole('button', { name: 'Resolver y anonimizar' });

  it('con ese único bloqueo se confirma al marcar ambas casillas y envía el campo', async () => {
    getErasurePreviewMock.mockResolvedValue(reviewPreview);
    const user = userEvent.setup();
    renderDetail();
    const dialog = await openErasure(user);
    expect(within(dialog).getByText(blockerText)).toBeVisible();
    const review = within(dialog).getByRole('checkbox', { name: dialogReview });
    expect(review).toHaveAccessibleDescription(help);

    await user.click(within(dialog).getByRole('checkbox', { name: irreversible }));
    expect(submitButton(dialog)).toBeDisabled();
    await user.click(review);
    await user.click(submitButton(dialog));

    await waitFor(() =>
      expect(resolveRequestMock).toHaveBeenCalledWith(
        requestId,
        expect.objectContaining({ otherDocumentTypeReviewed: true }),
      ),
    );
  });

  it('con otro bloqueo sigue impedido aunque se marque', async () => {
    getErasurePreviewMock.mockResolvedValue({
      ...reviewPreview,
      blockers: ['TITULAR_DOCUMENT_REVIEW', 'ACTIVE_USER_ACCOUNT'],
    });
    const user = userEvent.setup();
    renderDetail();
    const dialog = await openErasure(user);
    await user.click(within(dialog).getByRole('checkbox', { name: dialogReview }));
    await user.click(within(dialog).getByRole('checkbox', { name: irreversible }));
    expect(submitButton(dialog)).toBeDisabled();
  });

  it('sin el bloqueo no hay casilla ni se envía el campo', async () => {
    const user = userEvent.setup();
    renderDetail();
    const dialog = await openErasure(user);
    expect(within(dialog).queryByRole('checkbox', { name: dialogReview })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: irreversible }));
    await user.click(submitButton(dialog));
    await waitFor(() => expect(resolveRequestMock).toHaveBeenCalled());
    expect(resolveRequestMock.mock.calls[0]?.[1]).not.toHaveProperty('otherDocumentTypeReviewed');
  });

  it('al cerrar y reabrir la casilla vuelve desmarcada', async () => {
    getErasurePreviewMock.mockResolvedValue(reviewPreview);
    const user = userEvent.setup();
    renderDetail();
    let dialog = await openErasure(user);
    await user.click(within(dialog).getByRole('checkbox', { name: dialogReview }));
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    dialog = await openErasure(user);
    expect(within(dialog).getByRole('checkbox', { name: dialogReview })).not.toBeChecked();
  });

  it('al recargar la vista previa se desmarca, también si el rechazo llega al resolver', async () => {
    getErasurePreviewMock.mockResolvedValue(reviewPreview);
    resolveRequestMock.mockRejectedValueOnce(reviewRequired());
    const user = userEvent.setup();
    renderDetail();
    const dialog = await openErasure(user);
    await user.click(within(dialog).getByRole('checkbox', { name: dialogReview }));
    await user.click(within(dialog).getByRole('checkbox', { name: irreversible }));
    await user.click(submitButton(dialog));

    expect(await within(dialog).findByText('Revisa los otros datos.')).toBeVisible();
    expect(getErasurePreviewMock).toHaveBeenCalledTimes(2);
    expect(await within(dialog).findByRole('checkbox', { name: dialogReview })).not.toBeChecked();
  });

  it('al revocar solo aparece tras el rechazo y el reenvío marcado lleva el campo', async () => {
    getRequestMock.mockResolvedValue(revocation);
    resolveRequestMock.mockRejectedValueOnce(reviewRequired());
    const user = userEvent.setup();
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Responder y cerrar' }));
    const form = () => screen.getByRole('region', { name: 'Datos del cambio' });
    expect(screen.queryByRole('checkbox', { name: formReview })).not.toBeInTheDocument();
    await user.click(within(form()).getByRole('button', { name: 'Insertar plantilla' }));
    await user.click(within(form()).getByRole('button', { name: 'Confirmar' }));

    expect(await screen.findByText('Revisa los otros datos.')).toBeVisible();
    const review = within(form()).getByRole('checkbox', { name: formReview });
    expect(review).not.toBeChecked();
    expect(review).toHaveAccessibleDescription(help);
    expect(within(form()).getByRole('button', { name: 'Confirmar' })).toBeDisabled();
    expect(resolveRequestMock.mock.calls[0]?.[1]).not.toHaveProperty('otherDocumentTypeReviewed');

    await user.click(review);
    await user.click(within(form()).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(resolveRequestMock).toHaveBeenCalledTimes(2));
    expect(resolveRequestMock.mock.calls[1]?.[1]).toHaveProperty('otherDocumentTypeReviewed', true);
  });

  it('al revocar, cerrar el formulario y reabrirlo quita la casilla', async () => {
    getRequestMock.mockResolvedValue(revocation);
    resolveRequestMock.mockRejectedValueOnce(reviewRequired());
    const user = userEvent.setup();
    renderDetail();
    const launch = await screen.findByRole('button', { name: 'Responder y cerrar' });
    await user.click(launch);
    const form = screen.getByRole('region', { name: 'Datos del cambio' });
    await user.click(within(form).getByRole('button', { name: 'Insertar plantilla' }));
    await user.click(within(form).getByRole('button', { name: 'Confirmar' }));
    await within(form).findByRole('checkbox', { name: formReview });
    await user.click(within(form).getByRole('button', { name: 'Cancelar' }));
    await user.click(screen.getByRole('button', { name: 'Responder y cerrar' }));
    expect(screen.queryByRole('checkbox', { name: formReview })).not.toBeInTheDocument();
  });
});

describe('PrivacyRequestDetail · ficha duplicada', () => {
  const message = 'Hay otra ficha con el mismo documento. Escala el caso.';
  const duplicated = () => new ApiError(409, 'PRIVACY_REQUEST_TITULAR_DUPLICATED', message);

  it('al suprimir, el rechazo se ve dentro del diálogo', async () => {
    resolveRequestMock.mockRejectedValueOnce(duplicated());
    const user = userEvent.setup();
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Resolver' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revisar supresión de datos' });
    await user.click(await within(dialog).findByRole('checkbox'));
    await user.click(within(dialog).getByRole('button', { name: 'Resolver y anonimizar' }));
    expect(await within(dialog).findByText(message)).toBeVisible();
  });

  it('al revocar, el rechazo se ve en el detalle', async () => {
    getRequestMock.mockResolvedValue({
      ...requestDetail,
      request: { ...requestDetail.request, right: 'REVOCAR' },
    });
    resolveRequestMock.mockRejectedValueOnce(duplicated());
    const user = userEvent.setup();
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Responder y cerrar' }));
    const form = screen.getByRole('region', { name: 'Datos del cambio' });
    await user.click(within(form).getByRole('button', { name: 'Insertar plantilla' }));
    await user.click(within(form).getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText(message)).toBeVisible();
  });

  it('al asignar titular, el rechazo se ve dentro del diálogo', async () => {
    assignTitularMock.mockRejectedValueOnce(duplicated());
    const user = userEvent.setup();
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Asignar titular' }));
    const dialog = await screen.findByRole('dialog', { name: 'Asignar titular' });
    await user.type(within(dialog).getByLabelText('Número de documento'), '900123');
    await user.click(within(dialog).getByRole('checkbox'));
    await user.click(within(dialog).getByRole('button', { name: 'Asignar titular' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(message);
  });
});

describe('PrivacyRequestDetail · fichas repetidas', () => {
  const firstParty = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const secondParty = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const one =
    'También se anonimizará otra ficha con el mismo tipo y número de documento, aunque esté borrada.';
  const two =
    'También se anonimizarán 2 fichas más con el mismo tipo y número de documento, aunque estén borradas.';
  const irreversible = /se anonimizarán de forma irreversible/i;

  async function openErasure(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Resolver' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revisar supresión de datos' });
    await within(dialog).findByText('Expedientes encontrados:');
    return dialog;
  }

  async function confirm(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
    await user.click(within(dialog).getByRole('checkbox', { name: irreversible }));
    await user.click(within(dialog).getByRole('button', { name: 'Resolver y anonimizar' }));
  }

  it('sin fichas repetidas no avisa', async () => {
    const user = userEvent.setup();
    renderDetail();
    const dialog = await openErasure(user);
    expect(within(dialog).queryByText(/También se anonimizar/)).not.toBeInTheDocument();
  });

  it.each([
    ['una', [firstParty], one],
    ['varias', [firstParty, secondParty], two],
  ])(
    'con %s avisa en el resumen y al confirmar, sin ids, y envía la lista',
    async (_name, additionalPartyIds, text) => {
      getErasurePreviewMock.mockResolvedValue({ ...eligiblePreview, additionalPartyIds });
      const user = userEvent.setup();
      renderDetail();
      const dialog = await openErasure(user);
      const summary = within(dialog).getByRole('region', {
        name: 'Resumen de datos que se anonimizarán',
      });
      expect(within(summary).getByText(text)).toBeVisible();
      expect(within(dialog).getAllByText(text)).toHaveLength(1);
      expect(
        within(dialog).getByRole('checkbox', { name: irreversible }),
      ).toHaveAccessibleDescription(text);
      expect(dialog).not.toHaveTextContent(firstParty);

      await confirm(user, dialog);
      await waitFor(() =>
        expect(resolveRequestMock).toHaveBeenCalledWith(
          requestId,
          expect.objectContaining({
            erasure: { confirm: true, expedienteIds: [candidateId], additionalPartyIds },
          }),
        ),
      );
    },
  );

  it('si cambian las fichas recarga, pide confirmar de nuevo y envía la lista nueva', async () => {
    getErasurePreviewMock
      .mockResolvedValueOnce({ ...eligiblePreview, additionalPartyIds: [firstParty] })
      .mockResolvedValue({ ...eligiblePreview, additionalPartyIds: [firstParty, secondParty] });
    resolveRequestMock.mockRejectedValueOnce(
      new ApiError(409, 'PRIVACY_ERASURE_CANDIDATES_CHANGED', 'El alcance cambió.'),
    );
    const user = userEvent.setup();
    renderDetail();
    const dialog = await openErasure(user);
    await confirm(user, dialog);

    expect(await within(dialog).findByText(two)).toBeVisible();
    expect(within(dialog).queryByText(one)).not.toBeInTheDocument();
    expect(within(dialog).getByRole('checkbox', { name: irreversible })).not.toBeChecked();
    expect(within(dialog).getByRole('button', { name: 'Resolver y anonimizar' })).toBeDisabled();

    await confirm(user, dialog);
    await waitFor(() => expect(resolveRequestMock).toHaveBeenCalledTimes(2));
    expect(resolveRequestMock.mock.calls[1]?.[1].erasure?.additionalPartyIds).toEqual([
      firstParty,
      secondParty,
    ]);
  });
});

describe('PrivacyRequestDetail · supresión negada por revisar', () => {
  it('en una solicitud no procedente permite completar la tarea', async () => {
    getRequestMock.mockResolvedValue({
      ...requestDetail,
      request: { ...requestDetail.request, status: 'NO_PROCEDENTE' },
      tasks: [
        {
          id: '99999999-9999-4999-8999-999999999999',
          kind: 'REVISAR_SUPRESION_NEGADA',
          dueAt: '2026-11-05',
          doneAt: null,
          doneBy: null,
          note: null,
        },
      ],
    });
    const user = userEvent.setup();
    renderDetail();
    expect(
      await screen.findByText('Decidir si se suprimen los datos: el contrato terminó'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Acciones disponibles')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Marcar como completada' }));
    const dialog = await screen.findByRole('dialog', { name: 'Completar tarea' });
    const note = within(dialog).getByLabelText('Nota de cierre');
    expect(note).toHaveAccessibleDescription(
      'Indica si los datos se anonimizaron o se conservan, y por qué. No escribas datos personales.',
    );
    await user.type(note, 'Se conservan por obligación legal.');
    await user.click(within(dialog).getByRole('button', { name: 'Completar tarea' }));

    await waitFor(() =>
      expect(completeTaskMock).toHaveBeenCalledWith(
        requestId,
        '99999999-9999-4999-8999-999999999999',
        'Se conservan por obligación legal.',
      ),
    );
  });
});
