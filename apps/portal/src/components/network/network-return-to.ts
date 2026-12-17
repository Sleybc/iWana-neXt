/** Rutas de Red a las que una página de formulario puede volver (R8: lista blanca por destino). */
export const NETWORK_PATHS = {
  routers: '/dashboard/network/routers',
  networks: '/dashboard/network/ipv4-networks',
  provisioning: '/dashboard/network/provisioning',
  newNetwork: '/dashboard/network/ipv4-networks/new',
  regularize: '/dashboard/network/provisioning/regularize',
} as const;

export { resolveReturnTo as resolveNetworkReturnTo } from '@/components/shared/return-to';

/** Página «Nueva red IPv4»: preselecciona el router y recuerda a dónde volver. */
export function buildNewIpv4NetworkHref(routerId: string | null, returnTo?: string): string {
  const params = new URLSearchParams();
  if (routerId) params.set('routerId', routerId);
  if (returnTo) params.set('returnTo', returnTo);
  const query = params.toString();
  return query ? `${NETWORK_PATHS.newNetwork}?${query}` : NETWORK_PATHS.newNetwork;
}

/** Página «Regularizar»: la orden viaja en la URL y el retorno a la cola conserva `queue` y `page`. */
export function buildRegularizeHref(executionOrderId: string, returnTo?: string): string {
  const params = new URLSearchParams({ executionOrderId });
  if (returnTo) params.set('returnTo', returnTo);
  return `${NETWORK_PATHS.regularize}?${params.toString()}`;
}
