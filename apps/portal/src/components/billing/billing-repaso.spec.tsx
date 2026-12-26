import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import { randomUUID } from 'node:crypto';
import { useState } from 'react';
import { ToastRegion } from '@iwana/ui';
import type { BillingDocumentResponse, BillingPaymentResponse } from '@iwana/shared';
import { billingApi } from '@/lib/api-client';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { chooseSelectOption } from '@/test-utils/select-option';
import { findInTable, inTable } from '@/test-utils/table-scope';
import { BillingDocumentList } from './BillingDocumentsClient';
import { BillingDocumentTable } from './BillingDocumentTable';
import { BillingPaymentTable } from './BillingPaymentsClient';
import { COURTESY_VOID_REASONS, DOCUMENT_VOID_REASONS, PAYMENT_VOID_REASONS } from './billing-copy';
import { STALE_REASON, useBillingLoad } from './billing-ui';

let searchParams = new URLSearchParams();
jest.mock('next/navigation', () => ({
  useSearchParams: () => searchParams,
  usePathname: () => '/dashboard/billing/documents',
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { replace: jest.fn(), push: jest.fn() });
  })(),
}));
jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client');
  return {
    ...actual,
    billingApi: {
      documents: jest.fn(),
      documentsBySubscriber: jest.fn(),
      document: jest.fn(),
      documentPdf: jest.fn(),
      sendDocumentEmail: jest.fn(),
      voidDocument: jest.fn(),
      voidCourtesy: jest.fn(),
      voidPayment: jest.fn(),
      issue: jest.fn(),
    },
    billingCyclesApi: { list: jest.fn().mockResolvedValue([]) },
  };
});
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: (() => {
    let ctx: Record<string, unknown> | undefined;
    return () => (ctx ??= { hasPermission: () => true });
  })(),
}));

const api = billingApi as unknown as Record<string, jest.Mock>;
const scroll = jest.fn();

const DOCUMENT = {
  id: '11111111-1111-4111-8111-111111111111',
  subscriberId: '55555555-5555-4555-8555-555555555555',
  status: 'EMITIDO',
  number: 'DC-000101',
  dueDate: '2026-11-19',
  periodStart: '2026-10-05',
  periodEnd: '2026-11-04',
  coveredStart: '2026-10-05',
  paymentState: null,
  buyerProtected: false,
  buyerSnapshot: { displayName: 'Titular Sintético de Nombre Largo', rutResponsibilities: [] },
  total: '119.00',
  pendingAmount: '119.00',
  unbilledAdditionalCount: 0,
  blockingReason: null,
  createdAt: '2026-11-05T12:00:00.000Z',
  lines: [],
} as unknown as BillingDocumentResponse;

const PAYMENT = {
  id: '66666666-6666-4666-8666-666666666666',
  subscriberId: DOCUMENT.subscriberId,
  subscriberDisplayName: 'Pagador Sintético',
  method: 'TRANSFERENCIA',
  amount: '119.00',
  paidAt: '2026-11-06',
  status: 'REGISTRADO',
  allocatedAmount: '119.00',
  unallocatedAmount: '0.00',
} as unknown as BillingPaymentResponse;

beforeAll(() => {
  Element.prototype.scrollIntoView = scroll;
  // jsdom no expone crypto.randomUUID; la clave de idempotencia la necesita al anular.
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: randomUUID });
});
beforeEach(() => {
  jest.clearAllMocks();
  searchParams = new URLSearchParams();
});

/** La tabla con datos que se releen un poco después de `onChanged`, como en las pantallas. */
function Reread<T>({
  first,
  next,
  children,
}: {
  first: T[];
  next: T[];
  children: (rows: T[], onChanged: () => void) => React.ReactNode;
}) {
  const [rows, setRows] = useState(first);
  return <>{children(rows, () => void setTimeout(() => setRows(next), 30))}</>;
}

async function confirmVoid(reason: string) {
  await chooseSelectOption('Motivo de anulación', reason);
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar anulación' }));
}

describe('nombre del cliente en celular', () => {
  it.each([
    [
      'facturas',
      <BillingDocumentTable key="d" documents={[DOCUMENT]} onChanged={() => undefined} />,
      'Titular Sintético de Nombre Largo',
    ],
    [
      'pagos',
      <BillingPaymentTable
        key="p"
        payments={[PAYMENT]}
        onChanged={() => undefined}
        showSubscriber
      />,
      'Pagador Sintético',
    ],
  ])('en %s se lee completo en la tarjeta', (_list, element, name) => {
    render(element);
    const card = screen.getByRole('article');
    const node = within(card).getByText(name);
    expect(node).toHaveClass('whitespace-normal', 'wrap-anywhere');
  });
});

