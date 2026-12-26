import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { DataAuthorizationView } from '@iwana/shared';
import { ApiError, crmApi, privacyApi, subscribersApi } from '@/lib/api-client';
import { ConsentsPanel } from './ConsentsPanel';
import { chooseSelectOption } from '@/test-utils/select-option';

// Referencia estable entre renders, como el hook real (guarda jest-context-mocks-stable).
jest.mock('@/components/access-control/permissions-context', () => {
  const permissions = { hasPermission: () => true };
  return { usePermissions: () => permissions };
});

type SubscriberResponse = Awaited<ReturnType<typeof subscribersApi.get360>>;

function authorization(overrides: Partial<DataAuthorizationView> = {}): DataAuthorizationView {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    partyId: '00000000-0000-4000-8000-000000000002',
    purpose: 'TRATAMIENTO_CONTRACTUAL',
    kind: 'GRANT',
    granted: true,
    channel: 'PRESENCIAL',
    legalTextId: null,
    capturedAt: '2026-11-15T12:00:00.000Z',
    ...overrides,
  };
}

function subscriberResponse(
  habeasData: DataAuthorizationView[],
  privacyRestricted = false,
): SubscriberResponse {
  return {
    habeasData,
    privacyDetailsRestricted: false,
    subscriber: { privacyRestricted, anonymizedAt: null },
  } as SubscriberResponse;
}

afterEach(() => jest.restoreAllMocks());

describe('ConsentsPanel de un expediente vinculado', () => {
  it('muestra ambas autorizaciones vigentes del titular sin consultar los registros del expediente', async () => {
    const legacy = jest.spyOn(crmApi, 'listConsents');
    const read = jest.spyOn(subscribersApi, 'get360').mockResolvedValue(
      subscriberResponse([
        authorization(),
        authorization({
          id: '00000000-0000-4000-8000-000000000003',
          purpose: 'CONTACTO_COMERCIAL',
        }),
      ]),
    );
    render(
      <ConsentsPanel
        expedienteId="expediente-1"
        subscriberId="suscriptor-1"
        canReadSubscriberAuthorizations
      />,
    );

    const list = await screen.findByRole('list', { name: 'Autorizaciones por finalidad' });
    expect(within(list).getAllByText('Autorización vigente')).toHaveLength(2);
    expect(read).toHaveBeenCalledWith('suscriptor-1');
    expect(legacy).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Ver cumplimiento del suscriptor' })).toHaveAttribute(
      'href',
      '/dashboard/crm/subscribers/suscriptor-1?tab=cumplimiento',
    );
  });

  it('muestra una revocación posterior aunque exista una autorización anterior', async () => {
    jest.spyOn(subscribersApi, 'get360').mockResolvedValue(
      subscriberResponse([
        authorization({
          id: '00000000-0000-4000-8000-000000000003',
          kind: 'REVOCATION',
          granted: false,
          capturedAt: '2026-11-16T12:00:00.000Z',
        }),
        authorization(),
      ]),
    );
    render(
      <ConsentsPanel
        expedienteId="expediente-1"
        subscriberId="suscriptor-1"
        canReadSubscriberAuthorizations
      />,
    );

    expect(await screen.findByText('Retirada')).toBeInTheDocument();
    expect(screen.queryByText('Autorización vigente')).not.toBeInTheDocument();
  });

  it('no solicita la ficha sin permisos de lectura', () => {
    const read = jest.spyOn(subscribersApi, 'get360');
    render(<ConsentsPanel expedienteId="expediente-1" subscriberId="suscriptor-1" />);

    expect(screen.getByText('Autorizaciones restringidas para tu perfil.')).toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
  });

  it('oculta las autorizaciones si la ficha del titular devuelve datos bloqueados', async () => {
    jest
      .spyOn(subscribersApi, 'get360')
      .mockResolvedValue(subscriberResponse([authorization()], true));
    render(
      <ConsentsPanel
        expedienteId="expediente-1"
        subscriberId="suscriptor-1"
        canReadSubscriberAuthorizations
      />,
    );

    expect(
      await screen.findByText('Autorizaciones restringidas para tu perfil.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Autorización vigente')).not.toBeInTheDocument();
  });
});

describe('ConsentsPanel de un expediente sin suscriptor', () => {
  function mockExpedienteConsent(status: string) {
    jest.spyOn(privacyApi, 'getCurrentLegalText').mockResolvedValue({
      version: '1',
      content: 'Texto sintético',
      format: 'PLAIN',
    } as Awaited<ReturnType<typeof privacyApi.getCurrentLegalText>>);
    jest
      .spyOn(privacyApi, 'listPurposes')
      .mockResolvedValue([{ purpose: 'TRATAMIENTO_CONTRACTUAL', enabled: true }] as Awaited<
        ReturnType<typeof privacyApi.listPurposes>
      >);
    jest.spyOn(crmApi, 'listConsents').mockResolvedValue({
      data: [
        {
          id: 'consent-1',
          consentType: 'DATA_TREATMENT',
          status,
          channel: 'PRESENCIAL',
          obtainedAt: '2026-11-15T12:00:00.000Z',
          legalTextVersion: '1',
          evidenceRef: null,
        },
      ],
    });
  }

  it.each(['PENDING', 'PENDIENTE', 'REJECTED', 'RECHAZADO'])(
    'con %s no ofrece revocar y deja registrar otra aceptación',
    async (status) => {
      mockExpedienteConsent(status);
      const create = jest
        .spyOn(crmApi, 'createConsent')
        .mockResolvedValue({} as Awaited<ReturnType<typeof crmApi.createConsent>>);
      render(<ConsentsPanel expedienteId="expediente-1" />);

      await screen.findByRole('list', { name: 'Autorizaciones por finalidad' });
      expect(screen.queryByRole('button', { name: /^Revocar/ })).not.toBeInTheDocument();

      const open = screen.getByRole('button', { name: 'Registrar autorización' });
      await waitFor(() => expect(open).toBeEnabled());
      fireEvent.click(open);
      const dialog = await screen.findByRole('dialog');
      await chooseSelectOption(/Medio por el que/, 'Presencial');
      const submit = within(dialog).getByRole('button', { name: 'Registrar autorización' });
      await waitFor(() => expect(submit).toBeEnabled());
      fireEvent.click(submit);

      await waitFor(() =>
        expect(create).toHaveBeenCalledWith(
          'expediente-1',
          expect.objectContaining({ consentType: 'DATA_TREATMENT', status: 'ACCEPTED' }),
        ),
      );
      expect(await screen.findByText('La autorización quedó registrada.')).toBeInTheDocument();
    },
  );

  it.each([
    [
      409,
      'CONSENT_NOT_REVOCABLE',
      'No hay una aceptación vigente que revocar. Actualiza la página para ver el estado actual.',
    ],
    [
      409,
      'CONSENT_MANAGED_BY_SUBSCRIBER',
      'El retiro de esta autorización se gestiona como solicitud del titular en Cumplimiento del suscriptor.',
    ],
    [400, 'CONSENT_ALREADY_ACCEPTED', 'Esta autorización ya está registrada como aceptada.'],
  ])('ofrece revocar una aceptación y explica el %i %s', async (httpStatus, code, message) => {
    mockExpedienteConsent('ACEPTADO');
    jest
      .spyOn(crmApi, 'revokeConsent')
      .mockRejectedValue(new ApiError(httpStatus, code, 'Detalle de la API'));
    render(<ConsentsPanel expedienteId="expediente-1" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Revocar tratamiento de datos' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});
