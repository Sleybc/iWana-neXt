import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import type { BillingDocumentResponse } from '@iwana/shared';
import { billingApi } from '@/lib/api-client';
import { findInTable, inTable } from '@/test-utils/table-scope';
import { BillingDocumentList } from './BillingDocumentsClient';
import { BillingDocumentTable } from './BillingDocumentTable';

const mockReplace = jest.fn();
const mockPush = jest.fn();
let searchParams = new URLSearchParams();

jest.mock('next/navigation', () => ({
  useSearchParams: () => searchParams,
  usePathname: () => '/dashboard/billing/documents',
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { replace: mockReplace, push: mockPush });
  })(),
}));

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client');
  return {
    ...actual,
    billingApi: { documents: jest.fn(), documentsBySubscriber: jest.fn() },
    billingCyclesApi: { list: jest.fn().mockResolvedValue([]) },
    contractsApi: { listBySubscriber: jest.fn() },
  };
});

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: (() => {
    let ctx: Record<string, unknown> | undefined;
    return () => (ctx ??= { hasPermission: () => true });
  })(),
}));

const mockedDocuments = billingApi.documents as jest.Mock;
const mockedBySubscriber = billingApi.documentsBySubscriber as jest.Mock;

function buildDocument(id: string, number: string | null): BillingDocumentResponse {
  return {
    id,
    tenantId: '22222222-2222-4222-8222-222222222222',
    periodId: '33333333-3333-4333-8333-333333333333',
    contractId: '44444444-4444-4444-8444-444444444444',
    subscriberId: '55555555-5555-4555-8555-555555555555',
    status: 'BORRADOR',
    number,
    issueDate: null,
    dueDate: '2026-11-19',
    periodStart: '2026-10-05',
    periodEnd: '2026-11-04',
    coveredStart: '2026-10-05',
    paymentState: null,
    buyerProtected: false,
    subtotal: '100.00',
    taxTotal: '19.00',
    total: '119.00',
    unbilledAdditionalCount: 0,
    blockingReason: null,
    buyerSnapshot: { displayName: 'Titular Sintético', rutResponsibilities: [] },
    createdAt: '2026-11-05T12:00:00.000Z',
    updatedAt: '2026-11-05T12:00:00.000Z',
    lines: [],
    paidAmount: '0.00',
    pendingAmount: '119.00',
  };
}

const EMPTY_PAGE = {
  data: [],
  meta: {
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0,
    hasMore: false,
    mode: 'page',
    nextCursor: null,
    totalIsEstimate: false,
    capabilities: { randomAccess: true, sortableFields: [] },
    sort: null,
  },
};

beforeEach(() => {
  jest.clearAllMocks();
  searchParams = new URLSearchParams();
  window.history.pushState({}, '', '/dashboard/billing/documents');
});

