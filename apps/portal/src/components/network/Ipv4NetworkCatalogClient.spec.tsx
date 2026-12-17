import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AccessPermissionKey } from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { ApiError, networkApi } from '@/lib/api-client';
import { emptyPageListMeta } from '@/lib/list-meta';
import { Ipv4NetworkCatalogClient } from './Ipv4NetworkCatalogClient';
import { useNetworkCatalogQuery } from './use-network-catalog-query';

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: jest.fn(),
}));
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('./use-network-catalog-query', () => ({ useNetworkCatalogQuery: jest.fn() }));

const emptyPage = { data: [], meta: emptyPageListMeta({ page: 1, total: 0, totalPages: 0 }, 20) };

describe('Ipv4NetworkCatalogClient', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    (usePermissions as jest.Mock).mockReturnValue({
      hasPermission: (key: AccessPermissionKey) =>
        key === AccessPermissionKey.NETWORK_CATALOG_READ ||
        key === AccessPermissionKey.NETWORK_CATALOG_MANAGE,
    });
    (useNetworkCatalogQuery as jest.Mock).mockReturnValue({
      filters: {},
      page: 1,
      pageSize: 20,
      searchDraft: '',
      hasActiveFilters: false,
      setPage: jest.fn(),
      setPageSize: jest.fn(),
      setSearchDraft: jest.fn(),
      setFilter: jest.fn(),
      clearFilters: jest.fn(),
    });
    jest.spyOn(networkApi, 'listRouters').mockResolvedValue(emptyPage);
  });

  it('al fallar la carga ofrece «Volver a cargar» (R5), nunca «Reintentar», y recarga', async () => {
    const list = jest
      .spyOn(networkApi, 'listIpv4Networks')
      .mockRejectedValueOnce(new ApiError(500, 'X', 'falló'))
      .mockResolvedValue(emptyPage);
    render(<Ipv4NetworkCatalogClient />);

    fireEvent.click(await screen.findByRole('button', { name: 'Volver a cargar' }));
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it('CA-RD-01: «Nueva red IPv4» es un enlace a la página y ya no hay «Registrar red»', async () => {
    jest.spyOn(networkApi, 'listIpv4Networks').mockResolvedValue(emptyPage);
    render(<Ipv4NetworkCatalogClient />);

    const links = await screen.findAllByRole('link', { name: 'Nueva red IPv4' });
    expect(links[0]).toHaveAttribute(
      'href',
      expect.stringContaining('/dashboard/network/ipv4-networks/new'),
    );
    expect(screen.queryByRole('button', { name: /Registrar red/ })).toBeNull();
  });

  it('CA-RD-14: sin network.catalog.manage no hay enlace «Nueva red IPv4» ni columna de acciones', async () => {
    (usePermissions as jest.Mock).mockReturnValue({
      hasPermission: (key: AccessPermissionKey) => key === AccessPermissionKey.NETWORK_CATALOG_READ,
    });
    jest.spyOn(networkApi, 'listIpv4Networks').mockResolvedValue(emptyPage);
    render(<Ipv4NetworkCatalogClient />);

    await screen.findByText('Todavía no hay redes IPv4 registradas.');
    expect(screen.queryByRole('link', { name: 'Nueva red IPv4' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Acciones' })).toBeNull();
  });
});
