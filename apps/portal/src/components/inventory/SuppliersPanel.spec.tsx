import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { purchasingApi, type SupplierProfileRecord } from '@/lib/api-client';
import { SuppliersPanel } from './SuppliersPanel';

// Ola 5: la tabla es `Table*` del DS y bajo `md` la misma lista se pinta como `DataList`; en jsdom
// ambas están en el árbol (el CSS oculta una), así que las consultas van dentro de la tabla.
const suppliersTable = () => screen.getByRole('table', { name: 'Proveedores registrados' });

const pushMock = jest.fn();
const replaceMock = jest.fn();
// Referencia estable: `useTableQueryState` depende de `router` y un objeto nuevo en
// cada render recreaba `loadPage` y relanzaba la carga en bucle, con el pager
// deshabilitado durante cada recarga (CI run 42298936387). El router de Next es estable.
const routerMock = { push: pushMock, replace: replaceMock };
let searchParamsMock = new URLSearchParams();

jest.mock('next/navigation', () => ({
  useRouter: () => routerMock,
  usePathname: () => '/dashboard/inventory',
  useSearchParams: () => searchParamsMock,
}));

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    purchasingApi: {
      ...actual.purchasingApi,
      listSuppliers: jest.fn(),
    },
  };
});

const listSuppliersMock = purchasingApi.listSuppliers as jest.Mock;

function buildSupplier(overrides: Partial<SupplierProfileRecord> = {}): SupplierProfileRecord {
  return {
    partyRefId: 'party-001',
    supplierCode: 'PROV-001',
    status: 'ACTIVE',
    purchasingContactName: null,
    purchasingContactEmail: null,
    party: {
      displayName: 'Fibra Andina',
    },
    ...overrides,
  } as SupplierProfileRecord;
}

