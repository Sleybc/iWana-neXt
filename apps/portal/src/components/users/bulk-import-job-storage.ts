/**
 * Persistencia mínima del job de importación CSV (solo id, sin PII ni secretos).
 * Permite reabrir el panel / banner tras cerrar durante el progreso.
 *
 * El job queda ligado a quien lo lanzó (`tenantId:userId`): su resultado revela contraseñas
 * temporales una sola vez, así que otra persona en la misma pestaña nunca lo retoma, ni tras recargar.
 */

const STORAGE_KEY = 'iwana.portal.users-bulk-job';

/** Persona y empresa de la sesión actual; la fija `AuthProvider` al adoptar al usuario. */
let currentOwner: string | null = null;

export function setBulkJobOwner(owner: string | null): void {
  currentOwner = owner;
}

export function readActiveBulkJobId(): string | null {
  if (typeof window === 'undefined' || !currentOwner) return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const stored = parseStoredJob(raw);
    if (stored?.owner === currentOwner) return stored.jobId;
    // De otra persona, de otra empresa o en el formato anterior: se descarta.
    window.sessionStorage.removeItem(STORAGE_KEY);
    return null;
  } catch {
    return null;
  }
}

export function writeActiveBulkJobId(jobId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!jobId || !currentOwner) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ owner: currentOwner, jobId }));
  } catch {
    // sessionStorage puede fallar en modo privado; el flujo en modal sigue en memoria.
  }
}

function parseStoredJob(raw: string): { owner: string; jobId: string } | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (
      value &&
      typeof value === 'object' &&
      'owner' in value &&
      'jobId' in value &&
      typeof value.owner === 'string' &&
      typeof value.jobId === 'string' &&
      value.jobId.trim()
    ) {
      return { owner: value.owner, jobId: value.jobId.trim() };
    }
  } catch {
    // Formato anterior (id suelto) o dato corrupto.
  }
  return null;
}
