/**
 * CompliancePanel: nombres de las casillas de finalidad, objetivos de 44 px (ola 5b, B10) y orden de encabezados dentro de la ficha del
 * suscriptor, que decide si el aviso puede usar `AlertTitle` (siempre `h3`) o debe seguir en `<p>`.
 * 44 px por clase (jsdom no mide): `size="lg"` = `h-11` con cualquier puntero (DS v2.38).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey, PersonType, SubscriberStatus, CustomerSegment } from '@iwana/shared';
import type { RequestSummary } from '@iwana/shared';
import { ApiError, privacyApi, subscribersApi } from '@/lib/api-client';
import type { Subscriber360Response, SubscriberRecord } from '@/lib/api-client';
import { SubscriberDetailClient } from '@/components/crm/subscribers/SubscriberDetailClient';
import type { DataPurpose } from '@iwana/shared';
import { CompliancePanel } from './CompliancePanel';

// Permite cambiar las finalidades habilitadas entre renders; sin override usa el hook real.
const mockEnabled: { current: DataPurpose[] | null } = { current: null };
jest.mock('./use-enabled-purposes', () => {
  const actual = jest.requireActual('./use-enabled-purposes');
  return {
    useEnabledPurposes: () => {
      const real = actual.useEnabledPurposes();
      return mockEnabled.current ? { ...real, enabled: mockEnabled.current } : real;
    },
  };
});

const PARTY = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const mockGranted = { current: new Set<string>() };

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'subscriber-synthetic' }),
  usePathname: () => '/dashboard/crm/subscribers/subscriber-synthetic',
  useSearchParams: () => new URLSearchParams('tab=cumplimiento'),
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: jest.fn(), replace: jest.fn() });
  })(),
}));
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: (() => {
    let ctx: Record<string, unknown> | undefined;
    return () =>
      (ctx ??= {
        hasPermission: (key: string) => mockGranted.current.has(key),
      });
  })(),
}));

const AUTHORIZATION = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  partyId: PARTY,
  purpose: 'TRATAMIENTO_CONTRACTUAL',
  kind: 'GRANT',
  granted: true,
  channel: 'PRESENCIAL',
  legalTextId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  capturedAt: '2026-10-01T10:00:00.000Z',
} as const;

const REQUEST = {
  id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
  kind: 'CONSULTA',
  status: 'EN_TRAMITE',
  dueAt: '2026-12-30',
} as unknown as RequestSummary;

const SUBSCRIBER = {
  id: 'subscriber-synthetic',
  partyId: PARTY,
  personType: PersonType.NATURAL,
  customerSegment: CustomerSegment.RESIDENTIAL,
  firstName: 'Titular sintético',
  lastName: 'Apellido sintético',
  contactPending: false,
  status: SubscriberStatus.ACTIVE,
  privacyRestricted: false,
  anonymizedAt: null,
  privacyMarks: [],
  fiscalCompleteness: { complete: true, missing: [] },
  rutResponsibilities: [],
} as unknown as SubscriberRecord;

const SUBSCRIBER_360 = {
  subscriber: SUBSCRIBER,
  contacts: [],
  contracts: [],
  quotes: [],
  habeasData: [AUTHORIZATION],
  privacyDetailsRestricted: false,
  arcoRequests: [REQUEST],
  privacyMarks: [],
  expedienteSummary: null,
  timelineSeed: [],
} as unknown as Subscriber360Response;

beforeEach(() => {
  mockGranted.current = new Set([
    AccessPermissionKey.CRM_SUBSCRIBERS_READ,
    AccessPermissionKey.PRIVACY_READ,
    AccessPermissionKey.PRIVACY_MANAGE,
  ]);
  jest.spyOn(privacyApi, 'getCurrentLegalText').mockResolvedValue({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    type: 'AUTORIZACION',
    version: '3.2',
    content: 'Texto sintético de prueba.',
    format: 'PLAIN',
    isCurrent: true,
  } as never);
  jest.spyOn(privacyApi, 'listPurposes').mockResolvedValue([
    { purpose: 'TRATAMIENTO_CONTRACTUAL', enabled: true },
    { purpose: 'CONTACTO_COMERCIAL', enabled: true },
    { purpose: 'DATOS_BIOMETRICOS', enabled: true },
    { purpose: 'REPORTE_CENTRALES_RIESGO', enabled: true },
  ] as never);
  jest.spyOn(subscribersApi, 'get360').mockResolvedValue(SUBSCRIBER_360);
});
afterEach(() => {
  mockEnabled.current = null;
  jest.restoreAllMocks();
});

describe('CompliancePanel: botones de 44 px con cualquier puntero', () => {
  it('«Ver comprobante», «Guardar», «Radicar solicitud», «Abrir» y «Cerrar» usan size="lg"', async () => {
    const user = userEvent.setup();
    jest.spyOn(privacyApi, 'getAuthorizationProof').mockResolvedValue({
      legalTextVersion: '3.2',
      sha256: 'c'.repeat(64),
      evidenceUrl: null,
    });
    render(
      <CompliancePanel
        partyId={PARTY}
        authorizations={[AUTHORIZATION]}
        requests={[REQUEST]}
        canManage
      />,
    );

    const proof = await screen.findByRole('button', { name: /Ver comprobante/ });
    expect(proof).toHaveClass('h-11');
    expect(
      await screen.findByRole('button', { name: /Guardar autorizaciones seleccionadas/ }),
    ).toHaveClass('h-11');
    expect(screen.getByRole('button', { name: /Radicar solicitud/ })).toHaveClass('h-11');
    expect(screen.getByRole('link', { name: /Abrir consulta/ })).toHaveClass('h-11');

    await user.click(proof);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Cerrar' })).toHaveClass('h-11');
  });
});

describe('Ficha del suscriptor, pestaña Cumplimiento: orden de encabezados', () => {
  it('el aviso de error cae entre h1 y h2: un h3 saltaría de nivel, por eso sigue siendo <p>', async () => {
    const user = userEvent.setup();
    jest
      .spyOn(privacyApi, 'getAuthorizationProof')
      .mockRejectedValue(new ApiError(500, 'ERROR', 'falla'));
    render(<SubscriberDetailClient mode="detail" />);

    await user.click(await screen.findByRole('button', { name: /Ver comprobante/ }));
    const alert = await screen.findByRole('alert');
    const title = within(alert).getByText('No se completó la operación');
    expect(title.tagName).toBe('P');
    expect(within(alert).queryByRole('heading')).not.toBeInTheDocument();

    await waitFor(() => expect(screen.getAllByRole('heading').length).toBeGreaterThan(1));
    const sequence = screen
      .getAllByRole('heading')
      .map((heading) => `${heading.tagName.toLowerCase()}:${heading.textContent}`);
    // Medido: h1 (nombre) > h2 «Autorizaciones»; el aviso va justo encima de ese h2, así que un
    // `AlertTitle` (h3) saltaría del h1 a un h3.
    expect(sequence.slice(0, 2)).toEqual([expect.stringMatching(/^h1:/), 'h2:Autorizaciones']);
  });
});

describe('CompliancePanel: finalidades y encabezados', () => {
  it('cada casilla de finalidad tiene el nombre accesible exacto, con su sufijo', async () => {
    render(
      <CompliancePanel
        partyId={PARTY}
        authorizations={[AUTHORIZATION]}
        requests={[REQUEST]}
        canManage
      />,
    );

    expect(
      await screen.findByRole('checkbox', {
        name: 'Prestación del servicio, facturación y soporte (necesaria para continuar)',
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Ofertas y novedades (opcional)' })).toBeVisible();
    expect(screen.getByRole('checkbox', { name: 'Datos biométricos (opcional)' })).toBeVisible();
    // Solo las tres finalidades que el panel ofrece; «Reporte a centrales de riesgo» no se registra aquí.
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
  });

  it('en la ficha real los niveles bajan de uno en uno (h1 > h2 > h3), sin saltos', async () => {
    render(<SubscriberDetailClient mode="detail" />);

    await screen.findByRole('checkbox', {
      name: 'Prestación del servicio, facturación y soporte (necesaria para continuar)',
    });
    const levels = screen.getAllByRole('heading').map((h) => Number(h.tagName.slice(1)));
    expect(levels[0]).toBe(1);
    levels.slice(1).forEach((level, index) => {
      // Un encabezado nunca baja más de un nivel respecto del anterior.
      expect(level).toBeLessThanOrEqual(levels[index]! + 1);
    });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Prestación del servicio, facturación y soporte',
      'Ofertas y novedades',
      'Datos biométricos',
    ]);
  });
});

/**
 * Registro de consentimiento (Ley 1581): el payload a la API debe ser el mismo que en HEAD, donde cada casilla
 * actualizaba solo su finalidad. Con `CheckboxGroup` el estado se recalcula desde `onValueChange`; estas pruebas
 * fijan que una finalidad marcada no se pierde ni se agrega por un cambio de `purposes.enabled`.
 */
