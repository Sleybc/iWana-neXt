import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { getPendingPlatformMfaLogin } from '@/lib/api-client';
import { MfaVerifyForm } from './MfaVerifyForm';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('./AuthProvider', () => ({ useAuth: () => ({ completeMfaLogin: jest.fn() }) }));
jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {},
  getPendingPlatformMfaLogin: jest.fn(),
}));

describe('MfaVerifyForm', () => {
  it('avisa y no acepta códigos si la recarga perdió el primer paso', () => {
    jest.mocked(getPendingPlatformMfaLogin).mockReturnValue(null);
    render(<MfaVerifyForm />);

    expect(screen.getByRole('alert')).toHaveTextContent('Vuelve al login para continuar.');
    screen.getAllByRole('textbox').forEach((input) => expect(input).toBeDisabled());
  });

  it('acepta códigos si el primer paso sigue vigente', () => {
    jest
      .mocked(getPendingPlatformMfaLogin)
      .mockReturnValue({ email: 'persona@example.invalid', password: 'x' });
    render(<MfaVerifyForm />);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    screen.getAllByRole('textbox').forEach((input) => expect(input).toBeEnabled());
  });

  it('usa un solo campo numérico con autocompletado de código de un solo uso', () => {
    jest
      .mocked(getPendingPlatformMfaLogin)
      .mockReturnValue({ email: 'persona@example.invalid', password: 'x' });
    render(<MfaVerifyForm />);

    const field = screen.getByRole('textbox', { name: 'Código de verificación' });
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(field).toHaveAttribute('autocomplete', 'one-time-code');
    expect(field).toHaveAttribute('inputmode', 'numeric');
  });

  it('no muestra cuenta atrás ni barra de tiempo del código', () => {
    jest
      .mocked(getPendingPlatformMfaLogin)
      .mockReturnValue({ email: 'persona@example.invalid', password: 'x' });
    render(<MfaVerifyForm />);

    expect(screen.queryByText(/expira en/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByRole('meter')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/tiempo restante/i)).not.toBeInTheDocument();
  });
});
