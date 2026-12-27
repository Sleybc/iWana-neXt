import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CompanyProfileForm } from './CompanyProfileForm';
import type { TenantSelf } from '@/lib/api-client';

const updateMeProfileMock = jest.fn();
const getProfileMock = jest.fn();
import * as settingsCache from './settings-cache';

jest.mock('@/lib/api-client', () => ({
  tenantSelfApi: {
    getProfile: () => getProfileMock(),
    updateMeProfile: (...args: unknown[]) => updateMeProfileMock(...args),
  },
}));

function buildProfile(): TenantSelf {
  return {
    id: 'tenant-1',
    name: 'ISP Demo',
    slug: 'isp-demo',
    status: 'ACTIVE' as const,
    contactEmail: 'admin@isp-demo.com',
    legalName: 'ISP Demo S.A.S.',
    nit: '900123456',
    nitDv: '1',
    city: 'Bogotá',
    department: 'Cundinamarca',
    countryCode: 'CO',
    phone: '+573001112233',
    website: 'https://empresa.co',
    createdAt: '2026-05-21T00:00:00.000Z',
    logoLightUrl: null,
    logoLightAssetId: null,
    logoDarkUrl: null,
    logoDarkAssetId: null,
    sealLightUrl: null,
    sealLightAssetId: null,
    sealDarkUrl: null,
    sealDarkAssetId: null,
    faviconLightUrl: null,
    faviconLightAssetId: null,
    faviconDarkUrl: null,
    faviconDarkAssetId: null,
    loginBackgroundLightUrl: null,
    loginBackgroundLightAssetId: null,
    loginBackgroundDarkUrl: null,
    loginBackgroundDarkAssetId: null,
    showTenantName: true,
    brandingProductName: null,
    brandingSurfaceName: null,
    brandingMetadataTitle: null,
    brandingMetadataDescription: null,
  };
}

