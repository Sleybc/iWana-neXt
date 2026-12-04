import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UserManagementModal } from './UserManagementModal';
import { usersApi } from '@/lib/api-client';

jest.mock('@iwana/ui', () => {
  const ReactLib = require('react') as typeof import('react');

  return {
    Button: ({ children, loading, disabled, ...props }: Record<string, unknown>) => (
      <button {...props} disabled={Boolean(disabled) || Boolean(loading)}>
        {children as React.ReactNode}
      </button>
    ),
    Select: ReactLib.forwardRef<HTMLSelectElement, Record<string, unknown>>(function MockSelect(
      { id, name, value, onChange, onBlur, options = [], disabled },
      ref,
    ) {
      return (
        <select
          id={id as string | undefined}
          name={name as string | undefined}
          value={(value as string | undefined) ?? ''}
          disabled={Boolean(disabled)}
          onChange={(event) =>
            (onChange as ((nextValue: string) => void) | undefined)?.(event.target.value)
          }
          onBlur={onBlur as React.FocusEventHandler<HTMLSelectElement> | undefined}
          ref={ref}
        >
          {(options as Array<{ value: string; label: string }>).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      );
    }),
    Input: ReactLib.forwardRef<HTMLInputElement, Record<string, unknown>>(function MockInput(
      { id, label, ...props },
      ref,
    ) {
      return (
        <div>
          {label ? (
            <label htmlFor={id as string | undefined}>{label as React.ReactNode}</label>
          ) : null}
          <input id={id as string | undefined} ref={ref} {...props} />
        </div>
      );
    }),
    Dialog: ({
      open,
      children,
    }: {
      open?: boolean;
      children: React.ReactNode;
      onOpenChange?: (open: boolean) => void;
    }) => (open ? <div data-testid="dialog-root">{children}</div> : null),
    DialogContent: ({ children }: { children: React.ReactNode }) => (
      <div role="dialog" aria-modal="true">
        {children}
      </div>
    ),
    DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DialogTitle: ({ children, ...props }: React.HTMLAttributes<HTMLHeadingElement>) => (
      <h2 {...props}>{children}</h2>
    ),
    DialogDescription: ({ children, ...props }: React.HTMLAttributes<HTMLParagraphElement>) => (
      <p {...props}>{children}</p>
    ),
    DialogClose: ({
      children,
      asChild,
      onClick,
    }: {
      children: React.ReactNode;
      asChild?: boolean;
      onClick?: React.MouseEventHandler;
    }) => {
      if (asChild && ReactLib.isValidElement(children)) {
        const child = children as React.ReactElement<{ onClick?: React.MouseEventHandler }>;
        return ReactLib.cloneElement(child, {
          onClick: (event: React.MouseEvent) => {
            child.props.onClick?.(event);
            onClick?.(event);
          },
        });
      }

      return (
        <button type="button" onClick={onClick}>
          {children}
        </button>
      );
    },
  };
});

jest.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    constructor(
      public readonly status: number,
      public readonly code: string,
      message: string,
    ) {
      super(message);
      this.name = 'ApiError';
    }
  }

  return {
    ApiError,
    usersApi: {
      getOne: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
      changeLoginEmailAsAdmin: jest.fn(),
      resetPassword: jest.fn(),
    },
  };
});

