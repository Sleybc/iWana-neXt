import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AuditLogsPage from './page';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

/** El foco está dentro de `element` y no se perdió en `body`. */
const expectFocusIn = (element: HTMLElement) => {
  expect(document.activeElement).not.toBe(document.body);
  expect(document.activeElement).toContainElement(element);
};

let searchParamsMock = new URLSearchParams();
const replaceMock = jest.fn();

jest.mock('next/navigation', () => ({
  useSearchParams: () => searchParamsMock,
  usePathname: () => '/audit-logs',
  useRouter: () => ({
    replace: replaceMock,
  }),
}));

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;

  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
}

jest.mock('@/components/shared/PlatformTenantPicker', () => ({
  PlatformTenantPicker: ({
    tenants,
    value,
    onChange,
    ariaLabel,
  }: {
    tenants: Array<{ id: string; name: string; slug: string }>;
    value: string;
    onChange: (value: string) => void;
    ariaLabel?: string;
  }) => (
    <label>
      <span>{ariaLabel ?? 'Seleccionar empresa'}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {tenants.map((tenant) => (
          <option key={tenant.id} value={tenant.slug}>
            {tenant.name}
          </option>
        ))}
      </select>
    </label>
  ),
}));

const tenantListMock = jest.fn();
const platformSummaryMock = jest.fn();
const platformListMock = jest.fn();
const platformExportMock = jest.fn();
const auditSummaryMock = jest.fn();
const auditListMock = jest.fn();
const auditExportMock = jest.fn();

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {},
  tenantApi: {
    list: (...args: unknown[]) => tenantListMock(...args),
  },
  platformAuditApi: {
    summary: (...args: unknown[]) => platformSummaryMock(...args),
    list: (...args: unknown[]) => platformListMock(...args),
    exportCsv: (...args: unknown[]) => platformExportMock(...args),
  },
  auditApi: {
    summary: (...args: unknown[]) => auditSummaryMock(...args),
    list: (...args: unknown[]) => auditListMock(...args),
    exportCsv: (...args: unknown[]) => auditExportMock(...args),
  },
}));

const FROM = '2026-12-23T12:00:00.000Z';
const TO = '2026-12-24T12:00:00.000Z';

function makeSummary(overrides: Record<string, unknown> = {}) {
  return {
    from: FROM,
    to: TO,
    previousFrom: '2026-12-22T12:00:00.000Z',
    total: 1203,
    groups: { critical: 9, access: 27, security: 7 },
    parts: {
      critical: { failedLogins: 4, deletions: 1, sensitiveChanges: 3, other: 1 },
      access: { successful: 21, failed: 4, other: 2 },
      security: { passwords: 3, twoStep: 2, companies: 2 },
      total: { critical: 9, medium: 12, normal: 1182 },
    },
    previous: { total: 1195, critical: 6, access: 32, security: 7 },
    ...overrides,
  };
}

const row = (id: string, action = 'DELETE') => ({
  id,
  action,
  entityType: 'User',
  entityId: 'u1',
  userId: 'u1',
  actor: { id: 'u1', type: 'platform', displayName: `Persona ${id}` },
  ipAddress: null,
  userAgent: null,
  requestId: null,
  oldValue: null,
  newValue: null,
  createdAt: '2026-12-24T10:00:00.000Z',
});

const card = (label: string) =>
  within(screen.getByRole('group', { name: 'Cifras del historial' }))
    .getByText(label, { selector: 'span' })
    .closest('button') as HTMLButtonElement;

const parts = (label: string) => screen.getByRole('group', { name: `Reparto de ${label}` });

const chip = (label: string, name: RegExp) => within(parts(label)).getByRole('button', { name });

const period = (name: string) =>
  within(screen.getByRole('group', { name: 'Periodo' })).getByRole('button', { name });

const lastListParams = () => platformListMock.mock.calls.at(-1)?.[0];

