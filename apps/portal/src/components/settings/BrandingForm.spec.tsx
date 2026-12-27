import React from 'react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { BrandingForm } from './BrandingForm';
import { tenantSelfApi, type TenantSelf } from '@/lib/api-client';
import { validateBrandingFileForUpload } from '@/lib/branding-validation';
import { tryToLeave } from './leave-guard.testing';
import * as settingsCache from './settings-cache';

jest.mock('@/lib/api-client', () => ({
  tenantSelfApi: {
    updateBranding: jest.fn(),
    uploadBrandingAsset: jest.fn(),
    getProfile: jest.fn(),
  },
}));

jest.mock('@/components/layout/TenantSeal', () => ({
  TenantSeal: ({ name }: { name: string }) => <div data-testid="tenant-seal">{name}</div>,
}));

jest.mock('@/lib/branding-validation', () => ({
  BRANDING_SLOT_RULES: {
    logo: {
      allowedMimes: ['image/png', 'image/jpeg', 'image/webp'],
      helpText: 'regla logo',
    },
    seal: {
      allowedMimes: ['image/png', 'image/jpeg', 'image/webp'],
      helpText: 'regla seal',
    },
    favicon: {
      allowedMimes: ['image/png', 'image/x-icon', 'image/vnd.microsoft.icon'],
      helpText: 'regla favicon',
    },
    login_background: {
      allowedMimes: ['image/png', 'image/jpeg', 'image/webp'],
      helpText: 'regla login_background',
    },
  },
  validateBrandingFileForUpload: jest.fn(async () => null),
}));

const tenantSelfApiMock = tenantSelfApi as unknown as {
  updateBranding: jest.Mock;
  uploadBrandingAsset: jest.Mock;
  getProfile: jest.Mock;
};

const validateBrandingFileForUploadMock = validateBrandingFileForUpload as jest.Mock;

function buildProfile(overrides: Partial<TenantSelf> = {}): TenantSelf {
  return {
    id: 'tenant-1',
    name: 'ISP Demo',
    slug: 'isp-demo',
    status: 'ACTIVE',
    contactEmail: 'ops@demo.co',
    legalName: null,
    nit: null,
    nitDv: null,
    city: null,
    department: null,
    countryCode: 'CO',
    phone: null,
    website: null,
    createdAt: '2026-04-30T00:00:00.000Z',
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
    ...overrides,
  };
}

async function expandIdentityAccordion(): Promise<void> {
  const identityToggle = screen.getByRole('button', { name: /Nombres e identidad/i });

  if (identityToggle.getAttribute('aria-expanded') === 'false') {
    fireEvent.click(identityToggle);
  }

  await waitFor(() => {
    expect(screen.getByLabelText('Nombre comercial')).toBeVisible();
  });
}

