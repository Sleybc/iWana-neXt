import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import type { BillingDocumentResponse, BillingPaymentResponse } from '@iwana/shared';
import { inTable } from '@/test-utils/table-scope';
import { BillingDocumentTable } from './BillingDocumentTable';
import { BillingPaymentTable } from './BillingPaymentsClient';

const mockDocumentPdf = jest.fn();
const mockSendDocumentEmail = jest.fn();
const mockSendReceiptEmail = jest.fn();
const mockReceiptPdf = jest.fn();
let mockPermissions = true;

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client');
  return {
    ...actual,
    billingApi: {
      document: () => new Promise(() => undefined),
      documentPdf: (...args: unknown[]) => mockDocumentPdf(...args),
      sendDocumentEmail: (...args: unknown[]) => mockSendDocumentEmail(...args),
      sendReceiptEmail: (...args: unknown[]) => mockSendReceiptEmail(...args),
      receiptPdf: (...args: unknown[]) => mockReceiptPdf(...args),
    },
  };
});

jest.mock('./BillingCourtesyDialog', () => ({
  BillingCourtesyDialog: ({ documentId }: { documentId: string }) => <p>Cortesía {documentId}</p>,
}));

// Referencia estable entre renders, como el hook real (guarda jest-context-mocks-stable).
jest.mock('@/components/access-control/permissions-context', () => {
  const permissions = { hasPermission: () => mockPermissions };
  return { usePermissions: () => permissions };
});

const BASE = {
  id: '11111111-1111-4111-8111-111111111111',
  subscriberId: '55555555-5555-4555-8555-555555555555',
  status: 'EMITIDO',
  number: 'DC-000101',
  issueDate: '2026-11-05',
  dueDate: '2026-11-19',
  paymentState: 'PENDIENTE',
  buyerProtected: false,
  total: '119.00',
  pendingAmount: '119.00',
  blockingReason: null,
  buyerSnapshot: { displayName: 'Titular Sintético' },
} as BillingDocumentResponse;

const REASON = 'Falta tarifa vigente en el catálogo comercial';

const STATES: [string, Partial<BillingDocumentResponse>, string[]][] = [
  [
    'borrador emitible',
    { status: 'BORRADOR', number: null, paymentState: null },
    ['Ver detalle', 'Emitir', 'Otorgar cortesía'],
  ],
  [
    'borrador bloqueado',
    { status: 'BORRADOR', number: null, paymentState: null, blockingReason: 'SIN_PRECIO' },
    ['Ver detalle', 'Emitir', 'Otorgar cortesía'],
  ],
  [
    'emitida pendiente',
    {},
    ['Ver detalle', 'Descargar PDF', 'Enviar por correo', 'Otorgar cortesía', 'Anular factura'],
  ],
  [
    'pagada',
    { paymentState: 'PAGADO', pendingAmount: '0.00' },
    ['Ver detalle', 'Descargar PDF', 'Enviar por correo', 'Anular factura'],
  ],
  [
    'importada',
    { status: 'IMPORTADO', number: null, externalNumber: 'UISP-778' },
    ['Ver detalle', 'Descargar PDF', 'Otorgar cortesía'],
  ],
  ['anulada', { status: 'ANULADO', paymentState: null }, ['Ver detalle']],
];

/** Nombre del icono o botón de la tabla → texto de la acción en el menú. */
const DESKTOP: [RegExp, string][] = [
  [/^Ver detalle de la factura/u, 'Ver detalle'],
  [/^Emitir$/u, 'Emitir'],
  [/^Descargar PDF de la factura/u, 'Descargar PDF'],
  [/^Enviar por correo la factura/u, 'Enviar por correo'],
  [/^Otorgar cortesía en la factura/u, 'Otorgar cortesía'],
  [/^Anular la factura/u, 'Anular factura'],
];

const desktopActions = () =>
  inTable()
    .getAllByRole('button')
    .flatMap((button) => {
      const name = button.getAttribute('aria-label') ?? button.textContent ?? '';
      return DESKTOP.filter(([pattern]) => pattern.test(name)).map(([, text]) => text);
    })
    .sort();

