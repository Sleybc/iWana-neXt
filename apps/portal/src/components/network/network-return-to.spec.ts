import {
  NETWORK_PATHS,
  buildNewIpv4NetworkHref,
  resolveNetworkReturnTo,
} from './network-return-to';

const ALLOWED = [NETWORK_PATHS.routers, NETWORK_PATHS.networks];

describe('resolveNetworkReturnTo (R8)', () => {
  it.each([
    '/dashboard/network/routers',
    '/dashboard/network/routers?routerId=abc',
    '/dashboard/network/ipv4-networks?networks.status=ACTIVE&page=2',
  ])('acepta %s', (value) => {
    expect(resolveNetworkReturnTo(value, ALLOWED)).toBe(value);
  });

  it.each([
    null,
    undefined,
    '',
    'https://example.com/dashboard/network/routers',
    '//example.com/dashboard/network/routers',
    'javascript:alert(1)',
    '/dashboard/network/routers/../../auth/login',
    '/dashboard/network/routers-otro',
    '/dashboard/network/routersx?routerId=1',
    '/dashboard/network/provisioning',
    '/dashboard/network/routers\\evil',
    '/dashboard/network/routers?x=1#frag',
    '/dashboard/network/routers\n',
  ])('descarta %p', (value) => {
    expect(resolveNetworkReturnTo(value, ALLOWED)).toBeNull();
  });
});

describe('buildNewIpv4NetworkHref', () => {
  it('codifica el router y el retorno, incluida su query', () => {
    const href = buildNewIpv4NetworkHref('r-1', '/dashboard/network/routers?routerId=r-1');
    const url = new URL(href, 'http://localhost');
    expect(url.pathname).toBe('/dashboard/network/ipv4-networks/new');
    expect(url.searchParams.get('routerId')).toBe('r-1');
    expect(url.searchParams.get('returnTo')).toBe('/dashboard/network/routers?routerId=r-1');
  });

  it('sin retorno no lo escribe', () => {
    expect(buildNewIpv4NetworkHref('r-1')).toBe(
      '/dashboard/network/ipv4-networks/new?routerId=r-1',
    );
  });
});
