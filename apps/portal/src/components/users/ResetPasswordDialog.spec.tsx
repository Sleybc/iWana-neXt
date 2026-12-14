import { useRef, useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { pressVeil } from '@/test-utils/layer-veil';
import { ResetPasswordDialog } from './ResetPasswordDialog';

const baseUser = {
  id: 'user-1',
  email: 'ana@example.com',
  role: 'NOC',
  status: 'ACTIVE',
  tenantId: 'tenant-1',
  mfaEnabled: true,
  mfaRequired: false,
  isOperationalResource: false,
  emailVerified: true,
  passwordResetRequired: false,
  lastLoginAt: '2026-05-01T10:00:00.000Z',
  createdAt: '2026-04-01T08:00:00.000Z',
  updatedAt: '2026-05-01T10:00:00.000Z',
  deletedAt: null,
  firstName: 'Ana',
  lastName: 'Pérez',
  phone: null,
  jobTitle: null,
  documentType: null,
  documentNumber: null,
  avatarUrl: null,
} as const;

describe('ResetPasswordDialog', () => {
  it('should close the dialog when pressing Escape', async () => {
    const onClose = jest.fn();

    render(
      <ResetPasswordDialog
        isOpen={true}
        user={baseUser}
        onClose={onClose}
        onConfirm={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
      />,
    );

    await screen.findByRole('alertdialog', { name: 'Reiniciar contraseña' });
    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('should trigger password reset confirmation from the dialog action', async () => {
    const onConfirm = jest.fn().mockResolvedValue(undefined);

    render(
      <ResetPasswordDialog
        isOpen={true}
        user={baseUser}
        onClose={jest.fn()}
        onConfirm={onConfirm}
        isSubmitting={false}
        error={null}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Reiniciar contraseña' }));

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });
  });
  it('el velo no cierra el alertdialog y el foco inicial va a «Cancelar»', async () => {
    const onClose = jest.fn();
    render(
      <ResetPasswordDialog
        isOpen={true}
        user={baseUser}
        onClose={onClose}
        onConfirm={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
      />,
    );

    await screen.findByRole('alertdialog', { name: 'Reiniciar contraseña' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus());
    pressVeil();

    expect(onClose).not.toHaveBeenCalled();
  });

  it('mientras reinicia, Cancelar queda deshabilitado y Escape no cierra', async () => {
    const onClose = jest.fn();
    render(
      <ResetPasswordDialog
        isOpen={true}
        user={baseUser}
        onClose={onClose}
        onConfirm={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={true}
        error={null}
      />,
    );

    await screen.findByRole('alertdialog', { name: 'Reiniciar contraseña' });
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).not.toHaveBeenCalled();
  });

  it('muestra el error del servidor en la región de estado', async () => {
    render(
      <ResetPasswordDialog
        isOpen={true}
        user={baseUser}
        onClose={jest.fn()}
        onConfirm={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error="Sin permiso para reiniciar."
      />,
    );

    expect(await screen.findByText('No fue posible reiniciar.')).toBeInTheDocument();
    expect(screen.getByText('Sin permiso para reiniciar.')).toBeInTheDocument();
  });

  it('al cerrar devuelve el foco al ancla de respaldo cuando no hubo un control de origen', async () => {
    function Harness() {
      const [open, setOpen] = useState(true);
      const anchorRef = useRef<HTMLHeadingElement | null>(null);
      return (
        <>
          <h1 ref={anchorRef} tabIndex={-1}>
            Usuarios
          </h1>
          <ResetPasswordDialog
            isOpen={open}
            user={baseUser}
            onClose={() => setOpen(false)}
            onConfirm={jest.fn().mockResolvedValue(undefined)}
            isSubmitting={false}
            error={null}
            returnFocusFallbackRef={anchorRef}
          />
        </>
      );
    }
    render(<Harness />);
    await screen.findByRole('alertdialog', { name: 'Reiniciar contraseña' });

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Usuarios' })).toHaveFocus());
  });
});
