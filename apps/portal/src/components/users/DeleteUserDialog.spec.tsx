import { useRef, useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { pressVeil } from '@/test-utils/layer-veil';
import { DeleteUserDialog } from './DeleteUserDialog';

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

describe('DeleteUserDialog', () => {
  it('should close the dialog when pressing Escape', async () => {
    const onClose = jest.fn();

    render(
      <DeleteUserDialog
        isOpen={true}
        user={baseUser}
        onClose={onClose}
        onConfirm={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        isSelfDelete={false}
      />,
    );

    await screen.findByRole('alertdialog', { name: 'Eliminar usuario' });
    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('should confirm deletion only after matching the email', async () => {
    const onConfirm = jest.fn().mockResolvedValue(undefined);

    render(
      <DeleteUserDialog
        isOpen={true}
        user={baseUser}
        onClose={jest.fn()}
        onConfirm={onConfirm}
        isSubmitting={false}
        error={null}
        isSelfDelete={false}
      />,
    );

    fireEvent.change(screen.getByLabelText(/para confirmar/i), {
      target: { value: 'ana@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar usuario' }));

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });
  });
  it('mantiene deshabilitado «Eliminar usuario» hasta que el correo coincide, sin distinguir mayúsculas', async () => {
    render(
      <DeleteUserDialog
        isOpen={true}
        user={baseUser}
        onClose={jest.fn()}
        onConfirm={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        isSelfDelete={false}
      />,
    );

    const confirm = await screen.findByRole('button', { name: 'Eliminar usuario' });
    expect(confirm).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/para confirmar/i), { target: { value: 'ana@' } });
    expect(confirm).toBeDisabled();
    expect(screen.getByLabelText(/para confirmar/i)).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(screen.getByLabelText(/para confirmar/i), {
      target: { value: 'ANA@Example.com' },
    });
    expect(confirm).toBeEnabled();
  });

  it('avisa cuando la persona se elimina a sí misma', async () => {
    render(
      <DeleteUserDialog
        isOpen={true}
        user={baseUser}
        onClose={jest.fn()}
        onConfirm={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        isSelfDelete={true}
      />,
    );

    expect(await screen.findByText('Advertencia')).toBeInTheDocument();
    expect(screen.getByText(/Estás a punto de eliminar tu propia cuenta/)).toBeInTheDocument();
  });

  it('el velo no cierra el alertdialog y el foco inicial va al campo de confirmación', async () => {
    const onClose = jest.fn();
    render(
      <DeleteUserDialog
        isOpen={true}
        user={baseUser}
        onClose={onClose}
        onConfirm={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        isSelfDelete={false}
      />,
    );

    await screen.findByRole('alertdialog', { name: 'Eliminar usuario' });
    await waitFor(() => expect(screen.getByLabelText(/para confirmar/i)).toHaveFocus());
    pressVeil();

    expect(onClose).not.toHaveBeenCalled();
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
          <DeleteUserDialog
            isOpen={open}
            user={baseUser}
            onClose={() => setOpen(false)}
            onConfirm={jest.fn().mockResolvedValue(undefined)}
            isSubmitting={false}
            error={null}
            isSelfDelete={false}
            returnFocusFallbackRef={anchorRef}
          />
        </>
      );
    }
    render(<Harness />);
    await screen.findByRole('alertdialog', { name: 'Eliminar usuario' });

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Usuarios' })).toHaveFocus());
  });
});
