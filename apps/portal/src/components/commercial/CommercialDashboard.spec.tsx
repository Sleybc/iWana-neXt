import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CommercialDashboard } from './CommercialDashboard';

const mockGetSummary = jest.fn();
let mockAccess = { loading: false, canReadOffers: true };
let mockCanReadTax = true;

jest.mock('@/lib/api-client', () => ({
  commercialApi: { getDashboardSummary: (...args: unknown[]) => mockGetSummary(...args) },
}));
jest.mock('@/components/auth/AuthProvider', () => {
  const auth = { user: { id: 'u1' } };
  return { useAuth: () => auth };
});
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
    mockGetSummary.mockResolvedValue(summary);
  });

  it('pinta las cuatro tarjetas y la cola desde los conteos', async () => {
    render(<CommercialDashboard />);

    expect(await screen.findByText('Planes activos')).toBeInTheDocument();
    expect(screen.getByText('Productos y servicios activos')).toBeInTheDocument();
    expect(screen.getByText('Ofertas en riesgo')).toBeInTheDocument();
    expect(screen.getAllByText('Sin precio vigente').length).toBeGreaterThan(0);
    expect(await screen.findByText(/3 planes sin precio vigente/)).toBeInTheDocument();
    expect(screen.getByText('2 combos por vencer')).toBeInTheDocument();
  });

  it('sin offers.read la tercera tarjeta es «Inactivos» y la cola no nombra ofertas', async () => {
    mockAccess = { loading: false, canReadOffers: false };
    render(<CommercialDashboard />);

    expect(await screen.findByText('Inactivos')).toBeInTheDocument();
    expect(screen.queryByText('Ofertas en riesgo')).not.toBeInTheDocument();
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
    expect(screen.queryByText('De 5 planes del catálogo')).not.toBeInTheDocument();

    resolve(summary);
    expect(await screen.findByText('De 5 planes del catálogo')).toBeInTheDocument();
    expect(screen.queryByText('Cargando el tablero…')).not.toBeInTheDocument();
  });

  it('con los permisos sin resolver sigue cargando aunque el resumen ya llegó', async () => {
    mockAccess = { loading: true, canReadOffers: false };
    render(<CommercialDashboard />);

    await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Cargando el tablero…')).toBeInTheDocument();
    expect(screen.queryByText('De 5 planes del catálogo')).not.toBeInTheDocument();
  });

  it('si falla anuncia el error y no deja cifras de una lectura anterior', async () => {
    mockGetSummary.mockRejectedValue(new Error('x'));
    render(<CommercialDashboard />);

    expect(await screen.findByText('No pudimos cargar el tablero.')).toBeInTheDocument();
    expect(screen.queryByText('De 5 planes del catálogo')).not.toBeInTheDocument();
    expect(screen.queryByText(/Tablero actualizado/)).not.toBeInTheDocument();
  });
});
