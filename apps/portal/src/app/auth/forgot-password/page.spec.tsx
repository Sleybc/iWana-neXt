import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ForgotPasswordPage from './page';

const forgotPassword = jest.fn();

jest.mock('@/components/auth/LoginBrandPanel', () => ({ LoginBrandPanel: () => null }));
jest.mock('@/lib/api-client', () => ({
  ApiError: class extends Error {},
  authApi: { forgotPassword: (...args: unknown[]) => forgotPassword(...args) },
}));

async function submit(): Promise<void> {
  const user = userEvent.setup();
  render(<ForgotPasswordPage />);
  await user.type(screen.getByLabelText('Empresa'), 'isp-demo');
  await user.type(screen.getByLabelText('Correo electrónico'), 'persona@example.com');
  await user.click(screen.getByRole('button', { name: 'Enviar enlace de recuperación' }));
}

describe('Recuperar contraseña', () => {
  beforeEach(() => jest.clearAllMocks());

  it('pide el enlace y responde siempre con el mismo aviso neutro', async () => {
    forgotPassword.mockResolvedValue(undefined);
    await submit();

    expect(forgotPassword).toHaveBeenCalledWith('persona@example.com', 'isp-demo');
    expect(
      await screen.findByText('Si la cuenta existe, recibirás un enlace de recuperación pronto.'),
    ).toBeInTheDocument();
  });

  it('aunque la API falle no delata si la cuenta existe', async () => {
    forgotPassword.mockRejectedValue(new Error('404'));
    await submit();

    expect(
      await screen.findByText('Si la cuenta existe, recibirás un enlace de recuperación pronto.'),
    ).toBeInTheDocument();
  });

  it('con campos vacíos explica qué falta y no llama a la API', async () => {
    const user = userEvent.setup();
    render(<ForgotPasswordPage />);
    await user.click(screen.getByRole('button', { name: 'Enviar enlace de recuperación' }));

    expect(await screen.findByText('Ingresa el identificador de la empresa.')).toBeInTheDocument();
    expect(screen.getByText('Ingresa un correo válido.')).toBeInTheDocument();
    expect(forgotPassword).not.toHaveBeenCalled();
  });
});