describe('BillingDocumentList — filtros en URL y estados vacíos (CA-UX-FAC-04, 17)', () => {
  it('conserva el filtro de estado de pago en la URL', async () => {
    mockedDocuments.mockResolvedValue(EMPTY_PAGE);
    render(<BillingDocumentList />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pagadas' }));
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    const href = String(mockReplace.mock.calls.at(-1)?.[0] ?? '');
    expect(href).toContain('paymentState=PAGADO');
  });

  it('muestra primera visita con acción de generar cuando no hay filtros', async () => {
    mockedDocuments.mockResolvedValue(EMPTY_PAGE);
    render(<BillingDocumentList />);
    expect(await screen.findByText('Aún no hay facturas')).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'Generar facturas' }).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('muestra sin resultados con limpiar filtros y restaura la URL', async () => {
    searchParams = new URLSearchParams('status=BORRADOR');
    window.history.pushState({}, '', '/dashboard/billing/documents?status=BORRADOR');
    mockedDocuments.mockResolvedValue(EMPTY_PAGE);
    render(<BillingDocumentList />);
    expect(
      await screen.findByText('No encontramos facturas con estos filtros'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Limpiar filtros' })[0]!);
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    const href = String(mockReplace.mock.calls.at(-1)?.[0] ?? '');
    expect(href).toBe('/dashboard/billing/documents');
  });
});

describe('BillingDocumentList — vista por cliente', () => {
  const SUMMARY = {
    subscriberId: '55555555-5555-4555-8555-555555555555',
    displayName: 'Cliente Sintético',
    buyerProtected: false,
    documentCount: 3,
    overdueCount: 2,
    total: '150000.00',
    pendingAmount: '90000.00',
    oldestPendingDueDate: '2026-10-05',
  };

  it('agrupa por cliente con sus filtros y no pide la lista por factura', async () => {
    searchParams = new URLSearchParams('vista=clientes&paymentState=VENCIDO');
    window.history.pushState(
      {},
      '',
      '/dashboard/billing/documents?vista=clientes&paymentState=VENCIDO',
    );
    mockedBySubscriber.mockResolvedValue({
      ...EMPTY_PAGE,
      data: [SUMMARY],
      meta: { ...EMPTY_PAGE.meta, total: 1 },
    });
    render(<BillingDocumentList />);
    const table = await screen.findByRole('region', { name: 'Facturas por cliente' });
    expect(mockedBySubscriber).toHaveBeenCalledWith(
      expect.objectContaining({ paymentState: 'VENCIDO' }),
    );
    expect(mockedDocuments).not.toHaveBeenCalled();
    expect(within(table).getByRole('link', { name: 'Cliente Sintético' })).toBeInTheDocument();
    expect(within(table).getByText('5 oct 2026')).toBeInTheDocument();
    // En esta vista no se busca un cliente puntual.
    expect(screen.queryByLabelText('Buscar cliente')).not.toBeInTheDocument();
  });

  it('«Ver facturas» vuelve a la lista por factura filtrada por ese cliente', async () => {
    searchParams = new URLSearchParams('vista=clientes');
    window.history.pushState({}, '', '/dashboard/billing/documents?vista=clientes');
    mockedBySubscriber.mockResolvedValue({
      ...EMPTY_PAGE,
      data: [SUMMARY],
      meta: { ...EMPTY_PAGE.meta, total: 1 },
    });
    render(<BillingDocumentList />);
    fireEvent.click(
      await (
        await findInTable()
      ).findByRole('button', { name: 'Ver las facturas de Cliente Sintético' }),
    );
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    const href = String(mockReplace.mock.calls.at(-1)?.[0] ?? '');
    expect(href).toContain(`subscriberId=${SUMMARY.subscriberId}`);
    expect(href).not.toContain('vista=clientes');
  });

  it('tras «Ver facturas» el foco pasa a «Por factura»', async () => {
    searchParams = new URLSearchParams('vista=clientes');
    window.history.pushState({}, '', '/dashboard/billing/documents?vista=clientes');
    mockedBySubscriber.mockResolvedValue({
      ...EMPTY_PAGE,
      data: [SUMMARY],
      meta: { ...EMPTY_PAGE.meta, total: 1 },
    });
    mockedDocuments.mockResolvedValue(EMPTY_PAGE);
    const { rerender } = render(<BillingDocumentList />);
    fireEvent.click(
      await (
        await findInTable()
      ).findByRole('button', { name: 'Ver las facturas de Cliente Sintético' }),
    );
    searchParams = new URLSearchParams(`subscriberId=${SUMMARY.subscriberId}`);
    rerender(<BillingDocumentList />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Por factura' })).toHaveFocus());
  });

  const FICHA = `/dashboard/crm/subscribers/${SUMMARY.subscriberId}?tab=facturacion&sub=facturas`;

  async function renderByClient(patch: Partial<typeof SUMMARY> = {}) {
    searchParams = new URLSearchParams('vista=clientes');
    window.history.pushState({}, '', '/dashboard/billing/documents?vista=clientes');
    mockedBySubscriber.mockResolvedValue({
      ...EMPTY_PAGE,
      data: [{ ...SUMMARY, ...patch }],
      meta: { ...EMPTY_PAGE.meta, total: 1 },
    });
    render(<BillingDocumentList />);
    const card = within(await screen.findByRole('list', { name: 'Facturas por cliente' }));
    return { card, table: within(screen.getByRole('table')) };
  }

  it('la tabla y la tarjeta ofrecen las mismas acciones y la ficha es un enlace real', async () => {
    const { card, table } = await renderByClient();
    expect(
      table.getByRole('button', { name: 'Ver las facturas de Cliente Sintético' }),
    ).toBeInTheDocument();
    expect(
      table.getByRole('link', { name: 'Abrir la ficha de Cliente Sintético' }),
    ).toHaveAttribute('href', FICHA);

    const name = card.getByRole('link', { name: 'Cliente Sintético' });
    expect(name).toHaveAttribute('href', FICHA);
    expect(name).toHaveClass('whitespace-normal', 'wrap-anywhere', 'max-md:pointer-coarse:h-auto');
    expect(card.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(card.getByRole('button', { name: 'Más acciones de Cliente Sintético' }));
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual(['Ver facturas', 'Abrir ficha']);
    expect(items[1]).toHaveAttribute('href', FICHA);
    expect(items[1]).toHaveAttribute('target', '_blank');
  });

  it('en la tarjeta «Ver facturas» filtra por el cliente y el foco vuelve al «⋯»', async () => {
    const { card } = await renderByClient();
    const more = card.getByRole('button', { name: 'Más acciones de Cliente Sintético' });
    fireEvent.click(more);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ver facturas' }));
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    expect(String(mockReplace.mock.calls.at(-1)?.[0])).toContain(
      `subscriberId=${SUMMARY.subscriberId}`,
    );
    await waitFor(() => expect(more).toHaveFocus());
  });

  it('con el cliente protegido no hay enlace a la ficha y el «⋯» queda con una acción', async () => {
    const { card, table } = await renderByClient({ buyerProtected: true });
    expect(screen.queryByRole('link', { name: /Cliente Sintético|Abrir la ficha/u })).toBeNull();
    expect(table.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(card.getByRole('button', { name: /^Más acciones de/u }));
    expect(
      within(screen.getByRole('menu'))
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Ver facturas']);
  });
});

describe('BillingDocumentList — diálogo de emisión en lote (spec UX §3)', () => {
  function pageWith(documents: BillingDocumentResponse[]) {
    return {
      data: documents,
      meta: { ...EMPTY_PAGE.meta, total: documents.length },
    };
  }

  it('indica cuántos borradores válidos se emitirán y cuántos deben corregirse', async () => {
    const validA = buildDocument('11111111-1111-4111-8111-111111111111', 'DC-000001');
    const validB = buildDocument('22222222-2222-4222-8222-222222222222', 'DC-000002');
    const blocked = {
      ...buildDocument('33333333-3333-4333-8333-333333333333', 'DC-000003'),
      blockingReason: 'SIN_PRECIO' as const,
    };
    mockedDocuments.mockResolvedValue(pageWith([validA, validB, blocked]));
    render(<BillingDocumentList />);
    fireEvent.click(await (await findInTable()).findByLabelText('Seleccionar factura DC-000001'));
    fireEvent.click(await (await findInTable()).findByLabelText('Seleccionar factura DC-000002'));
    fireEvent.click(await screen.findByRole('button', { name: 'Emitir 2 facturas seleccionadas' }));
    expect(await screen.findByText(/Se emitirán 2 borradores válidos/)).toBeInTheDocument();
    expect(
      screen.getByText(/1 borrador tiene datos incompletos y debe corregirse/),
    ).toBeInTheDocument();
  });

  it('omite la segunda frase cuando no hay borradores bloqueados', async () => {
    mockedDocuments.mockResolvedValue(
      pageWith([
        buildDocument('11111111-1111-4111-8111-111111111111', 'DC-000001'),
        buildDocument('22222222-2222-4222-8222-222222222222', 'DC-000002'),
      ]),
    );
    render(<BillingDocumentList />);
    fireEvent.click(await (await findInTable()).findByLabelText('Seleccionar factura DC-000001'));
    fireEvent.click(await (await findInTable()).findByLabelText('Seleccionar factura DC-000002'));
    fireEvent.click(await screen.findByRole('button', { name: 'Emitir 2 facturas seleccionadas' }));
    expect(await screen.findByText(/Se emitirán 2 borradores válidos/)).toBeInTheDocument();
    expect(screen.queryByText(/datos incompletos/)).not.toBeInTheDocument();
  });
});

describe('BillingDocumentTable — tope de selección en lote (CA-UX-FAC-06)', () => {
  it('deshabilita la casilla 101 cuando ya hay 100 seleccionados', () => {
    const documents = Array.from({ length: 101 }, (_, index) =>
      buildDocument(
        `00000000-0000-4000-8000-0000000000${String(index).padStart(2, '0')}`,
        `DC-${String(index + 1).padStart(6, '0')}`,
      ),
    );
    const selected = new Set(documents.slice(0, 100).map((document) => document.id));
    render(
      <BillingDocumentTable
        documents={documents}
        onChanged={() => undefined}
        selection={selected}
        onSelectionChange={() => undefined}
      />,
    );
    const extra = inTable().getByLabelText('Seleccionar factura DC-000101');
    expect(extra).toBeDisabled();
    expect(
      within(screen.getByRole('table')).getAllByRole('checkbox', { checked: true }),
    ).toHaveLength(100);
  });
});

describe('BillingDocumentTable — ancho de la ficha a 1024 px', () => {
  it('las fechas no se parten y los iconos nunca se apilan', () => {
    render(
      <BillingDocumentTable
        documents={[buildDocument('00000000-0000-4000-8000-000000000001', 'DC-000001')]}
        onChanged={() => undefined}
        subscriberId="55555555-5555-4555-8555-555555555555"
      />,
    );
    expect(inTable().getByText('19 nov 2026')).toHaveClass('whitespace-nowrap');
    expect(inTable().getByText('5 nov 2026')).toHaveClass('whitespace-nowrap');
    const icons = inTable().getByRole('button', { name: /^Ver detalle de la factura/u });
    const menu = inTable().getByRole('button', { name: /^Más acciones de la factura/u });
    expect(icons.closest('.inline-flex.justify-end')).not.toHaveClass('flex-wrap');
    // Uno u otro según el ancho de la tabla: el oculto queda en `display: none`.
    expect(icons.closest('.hidden')).toHaveClass('@min-[52rem]/billing-table:block');
    expect(menu.closest('.\\@min-\\[52rem\\]\\/billing-table\\:hidden')).not.toBeNull();
  });
});