describe('avisos pedidos desde una fila', () => {
  const sendRow = () =>
    render(
      <>
        <BillingDocumentTable
          documents={[DOCUMENT]}
          subscriberId={DOCUMENT.subscriberId}
          onChanged={() => undefined}
        />
        <ToastRegion />
      </>,
    );
  const send = () =>
    fireEvent.click(
      inTable().getByRole('button', { name: 'Enviar por correo la factura DC-000101' }),
    );

  it('«Correo enviado» sale como toast, anunciado, sin aviso en línea', async () => {
    api.sendDocumentEmail!.mockResolvedValue({ status: 'ENVIADO' });
    sendRow();
    send();
    const title = await screen.findByText('Correo enviado');
    expect(title.closest('[aria-live="polite"]')).not.toBeNull();
    expect(screen.getAllByText('Correo enviado')).toHaveLength(1);
  });

  it('el rechazo del correo queda en línea y se lleva a la vista sin mover el foco', async () => {
    api.sendDocumentEmail!.mockResolvedValue({ status: 'RECHAZADO', reasonCode: 'SIN_CORREO' });
    sendRow();
    const focused = document.activeElement;
    send();
    await screen.findByText('No se envió el correo');
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    expect(document.activeElement).toBe(focused);
  });

  it('el error del PDF se lleva a la vista', async () => {
    api.documentPdf!.mockRejectedValue(new Error('sin PDF'));
    sendRow();
    fireEvent.click(
      inTable().getByRole('button', { name: 'Descargar PDF de la factura DC-000101' }),
    );
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ block: 'nearest' }));
  });
});

describe('useBillingLoad al releer', () => {
  it('conserva los datos al releer lo mismo y nunca muestra los de otros parámetros', async () => {
    const first = () => Promise.resolve('cliente A');
    let resolve!: (value: string) => void;
    const other = () => new Promise<string>((done) => (resolve = done));
    const { result, rerender } = renderHook(
      ({ load, revision }) => useBillingLoad(load, revision),
      { initialProps: { load: first, revision: 0 } },
    );
    await waitFor(() => expect(result.current.data).toBe('cliente A'));

    rerender({ load: first, revision: 1 });
    expect(result.current).toMatchObject({ data: 'cliente A', loading: false });
    await waitFor(() => expect(result.current.refreshing).toBe(false));

    rerender({ load: other, revision: 1 });
    expect(result.current).toMatchObject({ data: null, loading: true, refreshing: false });
    await act(async () => resolve('cliente B'));
    expect(result.current.data).toBe('cliente B');
  });

  it('si la relectura falla no deja datos viejos en pantalla', async () => {
    const load = jest.fn().mockResolvedValueOnce('antes').mockRejectedValueOnce(new Error('x'));
    const { result } = renderHook(() => useBillingLoad(load));
    await waitFor(() => expect(result.current.data).toBe('antes'));
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.data).toBeNull();
  });
});

