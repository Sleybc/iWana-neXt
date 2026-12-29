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
import { EditUserModal, formatDiscardedProfilesMessage } from './EditUserModal';

const changeLoginEmailAsAdminMock = jest.fn();
const getEffectivePermissionsMock = jest.fn();

jest.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  }

  return {
    ApiError,
    usersApi: {
      changeLoginEmailAsAdmin: (...args: unknown[]) => changeLoginEmailAsAdminMock(...args),
    },
    accessControlApi: {
      getEffectivePermissions: (...args: unknown[]) => getEffectivePermissionsMock(...args),
    },
  };
});

const baseUser = {
  id: 'user-1',
  email: 'tecnico@empresa.com',
  role: UserRole.TECHNICIAN,
  status: 'ACTIVE',
  tenantId: 'tenant-1',
  mfaEnabled: false,
  mfaRequired: false,
  isOperationalResource: true,
  emailVerified: true,
  passwordResetRequired: false,
  lastLoginAt: null,
  createdAt: '2026-05-25T00:00:00.000Z',
  updatedAt: '2026-05-25T00:00:00.000Z',
  deletedAt: null,
  firstName: 'Tania',
  lastName: 'Tecnica',
  phone: null,
  jobTitle: 'Tecnica',
  documentType: null,
  documentNumber: null,
  avatarUrl: null,
} as const;

const defaultModalProps = {
  isOpen: true,
  user: baseUser,
  onClose: jest.fn(),
  onSubmit: jest.fn().mockResolvedValue(undefined),
  isSubmitting: false,
  error: null,
  accessCatalog: null,
  availableProfiles: [] as never[],
  initialCompanyRoleIds: [] as string[],
};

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