const card = () => within(screen.getByRole('list', { name: /^(Facturas|Pagos registrados)$/u }));
const more = () => card().getByRole('button', { name: /^Más acciones de/u });
const openMenu = () => {
  fireEvent.click(more());
  return within(screen.getByRole('menu'));
};
const menuTexts = (menu: ReturnType<typeof openMenu>) =>
  menu.getAllByRole('menuitem').map((item) => item.getAttribute('aria-label') ?? item.textContent);

function renderDocument(patch: Partial<BillingDocumentResponse> = {}) {
  return render(
    <BillingDocumentTable
      documents={[{ ...BASE, ...patch }]}
      onChanged={jest.fn()}
      subscriberId={BASE.subscriberId}
    />,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPermissions = true;
});

describe('Facturas: la tarjeta móvil y la tabla ofrecen lo mismo', () => {
  it.each(STATES)('%s', (_name, patch, expected) => {
    renderDocument(patch);
    expect(card().getAllByRole('button', { name: /^Más acciones/u })).toHaveLength(1);
    expect(desktopActions()).toEqual([...expected].sort());
    const menu = openMenu();
    expect(menuTexts(menu)).toEqual(expected);
    // Las condiciones de habilitado también coinciden.
    if (expected.includes('Emitir')) {
      const item = menu.getByRole('menuitem', { name: 'Emitir' });
      const button = inTable().getByRole('button', { name: 'Emitir' });
      expect(item.hasAttribute('disabled')).toBe(button.hasAttribute('disabled'));
    }
  });

  it('sin permisos solo quedan la consulta y la descarga', () => {
    mockPermissions = false;
    renderDocument();
    expect(desktopActions()).toEqual(['Descargar PDF', 'Ver detalle']);
    expect(menuTexts(openMenu())).toEqual(['Ver detalle', 'Descargar PDF']);
  });

  it('el «⋯» nombra la factura y el motivo de bloqueo se ve y se anuncia', async () => {
    const { container } = renderDocument({
      status: 'BORRADOR',
      number: null,
      blockingReason: 'SIN_PRECIO',
    });
    expect(more().getAttribute('aria-label')).toBe('Más acciones de la factura Sin periodo');
    expect(card().getByText(REASON)).toBeInTheDocument();
    const item = openMenu().getByRole('menuitem', { name: 'Emitir' });
    expect(item).toBeDisabled();
    expect(item).toHaveAccessibleDescription(REASON);
    expect(item).toHaveTextContent(REASON);
    expect(await axe(screen.getByRole('menu'))).toHaveNoViolations();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('cada opción ejecuta lo suyo', async () => {
    mockDocumentPdf.mockReturnValue(new Promise(() => undefined));
    mockSendDocumentEmail.mockReturnValue(new Promise(() => undefined));
    renderDocument();
    fireEvent.click(openMenu().getByRole('menuitem', { name: 'Descargar PDF' }));
    expect(mockDocumentPdf).toHaveBeenCalledWith(BASE.id);
    fireEvent.click(openMenu().getByRole('menuitem', { name: 'Enviar por correo' }));
    await waitFor(() => expect(mockSendDocumentEmail).toHaveBeenCalledWith(BASE.id));

    // Ocupados: deshabilitados y marcados como tales.
    const menu = openMenu();
    for (const name of ['Descargar PDF', 'Enviar por correo']) {
      expect(menu.getByRole('menuitem', { name })).toBeDisabled();
      expect(menu.getByRole('menuitem', { name })).toHaveAttribute('aria-busy', 'true');
    }
    fireEvent.click(menu.getByRole('menuitem', { name: 'Otorgar cortesía' }));
    expect(screen.getByText(`Cortesía ${BASE.id}`)).toBeInTheDocument();
    fireEvent.click(openMenu().getByRole('menuitem', { name: 'Ver detalle' }));
    expect(screen.getByRole('dialog', { name: 'Factura' })).toBeInTheDocument();
  });

  it.each([
    ['Descargar PDF', mockDocumentPdf],
    ['Enviar por correo', mockSendDocumentEmail],
  ])(
    'con el menú cerrado, «%s» en curso se ve en el «⋯» sin quitarle el foco',
    async (item, api) => {
      let finish: () => void = () => undefined;
      api.mockReturnValue(
        new Promise((_resolve, reject) => (finish = () => reject(new Error('x')))),
      );
      renderDocument();
      const trigger = more();
      fireEvent.click(openMenu().getByRole('menuitem', { name: item }));
      expect(trigger).toHaveAttribute('aria-busy', 'true');
      expect(trigger).toBeEnabled();
      await waitFor(() => expect(trigger).toHaveFocus());
      expect(openMenu().getByRole('menuitem', { name: item })).toBeDisabled();
      fireEvent.click(trigger);
      await act(async () => finish());
      expect(trigger).not.toHaveAttribute('aria-busy');
    },
  );

  it('el número con ayuda puede partir de línea en la tarjeta', () => {
    renderDocument({ number: 'PREFIJOLAR-000123' });
    const hint = card().getByRole('button', { name: /^Consultar número oficial/u });
    expect(within(hint).getByText('PREFIJOLAR-123')).toHaveClass(
      'max-md:break-all',
      'max-md:min-w-0',
    );
  });

  it.each([
    ['Emitir', { status: 'BORRADOR', number: null }, 'Emitir factura'],
    ['Anular factura', {}, 'Anular factura DC-000101'],
  ] as const)('«%s» pide confirmación y al cancelar el foco vuelve al «⋯»', async (...row) => {
    const [item, patch, title] = row;
    renderDocument(patch);
    const trigger = more();
    fireEvent.click(openMenu().getByRole('menuitem', { name: item }));
    const dialog = await screen.findByRole('dialog', { name: title });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('cerrar el menú o el detalle devuelve el foco al «⋯»', async () => {
    renderDocument();
    const trigger = more();
    openMenu();
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    fireEvent.click(openMenu().getByRole('menuitem', { name: 'Ver detalle' }));
    await screen.findByRole('dialog', { name: 'Factura' });
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});

describe('Pagos: la tarjeta móvil solo muestra «⋯»', () => {
  const PAYMENT = {
    id: '66666666-6666-4666-8666-666666666666',
    subscriberId: BASE.subscriberId,
    method: 'TRANSFERENCIA',
    amount: '119.00',
    paidAt: '2026-11-06',
    status: 'REGISTRADO',
  } as BillingPaymentResponse;

  it('ofrece las mismas cuatro acciones que la tabla y ejecuta el detalle y el envío', () => {
    const onOpenDetail = jest.fn();
    mockSendReceiptEmail.mockReturnValue(new Promise(() => undefined));
    render(
      <BillingPaymentTable
        payments={[PAYMENT]}
        onChanged={jest.fn()}
        showReceipt
        onOpenDetail={onOpenDetail}
      />,
    );
    expect(card().getAllByRole('button')).toHaveLength(1);
    // La tabla lleva las dos presentaciones; el ancho deja visible solo una.
    const inRow = inTable().getAllByRole('button');
    expect(inRow.map((button) => button.getAttribute('aria-label'))).toHaveLength(5);
    expect(inRow.filter((button) => button.getAttribute('aria-haspopup') === 'menu')).toHaveLength(
      1,
    );
    expect(menuTexts(openMenu())).toEqual([
      'Ver detalle',
      'Descargar recibo',
      'Enviar recibo',
      'Anular pago',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ver detalle' }));
    expect(onOpenDetail).toHaveBeenCalledWith(PAYMENT);
    fireEvent.click(openMenu().getByRole('menuitem', { name: 'Enviar recibo' }));
    expect(mockSendReceiptEmail).toHaveBeenCalledWith(PAYMENT.id);
    fireEvent.click(openMenu().getByRole('menuitem', { name: 'Anular pago' }));
    expect(screen.getByRole('dialog', { name: 'Anular pago' })).toBeInTheDocument();
  });

  it('«Descargar recibo» en curso se ve en el «⋯»', () => {
    mockReceiptPdf.mockReturnValue(new Promise(() => undefined));
    render(<BillingPaymentTable payments={[PAYMENT]} onChanged={jest.fn()} showReceipt />);
    fireEvent.click(openMenu().getByRole('menuitem', { name: 'Descargar recibo' }));
    expect(more()).toHaveAttribute('aria-busy', 'true');
    expect(more()).toBeEnabled();
  });

  it('sin acciones no pinta «⋯»', () => {
    mockPermissions = false;
    render(<BillingPaymentTable payments={[PAYMENT]} onChanged={jest.fn()} />);
    expect(card().queryByRole('button')).not.toBeInTheDocument();
  });
});
