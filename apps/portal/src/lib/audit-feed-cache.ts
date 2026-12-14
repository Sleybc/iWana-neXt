import { ApiError, auditApi, type AuditLogEntry } from '@/lib/api-client';

/**
 * Cota compartida: cubre el inicio (8) y la campana (5). Una sola lectura por oleada, sin consultas
 * a datos personales: ninguno de los dos las muestra (§3.5ter, §3.26) y el API las excluye.
 */
export const AUDIT_FEED_LIMIT = 8;

export interface AuditFeedSnapshot {
  entries: AuditLogEntry[];
  error: string | null;
  fetchedAt: string | null;
}

let inFlight: Promise<AuditLogEntry[]> | null = null;
let snapshot: AuditFeedSnapshot | null = null;
// Sube al vaciar: una lectura de la sesión anterior que llegue tarde no se guarda.
let generation = 0;
const listeners = new Set<(next: AuditFeedSnapshot | null) => void>();

function notify(): void {
  for (const listener of listeners) {
    listener(snapshot);
  }
}

/** Mensaje del 403: quien lo recibe no tiene `audit.logs.read` y la campana no se dibuja (riesgo 98). */
export const AUDIT_FEED_FORBIDDEN_MESSAGE = 'Sin permisos para ver el historial de cambios.';

function mapAuditFeedError(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) {
    return AUDIT_FEED_FORBIDDEN_MESSAGE;
  }
  return 'No pudimos cargar la actividad. Reintenta en unos minutos.';
}

export function getAuditFeedSnapshot(): AuditFeedSnapshot | null {
  return snapshot;
}

export function subscribeAuditFeed(listener: (next: AuditFeedSnapshot | null) => void): () => void {
  listeners.add(listener);
  listener(snapshot);
  return () => {
    listeners.delete(listener);
  };
}

export async function loadAuditFeed(options?: {
  slug?: string;
  force?: boolean;
}): Promise<AuditLogEntry[]> {
  if (inFlight) {
    return inFlight;
  }
  if (snapshot && snapshot.error === null && !options?.force) {
    return snapshot.entries;
  }

  const requestGeneration = generation;
  const request = (async () => {
    try {
      const entries = await auditApi.list(
        { limit: AUDIT_FEED_LIMIT, excludeAccessEvents: true },
        options?.slug,
      );
      if (requestGeneration !== generation) {
        return entries;
      }
      snapshot = {
        entries,
        error: null,
        fetchedAt: new Date().toISOString(),
      };
      notify();
      return entries;
    } catch (error) {
      if (requestGeneration !== generation) {
        throw error;
      }
      snapshot = {
        entries: snapshot?.entries ?? [],
        error: mapAuditFeedError(error),
        fetchedAt: snapshot?.fetchedAt ?? null,
      };
      notify();
      throw error;
    }
  })();

  const sharedRequest = request.finally(() => {
    if (inFlight === sharedRequest) {
      inFlight = null;
    }
  });

  inFlight = sharedRequest;
  return sharedRequest;
}

/** Vacía la lectura guardada y avisa a quien la muestra. Se llama al cambiar de sesión. */
export function clearAuditFeedCache(): void {
  generation += 1;
  inFlight = null;
  snapshot = null;
  notify();
}

/** Limpieza de módulo para pruebas. */
export const __resetAuditFeedCacheForTests = clearAuditFeedCache;