describe('CompanyProfileForm', () => {
  beforeEach(() => {
    updateMeProfileMock.mockReset();
  });

  it('should render normalized enterprise copy in editable mode', () => {
    render(<CompanyProfileForm profile={buildProfile()} canEdit={true} onUpdated={jest.fn()} />);

    expect(screen.getByText('Perfil empresarial')).toBeInTheDocument();
    expect(screen.getByText('Datos legales y de contacto de la empresa.')).toBeInTheDocument();
    expect(screen.getByText('Perfil y contacto')).toBeInTheDocument();
    expect(screen.getByText('Identificación y ubicación')).toBeInTheDocument();
    expect(screen.getByText('No hay cambios por guardar')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar perfil empresarial' })).toBeInTheDocument();
    expect(screen.getByLabelText('Dígito de verificación (DV)')).toBeInTheDocument();
    expect(screen.getByLabelText('País de registro')).toBeInTheDocument();
  });

  it('should render read-only guidance without save action', () => {
    render(<CompanyProfileForm profile={buildProfile()} canEdit={false} onUpdated={jest.fn()} />);

    expect(screen.getByText('Tu acceso a esta sección es de solo lectura.')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Guardar perfil empresarial' }),
    ).not.toBeInTheDocument();
  });

  it('evita recortes en móvil y da espacio al dígito de verificación en desktop', () => {
    render(<CompanyProfileForm profile={buildProfile()} canEdit={true} onUpdated={jest.fn()} />);

    const verificationDigit = screen.getByLabelText('Dígito de verificación (DV)');
    const identityGrid = screen.getByLabelText('NIT').closest('div.grid');
    const verificationDigitColumn = verificationDigit.closest('div[class*="xl:col-span"]');
    const saveButton = screen.getByRole('button', { name: 'Guardar perfil empresarial' });
    const footer = saveButton.parentElement;
    expect(saveButton).toHaveAccessibleDescription('No hay cambios por guardar');
    expect(
      screen.queryByText('Solo se guardan los campos que puedes editar en esta sección.'),
    ).not.toBeInTheDocument();
    const card = saveButton.closest('.rounded-2xl');

    expect(identityGrid).toHaveClass('xl:grid-cols-6');
    expect(verificationDigitColumn).toHaveClass('xl:col-span-2');
    expect(footer).toHaveClass('flex-col', 'sm:flex-row');
    expect(saveButton).toHaveClass('w-full', 'sm:w-auto');
    expect(card).toHaveClass('min-w-0', 'w-full');
  });

  it('submits editable profile fields and shows a success notice', async () => {
    const invalidate = jest.spyOn(settingsCache, 'invalidateSettingsSource').mockClear();
    const onUpdated = jest.fn();
    const updated = { ...buildProfile(), contactEmail: 'ops@isp-demo.com' };
    updateMeProfileMock.mockResolvedValue(updated);

    render(<CompanyProfileForm profile={buildProfile()} canEdit={true} onUpdated={onUpdated} />);

    fireEvent.change(screen.getByLabelText('Correo de contacto'), {
      target: { value: 'ops@isp-demo.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar perfil empresarial' }));

    await waitFor(() => {
      expect(updateMeProfileMock).toHaveBeenCalledWith(
        expect.objectContaining({ contactEmail: 'ops@isp-demo.com' }),
      );
    });
    expect(onUpdated).toHaveBeenCalledWith(updated);
    expect(
      await screen.findByText('Perfil empresarial actualizado correctamente.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith('profile'));
  });

  it('shows a controlled error when the profile save fails', async () => {
    updateMeProfileMock.mockRejectedValue(new Error('sql schema tenant_42'));

    render(<CompanyProfileForm profile={buildProfile()} canEdit={true} onUpdated={jest.fn()} />);

    fireEvent.change(screen.getByLabelText('Correo de contacto'), {
      target: { value: 'ops@isp-demo.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar perfil empresarial' }));

    expect(
      await screen.findByText('No fue posible guardar el perfil empresarial. Intenta de nuevo.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/sql schema|tenant_42/i)).not.toBeInTheDocument();
  });

  it('sends null for empty optional fields and uppercases the country code', async () => {
    const onUpdated = jest.fn();
    updateMeProfileMock.mockResolvedValue(buildProfile());

    render(
      <CompanyProfileForm
        profile={{
          ...buildProfile(),
          legalName: null,
          nit: null,
          nitDv: null,
          city: null,
          department: null,
          countryCode: null,
          phone: null,
          website: null,
        }}
        canEdit={true}
        onUpdated={onUpdated}
      />,
    );

    fireEvent.change(screen.getByLabelText('Correo de contacto'), {
      target: { value: 'ops@isp-demo.com' },
    });
    fireEvent.change(screen.getByLabelText('País de registro'), { target: { value: 'ec' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar perfil empresarial' }));

    await waitFor(() => {
      expect(updateMeProfileMock).toHaveBeenCalledWith(
        expect.objectContaining({
          contactEmail: 'ops@isp-demo.com',
          legalName: null,
          countryCode: 'EC',
          website: null,
        }),
      );
    });
  });

  it('blocks an invalid email without calling the API', async () => {
    render(<CompanyProfileForm profile={buildProfile()} canEdit={true} onUpdated={jest.fn()} />);

    fireEvent.change(screen.getByLabelText('Correo de contacto'), {
      target: { value: 'correo-invalido' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar perfil empresarial' }));

    expect(await screen.findByText('Ingresa un correo válido.')).toBeInTheDocument();
    expect(updateMeProfileMock).not.toHaveBeenCalled();
  });

  it('mantiene la región de estado montada en reposo (contrato FormStatus)', () => {
    render(<CompanyProfileForm profile={buildProfile()} canEdit={true} onUpdated={jest.fn()} />);

    const region = screen.getByRole('status');
    expect(region).toBeInTheDocument();
    expect(region).toHaveTextContent('');
  });
});

/** El 409 de edición simultánea tal como lo entrega `ApiError`. */
const sectionChanged = () =>
  Object.assign(new Error('conflicto'), { status: 409, code: 'SECTION_CHANGED' });

describe('CompanyProfileForm, edición simultánea', () => {
  const title = 'Otra persona cambió los datos de la empresa mientras los editabas';

  function Harness() {
    const [profile, setProfile] = useState(buildProfile);
    return <CompanyProfileForm profile={profile} canEdit onUpdated={setProfile} />;
  }

  it('envía lo cargado, conserva lo tocado, toma lo vigente y guarda con la base nueva', async () => {
    const latest = { ...buildProfile(), city: 'Cali', phone: '+573009998877' };
    updateMeProfileMock.mockReset();
    updateMeProfileMock
      .mockRejectedValueOnce(sectionChanged())
      .mockResolvedValueOnce({ ...latest, city: 'Medellín' });
    getProfileMock.mockResolvedValue(latest);
    render(<Harness />);
    const save = screen.getByRole('button', { name: 'Guardar perfil empresarial' });

    fireEvent.change(screen.getByLabelText('Ciudad'), { target: { value: 'Medellín' } });
    fireEvent.click(save);

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(updateMeProfileMock.mock.calls[0]?.[0].expected).toEqual({
      contactEmail: 'admin@isp-demo.com',
      legalName: 'ISP Demo S.A.S.',
      nit: '900123456',
      nitDv: '1',
      city: 'Bogotá',
      department: 'Cundinamarca',
      countryCode: 'CO',
      phone: '+573001112233',
      website: 'https://empresa.co',
    });
    expect(screen.getByLabelText('Ciudad')).toHaveValue('Medellín');
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription('Carga la versión actual antes de guardar.');
    expect(
      screen.queryByText('No fue posible guardar el perfil empresarial. Intenta de nuevo.'),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() => expect(screen.queryByText(title)).not.toBeInTheDocument());
    expect(screen.getByLabelText('Ciudad')).toHaveValue('Medellín');
    expect(screen.getByLabelText('Teléfono')).toHaveValue('+573009998877');
    expect(save).toBeEnabled();

    fireEvent.click(save);
    await waitFor(() => expect(updateMeProfileMock).toHaveBeenCalledTimes(2));
    expect(updateMeProfileMock.mock.calls[1]?.[0]).toMatchObject({
      city: 'Medellín',
      phone: '+573009998877',
      expected: { city: 'Cali', phone: '+573009998877' },
    });
  });

  it('deja el formulario sin cambios si lo vigente ya es lo que se escribió', async () => {
    updateMeProfileMock.mockReset();
    updateMeProfileMock.mockRejectedValueOnce(sectionChanged());
    getProfileMock.mockResolvedValue({ ...buildProfile(), city: 'Medellín' });
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Ciudad'), { target: { value: 'Medellín' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar perfil empresarial' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cargar la versión actual' }));

    await waitFor(() => expect(screen.queryByText(title)).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Guardar perfil empresarial' })).toBeDisabled();
    expect(screen.getByText('No hay cambios por guardar')).toBeInTheDocument();
  });
});
