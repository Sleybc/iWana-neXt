import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { platformUsersApi } from '@/lib/api-client';
import { LoginForm } from './LoginForm';

const pushMock = jest.fn();
const loginMock = jest.fn();

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: pushMock }) }));
jest.mock('./AuthProvider', () => ({ useAuth: () => ({ login: loginMock }) }));
jest.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    constructor(
      public readonly status: number,
      public readonly code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return {
    ApiError,
    persistAccessToken: jest.fn(),
    platformUsersApi: { bootstrapStatus: jest.fn(), createBootstrapUser: jest.fn() },
  };
});

const { ApiError } = jest.requireMock('@/lib/api-client') as {
  ApiError: new (status: number, code: string, message: string) => Error;
};
const bootstrapStatus = platformUsersApi.bootstrapStatus as jest.Mock;

async function fillAndSubmit() {
  fireEvent.change(await screen.findByLabelText('Correo electrónico'), {
    target: { value: 'persona@example.com' },
  });
  fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'Clave-1234567' } });
  fireEvent.click(screen.getByRole('button', { name: 'Ingresar' }));
}

describe('LoginForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    bootstrapStatus.mockResolvedValue({ hasUsers: true });
  });

  it('muestra el formulario de ingreso con el control de mostrar contraseña del DS', async () => {
    render(<LoginForm />);
    expect(await screen.findByLabelText('Correo electrónico')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Mostrar contraseña' });
    expect(screen.getByPlaceholderText('••••••••')).toHaveAttribute('type', 'password');
    fireEvent.click(toggle);
    expect(screen.getByPlaceholderText('••••••••')).toHaveAttribute('type', 'text');
    expect(screen.getByRole('link', { name: '¿Olvidaste tu contraseña?' })).toHaveAttribute(
      'href',
      '/auth/forgot-password',
    );
  });

  it('pone el enlace de contraseña después del campo, sin tabindex positivo, y usa el botón principal compartido', async () => {
    render(<LoginForm />);

    const password = await screen.findByPlaceholderText('••••••••');
    const eye = screen.getByRole('button', { name: 'Mostrar contraseña' });
    const link = screen.getByRole('link', { name: '¿Olvidaste tu contraseña?' });
    const submit = screen.getByRole('button', { name: 'Ingresar' });
    const follows = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    expect(follows(password, eye)).toBe(true);
    expect(follows(eye, link)).toBe(true);
    expect(follows(link, submit)).toBe(true);
    expect(link).toHaveClass('sm:col-start-2', 'sm:row-start-1');
    expect(
      document.querySelectorAll('[tabindex]:not([tabindex="-1"]):not([tabindex="0"])'),
    ).toHaveLength(0);
    expect(submit).toHaveClass('min-h-14', 'bg-iwana-secondary', 'text-iwana-primary', 'font-bold');
    expect(screen.queryByText('Acceso administrativo')).not.toBeInTheDocument();
    expect(screen.getByText('Protegido con verificación en dos pasos')).toBeInTheDocument();
  });

  it('redirige según el resultado del ingreso sin cambiar el flujo', async () => {
    loginMock.mockResolvedValue('mfa_required');
    render(<LoginForm />);
    await fillAndSubmit();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/auth/mfa/verify'));
  });

  it('anuncia el error del servidor en un aviso con rol de alerta', async () => {
    loginMock.mockRejectedValue(new ApiError(401, 'AUTH_INVALID', 'x'));
    render(<LoginForm />);
    await fillAndSubmit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Correo o contraseña incorrectos.');
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('sin usuarios en la plataforma pide el correo del administrador inicial', async () => {
    bootstrapStatus.mockResolvedValue({ hasUsers: false });
    render(<LoginForm />);
    expect(await screen.findByLabelText('Correo del administrador')).toBeInTheDocument();
    expect(screen.getByText('Configuración inicial')).toBeInTheDocument();
  });
});
