import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import type { BillingDocumentResponse } from '@iwana/shared';
import { ApiError } from '@/lib/api-client';
import { inTable } from '@/test-utils/table-scope';
import { BillingDocumentTable } from './BillingDocumentTable';
import { PROTECTED_LABEL, PROTECTED_NOTICE, additionalNotice } from './billing-copy';

const mockDocument = jest.fn();
const mockDocumentPdf = jest.fn();
let mockCanReadDocument = true;

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client');
  return {
    ...actual,
    ApiError: actual.ApiError,
    billingApi: {
      document: (...args: unknown[]) => mockDocument(...args),
      documentPdf: (...args: unknown[]) => mockDocumentPdf(...args),
      issue: jest.fn(),
      voidDocument: jest.fn(),
    },
  };
});

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: (() => {
    let ctx: Record<string, unknown> | undefined;
    return () =>
      (ctx ??= {
        hasPermission: (key: string) =>
          key === 'crm.subscribers.document.read' ? mockCanReadDocument : true,
      });
  })(),
}));

const BASE: BillingDocumentResponse = {
  id: '11111111-1111-4111-8111-111111111111',
  tenantId: '22222222-2222-4222-8222-222222222222',
  periodId: '33333333-3333-4333-8333-333333333333',
  contractId: '44444444-4444-4444-8444-444444444444',
  subscriberId: '55555555-5555-4555-8555-555555555555',
  status: 'EMITIDO',
  number: 'DC-000101',
  issueDate: '2026-11-05',
  dueDate: '2026-11-19',
  periodStart: '2026-10-05',
  periodEnd: '2026-11-04',
  coveredStart: '2026-10-05',
  paymentState: 'PENDIENTE',
  buyerProtected: false,
  subtotal: '100.00',
  taxTotal: '19.00',
  total: '119.00',
  unbilledAdditionalCount: 0,
  blockingReason: null,
  buyerSnapshot: {
    displayName: 'Titular Sintético',
    documentType: 'NIT',
    documentNumber: '900000001',
    address: 'Calle Sintética 1',
    rutResponsibilities: ['R-99-PN'],
  },
  issuerSnapshot: { legalName: 'Operador Sintético', nit: '900000000' },
  createdAt: '2026-11-05T12:00:00.000Z',
  updatedAt: '2026-11-05T12:00:00.000Z',
  lines: [],
  paidAmount: '0.00',
  pendingAmount: '119.00',
};

function renderTable(documents: BillingDocumentResponse[]) {
  return render(<BillingDocumentTable documents={documents} onChanged={() => undefined} />);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCanReadDocument = true;
});

