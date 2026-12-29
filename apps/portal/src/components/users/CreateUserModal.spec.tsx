import { useRef, useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  AccessPermissionAvailability,
  AccessPermissionCatalogVersion,
  AccessPermissionKey,
  UserRole,
} from '@iwana/shared';
import type { AccessProfileView } from '@/lib/api-client';
import { pressVeil } from '@/test-utils/layer-veil';
import { CreateUserModal } from './CreateUserModal';

const compatibilityMatrix: Record<UserRole, AccessPermissionKey[]> = {
  [UserRole.ADMIN]: [],
  [UserRole.NOC]: [],
  [UserRole.SUPPORT]: [],
  [UserRole.SALES]: [],
  [UserRole.TECHNICIAN]: [AccessPermissionKey.SETTINGS_READ],
  [UserRole.ACCOUNTANT]: [],
  [UserRole.HR]: [],
  [UserRole.SUBSCRIBER]: [],
  [UserRole.CONTRACTOR]: [],
  [UserRole.PARTNER]: [],
  [UserRole.AUDITOR]: [],
  [UserRole.INVESTOR]: [],
  [UserRole.WAREHOUSE]: [],
};

describe('CreateUserModal', () => {
  it('should show and hide success state based on temp password props', async () => {
    const { rerender } = render(
      <CreateUserModal
        isOpen={true}
        onClose={jest.fn()}
        onSubmit={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        accessCatalog={null}
        availableProfiles={[]}
        tempPassword={null}
        tempPasswordEmail={null}
      />,
    );

    await screen.findByRole('dialog', { name: 'Crear usuario interno' });
    expect(screen.queryByText('Clave temporal')).not.toBeInTheDocument();

    rerender(
      <CreateUserModal
        isOpen={true}
        onClose={jest.fn()}
        onSubmit={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        accessCatalog={null}
        availableProfiles={[]}
        tempPassword="temporal-123"
        tempPasswordEmail="nuevo@empresa.com"
      />,
    );

    expect(await screen.findByText('Clave temporal')).toBeInTheDocument();
    expect(screen.getByText('Contraseña de un solo uso')).toBeInTheDocument();
    expect(
      screen.getByText(
        /esta contraseña solo se muestra una vez\. el usuario deberá cambiarla en el próximo inicio de sesión/i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Entendido' })).toBeInTheDocument();

    rerender(
      <CreateUserModal
        isOpen={true}
        onClose={jest.fn()}
        onSubmit={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        accessCatalog={null}
        availableProfiles={[]}
        tempPassword={null}
        tempPasswordEmail={null}
      />,
    );

    await screen.findByRole('dialog', { name: 'Crear usuario interno' });
    expect(screen.queryByText('Clave temporal')).not.toBeInTheDocument();
  });

  it('should clear temporary password and close modal after confirming secret was saved', async () => {
    const onClose = jest.fn();
    const onDismissSuccess = jest.fn();

    render(
      <CreateUserModal
        isOpen={true}
        onClose={onClose}
        onSubmit={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        accessCatalog={null}
        availableProfiles={[]}
        tempPassword="temporal-123"
        tempPasswordEmail="nuevo@empresa.com"
        onDismissSuccess={onDismissSuccess}
      />,
    );

    await screen.findByText('Clave temporal');
    fireEvent.click(screen.getByRole('button', { name: 'Entendido' }));

    expect(onDismissSuccess).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText(/¿Ya guardaste la contraseña temporal/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ya la guardé' }));

    expect(onDismissSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('pide confirmación al cerrar el reveal si el secreto no se guardó', async () => {
    const onClose = jest.fn();
    const onDismissSuccess = jest.fn();

    render(
      <CreateUserModal
        isOpen={true}
        onClose={onClose}
        onSubmit={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        accessCatalog={null}
        availableProfiles={[]}
        tempPassword="temporal-123"
        tempPasswordEmail="nuevo@empresa.com"
        onDismissSuccess={onDismissSuccess}
      />,
    );

    await screen.findByText('Clave temporal');
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar Usuario creado' }));

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText(/¿ya guardaste la contraseña temporal\?/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Seguir aquí' }));
    expect(screen.queryByText(/¿ya guardaste la contraseña temporal\?/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar Usuario creado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ya la guardé' }));
    expect(onDismissSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('permite cerrar libremente tras Copiar', async () => {
    const onClose = jest.fn();
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    render(
      <CreateUserModal
        isOpen={true}
        onClose={onClose}
        onSubmit={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        accessCatalog={null}
        availableProfiles={[]}
        tempPassword="temporal-123"
        tempPasswordEmail="nuevo@empresa.com"
        onDismissSuccess={jest.fn()}
      />,
    );

    await screen.findByText('Clave temporal');
    fireEvent.click(screen.getByRole('button', { name: 'Copiar' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('temporal-123');
      expect(screen.getByText('Copiado')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar Usuario creado' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('should close the dialog when pressing Escape', async () => {
    const onClose = jest.fn();

    render(
      <CreateUserModal
        isOpen={true}
        onClose={onClose}
        onSubmit={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        accessCatalog={null}
        availableProfiles={[]}
      />,
    );

    await screen.findByRole('dialog', { name: 'Crear usuario interno' });
    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('muestra FormStatus de error cuando falla la creación', async () => {
    render(
      <CreateUserModal
        isOpen={true}
        onClose={jest.fn()}
        onSubmit={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error="El correo ya está registrado."
        accessCatalog={null}
        availableProfiles={[]}
      />,
    );

    await screen.findByRole('dialog', { name: 'Crear usuario interno' });
    expect(screen.getByText('No se pudo crear el usuario.')).toBeInTheDocument();
    expect(screen.getByText('El correo ya está registrado.')).toBeInTheDocument();
  });

  it('mantiene la región de estado montada en reposo (contrato FormStatus)', async () => {
    render(
      <CreateUserModal
        isOpen={true}
        onClose={jest.fn()}
        onSubmit={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        accessCatalog={null}
        availableProfiles={[]}
      />,
    );

    await screen.findByRole('dialog', { name: 'Crear usuario interno' });
    const region = screen.getByRole('status');
    expect(region).toBeInTheDocument();
    expect(region).toHaveTextContent('');
  });

  it('should return selected company roles with the create payload', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);

    render(
      <CreateUserModal
        isOpen={true}
        onClose={jest.fn()}
        onSubmit={onSubmit}
        isSubmitting={false}
        error={null}
        accessCatalog={{
          version: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
          permissions: [
            {
              id: 'perm-1',
              tenantId: 'tenant-1',
              permissionKey: AccessPermissionKey.SETTINGS_READ,
              moduleKey: 'settings',
              action: 'read',
              description: 'Ver centro de Configuración',
              catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
              availability: AccessPermissionAvailability.ASSIGNABLE,
              personalData: false,
              purpose: null,
              isSystem: true,
              isActive: true,
            },
          ],
          compatibilityMatrix,
        }}
        availableProfiles={[
          {
            id: 'template-tech',
            name: 'Técnico de campo',
            description: 'Plantilla de campo',
            baseRoleConstraint: UserRole.TECHNICIAN,
            purpose: null,
            standardTemplateRole: UserRole.TECHNICIAN,
            scopeSiteId: null,
            isSystem: true,
            isActive: true,
            permissions: [AccessPermissionKey.WFM_SCHEDULE_READ],
            createdAt: '2026-05-25T00:00:00.000Z',
            updatedAt: '2026-05-25T00:00:00.000Z',
          },
        ]}
      />,
    );

    fireEvent.change(screen.getByLabelText(/correo electrónico/i), {
      target: { value: 'nuevo@empresa.com' },
    });
    fireEvent.click(screen.getByRole('combobox', { name: 'Categoría base' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Técnico de campo' }));
    expect(await screen.findByRole('heading', { name: 'Perfiles de acceso' })).toBeInTheDocument();
    // RF-ACC-26: el acceso estándar de la categoría llega marcado.
    expect(await screen.findByRole('checkbox', { name: 'Técnico de campo' })).toBeChecked();
    expect(screen.getByRole('link', { name: 'Perfiles de acceso' })).toHaveAttribute(
      'href',
      '/dashboard/settings/access',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Crear usuario' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'nuevo@empresa.com',
          role: UserRole.TECHNICIAN,
          isOperationalResource: true,
        }),
        ['template-tech'],
      );
    });
  });

  it('oculta datos de perfil detrás de disclosure colapsado por defecto', async () => {
    render(
      <CreateUserModal
        isOpen={true}
        onClose={jest.fn()}
        onSubmit={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        accessCatalog={null}
        availableProfiles={[]}
      />,
    );

    await screen.findByRole('dialog', { name: 'Crear usuario interno' });
    const summary = screen.getByText('Datos de perfil (opcional)');
    const details = summary.closest('details');
    expect(details).toBeTruthy();
    expect(details).not.toHaveAttribute('open');

    fireEvent.click(summary);
    expect(details).toHaveAttribute('open');
    expect(screen.getByLabelText(/disponible para despacho operativo/i)).toBeInTheDocument();
  });

  describe('acceso estándar (RF-ACC-26)', () => {
    const buildProfile = (
      id: string,
      name: string,
      role: UserRole,
      overrides: Partial<AccessProfileView> = {},
    ): AccessProfileView => ({
      id,
      name,
      description: null,
      baseRoleConstraint: role,
      purpose: null,
      standardTemplateRole: role,
      scopeSiteId: null,
      isSystem: true,
      isActive: true,
      permissions: [],
      createdAt: '2026-05-25T00:00:00.000Z',
      updatedAt: '2026-05-25T00:00:00.000Z',
      ...overrides,
    });
    // Referencias estables para efectos con dependencias de array
    const profiles = [
      buildProfile('tpl-tech', 'Técnico de campo', UserRole.TECHNICIAN),
      buildProfile('tpl-noc', 'Monitoreo operativo', UserRole.NOC),
      buildProfile('tpl-admin', 'Administrador general', UserRole.ADMIN),
      buildProfile('tpl-wh', 'Compras y almacén', UserRole.WAREHOUSE),
      buildProfile('own-1', 'Cobertura de zona', UserRole.TECHNICIAN, {
        isSystem: false,
        standardTemplateRole: null,
      }),
    ];

    async function openAs(role: string, onSubmit = jest.fn().mockResolvedValue(undefined)) {
      render(
        <CreateUserModal
          isOpen={true}
          onClose={jest.fn()}
          onSubmit={onSubmit}
          isSubmitting={false}
          error={null}
          accessCatalog={null}
          availableProfiles={profiles}
        />,
      );
      await screen.findByRole('dialog', { name: 'Crear usuario interno' });
      fireEvent.click(screen.getByRole('combobox', { name: 'Categoría base' }));
      fireEvent.click(await screen.findByRole('option', { name: role }));
      return onSubmit;
    }

    it('CA-USR-07: al cambiar la categoría intercambia el acceso estándar y conserva los perfiles propios', async () => {
      await openAs('Técnico de campo');
      expect(await screen.findByRole('checkbox', { name: 'Técnico de campo' })).toBeChecked();
      fireEvent.click(screen.getByRole('checkbox', { name: 'Cobertura de zona' }));

      fireEvent.click(screen.getByRole('combobox', { name: 'Categoría base' }));
      fireEvent.click(await screen.findByRole('option', { name: 'Monitoreo operativo' }));

      await waitFor(() =>
        expect(screen.getByRole('checkbox', { name: 'Monitoreo operativo' })).toBeChecked(),
      );
      expect(screen.getByRole('checkbox', { name: 'Técnico de campo' })).not.toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Cobertura de zona' })).toBeChecked();
      // Como antes, no hay alerta de descarte: esa advertencia solo existe en edición.
      expect(
        screen.queryByText('Perfiles descartados por el cambio de tipo de usuario'),
      ).not.toBeInTheDocument();
    });

    it('ofrece «Compras y almacén» y marca su acceso estándar', async () => {
      await openAs('Compras y almacén');
      expect(await screen.findByRole('checkbox', { name: 'Compras y almacén' })).toBeChecked();
    });

    it('al elegir Administrador avisa del acceso completo, también con su perfil desmarcado', async () => {
      await openAs('Administrador');
      expect(await screen.findByText('Acceso completo')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('checkbox', { name: 'Administrador general' }));
      expect(screen.getByText('Acceso completo')).toBeInTheDocument();
      expect(screen.queryByText('Sin el acceso estándar')).not.toBeInTheDocument();
    });

    it('desmarcar el acceso estándar lo avisa y se envía sin él', async () => {
      const onSubmit = await openAs('Técnico de campo');
      expect(screen.queryByText('Sin el acceso estándar')).not.toBeInTheDocument();

      fireEvent.click(await screen.findByRole('checkbox', { name: 'Técnico de campo' }));

      expect(await screen.findByText('Sin el acceso estándar')).toBeInTheDocument();
      expect(
        screen.getByText(
          /«Técnico de campo» no está marcado\. Al guardar, esta persona quedará sin/,
        ),
      ).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText(/correo electrónico/i), {
        target: { value: 'nuevo@empresa.com' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Crear usuario' }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.anything(), []));
    });
  });

  describe('capa del diálogo (§3.16)', () => {
    const baseProps = {
      isOpen: true,
      onSubmit: jest.fn().mockResolvedValue(undefined),
      isSubmitting: false,
      error: null,
      accessCatalog: null,
      availableProfiles: [] as AccessProfileView[],
    };

    it('sin campos tocados el velo cierra el diálogo', async () => {
      const onClose = jest.fn();
      render(<CreateUserModal {...baseProps} onClose={onClose} />);
      await screen.findByRole('dialog', { name: 'Crear usuario interno' });

      pressVeil();

      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('con un campo tocado el velo no cierra el diálogo', async () => {
      const onClose = jest.fn();
      render(<CreateUserModal {...baseProps} onClose={onClose} />);
      await screen.findByRole('dialog', { name: 'Crear usuario interno' });

      fireEvent.change(screen.getByLabelText(/correo electrónico/i), {
        target: { value: 'nuevo@empresa.com' },
      });
      pressVeil();

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog', { name: 'Crear usuario interno' })).toBeInTheDocument();
    });

    it('con un campo tocado vía Select del DS el velo tampoco cierra', async () => {
      const onClose = jest.fn();
      render(<CreateUserModal {...baseProps} onClose={onClose} />);
      await screen.findByRole('dialog', { name: 'Crear usuario interno' });

      fireEvent.click(screen.getByRole('combobox', { name: 'Categoría base' }));
      fireEvent.click(await screen.findByRole('option', { name: 'Técnico de campo' }));
      pressVeil();

      expect(onClose).not.toHaveBeenCalled();
    });

    it('el reveal de la contraseña es un alertdialog y el velo no lo cierra', async () => {
      const onClose = jest.fn();
      render(
        <CreateUserModal
          {...baseProps}
          onClose={onClose}
          tempPassword="temporal-123"
          tempPasswordEmail="nuevo@empresa.com"
        />,
      );

      await screen.findByRole('alertdialog', { name: 'Usuario creado' });
      pressVeil();

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.queryByText(/¿ya guardaste la contraseña temporal\?/i)).not.toBeInTheDocument();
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
            <CreateUserModal
              {...baseProps}
              isOpen={open}
              onClose={() => setOpen(false)}
              returnFocusFallbackRef={anchorRef}
            />
          </>
        );
      }
      render(<Harness />);
      await screen.findByRole('dialog', { name: 'Crear usuario interno' });

      fireEvent.keyDown(document, { key: 'Escape' });

      await waitFor(() => expect(screen.getByRole('heading', { name: 'Usuarios' })).toHaveFocus());
    });
  });
});
