// CA-RD-02: la URL anterior del alta redirige a la página nueva y el listado normal no.
import { redirect } from 'next/navigation';
import Ipv4NetworksPage from './page';

jest.mock('next/navigation', () => ({
  redirect: jest.fn((target: string) => {
    throw new Error(`NEXT_REDIRECT ${target}`);
  }),
}));

jest.mock('@/components/network/Ipv4NetworkCatalogClient', () => ({
  Ipv4NetworkCatalogClient: () => null,
}));

describe('ipv4-networks/page', () => {
  beforeEach(() => jest.mocked(redirect).mockClear());

  it('redirige ?networks.create=1&networks.routerId=… a la página nueva con el router', async () => {
    await expect(
      Ipv4NetworksPage({
        searchParams: Promise.resolve({ 'networks.create': '1', 'networks.routerId': 'router-1' }),
      }),
    ).rejects.toThrow('NEXT_REDIRECT /dashboard/network/ipv4-networks/new?routerId=router-1');
  });

  it('sin router redirige a la página nueva sin parámetros', async () => {
    await expect(
      Ipv4NetworksPage({ searchParams: Promise.resolve({ 'networks.create': '1' }) }),
    ).rejects.toThrow('NEXT_REDIRECT /dashboard/network/ipv4-networks/new');
  });

  it('con filtros normales no redirige', async () => {
    await Ipv4NetworksPage({ searchParams: Promise.resolve({ 'networks.routerId': 'router-1' }) });
    expect(redirect).not.toHaveBeenCalled();
  });
});
