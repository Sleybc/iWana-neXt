import { randomUUID } from 'node:crypto';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError, billingApi } from '@/lib/api-client';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { chooseSelectOption } from '@/test-utils/select-option';
import { BillingPaymentDialog } from './BillingPaymentDialog';
import { formatBillingInstant, PAYMENT_METHODS } from './billing-copy';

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
const REGISTERED = '2026-12-25T15:04:05.000Z';
const register = billingApi.registerPayment as jest.Mock;
const duplicate = (details?: unknown) =>
  new ApiError(409, 'BILLING_PAYMENT_POSSIBLE_DUPLICATE', 'Ya hay un pago igual.', details);
const FULL = { receiptNumber: 128, registeredAt: REGISTERED };

beforeAll(() => {
  Element.prototype.scrollIntoView = jest.fn();
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: randomUUID });
});
beforeEach(() => {
  register.mockReset();
  (billingApi.withholdingOptions as jest.Mock).mockResolvedValue({ eligible: false, options: [] });
});

async function open() {
  const onSaved = jest.fn();
  const view = render(
    <BillingPaymentDialog
      subscriberId={SUBSCRIBER}
      statement={{ subscriberId: SUBSCRIBER, documents: [], payments: [] } as never}
      onClose={jest.fn()}
      onSaved={onSaved}
    />,
  );
  const amount = await screen.findByLabelText(/Monto del pago/u);
  fireEvent.change(amount, { target: { value: '80000' } });
  fireEvent.change(screen.getByLabelText(/Fecha del pago/u), { target: { value: '2026-11-06' } });
  await chooseSelectOption('Método de pago', PAYMENT_METHODS.TRANSFERENCIA);
  return { ...view, onSaved, amount };
}

const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Registrar pago' }));
const warning = () => screen.findByRole('group', { name: 'Posible pago repetido' });
const confirm = () => screen.getByRole('button', { name: 'Registrar de todos modos' });
const gone = () =>
  expect(screen.queryByRole('group', { name: 'Posible pago repetido' })).not.toBeInTheDocument();
/** Cuerpo y clave de cada envío. */
const call = (index: number) => register.mock.calls[index] as [Record<string, unknown>, string];

it('avisa con el recibo y la hora de la empresa, con el foco, y conserva lo escrito', async () => {
  register.mockRejectedValue(duplicate(FULL));
  const { amount } = await open();
  submit();
  const group = await warning();
  await waitFor(() => expect(group).toHaveFocus());
  const time = formatBillingInstant(REGISTERED, 'America/Bogota');
  expect(time).toMatch(/10:04/u);
  expect(group.textContent?.replace(/\s/gu, ' ')).toContain(
    `Ya hay un pago de $ 80.000 por transferencia bancaria con fecha 6 de noviembre de 2026: recibo N.º 128, registrado el ${time} ¿Quieres registrar otro igual?`.replace(
      /\s/gu,
      ' ',
    ),
  );
  expect(amount).toHaveValue('80000');
  expect(group.textContent).not.toContain('..');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();

  // El botón del pie no salta el aviso.
  amount.focus();
  submit();
  expect(register).toHaveBeenCalledTimes(1);
  expect(group).toHaveFocus();
});

it.each([
  ['sin details', undefined, 'con fecha 6 de noviembre de 2026. ¿Quieres'],
  [
    'con el cuerpo del error en details',
    { code: 'X' },
    'con fecha 6 de noviembre de 2026. ¿Quieres',
  ],
  [
    'sin número de recibo',
    { receiptNumber: null, registeredAt: REGISTERED },
    '2026: registrado el ',
  ],
])('%s la frase se lee bien', async (_case, details, expected) => {
  register.mockRejectedValue(duplicate(details));
  await open();
  submit();
  expect((await warning()).textContent).toContain(expected);
});

