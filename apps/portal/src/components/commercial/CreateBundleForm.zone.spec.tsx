// Vigencia de un combo en la zona de la empresa (CA-1 y CA-2): valores por defecto, lectura
// al editar y envío. Usa el módulo de zona real; la empresa está en Bogotá.
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AccessPermissionKey } from '@iwana/shared';
import { wfmApi } from '@/lib/api-client';
import type { CommercialBundle } from '@/lib/api-client';
import { CompanyZoneProvider, CompanyZoneScope } from '@/components/shared/company-zone';
import { CreateBundleForm } from './CreateBundleForm';

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {},
  wfmApi: { agendaSettings: jest.fn() },
}));
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: (() => {
    const permissions = { hasPermission: (_key: AccessPermissionKey) => true };
    return () => permissions;
  })(),
}));

const FORM_ID = 'bundle-form';
// Fin del 30 de abril en Bogotá (23:59:59 UTC−5).
const BUNDLE = {
  id: 'bundle-1',
  name: 'Combo hogar',
  description: null,
  discountType: 'PERCENTAGE',
  discountValue: '10.00',
  validFrom: '2026-04-01T05:00:00.000Z',
  validTo: '2026-05-01T04:59:59.000Z',
  itemCount: 2,
} as unknown as CommercialBundle;

const ITEMS = [
  { id: 'item-1', name: 'Internet 100', type: 'PLAN', isActive: true },
  { id: 'item-2', name: 'Router', type: 'PRODUCT', isActive: true },
] as unknown as React.ComponentProps<typeof CreateBundleForm>['availableItems'];

function renderForm(
  props: Partial<React.ComponentProps<typeof CreateBundleForm>> = {},
  wrapper: 'ready' | 'scope' = 'ready',
) {
  const onSubmit = jest.fn().mockResolvedValue(undefined);
  const form = (
    <>
      <CreateBundleForm
        formId={FORM_ID}
        open
        canEdit
        isSubmitting={false}
        serverError={null}
        availableItems={ITEMS}
        onSubmit={onSubmit}
        {...props}
      />
      <button type="submit" form={FORM_ID}>
        Enviar
      </button>
    </>
  );
  render(
    wrapper === 'ready' ? (
      <CompanyZoneProvider timeZone="America/Bogota">{form}</CompanyZoneProvider>
    ) : (
      <CompanyZoneScope>{form}</CompanyZoneScope>
    ),
  );
  return onSubmit;
}

describe('CreateBundleForm — vigencia en la zona de la empresa', () => {
  afterEach(() => jest.useRealTimers());

  it('CA-1: abrir y guardar sin tocar las fechas no reenvía la vigencia', async () => {
    const onSubmit = renderForm({ mode: 'edit', initialBundle: BUNDLE });

    // El 1 de abril y el 30 de abril de Bogotá, no los días UTC.
    expect(await screen.findByText('01/04/2026')).toBeInTheDocument();
    expect(screen.getByText('30/04/2026')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('validFrom');
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('validTo');
  });

  it('CA-1: un fin guardado con la hora exacta de otra zona tampoco se corre', async () => {
    // 23:59:59 del 20 de diciembre en Los Ángeles (UTC−8): en Bogotá ya es el 21 a las 02:59:59.
    const onSubmit = renderForm({
      mode: 'edit',
      initialBundle: { ...BUNDLE, validTo: '2026-12-21T07:59:59.000Z' },
    });

    expect(await screen.findByText('21/12/2026')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('validTo');
  });

  it('CA-1: al cambiar el día envía el fin de ese día en la zona de la empresa', async () => {
    const onSubmit = renderForm({ mode: 'edit', initialBundle: BUNDLE });

    await userEvent.click(await screen.findByRole('button', { name: /Vigencia hasta/i }));
    await userEvent.click(await screen.findByRole('button', { name: /15 de abril/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ validTo: '2026-04-16T04:59:59.000Z' });
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('validFrom');
  });

  it('CA 7: vaciar «Vigencia hasta» de un combo que la tenía envía null, no la omite', async () => {
    const onSubmit = renderForm({ mode: 'edit', initialBundle: BUNDLE });

    await userEvent.click(await screen.findByRole('button', { name: /Vigencia hasta/i }));
    // Pulsar el día elegido lo deselecciona.
    await userEvent.click(await screen.findByRole('button', { name: /30 de abril/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toHaveProperty('validTo', null);
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('validFrom');
  });

  it('un combo sin vencimiento que se guarda sin tocar la fecha no envía validTo', async () => {
    const onSubmit = renderForm({ mode: 'edit', initialBundle: { ...BUNDLE, validTo: null } });

    await userEvent.click(await screen.findByRole('button', { name: 'Enviar' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('validTo');
  });

  it('CA-2: a las 20:00 de Bogotá «hoy» es el 16 de diciembre, no el 17 de UTC', async () => {
    jest.useFakeTimers({
      now: new Date('2026-12-17T01:00:00.000Z'),
      doNotFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'setImmediate',
        'nextTick',
        'queueMicrotask',
      ],
    });
    const onSubmit = renderForm();

    await userEvent.type(await screen.findByLabelText('Nombre'), 'Combo navidad');
    await userEvent.click(screen.getByRole('combobox', { name: /Ítems del combo|Ítems/i }));
    await userEvent.click(await screen.findByRole('option', { name: /Internet 100/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Router/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ validFrom: '2026-12-16T05:00:00.000Z' });
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('validTo');
  });

  it('sin la zona de la empresa avisa con «Reintentar» y no guarda', async () => {
    (wfmApi.agendaSettings as jest.Mock).mockRejectedValue(new Error('red'));
    const onSubmit = renderForm({}, 'scope');

    expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('si la zona llega después de abrir, conserva lo escrito y solo completa la fecha de inicio', async () => {
    (wfmApi.agendaSettings as jest.Mock).mockRejectedValueOnce(new Error('red'));
    (wfmApi.agendaSettings as jest.Mock).mockResolvedValue({ timezone: 'America/Bogota' });
    renderForm({}, 'scope');

    await userEvent.type(await screen.findByLabelText('Nombre'), 'Combo escrito');
    await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByText(/^\d{2}\/\d{2}\/\d{4}$/)).toBeInTheDocument();
    expect(screen.getByLabelText('Nombre')).toHaveValue('Combo escrito');
  });
});
