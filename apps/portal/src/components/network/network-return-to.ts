/** Rutas de Red a las que una página de formulario puede volver (R8: lista blanca por destino). */
export const NETWORK_PATHS = {
  routers: '/dashboard/network/routers',
  networks: '/dashboard/network/ipv4-networks',
  provisioning: '/dashboard/network/provisioning',
  newNetwork: '/dashboard/network/ipv4-networks/new',
  regularize: '/dashboard/network/provisioning/regularize',
} as const;

/**
 * Devuelve `value` solo si es una ruta interna cuyo camino está en `allowed` (con o sin `?query`:
 * los filtros del destino viajan en su URL y se conservan); cualquier otro valor se descarta para
 * no navegar a un destino arbitrario (otro origen, `//host`, `javascript:`, caracteres de control).
 */
export function resolveNetworkReturnTo(
  value: string | null | undefined,
  allowed: readonly string[],
): string | null {
  if (!value || value.length > 512) return null;
  if (/[\\\u0000-\u001f\u007f#]/u.test(value)) return null;
  const queryIndex = value.indexOf('?');
  const path = queryIndex === -1 ? value : value.slice(0, queryIndex);
  return allowed.includes(path) ? value : null;
}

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
