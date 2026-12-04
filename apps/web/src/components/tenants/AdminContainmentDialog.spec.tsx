import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError, tenantApi, usersApi } from '@/lib/api-client';
import { AdminContainmentDialog } from './AdminContainmentDialog';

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
    tenantApi: { containAdmin: jest.fn() },
    usersApi: { list: jest.fn() },
  };
});

const contain = tenantApi.containAdmin as jest.Mock;
const list = usersApi.list as jest.Mock;
const REASON = 'Credencial expuesta en un incidente reportado';
const admin = (id: string, email: string, extra: Record<string, unknown> = {}) => ({
  id,
  email,
  role: 'ADMIN',
  status: 'ACTIVE',
  ...extra,
});
const admins = [
  admin('u-principal', 'principal@demo.co', { isPrincipalAdmin: true }),
  admin('u-2', 'segundo@demo.co'),
  admin('u-3', 'inactivo@demo.co', { status: 'INACTIVE' }),
];

const onClose = jest.fn();
const onContained = jest.fn();
const view = () =>
  render(
    <AdminContainmentDialog
      open
      tenantId="t-1"
      tenantSlug="demo"
      tenantName="ISP Demo"
      onClose={onClose}
      onContained={onContained}
    />,
  );
const pick = (name: RegExp) => fireEvent.click(screen.getByRole('radio', { name }));
const fillCommon = (totp = '123456') => {
  fireEvent.change(screen.getByLabelText('Motivo de la acción'), { target: { value: REASON } });
  fireEvent.change(screen.getByLabelText('Código de verificación en dos pasos'), {
    target: { value: totp },
  });
};
const selectAndFill = async (action: 'Suspender' | 'Degradar') => {
  await screen.findByRole('radio', { name: /segundo@demo.co/ });
  pick(/segundo@demo.co/);
  pick(new RegExp(action));
  fillCommon();
};
const chooseCategory = () => {
  fireEvent.click(screen.getByRole('combobox', { name: /Categoría nueva/ }));
  fireEvent.click(screen.getByRole('option', { name: 'Operador NOC' }));
};
const next = () => fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));