async function renderLoaded() {
  render(<AuditLogsPage />);
  await screen.findByText(/Persona row-1 eliminó/);
}

/** El `Select` del sistema es una lista propia, no un `<select>` nativo. */
function choose(label: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: label }));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

function mockDownload() {
  Object.defineProperty(URL, 'createObjectURL', { writable: true, value: jest.fn(() => 'blob:x') });
  Object.defineProperty(URL, 'revokeObjectURL', { writable: true, value: jest.fn() });
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
}

describe('AuditLogsPage', () => {
  let historySpy: jest.SpyInstance | null = null;
  const spyHistory = () => {
    historySpy = jest.spyOn(window.history, 'replaceState');
    return historySpy;
  };
  const urls = () => historySpy!.mock.calls.map((call) => String(call[2] ?? ''));

  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    tenantListMock.mockResolvedValue([
      { id: 't1', name: 'Empresa Uno', slug: 'empresa-uno', status: 'ACTIVE' },
      { id: 't2', name: 'Empresa Dos', slug: 'empresa-dos', status: 'ACTIVE' },
    ]);
    platformSummaryMock.mockResolvedValue(makeSummary());
    platformListMock.mockResolvedValue({ data: [row('row-1')], nextCursor: null });
    platformExportMock.mockResolvedValue({ blob: new Blob(['csv']), truncated: false });
    auditSummaryMock.mockResolvedValue(makeSummary({ total: 4 }));
    auditListMock.mockResolvedValue({ data: [row('tenant-row')], nextCursor: null });
  });

  afterEach(() => {
    // Solo el espía de history: los jest.fn() de módulo siguen vivos.
    historySpy?.mockRestore();
    historySpy = null;
    window.history.replaceState(null, '', '/');
  });

  it('entra en Total y 24 h; el listado y el CSV piden el corte que devolvió el resumen', async () => {
    mockDownload();
    await renderLoaded();

    expect(platformSummaryMock).toHaveBeenCalledWith({ window: '24h' });
    expect(lastListParams()).toEqual({ fromDate: FROM, toDate: TO, limit: 10 });
    expect(card('Total')).toHaveAttribute('aria-pressed', 'true');
    expect(card('Total')).toHaveTextContent('1.203');
    expect(period('Últimas 24 h')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('table', { name: 'Cambios: Total' })).toBeInTheDocument();
    expect(screen.getByText('Un cambio puede estar en varias tarjetas')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Descargar CSV' }));
    await waitFor(() =>
      expect(platformExportMock).toHaveBeenCalledWith({ fromDate: FROM, toDate: TO }),
    );
  });

  it('la línea compara con el periodo anterior y nunca inventa un 0', async () => {
    platformSummaryMock.mockResolvedValue(makeSummary());
    await renderLoaded();

    expect(card('Cambios críticos')).toHaveTextContent('3 más que antes');
    expect(card('Cambios críticos')).toHaveTextContent('3 más que en las 24 h anteriores');
    expect(card('Accesos')).toHaveTextContent('5 menos que antes');
    expect(card('Seguridad')).toHaveTextContent('Igual que antes');

    platformSummaryMock.mockResolvedValue(makeSummary({ previous: null }));
    fireEvent.click(period('Últimos 7 días'));
    await waitFor(() => expect(card('Accesos')).toHaveTextContent('Sin comparación'));
  });

  it('tarjeta y chip filtran en el servidor, van a la URL, al CSV y al anuncio', async () => {
    mockDownload();
    spyHistory();
    await renderLoaded();

    fireEvent.click(card('Seguridad'));
    await waitFor(() => expect(lastListParams()).toMatchObject({ group: 'security' }));
    const twoStep = chip('Seguridad', /^Dos pasos de verificación, 2$/);
    fireEvent.click(twoStep);
    await waitFor(() =>
      expect(lastListParams()).toMatchObject({ group: 'security', part: 'twoStep' }),
    );
    expect(twoStep).toHaveAttribute('aria-pressed', 'true');
    expect(
      await screen.findByRole('table', { name: 'Cambios: Seguridad, Dos pasos' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('2 cambios en Seguridad, Dos pasos')).toBeInTheDocument();
    expect(urls().at(-1)).toContain('group=security&part=twoStep');

    await screen.findByText(/Persona row-1 eliminó/);
    fireEvent.click(screen.getByRole('button', { name: 'Descargar CSV' }));
    await waitFor(() =>
      expect(platformExportMock).toHaveBeenCalledWith({
        fromDate: FROM,
        toDate: TO,
        group: 'security',
        part: 'twoStep',
      }),
    );
    // El resumen no depende de la tarjeta elegida.
    expect(platformSummaryMock).toHaveBeenCalledTimes(1);
  });

  it('en Total, «Críticos» elige su tarjeta y le da el foco; «Medios» filtra sin grupo', async () => {
    await renderLoaded();

    fireEvent.click(chip('Total', /^Medios/));
    await waitFor(() => expect(lastListParams()).toMatchObject({ part: 'medium' }));
    expect(lastListParams()).not.toHaveProperty('group');

    fireEvent.click(chip('Total', /^Críticos/));
    await waitFor(() => expect(lastListParams()).toMatchObject({ group: 'critical' }));
    expect(card('Cambios críticos')).toHaveFocus();
    expect(lastListParams()).not.toHaveProperty('part');
  });

  it('las direcciones guardadas conservan periodo, grupo y tramo', async () => {
    searchParamsMock = new URLSearchParams(
      'window=7d&group=access&part=failed&action=LOGIN_FAILED',
    );
    await renderLoaded();

    expect(platformSummaryMock).toHaveBeenCalledWith({ window: '7d', action: 'LOGIN_FAILED' });
    expect(lastListParams()).toMatchObject({
      group: 'access',
      part: 'failed',
      action: 'LOGIN_FAILED',
    });
    expect(card('Accesos')).toHaveAttribute('aria-pressed', 'true');
    expect(period('Últimos 7 días')).toHaveAttribute('aria-pressed', 'true');
  });

  it('las fechas guardadas sustituyen al periodo; pulsar un periodo las borra y vuelve a Total', async () => {
    searchParamsMock = new URLSearchParams('from=2026-01-01&to=2026-01-31&group=critical');
    platformSummaryMock.mockImplementation(async (params: { fromDate?: string; toDate?: string }) =>
      makeSummary({ from: params.fromDate ?? FROM, to: params.toDate ?? TO }),
    );
    await renderLoaded();

    expect(lastListParams()).toMatchObject({
      fromDate: new Date(2026, 0, 1).toISOString(),
      toDate: new Date(2026, 0, 31, 23, 59, 59, 999).toISOString(),
    });
    expect(card('Total')).toHaveTextContent('En las fechas elegidas');
    expect(period('Últimas 24 h')).toHaveAttribute('aria-pressed', 'false');
    expect(period('Últimos 7 días')).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(period('Últimas 24 h'));
    await waitFor(() =>
      expect(lastListParams()).toEqual({ fromDate: FROM, toDate: TO, limit: 10 }),
    );
    expect(card('Total')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Fecha desde' })).toBeInTheDocument();
  });

  it('carga: sin ninguna cifra, tampoco un 0', () => {
    platformSummaryMock.mockReturnValue(createDeferred<unknown>().promise);
    render(<AuditLogsPage />);

    const cards = screen.getByRole('group', { name: 'Cifras del historial' });
    expect(cards.textContent).not.toMatch(/\b0\b/);
    expect(screen.queryByText(/cambios? · Página/)).not.toBeInTheDocument();
  });

  it('volver a pulsar la tarjeta elegida no la quita; volver a pulsar un chip sí', async () => {
    await renderLoaded();
    fireEvent.click(card('Accesos'));
    fireEvent.click(card('Accesos'));
    expect(card('Accesos')).toHaveAttribute('aria-pressed', 'true');

    const failed = () => chip('Accesos', /^Fallidos/);
    fireEvent.click(failed());
    expect(failed()).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(failed());
    expect(failed()).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => expect(lastListParams()).not.toHaveProperty('part'));
  });

  it('la descarga llega a `createObjectURL` con el archivo recibido', async () => {
    mockDownload();
    const blob = new Blob(['csv']);
    platformExportMock.mockResolvedValue({ blob, truncated: false });
    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'Descargar CSV' }));
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledWith(blob));
  });

  it('un reintento de cifras que vuelve a fallar deja el foco en el aviso', async () => {
    platformSummaryMock.mockRejectedValue(new Error('fallo'));
    await renderLoaded();
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudieron cargar las cifras');

    const retry = screen.getByRole('button', { name: 'Volver a cargar' });
    retry.focus();
    fireEvent.click(retry);

    await waitFor(() => expect(platformSummaryMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole('alert').parentElement).toHaveFocus());
  });

  it('quitar el filtro de acción vuelve a contar y listar todo', async () => {
    await renderLoaded();
    choose('Filtrar por acción', 'Inicio de sesión');
    await waitFor(() => expect(lastListParams()).toMatchObject({ action: 'LOGIN' }));

    choose('Filtrar por acción', 'Todas las acciones');
    await waitFor(() => expect(lastListParams()).not.toHaveProperty('action'));
    expect(platformSummaryMock).toHaveBeenLastCalledWith({ window: '24h' });
  });

  it('listado fallido: el pie no afirma ninguna cifra', async () => {
    platformListMock.mockRejectedValue(new Error('fallo'));
    render(<AuditLogsPage />);

    expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    expect(screen.queryByText(/cambios? · Página/)).not.toBeInTheDocument();
  });

  it('por empresa con la lista de empresas en camino o fallida: ni «Sin empresas» ni cifras', async () => {
    const pending = createDeferred<unknown>();
    tenantListMock.mockReturnValueOnce(pending.promise);
    searchParamsMock = new URLSearchParams('scope=empresa');
    render(<AuditLogsPage />);

    const claims = /Sin empresas activas|cambios? · Página|Sin cambios en/;
    expect(screen.queryByText(claims)).not.toBeInTheDocument();
    await act(async () => pending.reject(new Error('fallo')));

    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo cargar la lista de empresas.');
    expect(screen.queryByText(claims)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText(/Persona tenant-row eliminó/)).toBeInTheDocument();
  });

  it('escribe la URL al volver al estado de entrada, sin el estado interno de Next', async () => {
    spyHistory();
    await renderLoaded();

    fireEvent.click(card('Accesos'));
    await waitFor(() => expect(urls().at(-1)).toContain('group=access'));
    fireEvent.click(card('Total'));
    await waitFor(() => expect(urls().at(-1)).not.toContain('group='));
    // Con `__NA` en el estado, Next no actualiza `useSearchParams`.
    expect(historySpy!.mock.calls.every((call) => call[0] === null)).toBe(true);
  });

  it('una llegada con la pantalla abierta abre en plataforma y Total con su fecha', async () => {
    searchParamsMock = new URLSearchParams('scope=empresa&group=access&action=LOGIN');
    const view = render(<AuditLogsPage />);
    await screen.findByText(/Persona tenant-row eliminó/);

    searchParamsMock = new URLSearchParams('from=2026-01-05');
    view.rerender(<AuditLogsPage />);

    await waitFor(() =>
      expect(platformSummaryMock).toHaveBeenLastCalledWith({
        fromDate: new Date(2026, 0, 5).toISOString(),
      }),
    );
    expect(screen.getByRole('tab', { name: 'Cambios de plataforma' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await waitFor(() =>
      expect(lastListParams()).toEqual({ fromDate: FROM, toDate: TO, limit: 10 }),
    );
    expect(card('Total')).toHaveAttribute('aria-pressed', 'true');
  });

  it('fechas invertidas: lo dice y no pide nada', async () => {
    searchParamsMock = new URLSearchParams('from=2026-02-01&to=2026-01-01');
    render(<AuditLogsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'La fecha desde es posterior a la fecha hasta.',
    );
    expect(platformSummaryMock).not.toHaveBeenCalled();
    expect(platformListMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: 'Cifras del historial' })).not.toBeInTheDocument();
  });

  it('una fecha desde futura sin fecha hasta se explica sin pedir nada', async () => {
    searchParamsMock = new URLSearchParams('from=2999-01-01');
    render(<AuditLogsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'La fecha desde es posterior a hoy.',
    );
    expect(platformSummaryMock).not.toHaveBeenCalled();
    expect(platformListMock).not.toHaveBeenCalled();
  });

  it('solo fecha final: el resumen trae `from` nulo y la lista no inventa el inicio', async () => {
    searchParamsMock = new URLSearchParams('to=2026-01-31');
    platformSummaryMock.mockResolvedValue(
      makeSummary({ from: null, previousFrom: null, previous: null }),
    );
    await renderLoaded();

    expect(lastListParams()).toEqual({ toDate: TO, limit: 10 });
    expect(card('Total')).toHaveTextContent('En las fechas elegidas');
  });

  it('un grupo o tramo inválido de la URL no llega al servidor', async () => {
    searchParamsMock = new URLSearchParams('group=access&part=twoStep');
    await renderLoaded();

    expect(lastListParams()).toMatchObject({ group: 'access' });
    expect(lastListParams()).not.toHaveProperty('part');
  });

  it('el filtro de acción conserva la tarjeta y recuenta', async () => {
    await renderLoaded();
    fireEvent.click(card('Accesos'));
    choose('Filtrar por acción', 'Inicio de sesión');

    await waitFor(() =>
      expect(lastListParams()).toMatchObject({ group: 'access', action: 'LOGIN' }),
    );
    expect(platformSummaryMock).toHaveBeenLastCalledWith({ window: '24h', action: 'LOGIN' });
  });

  it('pagina con el mismo corte y cambiar de tarjeta vuelve a la primera página', async () => {
    platformListMock.mockResolvedValue({ data: [row('row-1')], nextCursor: 'c2' });
    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: /Siguiente/ }));
    await waitFor(() => expect(lastListParams()).toMatchObject({ cursor: 'c2', toDate: TO }));
    fireEvent.click(card('Accesos'));
    await waitFor(() => expect(lastListParams()).toMatchObject({ group: 'access' }));
    expect(lastListParams()).not.toHaveProperty('cursor');
    await screen.findByText(/Persona row-1 eliminó/);
    choose('Cambios por página', '20');
    await waitFor(() => expect(lastListParams()).toMatchObject({ limit: 20 }));
  });

  it('sin cifras: «Sin dato», chips sin conteo, la lista sigue y el reintento devuelve el foco', async () => {
    platformSummaryMock.mockRejectedValueOnce(new Error('caída'));
    await renderLoaded();

    expect(screen.getByText('No se pudieron cargar las cifras')).toBeInTheDocument();
    expect(card('Total')).toHaveTextContent('Sin dato');
    expect(chip('Total', /^Medios$/)).toBeInTheDocument();
    // El listado usa su propio corte de 24 h.
    expect(lastListParams()).toMatchObject({
      fromDate: expect.any(String),
      toDate: expect.any(String),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Volver a cargar' }));
    await waitFor(() => expect(card('Total')).toHaveTextContent('1.203'));
    await waitFor(() => expect(card('Total')).toHaveFocus());
  });

  it('las cifras de otros filtros no se conservan si la lectura nueva falla', async () => {
    await renderLoaded();
    platformSummaryMock.mockRejectedValueOnce(new Error('caída'));
    fireEvent.click(period('Últimos 7 días'));

    expect(await screen.findByText('No se pudieron cargar las cifras')).toBeInTheDocument();
    expect(card('Total')).not.toHaveTextContent('1.203');
  });

  it('relectura fallida tras reintentar el listado: conserva las cifras con aviso', async () => {
    const { ApiError } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (message: string) => Error;
    };
    platformListMock.mockRejectedValueOnce(new ApiError('Listado caído'));
    render(<AuditLogsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Listado caído');
    expect(screen.queryByText(/Sin cambios en/)).not.toBeInTheDocument();

    platformSummaryMock.mockRejectedValueOnce(new Error('caída'));
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByText('No se pudieron actualizar las cifras')).toBeInTheDocument();
    expect(card('Total')).toHaveTextContent('1.203');
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Listado de cambios' })).toHaveFocus(),
    );
  });

  it('si el reintento del listado vuelve a fallar, el foco va al aviso', async () => {
    platformListMock.mockRejectedValue(new Error('caída'));
    render(<AuditLogsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));

    await waitFor(() => expect(platformListMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expectFocusIn(screen.getByText(PLATFORM_UI_COPY.audit.loadError)));
  });

  it('una respuesta atrasada no pisa la tarjeta vigente', async () => {
    await renderLoaded();
    const late = createDeferred<unknown>();
    platformListMock.mockReturnValueOnce(late.promise);
    fireEvent.click(card('Accesos'));
    platformListMock.mockResolvedValue({ data: [row('vigente')], nextCursor: null });
    fireEvent.click(card('Seguridad'));
    expect(await screen.findByText(/Persona vigente eliminó/)).toBeInTheDocument();

    await act(async () => late.resolve({ data: [row('atrasada')], nextCursor: null }));
    expect(screen.queryByText(/Persona atrasada eliminó/)).not.toBeInTheDocument();
  });

  it.each([
    ['', 'Sin cambios en las últimas 24 h'],
    ['window=7d', 'Sin cambios en los últimos 7 días'],
    ['from=2026-01-01', 'Sin cambios en las fechas elegidas'],
    ['group=access', 'No hay cambios en este grupo'],
    ['action=LOGIN', 'Sin cambios con estos filtros'],
  ])('vacío con «%s»: %s', async (query, title) => {
    searchParamsMock = new URLSearchParams(query);
    platformListMock.mockResolvedValue({ data: [], nextCursor: null });
    render(<AuditLogsPage />);
    expect(await screen.findByText(title)).toBeInTheDocument();
  });

  it('«Ver los últimos 7 días» amplía el periodo y lleva el foco al listado', async () => {
    platformListMock.mockResolvedValue({ data: [], nextCursor: null });
    render(<AuditLogsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ver los últimos 7 días' }));

    expect(platformSummaryMock).toHaveBeenLastCalledWith({ window: '7d' });
    expect(screen.getByRole('heading', { name: 'Listado de cambios' })).toHaveFocus();
  });

  it('por empresa: cuenta y lista con su empresa, y cambiarla vuelve a Total sin cifras de la otra', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('tab', { name: 'Cambios por empresa' }));
    expect(await screen.findByText(/Persona tenant-row eliminó/)).toBeInTheDocument();
    expect(auditSummaryMock).toHaveBeenLastCalledWith({ window: '24h' }, 'empresa-uno');
    expect(card('Total')).toHaveTextContent('4');

    fireEvent.click(card('Accesos'));
    const next = createDeferred<unknown>();
    auditSummaryMock.mockReturnValueOnce(next.promise);
    fireEvent.change(screen.getByRole('combobox', { name: 'Seleccionar empresa' }), {
      target: { value: 'empresa-dos' },
    });

    expect(screen.queryByText(/Persona tenant-row eliminó/)).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Cifras del historial' }).textContent).not.toContain(
      '27',
    );
    await act(async () => next.resolve(makeSummary({ total: 8 })));
    await waitFor(() => expect(card('Total')).toHaveTextContent('8'));
    expect(card('Total')).toHaveAttribute('aria-pressed', 'true');
    expect(auditListMock).toHaveBeenLastCalledWith(expect.anything(), 'empresa-dos');
  });

  it('ámbito plataforma: no fija empresa en la URL ni navega por RSC (head sin título en E2E)', async () => {
    spyHistory();
    await renderLoaded();
    await waitFor(() => expect(tenantListMock).toHaveBeenCalled());

    expect(replaceMock).not.toHaveBeenCalled();
    expect(urls().filter((url) => url.includes('tenant='))).toEqual([]);
  });

  it('sincroniza la query con history.replaceState, sin router.replace', async () => {
    spyHistory();
    await renderLoaded();

    fireEvent.click(screen.getByRole('tab', { name: 'Cambios por empresa' }));

    await waitFor(() => expect(urls()).toContainEqual(expect.stringContaining('scope=empresa')));
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('audit-ux §7:277: las pestañas de ámbito miden 44 px por size="lg", sin min-h-11 literal', async () => {
    await renderLoaded();

    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(2);
    tabs.forEach((tab) => {
      expect(tab).toHaveClass('h-11');
      expect(tab).not.toHaveClass('min-h-11');
    });
  });

  it('CA-AUD-06: un H1 y sin párrafos de subtítulo de sección bajo tabs', async () => {
    await renderLoaded();

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Historial de cambios');
    expect(
      screen.queryByText(PLATFORM_UI_COPY.audit.platformSectionSubtitle),
    ).not.toBeInTheDocument();
  });

  it('?tenant= de una empresa que no existe avisa y no muestra el historial de otra', async () => {
    searchParamsMock = new URLSearchParams('scope=empresa&tenant=no-existe');
    tenantListMock.mockImplementation((params: { search?: string }) =>
      Promise.resolve(
        params.search ? [] : [{ id: 't1', name: 'Empresa Uno', slug: 'empresa-uno' }],
      ),
    );
    render(<AuditLogsPage />);

    expect(await screen.findByText(/No encontramos la empresa «no-existe»/)).toBeInTheDocument();
    expect(auditListMock).not.toHaveBeenCalledWith(expect.anything(), 'empresa-uno');
    expect(auditSummaryMock).not.toHaveBeenCalledWith(expect.anything(), 'empresa-uno');
  });

  it('?tenant= de una empresa fuera de la lista se trae por su slug', async () => {
    searchParamsMock = new URLSearchParams('scope=empresa&tenant=suspendida');
    tenantListMock.mockImplementation((params: { search?: string }) =>
      Promise.resolve(
        params.search
          ? [{ id: 't9', name: 'Empresa Suspendida', slug: 'suspendida' }]
          : [{ id: 't1', name: 'Empresa Uno', slug: 'empresa-uno' }],
      ),
    );
    render(<AuditLogsPage />);

    expect(await screen.findByText(/Persona tenant-row eliminó/)).toBeInTheDocument();
    expect(auditListMock).toHaveBeenLastCalledWith(expect.anything(), 'suspendida');
    expect(auditListMock).not.toHaveBeenCalledWith(expect.anything(), 'empresa-uno');
  });

  it('el CSV se nombra con el día de la pantalla, no con el que puso el servidor', async () => {
    mockDownload();
    let downloaded = '';
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloaded = this.download;
    });
    platformExportMock.mockResolvedValue({
      blob: new Blob(['csv']),
      truncated: false,
      filename: 'platform-audit-logs-2001-01-01.csv',
    });
    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'Descargar CSV' }));
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    await waitFor(() => expect(downloaded).toBe(`platform-audit-logs-${today}.csv`));
  });
});
