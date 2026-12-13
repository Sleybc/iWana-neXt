import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OrganizationSiteType } from '@iwana/shared';
import type { RouterDto, RouterSiteOptionDto } from '@iwana/shared';
import { emptyPageListMeta } from '@/lib/list-meta';
import { networkApi, tenantSelfApi } from '@/lib/api-client';
import { NetworkRouterDrawer } from './NetworkRouterDrawer';

const router: RouterDto = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Router de prueba',
  managementHost: '198.51.100.12',
  lanInterface: 'bridge-clientes',
  supportedControlMethods: ['SIMPLE_QUEUE_STATIC_IP'],
  organizationSiteId: '22222222-2222-4222-8222-222222222222',
  commercialNodeId: '33333333-3333-4333-8333-333333333333',
  status: 'ACTIVE',
  notes: 'Nota previa',
  networkCount: 0,
  version: 5,
  createdAt: '2026-10-26T12:00:00.000Z',
  updatedAt: '2026-10-26T12:00:00.000Z',
};

// El Select del DS es un combobox: se espera a que cargue sus opciones, se abre y se elige.
async function pickOption(label: string, option: string) {
  const combobox = await screen.findByRole('combobox', { name: label });
  await waitFor(() => expect(combobox).toBeEnabled());
  fireEvent.click(combobox);
  fireEvent.click(await screen.findByRole('option', { name: option }));
}

