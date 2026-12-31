import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UserRole } from '@iwana/shared';
import { ApiError, inventoryApi } from '@/lib/api-client';
import { MobileUnitCreateForm } from './MobileUnitCreateForm';

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return { ...actual, inventoryApi: { mobileUnits: { people: jest.fn(), create: jest.fn() } } };
});

const units = inventoryApi.mobileUnits as jest.Mocked<typeof inventoryApi.mobileUnits>;
const candidate = (
  userId: string,
  displayName: string,
  category: UserRole,
  unavailableReason: string | null = null,
) => ({
  userId,
  displayName,
  category,
  canAssist: category === UserRole.TECHNICIAN,
  unavailableReason,
});

async function chooseLead(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.type(await screen.findByRole('textbox', { name: /^Nombre/ }), 'Unidad 05');
  await user.click(screen.getByRole('combobox', { name: /^Responsable/ }));
  await user.click(screen.getByRole('option', { name }));
}

describe('MobileUnitCreateForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    units.people.mockResolvedValue({
      data: [
        candidate('u-lead', 'Persona Responsable', UserRole.TECHNICIAN),
        candidate('u-aux', 'Persona Auxiliar', UserRole.TECHNICIAN),
        candidate('u-busy', 'Persona Ocupada', UserRole.TECHNICIAN, 'Ya está en Unidad 02'),
        candidate('u-ext', 'Persona Contratista', UserRole.CONTRACTOR),
      ],
    });
  });

  it('crea con responsable y auxiliares, y no deja elegir a quien ya está en otra', async () => {
    const user = userEvent.setup();
    const onCreated = jest.fn();
    units.create.mockResolvedValue({ id: 'unit-9' } as never);
    render(<MobileUnitCreateForm onCancel={jest.fn()} onCreated={onCreated} />);

    await chooseLead(user, 'Persona Responsable');
    expect(screen.getByRole('checkbox', { name: /Persona Ocupada/ })).toBeDisabled();
    expect(screen.getByText('Ya está en Unidad 02')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /Persona Auxiliar/ }));
    await user.click(screen.getByRole('button', { name: 'Crear unidad' }));

    expect(units.create).toHaveBeenCalledWith({
      name: 'Unidad 05',
      leadUserId: 'u-lead',
      assistantUserIds: ['u-aux'],
      vehicleAssetId: null,
    });
    expect(onCreated).toHaveBeenCalledWith('unit-9');
  });

  it('un contratista responsable no lleva auxiliares y el rechazo de la API se muestra', async () => {
    const user = userEvent.setup();
    units.create.mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'Una de las personas ya está en Unidad 02.'),
    );
    render(<MobileUnitCreateForm onCancel={jest.fn()} onCreated={jest.fn()} />);

    await chooseLead(user, 'Persona Contratista');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Crear unidad' }));

    expect(
      await screen.findByText('Una de las personas ya está en Unidad 02.'),
    ).toBeInTheDocument();
    expect(units.create).toHaveBeenCalledWith(
      expect.objectContaining({ leadUserId: 'u-ext', assistantUserIds: [] }),
    );
  });
});