describe('UserManagementModal', () => {
  const baseUser = {
    id: '00000000-0000-4000-a000-000000000001',
    email: 'usuario@empresa.com',
    role: 'NOC',
    status: 'ACTIVE',
    tenantId: 'tenant-test',
    mfaEnabled: false,
    mfaRequired: false,
    emailVerified: true,
    passwordResetRequired: false,
    lastLoginAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    firstName: 'Carlos',
    lastName: 'Gomez',
    phone: '+573001234567',
    jobTitle: 'Soporte',
    documentType: 'CC',
    avatarUrl: null,
  };

  const usersApiMock = usersApi as jest.Mocked<typeof usersApi>;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'crypto', {
      value: {
        randomUUID: () => 'idem-test-uuid',
      },
      configurable: true,
    });

    jest.clearAllMocks();
    usersApiMock.getOne.mockResolvedValue(baseUser as never);
  });

  it('carga detalle del usuario al abrir y muestra correo de acceso editable', async () => {
    render(
      <UserManagementModal
        open
        tenantSlug="acme"
        tenantName="Acme"
        user={baseUser as never}
        onClose={jest.fn()}
        onSaved={jest.fn()}
        onDeleted={jest.fn()}
      />,
    );

    expect(await screen.findByDisplayValue('usuario@empresa.com')).toBeInTheDocument();
    expect(usersApiMock.getOne).toHaveBeenCalledWith('acme', baseUser.id);
  });

  it('actualiza correo de acceso y propaga el usuario actualizado al padre', async () => {
    const onSaved = jest.fn();
    const updatedUser = { ...baseUser, email: 'nuevo.acceso@empresa.com' };
    usersApiMock.changeLoginEmailAsAdmin.mockResolvedValue(updatedUser as never);

    render(
      <UserManagementModal
        open
        tenantSlug="acme"
        tenantName="Acme"
        user={baseUser as never}
        onClose={jest.fn()}
        onSaved={onSaved}
        onDeleted={jest.fn()}
      />,
    );

    const loginEmailInput = await screen.findByLabelText('Correo de acceso');
    fireEvent.change(loginEmailInput, { target: { value: 'nuevo.acceso@empresa.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar correo de acceso' }));

    await waitFor(() => {
      expect(usersApiMock.changeLoginEmailAsAdmin).toHaveBeenCalledWith(
        'acme',
        baseUser.id,
        {
          email: 'nuevo.acceso@empresa.com',
          syncCompanyContactEmail: true,
        },
        expect.any(String),
      );
    });

    expect(onSaved).toHaveBeenCalledWith(updatedUser);
  });

  it.each([{ role: 'NOC' }, { role: 'SUPPORT' }])(
    'muestra la contraseña temporal de $role',
    async ({ role }) => {
      const onSaved = jest.fn();
      const user = { ...baseUser, role };
      usersApiMock.getOne.mockResolvedValue(user as never);
      usersApiMock.resetPassword.mockResolvedValue({
        temporaryPassword: 'temp1234567890abcdef',
      });

      render(
        <UserManagementModal
          open
          tenantSlug="acme"
          tenantName="Acme"
          user={user as never}
          onClose={jest.fn()}
          onSaved={onSaved}
          onDeleted={jest.fn()}
        />,
      );

      await screen.findByLabelText('Correo de acceso');
      fireEvent.click(screen.getByRole('button', { name: 'Generar contraseña temporal' }));
      expect(usersApiMock.resetPassword).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Sí, generar contraseña' }));

      await waitFor(() => {
        expect(usersApiMock.resetPassword).toHaveBeenCalledWith(
          'acme',
          baseUser.id,
          {},
          expect.any(String),
        );
      });

      expect(screen.getByLabelText('Contraseña temporal generada')).toHaveTextContent(
        'temp1234567890abcdef',
      );
      expect(screen.queryByText(/Vence el/u)).not.toBeInTheDocument();
      expect(onSaved).toHaveBeenCalledWith(
        expect.objectContaining({
          id: baseUser.id,
          passwordResetRequired: true,
        }),
      );
    },
  );

  it('al cancelar la generación de contraseña no llama a la API', async () => {
    render(
      <UserManagementModal
        open
        tenantSlug="acme"
        tenantName="Acme"
        user={baseUser as never}
        onClose={jest.fn()}
        onSaved={jest.fn()}
        onDeleted={jest.fn()}
      />,
    );

    await screen.findByLabelText('Correo de acceso');
    fireEvent.click(screen.getByRole('button', { name: 'Generar contraseña temporal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(usersApiMock.resetPassword).not.toHaveBeenCalled();
  });

  it('elimina el usuario tras confirmar y propaga el cierre al padre', async () => {
    const onDeleted = jest.fn();
    const onClose = jest.fn();
    usersApiMock.remove.mockResolvedValue(undefined as never);

    render(
      <UserManagementModal
        open
        tenantSlug="acme"
        tenantName="Acme"
        user={baseUser as never}
        onClose={onClose}
        onSaved={jest.fn()}
        onDeleted={onDeleted}
      />,
    );

    await screen.findByLabelText('Correo de acceso');
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar usuario' }));
    expect(usersApiMock.remove).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Sí, eliminar usuario' }));

    await waitFor(() => {
      expect(usersApiMock.remove).toHaveBeenCalledWith('acme', baseUser.id);
    });

    expect(onDeleted).toHaveBeenCalledWith(baseUser.id);
    expect(onClose).toHaveBeenCalled();
  });

  it('al cancelar la eliminación no llama a la API', async () => {
    const onDeleted = jest.fn();

    render(
      <UserManagementModal
        open
        tenantSlug="acme"
        tenantName="Acme"
        user={baseUser as never}
        onClose={jest.fn()}
        onSaved={jest.fn()}
        onDeleted={onDeleted}
      />,
    );

    await screen.findByLabelText('Correo de acceso');
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar usuario' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(usersApiMock.remove).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('para administrador principal muestra aviso, oculta eliminar y credenciales, bloquea rol/estado y no ofrece guardar', async () => {
    const principalUser = {
      ...baseUser,
      role: 'ADMIN',
      isPrincipalAdmin: true,
    };
    usersApiMock.getOne.mockResolvedValue(principalUser as never);

    render(
      <UserManagementModal
        open
        tenantSlug="acme"
        tenantName="Acme"
        user={principalUser as never}
        onClose={jest.fn()}
        onSaved={jest.fn()}
        onDeleted={jest.fn()}
      />,
    );

    expect(
      await screen.findByText(/Esta cuenta es el administrador principal de la empresa/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar usuario' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Rol')).toBeDisabled();
    expect(screen.getByLabelText('Estado')).toBeDisabled();
    expect(screen.queryByLabelText('Correo de acceso')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Actualizar correo de acceso' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Generar contraseña temporal' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
    expect(screen.getByText(/La plataforma no modifica sus datos/)).toBeInTheDocument();
    expect(screen.queryByText(/Solo puedes actualizar/)).not.toBeInTheDocument();
  });

  it('para un administrador no principal oculta credenciales y borrado, bloquea los datos y no ofrece guardar', async () => {
    const adminUser = { ...baseUser, role: 'ADMIN', isPrincipalAdmin: false };
    usersApiMock.getOne.mockResolvedValue(adminUser as never);

    render(
      <UserManagementModal
        open
        tenantSlug="acme"
        tenantName="Acme"
        user={adminUser as never}
        onClose={jest.fn()}
        onSaved={jest.fn()}
        onDeleted={jest.fn()}
      />,
    );

    expect(await screen.findByLabelText('Nombres')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Eliminar usuario' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Correo de acceso')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Generar contraseña temporal' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Requerir verificación en dos pasos/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Rol')).toBeDisabled();
    expect(screen.getByLabelText('Estado')).toBeDisabled();

    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
    expect(usersApiMock.update).not.toHaveBeenCalled();
  });

  it('para un usuario que no es administrador no ofrece la categoría ADMIN', async () => {
    render(
      <UserManagementModal
        open
        tenantSlug="acme"
        tenantName="Acme"
        user={baseUser as never}
        onClose={jest.fn()}
        onSaved={jest.fn()}
        onDeleted={jest.fn()}
      />,
    );

    const roleSelect = await screen.findByLabelText('Rol');
    const values = Array.from(roleSelect.querySelectorAll('option')).map((o) => o.value);
    expect(values).not.toContain('ADMIN');
    expect(values).toContain('NOC');
  });

  it('el administrador principal mantiene el aviso, los controles bloqueados y sin guardar', async () => {
    const principalUser = {
      ...baseUser,
      role: 'ADMIN',
      firstName: 'Ana',
      isPrincipalAdmin: true,
    };
    usersApiMock.getOne.mockResolvedValue(principalUser as never);
    render(
      <UserManagementModal
        open
        tenantSlug="acme"
        tenantName="Acme"
        user={principalUser as never}
        onClose={jest.fn()}
        onSaved={jest.fn()}
        onDeleted={jest.fn()}
      />,
    );

    expect(await screen.findByLabelText('Nombres')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
    expect(usersApiMock.update).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Esta cuenta es el administrador principal de la empresa/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar usuario' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Rol')).toBeDisabled();
    expect(screen.getByLabelText('Estado')).toBeDisabled();
  });

  it('normaliza teléfono a E.164 y omite nombres vacíos sin cambio en el payload', async () => {
    const userWithoutNames = {
      ...baseUser,
      firstName: null,
      lastName: null,
      phone: null,
    };
    usersApiMock.getOne.mockResolvedValue(userWithoutNames as never);
    usersApiMock.update.mockResolvedValue({
      ...userWithoutNames,
      phone: '+573009998877',
    } as never);

    render(
      <UserManagementModal
        open
        tenantSlug="acme"
        tenantName="Acme"
        user={userWithoutNames as never}
        onClose={jest.fn()}
        onSaved={jest.fn()}
        onDeleted={jest.fn()}
      />,
    );

    const phoneInput = await screen.findByLabelText('Teléfono (E.164)');
    fireEvent.change(phoneInput, { target: { value: '3009998877' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(usersApiMock.update).toHaveBeenCalled();
    });

    const payload = usersApiMock.update.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(payload.phone).toBe('+573009998877');
    expect(payload).not.toHaveProperty('firstName');
    expect(payload).not.toHaveProperty('lastName');
  });
});
