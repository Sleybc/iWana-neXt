import { randomUUID } from 'node:crypto';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { BillingAccountStatement } from '@iwana/shared';
import { ApiError, billingApi } from '@/lib/api-client';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { chooseSelectOption } from '@/test-utils/select-option';
import { BillingPaymentDialog } from './BillingPaymentDialog';
import { PAYMENT_METHODS } from './billing-copy';
import { STALE_REASON } from './billing-ui';

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client');
  return {
    ...actual,
    billingApi: { registerPayment: jest.fn(), withholdingOptions: jest.fn(), statement: jest.fn() },
    tenantSelfApi: {
      getSettings: jest.fn().mockResolvedValue({ timezone: 'America/Bogota' }),
    },
  };
});
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: (() => {
    let ctx: Record<string, unknown> | undefined;
    return () => (ctx ??= { hasPermission: () => true });
  })(),
}));

const SUBSCRIBER = '55555555-5555-4555-8555-555555555555';

function statement(number: string, pending: string): BillingAccountStatement {
  return {
    subscriberId: SUBSCRIBER,
    payments: [],
    documents: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        status: 'EMITIDO',
        number,
        dueDate: '2026-11-19',
        subtotal: pending,
        total: pending,
        pendingAmount: pending,
      },
    ],
  } as unknown as BillingAccountStatement;
}

beforeAll(() => {
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: randomUUID });
});

it('al releer el estado de cuenta conserva lo escrito, usa los saldos nuevos y solo entonces confirma', async () => {
  (billingApi.withholdingOptions as jest.Mock).mockResolvedValue({ eligible: false, options: [] });
  (billingApi.registerPayment as jest.Mock).mockResolvedValue({});
  const props = { subscriberId: SUBSCRIBER, onClose: jest.fn(), onSaved: jest.fn() };
  const old = statement('DC-000101', '100.00');
  const { rerender } = render(<BillingPaymentDialog {...props} statement={old} stale />);

  const amount = await screen.findByLabelText(/Monto del pago/u);
  fireEvent.change(amount, { target: { value: '80' } });
  await chooseSelectOption('Método de pago', PAYMENT_METHODS.EFECTIVO);
  const submit = screen.getByRole('button', { name: 'Registrar pago' });
  expect(submit).toHaveAttribute('aria-disabled', 'true');
  expect(screen.getByText(STALE_REASON)).toBeInTheDocument();
  fireEvent.click(submit);
  expect(billingApi.registerPayment).not.toHaveBeenCalled();

  rerender(<BillingPaymentDialog {...props} statement={statement('DC-000101', '30.00')} />);
  expect(screen.getByLabelText(/Monto del pago/u)).toBe(amount);
  expect(amount).toHaveValue('80');
  expect(screen.getByLabelText('Monto aplicado a DC-000101')).toHaveValue('30.00');
  fireEvent.click(screen.getByRole('button', { name: 'Registrar pago' }));
  await waitFor(() => expect(billingApi.registerPayment).toHaveBeenCalledTimes(1));
  expect((billingApi.registerPayment as jest.Mock).mock.calls[0]![0]).toMatchObject({
    allocations: [{ amount: '30.00' }],
  });
  expect(billingApi.statement).not.toHaveBeenCalled();
});

it('con la relectura en curso, «Registrar de todos modos» tampoco envía', async () => {
  const register = billingApi.registerPayment as jest.Mock;
  register.mockReset();
  register.mockRejectedValue(new ApiError(409, 'BILLING_PAYMENT_POSSIBLE_DUPLICATE', 'igual'));
  Element.prototype.scrollIntoView = jest.fn();
  const props = { subscriberId: SUBSCRIBER, onClose: jest.fn(), onSaved: jest.fn() };
  const data = statement('DC-000101', '100.00');
  const { rerender } = render(<BillingPaymentDialog {...props} statement={data} />);
  fireEvent.change(await screen.findByLabelText(/Monto del pago/u), { target: { value: '80' } });
  await chooseSelectOption('Método de pago', PAYMENT_METHODS.EFECTIVO);
  fireEvent.click(screen.getByRole('button', { name: 'Registrar pago' }));
  await screen.findByRole('group', { name: 'Posible pago repetido' });

  rerender(<BillingPaymentDialog {...props} statement={data} stale />);
  const confirm = screen.getByRole('button', { name: 'Registrar de todos modos' });
  await waitFor(() => expect(confirm).toBeEnabled());
  expect(confirm).toHaveAttribute('aria-disabled', 'true');
  expect(confirm).toHaveAccessibleDescription(STALE_REASON);
  fireEvent.click(confirm);
  expect(register).toHaveBeenCalledTimes(1);
});