describe('SuppliersPanel ADR-065', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    pushMock.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    replaceMock.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    Element.prototype.scrollIntoView = jest.fn();
  });

  it('B7: sin permiso de compras el listado vacío no ofrece «Nuevo proveedor»', async () => {
    listSuppliersMock.mockResolvedValue({ data: [], total: 0, page: 1, limit: 20 });
    render(<SuppliersPanel onCreate={jest.fn()} onRowClick={jest.fn()} canManage={false} />);

    expect(await screen.findByText('Sin proveedores registrados')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nuevo proveedor' })).not.toBeInTheDocument();
  });

  it('distingue por código a los proveedores con datos bloqueados', async () => {
    const restricted = (supplierCode: string) =>
      buildSupplier({
        id: supplierCode,
        supplierCode,
        party: { displayName: 'Datos bloqueados', privacyRestricted: true },
      } as Partial<SupplierProfileRecord>);
    listSuppliersMock.mockResolvedValue({
      data: [restricted('PROV-001'), restricted('PROV-002')],
      total: 2,
      page: 1,
      limit: 20,
    });

    render(<SuppliersPanel onCreate={jest.fn()} onRowClick={jest.fn()} />);

    await waitFor(() => expect(suppliersTable()).toHaveTextContent('PROV-002'));
    for (const code of ['PROV-001', 'PROV-002']) {
      expect(
        within(suppliersTable()).getByRole('button', {
          name: `Abrir proveedor Datos bloqueados (${code})`,
        }),
      ).toBeInTheDocument();
    }
  });

  it('lista proveedores con page y sin Cargar más', async () => {
    listSuppliersMock.mockResolvedValue({
      data: [buildSupplier()],
      total: 1,
      page: 1,
      limit: 20,
      meta: {
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
        hasMore: false,
        mode: 'page',
        nextCursor: null,
        capabilities: { randomAccess: true, sortableFields: [] },
      },
    });

    render(<SuppliersPanel onCreate={jest.fn()} onRowClick={jest.fn()} />);

    await waitFor(() => {
      expect(within(suppliersTable()).getByText('Fibra Andina')).toBeInTheDocument();
    });
    expect(listSuppliersMock).toHaveBeenCalledWith({ page: 1, limit: 20 });
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
  });

  it('ADR-065: reemplaza página (conjuntos disjuntos)', async () => {
    const user = userEvent.setup();
    const page1 = Array.from({ length: 20 }, (_, i) =>
      buildSupplier({
        partyRefId: `party-p1-${i}`,
        supplierCode: `PROV-P1-${i}`,
        party: { displayName: `Proveedor P1 ${i}` } as never,
      }),
    );
    const page2 = Array.from({ length: 20 }, (_, i) =>
      buildSupplier({
        partyRefId: `party-p2-${i}`,
        supplierCode: `PROV-P2-${i}`,
        party: { displayName: `Proveedor P2 ${i}` } as never,
      }),
    );

    listSuppliersMock.mockImplementation(async (params?: { page?: number }) => {
      const page = params?.page ?? 1;
      return {
        data: page === 1 ? page1 : page2,
        total: 40,
        page,
        limit: 20,
        meta: {
          total: 40,
          page,
          limit: 20,
          totalPages: 2,
          hasMore: page < 2,
          mode: 'page',
          nextCursor: null,
          capabilities: { randomAccess: true, sortableFields: [] },
        },
      };
    });

    const { rerender } = render(<SuppliersPanel onCreate={jest.fn()} onRowClick={jest.fn()} />);

    await waitFor(() => {
      expect(within(suppliersTable()).getByText('Proveedor P1 0')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Página siguiente' }));
    rerender(<SuppliersPanel onCreate={jest.fn()} onRowClick={jest.fn()} />);

    await waitFor(() => {
      expect(within(suppliersTable()).getByText('Proveedor P2 0')).toBeInTheDocument();
    });
    expect(screen.queryByText('Proveedor P1 0')).not.toBeInTheDocument();
    expect(listSuppliersMock).toHaveBeenCalledWith(expect.objectContaining({ page: 2, limit: 20 }));
  });
  describe('búsqueda y navegación', () => {
    const emptyList = {
      data: [buildSupplier()],
      total: 1,
      page: 1,
      limit: 20,
      meta: {
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
        hasMore: false,
        mode: 'page',
        nextCursor: null,
        capabilities: { randomAccess: true, sortableFields: [] },
      },
    };

    /** Una pantalla con un enlace a otra ruta: el clic navega (`push`) y desmonta el panel. */
    function PanelWithLinkToOtherRoute() {
      const [route, setRoute] = useState<'proveedores' | 'otra'>('proveedores');
      return route === 'proveedores' ? (
        <>
          <SuppliersPanel onCreate={jest.fn()} onRowClick={jest.fn()} />
          <a
            href="/dashboard/otra"
            onClick={(event) => {
              event.preventDefault();
              pushMock('/dashboard/otra');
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

    beforeEach(() => listSuppliersMock.mockResolvedValue(emptyList));

    it('navegar con un clic antes del debounce no revierte la ruta de destino', async () => {
      const user = userEvent.setup();
      render(<PanelWithLinkToOtherRoute />);
      await user.type(await screen.findByLabelText('Buscar proveedor'), 'fib');
      await user.click(screen.getByRole('link', { name: 'Ir a otra ruta' }));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
      });

      expect(screen.getByText('Otra ruta')).toBeInTheDocument();
      // Ningún `replace` llega después del `push`: el destino es la última navegación.
      const calls = [pushMock, replaceMock]
        .flatMap((mock, kind) => mock.mock.invocationCallOrder.map((order) => ({ order, kind })))
        .sort((a, b) => a.order - b.order);
      expect(calls.at(-1)?.kind).toBe(0);
      expect(String(pushMock.mock.calls.at(-1)?.[0])).toBe('/dashboard/otra');
    });

    it('un desmontaje por navegación sin perder el foco (Atrás) no escribe en la URL', async () => {
      render(<PanelWithLinkToOtherRoute />);
      const input = await screen.findByLabelText('Buscar proveedor');
      input.focus();

      fireEvent.change(input, { target: { value: 'fib' } });
      // `fireEvent.click` no mueve el foco: el campo se desmonta con texto pendiente y foco.
      fireEvent.click(screen.getByRole('link', { name: 'Ir a otra ruta' }));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
      });

      expect(replaceMock).not.toHaveBeenCalled();
    });
  });
});