describe('BrandingForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    validateBrandingFileForUploadMock.mockResolvedValue(null);
  });

  it('mantiene el CTA de guardado en un tono AA al pasar el cursor en dark', () => {
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    // El tono AA del CTA en oscuro ya lo da la variante `primary` del DS (500 en reposo, 600 al
    // pasar el cursor); el override local `dark:hover:bg-iwana-primary-500` se retiró (§4.3).
    expect(screen.getByRole('button', { name: 'Guardar marca' })).toHaveClass(
      'dark:bg-iwana-primary-500',
      'dark:hover:bg-iwana-primary-600',
    );
  });

  it('envia payload incremental de URL externa al guardar branding', async () => {
    const invalidate = jest.spyOn(settingsCache, 'invalidateSettingsSource').mockClear();
    const updatedProfile = buildProfile({
      sealLightUrl: 'https://cdn.demo.co/branding/seal-light.svg',
      sealLightAssetId: null,
    });
    tenantSelfApiMock.updateBranding.mockResolvedValue(updatedProfile);

    const onUpdated = jest.fn();
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={onUpdated} />);

    fireEvent.change(screen.getByLabelText('URL HTTPS para sello compacto · variante clara'), {
      target: { value: 'https://cdn.demo.co/branding/seal-light.svg' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar marca' }));

    await waitFor(() => {
      expect(tenantSelfApiMock.updateBranding).toHaveBeenCalledWith({
        sealLightUrl: 'https://cdn.demo.co/branding/seal-light.svg',
        sealLightAssetId: null,
      });
    });

    expect(onUpdated).toHaveBeenCalledWith(updatedProfile);
    expect(screen.getAllByText('La marca se actualizó correctamente.').length).toBeGreaterThan(0);
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith('profile'));
  });

  it('sube activo del slot y refresca perfil para aplicar la asignacion', async () => {
    tenantSelfApiMock.uploadBrandingAsset.mockResolvedValue({ id: 'asset-1' });

    const updatedProfile = buildProfile({
      sealLightUrl: 'https://cdn.demo.co/branding/seal-light-uploaded.svg',
      sealLightAssetId: 'asset-1',
    });
    tenantSelfApiMock.getProfile.mockResolvedValue(updatedProfile);

    const onUpdated = jest.fn();
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={onUpdated} />);

    const fileInput = document.getElementById('seal-light-file') as HTMLInputElement;
    const file = new File(['svg-content'], 'seal-light.svg', { type: 'image/svg+xml' });

    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(tenantSelfApiMock.uploadBrandingAsset).toHaveBeenCalledWith({
        usage: 'seal',
        themeVariant: 'light',
        file,
      });
    });

    await waitFor(() => {
      expect(tenantSelfApiMock.getProfile).toHaveBeenCalledTimes(1);
    });

    expect(onUpdated).toHaveBeenCalledWith(updatedProfile);
    expect(
      screen.getAllByText('El activo se subió y asignó correctamente.').length,
    ).toBeGreaterThan(0);
  });

  it('bloquea upload cuando la validación del slot falla', async () => {
    validateBrandingFileForUploadMock.mockResolvedValueOnce(
      'La imagen debe ser al menos de 1280x720 px.',
    );

    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    const fileInput = document.getElementById('seal-light-file') as HTMLInputElement;
    const file = new File(['invalid-content'], 'seal-light.svg', { type: 'image/svg+xml' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(validateBrandingFileForUploadMock).toHaveBeenCalledWith(file, 'seal');
    });

    expect(tenantSelfApiMock.uploadBrandingAsset).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getAllByText((text) => text.includes('1280x720')).length).toBeGreaterThan(0);
    });
  });

  it('envia metadata de nombres e identidad en payload incremental', async () => {
    const updatedProfile = buildProfile({
      brandingProductName: 'ISP Demo Pro',
      brandingSurfaceName: 'Portal empresarial',
      brandingMetadataTitle: 'ISP Demo Pro — Portal empresarial',
      brandingMetadataDescription:
        'Portal empresarial para la operación de ISP Demo Pro en iWana neXt.',
    });
    tenantSelfApiMock.updateBranding.mockResolvedValue(updatedProfile);

    const onUpdated = jest.fn();
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={onUpdated} />);

    await expandIdentityAccordion();

    fireEvent.change(screen.getByLabelText('Nombre comercial'), {
      target: { value: 'ISP Demo Pro' },
    });
    fireEvent.change(screen.getByLabelText('Nombre del portal'), {
      target: { value: 'Portal empresarial' },
    });
    fireEvent.change(screen.getByLabelText('Título en navegador'), {
      target: { value: 'ISP Demo Pro — Portal empresarial' },
    });
    fireEvent.change(screen.getByLabelText('Descripción pública'), {
      target: { value: 'Portal empresarial para la operación de ISP Demo Pro en iWana neXt.' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar marca' }));

    await waitFor(() => {
      expect(tenantSelfApiMock.updateBranding).toHaveBeenCalledWith({
        brandingProductName: 'ISP Demo Pro',
        brandingSurfaceName: 'Portal empresarial',
        brandingMetadataTitle: 'ISP Demo Pro — Portal empresarial',
        brandingMetadataDescription:
          'Portal empresarial para la operación de ISP Demo Pro en iWana neXt.',
      });
    });

    expect(onUpdated).toHaveBeenCalledWith(updatedProfile);
  });

  it('organiza los activos visuales en una grilla responsive 1/2/4', () => {
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    expect(screen.getByTestId('branding-assets-grid')).toHaveClass(
      'grid',
      'grid-cols-1',
      '@xl/settings:grid-cols-2',
      '@5xl/settings:grid-cols-4',
    );
    expect(screen.getByText('Sello compacto')).toBeInTheDocument();
    expect(screen.getByText('Logo horizontal')).toBeInTheDocument();
    expect(screen.getByText('Favicon')).toBeInTheDocument();
    expect(screen.getByText('Fondo del inicio de sesión')).toBeInTheDocument();
  });

  it('usa la jerarquía cromática correcta en las acciones de la barra', () => {
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    const restoreButton = screen.getByRole('button', { name: 'Restaurar marca base' });
    const saveButton = screen.getByRole('button', { name: 'Guardar marca' });

    expect(saveButton).toHaveClass('bg-iwana-primary');
    // contrato 2026-12-08 §3.1 y P1 del plan estilo suave: secondary lleva borde `iwana-primary` al 25 %
    expect(restoreButton).toHaveClass('border-iwana-primary/25');
    expect(restoreButton).not.toHaveClass('text-red-600');
  });

  it('muestra nombres e identidad en un acordeón colapsado inicialmente', async () => {
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    const identityToggle = screen.getByRole('button', { name: /Nombres e identidad/i });

    expect(identityToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('Nombre comercial')).not.toBeInTheDocument();

    fireEvent.click(identityToggle);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Nombres e identidad/i })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      expect(screen.getByLabelText('Nombre comercial')).toBeVisible();
      expect(screen.getByLabelText('Nombre del portal')).toBeVisible();
      expect(screen.getByLabelText('Título en navegador')).toBeVisible();
      expect(screen.getByLabelText('Descripción pública')).toBeVisible();
    });
  });

  it('usa el título público efectivo en la vista previa de pestaña', () => {
    render(
      <BrandingForm
        profile={buildProfile({
          brandingMetadataTitle: 'ISP Demo Pro — Portal empresarial',
        })}
        canEdit
        onUpdated={jest.fn()}
      />,
    );

    expect(screen.getAllByText('ISP Demo Pro — Portal empresarial').length).toBeGreaterThan(0);
  });

  it('usa el nombre de producto efectivo en la vista previa de navegación', () => {
    render(
      <BrandingForm
        profile={buildProfile({
          brandingProductName: 'ISP Demo Pro',
        })}
        canEdit
        onUpdated={jest.fn()}
      />,
    );

    expect(screen.getAllByText('ISP Demo Pro').length).toBeGreaterThan(0);
  });

  it('normaliza el copy visible para evitar lenguaje interno', async () => {
    render(
      <BrandingForm
        profile={buildProfile({ faviconLightUrl: 'https://cdn.demo.co/favicon-light.png' })}
        canEdit
        onUpdated={jest.fn()}
      />,
    );

    await expandIdentityAccordion();

    expect(screen.getByText('Acceso público y superficies amplias.')).toBeInTheDocument();
    expect(screen.getByText('Fondo del acceso público.')).toBeInTheDocument();
    expect(screen.getByAltText('Favicon de la empresa')).toBeInTheDocument();
    expect(
      screen.getByText('Nombre visible de la empresa en el acceso público.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/tenant/i)).not.toBeInTheDocument();
  });

  it('restaura la marca base limpiando activos y metadatos empresariales', async () => {
    tenantSelfApiMock.updateBranding.mockResolvedValue(buildProfile());

    render(
      <BrandingForm
        profile={buildProfile({
          logoLightUrl: 'https://cdn.demo.co/logo-light.png',
          logoDarkUrl: 'https://cdn.demo.co/logo-dark.png',
          sealLightUrl: 'https://cdn.demo.co/seal-light.png',
          sealDarkUrl: 'https://cdn.demo.co/seal-dark.png',
          faviconLightUrl: 'https://cdn.demo.co/favicon-light.png',
          faviconDarkUrl: 'https://cdn.demo.co/favicon-dark.png',
          loginBackgroundLightUrl: 'https://cdn.demo.co/login-bg-light.png',
          loginBackgroundDarkUrl: 'https://cdn.demo.co/login-bg-dark.png',
          brandingProductName: 'ISP Demo Pro',
          brandingSurfaceName: 'Portal empresarial',
          brandingMetadataTitle: 'ISP Demo Pro — Portal empresarial',
          brandingMetadataDescription:
            'Portal empresarial para la operación de ISP Demo Pro en iWana neXt.',
        })}
        canEdit
        onUpdated={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Restaurar marca base' }));

    // ConfirmDialog (§3.16): confirmación destructiva = `alertdialog`.
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(tenantSelfApiMock.updateBranding).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Restaurar marca base' })[1] as HTMLElement,
    );

    await waitFor(() => {
      expect(tenantSelfApiMock.updateBranding).toHaveBeenCalledWith(
        expect.objectContaining({
          logoLightUrl: null,
          logoDarkUrl: null,
          sealLightUrl: null,
          sealDarkUrl: null,
          faviconLightUrl: null,
          faviconDarkUrl: null,
          loginBackgroundLightUrl: null,
          loginBackgroundDarkUrl: null,
          brandingProductName: null,
          brandingSurfaceName: null,
          brandingMetadataTitle: null,
          brandingMetadataDescription: null,
        }),
      );
    });
  });

  it('expone controles accesibles para subir archivos y usar URLs externas', () => {
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    expect(
      screen.getByLabelText('Subir archivo para Sello compacto, variante clara'),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText('URL HTTPS para sello compacto · variante clara'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Requisitos').length).toBe(4);
  });

  it('asocia el mensaje de error del campo de URL al input con aria-describedby', async () => {
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    const urlInput = screen.getByLabelText('URL HTTPS para sello compacto · variante clara');

    fireEvent.change(urlInput, { target: { value: 'ftp://sin-https.co/recurso.svg' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar marca' }));

    await waitFor(() => {
      expect(document.getElementById('sealLightUrl-error')).toHaveTextContent(
        'La URL debe usar HTTPS.',
      );
    });

    const alert = document.getElementById('sealLightUrl-error')!;
    const describedByIds = (urlInput.getAttribute('aria-describedby') ?? '').split(/\s+/);

    expect(describedByIds).toContain(alert.id);
    expect(document.getElementById(alert.id)).toBeInTheDocument();
  });

  it('resume lo que cambia y dice por qué no puede guardar sin cambios', () => {
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);
    const save = screen.getByRole('button', { name: 'Guardar marca' });
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save).toHaveAccessibleDescription('No hay cambios por guardar');

    const url = screen.getByLabelText('URL HTTPS para sello compacto · variante clara');
    fireEvent.change(url, { target: { value: 'https://cdn.demo.co/seal.svg' } });

    const summary = screen.getByRole('group', { name: 'Antes → Después' });
    expect(summary).toHaveTextContent('Sello compacto, variante clara:');
    expect(summary).toHaveTextContent('Sin definir');
    expect(summary).toHaveTextContent('https://cdn.demo.co/seal.svg');
    expect(summary).toHaveTextContent(
      'Se verá en el ingreso y en el portal. Facturas, documentos y correos no usan tu logo.',
    );
    expect(save).not.toHaveAttribute('aria-disabled');

    fireEvent.change(url, { target: { value: '' } });
    expect(screen.queryByRole('group', { name: 'Antes → Después' })).not.toBeInTheDocument();
  });

  it.each(['subir', 'eliminar'])(
    'al %s una imagen conserva los textos y casillas sin guardar',
    async (action) => {
      const profile = buildProfile({ sealLightUrl: 'https://cdn.demo.co/seal.svg' });
      const updated = buildProfile({ sealLightAssetId: 'asset-1' });
      tenantSelfApiMock.uploadBrandingAsset.mockResolvedValue({});
      tenantSelfApiMock.getProfile.mockResolvedValue(updated);
      tenantSelfApiMock.updateBranding.mockResolvedValue(updated);
      const onUpdated = jest.fn();
      const view = render(<BrandingForm profile={profile} canEdit onUpdated={onUpdated} />);
      await expandIdentityAccordion();

      fireEvent.change(screen.getByLabelText('Nombre comercial'), {
        target: { value: 'Red Norte' },
      });
      fireEvent.click(screen.getByRole('checkbox', { name: /Mostrar nombre comercial/ }));

      if (action === 'subir') {
        fireEvent.change(screen.getByLabelText('Subir archivo para Favicon, variante clara'), {
          target: { files: [new File(['x'], 'f.png', { type: 'image/png' })] },
        });
      } else {
        fireEvent.click(screen.getAllByRole('button', { name: 'Eliminar imagen' })[0]!);
      }
      await waitFor(() => expect(onUpdated).toHaveBeenCalled());
      view.rerender(<BrandingForm profile={updated} canEdit onUpdated={onUpdated} />);

      expect(screen.getByLabelText('Nombre comercial')).toHaveValue('Red Norte');
      expect(screen.getByRole('checkbox', { name: /Mostrar nombre comercial/ })).not.toBeChecked();
      // La base sí se actualiza: la URL que no se tocó no queda como cambio pendiente.
      expect(screen.getByRole('group', { name: 'Antes → Después' })).not.toHaveTextContent(
        'Sello compacto',
      );
    },
  );

  it('al subir en una casilla con URL sin guardar no la reenvía y conserva las demás', async () => {
    const updated = buildProfile({ sealLightAssetId: 'asset-1', sealLightUrl: '/assets/1' });
    tenantSelfApiMock.uploadBrandingAsset.mockResolvedValue({});
    tenantSelfApiMock.getProfile.mockResolvedValue(updated);
    tenantSelfApiMock.updateBranding.mockResolvedValue(updated);
    const onUpdated = jest.fn();
    const view = render(<BrandingForm profile={buildProfile()} canEdit onUpdated={onUpdated} />);
    const seal = () => screen.getByLabelText('URL HTTPS para sello compacto · variante clara');

    fireEvent.change(seal(), { target: { value: 'https://cdn.demo.co/viejo.svg' } });
    fireEvent.change(screen.getByLabelText('URL HTTPS para logo horizontal · variante clara'), {
      target: { value: 'https://cdn.demo.co/logo.svg' },
    });
    fireEvent.change(screen.getByLabelText('Subir archivo para Sello compacto, variante clara'), {
      target: { files: [new File(['x'], 's.png', { type: 'image/png' })] },
    });
    await waitFor(() => expect(onUpdated).toHaveBeenCalled());
    view.rerender(<BrandingForm profile={updated} canEdit onUpdated={onUpdated} />);

    expect(seal()).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar marca' }));

    await waitFor(() =>
      expect(tenantSelfApiMock.updateBranding).toHaveBeenCalledWith({
        logoLightUrl: 'https://cdn.demo.co/logo.svg',
        logoLightAssetId: null,
      }),
    );
  });

  it('mientras guarda no envía dos veces', async () => {
    tenantSelfApiMock.updateBranding.mockReturnValue(new Promise(() => undefined));
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /Mostrar nombre comercial/ }));
    const save = screen.getByRole('button', { name: 'Guardar marca' });

    fireEvent.click(save);
    await waitFor(() => expect(tenantSelfApiMock.updateBranding).toHaveBeenCalled());
    fireEvent.click(save);
    await act(async () => {
      fireEvent.submit(save.closest('form')!);
    });

    expect(tenantSelfApiMock.updateBranding).toHaveBeenCalledTimes(1);
  });

  it('sin cambios, Enter no envía', () => {
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    fireEvent.submit(screen.getByRole('button', { name: 'Guardar marca' }).closest('form')!);

    expect(tenantSelfApiMock.updateBranding).not.toHaveBeenCalled();
  });

  it('escribir solo espacios no cuenta como cambio ni activa la guarda', async () => {
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);
    await expandIdentityAccordion();

    fireEvent.change(screen.getByLabelText('Nombre comercial'), { target: { value: '   ' } });

    expect(screen.queryByRole('group', { name: 'Antes → Después' })).not.toBeInTheDocument();
    expect(tryToLeave()).not.toBeInTheDocument();
  });

  it('tras guardar, salir ya no pide confirmación', async () => {
    const updated = buildProfile({ showTenantName: false });
    tenantSelfApiMock.updateBranding.mockResolvedValue(updated);
    const onUpdated = jest.fn();
    const view = render(<BrandingForm profile={buildProfile()} canEdit onUpdated={onUpdated} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /Mostrar nombre comercial/ }));
    expect(tryToLeave()).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Seguir editando' }));

    fireEvent.click(screen.getByRole('button', { name: 'Guardar marca' }));
    await screen.findByText('La marca se actualizó correctamente.', { selector: 'span' });

    // Como la pantalla: el perfil guardado vuelve como base.
    view.rerender(<BrandingForm profile={updated} canEdit onUpdated={onUpdated} />);

    expect(tryToLeave()).not.toBeInTheDocument();
  });

  it('muestra la fuente activa y la precedencia una sola vez sin términos técnicos', () => {
    render(
      <BrandingForm
        profile={buildProfile({
          sealLightUrl: 'https://cdn.demo.co/seal-light.svg',
          sealLightAssetId: 'asset-1',
        })}
        canEdit
        onUpdated={jest.fn()}
      />,
    );

    // El archivo subido tiene prioridad sobre la URL: la fuente se lee del asset.
    expect(screen.getByText('Activo subido')).toBeInTheDocument();
    expect(
      screen.getAllByText('El archivo subido tiene prioridad. La URL se aplica al guardar.'),
    ).toHaveLength(1);
    expect(screen.queryByText(/URL externa/i)).not.toBeInTheDocument();
  });

  it('reserva dos líneas para los labels de URL y alinea los campos entre tarjetas', () => {
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    const label = screen.getByText('URL HTTPS para favicon · variante oscura');

    expect(label.parentElement?.className).toContain('[&>label]:min-h-10');
  });

  it('resuelve la fuente del slot como enlace externo sin exponer vocabulario técnico', () => {
    render(
      <BrandingForm
        profile={buildProfile({ sealLightUrl: 'https://cdn.demo.co/seal-light.svg' })}
        canEdit
        onUpdated={jest.fn()}
      />,
    );

    expect(screen.getByText('Enlace externo')).toBeInTheDocument();
    expect(screen.getAllByText('Sin configurar').length).toBe(7);
    expect(screen.queryByText(/URL externa/i)).not.toBeInTheDocument();
  });

  it('muestra el aviso de consulta sin edición cuando el perfil no puede editar', () => {
    render(<BrandingForm profile={buildProfile()} canEdit={false} onUpdated={jest.fn()} />);

    expect(screen.getByText('Solo puedes consultar esta configuración')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar marca' })).not.toBeInTheDocument();
  });

  it('muestra el estado de error de imagen distinto del estado vacío y se recupera al cambiar la URL', () => {
    const { rerender } = render(
      <BrandingForm
        profile={buildProfile({ sealLightUrl: 'https://cdn.demo.co/seal-light.svg' })}
        canEdit
        onUpdated={jest.fn()}
      />,
    );

    const sealImage = screen.getByAltText('Sello compacto Variante clara');

    // Un segundo error sobre la misma URL no produce re-render adicional (dedupe).
    fireEvent.error(sealImage);
    fireEvent.error(sealImage);

    expect(screen.getByText('La imagen no está disponible')).toBeInTheDocument();
    expect(
      screen.getByText('Revisa la URL de esta variante o sube un archivo nuevo.'),
    ).toBeInTheDocument();
    expect(screen.queryByAltText('Sello compacto Variante clara')).not.toBeInTheDocument();

    // Al cambiar la URL del slot, el error se reinicia y la imagen vuelve a intentarse.
    rerender(
      <BrandingForm
        profile={buildProfile({ sealLightUrl: 'https://cdn.demo.co/nueva-imagen.svg' })}
        canEdit
        onUpdated={jest.fn()}
      />,
    );

    expect(screen.queryByText('La imagen no está disponible')).not.toBeInTheDocument();
    expect(screen.getByAltText('Sello compacto Variante clara')).toBeInTheDocument();
  });

  it('muestra el estado de error de imagen en la vista previa de pestaña cuando el favicon falla', () => {
    render(
      <BrandingForm
        profile={buildProfile({ faviconLightUrl: 'https://cdn.demo.co/favicon-light.png' })}
        canEdit
        onUpdated={jest.fn()}
      />,
    );

    fireEvent.error(screen.getByAltText('Favicon de la empresa'));

    expect(screen.getByLabelText('La imagen no está disponible')).toBeInTheDocument();
    expect(screen.queryByAltText('Favicon de la empresa')).not.toBeInTheDocument();
  });

  it('elimina la imagen del slot y confirma con el mensaje aprobado', async () => {
    tenantSelfApiMock.updateBranding.mockResolvedValue(buildProfile());

    render(
      <BrandingForm
        profile={buildProfile({ sealLightUrl: 'https://cdn.demo.co/seal-light.svg' })}
        canEdit
        onUpdated={jest.fn()}
      />,
    );

    const deleteButton = screen.getAllByRole('button', {
      name: 'Eliminar imagen',
    })[0] as HTMLElement;
    // El color lo fija la variante `softDestructive` del DS, no una clase local (§4.3).
    expect(deleteButton).toHaveClass('text-error-700');
    expect(deleteButton).not.toHaveClass('text-red-600');

    fireEvent.click(deleteButton);

    await waitFor(() => {
      expect(tenantSelfApiMock.updateBranding).toHaveBeenCalledWith({
        sealLightUrl: null,
        sealLightAssetId: null,
      });
    });

    expect(screen.getAllByText('Se eliminó la imagen de variante clara.').length).toBeGreaterThan(
      0,
    );
  });

  it('mantiene el color del CTA de eliminación al habilitar un slot vacío', () => {
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    const deleteButton = screen.getAllByRole('button', {
      name: 'Eliminar imagen',
    })[0] as HTMLElement;
    expect(deleteButton).toBeDisabled();
    expect(deleteButton).toHaveClass('text-error-700', 'disabled:opacity-50');
    expect(deleteButton).not.toHaveClass('disabled:text-red-300');

    fireEvent.change(screen.getByLabelText('URL HTTPS para sello compacto · variante clara'), {
      target: { value: 'http://x' },
    });

    expect(deleteButton).toBeEnabled();
    expect(deleteButton).toHaveClass('text-error-700');
  });

  it('muestra el error del servidor cuando guardar la marca falla', async () => {
    tenantSelfApiMock.updateBranding.mockRejectedValue(new Error('Fallo de red'));

    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    fireEvent.change(screen.getByLabelText('URL HTTPS para sello compacto · variante clara'), {
      target: { value: 'https://cdn.demo.co/seal-light.svg' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar marca' }));

    await waitFor(() => {
      expect(
        screen.getAllByText('No fue posible guardar la marca. Intenta de nuevo.').length,
      ).toBeGreaterThan(0);
    });
  });

  it('envía la URL vacía como eliminación cuando el slot solo tenía una URL externa', async () => {
    tenantSelfApiMock.updateBranding.mockResolvedValue(buildProfile());

    render(
      <BrandingForm
        profile={buildProfile({ sealLightUrl: 'https://cdn.demo.co/seal-light.svg' })}
        canEdit
        onUpdated={jest.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('URL HTTPS para sello compacto · variante clara'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar marca' }));

    await waitFor(() => {
      expect(tenantSelfApiMock.updateBranding).toHaveBeenCalledWith({
        sealLightUrl: null,
        sealLightAssetId: null,
      });
    });
  });

  it('envía showTenantName como único cambio cuando solo se alterna el toggle', async () => {
    tenantSelfApiMock.updateBranding.mockResolvedValue(buildProfile({ showTenantName: false }));

    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    fireEvent.click(screen.getByRole('checkbox', { name: /Mostrar nombre comercial/ }));

    fireEvent.click(screen.getByRole('button', { name: 'Guardar marca' }));

    await waitFor(() => {
      expect(tenantSelfApiMock.updateBranding).toHaveBeenCalledWith({ showTenantName: false });
    });
  });

  it('no inicia subida cuando el selector de archivo no entrega archivo', () => {
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    const fileInput = document.getElementById('seal-light-file') as HTMLInputElement;

    fireEvent.change(fileInput, { target: { files: [] } });

    expect(validateBrandingFileForUploadMock).not.toHaveBeenCalled();
    expect(tenantSelfApiMock.uploadBrandingAsset).not.toHaveBeenCalled();
  });

  it('muestra el error cuando la subida del activo falla', async () => {
    tenantSelfApiMock.uploadBrandingAsset.mockRejectedValue(new Error('Fallo de subida'));

    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    const fileInput = document.getElementById('seal-light-file') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(['x'], 'seal.svg', { type: 'image/svg+xml' })] },
    });

    await waitFor(() => {
      expect(
        screen.getAllByText(
          'No fue posible subir el activo. Revisa los requisitos del archivo y vuelve a intentar.',
        ).length,
      ).toBeGreaterThan(0);
    });
  });

  it('muestra el error cuando la restauración de la marca base falla', async () => {
    tenantSelfApiMock.updateBranding.mockRejectedValue(new Error('Fallo de red'));

    render(
      <BrandingForm
        profile={buildProfile({ sealLightUrl: 'https://cdn.demo.co/seal-light.svg' })}
        canEdit
        onUpdated={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Restaurar marca base' }));
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Restaurar marca base' })[1] as HTMLElement,
    );

    await waitFor(() => {
      expect(screen.getAllByText('No fue posible restaurar la marca base.').length).toBeGreaterThan(
        0,
      );
    });
  });

  it('abre el selector de archivo con teclado desde el área de carga del slot', () => {
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);

    const fileInput = document.getElementById('seal-light-file') as HTMLInputElement;
    const clickSpy = jest.spyOn(fileInput, 'click').mockImplementation(() => undefined);
    const uploadLabel = document.querySelector('label[for="seal-light-file"]') as HTMLLabelElement;

    fireEvent.keyDown(uploadLabel, { key: 'Enter' });
    fireEvent.keyDown(uploadLabel, { key: ' ' });

    expect(clickSpy).toHaveBeenCalledTimes(2);
    expect(uploadLabel).toHaveAttribute('tabindex', '0');

    clickSpy.mockRestore();
  });

  it('con cambios sin guardar pide confirmación antes de salir', () => {
    render(<BrandingForm profile={buildProfile()} canEdit onUpdated={jest.fn()} />);
    expect(tryToLeave()).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('URL HTTPS para sello compacto · variante clara'), {
      target: { value: 'https://cdn.demo.co/branding/seal-light.svg' },
    });

    expect(tryToLeave()).toBeInTheDocument();
  });
});