describe('AdminContainmentDialog', () => {
  let sequence = 0;

  beforeEach(() => {
    contain.mockReset();
    list.mockReset().mockResolvedValue({ data: admins, meta: { nextCursor: null, total: 3 } });
    onClose.mockReset();
    onContained.mockReset();
    sequence = 0;
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { randomUUID: () => `clave-${++sequence}` },
    });
  });

  it('lista solo los ADMIN de la empresa y no deja elegir al principal ni a un inactivo', async () => {
    view();
    await screen.findByRole('radio', { name: /segundo@demo.co/ });
    expect(list).toHaveBeenCalledWith('demo', { role: 'ADMIN', limit: 20 });
    expect(screen.getByRole('radio', { name: /principal@demo.co/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /inactivo@demo.co/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /segundo@demo.co/ })).toBeEnabled();
  });

  it('no avanza sin objetivo, acción, motivo y código', async () => {
    view();
    await screen.findByRole('radio', { name: /segundo@demo.co/ });
    fillCommon();
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();
    pick(/segundo@demo.co/);
    pick(/Suspender/);
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeEnabled();
  });

  it('SUSPEND: pide confirmación explícita y envía el cuerpo correcto sin categoría', async () => {
    contain.mockResolvedValue({
      outcome: 'SUSPENDED',
      adminEmail: 'segundo@demo.co',
      message: 'ok',
    });
    view();
    await selectAndFill('Suspender');
    next();
    expect(contain).not.toHaveBeenCalled();
    expect(screen.getByText(/hasta 15 minutos/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar suspensión' }));

    await waitFor(() => expect(onContained).toHaveBeenCalled());
    expect(contain).toHaveBeenCalledWith(
      't-1',
      { action: 'SUSPEND', targetUserId: 'u-2', reason: REASON, totpCode: '123456' },
      'clave-1',
    );
  });

  it('DEMOTE exige la categoría y envía targetCategory', async () => {
    contain.mockResolvedValue({ outcome: 'DEMOTED', adminEmail: 'segundo@demo.co', message: 'ok' });
    view();
    await selectAndFill('Degradar');
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();
    chooseCategory();
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar degradación' }));

    await waitFor(() => expect(onContained).toHaveBeenCalled());
    expect(contain).toHaveBeenCalledWith(
      't-1',
      {
        action: 'DEMOTE',
        targetUserId: 'u-2',
        targetCategory: 'NOC',
        reason: REASON,
        totpCode: '123456',
      },
      'clave-1',
    );
  });

  it('las categorías destino son internas y no incluyen Administrador', async () => {
    view();
    await selectAndFill('Degradar');
    fireEvent.click(screen.getByRole('combobox', { name: /Categoría nueva/ }));
    expect(screen.queryByRole('option', { name: 'Administrador' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Suscriptor' })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Soporte' })).toBeInTheDocument();
  });

  it('409 por último administrador: explica en español, vacía el código y renueva la clave', async () => {
    contain.mockRejectedValueOnce(new ApiError(409, 'LAST_ADMIN_ACCESS_LOCKOUT', 'texto interno'));
    view();
    await selectAndFill('Suspender');
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar suspensión' }));

    expect(await screen.findByText(/último administrador activo/)).toBeVisible();
    expect(screen.queryByText('texto interno')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Código de verificación en dos pasos')).toHaveValue('');

    fireEvent.change(screen.getByLabelText('Código de verificación en dos pasos'), {
      target: { value: '654321' },
    });
    contain.mockResolvedValueOnce({ outcome: 'SUSPENDED', adminEmail: 'x', message: 'ok' });
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar suspensión' }));
    await waitFor(() => expect(contain).toHaveBeenCalledTimes(2));
    expect(contain.mock.calls.map(([, , key]) => key)).toEqual(['clave-1', 'clave-2']);
  });

  it('409 sobre el principal tiene su propio mensaje', async () => {
    contain.mockRejectedValueOnce(
      new ApiError(409, 'TENANT_ADMIN_CONTAINMENT_TARGET_IS_PRINCIPAL', 'x'),
    );
    view();
    await selectAndFill('Suspender');
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar suspensión' }));
    expect(
      await screen.findByText(/No se puede actuar sobre el administrador principal/),
    ).toBeVisible();
  });

  it('429: pide esperar unos minutos', async () => {
    contain.mockRejectedValueOnce(new ApiError(429, 'UNKNOWN', 'too many'));
    view();
    await selectAndFill('Suspender');
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar suspensión' }));
    expect(await screen.findByText(/demasiados intentos para esta empresa/)).toBeVisible();
  });

  it('404: indica que el usuario ya no es de la empresa', async () => {
    contain.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'x'));
    view();
    await selectAndFill('Suspender');
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar suspensión' }));
    expect(await screen.findByText(/ya no pertenece a esta empresa/)).toBeVisible();
  });

  it('muestra un error si no se pueden cargar los administradores', async () => {
    list.mockRejectedValueOnce(new Error('red'));
    view();
    expect(await screen.findByText(/No fue posible cargar los administradores/)).toBeVisible();
  });

  it('el motivo y el código no quedan en el almacenamiento del navegador', async () => {
    contain.mockResolvedValue({ outcome: 'SUSPENDED', adminEmail: 'x', message: 'ok' });
    view();
    await selectAndFill('Suspender');
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar suspensión' }));
    await waitFor(() => expect(onContained).toHaveBeenCalled());
    const stored =
      JSON.stringify({ ...window.localStorage }) + JSON.stringify({ ...window.sessionStorage });
    expect(stored).not.toContain(REASON);
  });
  describe('paginación de administradores (F-16)', () => {
    const firstPage = {
      data: [admin('u-principal', 'principal@demo.co', { isPrincipalAdmin: true })],
      meta: { nextCursor: 'cursor-2', total: 3 },
    };

    it('sin página siguiente no ofrece cargar más', async () => {
      view();
      await screen.findByRole('radio', { name: /segundo@demo.co/ });
      expect(screen.queryByRole('button', { name: 'Cargar más administradores' })).toBeNull();
    });

    it('con página siguiente ofrece cargar más, pide el cursor y suma sin duplicar', async () => {
      list
        .mockReset()
        .mockResolvedValueOnce(firstPage)
        .mockResolvedValueOnce({
          data: [admin('u-principal', 'principal@demo.co'), admin('u-2', 'segundo@demo.co')],
          meta: { nextCursor: null, total: 2 },
        });
      view();
      await screen.findByRole('radio', { name: /principal@demo.co/ });
      expect(screen.getByText('Se muestran 1 de 3 administradores.')).toBeVisible();

      fireEvent.click(screen.getByRole('button', { name: 'Cargar más administradores' }));

      expect(await screen.findByRole('radio', { name: /segundo@demo.co/ })).toBeEnabled();
      expect(list).toHaveBeenLastCalledWith('demo', {
        role: 'ADMIN',
        limit: 20,
        cursor: 'cursor-2',
      });
      expect(screen.getAllByRole('radio', { name: /principal@demo.co/ })).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Cargar más administradores' })).toBeNull();
    });

    it('si falla la página siguiente avisa, conserva la lista y deja reintentar', async () => {
      list.mockReset().mockResolvedValueOnce(firstPage).mockRejectedValueOnce(new Error('red'));
      view();
      await screen.findByRole('radio', { name: /principal@demo.co/ });

      fireEvent.click(screen.getByRole('button', { name: 'Cargar más administradores' }));

      expect(await screen.findByText(/No fue posible cargar más administradores/)).toBeVisible();
      expect(screen.getByRole('radio', { name: /principal@demo.co/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Cargar más administradores' })).toBeEnabled();
    });
  });
});