describe('foco tras anular', () => {
  it('en facturas vuelve a la fila', async () => {
    api.voidDocument!.mockResolvedValue({});
    render(
      <Reread first={[DOCUMENT]} next={[{ ...DOCUMENT, status: 'ANULADO' as const }]}>
        {(documents, onChanged) => (
          <BillingDocumentTable documents={documents} onChanged={onChanged} />
        )}
      </Reread>,
    );
    const trigger = inTable().getByRole('button', { name: 'Anular la factura DC-000101' });
    trigger.focus();
    fireEvent.click(trigger);
    await confirmVoid(Object.values(DOCUMENT_VOID_REASONS)[0]!);
    await waitFor(() =>
      expect(
        inTable().getByRole('button', { name: 'Ver detalle de la factura DC-000101' }),
      ).toHaveFocus(),
    );
  });

  it('en pagos sin acciones restantes queda en el listado', async () => {
    api.voidPayment!.mockResolvedValue({});
    render(
      <Reread first={[PAYMENT]} next={[{ ...PAYMENT, status: 'ANULADO' as const }]}>
        {(payments, onChanged) => (
          <BillingPaymentTable payments={payments} onChanged={onChanged} showSubscriber />
        )}
      </Reread>,
    );
    const trigger = inTable().getByRole('button', { name: /^Anular el pago del/u });
    trigger.focus();
    fireEvent.click(trigger);
    await confirmVoid(Object.values(PAYMENT_VOID_REASONS)[0]!);
    await waitFor(() =>
      expect(screen.getByRole('group', { name: 'Listado de pagos' })).toHaveFocus(),
    );
  });

  it('anular una cortesía no cierra el detalle y deja el foco en el historial', async () => {
    const courtesy = {
      id: '77777777-7777-4777-8777-777777777777',
      status: 'ACTIVA',
      application: 'AJUSTE_SOBRE_EMITIDO',
      reasonCode: 'OTRO',
      amount: '10.00',
      createdAt: '2026-11-07T12:00:00.000Z',
    };
    const page = { data: [DOCUMENT], meta: { total: 1, capabilities: {} } };
    api.documents!.mockResolvedValueOnce(page).mockReturnValue(new Promise(() => undefined));
    api
      .document!.mockResolvedValueOnce({ ...DOCUMENT, courtesies: [courtesy] })
      .mockResolvedValue({ ...DOCUMENT, courtesies: [{ ...courtesy, status: 'ANULADA' }] });
    api.voidCourtesy!.mockResolvedValue({});
    render(<BillingDocumentList />);
    fireEvent.click(
      await (
        await findInTable()
      ).findByRole('button', {
        name: 'Ver detalle de la factura DC-000101',
      }),
    );
    const panel = await screen.findByRole('dialog', { name: 'DC-000101' });
    const trigger = await within(panel).findAllByRole('button', { name: 'Anular cortesía' });
    trigger[0]!.focus();
    fireEvent.click(trigger[0]!);
    await confirmVoid(Object.values(COURTESY_VOID_REASONS)[0]!);
    await waitFor(() =>
      expect(within(panel).getByRole('heading', { name: 'Cortesías' })).toHaveFocus(),
    );
    // La lista sigue releyendo (no resuelve) y el detalle no se desmontó.
    expect(screen.getByRole('dialog', { name: 'DC-000101' })).toBe(panel);
    expect(api.documents).toHaveBeenCalledTimes(2);
  });
});

