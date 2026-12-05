import { act, fireEvent, screen } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { AdditionalServicesPanel } from './AdditionalServicesPanel';
import { EMPTY_LIST_META } from '@/lib/list-meta';

// Como el router real: `replace` se aplica a la URL un instante después, no en el mismo render.
let urlQuery = 'tab=services';
const listeners = new Set<() => void>();
const parsed = new Map<string, URLSearchParams>();
const mockReplace = jest.fn((href: string) => {
  setTimeout(() => {
    urlQuery = href.split('?')[1] ?? '';
    listeners.forEach((listener) => listener());
  }, 50);
});
const mockGetAdditionalProducts = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { replace: mockReplace });
  })(),
  usePathname: () => '/dashboard/commercial',
  useSearchParams: () => {
    const query = useSyncExternalStore(
      (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      () => urlQuery,
    );
    if (!parsed.has(query)) parsed.set(query, new URLSearchParams(query));
    return parsed.get(query)!;
  },
}));

jest.mock('@/lib/api-client', () => ({
  commercialApi: {
    getAdditionalServices: (...args: unknown[]) => mockGetAdditionalProducts(...args),
  },
  COMMERCIAL_LIST_PAGE_SIZE: 20,
}));

describe('AdditionalServicesPanel — sincronización de filtros con la URL', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    urlQuery = 'tab=services';
    mockGetAdditionalProducts.mockResolvedValue({
      data: [
        {
          id: 'srv-1',
          name: 'IP pública',
          description: 'Servicio recurrente',
          chargeType: 'RECURRING',
          basePrice: 78000,
          installationFee: 0,
          isActive: true,
          createdAt: '2026-05-01T10:00:00.000Z',
          updatedAt: '2026-05-02T11:00:00.000Z',
        },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
  });

  it('conserva lo escrito mientras la URL todavía no refleja el filtro', async () => {
    render(<AdditionalServicesPanel canEdit />);
    const input = await screen.findByLabelText('Buscar servicio');

    fireEvent.change(input, { target: { value: 'ro' } });
    // Un render posterior con la URL aún sin `q` no debe devolver el campo al valor viejo.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(input).toHaveValue('ro');

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(input).toHaveValue('ro');
  });
});