describe('NetworkRouterDrawer', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(networkApi, 'listRouterSiteOptions').mockResolvedValue({
      data: [],
      meta: emptyPageListMeta({ page: 1, total: 0, totalPages: 0 }, 100),
    });
    jest.spyOn(tenantSelfApi, 'getCoverage').mockResolvedValue({ nodes: [], zones: [] });
    jest.spyOn(networkApi, 'updateRouter').mockResolvedValue(router);
  });

  it('oculta la referencia LAN anterior y omite campos no modificados al guardar', async () => {
    render(
      <NetworkRouterDrawer
        open
        canManage
        router={router}
        onClose={jest.fn()}
        onSaved={async () => undefined}
      />,
    );

    expect(screen.queryByText('Referencia LAN anterior')).not.toBeInTheDocument();
    expect(screen.queryByText('bridge-clientes')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(networkApi.updateRouter).toHaveBeenCalled());

    expect(jest.mocked(networkApi.updateRouter).mock.calls[0]?.[1]).toEqual({
      version: router.version,
    });
    expect(jest.mocked(networkApi.updateRouter).mock.calls[0]?.[1]).not.toHaveProperty(
      'lanInterface',
    );
  });

  it('el velo no descarta el panel si se cambió un Select del DS, y sí lo cierra sin cambios', async () => {
    const onClose = jest.fn();
    render(
      <NetworkRouterDrawer
        open
        canManage
        router={router}
        onClose={onClose}
        onSaved={async () => undefined}
      />,
    );
    await screen.findByRole('combobox', { name: 'Sede física' });
    const veil = () => document.querySelector<HTMLElement>('[data-portal-veil]') as HTMLElement;

    // Sin cambios, el velo cierra: confirma que el gesto llega al panel.
    fireEvent.mouseDown(veil());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    onClose.mockClear();

    // Con un Select del DS tocado, el velo queda inerte (guarda de campos tocados).
    await pickOption('Sede física', 'Sin sede asociada');
    fireEvent.mouseDown(veil());
    expect(onClose).not.toHaveBeenCalled();
  });

  it('envía null al quitar explícitamente la sede física y el nodo comercial', async () => {
    render(
      <NetworkRouterDrawer
        open
        canManage
        router={router}
        onClose={jest.fn()}
        onSaved={async () => undefined}
      />,
    );

    await pickOption('Sede física', 'Sin sede asociada');
    await pickOption('Nodo comercial', 'Sin nodo comercial asociado');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(networkApi.updateRouter).toHaveBeenCalled());
    expect(jest.mocked(networkApi.updateRouter).mock.calls[0]?.[1]).toMatchObject({
      version: router.version,
      organizationSiteId: null,
      commercialNodeId: null,
    });
    expect(jest.mocked(networkApi.updateRouter).mock.calls[0]?.[1]).not.toHaveProperty('notes');
  });

  it('carga sedes con la ruta de opciones de red y permite avanzar a la página remota siguiente', async () => {
    const firstSite: RouterSiteOptionDto = {
      id: 'site-first',
      name: 'Centro de red',
      siteType: OrganizationSiteType.NOC,
      isActive: true,
    };
    const secondSite: RouterSiteOptionDto = {
      id: 'site-second',
      name: 'Base técnica',
      siteType: OrganizationSiteType.TECH_BASE,
      isActive: false,
    };
    jest
      .mocked(networkApi.listRouterSiteOptions)
      .mockResolvedValueOnce({
        data: [firstSite],
        meta: emptyPageListMeta({ page: 1, total: 101, totalPages: 2, hasMore: true }, 100),
      })
      .mockResolvedValueOnce({
        data: [secondSite],
        meta: emptyPageListMeta({ page: 2, total: 101, totalPages: 2, hasMore: false }, 100),
      });

    render(
      <NetworkRouterDrawer
        open
        canManage
        router={null}
        onClose={jest.fn()}
        onSaved={async () => undefined}
      />,
    );

    const siteSelect = await screen.findByRole('combobox', { name: 'Sede física' });
    await waitFor(() => expect(siteSelect).toBeEnabled());
    fireEvent.click(siteSelect);
    expect(await screen.findByRole('option', { name: /Centro de red/ })).toBeInTheDocument();
    expect(networkApi.listRouterSiteOptions).toHaveBeenNthCalledWith(1, {
      page: 1,
      limit: 100,
    });
    expect(screen.getByRole('option', { name: /Centro de red.*Activa/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cargar más sedes' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('option', { name: /Base técnica.*Inactiva/ }),
      ).not.toBeInTheDocument(),
    );
    expect(siteSelect).toHaveTextContent('Sin sede asociada');
    expect(networkApi.listRouterSiteOptions).toHaveBeenNthCalledWith(2, {
      page: 2,
      limit: 100,
    });
  });

  it('mantiene visible pero no seleccionable la sede inactiva ya asociada al editar', async () => {
    const currentInactiveSite: RouterSiteOptionDto = {
      id: router.organizationSiteId as string,
      name: 'Sede actual',
      siteType: OrganizationSiteType.NOC,
      isActive: false,
    };
    jest.mocked(networkApi.listRouterSiteOptions).mockResolvedValueOnce({
      data: [currentInactiveSite],
      meta: emptyPageListMeta({ page: 1, total: 1, totalPages: 1 }, 100),
    });

    render(
      <NetworkRouterDrawer
        open
        canManage
        router={router}
        onClose={jest.fn()}
        onSaved={async () => undefined}
      />,
    );

    const siteSelect = await screen.findByRole('combobox', { name: 'Sede física' });
    await waitFor(() => expect(siteSelect).toHaveTextContent(/Sede actual/));
    fireEvent.click(siteSelect);
    const currentOption = await screen.findByRole('option', { name: /Sede actual.*Inactiva/ });
    expect(currentOption).toBeDisabled();
  });

  it('no solicita opciones de sede a una persona sin permiso de gestión', async () => {
    render(
      <NetworkRouterDrawer
        open
        canManage={false}
        router={null}
        onClose={jest.fn()}
        onSaved={async () => undefined}
      />,
    );

    expect(await screen.findByLabelText('Sede física')).toBeDisabled();
    expect(networkApi.listRouterSiteOptions).not.toHaveBeenCalled();
  });

  it('marca el grupo de métodos inválido y conserva el error asociado al retirar la selección', async () => {
    render(
      <NetworkRouterDrawer
        open
        canManage
        router={null}
        onClose={jest.fn()}
        onSaved={async () => undefined}
      />,
    );
    fireEvent.change(await screen.findByLabelText('Nombre del router'), {
      target: { value: 'Router norte' },
    });
    fireEvent.change(screen.getByLabelText('Dirección de administración'), {
      target: { value: '192.0.2.5' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /Cola simple por IP fija/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar router' }));

    const methodsGroup = await screen.findByRole('group', {
      name: 'Métodos de control admitidos',
    });
    expect(methodsGroup).toHaveAttribute('aria-invalid', 'true');
    expect(methodsGroup).toHaveAttribute('aria-describedby');
    expect(screen.getByRole('checkbox', { name: /Cola simple por IP fija/i })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
  });
});