describe('mientras se relee no se cambia nada sobre datos viejos', () => {
  it.each([
    ['Anular la factura DC-000101', 'Anular factura DC-000101'],
    ['Otorgar cortesía en la factura DC-000101', 'Otorgar cortesía'],
  ])('«%s» conserva el foco y no abre la confirmación', (action, title) => {
    render(<BillingDocumentTable documents={[DOCUMENT]} onChanged={() => undefined} stale />);
    const button = inTable().getByRole('button', { name: action });
    button.focus();
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription(STALE_REASON);
    expect(button).toHaveFocus();
    expect(screen.queryByRole('dialog', { name: title })).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('en pagos, ni el icono ni el menú de la tarjeta permiten anular', async () => {
    render(
      <BillingPaymentTable payments={[PAYMENT]} onChanged={() => undefined} showSubscriber stale />,
    );
    const icon = inTable().getByRole('button', { name: /^Anular el pago del/u });
    fireEvent.click(icon);
    fireEvent.click(screen.getByRole('button', { name: /^Más acciones del pago del/u }));
    const item = await screen.findByRole('menuitem', { name: 'Anular pago' });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(item).toHaveAccessibleDescription(STALE_REASON);
    fireEvent.click(item);
    expect(screen.queryByRole('dialog', { name: 'Anular pago' })).not.toBeInTheDocument();
  });

  it('tras anular, la lista que aún relee no deja repetir la anulación', async () => {
    api
      .documents!.mockResolvedValueOnce({
        data: [DOCUMENT],
        meta: { total: 1, capabilities: {} },
      })
      .mockReturnValue(new Promise(() => undefined));
    api.voidDocument!.mockResolvedValue({});
    render(<BillingDocumentList />);
    const button = await (
      await findInTable()
    ).findByRole('button', { name: 'Anular la factura DC-000101' });
    button.focus();
    fireEvent.click(button);
    await confirmVoid(Object.values(DOCUMENT_VOID_REASONS)[0]!);
    await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'));
    await waitFor(() => expect(button).toHaveFocus());
    fireEvent.click(button);
    expect(screen.queryByRole('button', { name: 'Confirmar anulación' })).not.toBeInTheDocument();
    expect(api.voidDocument).toHaveBeenCalledTimes(1);
  });
});

describe('mientras se relee la lista no se emite', () => {
  const DRAFT = {
    ...DOCUMENT,
    id: '22222222-2222-4222-8222-222222222222',
    status: 'BORRADOR',
    number: null,
  } as unknown as BillingDocumentResponse;
  const page = {
    data: [DRAFT, DOCUMENT],
    meta: { total: 2, totalPages: 1, page: 1, capabilities: { randomAccess: true } },
  };

  it.each(['icono', 'menú'])(
    '«Emitir» de la fila (%s) y «Emitir N seleccionadas» no envían nada y explican el motivo',
    async (via) => {
      let release!: (value: unknown) => void;
      api
        .documents!.mockResolvedValue(page)
        .mockResolvedValueOnce(page)
        .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
      api.voidDocument!.mockResolvedValue({});
      api.issue!.mockResolvedValue([DRAFT]);
      render(<BillingDocumentList />);

      // Anular otra factura pide releer la lista; la respuesta queda retenida.
      fireEvent.click(
        (await findInTable()).getByRole('button', { name: 'Anular la factura DC-000101' }),
      );
      await confirmVoid(Object.values(DOCUMENT_VOID_REASONS)[0]!);
      await waitFor(() => expect(api.documents).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      fireEvent.click(
        inTable().getByRole('checkbox', { name: 'Seleccionar factura 5 de octubre de 2026' }),
      );

      const bulk = screen.getByRole('button', { name: 'Emitir 1 factura seleccionada' });
      expect(bulk).toHaveAttribute('aria-disabled', 'true');
      expect(bulk).toHaveAccessibleDescription(STALE_REASON);
      fireEvent.click(bulk);

      const rowIssue = async () => {
        if (via === 'icono') return inTable().getByRole('button', { name: 'Emitir' });
        const [trigger] = inTable().getAllByRole('button', {
          name: /^Más acciones de la factura/u,
        });
        fireEvent.click(trigger!);
        return screen.findByRole('menuitem', { name: /^Emitir/u });
      };
      const locked = await rowIssue();
      expect(locked).toHaveAttribute('aria-disabled', 'true');
      expect(locked).toHaveAccessibleDescription(STALE_REASON);
      fireEvent.click(locked);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(api.issue).not.toHaveBeenCalled();

      // Al llegar los datos, vuelve a funcionar.
      await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
      await act(async () => release(page));
      fireEvent.click(await rowIssue());
      fireEvent.click(await screen.findByRole('button', { name: 'Confirmar emisión' }));
      await waitFor(() => expect(api.issue).toHaveBeenCalledTimes(1));
    },
  );
});

describe('aviso de correo y diálogos', () => {
  const rows = () =>
    render(
      <>
        <BillingDocumentTable
          documents={[DOCUMENT]}
          subscriberId={DOCUMENT.subscriberId}
          onChanged={() => undefined}
        />
        <ToastRegion />
      </>,
    );
  const click = (name: string) => fireEvent.click(inTable().getByRole('button', { name }));

  it('abrir un diálogo retira el toast', async () => {
    api.sendDocumentEmail!.mockResolvedValue({ status: 'ENVIADO' });
    rows();
    click('Enviar por correo la factura DC-000101');
    await screen.findByText('Correo enviado');
    click('Anular la factura DC-000101');
    await waitFor(() => expect(screen.queryByText('Correo enviado')).not.toBeInTheDocument());
  });

  it('si el envío termina con el diálogo abierto, el resultado queda en línea y sin toast', async () => {
    let done!: (value: unknown) => void;
    api.sendDocumentEmail!.mockImplementation(() => new Promise((resolve) => (done = resolve)));
    rows();
    click('Enviar por correo la factura DC-000101');
    click('Anular la factura DC-000101');
    await act(async () => done({ status: 'ENVIADO' }));
    const title = await screen.findByText('Correo enviado');
    // En la región viva de los toasts no hay nada: el aviso está en la página.
    expect(title.closest('.fixed[aria-live="polite"]')).toBeNull();
    expect(screen.getAllByText('Correo enviado')).toHaveLength(1);
  });

  it('el rechazo sigue en línea después de abrir un diálogo', async () => {
    api.sendDocumentEmail!.mockResolvedValue({ status: 'RECHAZADO', reasonCode: 'SIN_CORREO' });
    rows();
    click('Enviar por correo la factura DC-000101');
    await screen.findByText('No se envió el correo');
    click('Anular la factura DC-000101');
    expect(screen.getByText('No se envió el correo')).toBeInTheDocument();
  });
});
