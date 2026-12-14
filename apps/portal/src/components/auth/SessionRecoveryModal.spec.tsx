import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError, SESSION_EXPIRED_EVENT } from '@/lib/api-client';
import { ShellLayout } from '@iwana/ui';
import {
  PORTAL_MODAL_DRAWER_STATE_EVENT,
  isPortalModalDrawerOpen,
  setPortalModalDrawerState,
} from '@/components/shared/portal-side-drawer-layers';
import {
  SESSION_RECOVERY_OPEN_EVENT,
  SessionRecoveryModal,
  openSessionRecovery,
} from './SessionRecoveryModal';

const pushMock = jest.fn();
let currentPathname = '/dashboard/inventory';
const loginMock = jest.fn();
const completeMfaLoginMock = jest.fn();
const clearTerminalSessionErrorMock = jest.fn();
const clearPendingTenantMfaLoginMock = jest.fn();
const reloadPortalAtMock = jest.fn();
const PREVIOUS_USER = { id: 'user-a', tenantId: 'tenant-a' };
let currentUser: { id: string; tenantId: string | null } | null = PREVIOUS_USER;

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: pushMock });
  })(),
  usePathname: () => currentPathname,
}));

jest.mock('./AuthProvider', () => ({
  useAuth: (() => {
    let ctx: Record<string, unknown> | undefined;
    return () =>
      (ctx ??= {
        get user() {
          return currentUser;
        },
        login: loginMock,
        completeMfaLogin: completeMfaLoginMock,
      });
  })(),
}));

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client'),
  clearTerminalSessionError: () => clearTerminalSessionErrorMock(),
  clearPendingTenantMfaLogin: () => clearPendingTenantMfaLoginMock(),
}));

jest.mock('@/lib/tenant-resolution', () => ({
  ...jest.requireActual<typeof import('@/lib/tenant-resolution')>('@/lib/tenant-resolution'),
  reloadPortalAt: (path: string) => reloadPortalAtMock(path),
}));

function fillCredentialsForm() {
  fireEvent.change(screen.getByLabelText('Empresa'), { target: { value: 'isp-demo' } });
  fireEvent.change(screen.getByLabelText('Correo electrónico'), {
    target: { value: 'admin@isp-demo.com' },
  });
  fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'Admin123*' } });
}

function openRecoveryModal() {
  act(() => {
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  });
}

async function submitCredentials() {
  openRecoveryModal();
  await screen.findByRole('dialog', { name: 'Vuelve a iniciar sesión' });
  fillCredentialsForm();
  await act(
    async () => void fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' })),
  );
}

const CODE_LABEL = 'Código de verificación';

async function typeTotp(value = '123456') {
  await act(
    async () =>
      void fireEvent.change(screen.getByLabelText(CODE_LABEL), {
        target: { value },
      }),
  );
}

