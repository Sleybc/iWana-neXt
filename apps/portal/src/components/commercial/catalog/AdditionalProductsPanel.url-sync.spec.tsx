import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, useSyncExternalStore } from 'react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { AdditionalProductsPanel } from './AdditionalProductsPanel';
import { EMPTY_LIST_META } from '@/lib/list-meta';

// Como el router real: `replace` y `push` se aplican a la URL un instante después, en orden de llamada.
let urlQuery = 'tab=products';
let currentHref = '/dashboard/commercial?tab=products';
const navLog: string[] = [];
const listeners = new Set<() => void>();
const parsed = new Map<string, URLSearchParams>();
const pendingNavigations: ReturnType<typeof setTimeout>[] = [];
const applyHref = (href: string) =>
  pendingNavigations.push(
    setTimeout(() => {
      currentHref = href;
      urlQuery = href.split('?')[1] ?? '';
      listeners.forEach((listener) => listener());
    }, 50),
  );
// Una navegación pendiente no debe aplicarse dentro de la prueba siguiente.
afterEach(() => pendingNavigations.splice(0).forEach((timer) => clearTimeout(timer)));
const mockReplace = jest.fn((href: string) => {
  navLog.push(`replace:${href}`);
  applyHref(href);
});
const mockPush = jest.fn((href: string) => {
  navLog.push(`push:${href}`);
  applyHref(href);
});
const mockGetAdditionalProducts = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { replace: mockReplace, push: mockPush });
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
    getAdditionalProducts: (...args: unknown[]) => mockGetAdditionalProducts(...args),
  },
  COMMERCIAL_LIST_PAGE_SIZE: 20,
}));

/** `DataList` duplica el listado bajo `md` (en jsdom las dos vistas están en el árbol): se consulta la tabla. */
const productTable = async () =>
  within(await screen.findByRole('table', { name: 'Productos del catálogo' }));

/** Una pantalla con un enlace a otra ruta: el clic navega (`push`) y desmonta el panel. */
function PanelWithLinkToOtherRoute() {
  const [route, setRoute] = useState<'catalogo' | 'otra'>('catalogo');
  return route === 'catalogo' ? (
    <>
      <AdditionalProductsPanel canEdit />
      <a
        href="/dashboard/otra"
        onClick={(event) => {
          event.preventDefault();
          mockPush('/dashboard/otra');
          setRoute('otra');
        }}
      >
        Ir a otra ruta
      </a>
    </>
  ) : (
    <p>Otra ruta</p>
  );
}

describe('AdditionalProductsPanel — sincronización de filtros con la URL', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    urlQuery = 'tab=products';
    currentHref = '/dashboard/commercial?tab=products';
    navLog.length = 0;
    mockGetAdditionalProducts.mockResolvedValue({
      data: [
        {
          id: 'prod-1',
          name: 'Router WiFi 6',
          description: 'Equipo empresarial',
          category: 'NETWORKING',
          isLoan: false,
          requiresInventory: true,
          isActive: true,
          createdAt: '2026-05-01T10:00:00.000Z',
          updatedAt: '2026-05-02T11:00:00.000Z',
        },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
  });

  it('conserva lo escrito mientras la URL todavía no refleja el filtro', async () => {
    render(<AdditionalProductsPanel canEdit />);
    const input = await screen.findByLabelText('Buscar producto');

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

  it('navegar con un clic antes del debounce no revierte la ruta de destino', async () => {
    const user = userEvent.setup();
    render(<PanelWithLinkToOtherRoute />);
    const input = await screen.findByLabelText('Buscar producto');

    await user.type(input, 'ro');
    await user.click(screen.getByRole('link', { name: 'Ir a otra ruta' }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    expect(screen.getByText('Otra ruta')).toBeInTheDocument();
    // Nada se escribe en la URL después de navegar: el último destino es el que queda.
    expect(navLog.slice(navLog.findIndex((entry) => entry.startsWith('push:')) + 1)).toEqual([]);
    expect(currentHref).toBe('/dashboard/otra');
  });

  it('un desmontaje por navegación sin perder el foco (Atrás) no escribe en la URL', async () => {
    render(<PanelWithLinkToOtherRoute />);
    const input = await screen.findByLabelText('Buscar producto');
    input.focus();

    fireEvent.change(input, { target: { value: 'ro' } });
    // `fireEvent.click` no mueve el foco: el campo se desmonta con texto pendiente y foco.
    fireEvent.click(screen.getByRole('link', { name: 'Ir a otra ruta' }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    expect(navLog).toEqual(['push:/dashboard/otra']);
    expect(currentHref).toBe('/dashboard/otra');
  });

  it('mantiene el campo montado, con foco y texto, mientras recarga la lista', async () => {
    render(<AdditionalProductsPanel canEdit />);
    const input = await screen.findByLabelText('Buscar producto');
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

    expect(screen.getByLabelText('Buscar producto')).toBe(input);
    expect(input).toHaveFocus();
    expect(input).toHaveValue('ant');

    await act(async () => release());
    expect(screen.getByLabelText('Buscar producto')).toBe(input);
    expect(input).toHaveFocus();
  });

  it('si la recarga falla, conserva los filtros con foco y texto y reintenta con ellos', async () => {
    render(<AdditionalProductsPanel canEdit />);
    const input = await screen.findByLabelText('Buscar producto');
    input.focus();

    mockGetAdditionalProducts.mockRejectedValueOnce(new Error('boom'));
    fireEvent.change(input, { target: { value: 'ant' } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    expect(
      await screen.findByText('No fue posible cargar productos adicionales'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Buscar producto')).toBe(input);
    expect(input).toHaveFocus();
    expect(input).toHaveValue('ant');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    });

    const retryParams = mockGetAdditionalProducts.mock.calls.at(-1)?.[0];
    expect(retryParams).toMatchObject({ name: 'ant' });
    expect(
      screen.queryByText('No fue posible cargar productos adicionales'),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText('Buscar producto')).toBe(input);
    expect(input).toHaveFocus();
    expect(input).toHaveValue('ant');
  });

  it('si la primera carga falla, muestra los filtros y el error con Reintentar', async () => {
    mockGetAdditionalProducts.mockReset();
    mockGetAdditionalProducts.mockRejectedValueOnce(new Error('boom'));
    mockGetAdditionalProducts.mockResolvedValue({
      data: [
        {
          id: 'prod-1',
          name: 'Router WiFi 6',
          description: 'Equipo empresarial',
          category: 'NETWORKING',
          isLoan: false,
          requiresInventory: true,
          isActive: true,
          createdAt: '2026-05-01T10:00:00.000Z',
          updatedAt: '2026-05-02T11:00:00.000Z',
        },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    render(<AdditionalProductsPanel canEdit />);

    expect(
      await screen.findByText('No fue posible cargar productos adicionales'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Buscar producto')).toBeInTheDocument();
    expect(screen.queryByText('Router WiFi 6')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    });

    expect(await (await productTable()).findByText('Router WiFi 6')).toBeInTheDocument();
    expect(
      screen.queryByText('No fue posible cargar productos adicionales'),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText('Buscar producto')).toBeInTheDocument();
  });
});
