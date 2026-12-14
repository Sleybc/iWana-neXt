import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { tenantApi } from '@/lib/api-client';
import { TenantAdminAccess } from './TenantAdminAccess';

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
  message: 'Credenciales temporales regeneradas.',
  adminEmail: 'admin@example.com',
  temporaryPassword: 'Temporal-Prueba-1',
  expiresAt: '2026-11-25T10:00:00.000Z',
};
const REASON = 'El administrador perdió su contraseña temporal';

const view = (status = 'ACTIVE') =>
  render(<TenantAdminAccess tenantId="t-1" tenantName="ISP Demo" tenantStatus={status} />);
const openDialog = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Recuperar acceso del administrador' }));
const fillAndSubmit = () => {
  fireEvent.change(screen.getByLabelText('Motivo de la recuperación'), {
    target: { value: REASON },
  });
  fireEvent.change(screen.getByLabelText('Código de verificación en dos pasos'), {
    target: { value: '123456' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Recuperar acceso' }));
};

describe('TenantAdminAccess', () => {
  let sequence = 0;

  beforeEach(() => {
    recover.mockReset();
    sequence = 0;
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { randomUUID: () => `clave-${++sequence}` },
    });
  });

  it('no recupera nada hasta confirmar y cancelar no cambia la contraseña', () => {
    view();
    openDialog();
    expect(screen.getByText(/dejará de servir/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(recover).not.toHaveBeenCalled();
  });

  it('muestra la contraseña una sola vez y usa una clave distinta en cada recuperación', async () => {
    recover.mockResolvedValue(issued);
    view();
    openDialog();
    fillAndSubmit();
    expect(await screen.findByText('Temporal-Prueba-1')).toBeInTheDocument();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Cerrar Acceso del administrador inicial' }),
    );
    expect(screen.queryByText('Temporal-Prueba-1')).not.toBeInTheDocument();

    openDialog();
    // El motivo y el código no sobreviven al cierre: el diálogo vuelve vacío.
    expect(screen.getByLabelText('Motivo de la recuperación')).toHaveValue('');
    expect(screen.getByLabelText('Código de verificación en dos pasos')).toHaveValue('');
    fillAndSubmit();
    await screen.findByText('Temporal-Prueba-1');
    expect(recover.mock.calls.map(([, , key]) => key)).toEqual(['clave-1', 'clave-2']);
  });

  it('no permite recuperar si la empresa no está activa', () => {
    view('PENDING');
    expect(
      screen.getByRole('button', { name: 'Recuperar acceso del administrador' }),
    ).toBeDisabled();
  });

  it('la contraseña temporal no queda en el almacenamiento del navegador', async () => {
    recover.mockResolvedValue(issued);
    view();
    openDialog();
    fillAndSubmit();
    await screen.findByText('Temporal-Prueba-1');

    const stored =
      JSON.stringify({ ...window.localStorage }) + JSON.stringify({ ...window.sessionStorage });
    expect(stored).not.toContain('Temporal-Prueba-1');
    expect(stored).not.toContain(REASON);
    await waitFor(() => expect(recover).toHaveBeenCalledTimes(1));
  });
});
