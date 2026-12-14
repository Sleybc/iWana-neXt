import { render } from '@testing-library/react';
import type { CoverageNodeConfig, CoverageZoneConfig } from '@/lib/api-client';
import CoverageMap from './CoverageMap';

const mockPopups: unknown[] = [];

jest.mock('leaflet', () => {
  const layer = () => ({
    bindPopup: jest.fn((content: unknown) => mockPopups.push(content)),
    on: jest.fn(),
    addTo: jest.fn(),
  });
  return {
    icon: jest.fn(() => ({})),
    divIcon: jest.fn(() => ({})),
    map: jest.fn(() => ({
      on: jest.fn(),
      off: jest.fn(),
      remove: jest.fn(),
      invalidateSize: jest.fn(),
      fitBounds: jest.fn(),
    })),
    tileLayer: jest.fn(() => ({ addTo: jest.fn() })),
    layerGroup: jest.fn(() => {
      const group = { clearLayers: jest.fn(), remove: jest.fn(), getLayers: jest.fn(() => []) };
      return { ...group, addTo: jest.fn(() => group) };
    }),
    circle: jest.fn(layer),
    marker: jest.fn(layer),
    featureGroup: jest.fn(() => ({ getBounds: () => ({ isValid: () => false }) })),
  };
});

const PAYLOAD = '<img src=x onerror=alert(1)>';

// Monta el contenido como lo hace Leaflet: un string va a innerHTML, un nodo se adjunta.
function mountPopup(content: unknown): HTMLElement {
  const host = document.createElement('div');
  if (typeof content === 'string') {
    host.innerHTML = content;
  } else {
    host.appendChild(content as Node);
  }
  return host;
}

const node: CoverageNodeConfig = {
  id: 'n1',
  name: PAYLOAD,
  latitude: 4.6,
  longitude: -74.08,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const zone: CoverageZoneConfig = {
  id: 'z1',
  name: PAYLOAD,
  centerLatitude: 4.6,
  centerLongitude: -74.08,
  radiusKm: 1.5,
  isActive: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('CoverageMap popups', () => {
  beforeAll(() => {
    global.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });

  beforeEach(() => {
    mockPopups.length = 0;
  });

  it('muestra los nombres de zona y nodo como texto literal, sin crear elementos', () => {
    render(
      <CoverageMap
        nodes={[node]}
        zones={[zone]}
        readonly={false}
        onNodeClick={jest.fn()}
        onMapClick={jest.fn()}
      />,
    );

    expect(mockPopups).toHaveLength(2);
    const zonePopup = mountPopup(mockPopups[0]);
    const nodePopup = mountPopup(mockPopups[1]);

    for (const popup of [zonePopup, nodePopup]) {
      expect(popup.querySelector('img')).toBeNull();
      const heading = popup.querySelector('p.font-semibold');
      expect(heading?.textContent).toBe(PAYLOAD);
      expect(heading?.parentElement?.className).toBe('space-y-1 text-xs');
    }
    expect(zonePopup.textContent).toContain('Radio: 1.50 km');
    expect(nodePopup.textContent).toContain('Activo');
  });
});
