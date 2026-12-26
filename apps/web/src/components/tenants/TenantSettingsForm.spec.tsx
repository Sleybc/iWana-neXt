import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

type User = ReturnType<typeof userEvent.setup>;

async function chooseCurrency(user: User) {
  await user.click(await screen.findByRole('combobox', { name: 'Moneda' }));
  await user.click(screen.getByRole('option', { name: 'USD — Dólar estadounidense' }));
}

async function save(user: User) {
  await user.click(screen.getByRole('button', { name: 'Guardar configuración' }));
}

const tenant = {
  id: 'tenant-1',
  name: 'ISP Demo',
  contactEmail: 'demo@example.test',
  status: 'ACTIVE',
};

describe('TenantSettingsForm — zona horaria guardada', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.getOne.mockResolvedValue(tenant);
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

    await chooseCurrency(user);
    await save(user);

    // Conservarla es no reenviarla: el cambio de moneda no lleva zona horaria.
    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledTimes(1));
    expect(api.updateSettings.mock.calls[0][1]).toEqual({ currency: 'USD' });
  });

  it('una zona del catálogo se muestra con su nombre y se conserva al guardar', async () => {
    api.getSettings.mockResolvedValue(settings('America/Lima'));
    const user = userEvent.setup();

    render(<TenantSettingsForm tenantId="tenant-1" />);

    expect(await screen.findByRole('combobox', { name: 'Zona horaria' })).toHaveTextContent(
      'Perú (Lima)',
    );
    await chooseCurrency(user);
    await save(user);

    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledTimes(1));
    expect(api.updateSettings.mock.calls[0][1]).toEqual({ currency: 'USD' });
  });
});

const MFA_LABEL = 'Requerir verificación en dos pasos a todos los usuarios';

describe('TenantSettingsForm — solo envía lo que cambió', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.getOne.mockResolvedValue(tenant);
    api.getSettings.mockResolvedValue(settings('America/Bogota'));
    api.updateSettings.mockResolvedValue(settings('America/Bogota'));
  });

  async function renderLoaded() {
    const user = userEvent.setup();
    render(<TenantSettingsForm tenantId="tenant-1" />);
    await screen.findByRole('button', { name: 'Guardar configuración' });
    return user;
  }

  it('cambiar la moneda no envía la política de verificación en dos pasos', async () => {
    const user = await renderLoaded();

    await chooseCurrency(user);
    await save(user);

    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledTimes(1));
    expect(api.updateSettings.mock.calls[0][1]).toEqual({ currency: 'USD' });
  });

  it('dentro de features envía solo la casilla que cambió', async () => {
    const user = await renderLoaded();

    await user.click(screen.getByRole('checkbox', { name: /Facturación habilitada/ }));
    await save(user);

    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledTimes(1));
    expect(api.updateSettings.mock.calls[0][1]).toEqual({ features: { billing: true } });
  });

  it('apagar la política a propósito sí se envía', async () => {
    const stored = settings('America/Bogota');
    api.getSettings.mockResolvedValue({
      ...stored,
      features: { billing: false, mfa_required_all: true },
    });
    const user = await renderLoaded();

    await user.click(screen.getByRole('checkbox', { name: new RegExp(MFA_LABEL) }));
    await save(user);

    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledTimes(1));
    expect(api.updateSettings.mock.calls[0][1]).toEqual({
      features: { mfa_required_all: false },
    });
  });

  it('borrar el máximo de suscriptores envía null', async () => {
    api.getSettings.mockResolvedValue({ ...settings('America/Bogota'), maxSubscribers: 100 });
    const user = await renderLoaded();

    await user.clear(screen.getByRole('spinbutton', { name: 'Máximo suscriptores' }));
    await save(user);

    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledTimes(1));
    expect(api.updateSettings.mock.calls[0][1]).toEqual({ maxSubscribers: null });
  });

  it('sin cambios no envía ninguna petición y lo informa', async () => {
    const user = await renderLoaded();

    await save(user);

    expect(await screen.findByText('No hay cambios por guardar.')).toBeInTheDocument();
    expect(api.updateSettings).not.toHaveBeenCalled();
  });

  it('tras guardar toma la respuesta como base y no reenvía lo ya guardado', async () => {
    // La respuesta trae la política que otra persona activó mientras tanto.
    api.updateSettings.mockResolvedValue({
      ...settings('America/Bogota'),
      currency: 'USD',
      features: { billing: false, mfa_required_all: true },
    });
    const user = await renderLoaded();

    await chooseCurrency(user);
    await save(user);
    expect(await screen.findByText('Configuración operativa actualizada.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: new RegExp(MFA_LABEL) })).toBeChecked();

    await save(user);

    expect(await screen.findByText('No hay cambios por guardar.')).toBeInTheDocument();
    expect(api.updateSettings).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['la configuración', api.getSettings],
    ['la empresa', api.getOne],
  ])('si falla la carga de %s no deja guardar y permite reintentar', async (_, request) => {
    request.mockRejectedValueOnce(new Error('fallo de red'));
    const user = userEvent.setup();

    render(<TenantSettingsForm tenantId="tenant-1" />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No fue posible cargar los datos de la empresa.',
    );
    expect(screen.queryByRole('button', { name: 'Guardar configuración' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(
      await screen.findByRole('button', { name: 'Guardar configuración' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('TenantSettingsForm — todo campo validado muestra su error', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.getOne.mockResolvedValue(tenant);
    api.getSettings.mockResolvedValue(settings('America/Bogota'));
  });

  it.each([
    [/^Nombre comercial/, ' ', 'x'.repeat(256), 'Máximo 255 caracteres'],
    [/^Correo de contacto/, '', 'no-es-correo', 'Correo inválido'],
    [/^Razón social/, '', 'x'.repeat(301), 'Máximo 300 caracteres'],
    [/^NIT$/, '', 'abc', 'NIT debe contener solo dígitos (máx. 10)'],
    [/^Dirección completa/, '', 'x'.repeat(501), 'Máximo 500 caracteres'],
    [/^Coordenadas GPS/, '', 'x'.repeat(51), 'Máximo 50 caracteres'],
    [/^Ciudad/, '', 'x'.repeat(101), 'Máximo 100 caracteres'],
    [/^Departamento/, '', 'x'.repeat(101), 'Máximo 100 caracteres'],
    [/^ISO/, '', 'C1', 'Solo letras mayúsculas'],
    [/^Postal/, '', 'x'.repeat(11), 'Máximo 10 caracteres'],
    [/^Teléfono principal/, '', 'x'.repeat(51), 'Máximo 50 caracteres'],
    [/^Sitio web/, '', 'no-es-url', 'URL inválida (incluye https://)'],
    [/^Código CIIU/, '', 'abc', 'Código CIIU debe tener entre 4 y 6 dígitos'],
  ])('%s: mensaje junto al campo y foco en él', async (label, _unused, value, message) => {
    const user = userEvent.setup();
    render(<TenantSettingsForm tenantId="tenant-1" />);
    await user.click(await screen.findByRole('tab', { name: 'Datos de empresa' }));

    const field = screen.getByRole('textbox', { name: label });
    // `maxLength` del input no debe tapar la regla: el valor entra como lo pondría el autocompletado.
    fireEvent.change(field, { target: { value } });
    await user.click(screen.getByRole('button', { name: 'Guardar datos de empresa' }));

    await waitFor(() => expect(field).toHaveAccessibleDescription(message));
    expect(field).toHaveFocus();
  });
});