describe('BillingDocumentTable (CA-UX-FAC-05, 07, 13)', () => {
  it('oculta al adquirente con la máscara legal sin intentar reconstruirlo', () => {
    renderTable([{ ...BASE, buyerProtected: true }]);
    const cells = screen.getAllByText(PROTECTED_LABEL);
    expect(cells.length).toBeGreaterThan(0);
    expect(screen.queryByText('Titular Sintético')).not.toBeInTheDocument();
  });

  it.each([
    ['PAGADO', 'Pagada'],
    ['PARCIAL', 'Pago parcial'],
    ['PENDIENTE', 'Pendiente'],
    ['VENCIDO', 'Vencida'],
    ['SIN_DOCUMENTO', 'Sin factura'],
  ] as const)('muestra la píldora de estado de pago %s', (state, label) => {
    renderTable([{ ...BASE, paymentState: state }]);
    expect(inTable().getByText(label)).toBeInTheDocument();
  });

  it('un borrador sin estado de pago muestra «Borrador» en la columna única de estado', () => {
    // Estado y estado de pago son una sola columna (decisión del usuario 2026-11-14).
    renderTable([{ ...BASE, status: 'BORRADOR', paymentState: null, number: null }]);
    expect(inTable().getByText('Sin número')).toBeInTheDocument();
    expect(inTable().getByText('Borrador')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Estado de pago' })).not.toBeInTheDocument();
  });

  it('en la ficha omite Cliente, acorta número y fechas y une los estados', () => {
    render(
      <BillingDocumentTable
        documents={[
          {
            ...BASE,
            number: 'DC-000002',
            issueDate: '2026-11-13',
            dueDate: '2026-11-27',
            paymentState: 'PAGADO',
          },
        ]}
        onChanged={jest.fn()}
        subscriberId={BASE.subscriberId}
      />,
    );
    expect(screen.queryByRole('columnheader', { name: 'Cliente' })).not.toBeInTheDocument();
    expect(inTable().getByText('DC-2')).toBeInTheDocument();
    const numberHint = 'Consultar número oficial de factura DC-000002';
    fireEvent.click(inTable().getByRole('button', { name: numberHint }));
    expect(screen.getByRole('dialog', { name: numberHint })).toHaveTextContent('DC-000002');
    expect(inTable().getByText('13 nov 2026')).toBeInTheDocument();
    expect(inTable().getByText('27 nov 2026')).toBeInTheDocument();
    expect(inTable().getByText('Pagada')).toBeInTheDocument();
    expect(screen.queryByText('Emitida')).not.toBeInTheDocument();
    // El nombre accesible conserva el número oficial.
    expect(
      inTable().getByRole('button', { name: 'Ver detalle de la factura DC-000002' }),
    ).toBeInTheDocument();
  });

  it('sin borradores seleccionables no muestra la columna de casillas', () => {
    render(
      <BillingDocumentTable
        documents={[{ ...BASE, number: 'DC-000003' }]}
        onChanged={jest.fn()}
        selection={new Set()}
        onSelectionChange={jest.fn()}
      />,
    );
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Cliente' })).toBeInTheDocument();
  });

  it('deshabilita la emisión del borrador y permite abrir el motivo', () => {
    renderTable([
      {
        ...BASE,
        status: 'BORRADOR',
        number: null,
        paymentState: null,
        blockingReason: 'SIN_PRECIO',
        buyerProtected: false,
      },
    ]);
    expect(
      inTable().getByText('Falta tarifa vigente en el catálogo comercial'),
    ).toBeInTheDocument();
    expect(inTable().getByRole('button', { name: 'Emitir' })).toBeDisabled();
    const reason = inTable().getByRole('button', {
      name: /^Por qué no se puede emitir la factura/u,
    });
    fireEvent.click(reason);
    expect(
      screen.getByRole('dialog', { name: /^Por qué no se puede emitir la factura/u }),
    ).toHaveTextContent('Falta tarifa vigente en el catálogo comercial');
  });

  it('muestra el aviso de adicionales sin cobrar en el detalle', async () => {
    mockDocument.mockResolvedValue({ ...BASE, unbilledAdditionalCount: 2 });
    renderTable([{ ...BASE, unbilledAdditionalCount: 2 }]);
    fireEvent.click(inTable().getByRole('button', { name: /^Ver detalle de la factura/u }));
    await waitFor(() => expect(screen.getByText(additionalNotice(2))).toBeInTheDocument());
  });

  it('cerrar el diálogo de cortesía devuelve el foco a «Otorgar cortesía» y deja el detalle abierto (§3.16, req. 4)', async () => {
    mockDocument.mockResolvedValue(BASE);
    renderTable([BASE]);
    fireEvent.click(inTable().getByRole('button', { name: /^Ver detalle de la factura/u }));
    const grant = await screen.findByRole('button', { name: 'Otorgar cortesía' });
    fireEvent.click(grant);
    const dialog = await screen.findByRole('dialog', { name: 'Otorgar cortesía' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Cancelar' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Otorgar cortesía' })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Otorgar cortesía' })).toHaveFocus();
  });

  it('muestra el aviso de custodia en el detalle sin revelar el nombre', async () => {
    mockDocument.mockResolvedValue({ ...BASE, buyerProtected: true });
    renderTable([{ ...BASE, buyerProtected: true }]);
    fireEvent.click(inTable().getByRole('button', { name: /^Ver detalle de la factura/u }));
    await waitFor(() => expect(screen.getByText(PROTECTED_NOTICE)).toBeInTheDocument());
    expect(screen.queryByText('Titular Sintético')).not.toBeInTheDocument();
  });

  it('sin permiso de documento muestra «Restringido por tu rol» en lugar del número enmascarado', async () => {
    mockCanReadDocument = false;
    const masked = { ...BASE.buyerSnapshot!, documentNumber: '••••••0001' };
    mockDocument.mockResolvedValue({ ...BASE, buyerSnapshot: masked });
    renderTable([{ ...BASE, buyerSnapshot: masked }]);
    fireEvent.click(inTable().getByRole('button', { name: /^Ver detalle de la factura/u }));
    await waitFor(() => expect(screen.getByText('Restringido por tu rol')).toBeInTheDocument());
    expect(screen.queryByText('••••••0001')).not.toBeInTheDocument();
  });

  it('con permiso de documento muestra la identificación como llega', async () => {
    mockDocument.mockResolvedValue(BASE);
    renderTable([BASE]);
    fireEvent.click(inTable().getByRole('button', { name: /^Ver detalle de la factura/u }));
    await waitFor(() => expect(screen.getByText('900000001')).toBeInTheDocument());
    expect(screen.queryByText('Restringido por tu rol')).not.toBeInTheDocument();
  });

  it('muestra el texto de auditoría no disponible ante el 503 de custodia', async () => {
    mockDocument.mockRejectedValue(
      new ApiError(503, 'PRIVACY_AUDIT_UNAVAILABLE', 'No fue posible auditar.'),
    );
    renderTable([{ ...BASE }]);
    fireEvent.click(inTable().getByRole('button', { name: /^Ver detalle de la factura/u }));
    await waitFor(() =>
      expect(
        screen.getByText(
          'No fue posible auditar la consulta de datos protegidos. Por seguridad, la información permanece oculta.',
        ),
      ).toBeInTheDocument(),
    );
  });
});

describe('BillingDocumentTable — línea de instalación (fase 2, CA-4/CA-5)', () => {
  it('muestra el tipo «Instalación» y el descuento por permanencia de la descripción', async () => {
    const line = {
      id: '66666666-6666-4666-8666-666666666666',
      documentId: BASE.id,
      kind: 'INSTALACION' as const,
      description: 'Instalación (cargo $ 120.000, descuento por permanencia $ 120.000)',
      quantity: '1.0000',
      unitPrice: '120000.00',
      baseAmount: '0.00',
      taxAmount: '0.00',
      total: '0.00',
      vatTreatment: 'GRAVADO',
      vatRate: '19.0000',
      position: 1,
    };
    mockDocument.mockResolvedValue({ ...BASE, lines: [line] });
    renderTable([BASE]);
    fireEvent.click(inTable().getByRole('button', { name: /^Ver detalle de la factura/u }));
    expect(await screen.findByText('Instalación')).toBeInTheDocument();
    expect(screen.getByText(/descuento por permanencia/)).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Tipo' })).toBeInTheDocument();
  });

  it('ofrece «Descargar PDF» para un histórico importado, sin anular', () => {
    renderTable([
      {
        ...BASE,
        status: 'IMPORTADO',
        number: null,
        externalNumber: 'UISP-778',
        periodId: null,
        periodStart: null,
        periodEnd: null,
        coveredStart: null,
      } as BillingDocumentResponse,
    ]);
    expect(inTable().getByText('UISP-778')).toBeInTheDocument();
    expect(
      inTable().getByRole('button', { name: /^Descargar PDF de la factura/u }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Anular la factura/u })).not.toBeInTheDocument();
  });
});
