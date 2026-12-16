import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { tenantApi } from '@/lib/api-client';
import { TenantSettingsForm } from './TenantSettingsForm';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('./TenantBrandingForm', () => ({ TenantBrandingForm: () => null }));
jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {},
  tenantApi: {
    getSettings: jest.fn(),
    getOne: jest.fn(),
    updateSettings: jest.fn(),
  },
}));

const api = tenantApi as unknown as {
  getSettings: jest.Mock;
  getOne: jest.Mock;
  updateSettings: jest.Mock;
};

function settings(timezone: string) {
  return {
    timezone,
    currency: 'COP',
    language: 'es-CO',
    country: 'CO',
    maxSubscribers: null,
    features: { billing: false, mfa_required_all: false },
  };
}

describe('TenantSettingsForm — zona horaria guardada', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.getOne.mockResolvedValue({
      id: 'tenant-1',
      name: 'ISP Demo',
      contactEmail: 'demo@example.test',
      status: 'ACTIVE',
    });
    api.updateSettings.mockResolvedValue(settings('Asia/Tokyo'));
  });

  it('una zona fuera de las cinco del catálogo se muestra y se conserva al guardar', async () => {
    api.getSettings.mockResolvedValue(settings('Asia/Tokyo'));
    const user = userEvent.setup();

    render(<TenantSettingsForm tenantId="tenant-1" />);

    // El selector la muestra con su identificador, no la reemplaza por otra del catálogo.
    expect(await screen.findByRole('combobox', { name: 'Zona horaria' })).toHaveTextContent(
      'Asia/Tokyo',
    );

    await user.click(screen.getByRole('button', { name: 'Guardar configuración' }));

    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledTimes(1));
    expect(api.updateSettings.mock.calls[0][1]).toMatchObject({ timezone: 'Asia/Tokyo' });
  });

  it('una zona del catálogo se muestra con su nombre y se conserva al guardar', async () => {
    api.getSettings.mockResolvedValue(settings('America/Lima'));
    const user = userEvent.setup();

    render(<TenantSettingsForm tenantId="tenant-1" />);

    expect(await screen.findByRole('combobox', { name: 'Zona horaria' })).toHaveTextContent(
      'Perú (Lima)',
    );
    await user.click(screen.getByRole('button', { name: 'Guardar configuración' }));

    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledTimes(1));
    expect(api.updateSettings.mock.calls[0][1]).toMatchObject({ timezone: 'America/Lima' });
  });
});
