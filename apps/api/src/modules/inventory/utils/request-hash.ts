import { createHash } from 'node:crypto';

/**
 * Huella SHA-256 de una petición ya validada, para reconocer un reintento con la misma clave:
 * propiedades en orden y ausente igual a `null`. El orden de los arreglos sí cuenta.
 */
export function hashRequest(request: object): string {
  const canonical = JSON.stringify(request, (_property, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([, entry]) => entry != null)
            .sort(([left], [right]) => (left < right ? -1 : 1)),
        )
      : value,
  );
  return createHash('sha256').update(canonical).digest('hex');
}
