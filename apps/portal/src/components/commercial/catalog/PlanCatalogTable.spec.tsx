import { fireEvent, screen, within } from '@testing-library/react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import type { ComponentProps } from 'react';
import { InstallationRule, NetworkType } from '@iwana/shared';
import { PlanCatalogTable } from './PlanCatalogTable';
import type { PlanCatalogItem } from '@/lib/api-client';
import { PLAN_CATALOG_COLUMNS_STORAGE_KEY } from './plan-catalog-columns';

function mockMatchMediaSmUp(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: query.includes('640') ? matches : false,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }),
  });
}

function buildPlan(overrides: Partial<PlanCatalogItem> = {}): PlanCatalogItem {
  return {
    id: 'plan-1',
    name: 'Hogar 300',
    technology: 'GPON',
    installationRule: InstallationRule.ON_DEMAND,
    downloadSpeedMbps: 300,
    uploadSpeedMbps: 300,
    basePrice: 89900,
    installationFee: 50000,
    currentPrice: '89900',
    vatConcept: null,
    networkType: NetworkType.FIXED,
    isActive: true,
    createdAt: '2026-05-01T10:00:00.000Z',
    updatedAt: '2026-05-02T11:00:00.000Z',
    ...overrides,
  };
}

/** `DataList` duplica el listado bajo `md` (en jsdom las dos vistas están en el árbol): se consulta la tabla. */
const planTable = () => screen.getByRole('table', { name: 'Planes del catálogo' });

function renderTable(overrides: Partial<ComponentProps<typeof PlanCatalogTable>> = {}) {
  const props: ComponentProps<typeof PlanCatalogTable> = {
    canOpen: true,
    readOnly: false,
    canCreate: true,
    isLoading: false,
    totalPlans: 1,
    filteredPlans: [buildPlan()],
    searchValue: '',
    statusFilter: 'ALL',
    missingPriceFilter: false,
    missingVatConceptFilter: false,
    hasActiveFilters: false,
    page: 1,
    pageCount: 1,
    from: 1,
    to: 1,
    pageSize: 20,
    onPageChange: jest.fn(),
    onPageSizeChange: jest.fn(),
    onUpdateFilters: jest.fn(),
    onClearFilters: jest.fn(),
    onOpenCreate: jest.fn(),
    onOpenEdit: jest.fn(),
    ...overrides,
  };

  return { ...render(<PlanCatalogTable {...props} />), props };
}

