import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import type { ComponentProps } from 'react';
import { PlatformRole, UserRole, UserStatus } from '@iwana/shared';
import { UsersTable } from './UsersTable';
import { EMPTY_LIST_META } from '@/lib/list-meta';

const baseUser = {
  id: 'user-1',
  email: 'ana@example.com',
  role: UserRole.NOC,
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
};

const adminUser = {
  ...baseUser,
  id: 'admin-2',
  email: 'admin2@example.com',
  role: UserRole.ADMIN,
  firstName: 'Ada',
  lastName: 'Admin',
};

function renderTable(overrides: Partial<ComponentProps<typeof UsersTable>> = {}) {
  const props = {
    users: [baseUser],
    isLoading: false,
    meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    onEdit: jest.fn(),
    onDelete: jest.fn(),
    onResetPassword: jest.fn(),
    onLoadMore: jest.fn(),
    searchValue: '',
    statusFilter: '',
    roleFilter: '',
    onSearchChange: jest.fn(),
    onStatusChange: jest.fn(),
    onRoleChange: jest.fn(),
    onClearFilters: jest.fn(),
    onCreateUser: jest.fn(),
    onImportCsv: jest.fn(),
    currentUserId: 'other-user',
    currentUserRole: UserRole.ADMIN,
    ...overrides,
  };

  return { ...render(<UsersTable {...props} />), props };
}

