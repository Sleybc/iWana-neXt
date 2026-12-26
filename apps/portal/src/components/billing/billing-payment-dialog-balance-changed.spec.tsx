import { randomUUID } from 'node:crypto';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import type { BillingAccountStatement } from '@iwana/shared';
import { ApiError, billingApi } from '@/lib/api-client';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { chooseSelectOption } from '@/test-utils/select-option';
import { BillingPaymentDialog } from './BillingPaymentDialog';
import { PAYMENT_METHODS } from './billing-copy';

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
const UPDATED =
  'El saldo de la factura cambió: puede que ya se haya registrado otro pago. Actualizamos los saldos; revisa la distribución antes de guardar.';
const FAILED =
  'El saldo de la factura cambió: puede que ya se haya registrado otro pago. No pudimos actualizar los saldos; reintenta antes de guardar.';
const register = billingApi.registerPayment as jest.Mock;
const load = billingApi.statement as jest.Mock;
const exceeds = () => new ApiError(422, 'BILLING_ALLOCATION_EXCEEDS_BALANCE', 'excede');

function statement(pending: string): BillingAccountStatement {
  return {
    subscriberId: SUBSCRIBER,
    payments: [],
    documents: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        status: 'EMITIDO',
        number: 'DC-000101',
        dueDate: '2026-11-19',
        subtotal: pending,
        total: pending,
        pendingAmount: pending,
      },
    ],
  } as unknown as BillingAccountStatement;
}

beforeAll(() => {
  Element.prototype.scrollIntoView = jest.fn();
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: randomUUID });
});
beforeEach(() => {
  register.mockReset();
  load.mockReset();
  (billingApi.withholdingOptions as jest.Mock).mockResolvedValue({ eligible: false, options: [] });
});

async function send(provided: boolean) {
  const onClose = jest.fn();
  const onOutdated = jest.fn();
  if (!provided) load.mockResolvedValueOnce(statement('100.00'));
  render(
    <BillingPaymentDialog
      subscriberId={SUBSCRIBER}
      {...(provided ? { statement: statement('100.00') } : {})}
      onClose={onClose}
      onOutdated={onOutdated}
      onSaved={jest.fn()}
    />,
  );
  const amount = await screen.findByLabelText(/Monto del pago/u);
  fireEvent.change(amount, { target: { value: '80' } });
  await chooseSelectOption('Método de pago', PAYMENT_METHODS.EFECTIVO);
  return { amount, onClose, onOutdated };
}
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Registrar pago' }));

it.each([
  ['viene de la ficha', true],
  ['lo carga el diálogo', false],
])('cuando el saldo %s se relee sin perder lo escrito', async (_case, provided) => {
  register.mockRejectedValue(exceeds());
  let done!: (value: BillingAccountStatement) => void;
  const { amount, onClose, onOutdated } = await send(provided);
  load.mockImplementation(() => new Promise((resolve) => (done = resolve)));
  submit();
  await waitFor(() => expect(load).toHaveBeenCalledTimes(provided ? 1 : 2));
  // Mientras se relee no se afirma nada ni se envía.
  expect(screen.queryByText(UPDATED)).not.toBeInTheDocument();
  submit();
  expect(register).toHaveBeenCalledTimes(1);

  await act(async () => done(statement('30.00')));
  expect(screen.getByText(UPDATED)).toBeInTheDocument();
  expect(screen.getByLabelText(/Monto del pago/u)).toBe(amount);
  expect(amount).toHaveValue('80');
  expect(screen.getByLabelText('Monto aplicado a DC-000101')).toHaveValue('30.00');
  expect(screen.queryByText(/El valor aplicado supera el saldo/u)).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
  expect(onOutdated).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('si la relectura falla lo dice, conserva el formulario y permite reintentar', async () => {
  register.mockRejectedValue(exceeds());
  const { amount } = await send(true);
  load.mockRejectedValueOnce(new Error('sin red')).mockResolvedValueOnce(statement('30.00'));
  submit();
  expect(await screen.findByText(FAILED)).toBeInTheDocument();
  expect(screen.queryByText(UPDATED)).not.toBeInTheDocument();
  expect(amount).toHaveValue('80');
  // Sin una relectura buena no se envía, y el botón dice por qué.
  const save = screen.getByRole('button', { name: 'Registrar pago' });
  await waitFor(() => expect(save).toHaveAttribute('aria-disabled', 'true'));
  expect(save).toHaveAccessibleDescription(
    'Reintenta la actualización de saldos antes de guardar.',
  );
  submit();
  expect(register).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByText(UPDATED)).toBeInTheDocument();
  expect(screen.getByLabelText('Monto aplicado a DC-000101')).toHaveValue('30.00');
  await waitFor(() => expect(save).not.toHaveAttribute('aria-disabled'));
});

it('ya sin saldo, el siguiente envío va sin aplicaciones y avisa del posible repetido', async () => {
  register
    .mockRejectedValueOnce(exceeds())
    .mockRejectedValueOnce(new ApiError(409, 'BILLING_PAYMENT_POSSIBLE_DUPLICATE', 'igual'));
  await send(true);
  load.mockResolvedValue(statement('0.00'));
  submit();
  await screen.findByText(UPDATED);
  submit();
  expect(await screen.findByRole('group', { name: 'Posible pago repetido' })).toBeInTheDocument();
  expect(register.mock.calls[1]![0]).toMatchObject({ allocations: [] });
  expect(screen.queryByText(UPDATED)).not.toBeInTheDocument();
});
