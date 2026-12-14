import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError, tenantApi } from '@/lib/api-client';
import { AdminRecoveryDialog } from './AdminRecoveryDialog';

jest.mock('@/lib/api-client', () => {
  class MockApiError extends Error {
    constructor(
      public readonly status: number,
      public readonly code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return {
    ApiError: MockApiError,
    ADMIN_RECOVERY_REASON_MIN: 20,
    ADMIN_RECOVERY_REASON_MAX: 500,
    tenantApi: { recoverAdmin: jest.fn() },
  };
});

const recover = tenantApi.recoverAdmin as jest.Mock;
const issued = {
  outcome: 'REACTIVATED',
  message: 'Listo',
  adminEmail: 'admin@example.com',
  temporaryPassword: 'Temporal-Prueba-1',
  expiresAt: '2026-11-25T10:00:00.000Z',
};
const REASON = 'Solicitud del cliente por pérdida de acceso';

const onClose = jest.fn();
const onRecovered = jest.fn();
const view = () =>
  render(
    <AdminRecoveryDialog
      open
      tenantId="t-1"
      tenantName="ISP Demo"
      onClose={onClose}
      onRecovered={onRecovered}
    />,
  );
const reasonField = () => screen.getByLabelText('Motivo de la recuperación');
const totpField = () => screen.getByLabelText('Código de verificación en dos pasos');
const submitButton = () => screen.getByRole('button', { name: 'Recuperar acceso' });
/** Pulsa el velo de la capa, como el clic del usuario. */
const pressVeil = () => {
  const veil = document.querySelector<HTMLElement>('[data-portal-veil]');
  if (!veil) throw new Error('No hay velo de capa montado.');
  act(() => {
    veil.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
};
const fill = (reason = REASON, totp = '123456') => {
  fireEvent.change(reasonField(), { target: { value: reason } });
  fireEvent.change(totpField(), { target: { value: totp } });
};

describe('AdminRecoveryDialog', () => {
  let sequence = 0;

  beforeEach(() => {
    recover.mockReset();
    onClose.mockReset();
    onRecovered.mockReset();
    sequence = 0;
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { randomUUID: () => `clave-${++sequence}` },
    });
  });

  it('pide motivo de al menos 20 caracteres y un código de 6 dígitos antes de habilitar la acción', () => {
    view();
    expect(submitButton()).toBeDisabled();

    fill('muy corto', '123456');
    expect(submitButton()).toBeDisabled();

    fill(REASON, '12345');
    expect(submitButton()).toBeDisabled();

    fill(REASON, '123456');
    expect(submitButton()).toBeEnabled();
    expect(recover).not.toHaveBeenCalled();
  });

  it('el contador de caracteres del motivo es texto vivo y describe el campo', () => {
    view();
    const live = screen.getByText(/Entre \d+ y \d+ caracteres/);
    expect(live.closest('[aria-live="polite"]')).not.toBeNull();
    expect(reasonField().getAttribute('aria-describedby')).toContain(
      live.closest('p')?.id as string,
    );
  });

  it('el código solo admite dígitos y el campo lo declara de un solo uso', () => {
    view();
    fireEvent.change(totpField(), { target: { value: '12ab34cd56' } });
    expect(totpField()).toHaveValue('123456');
    expect(totpField()).toHaveAttribute('autocomplete', 'one-time-code');
    expect(totpField()).toHaveAttribute('inputmode', 'numeric');
  });

  it('envía motivo recortado, código y clave de idempotencia, y entrega la credencial', async () => {
    recover.mockResolvedValue(issued);
    view();
    fill(`  ${REASON}  `);
    fireEvent.click(submitButton());

    await waitFor(() => expect(onRecovered).toHaveBeenCalledWith(issued));
    expect(recover).toHaveBeenCalledWith('t-1', { reason: REASON, totpCode: '123456' }, 'clave-1');
  });

  it('403: explica el código y lo vacía, porque no se reutiliza; la clave se conserva', async () => {
    recover
      .mockRejectedValueOnce(new ApiError(403, 'PLATFORM_TOTP_REQUIRED', 'x'))
      .mockResolvedValueOnce(issued);
    view();
    fill();
    fireEvent.click(submitButton());

    expect(
      await screen.findByText(/código de verificación no es válido o ya se usó/),
    ).toBeVisible();
    expect(totpField()).toHaveValue('');
    expect(reasonField()).toHaveValue(REASON);

    fireEvent.change(totpField(), { target: { value: '654321' } });
    fireEvent.click(submitButton());
    await waitFor(() => expect(onRecovered).toHaveBeenCalledTimes(1));
    expect(recover.mock.calls.map(([, , key]) => key)).toEqual(['clave-1', 'clave-1']);
  });

  it('409 de repetición: avisa que la contraseña no se conserva y renueva la clave', async () => {
    recover
      .mockRejectedValueOnce(new ApiError(409, 'TENANT_ADMIN_RECOVERY_REPLAY', 'dup'))
      .mockResolvedValueOnce(issued);
    view();
    fill();
    fireEvent.click(submitButton());

    expect(await screen.findByText(/la contraseña no se conserva/)).toBeVisible();
    fill();
    fireEvent.click(submitButton());
    await waitFor(() => expect(onRecovered).toHaveBeenCalledTimes(1));
    expect(recover.mock.calls.map(([, , key]) => key)).toEqual(['clave-1', 'clave-2']);
  });

  it('409 por otra causa muestra el mensaje del API', async () => {
    recover.mockRejectedValueOnce(
      new ApiError(
        409,
        'TENANT_ADMIN_RECOVERY_NOT_APPLICABLE',
        'Un administrador de la empresa debe designar al principal.',
      ),
    );
    view();
    fill();
    fireEvent.click(submitButton());

    expect(
      await screen.findByText('Un administrador de la empresa debe designar al principal.'),
    ).toBeVisible();
  });

  it('429: pide esperar unos minutos', async () => {
    recover.mockRejectedValueOnce(new ApiError(429, 'UNKNOWN', 'too many'));
    view();
    fill();
    fireEvent.click(submitButton());

    expect(await screen.findByText(/demasiados intentos para esta empresa/)).toBeVisible();
  });

  it('400 por falta de correo: pide el correo del administrador nuevo y lo envía en el reintento', async () => {
    recover
      .mockRejectedValueOnce(new ApiError(400, 'TENANT_ADMIN_RECOVERY_EMAIL_REQUIRED', 'x'))
      .mockResolvedValueOnce({ ...issued, outcome: 'CREATED' });
    view();
    expect(screen.queryByLabelText('Correo del administrador nuevo')).not.toBeInTheDocument();
    fill();
    fireEvent.click(submitButton());

    const email = await screen.findByLabelText('Correo del administrador nuevo');
    expect(submitButton()).toBeDisabled();
    fireEvent.change(email, { target: { value: 'nuevo@example.com' } });
    fireEvent.change(totpField(), { target: { value: '222222' } });
    fireEvent.click(submitButton());

    await waitFor(() => expect(onRecovered).toHaveBeenCalledTimes(1));
    expect(recover.mock.calls[1]).toEqual([
      't-1',
      { reason: REASON, totpCode: '222222', adminEmail: 'nuevo@example.com' },
      'clave-1',
    ]);
  });

  it('el motivo y el código no se escriben en la consola ni en el almacenamiento del navegador', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      jest.spyOn(console, method).mockImplementation(() => undefined),
    );
    recover.mockRejectedValueOnce(new Error('red'));
    view();
    fill(REASON, '987654');
    fireEvent.click(submitButton());
    await screen.findByText(/No fue posible completar la recuperación/);

    const logged = spies
      .flatMap((spy) => spy.mock.calls)
      .map((call) => JSON.stringify(call))
      .join('');
    const stored =
      JSON.stringify({ ...window.localStorage }) + JSON.stringify({ ...window.sessionStorage });
    for (const secret of [REASON, '987654']) {
      expect(logged).not.toContain(secret);
      expect(stored).not.toContain(secret);
    }
    spies.forEach((spy) => spy.mockRestore());
  });

  it('sin campos tocados el velo cierra el diálogo', () => {
    view();
    pressVeil();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('con un campo tocado el velo no cierra el diálogo, pero la × sí', () => {
    view();
    fireEvent.change(reasonField(), { target: { value: REASON } });
    pressVeil();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole('button', { name: 'Cerrar Recuperar acceso del administrador' }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