describe('CompliancePanel: payload de consentimiento igual a HEAD', () => {
  type Offered = Exclude<DataPurpose, 'REPORTE_CENTRALES_RIESGO'>;
  const ALL: Offered[] = ['TRATAMIENTO_CONTRACTUAL', 'CONTACTO_COMERCIAL', 'DATOS_BIOMETRICOS'];
  const NAME = {
    TRATAMIENTO_CONTRACTUAL:
      'Prestación del servicio, facturación y soporte (necesaria para continuar)',
    CONTACTO_COMERCIAL: 'Ofertas y novedades (opcional)',
    DATOS_BIOMETRICOS: 'Datos biométricos (opcional)',
  } as const;
  const payload = (purpose: DataPurpose) => ({
    partyId: PARTY,
    purpose,
    granted: true,
    channel: 'PRESENCIAL',
    legalTextId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  });

  const setup = async (enabled: DataPurpose[] = ALL) => {
    mockEnabled.current = enabled;
    const create = jest.spyOn(privacyApi, 'createAuthorization').mockResolvedValue({} as never);
    jest.spyOn(privacyApi, 'listAuthorizations').mockResolvedValue([AUTHORIZATION] as never);
    const ui = () => (
      <CompliancePanel
        partyId={PARTY}
        authorizations={[AUTHORIZATION]}
        requests={[REQUEST]}
        canManage
      />
    );
    const view = render(ui());
    await screen.findByRole('checkbox', { name: NAME.TRATAMIENTO_CONTRACTUAL });
    const user = userEvent.setup();
    const tick = (purpose: Offered) =>
      user.click(screen.getByRole('checkbox', { name: NAME[purpose] }));
    const save = async () => {
      await user.click(screen.getByRole('combobox', { name: /Medio por el que la persona/ }));
      await user.click(await screen.findByRole('option', { name: 'Presencial' }));
      await user.click(
        screen.getByRole('button', { name: /Guardar autorizaciones seleccionadas/ }),
      );
      await waitFor(() => expect(create).toHaveBeenCalled());
    };
    const setEnabled = (next: DataPurpose[]) => {
      mockEnabled.current = next;
      view.rerender(ui());
    };
    return { create, tick, save, setEnabled, user };
  };

  it('(a) una finalidad marcada que deja de estar habilitada no se envía y se conserva si vuelve', async () => {
    const { create, tick, save, setEnabled } = await setup();
    await tick('CONTACTO_COMERCIAL');
    await tick('TRATAMIENTO_CONTRACTUAL');

    setEnabled(['TRATAMIENTO_CONTRACTUAL', 'DATOS_BIOMETRICOS']);
    expect(
      screen.queryByRole('checkbox', { name: NAME.CONTACTO_COMERCIAL }),
    ).not.toBeInTheDocument();
    // Marcar otra casilla con la finalidad oculta no debe borrar ni propagar la oculta.
    await tick('DATOS_BIOMETRICOS');
    setEnabled(ALL);
    expect(screen.getByRole('checkbox', { name: NAME.CONTACTO_COMERCIAL })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: NAME.DATOS_BIOMETRICOS })).toBeChecked();

    setEnabled(['TRATAMIENTO_CONTRACTUAL', 'DATOS_BIOMETRICOS']);
    await save();
    // Orden de PURPOSES y solo las habilitadas marcadas: la oculta (CONTACTO) no se registra.
    expect(create.mock.calls.map(([body]) => body)).toEqual([
      payload('TRATAMIENTO_CONTRACTUAL'),
      payload('DATOS_BIOMETRICOS'),
    ]);
  });

  it('(b) la finalidad obligatoria se puede desmarcar y entonces no se registra (igual que HEAD)', async () => {
    const { create, tick, save } = await setup();
    await tick('TRATAMIENTO_CONTRACTUAL');
    await tick('CONTACTO_COMERCIAL');
    await tick('TRATAMIENTO_CONTRACTUAL');
    expect(screen.getByRole('checkbox', { name: NAME.TRATAMIENTO_CONTRACTUAL })).not.toBeChecked();

    await save();
    expect(create.mock.calls.map(([body]) => body)).toEqual([payload('CONTACTO_COMERCIAL')]);
  });

  it('(c) con autorizaciones previas arranca sin marcar, el guardado está deshabilitado y solo se envía lo marcado', async () => {
    const { create, tick, save } = await setup();
    for (const purpose of ALL)
      expect(screen.getByRole('checkbox', { name: NAME[purpose] })).not.toBeChecked();
    expect(
      screen.getByRole('button', { name: /Guardar autorizaciones seleccionadas/ }),
    ).toBeDisabled();

    await tick('DATOS_BIOMETRICOS');
    await save();
    expect(create.mock.calls.map(([body]) => body)).toEqual([payload('DATOS_BIOMETRICOS')]);
    expect(create).not.toHaveBeenCalledWith(
      expect.objectContaining({ purpose: 'REPORTE_CENTRALES_RIESGO' }),
    );
  });
});

describe('CompliancePanel: CA-UX-PRIV-42, campos y casillas de 44 px (lg)', () => {
  it('las casillas de finalidad tienen zona size-11 y el medio de autorización mide h-11', async () => {
    render(
      <CompliancePanel
        partyId={PARTY}
        authorizations={[AUTHORIZATION]}
        requests={[REQUEST]}
        canManage
      />,
    );

    const boxes = await screen.findAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    boxes.forEach((box) => {
      expect(box.parentElement).toHaveClass('size-11');
      expect(box).toHaveClass('size-5');
    });
    expect(
      screen.getByRole('combobox', { name: /Medio por el que la persona otorgó la autorización/ }),
    ).toHaveClass('h-11');
  });
});
