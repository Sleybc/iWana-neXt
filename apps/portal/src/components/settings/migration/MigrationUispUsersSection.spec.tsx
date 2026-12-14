/**
 * Configuración → Importaciones → «Usuarios de UISP» (spec 2026-11-15 «usuarios» §2.1–§2.4;
 * plan 2026-11-15 bloque F).
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  UserRole,
  UserStatus,
  type ListMeta,
  type MigrationSourceConnection,
  type MigrationUispUser,
  type MigrationUispUsersListMeta,
} from '@iwana/shared';
import { AccessPermissionKey } from '@iwana/shared';
import {
  accessControlApi,
  ApiError,
  migrationApi,
  usersApi,
  type AccessProfileView,
  type InternalUser,
} from '@/lib/api-client';
import { pressVeil } from '@/test-utils/layer-veil';
import { chooseSelectOption } from '@/test-utils/select-option';
import { UISP_IMPORTABLE_ROLE_OPTIONS } from './migration-uisp-users-labels';
import { MigrationUispUsersSection } from './MigrationUispUsersSection';

/** El `Select` del DS es un combobox propio: se abre y se pulsa la opción por su texto visible. */
async function chooseRole(role: string) {
  const label = UISP_IMPORTABLE_ROLE_OPTIONS.find((option) => option.value === role)?.label;
  await chooseSelectOption('Rol para crear', label ?? role);
}

/** Sin valor devuelve el contexto sin proveedor (el comportamiento que el resto asume). */
const mockUsePermissions = jest.fn();
jest.mock('@/components/access-control/permissions-context', () => {
  const actual = jest.requireActual<
    typeof import('@/components/access-control/permissions-context')
  >('@/components/access-control/permissions-context');
  return {
    ...actual,
    usePermissions: () =>
      (mockUsePermissions() as ReturnType<typeof actual.usePermissions> | undefined) ??
      actual.STATIC_FALLBACK_PERMISSIONS_CONTEXT,
  };
});

function grantPermissions(...granted: AccessPermissionKey[]) {
  const set = new Set(granted);
  mockUsePermissions.mockReturnValue({
    status: 'ready',
    effectivePermissions: set,
    hasPermission: (key: AccessPermissionKey) => set.has(key),
    hasAnyPermission: (keys: readonly AccessPermissionKey[]) => keys.some((k) => set.has(k)),
    retry: () => undefined,
  });
}

function resolved(companyRolesNotAssigned = 0) {
  return { data: [] as MigrationUispUser[], companyRolesNotAssigned };
}

function profile(id: string, overrides: Partial<AccessProfileView> = {}): AccessProfileView {
  return {
    id,
    name: `Rol ${id}`,
    description: null,
    baseRoleConstraint: UserRole.TECHNICIAN,
    purpose: null,
    standardTemplateRole: null,
    scopeSiteId: null,
    isSystem: false,
    isActive: true,
    permissions: [],
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  };
}

const APP_KEY = 'clave-de-prueba-123';
const TRAYENDO =
  'Trayendo usuarios… Puede tardar unos minutos porque también se revisan los tickets, pagos y tareas de UISP. La lista se actualiza sola.';
const FINGERPRINT = 'AB'.repeat(32);

function connection(overrides: Partial<MigrationSourceConnection> = {}): MigrationSourceConnection {
  return {
    baseUrl: 'https://uisp.ejemplo.test',
    hasAppKey: true,
    trustedCertificateSha256: null,
    lastCheckedAt: '2026-11-15T10:00:00.000Z',
    lastCheckResult: 'OK',
    updatedAt: '2026-11-15T10:00:00.000Z',
    ...overrides,
  };
}

function uispUser(n: number, overrides: Partial<MigrationUispUser> = {}): MigrationUispUser {
  return {
    id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
    uispUserId: 1000 + n,
    displayName: `Persona ${n}`,
    email: `persona${n}@ejemplo.test`,
    isActiveInUisp: true,
    source: 'API',
    status: 'PENDIENTE',
    matchedUserId: null,
    targetUserId: null,
    proposedRole: null,
    referencedInBatches: 1,
    ...overrides,
  };
}

function list(
  data: MigrationUispUser[],
  lastFetchedAt: string | null = '2026-11-15T09:00:00.000Z',
) {
  const meta: MigrationUispUsersListMeta = { total: data.length, lastFetchedAt };
  return { data, meta };
}