it('«Registrar de todos modos» reenvía lo mismo confirmado, una sola vez y con la misma clave', async () => {
  let done!: (value: unknown) => void;
  register
    .mockRejectedValueOnce(duplicate(FULL))
    .mockImplementation(() => new Promise((resolve) => (done = resolve)));
  const { onSaved } = await open();
  submit();
  await warning();
  const button = confirm();
  fireEvent.click(button);
  fireEvent.click(button);
  expect(register).toHaveBeenCalledTimes(2);
  expect(call(1)[0]).toEqual({ ...call(0)[0], confirmDuplicate: true });
  expect(call(0)[0]).not.toHaveProperty('confirmDuplicate');
  expect(call(1)[1]).toBe(call(0)[1]);
  await act(async () => done({}));
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it('un fallo de red al confirmar deja el aviso y el reintento reutiliza la clave', async () => {
  register
    .mockRejectedValueOnce(duplicate(FULL))
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValue({});
  const { onSaved } = await open();
  submit();
  await warning();
  fireEvent.click(confirm());
  const error = await screen.findByRole('alert');
  expect(error).toHaveTextContent('No pudimos completar la operación de facturación.');
  await waitFor(() => expect(error.parentElement).toHaveFocus());
  expect(screen.getByRole('group', { name: 'Posible pago repetido' })).toBeInTheDocument();
  await waitFor(() => expect(confirm()).toBeEnabled());
  fireEvent.click(confirm());
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(call(2)[1]).toBe(call(1)[1]);
  expect(call(2)[0]).toEqual(call(1)[0]);
});

it('«Revisar el pago» cierra el aviso y devuelve el foco al monto; el siguiente envío comprueba', async () => {
  register.mockRejectedValue(duplicate(FULL));
  const { amount } = await open();
  submit();
  await warning();
  fireEvent.click(screen.getByRole('button', { name: 'Revisar el pago' }));
  gone();
  expect(amount).toHaveFocus();
  submit();
  await warning();
  expect(call(1)[0]).not.toHaveProperty('confirmDuplicate');
});

it.each([
  [
    'el monto',
    () =>
      fireEvent.change(screen.getByLabelText(/Monto del pago/u), { target: { value: '90000' } }),
  ],
  [
    'la fecha',
    () =>
      fireEvent.change(screen.getByLabelText(/Fecha del pago/u), {
        target: { value: '2026-11-07' },
      }),
  ],
  [
    'la referencia',
    () => fireEvent.change(screen.getByLabelText('Referencia'), { target: { value: 'ABC' } }),
  ],
  ['el método', () => chooseSelectOption('Método de pago', PAYMENT_METHODS.EFECTIVO)],
])('cambiar %s descarta el aviso y el envío vuelve a comprobarse', async (_field, change) => {
  register.mockRejectedValueOnce(duplicate(FULL)).mockResolvedValue({});
  await open();
  submit();
  await warning();
  await change();
  gone();
  submit();
  await waitFor(() => expect(register).toHaveBeenCalledTimes(2));
  expect(call(1)[0]).not.toHaveProperty('confirmDuplicate');
});

it('mientras confirma, el botón conserva el foco sin `disabled` y no envía dos veces', async () => {
  register
    .mockRejectedValueOnce(duplicate(FULL))
    .mockImplementation(() => new Promise(() => undefined));
  await open();
  submit();
  await warning();
  const button = confirm();
  button.focus();
  fireEvent.click(button);
  expect(button).toHaveFocus();
  expect(button).toBeEnabled();
  expect(button).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(button);
  expect(register).toHaveBeenCalledTimes(2);
});

it('el error sin aviso se enfoca y se trae a la vista, también si se repite', async () => {
  register.mockRejectedValue(new TypeError('Failed to fetch'));
  const scroll = Element.prototype.scrollIntoView as jest.Mock;
  await open();
  for (const times of [1, 2]) {
    scroll.mockClear();
    screen.getByLabelText(/Monto del pago/u).focus();
    submit();
    await waitFor(() => expect(register).toHaveBeenCalledTimes(times));
    await waitFor(() => expect(screen.getByRole('alert').parentElement).toHaveFocus());
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
  }
});
