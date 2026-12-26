import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StockIssueStatus, StockIssueType, StockLocationType } from '@iwana/shared';
import { inventoryApi } from '@/lib/api-client';
import { StockIssueComposer } from './StockIssueComposer';

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    inventoryApi: {
      ...actual.inventoryApi,
      listLocations: jest.fn(),
      searchLocationsForPicker: jest.fn(),
      listPickableItems: jest.fn(),
    },
  };
});

const location = (id: string, name: string, type: StockLocationType) => ({
  id,
  code: id.toUpperCase(),
  name,
  type,
});
const locations = [
  location('loc-main', 'Bodega principal', StockLocationType.MAIN_WAREHOUSE),
  location('loc-tec', 'Bodega del técnico', StockLocationType.MOBILE_TECHNICIAN),
  location('loc-office', 'Bodega de oficina', StockLocationType.OFFICE_STOCK),
  location('loc-client', 'Bodega del cliente', StockLocationType.CUSTOMER_SITE),
];

const options = () => screen.queryAllByRole('option').map((option) => option.textContent);

describe('StockIssueComposer · solo ofrece ubicaciones que la API acepta (B13)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (inventoryApi.listLocations as jest.Mock).mockResolvedValue({
      data: locations,
      meta: { nextCursor: null, total: locations.length },
    });
    (inventoryApi.searchLocationsForPicker as jest.Mock).mockResolvedValue({
      data: locations.map((entry) => ({ id: entry.id, label: entry.name, sublabel: entry.code })),
      total: locations.length,
    });
    (inventoryApi.listPickableItems as jest.Mock).mockResolvedValue({ data: [], total: 0 });
  });

  it.each([
    ['Origen', 'Bodega principal'],
    ['Destino', 'Bodega del técnico'],
  ])('%s ofrece solo su tipo de ubicación', async (field, allowed) => {
    const user = userEvent.setup();
    render(<StockIssueComposer onSubmit={jest.fn()} />);

    await user.type(screen.getByRole('combobox', { name: field }), 'bod');
    await screen.findByRole('option', { name: new RegExp(allowed) });

    expect(options()).toHaveLength(1);
  });
});

describe('StockIssueComposer · al editar muestra las ubicaciones guardadas', () => {
  it('Origen y Destino llegan escritos, no solo con su valor interno', async () => {
    (inventoryApi.listPickableItems as jest.Mock).mockResolvedValue({ data: [], total: 0 });

    render(
      <StockIssueComposer
        mode="edit"
        onSubmit={jest.fn()}
        onUpdate={jest.fn()}
        editIssue={
          {
            id: 'issue-1',
            type: StockIssueType.TECHNICIAN_CUSTODY,
            status: StockIssueStatus.REQUESTED,
            sourceLocationId: 'loc-main',
            sourceLocationName: 'Bodega principal',
            destinationLocationId: 'loc-tec',
            destinationLocationName: 'Bodega del técnico',
            lines: [],
          } as never
        }
      />,
    );

    expect(await screen.findByRole('combobox', { name: 'Origen' })).toHaveValue('Bodega principal');
    expect(screen.getByRole('combobox', { name: 'Destino' })).toHaveValue('Bodega del técnico');
  });
});