let connectionSpy: jest.SpyInstance;
let listSpy: jest.SpyInstance;
beforeEach(() => {
  connectionSpy = jest.spyOn(migrationApi, 'getUispConnection').mockResolvedValue(connection());
  listSpy = jest.spyOn(migrationApi, 'listUispUsers').mockResolvedValue(list([]));
});
afterEach(() => {
  mockUsePermissions.mockReset();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('Conexión con UISP', () => {
  it('sin conexión pide la dirección https y la clave antes de guardar', async () => {
    connectionSpy.mockResolvedValue(null);
    const saveSpy = jest.spyOn(migrationApi, 'saveUispConnection');
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    expect(await screen.findByText('Aún no hay conexión con UISP')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Traer usuarios de UISP/ })).toBeDisabled();

    await user.type(screen.getByLabelText('Dirección de UISP'), 'http://uisp.ejemplo.test');
    expect(screen.getByRole('button', { name: 'Probar y guardar' })).toHaveClass('h-11');
    await user.click(screen.getByRole('button', { name: 'Probar y guardar' }));
    expect(
      screen.getByText('Escribe la dirección completa de UISP, que empiece por https://.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Escribe la clave de aplicación de UISP.')).toBeInTheDocument();
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it('guarda con la huella normalizada y luego no vuelve a mostrar la clave', async () => {
    connectionSpy.mockResolvedValue(null);
    const saveSpy = jest
      .spyOn(migrationApi, 'saveUispConnection')
      .mockResolvedValue(connection({ trustedCertificateSha256: 'ab'.repeat(32) }));
    const user = userEvent.setup();
    const { container } = render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.type(await screen.findByLabelText('Dirección de UISP'), 'https://uisp.ejemplo.test');
    const keyInput = screen.getByLabelText('Clave de aplicación');
    expect(keyInput).toHaveAttribute('type', 'password');
    await user.type(keyInput, APP_KEY);

    await user.click(screen.getByLabelText('Confiar en este certificado'));
    const fingerprintInput = screen.getByLabelText('Huella SHA-256 del certificado');
    await user.type(fingerprintInput, '12:34');
    await user.click(screen.getByRole('button', { name: 'Probar y guardar' }));
    expect(screen.getByText(/La huella debe tener 64 caracteres/)).toBeInTheDocument();
    expect(saveSpy).not.toHaveBeenCalled();

    await user.clear(fingerprintInput);
    // Con dos puntos, como la muestran los navegadores.
    await user.type(fingerprintInput, FINGERPRINT.match(/.{2}/gu)!.join(':'));
    await user.click(screen.getByRole('button', { name: 'Probar y guardar' }));

    await waitFor(() =>
      expect(saveSpy).toHaveBeenCalledWith({
        baseUrl: 'https://uisp.ejemplo.test',
        appKey: APP_KEY,
        trustedCertificateSha256: 'ab'.repeat(32),
      }),
    );
    expect(
      await screen.findByText('Conexión guardada. UISP respondió correctamente.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Guardada; no se muestra')).toBeInTheDocument();
    expect(screen.queryByLabelText('Clave de aplicación')).not.toBeInTheDocument();
    expect(container.innerHTML).not.toContain(APP_KEY);

    // Reemplazar la clave abre el formulario con el campo vacío.
    expect(screen.getByRole('button', { name: 'Reemplazar clave' })).toHaveClass('h-11');
    await user.click(screen.getByRole('button', { name: 'Reemplazar clave' }));
    expect(screen.getByLabelText('Nueva clave de aplicación')).toHaveValue('');
    expect(screen.getByLabelText('Dirección de UISP')).toHaveValue('https://uisp.ejemplo.test');
  });

  it('traduce el motivo del fallo de UISP al guardar', async () => {
    connectionSpy.mockResolvedValue(null);
    jest.spyOn(migrationApi, 'saveUispConnection').mockRejectedValue(
      new ApiError(502, 'MIGRATION_SOURCE_UNREACHABLE', 'x', {
        reason: 'CERTIFICADO_NO_CONFIABLE',
      }),
    );
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.type(await screen.findByLabelText('Dirección de UISP'), 'https://uisp.ejemplo.test');
    await user.type(screen.getByLabelText('Clave de aplicación'), APP_KEY);
    await user.click(screen.getByRole('button', { name: 'Probar y guardar' }));
    expect(
      await screen.findByText(/UISP usa un certificado que no es de una entidad reconocida/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/CERTIFICADO_NO_CONFIABLE/)).not.toBeInTheDocument();
  });

  it('probar la conexión muestra el estado y la clave rechazada en español', async () => {
    const testSpy = jest
      .spyOn(migrationApi, 'testUispConnection')
      .mockRejectedValueOnce(
        new ApiError(422, 'MIGRATION_SOURCE_UNAUTHORIZED', 'x', { reason: 'CREDENCIAL_RECHAZADA' }),
      )
      .mockResolvedValueOnce(connection());
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    expect(await screen.findAllByText('Conexión correcta')).not.toHaveLength(0);
    expect(screen.getByText(/Conexión correcta · /)).toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Probar conexión' })).toHaveClass('h-11');
    await user.click(screen.getByRole('button', { name: 'Probar conexión' }));
    expect(await screen.findByText(/UISP rechazó la clave de aplicación/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Probar conexión' }));
    expect(await screen.findByText('UISP respondió correctamente.')).toBeInTheDocument();
    expect(testSpy).toHaveBeenCalledTimes(2);
  });

  it('retirar pide confirmación', async () => {
    const removeSpy = jest.spyOn(migrationApi, 'removeUispConnection').mockResolvedValue();
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByRole('button', { name: 'Retirar' }));
    let dialog = await screen.findByRole('alertdialog', { name: 'Retirar la conexión con UISP' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(removeSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Retirar' }));
    dialog = await screen.findByRole('alertdialog', { name: 'Retirar la conexión con UISP' });
    await user.click(within(dialog).getByRole('button', { name: 'Retirar' }));
    await waitFor(() => expect(removeSpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Conexión retirada/)).toBeInTheDocument();
    expect(screen.getByLabelText('Dirección de UISP')).toBeInTheDocument();
  });
});

describe('Traer usuarios de UISP', () => {
  it('lanza la lectura y sondea hasta que cambia la última lectura', async () => {
    jest.useFakeTimers();
    listSpy
      .mockResolvedValueOnce(list([], null))
      .mockResolvedValueOnce(list([], null))
      .mockResolvedValue(list([uispUser(1)], '2026-11-15T11:00:00.000Z'));
    const fetchSpy = jest
      .spyOn(migrationApi, 'fetchUispUsers')
      .mockResolvedValue({ status: 'EN_CURSO', requestedAt: '2026-11-15T11:00:00.000Z' });
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    expect(await screen.findByText('Aún no has traído usuarios de UISP')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Traer usuarios de UISP/ }));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const status = await screen.findByText(TRAYENDO);
    expect(status).toHaveAttribute('aria-live', 'polite');

    await act(async () => {
      jest.advanceTimersByTime(4_000);
    });
    expect(screen.getByText(TRAYENDO)).toBeInTheDocument();
    await act(async () => {
      jest.advanceTimersByTime(4_000);
    });
    expect(await screen.findByText('Lista actualizada: 1 usuario de UISP.')).toBeInTheDocument();
    expect(screen.getByText('Persona 1')).toBeInTheDocument();
    const calls = listSpy.mock.calls.length;
    await act(async () => {
      jest.advanceTimersByTime(8_000);
    });
    expect(listSpy).toHaveBeenCalledTimes(calls);
  });

  it('sin la clave de la credencial no la consulta y sondea solo la lista', async () => {
    jest.useFakeTimers();
    listSpy
      .mockResolvedValueOnce(list([], null))
      .mockResolvedValue(list([uispUser(1)], '2026-11-15T11:00:00.000Z'));
    const fetchSpy = jest
      .spyOn(migrationApi, 'fetchUispUsers')
      .mockResolvedValue({ status: 'EN_CURSO', requestedAt: '2026-11-15T11:00:00.000Z' });
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    render(<MigrationUispUsersSection canManageUsers canManageConnection={false} />);
    expect(await screen.findByText('Aún no has traído usuarios de UISP')).toBeInTheDocument();
    expect(screen.queryByText('Aún no hay conexión con UISP')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Traer usuarios de UISP/ }));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await screen.findByText(TRAYENDO);
    await act(async () => {
      jest.advanceTimersByTime(4_000);
    });
    expect(await screen.findByText('Lista actualizada: 1 usuario de UISP.')).toBeInTheDocument();
    expect(connectionSpy).not.toHaveBeenCalled();
  });

  it('sin canManageUsers no consulta ni muestra la lista de usuarios, solo la conexión', async () => {
    render(<MigrationUispUsersSection canManageUsers={false} canManageConnection />);
    expect(await screen.findByText('Conexión con UISP')).toBeInTheDocument();
    expect(connectionSpy).toHaveBeenCalledTimes(1);
    expect(listSpy).not.toHaveBeenCalled();
    expect(screen.queryByText('Usuarios de UISP')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Traer usuarios de UISP/ }),
    ).not.toBeInTheDocument();
  });

  it('sin ninguna de las dos claves no consulta nada ni muestra bloques', () => {
    const { container } = render(
      <MigrationUispUsersSection canManageUsers={false} canManageConnection={false} />,
    );
    expect(connectionSpy).not.toHaveBeenCalled();
    expect(listSpy).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it('espera una lectura de varios minutos y solo se rinde a los 10', async () => {
    jest.useFakeTimers();
    jest
      .spyOn(migrationApi, 'fetchUispUsers')
      .mockResolvedValue({ status: 'EN_CURSO', requestedAt: '2026-11-15T11:00:00.000Z' });
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByRole('button', { name: /Traer usuarios de UISP/ }));
    expect(await screen.findByText(TRAYENDO)).toBeInTheDocument();

    // En la LAN la lectura recorre unos 165 000 tickets, pagos y tareas: tarda de 2 a 5 min.
    await act(async () => {
      jest.advanceTimersByTime(5 * 60_000);
    });
    expect(screen.getByText(TRAYENDO)).toBeInTheDocument();
    expect(screen.queryByText(/tardando más de lo normal/)).not.toBeInTheDocument();

    await act(async () => {
      jest.advanceTimersByTime(5 * 60_000);
    });
    expect(
      await screen.findByText(/La lectura está tardando más de lo normal/),
    ).toBeInTheDocument();
  });

  it('para el sondeo y lo explica si la lectura falló por la clave', async () => {
    jest.useFakeTimers();
    connectionSpy
      .mockResolvedValueOnce(connection())
      .mockResolvedValue(
        connection({ lastCheckedAt: '2026-11-15T11:00:05.000Z', lastCheckResult: 'UNAUTHORIZED' }),
      );
    jest
      .spyOn(migrationApi, 'fetchUispUsers')
      .mockResolvedValue({ status: 'EN_CURSO', requestedAt: '2026-11-15T11:00:00.000Z' });
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByRole('button', { name: /Traer usuarios de UISP/ }));
    expect(await screen.findByText(/Trayendo usuarios…/)).toBeInTheDocument();
    await act(async () => {
      jest.advanceTimersByTime(4_000);
    });
    expect(
      await screen.findByText(/No pudimos traer los usuarios: UISP rechazó la clave/),
    ).toBeInTheDocument();
    expect(screen.getByText('Clave rechazada')).toBeInTheDocument();
  });

  it('sin conexión configurada en el servidor lo dice en español', async () => {
    jest
      .spyOn(migrationApi, 'fetchUispUsers')
      .mockRejectedValue(new ApiError(409, 'MIGRATION_SOURCE_NOT_CONFIGURED', 'x'));
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByRole('button', { name: /Traer usuarios de UISP/ }));
    expect(await screen.findByText('Configura primero la conexión con UISP.')).toBeInTheDocument();
  });
});

