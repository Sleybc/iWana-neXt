import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api-client';
import { CloseAsActiveClientDialog } from './CloseAsActiveClientDialog';

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

/**
 * Spec MOD05 cierre de oportunidad, §5-bis.2 y §5-bis.3 (accesibilidad del diálogo de motivo).
 * Los criterios UX6 a UX10 viven en `[id]/page.spec.tsx`; aquí, el contrato propio del diálogo.
 */
describe('CloseAsActiveClientDialog', () => {
  function renderDialog(overrides: { onConfirm?: (reason: string) => Promise<void> } = {}) {
    const onConfirm = overrides.onConfirm ?? jest.fn().mockResolvedValue(undefined);
    const onOpenChange = jest.fn();
    const onForbidden = jest.fn();
    render(
      <CloseAsActiveClientDialog
        open
        onOpenChange={onOpenChange}
        onConfirm={onConfirm}
        onForbidden={onForbidden}
        subscriberId="sub-1"
      />,
    );
    return { onConfirm, onOpenChange, onForbidden };
  }

  const reasonField = () => screen.getByLabelText(/Motivo del cierre/);
  const submitButton = () => screen.getByRole('button', { name: 'Cerrar como cliente activo' });

  it('el foco inicial queda en el campo «Motivo del cierre»', async () => {
    renderDialog();

    await waitFor(() => expect(reasonField()).toHaveFocus());
  });

  it('UX11: ningún texto del diálogo, ni el de cada error, lleva claves internas', async () => {
    const internalKey = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/u;
    renderDialog({
      onConfirm: jest
        .fn()
        .mockRejectedValueOnce(
          new ApiError(
            422,
            'SUBSCRIBER_FISCAL_DATA_INCOMPLETE',
            'SUBSCRIBER_FISCAL_DATA_INCOMPLETE',
            {
              missing: ['VAT_RESPONSIBILITY', 'LEGAL_REPRESENTATIVE'],
            },
          ),
        )
        .mockRejectedValueOnce(
          new ApiError(
            422,
            'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED',
            'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED',
          ),
        ),
    });
    const dialog = screen.getByRole('dialog', { name: 'Cerrar como cliente activo' });
    expect(dialog.textContent).not.toMatch(internalKey);
    fireEvent.change(reasonField(), { target: { value: 'Servicio sin visita' } });

    fireEvent.click(submitButton());
    await screen.findByText('Faltan datos fiscales del suscriptor');
    expect(dialog.textContent).not.toMatch(internalKey);

    fireEvent.click(submitButton());
    await screen.findByText('Falta un medio de contacto');
    expect(dialog.textContent).not.toMatch(internalKey);
  });

  it('el campo de motivo acepta lo mismo que la API (255 caracteres)', () => {
    renderDialog();

    expect(reasonField()).toHaveAttribute('maxlength', '255');
  });

  it('el error del campo vacío se asocia con aria-describedby y marca aria-invalid', async () => {
    const { onConfirm } = renderDialog();

    fireEvent.click(submitButton());

    const message = await screen.findByText('Escribe el motivo del cierre.');
    const describedBy = reasonField().getAttribute('aria-describedby') ?? '';
    expect(reasonField()).toHaveAttribute('aria-invalid', 'true');
    expect(describedBy.split(' ')).toContain(message.id);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('escribir después del error lo retira', async () => {
    renderDialog();
    fireEvent.click(submitButton());
    await screen.findByText('Escribe el motivo del cierre.');

    fireEvent.change(reasonField(), { target: { value: 'Servicio sin visita' } });

    expect(screen.queryByText('Escribe el motivo del cierre.')).not.toBeInTheDocument();
  });

  it('mientras envía ignora el segundo envío y Escape y Cancelar no cierran', async () => {
    let resolveConfirm: () => void = () => undefined;
    const onConfirm = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveConfirm = resolve;
        }),
    );
    const { onOpenChange } = renderDialog({ onConfirm });
    fireEvent.change(reasonField(), { target: { value: '  Servicio sin visita  ' } });

    fireEvent.click(submitButton());
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm).toHaveBeenCalledWith('Servicio sin visita');

    fireEvent.click(submitButton());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    expect(onOpenChange).not.toHaveBeenCalled();

    resolveConfirm();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancelar' })).toBeEnabled());
  });

  it.each([
    [
      'un error inesperado',
      new ApiError(500, 'INTERNAL', 'detalle técnico'),
      'No se pudo cerrar la oportunidad. Vuelve a intentarlo; si el problema continúa, contacta a soporte.',
    ],
    [
      'el permiso retirado',
      new ApiError(403, 'EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN', 'sin permiso'),
      'Tu perfil ya no permite cerrar oportunidades como cliente activo.',
    ],
    [
      'la falta de contacto',
      new ApiError(422, 'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED', 'sin contacto'),
      'Falta un medio de contacto',
    ],
    [
      'los datos fiscales',
      new ApiError(422, 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE', 'fiscal', {
        missing: ['VAT_RESPONSIBILITY'],
      }),
      'Faltan datos fiscales del suscriptor',
    ],
  ])('anuncia con role="alert" %s y conserva lo escrito', async (_label, error, text) => {
    renderDialog({ onConfirm: jest.fn().mockRejectedValue(error) });
    fireEvent.change(reasonField(), { target: { value: 'Servicio sin visita' } });

    fireEvent.click(submitButton());

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(text);
    expect(alert).not.toHaveTextContent(/detalle técnico|INTERNAL|VAT_RESPONSIBILITY/u);
    expect(reasonField()).toHaveValue('Servicio sin visita');
  });

  it('el 403 deja solo «Cancelar» y, al cerrar, avisa para recargar el detalle', async () => {
    const { onOpenChange, onForbidden } = renderDialog({
      onConfirm: jest.fn().mockRejectedValue(new ApiError(403, 'X', 'sin permiso')),
    });
    fireEvent.change(reasonField(), { target: { value: 'Servicio sin visita' } });
    fireEvent.click(submitButton());
    await screen.findByRole('alert');

    expect(screen.queryByRole('button', { name: 'Cerrar como cliente activo' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(onForbidden).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