describe('PlanCatalogTable', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockMatchMediaSmUp(true);
  });

  it('muestra empty state de primera vez con CTA Nuevo plan', () => {
    const { props } = renderTable({
      filteredPlans: [],
      totalPlans: 0,
      hasActiveFilters: false,
    });

    expect(screen.getByText('Sin planes registrados')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cargar más/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Nuevo plan' })[0]!);
    expect(props.onOpenCreate).toHaveBeenCalled();
  });

  it('distingue el vacío filtrado del de primera vez', () => {
    const { props } = renderTable({
      filteredPlans: [],
      totalPlans: 0,
      hasActiveFilters: true,
      searchValue: 'sin-match',
    });

    expect(screen.getByText('No hay planes para los filtros seleccionados')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Limpiar filtros' })[0]!);
    expect(props.onClearFilters).toHaveBeenCalled();
  });

  it('muestra pager numerado y no Cargar más', () => {
    renderTable({
      filteredPlans: [buildPlan(), buildPlan({ id: 'plan-2', name: 'Hogar 600' })],
      totalPlans: 45,
      page: 1,
      pageCount: 3,
      from: 1,
      to: 20,
      pageSize: 20,
    });

    expect(screen.getByRole('navigation', { name: /Paginación de planes/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Página siguiente' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cargar más/i })).not.toBeInTheDocument();
    expect(screen.getAllByText(/Mostrando 1–20 de 45 planes/).length).toBeGreaterThan(0);
  });

  it('llama a onPageChange al pulsar Siguiente', () => {
    const onPageChange = jest.fn();
    renderTable({
      filteredPlans: [buildPlan()],
      totalPlans: 45,
      page: 1,
      pageCount: 3,
      from: 1,
      to: 20,
      onPageChange,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Página siguiente' }));
    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it('no monta pie cuando el total es 0', () => {
    renderTable({
      filteredPlans: [],
      totalPlans: 0,
      hasActiveFilters: true,
      page: 1,
      pageCount: 1,
      from: 0,
      to: 0,
    });

    expect(screen.queryByRole('navigation', { name: /Paginación/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Mostrando/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cargar más/i })).not.toBeInTheDocument();
  });

  it('coloca búsqueda, chips de estado y marcas en la barra del listado y Columnas debajo', () => {
    const { props } = renderTable({
      filteredPlans: [buildPlan()],
      totalPlans: 1,
    });

    const search = screen.getByLabelText('Buscar plan por nombre');
    const mark = screen.getByRole('button', { name: 'Sin precio vigente' });
    const columns = screen.getByRole('button', { name: 'Columnas de la tabla' });

    // Los chips de estado no llevan conteos y «Todos» está marcado.
    expect(screen.getByRole('button', { name: 'Todos' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Activos' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByRole('button', { name: 'Inactivos' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    // Las marcas de datos pendientes son interruptores aparte, con su propio grupo.
    expect(mark).toHaveAttribute('aria-pressed', 'false');
    expect(mark.parentElement).toHaveAttribute('role', 'group');
    expect(mark.parentElement).toHaveAccessibleName('Filtrar por datos pendientes');
    expect(columns.closest('table')).toBeNull();
    expect(search.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mark.compareDocumentPosition(columns) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Plan' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Descripción' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Inactivos' }));
    expect(props.onUpdateFilters).toHaveBeenCalledWith({ status: 'INACTIVE' });
    fireEvent.click(mark);
    expect(props.onUpdateFilters).toHaveBeenCalledWith({
      missingPrice: true,
      missingVatConcept: false,
    });
  });

  it('el nombre abre el panel, sin columna de acciones ni lápiz', () => {
    const { props } = renderTable();

    expect(screen.queryByRole('columnheader', { name: 'Acciones' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Editar plan/ })).not.toBeInTheDocument();
    fireEvent.click(within(planTable()).getByRole('button', { name: /Hogar 300/ }));
    expect(props.onOpenEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'plan-1' }));
  });

  it('el enlace del nombre es un enlace suelto: 44 px con puntero grueso, no «inline»', () => {
    renderTable();
    const link = within(planTable()).getByRole('button', { name: /Hogar 300/ });
    expect(link.className).toContain('pointer-coarse:min-h-11');
    expect(link.className).not.toContain('pointer-coarse:h-auto');
  });

  it('con canOpen=false el nombre es texto y no hay enlace', () => {
    renderTable({ canOpen: false });
    expect(within(planTable()).getByText('Hogar 300')).toBeInTheDocument();
    expect(
      within(planTable()).queryByRole('button', { name: /Hogar 300/ }),
    ).not.toBeInTheDocument();
  });

  it('sin edición el enlace dice «Ver» y sin ninguna clave el nombre es texto', () => {
    renderTable({ readOnly: true });
    expect(within(planTable()).getByRole('button', { name: /Ver el plan/ })).toBeInTheDocument();
  });

  it('«Contratos activos» muestra el número y «Sin dato» si no hay conteo; nunca 0', () => {
    renderTable({
      filteredPlans: [
        buildPlan({ activeContractsCount: 1200 }),
        buildPlan({ id: 'plan-2', name: 'Hogar 600', activeContractsCount: null }),
      ],
      totalPlans: 2,
    });

    expect(screen.getByRole('columnheader', { name: 'Contratos activos' })).toBeInTheDocument();
    expect(within(planTable()).getByText('1.200')).toBeInTheDocument();
    expect(within(planTable()).getByText('Sin dato')).toBeInTheDocument();
  });

  it('no muestra Descripción por defecto si no hay dato y la suma al marcarla', async () => {
    renderTable({
      filteredPlans: [buildPlan({ description: null })],
      totalPlans: 1,
    });

    expect(screen.queryByRole('columnheader', { name: 'Descripción' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Columnas de la tabla' }));
    const descriptionItem = await screen.findByRole('menuitem', { name: /Descripción/ });
    fireEvent.click(descriptionItem);

    expect(screen.getByRole('columnheader', { name: 'Descripción' })).toBeInTheDocument();
    expect(within(planTable()).getByText('—')).toBeInTheDocument();
    expect(window.localStorage.getItem(PLAN_CATALOG_COLUMNS_STORAGE_KEY)).toContain(
      '"description":true',
    );
  });

  it('oculta la sublínea de tecnología bajo el nombre cuando la columna Tecnología está visible', async () => {
    renderTable({
      filteredPlans: [buildPlan({ technology: 'GPON' })],
      totalPlans: 1,
    });

    expect(screen.getByRole('columnheader', { name: 'Tecnología' })).toBeInTheDocument();
    const nameCell = within(planTable()).getByText('Hogar 300').closest('td');
    expect(nameCell).toBeTruthy();
    expect(nameCell).not.toHaveTextContent('GPON');
    expect(within(planTable()).getByText('GPON')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Columnas de la tabla' }));
    const technologyItem = await screen.findByRole('menuitem', { name: /Tecnología/ });
    fireEvent.click(technologyItem);

    expect(screen.queryByRole('columnheader', { name: 'Tecnología' })).not.toBeInTheDocument();
    expect(within(planTable()).getByText('Hogar 300').closest('td')).toHaveTextContent('GPON');
  });

  it('mantiene el pager y no muestra Cargar más con el menú de columnas', () => {
    renderTable({
      filteredPlans: [buildPlan(), buildPlan({ id: 'plan-2', name: 'Hogar 600' })],
      totalPlans: 45,
      page: 1,
      pageCount: 3,
      from: 1,
      to: 20,
      pageSize: 20,
    });

    expect(screen.getByRole('button', { name: 'Columnas de la tabla' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: /Paginación de planes/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cargar más/i })).not.toBeInTheDocument();
  });

  it('sin sortableFields no inventa encabezados ordenables', () => {
    renderTable({
      filteredPlans: [buildPlan()],
      totalPlans: 1,
    });

    expect(screen.queryByRole('button', { name: /Ordenar por/i })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Plan' })).toBeInTheDocument();
  });

  it('con sortableFields hace clic en Plan y cicla el orden', () => {
    const onSortChange = jest.fn();
    renderTable({
      filteredPlans: [buildPlan()],
      totalPlans: 1,
      sortableFields: ['name', 'isActive'],
      activeSort: null,
      onSortChange,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Ordenar por Plan, ascendente' }));
    expect(onSortChange).toHaveBeenLastCalledWith({ by: 'name', dir: 'asc' });
    expect(screen.queryByRole('button', { name: /Ordenar por Acciones/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Columnas de la tabla' })).toBeInTheDocument();
  });

  it('con orden activo en Plan anuncia el siguiente paso descendente', () => {
    const onSortChange = jest.fn();
    renderTable({
      filteredPlans: [buildPlan()],
      totalPlans: 1,
      sortableFields: ['name'],
      activeSort: { by: 'name', dir: 'asc' },
      onSortChange,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Ordenar por Plan, descendente' }));
    expect(onSortChange).toHaveBeenLastCalledWith({ by: 'name', dir: 'desc' });
  });

  it('alinea a la derecha solo las cifras (precio y contratos) y deja el resto a la izquierda', () => {
    renderTable({
      filteredPlans: [buildPlan()],
      totalPlans: 1,
      sortableFields: ['name', 'downloadSpeedMbps', 'basePrice', 'technology'],
      activeSort: null,
      onSortChange: jest.fn(),
    });

    const speedHead = screen.getByRole('columnheader', { name: /Velocidad/i });
    const priceHead = screen.getByRole('columnheader', { name: /Precio mensual/i });
    const techHead = screen.getByRole('columnheader', { name: /Tecnología/i });

    expect(speedHead.className).not.toContain('text-right');
    expect(techHead.className).not.toContain('text-right');
    expect(priceHead.className).toContain('text-right');
  });

  it('CA-ORD-08: los botones de orden miden 44 px (lg) con cualquier puntero', () => {
    renderTable({
      filteredPlans: [buildPlan()],
      totalPlans: 1,
      sortableFields: ['name', 'isActive'],
      activeSort: null,
      onSortChange: jest.fn(),
    });

    const buttons = within(planTable()).getAllByRole('button', { name: /^Ordenar por / });
    expect(buttons).toHaveLength(2);
    buttons.forEach((button) => expect(button).toHaveClass('h-11', 'min-w-11'));
  });
});
