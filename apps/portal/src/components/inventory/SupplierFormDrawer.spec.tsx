import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { PartyStatus, SupplierProfileStatus } from '@iwana/shared';
import type { SupplierProfileRecord } from '@/lib/api-client';
import { SESSION_RECOVERY_OPEN_EVENT } from '@/components/auth/SessionRecoveryModal';
import { pressVeil } from '@/test-utils/layer-veil';
import { SupplierFormDrawer } from './SupplierFormDrawer';

const SESSION_ERROR_MESSAGE = 'Tu sesión expiró. Inicia sesión de nuevo para continuar.';

function buildSupplier(overrides: Partial<SupplierProfileRecord> = {}): SupplierProfileRecord {
  return {
    id: 'supplier-001',
    supplierCode: 'PROV-0001',
    partyRefId: 'party-ref-1',
    status: SupplierProfileStatus.ACTIVE,
    paymentTermsDays: 30,
    currency: 'COP',
    incoterm: null,
    defaultLeadTimeDays: null,
    purchasingContactName: null,
    purchasingContactEmail: null,
    purchasingContactPhone: null,
    notes: null,
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
    party: {
      partyRefId: 'party-ref-1',
      displayName: 'Distribuciones Andinas',
      primaryContact: null,
      phone: null,
      email: null,
      city: null,
      status: PartyStatus.ACTIVE,
      privacyRestricted: false,
    },
    ...overrides,
  };
}

function renderDrawer(
  overrides: Partial<ComponentProps<typeof SupplierFormDrawer>> = {},
  supplier: SupplierProfileRecord | null = buildSupplier(),
) {
  const onCreate = jest.fn().mockResolvedValue(undefined);
  const onUpdate = jest.fn().mockResolvedValue(undefined);
  const onSetStatus = jest.fn().mockResolvedValue(undefined);
  const onClose = jest.fn();

  render(
    <SupplierFormDrawer
      open={true}
      supplier={supplier}
      isSubmitting={false}
      error={null}
      onClose={onClose}
      onCreate={onCreate}
      onUpdate={onUpdate}
      onSetStatus={onSetStatus}
      {...overrides}
    />,
  );

  return { onCreate, onUpdate, onSetStatus, onClose };
}

describe('SupplierFormDrawer — recuperación de sesión', () => {
  it('con fallo de sesión muestra CTA Iniciar sesión (abre el modal global) y Reintentar (reintenta el guardado)', async () => {
    const recoveryOpenHandler = jest.fn();
    window.addEventListener(SESSION_RECOVERY_OPEN_EVENT, recoveryOpenHandler);

    try {
      // El usuario ya había escrito notas cuando la sesión murió.
      const { onUpdate } = renderDrawer({
        error: SESSION_ERROR_MESSAGE,
        isSessionError: true,
      });

      await screen.findByRole('dialog', { name: 'Editar proveedor' });
      expect(screen.getByText('No fue posible guardar')).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('Notas'), {
        target: { value: 'Entrega los viernes' },
      });

      fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));
      expect(recoveryOpenHandler).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

      await waitFor(() => {
        expect(onUpdate).toHaveBeenCalledWith(
          'party-ref-1',
          expect.objectContaining({ notes: 'Entrega los viernes' }),
        );
      });

      // El drawer conserva lo escrito: el reemplazo del input no se perdió.
      expect(screen.getByLabelText('Notas')).toHaveValue('Entrega los viernes');
    } finally {
      window.removeEventListener(SESSION_RECOVERY_OPEN_EVENT, recoveryOpenHandler);
    }
  });

  it('sin fallo de sesión la alerta de error no ofrece los CTA de recuperación', async () => {
    renderDrawer({ error: 'El nombre del proveedor ya existe.', isSessionError: false });

    await screen.findByRole('dialog', { name: 'Editar proveedor' });
    expect(screen.getByText('No fue posible guardar')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Iniciar sesión' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
  });

  it('sin error no hay alerta ni CTA de recuperación', async () => {
    renderDrawer({ error: null, isSessionError: true });

    await screen.findByRole('dialog', { name: 'Editar proveedor' });
    expect(screen.queryByText('No fue posible guardar')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Iniciar sesión' })).not.toBeInTheDocument();
  });
});

