import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { LoginForm } from './LoginForm';

const pushMock = jest.fn();
const loginMock = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () =>
      (router ??= {
        push: pushMock,
      });
  })(),
}));

jest.mock('./AuthProvider', () => ({
  useAuth: (() => {
    let ctx: Record<string, unknown> | undefined;
    return () =>
      (ctx ??= {
        login: loginMock,
      });
  })(),
}));

function LoginFormWrapper({ initialTenantSlug = '' }: { initialTenantSlug?: string }) {
  const [tenantSlug, setTenantSlug] = useState(initialTenantSlug);

  return (
    <LoginForm
      tenantSlug={tenantSlug}
      tenantLocked={false}
      onTenantSlugChange={(value) => setTenantSlug(value)}
    />
  );
}

describe('LoginForm (portal)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('pone el enlace de contraseña después del campo, sin tabindex positivo, y usa el botón principal compartido', () => {
    render(<LoginForm tenantSlug="" tenantLocked={false} onTenantSlugChange={jest.fn()} />);

    const password = screen.getByPlaceholderText('••••••••');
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
    expect(submit).not.toHaveClass('bg-iwana-primary');
  });

  it('muestra empresa bloqueada cuando viene por variable de entorno', () => {
    render(<LoginForm tenantSlug="isp-env" tenantLocked onTenantSlugChange={jest.fn()} />);

    const tenantInput = screen.getByPlaceholderText('ejemplo: empresa-demo');
    expect(tenantInput).toBeDisabled();
    expect(
      screen.getByText(/Empresa bloqueada por configuración global del sistema/i),
    ).toBeInTheDocument();
  });

  it('bloquea submit local si la empresa está vacía y no llama login', async () => {
    render(<LoginForm tenantSlug="" tenantLocked={false} onTenantSlugChange={jest.fn()} />);

    fireEvent.change(screen.getByLabelText('Correo electrónico'), {
      target: { value: 'admin@isp-demo.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), {
      target: { value: 'Admin123*' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Ingresar' }));

    await waitFor(() => {
      expect(screen.getByText('Ingresa el identificador de la empresa.')).toBeInTheDocument();
    });

    expect(loginMock).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('normaliza empresa (trim + lowercase) antes de invocar login', async () => {
    loginMock.mockResolvedValue('authenticated');

    render(<LoginFormWrapper />);

    fireEvent.change(screen.getByPlaceholderText('ejemplo: empresa-demo'), {
      target: { value: '  ISP-DEMO  ' },
    });
    fireEvent.change(screen.getByLabelText('Correo electrónico'), {
      target: { value: 'admin@isp-demo.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), {
      target: { value: 'Admin123*' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Ingresar' }));

    await waitFor(() => {
      expect(loginMock).toHaveBeenCalledWith('admin@isp-demo.com', 'Admin123*', 'isp-demo');
    });

    expect(pushMock).toHaveBeenCalledWith('/dashboard');
  });
});
