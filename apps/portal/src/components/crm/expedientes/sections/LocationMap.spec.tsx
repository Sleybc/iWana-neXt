import userEvent from '@testing-library/user-event';
import { act, render, screen, waitFor } from '@testing-library/react';
import { LocationMap } from './LocationMap';

const mockTileListeners: Record<string, () => void> = {};
const mockMap = { setView: jest.fn(), invalidateSize: jest.fn(), remove: jest.fn() };
const mockLeafletMap = jest.fn(() => mockMap);

jest.mock('leaflet', () => ({
  map: mockLeafletMap,
  tileLayer: jest.fn(() => ({
    on: (event: string, handler: () => void) => {
      mockTileListeners[event] = handler;
    },
    addTo: jest.fn(),
  })),
  circleMarker: jest.fn(() => ({ remove: jest.fn(), addTo: jest.fn() })),
}));

describe('LocationMap', () => {
  beforeEach(() => jest.clearAllMocks());

  it('muestra carga y un error recuperable cuando fallan las teselas', async () => {
    render(<LocationMap latitude={4.58143} longitude={-74.447581} />);

    await waitFor(() => expect(mockLeafletMap).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('region', { name: 'Mapa de la ubicación' })).toBeInTheDocument();
    expect(screen.getByText('Cargando el mapa…')).toBeInTheDocument();

    await act(async () => {
      mockTileListeners.tileerror?.();
    });
    expect(screen.getByRole('alert')).toHaveTextContent('No pudimos cargar el mapa');

    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    await waitFor(() => expect(mockLeafletMap).toHaveBeenCalledTimes(2));
  });
});
