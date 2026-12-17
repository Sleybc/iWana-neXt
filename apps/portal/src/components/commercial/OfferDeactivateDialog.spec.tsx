import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OfferDeactivateDialog } from './OfferDeactivateDialog';

function setup(overrides: Partial<React.ComponentProps<typeof OfferDeactivateDialog>> = {}) {
  const onCancel = jest.fn();
  const onConfirm = jest.fn();
  render(
    <OfferDeactivateDialog
      target={{ id: 'promo-1', name: 'Verano 2026' }}
      noun="promoción"
      feminine
      loading={false}
      error={null}
      onCancel={onCancel}
      onConfirm={onConfirm}
      fallbackFocusRef={createRef<HTMLElement>()}
      {...overrides}
    />,
  );
  return { onCancel, onConfirm };
}

describe('OfferDeactivateDialog', () => {
  it('nombra la oferta, concuerda el género y confirma sin cancelar', async () => {
    const { onCancel, onConfirm } = setup();

    expect(
      await screen.findByRole('alertdialog', { name: '¿Desactivar la promoción «Verano 2026»?' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/mientras esté inactiva/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Desactivar promoción' }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('en masculino dice «el combo» e «inactivo»', async () => {
    setup({ noun: 'combo', feminine: false, target: { id: 'b1', name: 'Hogar + TV' } });

    expect(
      await screen.findByRole('alertdialog', { name: '¿Desactivar el combo «Hogar + TV»?' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/mientras esté inactivo/)).toBeInTheDocument();
  });

  it('«Cancelar» y Escape avisan que se cerró sin confirmar', async () => {
    const user = userEvent.setup();
    const { onCancel, onConfirm } = setup();

    await user.click(await screen.findByRole('button', { name: 'Cancelar' }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('si el servidor falla muestra el error dentro del diálogo y sigue abierto', async () => {
    setup({ error: 'No pudimos desactivar la promoción. Inténtalo de nuevo.' });

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('No pudimos desactivar la promoción. Inténtalo de nuevo.');
  });

  it('sin error no pinta alerta', async () => {
    setup();

    await screen.findByRole('alertdialog');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('sin objetivo no hay diálogo', () => {
    setup({ target: null });

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});
