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

  it('mantiene el campo montado, con foco y texto, mientras recarga la lista', async () => {
    render(<AdditionalServicesPanel canEdit />);
    const input = await screen.findByLabelText('Buscar servicio');
    input.focus();

    // La recarga por el filtro tarda: durante ese lapso no debe desmontarse el bloque de filtros.
    let release: () => void = () => undefined;
    mockGetAdditionalProducts.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({ data: [], meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 } });
        }),
    );
    fireEvent.change(input, { target: { value: 'ant' } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    expect(screen.getByLabelText('Buscar servicio')).toBe(input);
    expect(input).toHaveFocus();
    expect(input).toHaveValue('ant');

    await act(async () => release());
    expect(screen.getByLabelText('Buscar servicio')).toBe(input);
    expect(input).toHaveFocus();
  });

  it('si la recarga falla, conserva los filtros con foco y texto y reintenta con ellos', async () => {
    render(<AdditionalServicesPanel canEdit />);
    const input = await screen.findByLabelText('Buscar servicio');
    input.focus();

    mockGetAdditionalProducts.mockRejectedValueOnce(new Error('boom'));
    fireEvent.change(input, { target: { value: 'ant' } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    expect(await screen.findByText('No fue posible cargar servicios')).toBeInTheDocument();
    expect(screen.getByLabelText('Buscar servicio')).toBe(input);
    expect(input).toHaveFocus();
    expect(input).toHaveValue('ant');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    });

    const retryParams = mockGetAdditionalProducts.mock.calls.at(-1)?.[0];
    expect(retryParams).toMatchObject({ name: 'ant' });
    expect(screen.queryByText('No fue posible cargar servicios')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Buscar servicio')).toBe(input);
    expect(input).toHaveFocus();
    expect(input).toHaveValue('ant');
  });

  it('si la primera carga falla, muestra los filtros y el error con Reintentar', async () => {
    mockGetAdditionalProducts.mockReset();
    mockGetAdditionalProducts.mockRejectedValueOnce(new Error('boom'));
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
    render(<AdditionalServicesPanel canEdit />);

    expect(await screen.findByText('No fue posible cargar servicios')).toBeInTheDocument();
    expect(screen.getByLabelText('Buscar servicio')).toBeInTheDocument();
    expect(screen.queryByText('IP pública')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    });

    expect(await screen.findByText('IP pública')).toBeInTheDocument();
    expect(screen.queryByText('No fue posible cargar servicios')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Buscar servicio')).toBeInTheDocument();
  });
});
