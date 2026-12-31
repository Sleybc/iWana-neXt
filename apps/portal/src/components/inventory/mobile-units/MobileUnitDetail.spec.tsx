import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, inventoryApi } from '@/lib/api-client';
import { managedUnit, readOnlyUnit } from './mobile-unit.fixture';
import { MobileUnitDetail } from './MobileUnitDetail';

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    inventoryApi: { mobileUnits: { get: jest.fn(), update: jest.fn(), close: jest.fn() } },
  };
});

const units = inventoryApi.mobileUnits as jest.Mocked<typeof inventoryApi.mobileUnits>;
const onDeliver = jest.fn();
const renderDetail = (props: { canManage: boolean; canDeliver: boolean }) =>
  render(
    <MobileUnitDetail
      unitId="unit-1"
      onBack={jest.fn()}
      onDeliver={onDeliver}
      onReceive={jest.fn()}
      {...props}
    />,
  );

describe('MobileUnitDetail', () => {
  beforeEach(() => jest.clearAllMocks());

  it('con solo lectura muestra contenido y vehículo, sin integrantes, entregas, historial ni acciones', async () => {
    units.get.mockResolvedValue(readOnlyUnit);
    renderDetail({ canManage: false, canDeliver: false });

    expect(await screen.findByRole('heading', { name: 'Unidad 01' })).toHaveFocus();
    expect(screen.getByText('EJ-ONT-0141')).toBeInTheDocument();
    expect(screen.getByText('AAA-11A')).toBeInTheDocument();
    for (const hidden of ['Integrantes', 'Entregas', 'Historial de integrantes']) {
      expect(screen.queryByRole('heading', { name: hidden })).not.toBeInTheDocument();
    }
    for (const action of ['Entregar material', 'Editar', 'Cerrar unidad']) {
      expect(screen.queryByRole('button', { name: action })).not.toBeInTheDocument();
    }
  });

  it('con gestión muestra quién falta por confirmar y deja entregar', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue(managedUnit);
    renderDetail({ canManage: true, canDeliver: true });

    expect(await screen.findByText(/Falta que confirme Persona Responsable/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Integrantes' })).toBeInTheDocument();
    expect(screen.getByText('MOV-0001')).toBeInTheDocument();
    expect(screen.getByText('Fuera temporalmente')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Entregar material' }));
    expect(onDeliver).toHaveBeenCalledWith('unit-1');
  });

  it('muestra el mensaje de la API cuando no se puede cerrar', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue(managedUnit);
    units.close.mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'La unidad todavía tiene equipos.'),
    );
    renderDetail({ canManage: true, canDeliver: false });

    await user.click(await screen.findByRole('button', { name: 'Cerrar unidad' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Cerrar unidad' }).at(-1)!);

    expect(await screen.findByText('La unidad todavía tiene equipos.')).toBeInTheDocument();
  });

  it('solo envía lo que cambió al editar', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue(managedUnit);
    units.update.mockResolvedValue(managedUnit);
    renderDetail({ canManage: true, canDeliver: false });

    await user.click(await screen.findByRole('button', { name: 'Editar' }));
    const name = screen.getByRole('textbox', { name: /Nombre/ });
    await user.clear(name);
    await user.type(name, 'Unidad norte');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    expect(units.update).toHaveBeenCalledWith('unit-1', { name: 'Unidad norte' });
    expect(await screen.findByText('Cambios guardados.')).toBeInTheDocument();
  });

  it('ante un fallo ofrece reintentar', async () => {
    units.get.mockRejectedValueOnce(new Error('red')).mockResolvedValue(readOnlyUnit);
    const user = userEvent.setup();
    renderDetail({ canManage: false, canDeliver: false });

    await user.click(await screen.findByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByRole('heading', { name: 'Unidad 01' })).toBeInTheDocument();
  });
});
