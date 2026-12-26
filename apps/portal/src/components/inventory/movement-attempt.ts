import { ensureIdempotencyKey } from '@/lib/idempotency-key';

/**
 * Claves de idempotencia de un formulario que no se cierra (venta, devolución). Recuerda con qué
 * clave salió cada envío: repetir unos datos repite su clave, y la API devuelve lo registrado en
 * vez de duplicarlo. Un 409 indica que la clave ya se usó: los datos nuevos estrenan otra.
 */
export function createMovementAttempt() {
  const keyByData = new Map<string, string>();
  const current: { current: string | null } = { current: null };
  let conflicted = false;

  return {
    /** El botón aún no se ha pintado bloqueado cuando llega el segundo clic de la misma tarea. */
    inFlight: false,
    keyFor(payload: object): string {
      const data = JSON.stringify(payload);
      const sent = keyByData.get(data);
      if (sent) current.current = sent;
      else if (conflicted) current.current = null;
      conflicted = false;
      const key = ensureIdempotencyKey(current);
      keyByData.set(data, key);
      return key;
    },
    conflict() {
      conflicted = true;
    },
    /** Tras registrar con éxito. */
    forget() {
      keyByData.clear();
      current.current = null;
      conflicted = false;
    },
  };
}
