import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CommercialDashboard } from './CommercialDashboard';
import { setTestCompanyTimeZone } from '@/components/shared/company-zone.test-double';
import { formatInstantTime } from '@/lib/agenda-time';

const mockGetSummary = jest.fn();
let mockAccess = { loading: false, canReadOffers: true };
let mockCanReadTax = true;

jest.mock('@/components/shared/company-zone', () =>
  require('@/components/shared/company-zone.test-double').companyZoneDouble(),
);
jest.mock('@/lib/api-client', () => ({
  commercialApi: { getDashboardSummary: (...args: unknown[]) => mockGetSummary(...args) },
}));
const mockAuth: { user: { id: string; displayName?: string } } = { user: { id: 'u1' } };
jest.mock('@/components/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));
jest.mock('@/components/commercial/commercial-access', () => ({
  useCommercialAccess: () => mockAccess,
  useRulesAccess: () => ({ canReadTax: mockCanReadTax }),
}));

const summary = {
  plansCount: 5,
  activePlansCount: 4,
  productsCount: 6,
  activeProductsCount: 5,
  servicesCount: 3,
  activeServicesCount: 2,
  offersAtRiskCount: 2,
  offersExpiringSoonCount: 2,
  offersNearUseLimitCount: 0,
  missingCurrentPriceCount: 3,
  missingPricePlansCount: 3,
  missingPriceProductsCount: 0,
  missingPriceServicesCount: 0,
  bundlesExpiringSoonCount: 2,
  promotionsExpiringSoonCount: 0,
  activeBundlesWithInactiveItemsCount: 0,
  taxRulesCoverageGapCount: 0,
  attentionItems: [],
};

describe('CommercialDashboard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAccess = { loading: false, canReadOffers: true };
    mockCanReadTax = true;
    mockAuth.user = { id: 'u1' };
    mockGetSummary.mockResolvedValue(summary);
  });

  it('al llegar el nombre de la misma persona no vuelve a pedir ni pierde el foco', async () => {
    const { rerender } = render(<CommercialDashboard />);
    const link = await screen.findByRole('link', { name: /^Ver planes activos/ });
    link.focus();

    mockAuth.user = { id: 'u1', displayName: 'Persona de prueba' };
    rerender(<CommercialDashboard />);

    expect(mockGetSummary).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: /^Ver planes activos/ })).toBe(link);
    expect(link).toHaveFocus();
  });

  it('con otra persona vuelve a pedir el resumen', async () => {
    const { rerender } = render(<CommercialDashboard />);
    await screen.findByText('De 5 del catálogo');

    mockAuth.user = { id: 'u2' };
    rerender(<CommercialDashboard />);

    await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('De 5 del catálogo')).toBeInTheDocument();
  });

  it('si había fallado, al recuperar la sesión la misma persona vuelve a pedir', async () => {
    mockGetSummary.mockRejectedValueOnce(new Error('x'));
    const { rerender } = render(<CommercialDashboard />);
    await screen.findByText('No pudimos cargar el tablero.');

    mockAuth.user = { id: 'u1' };
    rerender(<CommercialDashboard />);

    expect(await screen.findByText('De 5 del catálogo')).toBeInTheDocument();
    expect(mockGetSummary).toHaveBeenCalledTimes(2);
  });

  it('pinta las cuatro tarjetas y la cola desde los conteos', async () => {
    render(<CommercialDashboard />);

    expect(await screen.findByText('Planes activos')).toBeInTheDocument();
    expect(screen.getByText('Productos y servicios')).toBeInTheDocument();
    expect(screen.getByText('Ofertas en riesgo')).toBeInTheDocument();
    expect(screen.getAllByText('Sin precio vigente').length).toBeGreaterThan(0);
    expect(await screen.findByText(/3 planes sin precio vigente/)).toBeInTheDocument();
    expect(screen.getByText('2 combos por vencer')).toBeInTheDocument();
  });

  it('cada tarjeta trae su línea y su reparto, en orden', async () => {
    render(<CommercialDashboard />);
    await screen.findByText('De 5 del catálogo');

    expect(screen.getByText('5 productos activos')).toBeInTheDocument();
    expect(screen.getByText('0 promociones')).toBeInTheDocument();
    expect(screen.getByText('3 planes')).toBeInTheDocument();
    expect(screen.getAllByRole('img').map((bar) => bar.getAttribute('aria-label'))).toEqual([
      'Planes del catálogo: Activos 4, Inactivos 1',
      'Activos por tipo: Productos 5, Servicios 2',
      'Ofertas en riesgo por tipo: Combos 2, Promociones 0',
      'Sin precio vigente por tipo: Planes 3, Productos 0, Servicios 0',
    ]);
  });

  it('solo «Planes activos» enlaza, al listado filtrado por activos', async () => {
    render(<CommercialDashboard />);
    await screen.findByText('De 5 del catálogo');

    const cards = screen.getByRole('group', { name: 'Indicadores del catálogo comercial' });
    const links = within(cards).getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', '/dashboard/commercial?tab=plans&status=ACTIVE');
    expect(links[0]).toHaveAccessibleName(/^Ver planes activos.*Planes activos.*4/);
  });

  it('las líneas respetan el singular y las cifras llevan separador de miles', async () => {
    mockGetSummary.mockResolvedValue({
      ...summary,
      plansCount: 12000,
      activePlansCount: 11000,
      activeProductsCount: 1,
      offersAtRiskCount: 3,
      missingPricePlansCount: 1,
    });
    render(<CommercialDashboard />);

    expect(await screen.findByText('De 12.000 del catálogo')).toBeInTheDocument();
    expect(screen.getByText('11.000')).toBeInTheDocument();
    expect(screen.getByText('1 producto activo')).toBeInTheDocument();
    expect(screen.getByText('1 promoción')).toBeInTheDocument();
    expect(screen.getByText('1 plan')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Planes del catálogo: Activos 11.000, Inactivos 1.000' }),
    ).toBeInTheDocument();
  });

  it('sin offers.read la tercera tarjeta es «Inactivos» y la cola no nombra ofertas', async () => {
    mockAccess = { loading: false, canReadOffers: false };
    render(<CommercialDashboard />);

    expect(await screen.findByText('Inactivos')).toBeInTheDocument();
    expect(screen.queryByText('Ofertas en riesgo')).not.toBeInTheDocument();
    expect(await screen.findByText('1 plan')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Inactivos por tipo: Planes 1, Productos 1, Servicios 1' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/por vencer/)).not.toBeInTheDocument();
  });

  it('sin taxation.read la fila de reglas se pinta sin botón', async () => {
    mockCanReadTax = false;
    mockGetSummary.mockResolvedValue({ ...summary, taxRulesCoverageGapCount: 1 });
    render(<CommercialDashboard />);

    expect(await screen.findByText('Faltan reglas de aplicación de impuestos')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Revisar reglas/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Ver planes: 3 planes/ })).toBeInTheDocument();
  });

  it('si falla ofrece «Volver a cargar» y reintenta', async () => {
    const user = userEvent.setup();
    mockGetSummary.mockRejectedValueOnce(new Error('x'));
    render(<CommercialDashboard />);

    const retry = (await screen.findAllByRole('button', { name: 'Volver a cargar' }))[0]!;
    await user.click(retry);
    await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Planes activos')).toBeInTheDocument();
  });
  it('mientras llega el resumen anuncia la carga y no pinta cifras', async () => {
    let resolve: (value: typeof summary) => void = () => undefined;
    mockGetSummary.mockReturnValue(new Promise((done) => (resolve = done)));
    render(<CommercialDashboard />);

    expect(await screen.findByText('Cargando el tablero…')).toBeInTheDocument();
    expect(screen.queryByText(/Tablero actualizado/)).not.toBeInTheDocument();
    expect(screen.queryByText('De 5 del catálogo')).not.toBeInTheDocument();

    resolve(summary);
    expect(await screen.findByText('De 5 del catálogo')).toBeInTheDocument();
    expect(screen.queryByText('Cargando el tablero…')).not.toBeInTheDocument();
  });

  it('con los permisos sin resolver sigue cargando aunque el resumen ya llegó', async () => {
    mockAccess = { loading: true, canReadOffers: false };
    render(<CommercialDashboard />);

    await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Cargando el tablero…')).toBeInTheDocument();
    expect(screen.queryByText('De 5 del catálogo')).not.toBeInTheDocument();
  });

  it('si falla anuncia el error y no deja cifras de una lectura anterior', async () => {
    mockGetSummary.mockRejectedValue(new Error('x'));
    render(<CommercialDashboard />);

    expect(await screen.findByText('No pudimos cargar el tablero.')).toBeInTheDocument();
    expect(screen.queryByText('De 5 del catálogo')).not.toBeInTheDocument();
    expect(screen.queryByText(/Tablero actualizado/)).not.toBeInTheDocument();
  });
});

describe('hora de la última lectura', () => {
  afterEach(() => {
    jest.useRealTimers();
    setTestCompanyTimeZone(null);
  });

  it('es la de la zona de la empresa, no la del equipo', async () => {
    const now = new Date('2026-12-24T15:05:00Z');
    jest.useFakeTimers({ advanceTimers: true });
    jest.setSystemTime(now);
    setTestCompanyTimeZone('Asia/Tokyo');
    mockGetSummary.mockResolvedValue(summary);
    render(<CommercialDashboard />);

    const expected = `Última lectura a las ${formatInstantTime(now, 'Asia/Tokyo')}`;
    expect((await screen.findAllByText((text) => text.includes(expected))).length).toBeGreaterThan(
      0,
    );
  });
});