describe('Lista de revisión', () => {
  const MATCHED = '00000000-0000-4000-8000-0000000009aa';
  const rows = [
    uispUser(1, { matchedUserId: MATCHED }),
    uispUser(2, { isActiveInUisp: false }),
    uispUser(3, {
      source: 'SIN_DATOS',
      displayName: null,
      email: null,
      isActiveInUisp: null,
      referencedInBatches: 2,
    }),
    uispUser(4, {
      status: 'CREADO',
      displayName: null,
      email: null,
      targetUserId: MATCHED,
      proposedRole: UserRole.TECHNICIAN,
    }),
  ];

  beforeEach(() => {
    listSpy.mockResolvedValue(list(rows));
  });

  function table() {
    return screen.getByRole('table', { name: 'Usuarios de UISP para revisar' });
  }

  it('muestra los pendientes por defecto, sin códigos, y filtra por estado', async () => {
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    expect(await screen.findByText('Persona 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pendientes/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const body = within(table());
    expect(body.getByText('Usuario de UISP n.º 1003 (sin datos)')).toBeInTheDocument();
    expect(body.getByText('Mismo correo')).toBeInTheDocument();
    expect(body.getByText('Inactivo')).toBeInTheDocument();
    expect(body.getByText('Sin correo')).toBeInTheDocument();
    expect(body.queryByText('Usuario de UISP n.º 1004')).not.toBeInTheDocument();
    expect(body.queryByText(/PENDIENTE|SIN_DATOS|TECHNICIAN/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Creados/ }));
    const created = within(table());
    expect(created.getByText('Usuario de UISP n.º 1004')).toBeInTheDocument();
    expect(created.getByText('Técnico de campo')).toBeInTheDocument();
    expect(created.queryByText('Persona 1')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Descartados/ }));
    expect(screen.getByText('No hay usuarios en «Descartados»')).toBeInTheDocument();
  });

  it('crear en lote envía el rol y pide el nombre de los «sin datos»', async () => {
    const resolveSpy = jest.spyOn(migrationApi, 'resolveUispUsers').mockResolvedValue(resolved());
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByLabelText('Seleccionar todos los usuarios visibles'));
    expect(screen.getByText('3 usuarios seleccionados.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Crear (3)' })).toBeDisabled();

    await chooseRole(UserRole.TECHNICIAN);
    await user.click(screen.getByRole('combobox', { name: 'Rol para crear' }));
    const roleOptions = (await screen.findAllByRole('option')).map((option) => option.textContent);
    expect(roleOptions).not.toContain('Suscriptor');
    expect(roleOptions).not.toContain('Aliado');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Crear (3)' })).toHaveClass('h-11');
    await user.click(screen.getByRole('button', { name: 'Crear (3)' }));

    const dialog = await screen.findByRole('dialog', {
      name: 'Crear 3 usuarios como Técnico de campo',
    });
    const operational = within(dialog).getByLabelText(/Mostrar en Programación/);
    expect(operational).toBeChecked();
    expect(within(dialog).getByRole('button', { name: 'Crear' })).toHaveClass('h-11');
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveClass('h-11');
    await user.click(within(dialog).getByRole('button', { name: 'Crear' }));
    expect(within(dialog).getByText('Escribe un nombre para este usuario.')).toBeInTheDocument();
    expect(resolveSpy).not.toHaveBeenCalled();

    await user.type(
      within(dialog).getByLabelText('Nombre para el usuario de UISP n.º 1003'),
      '  Antiguo técnico ',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Crear' }));

    await waitFor(() =>
      expect(resolveSpy).toHaveBeenCalledWith({
        items: [
          {
            id: rows[0]!.id,
            action: 'CREAR',
            role: UserRole.TECHNICIAN,
            isOperationalResource: true,
          },
          { id: rows[1]!.id, action: 'CREAR', role: UserRole.TECHNICIAN },
          {
            id: rows[2]!.id,
            action: 'CREAR',
            role: UserRole.TECHNICIAN,
            displayName: 'Antiguo técnico',
          },
        ],
      }),
    );
    expect(await screen.findByText(/3 usuarios creados sin acceso/)).toBeInTheDocument();
    expect(listSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  describe('roles de empresa al crear', () => {
    const PROFILE_A = '10000000-0000-4000-8000-000000000001';
    const PROFILE_B = '10000000-0000-4000-8000-000000000002';
    const PROFILE_C = '10000000-0000-4000-8000-000000000003';
    const allProfiles = [
      profile(PROFILE_A, { name: 'Supervisor de zona' }),
      profile(PROFILE_B, { name: 'Inactivo', isActive: false }),
      profile(PROFILE_C, { name: 'Solo gerencia', baseRoleConstraint: UserRole.ADMIN }),
    ];

    async function openCreate(
      user: ReturnType<typeof userEvent.setup>,
      role = UserRole.TECHNICIAN,
    ) {
      await user.click(await screen.findByLabelText('Seleccionar a Persona 1'));
      await chooseRole(role);
      await user.click(screen.getByRole('button', { name: 'Crear (1)' }));
      return screen.findByRole('dialog');
    }

    it('con permiso muestra los roles activos de cualquier categoría base y los envía', async () => {
      grantPermissions(
        AccessPermissionKey.ACCESS_PROFILES_READ,
        AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
      );
      const profilesSpy = jest
        .spyOn(accessControlApi, 'listProfiles')
        .mockResolvedValue(allProfiles);
      const resolveSpy = jest.spyOn(migrationApi, 'resolveUispUsers').mockResolvedValue(resolved());
      const user = userEvent.setup();
      render(<MigrationUispUsersSection canManageUsers canManageConnection />);
      const dialog = await openCreate(user);
      expect(await within(dialog).findByLabelText('Supervisor de zona')).not.toBeChecked();
      expect(within(dialog).queryByLabelText('Inactivo')).not.toBeInTheDocument();
      // ADR-120: la categoría base del rol de empresa es informativa y no lo oculta.
      expect(within(dialog).getByLabelText('Solo gerencia')).not.toBeChecked();
      expect(
        within(dialog).getByRole('group', { name: 'Roles de empresa (opcional)' }),
      ).toBeInTheDocument();

      await user.click(within(dialog).getByLabelText('Supervisor de zona'));
      await user.click(within(dialog).getByRole('button', { name: 'Crear' }));
      await waitFor(() =>
        expect(resolveSpy).toHaveBeenCalledWith({
          items: [
            {
              id: rows[0]!.id,
              action: 'CREAR',
              role: UserRole.TECHNICIAN,
              accessProfileIds: [PROFILE_A],
              isOperationalResource: true,
            },
          ],
        }),
      );
      expect(profilesSpy).toHaveBeenCalledTimes(1);
    });

    it('cambiar el rol vacía la elección y sin elegidos no envía accessProfileIds', async () => {
      grantPermissions(
        AccessPermissionKey.ACCESS_PROFILES_READ,
        AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
      );
      jest.spyOn(accessControlApi, 'listProfiles').mockResolvedValue([
        ...allProfiles,
        profile('10000000-0000-4000-8000-000000000004', {
          name: 'Gerente de sede',
          baseRoleConstraint: UserRole.ADMIN,
        }),
      ]);
      const resolveSpy = jest.spyOn(migrationApi, 'resolveUispUsers').mockResolvedValue(resolved());
      const user = userEvent.setup();
      render(<MigrationUispUsersSection canManageUsers canManageConnection />);
      let dialog = await openCreate(user);
      await user.click(await within(dialog).findByLabelText('Supervisor de zona'));
      await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
      await chooseRole(UserRole.ADMIN);
      await chooseRole(UserRole.TECHNICIAN);
      await user.click(screen.getByRole('button', { name: 'Crear (1)' }));
      dialog = await screen.findByRole('dialog');
      expect(await within(dialog).findByLabelText('Supervisor de zona')).not.toBeChecked();
      await user.click(within(dialog).getByRole('button', { name: 'Crear' }));
      await waitFor(() => expect(resolveSpy).toHaveBeenCalled());
      expect(JSON.stringify(resolveSpy.mock.calls[0]![0])).not.toContain('accessProfileIds');
    });

    it('sin roles activos lo dice', async () => {
      grantPermissions(
        AccessPermissionKey.ACCESS_PROFILES_READ,
        AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
      );
      jest.spyOn(accessControlApi, 'listProfiles').mockResolvedValue([allProfiles[1]!]);
      const user = userEvent.setup();
      render(<MigrationUispUsersSection canManageUsers canManageConnection />);
      const dialog = await openCreate(user);
      expect(
        await within(dialog).findByText('No hay roles de empresa activos para asignar'),
      ).toBeInTheDocument();
    });

    it('si no cargan los roles lo explica y permite reintentar', async () => {
      grantPermissions(
        AccessPermissionKey.ACCESS_PROFILES_READ,
        AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
      );
      const profilesSpy = jest
        .spyOn(accessControlApi, 'listProfiles')
        .mockRejectedValueOnce(new Error('fallo'))
        .mockResolvedValue(allProfiles);
      const user = userEvent.setup();
      render(<MigrationUispUsersSection canManageUsers canManageConnection />);
      const dialog = await openCreate(user);
      expect(
        await within(dialog).findByText(/No pudimos cargar los roles de empresa/),
      ).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Reintentar' }));
      expect(await within(dialog).findByLabelText('Supervisor de zona')).toBeInTheDocument();
      expect(profilesSpy).toHaveBeenCalledTimes(2);
    });

    it('sin permiso de asignar no hay selector, ni consulta de roles ni accessProfileIds', async () => {
      grantPermissions(AccessPermissionKey.ACCESS_PROFILES_READ);
      const profilesSpy = jest
        .spyOn(accessControlApi, 'listProfiles')
        .mockResolvedValue(allProfiles);
      const resolveSpy = jest.spyOn(migrationApi, 'resolveUispUsers').mockResolvedValue(resolved());
      const user = userEvent.setup();
      render(<MigrationUispUsersSection canManageUsers canManageConnection />);
      const dialog = await openCreate(user);
      expect(within(dialog).queryByText('Roles de empresa (opcional)')).not.toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Crear' }));
      await waitFor(() => expect(resolveSpy).toHaveBeenCalled());
      expect(JSON.stringify(resolveSpy.mock.calls[0]![0])).not.toContain('accessProfileIds');
      expect(profilesSpy).not.toHaveBeenCalled();
    });

    it('avisa cuántos usuarios quedaron sin sus roles de empresa', async () => {
      grantPermissions(
        AccessPermissionKey.ACCESS_PROFILES_READ,
        AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
      );
      jest.spyOn(accessControlApi, 'listProfiles').mockResolvedValue(allProfiles);
      const resolveSpy = jest.spyOn(migrationApi, 'resolveUispUsers');
      resolveSpy.mockResolvedValueOnce(resolved(2));
      const user = userEvent.setup();
      render(<MigrationUispUsersSection canManageUsers canManageConnection />);
      let dialog = await openCreate(user);
      await user.click(await within(dialog).findByLabelText('Supervisor de zona'));
      await user.click(within(dialog).getByRole('button', { name: 'Crear' }));
      expect(
        await screen.findByText(
          '2 usuarios quedaron creados sin sus roles de empresa: asígnalos al editar el usuario.',
        ),
      ).toBeInTheDocument();
      expect(screen.getByText(/1 usuario creado sin acceso/)).toBeInTheDocument();

      resolveSpy.mockResolvedValueOnce(resolved(1));
      await user.click(await screen.findByLabelText('Seleccionar a Persona 1'));
      await user.click(screen.getByRole('button', { name: 'Crear (1)' }));
      dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Crear' }));
      expect(
        await screen.findByText(
          '1 usuario quedó creado sin sus roles de empresa: asígnalos al editar el usuario.',
        ),
      ).toBeInTheDocument();
    });

    it('si falta permiso para asignar roles lo dice sin códigos', async () => {
      grantPermissions(
        AccessPermissionKey.ACCESS_PROFILES_READ,
        AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
      );
      jest.spyOn(accessControlApi, 'listProfiles').mockResolvedValue(allProfiles);
      jest
        .spyOn(migrationApi, 'resolveUispUsers')
        .mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'x'));
      const user = userEvent.setup();
      render(<MigrationUispUsersSection canManageUsers canManageConnection />);
      const dialog = await openCreate(user);
      await user.click(await within(dialog).findByLabelText('Supervisor de zona'));
      await user.click(within(dialog).getByRole('button', { name: 'Crear' }));
      expect(
        await screen.findByText('No tienes permiso para asignar roles de empresa.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(/FORBIDDEN/)).not.toBeInTheDocument();
    });
  });

  it('enlazar envía solo las filas con coincidencia', async () => {
    const resolveSpy = jest.spyOn(migrationApi, 'resolveUispUsers').mockResolvedValue(resolved());
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByLabelText('Seleccionar a Persona 1'));
    await user.click(screen.getByLabelText('Seleccionar a Persona 2'));
    expect(screen.getByRole('button', { name: 'Enlazar (1)' })).toHaveClass('h-11');
    await user.click(screen.getByRole('button', { name: 'Enlazar (1)' }));
    await waitFor(() =>
      expect(resolveSpy).toHaveBeenCalledWith({
        items: [{ id: rows[0]!.id, action: 'ENLAZAR' }],
      }),
    );
    expect(
      await screen.findByText(
        /1 usuario enlazado con su usuario de iWana\. 1 seleccionado no tenía/,
      ),
    ).toBeInTheDocument();
  });

  it('enlazar sin un usuario de iWana con el mismo correo lo explica', async () => {
    jest
      .spyOn(migrationApi, 'resolveUispUsers')
      .mockRejectedValue(
        new ApiError(422, 'MIGRATION_MAPPING_TARGET_INVALID', 'x', { reason: 'SIN_COINCIDENCIA' }),
      );
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByLabelText('Seleccionar a Persona 1'));
    await user.click(screen.getByRole('button', { name: 'Enlazar (1)' }));
    expect(
      await screen.findByText(
        'Ese usuario no tiene un usuario de iWana con el mismo correo para enlazar.',
      ),
    ).toBeInTheDocument();
  });

  it('un usuario ya revisado por otra persona se explica sin códigos', async () => {
    jest
      .spyOn(migrationApi, 'resolveUispUsers')
      .mockRejectedValue(new ApiError(409, 'MIGRATION_UISP_USER_ALREADY_RESOLVED', 'x'));
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByLabelText('Seleccionar a Persona 1'));
    await user.click(screen.getByRole('button', { name: 'Enlazar (1)' }));
    expect(await screen.findByText('Ese usuario de UISP ya se revisó.')).toBeInTheDocument();
  });

  it('descartar pide confirmación y envía las filas pendientes', async () => {
    const resolveSpy = jest.spyOn(migrationApi, 'resolveUispUsers').mockResolvedValue(resolved());
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByLabelText('Seleccionar a Persona 2'));
    expect(screen.getByRole('button', { name: 'Descartar (1)' })).toHaveClass('h-11');
    await user.click(screen.getByRole('button', { name: 'Descartar (1)' }));
    let dialog = await screen.findByRole('alertdialog', { name: 'Descartar 1 usuario de UISP' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(resolveSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Descartar (1)' }));
    dialog = await screen.findByRole('alertdialog', { name: 'Descartar 1 usuario de UISP' });
    await user.click(within(dialog).getByRole('button', { name: 'Descartar' }));
    await waitFor(() =>
      expect(resolveSpy).toHaveBeenCalledWith({
        items: [{ id: rows[1]!.id, action: 'DESCARTAR' }],
      }),
    );
  });

  it('recuperar devuelve los descartados a pendientes y vuelve a traerlos de UISP', async () => {
    const discarded = uispUser(6, { status: 'DESCARTADO', displayName: null, email: null });
    listSpy.mockResolvedValue(list([...rows, discarded]));
    const reopenSpy = jest
      .spyOn(migrationApi, 'reopenUispUsers')
      .mockResolvedValue({ recuperados: 1, omitidos: 0 });
    const fetchSpy = jest
      .spyOn(migrationApi, 'fetchUispUsers')
      .mockResolvedValue({ status: 'EN_CURSO', requestedAt: '2026-11-15T11:00:00.000Z' });
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    expect(await screen.findByText('Persona 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Recuperar' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /Descartados/ }));
    await user.click(screen.getByLabelText('Seleccionar todos los usuarios visibles'));
    expect(screen.getByRole('button', { name: 'Recuperar (1)' })).toHaveClass('h-11');
    await user.click(screen.getByRole('button', { name: 'Recuperar (1)' }));

    await waitFor(() => expect(reopenSpy).toHaveBeenCalledWith([discarded.id]));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText(
        '1 usuario volvió a pendientes. Estamos trayendo otra vez sus nombres desde UISP.',
      ),
    ).toBeInTheDocument();
  });

  it('si ya nadie estaba descartado no vuelve a traer de UISP', async () => {
    const discarded = uispUser(6, { status: 'DESCARTADO', displayName: null, email: null });
    listSpy.mockResolvedValue(list([...rows, discarded]));
    jest.spyOn(migrationApi, 'reopenUispUsers').mockResolvedValue({ recuperados: 0, omitidos: 1 });
    const fetchSpy = jest.spyOn(migrationApi, 'fetchUispUsers');
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByRole('button', { name: /Descartados/ }));
    await user.click(screen.getByLabelText('Seleccionar todos los usuarios visibles'));
    await user.click(screen.getByRole('button', { name: 'Recuperar (1)' }));
    expect(await screen.findByText('Esos usuarios ya no estaban descartados.')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('un rol no permitido se explica sin códigos', async () => {
    jest
      .spyOn(migrationApi, 'resolveUispUsers')
      .mockRejectedValue(new ApiError(422, 'MIGRATION_USER_ROLE_NOT_ALLOWED', 'x'));
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByLabelText('Seleccionar a Persona 2'));
    await chooseRole(UserRole.SUPPORT);
    await user.click(screen.getByRole('button', { name: 'Crear (1)' }));
    const dialog = await screen.findByRole('dialog', { name: /Crear 1 usuario como/ });
    // Un inactivo nunca va a Programación: no se ofrece la casilla.
    expect(within(dialog).queryByLabelText(/Mostrar en Programación/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Crear' }));
    expect(
      await screen.findByText('Ese rol no se puede asignar a un usuario importado.'),
    ).toBeInTheDocument();
  });

  it('invita a los creados y muestra invitados y omitidos', async () => {
    const inviteSpy = jest
      .spyOn(migrationApi, 'inviteUispUsers')
      .mockResolvedValue({ invitados: 1, omitidos: 1 });
    const extra = uispUser(5, {
      status: 'CREADO',
      displayName: null,
      email: null,
      targetUserId: MATCHED,
    });
    listSpy.mockResolvedValue(list([...rows, extra]));
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByRole('button', { name: /Creados/ }));
    expect(screen.getByRole('button', { name: 'Enviar invitación' })).toBeDisabled();
    await user.click(screen.getByLabelText('Seleccionar todos los usuarios visibles'));
    expect(screen.getByRole('button', { name: 'Crear' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Enviar invitación (2)' })).toHaveClass('h-11');
    await user.click(screen.getByRole('button', { name: 'Enviar invitación (2)' }));
    await waitFor(() => expect(inviteSpy).toHaveBeenCalledWith([rows[3]!.id, extra.id]));
    expect(
      await screen.findByText(/Enviamos 1 invitación\. 1 usuario no la recibió/),
    ).toBeInTheDocument();
  });
});

describe('Enlazar con… un usuario de iWana existente', () => {
  const ADMIN_ID = '00000000-0000-4000-8000-0000000007a1';
  const pending = uispUser(56, {
    uispUserId: 2156,
    source: 'SIN_DATOS',
    displayName: null,
    email: null,
    isActiveInUisp: null,
  });
  const created = uispUser(57, { status: 'CREADO', displayName: null, email: null });

  function staff(id: string, overrides: Partial<InternalUser> = {}): InternalUser {
    return {
      id,
      email: `${id.slice(-4)}@empresa.test`,
      role: UserRole.ADMIN,
      status: UserStatus.ACTIVE,
      tenantId: '00000000-0000-4000-8000-000000000001',
      mfaEnabled: false,
      mfaRequired: false,
      isOperationalResource: false,
      emailVerified: true,
      passwordResetRequired: false,
      lastLoginAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      deletedAt: null,
      firstName: null,
      lastName: null,
      phone: null,
      jobTitle: null,
      documentType: null,
      documentNumber: null,
      avatarUrl: null,
      ...overrides,
    };
  }

  function page(data: InternalUser[], hasMore = false): { data: InternalUser[]; meta: ListMeta } {
    return {
      data,
      meta: {
        nextCursor: null,
        total: data.length,
        totalIsEstimate: false,
        page: null,
        limit: 20,
        totalPages: null,
        hasMore,
        mode: 'cursor',
        capabilities: { randomAccess: false, sortableFields: [] },
        sort: null,
      },
    };
  }

  const admin = staff(ADMIN_ID, { firstName: 'Ana', lastName: 'Gómez' });
  const technician = staff('00000000-0000-4000-8000-0000000007a2', {
    firstName: 'Luis',
    lastName: 'Pérez',
    role: UserRole.TECHNICIAN,
    status: UserStatus.INACTIVE,
  });
  const subscriber = staff('00000000-0000-4000-8000-0000000007a3', {
    firstName: 'Cliente',
    lastName: 'Externo',
    role: UserRole.SUBSCRIBER,
  });
  const partner = staff('00000000-0000-4000-8000-0000000007a4', {
    firstName: 'Socio',
    lastName: 'Aliado',
    role: UserRole.PARTNER,
  });
  const investor = staff('00000000-0000-4000-8000-0000000007a5', {
    firstName: 'Inversor',
    lastName: 'Externo',
    role: UserRole.INVESTOR,
  });

  let usersListSpy: jest.SpyInstance;
  beforeEach(() => {
    listSpy.mockResolvedValue(list([pending, created]));
    usersListSpy = jest
      .spyOn(usersApi, 'list')
      .mockResolvedValue(page([admin, technician, subscriber, partner, investor]));
  });

  async function openLinkDialog(user: ReturnType<typeof userEvent.setup>) {
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    expect(
      await screen.findByText(/usa «Enlazar con…» en vez de Crear para no\s+duplicarla/),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Enlazar con… (usuario de UISP n.º 2156)' }),
    );
    return screen.findByRole('dialog', {
      name: 'Enlazar al usuario de UISP n.º 2156 con un usuario de iWana',
    });
  }

  it('solo las filas pendientes ofrecen «Enlazar con…»', async () => {
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await screen.findByText('Usuario de UISP n.º 2156 (sin datos)');
    await user.click(screen.getByRole('button', { name: /Todos/ }));
    expect(screen.getAllByRole('button', { name: /^Enlazar con…/ })).toHaveLength(1);
  });

  it('abre el buscador con el foco y excluye los roles externos', async () => {
    const user = userEvent.setup();
    const dialog = await openLinkDialog(user);
    const search = within(dialog).getByLabelText('Buscar usuario de iWana por nombre o correo');
    await waitFor(() => expect(search).toHaveFocus());

    const results = within(
      await within(dialog).findByRole('list', { name: 'Usuarios de iWana encontrados' }),
    );
    expect(results.getByRole('button', { name: /Ana Gómez/ })).toHaveTextContent(
      /Administrador.*Activo/,
    );
    expect(results.getByRole('button', { name: /Luis Pérez/ })).toHaveTextContent('Inactivo');
    expect(results.getAllByRole('button')).toHaveLength(2);
    expect(within(dialog).queryByText(/Cliente Externo|Socio Aliado|Inversor Externo/)).toBeNull();
    expect(within(dialog).queryByText(/ADMIN|ACTIVE|TECHNICIAN/)).toBeNull();
    expect(usersListSpy).toHaveBeenLastCalledWith({ limit: 20 });

    usersListSpy.mockResolvedValue(page([admin], true));
    await user.type(search, 'ana');
    await waitFor(() =>
      expect(usersListSpy).toHaveBeenLastCalledWith({ limit: 20, search: 'ana' }),
    );
    expect(await within(dialog).findByText(/Hay más usuarios/)).toBeInTheDocument();
  });

  it('sin resultados lo dice y ofrece Crear como salida', async () => {
    usersListSpy.mockResolvedValue(page([subscriber]));
    const user = userEvent.setup();
    const dialog = await openLinkDialog(user);
    expect(
      await within(dialog).findByText('No encontramos usuarios de iWana con esa búsqueda'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/usa Crear/)).toBeInTheDocument();
  });

  it('sin cambios el velo cierra el diálogo (§3.16, req. 5)', async () => {
    const user = userEvent.setup();
    const dialog = await openLinkDialog(user);
    await within(dialog).findByRole('list', { name: 'Usuarios de iWana encontrados' });
    pressVeil();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('con una búsqueda escrita el velo no cierra el diálogo (§3.16, req. 5)', async () => {
    const user = userEvent.setup();
    const dialog = await openLinkDialog(user);
    await user.type(
      within(dialog).getByLabelText('Buscar usuario de iWana por nombre o correo'),
      'ana',
    );
    pressVeil();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('al enlazar, el foco vuelve al título de la sección porque la fila ya no existe', async () => {
    jest.spyOn(migrationApi, 'resolveUispUsers').mockResolvedValue(resolved());
    listSpy.mockResolvedValueOnce(list([pending, created])).mockResolvedValue(list([created]));
    const user = userEvent.setup();
    const dialog = await openLinkDialog(user);
    await user.click(await within(dialog).findByRole('button', { name: /Ana Gómez/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Enlazar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Usuarios de UISP' })).toHaveFocus(),
    );
  });

  it('confirma y envía el usuario elegido con ENLAZAR', async () => {
    const resolveSpy = jest.spyOn(migrationApi, 'resolveUispUsers').mockResolvedValue(resolved());
    const user = userEvent.setup();
    const dialog = await openLinkDialog(user);
    await user.click(await within(dialog).findByRole('button', { name: /Ana Gómez/ }));

    expect(dialog).toHaveTextContent(
      'El usuario de UISP n.º 2156 se enlazará con Ana Gómez. Sus tickets y pagos quedarán a su nombre.',
    );
    expect(within(dialog).getByRole('button', { name: 'Enlazar' })).toHaveClass('h-11');
    const confirm = within(dialog).getByRole('button', { name: 'Enlazar' });
    await waitFor(() => expect(confirm).toHaveFocus());
    expect(resolveSpy).not.toHaveBeenCalled();
    const loadsBefore = listSpy.mock.calls.length;
    await user.click(confirm);

    await waitFor(() =>
      expect(resolveSpy).toHaveBeenCalledWith({
        items: [{ id: pending.id, action: 'ENLAZAR', targetUserId: ADMIN_ID }],
      }),
    );
    expect(
      await screen.findByText('El usuario de UISP n.º 2156 quedó enlazado con Ana Gómez.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(listSpy.mock.calls.length).toBeGreaterThan(loadsBefore));
  });

  it('un usuario que no se puede enlazar se explica sin códigos y deja elegir otro', async () => {
    jest
      .spyOn(migrationApi, 'resolveUispUsers')
      .mockRejectedValue(
        new ApiError(422, 'MIGRATION_MAPPING_TARGET_INVALID', 'x', { reason: 'USUARIO_NO_VALIDO' }),
      );
    const user = userEvent.setup();
    const dialog = await openLinkDialog(user);
    await user.click(await within(dialog).findByRole('button', { name: /Luis Pérez/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Enlazar' }));

    expect(
      await within(dialog).findByText(
        'Ese usuario no se puede enlazar (no existe o no es personal de la empresa).',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/USUARIO_NO_VALIDO|MIGRATION_/)).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Elegir otro' })).toHaveClass('h-11');
    await user.click(within(dialog).getByRole('button', { name: 'Elegir otro' }));
    expect(await within(dialog).findByRole('button', { name: /Ana Gómez/ })).toBeInTheDocument();
  });
});

describe('Importar nombres del personal eliminado (spec v1.6 §2.2.1)', () => {
  const named = uispUser(3, {
    uispUserId: 3301,
    source: 'SIN_DATOS',
    displayName: 'Ana Prueba',
    email: null,
    isActiveInUisp: null,
  });

  function csvFile(content: string, name = 'nombres.csv') {
    return new File([content], name, { type: 'text/csv' });
  }

  // jsdom no implementa Blob.text().
  beforeAll(() => {
    Object.defineProperty(File.prototype, 'text', {
      configurable: true,
      value(this: File) {
        return new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsText(this);
        });
      },
    });
  });

  it('lee el archivo, envía solo el JSON y avisa con los cuatro conteos', async () => {
    const importSpy = jest.spyOn(migrationApi, 'importUispUserNames').mockResolvedValue({
      aplicados: 2,
      omitidosApi: 1,
      omitidosResueltos: 3,
      desconocidos: 4,
    });
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await screen.findByRole('button', { name: 'Importar nombres' });
    listSpy.mockClear();
    await user.upload(
      screen.getByLabelText(/Archivo CSV con los nombres/),
      csvFile('numero,nombre\n3301,Ana Prueba\n3302,"Luis, Muestra"\nxx,Mal\n'),
    );
    await waitFor(() =>
      expect(importSpy).toHaveBeenCalledWith({
        items: [
          { uispUserId: 3301, displayName: 'Ana Prueba' },
          { uispUserId: 3302, displayName: 'Luis, Muestra' },
        ],
      }),
    );
    expect(
      await screen.findByText(
        /Nombres aplicados: 2 · Ya traídos de UISP: 1 · Ya resueltos: 3 · No encontrados: 4\. Se omitió 1 fila del archivo/,
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(listSpy).toHaveBeenCalled());
  });

  it('no envía un archivo inválido y explica el motivo', async () => {
    const importSpy = jest.spyOn(migrationApi, 'importUispUserNames');
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await screen.findByRole('button', { name: 'Importar nombres' });
    await user.upload(
      screen.getByLabelText(/Archivo CSV con los nombres/),
      csvFile('numero,nombre\n1,Ana\n1,Otra\n'),
    );
    expect(await screen.findByText(/El archivo repite 1 número de UISP/)).toBeInTheDocument();
    expect(importSpy).not.toHaveBeenCalled();
  });

  it('muestra el error del servidor con el manejo de la sección', async () => {
    jest
      .spyOn(migrationApi, 'importUispUserNames')
      .mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'x'));
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await screen.findByRole('button', { name: 'Importar nombres' });
    await user.upload(
      screen.getByLabelText(/Archivo CSV con los nombres/),
      csvFile('numero,nombre\n1,Ana\n'),
    );
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(/FORBIDDEN/)).not.toBeInTheDocument();
  });

  it('muestra el nombre importado en la fila y la deja «Sin datos» en UISP', async () => {
    listSpy.mockResolvedValue(list([named]));
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    const row = (await screen.findByRole('rowheader', { name: 'Ana Prueba' })).closest('tr')!;
    expect(within(row).getByText('Sin datos')).toBeInTheDocument();
    expect(screen.queryByText(/sin datos\)/)).not.toBeInTheDocument();
  });

  it('Crear trae el nombre importado prellenado y editable', async () => {
    listSpy.mockResolvedValue(list([named]));
    const resolveSpy = jest.spyOn(migrationApi, 'resolveUispUsers').mockResolvedValue(resolved());
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByLabelText('Seleccionar todos los usuarios visibles'));
    await chooseRole(UserRole.TECHNICIAN);
    await user.click(screen.getByRole('button', { name: 'Crear (1)' }));
    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByLabelText('Nombre para el usuario de UISP n.º 3301');
    expect(input).toHaveValue('Ana Prueba');
    await user.type(input, ' Gómez');
    await user.click(within(dialog).getByRole('button', { name: 'Crear' }));
    await waitFor(() =>
      expect(resolveSpy).toHaveBeenCalledWith({
        items: [expect.objectContaining({ action: 'CREAR', displayName: 'Ana Prueba Gómez' })],
      }),
    );
  });

  it('en Crear, el velo cierra sin cambios y no cierra con un nombre escrito (§3.16, req. 5)', async () => {
    listSpy.mockResolvedValue(list([named]));
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByLabelText('Seleccionar todos los usuarios visibles'));
    await chooseRole(UserRole.TECHNICIAN);
    await user.click(screen.getByRole('button', { name: 'Crear (1)' }));
    await screen.findByRole('dialog');
    pressVeil();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Crear (1)' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Nombre para el usuario/), ' Gómez');
    pressVeil();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('un nombre reimportado gana sobre el prellenado que no se editó', async () => {
    listSpy.mockResolvedValue(list([named]));
    jest.spyOn(migrationApi, 'importUispUserNames').mockResolvedValue({
      aplicados: 1,
      omitidosApi: 0,
      omitidosResueltos: 0,
      desconocidos: 0,
    });
    const user = userEvent.setup();
    render(<MigrationUispUsersSection canManageUsers canManageConnection />);
    await user.click(await screen.findByLabelText('Seleccionar todos los usuarios visibles'));
    await chooseRole(UserRole.TECHNICIAN);
    await user.click(screen.getByRole('button', { name: 'Crear (1)' }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/Nombre para el usuario/)).toHaveValue('Ana Prueba');
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    listSpy.mockResolvedValue(list([{ ...named, displayName: 'Ana Corregida' }]));
    await user.upload(
      screen.getByLabelText(/Archivo CSV con los nombres/),
      csvFile('numero,nombre\n3301,Ana Corregida\n'),
    );
    await screen.findByText(/Nombres aplicados: 1/);
    await user.click(screen.getByRole('button', { name: 'Crear (1)' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/Nombre para el usuario/)).toHaveValue('Ana Corregida');
  });
});