describe('EditUserModal', () => {
  it('modo datos (users.data.manage): solo los datos de la persona y nunca campos de gobierno', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    const { container } = render(
      <EditUserModal {...defaultModalProps} onSubmit={onSubmit} mode="data" />,
    );

    expect(screen.getByText('Editar datos del usuario')).toBeInTheDocument();
    // Sin estado, categoría, correo de acceso, accesos efectivos, verificación en dos pasos ni despacho.
    expect(screen.queryByRole('combobox', { name: 'Estado' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Categoría base' })).not.toBeInTheDocument();
    expect(screen.queryByText('Correo de inicio de sesión')).not.toBeInTheDocument();
    expect(screen.queryByText('Requerir verificación en dos pasos')).not.toBeInTheDocument();
    expect(screen.queryByText('Disponible para despacho operativo')).not.toBeInTheDocument();
    expect(getEffectivePermissionsMock).not.toHaveBeenCalled();
    expect(container.ownerDocument.querySelector('details')).toHaveAttribute('open');

    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Tatiana' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({ firstName: 'Tatiana' }, []);
  });

  it('modo datos: un usuario sin campos de seguridad (rol ausente) se edita sin error', () => {
    const { role: _role, mfaRequired: _mfa, ...sinSeguridad } = baseUser;
    render(<EditUserModal {...defaultModalProps} user={sinSeguridad} mode="data" />);

    expect(screen.getByLabelText('Nombre')).toHaveValue('Tania');
  });

  beforeEach(() => {
    changeLoginEmailAsAdminMock.mockReset();
    getEffectivePermissionsMock.mockReset();
    getEffectivePermissionsMock.mockResolvedValue({
      userId: 'user-1',
      role: UserRole.TECHNICIAN,
      effectivePermissions: [AccessPermissionKey.SETTINGS_READ],
      recoveryPermissions: [],
      profileSources: [],
    });
    let uuidSeq = 0;
    Object.defineProperty(globalThis, 'crypto', {
      value: {
        randomUUID: () => {
          uuidSeq += 1;
          return `22222222-2222-4222-8222-22222222222${uuidSeq}`;
        },
      },
      configurable: true,
    });
  });

  it('should render access section without credentials reset; profile fields stay collapsed', async () => {
    render(
      <EditUserModal
        isOpen={true}
        user={{
          id: 'user-1',
          email: 'tecnico@empresa.com',
          role: UserRole.TECHNICIAN,
          status: 'ACTIVE',
          tenantId: 'tenant-1',
          mfaEnabled: false,
          mfaRequired: false,
          isOperationalResource: true,
          emailVerified: true,
          passwordResetRequired: false,
          lastLoginAt: null,
          createdAt: '2026-05-25T00:00:00.000Z',
          updatedAt: '2026-05-25T00:00:00.000Z',
          deletedAt: null,
          firstName: 'Tania',
          lastName: 'Tecnica',
          phone: null,
          jobTitle: 'Tecnica',
          documentType: null,
          documentNumber: null,
          avatarUrl: null,
        }}
        onClose={jest.fn()}
        onSubmit={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        accessCatalog={null}
        availableProfiles={[]}
        initialCompanyRoleIds={[]}
      />,
    );

    await screen.findByRole('dialog', { name: 'Editar usuario' });

    expect(screen.getByRole('heading', { name: 'Acceso' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Correo de inicio de sesión' })).toBeInTheDocument();
    expect(screen.getByText('Datos de perfil')).toBeInTheDocument();
    expect(screen.queryByText('Credenciales y acceso')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Restablecer contraseña')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Estado' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Categoría base' })).toBeInTheDocument();

    fireEvent.click(screen.getByText('Datos de perfil'));
    expect(screen.getByRole('combobox', { name: 'Tipo de documento' })).toBeInTheDocument();
    expect(screen.getByLabelText(/cargo/i)).toBeInTheDocument();
  });

  it('should close the dialog when pressing Escape', async () => {
    const onClose = jest.fn();

    render(
      <EditUserModal
        isOpen={true}
        user={{
          id: 'user-1',
          email: 'tecnico@empresa.com',
          role: UserRole.TECHNICIAN,
          status: 'ACTIVE',
          tenantId: 'tenant-1',
          mfaEnabled: false,
          mfaRequired: false,
          isOperationalResource: true,
          emailVerified: true,
          passwordResetRequired: false,
          lastLoginAt: null,
          createdAt: '2026-05-25T00:00:00.000Z',
          updatedAt: '2026-05-25T00:00:00.000Z',
          deletedAt: null,
          firstName: 'Tania',
          lastName: 'Tecnica',
          phone: null,
          jobTitle: 'Tecnica',
          documentType: null,
          documentNumber: null,
          avatarUrl: null,
        }}
        onClose={onClose}
        onSubmit={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        accessCatalog={null}
        availableProfiles={[]}
        initialCompanyRoleIds={[]}
      />,
    );

    await screen.findByRole('dialog', { name: 'Editar usuario' });
    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('should preserve initial company role ids when available profiles have not loaded', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);

    render(
      <EditUserModal
        isOpen={true}
        user={{
          id: 'user-1',
          email: 'tecnico@empresa.com',
          role: UserRole.TECHNICIAN,
          status: 'ACTIVE',
          tenantId: 'tenant-1',
          mfaEnabled: false,
          mfaRequired: false,
          isOperationalResource: true,
          emailVerified: true,
          passwordResetRequired: false,
          lastLoginAt: null,
          createdAt: '2026-05-25T00:00:00.000Z',
          updatedAt: '2026-05-25T00:00:00.000Z',
          deletedAt: null,
          firstName: 'Tania',
          lastName: 'Tecnica',
          phone: null,
          jobTitle: 'Tecnica',
          documentType: null,
          documentNumber: null,
          avatarUrl: null,
        }}
        onClose={jest.fn()}
        onSubmit={onSubmit}
        isSubmitting={false}
        error={null}
        accessCatalog={null}
        availableProfiles={[]}
        initialCompanyRoleIds={['template-tech']}
      />,
    );

    // Abrir perfil colapsado y cambiar un campo no relacionado con roles
    fireEvent.click(screen.getByText('Datos de perfil'));
    fireEvent.change(screen.getByLabelText(/cargo/i), {
      target: { value: 'Nuevo cargo' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    // Los roles iniciales deben preservarse; no deben enviarse como array vacio
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ jobTitle: 'Nuevo cargo' }), [
        'template-tech',
      ]);
    });
  });

  it('should save selected company roles even when no user fields changed', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);

    render(
      <EditUserModal
        isOpen={true}
        user={{
          id: 'user-1',
          email: 'tecnico@empresa.com',
          role: UserRole.TECHNICIAN,
          status: 'ACTIVE',
          tenantId: 'tenant-1',
          mfaEnabled: false,
          mfaRequired: false,
          isOperationalResource: true,
          emailVerified: true,
          passwordResetRequired: false,
          lastLoginAt: null,
          createdAt: '2026-05-25T00:00:00.000Z',
          updatedAt: '2026-05-25T00:00:00.000Z',
          deletedAt: null,
          firstName: 'Tania',
          lastName: 'Tecnica',
          phone: null,
          jobTitle: 'Tecnica',
          documentType: null,
          documentNumber: null,
          avatarUrl: null,
        }}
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
        initialCompanyRoleIds={[]}
      />,
    );

    expect(await screen.findByText('Perfiles de acceso')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Técnico de campo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({}, ['template-tech']);
    });
  });

  it('CA-ACC-POST-06: shows suggested-profile help in the edit peek when a suggested profile is selected', async () => {
    render(
      <EditUserModal
        isOpen={true}
        user={baseUser}
        onClose={jest.fn()}
        onSubmit={jest.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        error={null}
        accessCatalog={{
          version: AccessPermissionCatalogVersion.MOD00_ACCESS_V2,
          permissions: [
            {
              id: 'perm-1',
              tenantId: 'tenant-1',
              permissionKey: AccessPermissionKey.SETTINGS_READ,
              moduleKey: 'settings',
              action: 'read',
              description: 'Ver centro de Configuración',
              catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V2,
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
            description: 'Perfil sugerido de campo',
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
        initialCompanyRoleIds={['template-tech']}
      />,
    );

    expect(await screen.findByRole('dialog', { name: 'Editar usuario' })).toBeInTheDocument();
    expect(screen.getByText(/Un perfil sugerido no se edita en/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Perfiles de acceso' })).toHaveAttribute(
      'href',
      '/dashboard/settings/access',
    );

    fireEvent.click(screen.getByRole('checkbox', { name: 'Técnico de campo' }));

    expect(screen.queryByText(/Un perfil sugerido no se edita en/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Perfiles de acceso' })).not.toBeInTheDocument();
  });

  it('should send operational dispatch changes when the checkbox is toggled', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);

    render(
      <EditUserModal
        isOpen={true}
        user={{
          id: 'user-1',
          email: 'tecnico@empresa.com',
          role: UserRole.TECHNICIAN,
          status: 'ACTIVE',
          tenantId: 'tenant-1',
          mfaEnabled: false,
          mfaRequired: false,
          isOperationalResource: true,
          emailVerified: true,
          passwordResetRequired: false,
          lastLoginAt: null,
          createdAt: '2026-05-25T00:00:00.000Z',
          updatedAt: '2026-05-25T00:00:00.000Z',
          deletedAt: null,
          firstName: 'Tania',
          lastName: 'Tecnica',
          phone: null,
          jobTitle: 'Tecnica',
          documentType: null,
          documentNumber: null,
          avatarUrl: null,
        }}
        onClose={jest.fn()}
        onSubmit={onSubmit}
        isSubmitting={false}
        error={null}
        accessCatalog={null}
        availableProfiles={[]}
        initialCompanyRoleIds={[]}
      />,
    );

    fireEvent.click(screen.getByText('Datos de perfil'));
    fireEvent.click(screen.getByLabelText(/disponible para despacho operativo/i));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({ isOperationalResource: false }, []);
    });
  });

  it('G5: guarda email admin vía changeLoginEmailAsAdmin y reutiliza Idempotency-Key', async () => {
    const onEmailChanged = jest.fn();
    changeLoginEmailAsAdminMock
      .mockRejectedValueOnce(new Error('fallo transitorio'))
      .mockResolvedValueOnce({ ...baseUser, email: 'nuevo@empresa.com' });

    render(<EditUserModal {...defaultModalProps} onEmailChanged={onEmailChanged} />);

    await screen.findByRole('dialog', { name: 'Editar usuario' });

    const emailInput = screen.getByDisplayValue('tecnico@empresa.com');
    fireEvent.change(emailInput, { target: { value: 'nuevo@empresa.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar correo' }));

    expect(
      await screen.findByRole('button', { name: 'Confirmar cambio de correo' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar cambio de correo' }));

    await waitFor(() => {
      expect(changeLoginEmailAsAdminMock).toHaveBeenCalledTimes(1);
    });

    // Reintento de la misma intención: volver a abrir confirmación y guardar
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar correo' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar cambio de correo' }));

    await waitFor(() => {
      expect(changeLoginEmailAsAdminMock).toHaveBeenCalledTimes(2);
    });

    expect(changeLoginEmailAsAdminMock).toHaveBeenNthCalledWith(
      1,
      'user-1',
      { email: 'nuevo@empresa.com' },
      '22222222-2222-4222-8222-222222222221',
    );
    expect(changeLoginEmailAsAdminMock).toHaveBeenNthCalledWith(
      2,
      'user-1',
      { email: 'nuevo@empresa.com' },
      '22222222-2222-4222-8222-222222222221',
    );
    expect(onEmailChanged).toHaveBeenCalledTimes(1);
  });

  describe('panel Accesos efectivos y advertencia de cambio de tipo (spec MOD00 §4)', () => {
    const summaryBase = {
      userId: 'user-1',
      role: UserRole.TECHNICIAN,
      effectivePermissions: [AccessPermissionKey.SETTINGS_READ] as AccessPermissionKey[],
      recoveryPermissions: [AccessPermissionKey.SETTINGS_READ] as AccessPermissionKey[],
      profileSources: [] as Array<{
        profileId: string;
        profileName: string;
        permissions: AccessPermissionKey[];
      }>,
    };

    function expandEffectivePanel() {
      fireEvent.click(screen.getByText('Accesos efectivos'));
    }

    it('CA-USR-01: monta colapsado, pide el resumen al abrir y refresca tras guardar', async () => {
      const onSubmit = jest.fn().mockResolvedValue(undefined);

      render(<EditUserModal {...defaultModalProps} onSubmit={onSubmit} />);

      await screen.findByRole('dialog', { name: 'Editar usuario' });

      // Colapsado por defecto
      const details = screen.getByText('Accesos efectivos').closest('details');
      expect(details).not.toBeNull();
      expect(details).not.toHaveAttribute('open');
      await waitFor(() => {
        expect(getEffectivePermissionsMock).toHaveBeenCalledWith('user-1');
      });

      // Cambiar un campo para que el guardado prospere y refresque el panel
      fireEvent.click(screen.getByText('Datos de perfil'));
      fireEvent.change(screen.getByLabelText(/cargo/i), {
        target: { value: 'Nuevo cargo' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalled();
      });
      await waitFor(() => {
        expect(getEffectivePermissionsMock).toHaveBeenCalledTimes(2);
      });
    });

    it('CA-USR-02: clasifica el origen por cross-reference isSystem con fallback genérico', async () => {
      getEffectivePermissionsMock.mockResolvedValue({
        ...summaryBase,
        effectivePermissions: [
          AccessPermissionKey.SETTINGS_READ,
          AccessPermissionKey.WFM_SCHEDULE_READ,
        ],
        profileSources: [
          {
            profileId: 'tpl-tech',
            profileName: 'Plantilla técnica',
            permissions: [AccessPermissionKey.WFM_SCHEDULE_READ],
          },
          {
            profileId: 'custom-1',
            profileName: 'Perfil a medida',
            permissions: [],
          },
          {
            profileId: 'missing-1',
            profileName: 'Fuente desaparecida',
            permissions: [],
          },
        ],
      });

      render(
        <EditUserModal
          {...defaultModalProps}
          availableProfiles={[
            {
              id: 'tpl-tech',
              name: 'Plantilla técnica DB',
              description: null,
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
            {
              id: 'custom-1',
              name: 'Perfil a medida',
              description: null,
              baseRoleConstraint: UserRole.TECHNICIAN,
              purpose: null,
              standardTemplateRole: null,
              scopeSiteId: null,
              isSystem: false,
              isActive: true,
              permissions: [],
              createdAt: '2026-05-25T00:00:00.000Z',
              updatedAt: '2026-05-25T00:00:00.000Z',
            },
          ]}
        />,
      );

      await screen.findByRole('dialog', { name: 'Editar usuario' });
      expandEffectivePanel();

      expect(await screen.findByText('Perfil sugerido')).toBeInTheDocument();
      expect(screen.getByText('Perfil personalizado')).toBeInTheDocument();
      // Fallback: id ausente en availableProfiles → etiqueta genérica + nombre del summary
      expect(screen.getByText('Perfil de acceso')).toBeInTheDocument();
      expect(screen.getByText('Fuente desaparecida')).toBeInTheDocument();
      // Nunca ids internos visibles
      expect(screen.queryByText('missing-1')).not.toBeInTheDocument();
      expect(screen.getByText('Accesos incluidos en la categoría base')).toBeInTheDocument();
    });

    it('CA-USR-03: con availableProfiles vacío usa la etiqueta genérica y no bloquea', async () => {
      getEffectivePermissionsMock.mockResolvedValue({
        ...summaryBase,
        profileSources: [{ profileId: 'any', profileName: 'Respaldo', permissions: [] }],
      });

      render(<EditUserModal {...defaultModalProps} />);

      await screen.findByRole('dialog', { name: 'Editar usuario' });
      expandEffectivePanel();

      expect(await screen.findByText('Perfil de acceso')).toBeInTheDocument();
      expect(screen.getByText('Respaldo')).toBeInTheDocument();
    });

    it('CA-USR-08: error de carga muestra copy sanitizado + Reintentar, sin error.message', async () => {
      getEffectivePermissionsMock.mockRejectedValue(new Error(' boom secreto '));

      render(<EditUserModal {...defaultModalProps} />);

      await screen.findByRole('dialog', { name: 'Editar usuario' });
      expandEffectivePanel();

      expect(
        await screen.findByText('No pudimos cargar los accesos efectivos. Intenta nuevamente.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(/boom secreto/)).not.toBeInTheDocument();

      getEffectivePermissionsMock.mockResolvedValue(summaryBase);
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

      await waitFor(() => {
        expect(getEffectivePermissionsMock).toHaveBeenCalledTimes(2);
      });
    });

    describe('acceso estándar (RF-ACC-26)', () => {
      const buildProfile = (
        id: string,
        name: string,
        role: UserRole,
        isTemplate: boolean,
      ): AccessProfileView => ({
        id,
        name,
        description: null,
        baseRoleConstraint: role,
        purpose: null,
        standardTemplateRole: isTemplate ? role : null,
        scopeSiteId: null,
        isSystem: isTemplate,
        isActive: true,
        permissions: [] as AccessPermissionKey[],
        createdAt: '2026-05-25T00:00:00.000Z',
        updatedAt: '2026-05-25T00:00:00.000Z',
      });
      // Referencias estables: el effect de apertura depende de estas props
      const profiles = [
        buildProfile('tpl-tech', 'Técnico de campo', UserRole.TECHNICIAN, true),
        buildProfile('tpl-noc', 'Monitoreo operativo', UserRole.NOC, true),
        buildProfile('own-1', 'Cobertura de zona', UserRole.TECHNICIAN, false),
        buildProfile('tpl-admin', 'Administrador general', UserRole.ADMIN, true),
        buildProfile('tpl-wh', 'Compras y almacén', UserRole.WAREHOUSE, true),
      ];
      const initialIds = ['tpl-tech', 'own-1'];

      it('CA-USR-05/06: al cambiar el tipo de usuario intercambia el acceso estándar, conserva los propios y no hay alerta de descarte', async () => {
        const onSubmit = jest.fn().mockResolvedValue(undefined);
        render(
          <EditUserModal
            {...defaultModalProps}
            onSubmit={onSubmit}
            availableProfiles={profiles}
            initialCompanyRoleIds={initialIds}
          />,
        );

        await screen.findByRole('dialog', { name: 'Editar usuario' });
        expect(screen.getByRole('checkbox', { name: 'Técnico de campo' })).toBeChecked();

        // Cambiar el tipo de usuario (Select custom: clic en trigger + opción)
        fireEvent.click(screen.getByRole('combobox', { name: 'Categoría base' }));
        fireEvent.click(await screen.findByRole('option', { name: 'Monitoreo operativo' }));

        await waitFor(() =>
          expect(screen.getByRole('checkbox', { name: 'Monitoreo operativo' })).toBeChecked(),
        );
        expect(screen.getByRole('checkbox', { name: 'Técnico de campo' })).not.toBeChecked();
        expect(screen.getByRole('checkbox', { name: 'Cobertura de zona' })).toBeChecked();
        expect(
          screen.queryByText('Perfiles descartados por el cambio de tipo de usuario'),
        ).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
        await waitFor(() =>
          expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ role: UserRole.NOC }), [
            'own-1',
            'tpl-noc',
          ]),
        );
      });

      it('pasar a una categoría externa descarta los perfiles, muestra la alerta y se envía con lista vacía', async () => {
        const onSubmit = jest.fn().mockResolvedValue(undefined);
        render(
          <EditUserModal
            {...defaultModalProps}
            onSubmit={onSubmit}
            availableProfiles={profiles}
            initialCompanyRoleIds={initialIds}
          />,
        );
        await screen.findByRole('dialog', { name: 'Editar usuario' });

        fireEvent.click(screen.getByRole('combobox', { name: 'Categoría base' }));
        fireEvent.click(await screen.findByRole('option', { name: 'Suscriptor' }));

        expect(
          await screen.findByText('Perfiles descartados por el cambio de tipo de usuario'),
        ).toBeInTheDocument();
        expect(
          screen.getByText(
            'Al cambiar el tipo de usuario, 2 perfiles dejaron de ser compatibles y se desmarcaron: Técnico de campo y Cobertura de zona. Al guardar, quedarán sin asignar.',
          ),
        ).toBeInTheDocument();
        expect(
          screen.queryByRole('checkbox', { name: 'Técnico de campo' }),
        ).not.toBeInTheDocument();
        expect(
          screen.queryByRole('checkbox', { name: 'Cobertura de zona' }),
        ).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
        await waitFor(() =>
          expect(onSubmit).toHaveBeenCalledWith(
            expect.objectContaining({ role: UserRole.SUBSCRIBER }),
            [],
          ),
        );
      });

      it('al volver a la categoría original recupera su acceso estándar', async () => {
        render(
          <EditUserModal
            {...defaultModalProps}
            availableProfiles={profiles}
            initialCompanyRoleIds={initialIds}
          />,
        );
        await screen.findByRole('dialog', { name: 'Editar usuario' });

        fireEvent.click(screen.getByRole('combobox', { name: 'Categoría base' }));
        fireEvent.click(await screen.findByRole('option', { name: 'Monitoreo operativo' }));
        await waitFor(() =>
          expect(screen.getByRole('checkbox', { name: 'Técnico de campo' })).not.toBeChecked(),
        );
        fireEvent.click(screen.getByRole('combobox', { name: 'Categoría base' }));
        fireEvent.click(await screen.findByRole('option', { name: 'Técnico de campo' }));

        await waitFor(() =>
          expect(screen.getByRole('checkbox', { name: 'Técnico de campo' })).toBeChecked(),
        );
        expect(screen.getByRole('checkbox', { name: 'Monitoreo operativo' })).not.toBeChecked();
      });

      it.each([
        ['Compras y almacén', 'Compras y almacén', false],
        ['Administrador', 'Administrador general', true],
      ])(
        'al cambiar a %s marca su acceso estándar y avisa del acceso completo solo si aplica',
        async (option, template, fullAccess) => {
          render(
            <EditUserModal
              {...defaultModalProps}
              availableProfiles={profiles}
              initialCompanyRoleIds={initialIds}
            />,
          );
          await screen.findByRole('dialog', { name: 'Editar usuario' });
          expect(screen.queryByText('Acceso completo')).not.toBeInTheDocument();

          fireEvent.click(screen.getByRole('combobox', { name: 'Categoría base' }));
          fireEvent.click(await screen.findByRole('option', { name: option }));

          await waitFor(() =>
            expect(screen.getByRole('checkbox', { name: template })).toBeChecked(),
          );
          expect(screen.queryAllByText('Acceso completo')).toHaveLength(fullAccess ? 1 : 0);
        },
      );

      it('desmarcar el acceso estándar lo avisa y se envía sin él', async () => {
        const onSubmit = jest.fn().mockResolvedValue(undefined);
        render(
          <EditUserModal
            {...defaultModalProps}
            onSubmit={onSubmit}
            availableProfiles={profiles}
            initialCompanyRoleIds={initialIds}
          />,
        );
        await screen.findByRole('dialog', { name: 'Editar usuario' });
        expect(screen.queryByText('Sin el acceso estándar')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('checkbox', { name: 'Técnico de campo' }));

        expect(await screen.findByText('Sin el acceso estándar')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({}, ['own-1']));
      });
    });

    it('CA-USR-05: copy congelado para n = 3 y n > 3', () => {
      expect(formatDiscardedProfilesMessage(['A', 'B', 'C'])).toBe(
        'Al cambiar el tipo de usuario, 3 perfiles dejaron de ser compatibles y se desmarcaron: A, B y C. Al guardar, quedarán sin asignar.',
      );
      expect(formatDiscardedProfilesMessage(['A', 'B', 'C', 'D', 'E'])).toBe(
        'Al cambiar el tipo de usuario, 5 perfiles dejaron de ser compatibles y se desmarcaron: A, B, C y 2 más. Al guardar, quedarán sin asignar.',
      );
      expect(formatDiscardedProfilesMessage(['A', 'B'])).toBe(
        'Al cambiar el tipo de usuario, 2 perfiles dejaron de ser compatibles y se desmarcaron: A y B. Al guardar, quedarán sin asignar.',
      );
    });
  });
  describe('capa del panel lateral (§3.16)', () => {
    it('sin campos tocados el velo cierra el panel', async () => {
      const onClose = jest.fn();
      render(<EditUserModal {...defaultModalProps} onClose={onClose} />);
      await screen.findByRole('dialog', { name: 'Editar usuario' });

      pressVeil();

      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    it('con un campo tocado el velo no cierra el panel, pero la × sí', async () => {
      const onClose = jest.fn();
      render(<EditUserModal {...defaultModalProps} onClose={onClose} />);
      await screen.findByRole('dialog', { name: 'Editar usuario' });

      fireEvent.change(screen.getByDisplayValue('tecnico@empresa.com'), {
        target: { value: 'otro@empresa.com' },
      });
      pressVeil();
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Cerrar Editar usuario' }));
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    it('un cambio en el Select del DS cuenta como campo tocado para el velo', async () => {
      const onClose = jest.fn();
      render(<EditUserModal {...defaultModalProps} onClose={onClose} />);
      await screen.findByRole('dialog', { name: 'Editar usuario' });

      fireEvent.click(screen.getByRole('combobox', { name: 'Estado' }));
      fireEvent.click(await screen.findByRole('option', { name: 'Suspendido' }));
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
            <EditUserModal
              {...defaultModalProps}
              isOpen={open}
              onClose={() => setOpen(false)}
              returnFocusFallbackRef={anchorRef}
            />
          </>
        );
      }
      render(<Harness />);
      await screen.findByRole('dialog', { name: 'Editar usuario' });

      fireEvent.keyDown(document, { key: 'Escape' });

      await waitFor(() => expect(screen.getByRole('heading', { name: 'Usuarios' })).toHaveFocus());
    });
  });

  it('usuario protegido: estado y categoría quedan deshabilitados con el motivo visible', async () => {
    render(<EditUserModal {...defaultModalProps} user={{ ...baseUser, role: UserRole.ADMIN }} />);
    await screen.findByRole('dialog', { name: 'Editar usuario' });

    expect(screen.getByRole('combobox', { name: 'Estado' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Categoría base' })).toBeDisabled();
    expect(screen.getAllByText('No editable para roles protegidos')).toHaveLength(2);
  });

  it('el error al cambiar el correo se anuncia junto al campo', async () => {
    changeLoginEmailAsAdminMock.mockRejectedValueOnce(new Error('fallo transitorio'));
    render(<EditUserModal {...defaultModalProps} />);
    await screen.findByRole('dialog', { name: 'Editar usuario' });

    fireEvent.change(screen.getByDisplayValue('tecnico@empresa.com'), {
      target: { value: 'nuevo@empresa.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar correo' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar cambio de correo' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No fue posible completar la operación. Intenta de nuevo.');
    expect(screen.getByLabelText('Correo electrónico')).toHaveAccessibleDescription(
      'No fue posible completar la operación. Intenta de nuevo.',
    );
  });
  it('muestra el estado, la categoría y el tipo de documento guardados en los selectores', async () => {
    render(
      <EditUserModal
        {...defaultModalProps}
        user={{ ...baseUser, documentType: 'CC', documentNumber: '123456789' }}
      />,
    );
    await screen.findByRole('dialog', { name: 'Editar usuario' });

    expect(screen.getByRole('combobox', { name: 'Estado' })).toHaveTextContent('Activo');
    expect(screen.getByRole('combobox', { name: 'Categoría base' })).toHaveTextContent(
      'Técnico de campo',
    );
    fireEvent.click(screen.getByText('Datos de perfil'));
    expect(screen.getByRole('combobox', { name: 'Tipo de documento' })).not.toHaveTextContent(
      'Selecciona',
    );
  });
});
