import { act, fireEvent, render as renderComponent, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { TooltipProvider } from '@iwana/ui';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { TenantsTable } from './TenantsTable';

const pushMock = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: pushMock,
    replace: jest.fn(),
  }),
}));

const render = (element: ReactElement) =>
  renderComponent(<TooltipProvider>{element}</TooltipProvider>);

describe('Tabla de empresas de plataforma', () => {
  const tenants = [
    {
      id: 'tenant-1',
      name: 'Acme ISP',
      slug: 'acme-isp',
      status: 'ACTIVE' as const,
      createdAt: '2026-05-01T10:00:00.000Z',
    },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('muestra el aviso de iWana en el botón de acciones', async () => {
    render(<TenantsTable tenants={tenants} />);
    const trigger = screen.getByRole('button', { name: 'Abrir menú de acciones' });

    act(() => trigger.focus());

    expect(await screen.findByRole('tooltip')).toHaveTextContent('Abrir menú de acciones');
    expect(trigger).not.toHaveAttribute('title');
  });

  it('muestra el trigger accesible del menú y ejecuta la acción de suspender', () => {
    const onSuspend = jest.fn();

    render(<TenantsTable tenants={tenants} onSuspend={onSuspend} />);

    fireEvent.click(screen.getByRole('button', { name: 'Abrir menú de acciones' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Suspender' }));

    expect(onSuspend).toHaveBeenCalledWith('tenant-1');
  });

  it('usa el botón gobernado para reintentar en estado de error', () => {
    const onRetry = jest.fn();

    render(<TenantsTable tenants={[]} error="Falló la carga" onRetry={onRetry} />);

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(onRetry).toHaveBeenCalled();
  });

  it('permite navegar a configuración desde el menú', () => {
    render(<TenantsTable tenants={tenants} />);

    fireEvent.click(screen.getByRole('button', { name: 'Abrir menú de acciones' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ver configuración' }));

    expect(pushMock).toHaveBeenCalledWith('/tenants/tenant-1/settings');
  });

  it('el nombre es un enlace a la ficha, la fila completa navega y el menú no propaga', () => {
    render(<TenantsTable tenants={tenants} />);

    expect(screen.getByRole('link', { name: 'Acme ISP' })).toHaveAttribute(
      'href',
      '/tenants/tenant-1/settings',
    );
    fireEvent.click(screen.getByText('acme-isp'));
    expect(pushMock).toHaveBeenCalledWith('/tenants/tenant-1/settings');

    pushMock.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menú de acciones' }));
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('muestra empty de primera vez con CTA para registrar empresa', () => {
    render(<TenantsTable tenants={[]} />);

    expect(screen.getByText('Aún no hay empresas registradas')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Registrar primera empresa' })).toHaveAttribute(
      'href',
      '/tenants/new',
    );
  });

  it('CA-EMP-01/02: badge singular y filtro plural sin copy legado', () => {
    render(
      <TenantsTable
        tenants={[
          {
            id: 'tenant-1',
            name: 'Acme ISP',
            slug: 'acme-isp',
            status: 'PROVISIONING',
            createdAt: '2026-05-01T10:00:00.000Z',
          },
          {
            id: 'tenant-2',
            name: 'Andina Net',
            slug: 'andina-net',
            status: 'PROVISIONING_FAILED',
            createdAt: '2026-05-02T10:00:00.000Z',
          },
        ]}
      />,
    );

    expect(screen.getAllByText('En configuración').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Con error').length).toBeGreaterThan(0);
    expect(screen.queryByText('Configurando')).not.toBeInTheDocument();
    expect(screen.queryByText('Configuración fallida')).not.toBeInTheDocument();
    expect(screen.queryByText('Activo')).not.toBeInTheDocument();

    const filter = within(screen.getByRole('group', { name: 'Filtrar por estado' }));
    expect(filter.getByRole('button', { name: 'En configuración' })).toBeInTheDocument();
    expect(filter.getByRole('button', { name: 'Activas' })).toBeInTheDocument();
    expect(filter.getByRole('button', { name: 'Todas' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('CA-EMP-05: placeholder canónico sin identificador/tenant/slug', () => {
    render(<TenantsTable tenants={tenants} />);

    const search = screen.getByRole('searchbox', { name: 'Buscar empresa' });
    expect(search).toHaveAttribute('placeholder', PLATFORM_UI_COPY.tenants.searchPlaceholder);
    expect((search.getAttribute('placeholder') ?? '').toLowerCase()).not.toMatch(
      /identificador|tenant|slug/,
    );
  });

  it('CA-EMP-09: aria-sort en th ordenables y celdas estado/fecha sin onClick', () => {
    render(<TenantsTable tenants={tenants} />);

    const headers = screen.getAllByRole('columnheader');
    const sortable = headers.filter((header) => header.hasAttribute('aria-sort'));
    expect(sortable.length).toBeGreaterThanOrEqual(4);
    expect(sortable.filter((header) => header.getAttribute('aria-sort') !== 'none')).toHaveLength(
      1,
    );

    const row = screen.getByText('Acme ISP').closest('tr');
    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement).getAllByRole('cell');
    const statusCell = cells[1];
    const updatedCell = cells[2];
    const createdCell = cells[3];
    expect(statusCell).toBeDefined();
    expect(updatedCell).toBeDefined();
    expect(createdCell).toBeDefined();
    expect(statusCell?.onclick).toBeNull();
    expect(updatedCell?.onclick).toBeNull();
    expect(createdCell?.onclick).toBeNull();
    expect(createdCell?.querySelector('time')).not.toBeNull();
  });

  it('título Directorio sin párrafo instructivo', () => {
    render(<TenantsTable tenants={tenants} />);

    expect(screen.getByRole('heading', { name: 'Directorio' })).toBeInTheDocument();
    expect(
      screen.queryByText(/Revisa estado, contacto principal y cambios recientes/),
    ).not.toBeInTheDocument();
  });

  it('expone Nueva empresa en el chrome de la tabla', () => {
    render(<TenantsTable tenants={tenants} />);

    expect(screen.getByRole('link', { name: PLATFORM_UI_COPY.tenants.newCompany })).toHaveAttribute(
      'href',
      '/tenants/new',
    );
  });

  it('ordena por columna con el ciclo del DS y vuelve al orden por defecto', () => {
    const onSortChange = jest.fn();
    const { rerender } = render(
      <TenantsTable
        tenants={tenants}
        sortField="createdAt"
        sortDir="desc"
        onSortChange={onSortChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Ordenar por Empresa, ascendente' }));
    expect(onSortChange).toHaveBeenLastCalledWith('name', 'asc');

    rerender(
      <TooltipProvider>
        <TenantsTable
          tenants={tenants}
          sortField="name"
          sortDir="desc"
          onSortChange={onSortChange}
        />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Quitar orden por Empresa' }));
    expect(onSortChange).toHaveBeenLastCalledWith('createdAt', 'desc');
  });

  it('CA-ORD-08 y directorio-ux §7: encabezados de orden, nombre, buscador y chips miden 44 px (lg)', () => {
    render(<TenantsTable tenants={tenants} />);

    const sortButtons = screen
      .getAllByRole('columnheader')
      .filter((header) => header.hasAttribute('aria-sort'))
      .map((header) => within(header).getByRole('button'));
    expect(sortButtons.length).toBeGreaterThanOrEqual(4);
    sortButtons.forEach((button) => {
      expect(button).toHaveClass('h-11');
      expect(button).toHaveClass('min-w-11');
    });
    expect(screen.getByRole('link', { name: 'Acme ISP' })).toHaveClass('min-h-11');
    expect(screen.getByRole('searchbox', { name: 'Buscar empresa' })).toHaveClass('h-11');
    const chips = within(screen.getByRole('group', { name: 'Filtrar por estado' })).getAllByRole(
      'button',
    );
    expect(chips.length).toBeGreaterThanOrEqual(5);
    chips.forEach((chip) => expect(chip).toHaveClass('h-11'));
  });

  it('directorio-ux §7: los chips «Filtros activos» miden 44 px (lg)', () => {
    render(<TenantsTable tenants={tenants} />);

    fireEvent.click(
      within(screen.getByRole('group', { name: 'Filtrar por estado' })).getByRole('button', {
        name: 'Activas',
      }),
    );
    const remove = screen.getByRole('button', { name: /^Quitar filtro: / });
    expect(remove).toHaveClass('size-11');
    expect(remove.parentElement).toHaveClass('h-11');
  });
});
