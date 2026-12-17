import { renderHook } from '@testing-library/react';
import { useOfferFilters } from './useOfferFilters';

const mockReplace = jest.fn();
let mockQuery = '';

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { replace: mockReplace });
  })(),
  usePathname: () => '/dashboard/commercial',
  useSearchParams: () => new URLSearchParams(mockQuery),
}));

describe('useOfferFilters', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockQuery = 'tab=promotions';
  });

  it('lee estado y «En riesgo» de la URL', () => {
    mockQuery = 'tab=promotions&state=inactive&status=expiring';
    const { result } = renderHook(() => useOfferFilters());

    expect(result.current.offerState).toBe('inactive');
    expect(result.current.atRisk).toBe(true);
  });

  it('sin parámetros: todas las ofertas y sin «En riesgo»', () => {
    const { result } = renderHook(() => useOfferFilters());

    expect(result.current.offerState).toBe('all');
    expect(result.current.atRisk).toBe(false);
  });

  it('escribe el estado en la URL sin saltar de posición y conserva la pestaña', () => {
    const { result } = renderHook(() => useOfferFilters());

    result.current.setOfferState('active');

    expect(mockReplace).toHaveBeenCalledWith('/dashboard/commercial?tab=promotions&state=active', {
      scroll: false,
    });
  });

  it('«En riesgo» se agrega y se quita sin tocar el estado elegido', () => {
    mockQuery = 'tab=promotions&state=active';
    const { result } = renderHook(() => useOfferFilters());

    result.current.setAtRisk(true);
    expect(mockReplace).toHaveBeenLastCalledWith(
      '/dashboard/commercial?tab=promotions&state=active&status=expiring',
      { scroll: false },
    );

    mockQuery = 'tab=promotions&state=active&status=expiring';
    const again = renderHook(() => useOfferFilters());
    again.result.current.setAtRisk(false);
    expect(mockReplace).toHaveBeenLastCalledWith(
      '/dashboard/commercial?tab=promotions&state=active',
      {
        scroll: false,
      },
    );
  });

  it('limpiar quita estado y «En riesgo» y deja solo la pestaña', () => {
    mockQuery = 'tab=promotions&state=inactive&status=expiring';
    const { result } = renderHook(() => useOfferFilters());

    result.current.clearFilters();

    expect(mockReplace).toHaveBeenCalledWith('/dashboard/commercial?tab=promotions', {
      scroll: false,
    });
  });

  it('sin más parámetros que limpiar, vuelve a la ruta sin «?»', () => {
    mockQuery = 'state=inactive';
    const { result } = renderHook(() => useOfferFilters());

    result.current.clearFilters();

    expect(mockReplace).toHaveBeenCalledWith('/dashboard/commercial', { scroll: false });
  });
});
