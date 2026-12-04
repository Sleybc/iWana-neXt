/**
 * Forma canónica de un mensaje de cola firmado con HMAC (ADR-120 SEC-1).
 *
 * Aquí solo vive la parte pura (sin `crypto`, para que el barrel de `@iwana/shared` siga siendo
 * apto para el navegador). El HMAC y la comparación en tiempo constante los hace el servicio que
 * produce o consume la cola. Por ahora solo la usa `users-bulk-create`; migrar las otras tres
 * copias del patrón (red, inventario, recibos) es backlog.
 */

function sortJsonKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, sortJsonKeys(item)]),
    );
  }
  return value;
}

/**
 * JSON canónico del mensaje: claves ordenadas, con la etiqueta de dominio y la fecha de emisión
 * dentro de lo firmado. La etiqueta impide reutilizar la firma de otra cola con la misma clave.
 */
export function canonicalizeSignedQueueMessage(
  domain: string,
  issuedAt: string,
  payload: unknown,
): string {
  return JSON.stringify(sortJsonKeys({ domain, issuedAt, payload }));
}
