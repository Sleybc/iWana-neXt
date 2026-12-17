/**
 * R8: una página de formulario solo vuelve a rutas de una lista blanca por destino. Cada entrada es
 * un camino exacto o un patrón (rutas con un identificador, como el detalle de un caso).
 */
export type ReturnToAllowed = string | RegExp;

/**
 * Devuelve `value` solo si es una ruta interna cuyo camino está en `allowed` (con o sin `?query`:
 * los filtros del destino viajan en su URL y se conservan); cualquier otro valor se descarta para
 * no navegar a un destino arbitrario (otro origen, `//host`, `javascript:`, caracteres de control).
 */
export function resolveReturnTo(
  value: string | null | undefined,
  allowed: readonly ReturnToAllowed[],
): string | null {
  if (!value || value.length > 512) return null;
  if (/[\\\u0000-\u001f\u007f#]/u.test(value)) return null;
  const queryIndex = value.indexOf('?');
  const path = queryIndex === -1 ? value : value.slice(0, queryIndex);
  const matches = allowed.some((entry) =>
    typeof entry === 'string' ? entry === path : entry.test(path),
  );
  return matches ? value : null;
}

/** Separa el camino y la query de una dirección interna. */
export function splitPathAndQuery(url: string): { path: string; query: string } {
  const queryIndex = url.indexOf('?');
  return queryIndex === -1
    ? { path: url, query: '' }
    : { path: url.slice(0, queryIndex), query: url.slice(queryIndex + 1) };
}