describe('SupplierFormDrawer — NIT y dígito de verificación', () => {
  it('normaliza un NIT-DV de 15 dígitos antes de crear el proveedor', async () => {
    const { onCreate } = renderDrawer({}, null);
    await screen.findByRole('dialog', { name: 'Nuevo proveedor' });

    const nitInput = screen.getByLabelText('Número de NIT');
    fireEvent.change(nitInput, { target: { value: '123.456.789.012.345-2' } });
    expect(nitInput).toHaveValue('123456789012345');
    expect(screen.getByLabelText('DV')).toHaveValue('2');
    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'Proveedor Sintético' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Crear proveedor' }));

    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(onCreate.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ documentNumber: '123456789012345' }),
    );
  });

  it('impide continuar cuando el DV escrito no coincide con el NIT', async () => {
    const { onCreate } = renderDrawer({}, null);
    await screen.findByRole('dialog', { name: 'Nuevo proveedor' });
    fireEvent.change(screen.getByLabelText('Número de NIT'), {
      target: { value: '900123456-7' },
    });
    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'Proveedor Sintético' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));

    expect(
      await screen.findByText('Revisa el NIT y su dígito de verificación.'),
    ).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeInTheDocument();
  });
});

describe('SupplierFormDrawer — guarda del velo (§3.16, req. 5)', () => {
  it('sin cambios el velo cierra el panel', async () => {
    const { onClose } = renderDrawer();
    await screen.findByRole('dialog', { name: 'Editar proveedor' });
    pressVeil();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('con un campo tocado el velo no cierra el panel', async () => {
    const { onClose } = renderDrawer();
    await screen.findByRole('dialog', { name: 'Editar proveedor' });
    fireEvent.change(screen.getByLabelText('Notas'), { target: { value: 'Entrega los viernes' } });
    pressVeil();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('SupplierFormDrawer — sin inventory.purchasing.manage (B7)', () => {
  it('muestra la ficha en consulta: sin guardar ni cambiar el estado', async () => {
    renderDrawer({ canManage: false });

    await screen.findByRole('dialog', { name: 'Ficha del proveedor' });
    expect(screen.getByLabelText('Notas')).toBeDisabled();
    for (const name of ['Guardar cambios', 'Activar', 'Inactivar', 'Bloquear']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });
});

describe('SupplierFormDrawer — proveedor con datos bloqueados', () => {
  const restrictedSupplier = buildSupplier({
    party: {
      partyRefId: 'party-ref-1',
      displayName: 'Datos bloqueados',
      primaryContact: null,
      phone: null,
      email: null,
      city: null,
      status: PartyStatus.ACTIVE,
      privacyRestricted: true,
    },
  });

  it('oculta contacto de compras y notas, lo explica y no los envía al guardar', async () => {
    const { onUpdate } = renderDrawer({}, restrictedSupplier);
    await screen.findByRole('dialog', { name: 'Editar proveedor' });

    for (const label of [
      'Contacto de compras',
      'Correo de compras',
      'Teléfono de compras',
      'Notas',
    ]) {
      expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    }
    expect(
      screen.getByText(
        'El contacto de compras y las notas no se pueden ver ni editar porque los datos de este proveedor están bloqueados.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Sin contacto')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Plazo de pago (días)'), { target: { value: '45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    expect(onUpdate.mock.calls[0]?.[1]).toStrictEqual({
      paymentTermsDays: 45,
      currency: 'COP',
      incoterm: null,
      defaultLeadTimeDays: null,
    });
  });
});