describe('SessionRecoveryModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    currentPathname = '/dashboard/inventory';
    currentUser = PREVIOUS_USER;
    window.localStorage.clear();
  });

  describe('identidad de la sesión recuperada', () => {
    /** `login` fija el usuario nuevo antes de resolver, como el AuthProvider real. */
    function loginAs(next: typeof currentUser) {
      loginMock.mockImplementation(async () => {
        currentUser = next;
        return 'authenticated';
      });
    }

    it.each([
      ['otra empresa', { id: 'user-b', tenantId: 'tenant-b' }],
      ['otra persona de la misma empresa', { id: 'user-b', tenantId: 'tenant-a' }],
    ])('con %s carga el inicio desde cero y no libera la pantalla anterior', async (_, next) => {
      loginAs(next);
      render(<SessionRecoveryModal />);
      await submitCredentials();

      await waitFor(() => expect(reloadPortalAtMock).toHaveBeenCalledWith('/dashboard'));
      // El modal sigue encima de los datos anteriores hasta que cargue el inicio.
      expect(screen.getByRole('dialog', { name: 'Vuelve a iniciar sesión' })).toBeInTheDocument();
      expect(clearTerminalSessionErrorMock).not.toHaveBeenCalled();
      expect(
        screen.getByRole('button', { name: 'Ir al inicio de sesión completo' }),
      ).toBeDisabled();
    });

    it('con la misma persona y empresa cierra en sitio, sin recargar', async () => {
      loginAs({ ...PREVIOUS_USER });
      render(<SessionRecoveryModal />);
      await submitCredentials();

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(clearTerminalSessionErrorMock).toHaveBeenCalledTimes(1);
      expect(reloadPortalAtMock).not.toHaveBeenCalled();
    });

    it('tras la verificación en dos pasos compara con la sesión anterior al login', async () => {
      loginMock.mockResolvedValue('mfa_required');
      completeMfaLoginMock.mockImplementation(async () => {
        currentUser = { id: 'user-b', tenantId: 'tenant-b' };
        return 'authenticated';
      });
      render(<SessionRecoveryModal />);
      await submitCredentials();
      await screen.findByLabelText(CODE_LABEL);
      await typeTotp();

      await waitFor(() => expect(reloadPortalAtMock).toHaveBeenCalledWith('/dashboard'));
      expect(clearTerminalSessionErrorMock).not.toHaveBeenCalled();
    });

    it('sin sesión anterior conocida no reutiliza la pantalla', async () => {
      currentUser = null;
      loginAs({ ...PREVIOUS_USER });
      render(<SessionRecoveryModal />);
      await submitCredentials();

      await waitFor(() => expect(reloadPortalAtMock).toHaveBeenCalledWith('/dashboard'));
    });
  });

  it('abre con el evento de sesión expirada, completa el login en sitio y cierra sin redirigir', async () => {
    loginMock.mockResolvedValue('authenticated');

    render(<SessionRecoveryModal />);

    expect(
      screen.queryByRole('dialog', { name: 'Vuelve a iniciar sesión' }),
    ).not.toBeInTheDocument();

    openRecoveryModal();

    await screen.findByRole('dialog', { name: 'Vuelve a iniciar sesión' });

    // La sesión está muerta: Escape no debe dejar a la app bloqueada cerrando
    // el único camino de recuperación.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Vuelve a iniciar sesión' })).toBeInTheDocument();

    fillCredentialsForm();
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));

    await waitFor(() => {
      // B-1: la pantalla anterior sigue bloqueada hasta comprobar quién inició sesión.
      expect(loginMock).toHaveBeenCalledWith('admin@isp-demo.com', 'Admin123*', 'isp-demo', {
        keepTerminalLock: true,
      });
    });

    await waitFor(() => {
      expect(clearTerminalSessionErrorMock).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Recuperación EN SITIO: sin redirección ni recarga.
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('abre también con openSessionRecovery y muestra el error de credenciales sin cerrarse', async () => {
    loginMock.mockRejectedValue(new ApiError(401, 'INVALID_CREDENTIALS', 'Credenciales inválidas'));

    render(<SessionRecoveryModal />);

    act(() => {
      openSessionRecovery();
    });

    await screen.findByRole('dialog', { name: 'Vuelve a iniciar sesión' });

    fillCredentialsForm();
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));

    expect(await screen.findByText('Correo o contraseña incorrectos.')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Vuelve a iniciar sesión' })).toBeInTheDocument();
    expect(clearTerminalSessionErrorMock).not.toHaveBeenCalled();
  });

  it('mfa_required presenta el paso de verificación en dos pasos y completa en el modal', async () => {
    loginMock.mockResolvedValue('mfa_required');
    completeMfaLoginMock.mockResolvedValue('authenticated');

    render(<SessionRecoveryModal />);

    openRecoveryModal();
    await screen.findByRole('dialog', { name: 'Vuelve a iniciar sesión' });

    fillCredentialsForm();
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));

    expect(
      await screen.findByText(/Ingresa el código de tu aplicación de autenticación/i),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(CODE_LABEL), { target: { value: '123456' } });

    await waitFor(() => {
      expect(completeMfaLoginMock).toHaveBeenCalledWith('123456', { keepTerminalLock: true });
    });

    await waitFor(() => {
      expect(clearTerminalSessionErrorMock).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(pushMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      'AUTH_MFA_CODE_INVALID',
      'detalle',
      'Código incorrecto o ya usado. Espera el siguiente código.',
    ],
    ['AUTH_ACCOUNT_LOCKED', 'Espera 15 minuto(s).', 'Espera 15 minuto(s).'],
    [
      'UNKNOWN',
      'Cuenta bloqueada: detalle interno',
      'No fue posible verificar tu ingreso. Revisa el código o inicia sesión de nuevo.',
    ],
  ])('un 401 %s al verificar el código muestra su motivo', async (code, message, shown) => {
    loginMock.mockResolvedValue('mfa_required');
    completeMfaLoginMock.mockRejectedValue(new ApiError(401, code, message));

    render(<SessionRecoveryModal />);

    openRecoveryModal();
    await screen.findByRole('dialog', { name: 'Vuelve a iniciar sesión' });
    fillCredentialsForm();
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));
    await screen.findByText(/Ingresa el código de tu aplicación de autenticación/i);

    fireEvent.change(screen.getByLabelText(CODE_LABEL), { target: { value: '123456' } });

    expect(await screen.findByText(shown)).toBeInTheDocument();
    expect(clearTerminalSessionErrorMock).not.toHaveBeenCalled();
  });

  it('mfa_setup_required degrada con un camino claro en lugar de un dead-end', async () => {
    loginMock.mockResolvedValue('mfa_setup_required');

    render(<SessionRecoveryModal />);

    openRecoveryModal();
    await screen.findByRole('dialog', { name: 'Vuelve a iniciar sesión' });

    fillCredentialsForm();
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));

    expect(
      await screen.findByText(/debe configurar la verificación en dos pasos/i),
    ).toBeInTheDocument();
    expect(clearTerminalSessionErrorMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Configurar verificación' }));

    expect(pushMock).toHaveBeenCalledWith('/auth/mfa/setup');
  });

  it('password_reset_required degrada con un camino claro en lugar de un dead-end', async () => {
    loginMock.mockResolvedValue('password_reset_required');

    render(<SessionRecoveryModal />);

    openRecoveryModal();
    await screen.findByRole('dialog', { name: 'Vuelve a iniciar sesión' });

    fillCredentialsForm();
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));

    expect(await screen.findByText(/usa una contraseña temporal/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cambiar contraseña' }));

    expect(pushMock).toHaveBeenCalledWith('/auth/change-password');
  });

  it('valida la empresa antes de invocar login', async () => {
    loginMock.mockResolvedValue('authenticated');

    render(<SessionRecoveryModal />);

    openRecoveryModal();
    await screen.findByRole('dialog', { name: 'Vuelve a iniciar sesión' });

    fireEvent.change(screen.getByLabelText('Correo electrónico'), {
      target: { value: 'admin@isp-demo.com' },
    });
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'Admin123*' } });
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));

    expect(await screen.findByText('Ingresa el identificador de la empresa.')).toBeInTheDocument();
    expect(loginMock).not.toHaveBeenCalled();
  });

  it('en rutas de autenticación ignora la sesión expirada', () => {
    currentPathname = '/auth/login';
    const view = render(<SessionRecoveryModal />);
    openRecoveryModal();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Control: la misma petición en otra ruta sí lo abre.
    currentPathname = '/dashboard';
    view.rerender(<SessionRecoveryModal />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it.each([
    [new ApiError(404, 'X', 'x'), 'Empresa no encontrada o cuenta inexistente.'],
    [new ApiError(429, 'X', 'x'), 'Demasiados intentos. Espera 1 minuto.'],
    [
      new ApiError(503, 'X', 'x'),
      'El servicio de autenticación no está disponible en este momento.',
    ],
    [new ApiError(418, 'X', 'detalle interno'), 'Error inesperado. Intenta de nuevo.'],
    [new TypeError('fetch failed'), 'Error de conexión. Verifica tu red.'],
  ])('si el ingreso falla con %s muestra su motivo y deja reintentar', async (error, shown) => {
    loginMock.mockRejectedValueOnce(error).mockResolvedValueOnce('authenticated');
    render(<SessionRecoveryModal />);
    await submitCredentials();

    expect(await screen.findByText(shown)).toBeInTheDocument();
    expect(clearTerminalSessionErrorMock).not.toHaveBeenCalled();

    await act(
      async () => void fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' })),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(clearTerminalSessionErrorMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [new ApiError(429, 'X', 'x'), 'Demasiados intentos. Espera 1 minuto.'],
    [
      new ApiError(500, 'X', 'detalle interno'),
      'No fue posible verificar el código. Intenta de nuevo.',
    ],
    [new TypeError('fetch failed'), 'Error de conexión. Verifica tu red.'],
  ])('si el código falla con %s muestra su motivo y lo vacía', async (error, shown) => {
    loginMock.mockResolvedValue('mfa_required');
    completeMfaLoginMock.mockRejectedValue(error);
    render(<SessionRecoveryModal />);
    await submitCredentials();
    await screen.findByLabelText(CODE_LABEL);
    await typeTotp();

    expect(await screen.findByText(shown)).toBeInTheDocument();
    expect(screen.getByLabelText(CODE_LABEL)).toHaveValue('');
    expect(clearTerminalSessionErrorMock).not.toHaveBeenCalled();
  });

  it('un código incompleto no se verifica al enviar el formulario', async () => {
    loginMock.mockResolvedValue('mfa_required');
    render(<SessionRecoveryModal />);
    await submitCredentials();
    const first = await screen.findByLabelText(CODE_LABEL);
    fireEvent.change(first, { target: { value: '1' } });
    fireEvent.submit(first.closest('form') as HTMLFormElement);

    expect(first).toHaveValue('1');
    expect(screen.getByRole('button', { name: 'Verificar código' })).toBeDisabled();
    expect(completeMfaLoginMock).not.toHaveBeenCalled();
  });

  it('volver desde el código regresa a las credenciales y descarta lo escrito', async () => {
    loginMock.mockResolvedValue('mfa_required');
    render(<SessionRecoveryModal />);
    await submitCredentials();
    const first = await screen.findByLabelText(CODE_LABEL);
    fireEvent.change(first, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }));

    // SEC-3: el correo y la contraseña del paso de verificación no quedan esperando en memoria.
    expect(clearPendingTenantMfaLoginMock).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Correo electrónico')).toHaveValue('admin@isp-demo.com');
    await act(
      async () => void fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' })),
    );
    expect(await screen.findByLabelText(CODE_LABEL)).toHaveValue('');
  });

  it('si tras el código hay contraseña temporal lo explica, y volver deja reingresar', async () => {
    loginMock.mockResolvedValue('mfa_required');
    completeMfaLoginMock.mockResolvedValue('password_reset_required');
    render(<SessionRecoveryModal />);
    await submitCredentials();
    await screen.findByLabelText(CODE_LABEL);
    await typeTotp();

    expect(await screen.findByText(/usa una contraseña temporal/i)).toBeInTheDocument();
    expect(clearTerminalSessionErrorMock).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Volver' }));

    expect(screen.queryByText(/usa una contraseña temporal/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Iniciar sesión' })).toBeEnabled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('ofrece ir al inicio de sesión completo', async () => {
    render(<SessionRecoveryModal />);
    openRecoveryModal();
    fireEvent.click(await screen.findByRole('button', { name: 'Ir al inicio de sesión completo' }));

    // Carga completa: quien entre después no hereda el estado de esta pantalla.
    expect(reloadPortalAtMock).toHaveBeenCalledWith('/auth/login');
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('retiene el foco con Tab y lo devuelve a quien lo tenía al cerrar', async () => {
    loginMock.mockResolvedValue('authenticated');
    render(
      <>
        <button type="button">Fondo</button>
        <SessionRecoveryModal />
      </>,
    );
    const background = screen.getByRole('button', { name: 'Fondo' });
    background.focus();
    openRecoveryModal();
    const first = await screen.findByLabelText('Empresa');
    const last = screen.getByRole('button', { name: 'Ir al inicio de sesión completo' });
    await waitFor(() => expect(first).toHaveFocus());

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(first).toHaveFocus();
    background.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(first).toHaveFocus();

    fillCredentialsForm();
    await act(
      async () => void fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' })),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(background).toHaveFocus();
  });

  it.each([true, false])(
    'al cerrar conserva el bloqueo de desplazamiento solo si queda otro panel (%s)',
    async (otherOpen) => {
      loginMock.mockResolvedValue('authenticated');
      setPortalModalDrawerState('otro-panel', otherOpen);
      try {
        render(<SessionRecoveryModal />);
        openRecoveryModal();
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        expect(document.body).toHaveClass('overflow-hidden');
        await submitCredentials();
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(document.body.classList.contains('overflow-hidden')).toBe(otherOpen);
      } finally {
        setPortalModalDrawerState('otro-panel', false);
        document.body.classList.remove('overflow-hidden');
      }
    },
  );
  describe('capa modal del DS (sin evento del portal)', () => {
    function renderInShell() {
      return render(
        <ShellLayout sidebar={<div />} header={<header>Cabecera</header>}>
          <SessionRecoveryModal />
          <p>Contenido de la pantalla</p>
        </ShellLayout>,
      );
    }
    const shellContent = () => screen.getByRole('main').parentElement as HTMLElement;

    it('no emite el evento de drawers del portal ni registra un dueño', async () => {
      const onEvent = jest.fn();
      window.addEventListener(PORTAL_MODAL_DRAWER_STATE_EVENT, onEvent);
      try {
        renderInShell();
        openRecoveryModal();
        await screen.findByRole('dialog', { name: 'Vuelve a iniciar sesión' });
        expect(onEvent).not.toHaveBeenCalled();
        expect(isPortalModalDrawerOpen()).toBe(false);
      } finally {
        window.removeEventListener(PORTAL_MODAL_DRAWER_STATE_EVENT, onEvent);
      }
    });

    it('vuelve inerte el contenido del shell al abrir y lo libera al cerrar', async () => {
      loginMock.mockResolvedValue('authenticated');
      renderInShell();
      expect(shellContent()).not.toHaveAttribute('inert');

      await submitCredentials();
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(shellContent()).not.toHaveAttribute('inert');
    });

    it('mientras está abierto el contenido del shell es inerte', async () => {
      renderInShell();
      openRecoveryModal();
      await screen.findByRole('dialog', { name: 'Vuelve a iniciar sesión' });
      expect(shellContent()).toHaveAttribute('inert');
    });

    it('libera la inercia y el candado de scroll al desmontarse con el modal abierto', async () => {
      const view = renderInShell();
      openRecoveryModal();
      await screen.findByRole('dialog', { name: 'Vuelve a iniciar sesión' });
      expect(shellContent()).toHaveAttribute('inert');
      expect(document.body).toHaveClass('overflow-hidden');

      // Solo el modal se desmonta; el marco del shell sigue.
      view.rerender(
        <ShellLayout sidebar={<div />} header={<header>Cabecera</header>}>
          <p>Contenido de la pantalla</p>
        </ShellLayout>,
      );
      expect(shellContent()).not.toHaveAttribute('inert');
      expect(document.body).not.toHaveClass('overflow-hidden');
    });

    it('no se descarta: Escape y el velo no lo cierran y no hay «×»', async () => {
      renderInShell();
      openRecoveryModal();
      const dialog = await screen.findByRole('dialog', { name: 'Vuelve a iniciar sesión' });

      fireEvent.keyDown(document, { key: 'Escape' });
      fireEvent.pointerDown(dialog.parentElement as HTMLElement);
      fireEvent.click(dialog.parentElement as HTMLElement);

      expect(screen.getByRole('dialog', { name: 'Vuelve a iniciar sesión' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Cerrar/ })).not.toBeInTheDocument();
    });
  });
});
