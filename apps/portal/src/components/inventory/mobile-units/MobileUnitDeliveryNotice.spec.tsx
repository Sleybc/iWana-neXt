import { render, screen } from '@testing-library/react';
import { StockLocationStatus } from '@iwana/shared';
import { inventoryApi } from '@/lib/api-client';
import { managedUnit, readOnlyUnit } from './mobile-unit.fixture';
import { MobileUnitDeliveryNotice } from './MobileUnitDeliveryNotice';

jest.mock('@/lib/api-client', () => ({ inventoryApi: { mobileUnits: { get: jest.fn() } } }));

const get = inventoryApi.mobileUnits.get as jest.Mock;

describe('MobileUnitDeliveryNotice', () => {
  it('nombra a quienes confirman hoy y a quien lo hará al volver', async () => {
    get.mockResolvedValue(managedUnit);
    const onUnitName = jest.fn();
    render(<MobileUnitDeliveryNotice unitId="unit-1" onUnitName={onUnitName} />);

    expect(await screen.findByText('Persona Auxiliar')).toBeInTheDocument();
    expect(screen.getByText('Confirma al volver')).toBeInTheDocument();
    expect(screen.getByText(/hoy confirma 1 persona/)).toBeInTheDocument();
    expect(onUnitName).toHaveBeenCalledWith('Unidad 01');
  });

  it('sin integrantes en la respuesta no los insinúa', async () => {
    get.mockResolvedValue(readOnlyUnit);
    render(<MobileUnitDeliveryNotice unitId="unit-1" />);

    expect(await screen.findByText(/las personas de la unidad/)).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('avisa de unidad cerrada, responsable inactivo y relevo abierto', async () => {
    get.mockResolvedValue({
      ...readOnlyUnit,
      status: StockLocationStatus.INACTIVE,
      lead: { ...readOnlyUnit.lead!, active: false },
      handoverOpen: true,
    });
    render(<MobileUnitDeliveryNotice unitId="unit-1" />);

    expect(await screen.findByText(/está cerrada/)).toBeInTheDocument();
    expect(screen.getByText(/responsable de la unidad está inactiva/)).toBeInTheDocument();
    expect(screen.getByText(/relevo abierto/)).toBeInTheDocument();
  });
});