describe('UsersTable', () => {
  it('«Nuevo usuario», «Importar CSV» y «Exportar» miden 44 px con cualquier puntero (size="lg", DS v2.38)', () => {
    renderTable({ canManage: true, onExportCsv: jest.fn() });

    for (const name of ['Nuevo usuario', 'Importar CSV', 'Exportar']) {
      expect(screen.getByRole('button', { name: new RegExp(name) })).toHaveClass('h-11');
    }
  });

  describe('permiso en lugar de rol (ADR-120 ola 7, D-9)', () => {
    it('sin users.manage no ofrece alta, importación, reinicio ni eliminación; con edición de datos sí edita', () => {
      renderTable({ canManage: false, canEdit: true });

      expect(screen.queryByRole('button', { name: 'Nuevo usuario' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Importar CSV' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Editar usuario ana@example.com/ })).toBeVisible();
      expect(
        screen.queryByRole('button', { name: /Reiniciar contraseña/ }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Eliminar usuario/ })).not.toBeInTheDocument();
    });

    it('solo lectura: sin columna ni botones de acciones', () => {
      renderTable({ canManage: false, canEdit: false });

      expect(screen.queryByRole('columnheader', { name: 'Acciones' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Editar usuario/ })).not.toBeInTheDocument();
    });

    it('sin users.security.read oculta el filtro y las columnas de seguridad, y tolera filas sin esos campos', () => {
      const { role: _role, mfaEnabled: _mfa, lastLoginAt: _last, ...sinSeguridad } = baseUser;
      renderTable({ users: [sinSeguridad], canSeeSecurity: false });

      expect(screen.queryByRole('combobox', { name: 'Rol' })).not.toBeInTheDocument();
      for (const name of ['Rol', 'Verificación en dos pasos', 'Último acceso']) {
        expect(screen.queryByRole('columnheader', { name })).not.toBeInTheDocument();
      }
      expect(screen.getByRole('columnheader', { name: 'Estado' })).toBeVisible();
      expect(screen.getByText('ana@example.com')).toBeVisible();
    });
  });

  it('explica con el foco qué usuarios se exportan según los filtros', async () => {
    const onExportCsv = jest.fn();
    renderTable({ onExportCsv, searchValue: 'ensayo' });
    const button = screen.getByRole('button', { name: 'Exportar' });
    const hint = 'Descarga los usuarios que cumplen los filtros aplicados';
    expect(button).toHaveAccessibleDescription(hint);
    act(() => button.focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent(hint);
    expect(onExportCsv).not.toHaveBeenCalled();
  });

  it('muestra empty state de primera vez con CTA Nuevo usuario', () => {
    const { props } = renderTable({
      users: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });

    expect(screen.getByText('Aún no hay usuarios')).toBeInTheDocument();
    expect(
      screen.getByText(/crea el primer usuario interno para gestionar los accesos/i),
    ).toBeInTheDocument();
    expect(screen.queryByText('0 usuarios')).not.toBeInTheDocument();
    expect(screen.getByText('Aún no hay usuarios').closest('.max-w-xl')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Nuevo usuario' })[0]!);
    expect(props.onCreateUser).toHaveBeenCalled();
  });

  it('ubica alta e importación en la barra del listado', () => {
    const { props } = renderTable();

    fireEvent.click(screen.getByRole('button', { name: 'Nuevo usuario' }));
    fireEvent.click(screen.getByRole('button', { name: 'Importar CSV' }));

    expect(props.onCreateUser).toHaveBeenCalledTimes(1);
    expect(props.onImportCsv).toHaveBeenCalledTimes(1);
  });

  it('usa par tonal secondary para MFA habilitado', () => {
    renderTable({
      users: [{ ...baseUser, mfaEnabled: true, isOperationalResource: true }],
    });

    expect(screen.getByText('Habilitado')).toHaveClass('text-iwana-secondary-700');
    expect(screen.getByText('Despacho operativo')).toHaveClass('text-iwana-secondary-700');
  });

  it('muestra empty state con filtros activos y CTA Limpiar filtros', () => {
    const { props } = renderTable({
      users: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
      searchValue: 'sin-match',
    });

    expect(screen.getByText('Sin resultados')).toBeInTheDocument();
    expect(
      screen.getByText(/ningún usuario coincide con los filtros actuales/i),
    ).toBeInTheDocument();
    expect(screen.queryByText('0 usuarios')).not.toBeInTheDocument();
    expect(screen.getByText('Sin resultados').closest('.max-w-xl')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Limpiar filtros' })[0]!);
    expect(props.onClearFilters).toHaveBeenCalled();
  });

  it('muestra tres acciones icono visibles (editar, reiniciar, eliminar)', () => {
    const { props } = renderTable({
      meta: { ...EMPTY_LIST_META, nextCursor: 'next-page', total: 3 },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Editar usuario ana@example.com' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Reiniciar contraseña de ana@example.com' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar usuario ana@example.com' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));

    expect(props.onEdit).toHaveBeenCalledWith(baseUser);
    expect(props.onResetPassword).toHaveBeenCalledWith(baseUser);
    expect(props.onDelete).toHaveBeenCalledWith(baseUser);
    expect(props.onLoadMore).toHaveBeenCalled();
  });

  it('ADR-064: Cargar más solo si hasMore; el conteo vive en la franja de resultados', () => {
    const { unmount } = renderTable({
      users: [baseUser],
      meta: { ...EMPTY_LIST_META, nextCursor: 'next-page', total: 3 },
    });

    // ADR-064 §3: en modo «Cargar más» el conteo vive en la franja de resultados del DS.
    expect(screen.getByText('1 de 3 usuarios')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Cargar más' })).toBeInTheDocument();
    expect(screen.queryByText('Fin de resultados')).not.toBeInTheDocument();
    unmount();

    renderTable({
      users: [baseUser],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });

    expect(screen.queryByText('1 usuario')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(screen.queryByText('Fin de resultados')).not.toBeInTheDocument();
    expect(screen.queryByText(/Mostrando/)).not.toBeInTheDocument();
  });

  it('FE-01: refleja filtros controlados y limpia vía callback único', () => {
    const { props } = renderTable({
      searchValue: 'ana',
      statusFilter: UserStatus.SUSPENDED,
      roleFilter: UserRole.NOC,
    });

    expect(screen.getByLabelText('Buscar usuario')).toHaveValue('ana');
    expect(screen.getByRole('combobox', { name: 'Estado' })).toHaveTextContent('Suspendido');
    expect(screen.getByRole('combobox', { name: 'Rol' })).toHaveTextContent('Monitoreo operativo');

    fireEvent.click(screen.getByRole('combobox', { name: 'Estado' }));
    fireEvent.click(screen.getByRole('option', { name: 'Activo' }));
    expect(props.onStatusChange).toHaveBeenCalledWith(UserStatus.ACTIVE);

    const clear = screen.getByRole('button', { name: 'Limpiar filtros' });
    expect(clear).toHaveClass('h-11');
    fireEvent.click(clear);
    expect(props.onClearFilters).toHaveBeenCalled();
  });

  it('FE-03: SYSTEM_ADMIN puede eliminar un ADMIN; ADMIN no', () => {
    const { unmount } = render(
      <UsersTable
        users={[adminUser]}
        isLoading={false}
        meta={{ ...EMPTY_LIST_META, nextCursor: null, total: 1 }}
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        onResetPassword={jest.fn()}
        onLoadMore={jest.fn()}
        searchValue=""
        statusFilter=""
        roleFilter=""
        onSearchChange={jest.fn()}
        onStatusChange={jest.fn()}
        onRoleChange={jest.fn()}
        onClearFilters={jest.fn()}
        onCreateUser={jest.fn()}
        onImportCsv={jest.fn()}
        currentUserId="admin-1"
        currentUserRole={UserRole.ADMIN}
      />,
    );

    const deleteAsAdmin = screen.getByRole('button', {
      name: 'Eliminar usuario admin2@example.com',
    });
    expect(deleteAsAdmin).toHaveAttribute('aria-disabled', 'true');
    expect(deleteAsAdmin).not.toHaveAttribute('title');
    expect(deleteAsAdmin).toHaveAccessibleDescription(
      'No puedes eliminar a otro administrador de la empresa',
    );
    expect(screen.getByText('No puedes eliminar a otro administrador de la empresa')).toHaveClass(
      'sr-only',
    );
    unmount();

    render(
      <UsersTable
        users={[adminUser]}
        isLoading={false}
        meta={{ ...EMPTY_LIST_META, nextCursor: null, total: 1 }}
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        onResetPassword={jest.fn()}
        onLoadMore={jest.fn()}
        searchValue=""
        statusFilter=""
        roleFilter=""
        onSearchChange={jest.fn()}
        onStatusChange={jest.fn()}
        onRoleChange={jest.fn()}
        onClearFilters={jest.fn()}
        onCreateUser={jest.fn()}
        onImportCsv={jest.fn()}
        currentUserId="sys-1"
        currentUserRole={PlatformRole.SYSTEM_ADMIN}
      />,
    );

    const deleteAsSystemAdmin = screen.getByRole('button', {
      name: 'Eliminar usuario admin2@example.com',
    });
    expect(deleteAsSystemAdmin).not.toBeDisabled();
    expect(deleteAsSystemAdmin).not.toHaveAttribute('aria-disabled');
    act(() => deleteAsSystemAdmin.focus());
    expect(screen.getByRole('tooltip')).toHaveTextContent('Eliminar usuario');
  });

  describe('Reiniciar contraseña de un administrador', () => {
    const resetName = 'Reiniciar contraseña de admin2@example.com';
    const blockedReason =
      'Solo un administrador de plataforma puede reiniciar la contraseña de otro administrador.';

    it('Tab revela ambos motivos y Enter, Espacio y clic no ejecutan las acciones bloqueadas', async () => {
      const { props } = renderTable({ users: [adminUser] });

      const reset = screen.getByRole('button', { name: resetName });
      const keyboard = userEvent.setup();
      const edit = screen.getByRole('button', { name: 'Editar usuario admin2@example.com' });
      act(() => edit.focus());

      await keyboard.tab();
      expect(reset).toHaveFocus();
      expect(reset).toHaveAttribute('aria-disabled', 'true');
      expect(reset).toHaveAccessibleDescription(blockedReason);
      expect(screen.getByRole('tooltip')).toHaveTextContent(blockedReason);

      await keyboard.keyboard('{Escape}');
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
      expect(reset).toHaveFocus();
      await keyboard.keyboard('{Enter} ');
      fireEvent.click(reset);
      expect(props.onResetPassword).not.toHaveBeenCalled();

      const remove = screen.getByRole('button', { name: 'Eliminar usuario admin2@example.com' });
      await keyboard.tab();
      expect(remove).toHaveFocus();
      expect(remove).toHaveAttribute('aria-disabled', 'true');
      expect(remove).toHaveAccessibleDescription(
        'No puedes eliminar a otro administrador de la empresa',
      );
      expect(screen.getByRole('tooltip')).toHaveTextContent(
        'No puedes eliminar a otro administrador de la empresa',
      );
      await keyboard.keyboard('{Enter} ');
      fireEvent.click(remove);
      expect(props.onDelete).not.toHaveBeenCalled();
    });

    it('queda habilitado cuando el actor es un administrador de plataforma', () => {
      const { props } = renderTable({
        users: [adminUser],
        currentUserId: 'sys-1',
        currentUserRole: PlatformRole.SYSTEM_ADMIN,
      });

      const reset = screen.getByRole('button', { name: resetName });
      expect(reset).toBeEnabled();
      expect(reset).not.toHaveAttribute('title');
      expect(reset).not.toHaveAttribute('aria-describedby');
      expect(screen.queryByText(blockedReason)).toBeNull();

      fireEvent.click(reset);
      expect(props.onResetPassword).toHaveBeenCalledWith(adminUser);
    });

    it('sigue habilitado para un usuario que no es administrador', () => {
      renderTable();

      expect(
        screen.getByRole('button', { name: 'Reiniciar contraseña de ana@example.com' }),
      ).toBeEnabled();
    });
  });

  describe('ADR-065: PortalTablePager (page-based)', () => {
    const twoUsers = [
      { ...baseUser, id: 'user-1', email: 'ana@example.com', firstName: 'Ana' },
      {
        ...baseUser,
        id: 'user-2',
        email: 'carlos@example.com',
        firstName: 'Carlos',
        lastName: 'Gómez',
      },
    ];

    const pageBasedProps = {
      page: 1,
      pageCount: 2,
      from: 1,
      to: 2,
      onPageChange: jest.fn(),
      isPageMode: true,
      pageSize: 20,
      onPageSizeChange: jest.fn(),
    };

    it('muestra PortalTablePager en vez de Cargar más con props page-based', () => {
      renderTable({
        users: twoUsers,
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: 4 },
        ...pageBasedProps,
      });

      // El pager numerado está presente
      expect(screen.getByRole('navigation', { name: /Paginación/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Página anterior' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Página siguiente' })).toBeInTheDocument();

      // Cargar más NO se muestra cuando hay pager
      expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    });

    it('no muestra pager cuando total es 0 aunque lleguen props page-based', () => {
      renderTable({
        users: [],
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
        ...pageBasedProps,
      });

      // Sin resultados no hay paginación
      expect(screen.queryByRole('navigation', { name: /Paginación/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    });

    it('llama a onPageChange al pulsar Siguiente', () => {
      const onPageChange = jest.fn();
      renderTable({
        users: twoUsers,
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: 4 },
        page: 1,
        pageCount: 2,
        from: 1,
        to: 2,
        onPageChange,
        isPageMode: true,
      });

      fireEvent.click(screen.getByRole('button', { name: 'Página siguiente' }));
      expect(onPageChange).toHaveBeenCalledWith(2);
    });

    it('fallback a Cargar más cuando onPageChange no se pasa', () => {
      renderTable({
        users: twoUsers,
        meta: { ...EMPTY_LIST_META, nextCursor: 'next', total: 4 },
        // Sin props page-based → PortalTablePagination
      });

      expect(screen.getByRole('button', { name: 'Cargar más' })).toBeInTheDocument();
      expect(screen.queryByRole('navigation', { name: /Paginación/ })).not.toBeInTheDocument();
    });

    it('evita duplicar el conteo del strip en modo page-based', () => {
      renderTable({
        users: twoUsers,
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: 4 },
        page: 1,
        pageCount: 2,
        from: 1,
        to: 2,
        onPageChange: jest.fn(),
        isPageMode: true,
        pageSize: 20,
        onPageSizeChange: jest.fn(),
      });

      expect(screen.queryByText('4 usuarios')).not.toBeInTheDocument();
      // El pager muestra el rango (visible + sr-only → múltiples matches)
      expect(screen.getAllByText(/Mostrando 1–2 de 4 usuarios/).length).toBeGreaterThan(0);
      expect(screen.getByLabelText('Filas por página')).toBeInTheDocument();
    });
  });

  it('CA-ORD-08: los botones de orden miden 44 px (lg) con cualquier puntero', () => {
    renderTable({
      meta: {
        ...EMPTY_LIST_META,
        total: 1,
        capabilities: { randomAccess: true, sortableFields: ['user', 'role', 'created'] },
      },
      onSortChange: jest.fn(),
    });

    const buttons = screen.getAllByRole('button', { name: /^Ordenar por / });
    expect(buttons.length).toBeGreaterThanOrEqual(3);
    buttons.forEach((button) => expect(button).toHaveClass('h-11', 'min-w-11'));
  });
});
