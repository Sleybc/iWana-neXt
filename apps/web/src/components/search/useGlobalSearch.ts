'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { sanitizeGlobalSearchInput, type GlobalSearchRateLimit } from '@iwana/ui';
import { ApiError, globalSearchApi, type GlobalSearchResponse } from '@/lib/api-client';

/** Spec del portal §6 y §3.38: mínimo 3 caracteres y espera de 250 ms (Enter la adelanta). */
export const SEARCH_MIN_CHARS = 3;
const SEARCH_DEBOUNCE_MS = 250;
const SEARCH_ROWS_PER_GROUP = 5;

export type SearchSnapshot =
  | { query: string; outcome: 'ok'; response: GlobalSearchResponse }
  /** Límite de uso: `previous` es la última respuesta buena, que se conserva sin operarla (§3.38). */
  | {
      query: string;
      outcome: 'rate-limited';
      rateLimit: GlobalSearchRateLimit;
      previous: Extract<SearchSnapshot, { outcome: 'ok' }> | null;
    }
  | { query: string; outcome: 'failed' | 'session-expired' };

/** 429 propio de la búsqueda; cualquier otro 429 (throttler global) es un error genérico. */
function readRateLimit(error: unknown): GlobalSearchRateLimit | null {
  if (!(error instanceof ApiError) || error.status !== 429) return null;
  if (error.code !== 'GLOBAL_SEARCH_RATE_LIMITED') return null;
  const { window, retryAfterSeconds } = (error.details ?? {}) as Record<string, unknown>;
  return (window === 'minute' || window === 'hour') &&
    typeof retryAfterSeconds === 'number' &&
    Number.isInteger(retryAfterSeconds) &&
    retryAfterSeconds > 0
    ? { window, seconds: retryAfterSeconds }
    : null;
}

export interface UseGlobalSearchResult {
  /** Última captura recibida; puede ser de un texto anterior mientras se escribe. */
  snapshot: SearchSnapshot | null;
  /** Texto actual sin caracteres de control ni espacios en los extremos. */
  text: string;
  /** El texto llega al mínimo para consultar. */
  searchable: boolean;
  /** `snapshot` responde al texto actual. */
  settled: boolean;
  /** Pide la búsqueda ya (Enter adelanta la espera). */
  flush: () => void;
  /** Repite la búsqueda entera: la consola consulta todos los grupos en una sola petición. */
  retry: () => void;
}

/** Conserva la última respuesta buena (la propia o la que ya guardaba un límite anterior). */
function limitedSnapshot(
  query: string,
  current: SearchSnapshot | null,
  rateLimit: GlobalSearchRateLimit,
): SearchSnapshot {
  const previous =
    current?.outcome === 'ok'
      ? current
      : current?.outcome === 'rate-limited'
        ? current.previous
        : null;
  return { query, outcome: 'rate-limited', rateLimit, previous };
}

/**
 * Consulta `GET /search/global` con espera de 250 ms y una sola petición activa: cada texto nuevo
 * cancela la anterior y las respuestas de textos que ya no son el actual se descartan.
 */
export function useGlobalSearch(query: string, enabled: boolean): UseGlobalSearchResult {
  const text = sanitizeGlobalSearchInput(query).trim();
  const searchable = text.length >= SEARCH_MIN_CHARS;
  const active = enabled && searchable;

  const [snapshot, setSnapshot] = useState<SearchSnapshot | null>(null);
  const [runId, setRunId] = useState(0);
  const immediateRef = useRef(false);
  const loadingTextRef = useRef<string | null>(null);
  // Mientras dura el límite no se consulta lo que frena: sin reintento automático (§3.38, «Nunca»).
  const blockRef = useRef<{ until: number; window: GlobalSearchRateLimit['window'] } | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const settled = snapshot?.query === text;
  const settledRef = useRef(settled);
  settledRef.current = settled;
  const textRef = useRef(text);
  textRef.current = text;

  useEffect(() => {
    if (!active) {
      setSnapshot(null);
      return undefined;
    }

    const controller = new AbortController();
    const delay = immediateRef.current ? 0 : SEARCH_DEBOUNCE_MS;
    immediateRef.current = false;

    const timeoutId = window.setTimeout(async () => {
      // La ventana por minuto frena toda consulta; la de por hora, solo las de correo (el API cuenta las que llevan «@»).
      const block = blockRef.current;
      if (block && block.until > Date.now() && (block.window === 'minute' || text.includes('@'))) {
        setSnapshot(
          limitedSnapshot(text, snapshotRef.current, {
            window: block.window,
            seconds: Math.ceil((block.until - Date.now()) / 1000),
          }),
        );
        return;
      }

      loadingTextRef.current = text;
      try {
        const response = await globalSearchApi.search(text, SEARCH_ROWS_PER_GROUP, {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) setSnapshot({ query: text, outcome: 'ok', response });
      } catch (error) {
        if (controller.signal.aborted) return;
        const rateLimit = readRateLimit(error);
        if (rateLimit) {
          blockRef.current = {
            until: Date.now() + rateLimit.seconds * 1000,
            window: rateLimit.window,
          };
          setSnapshot(limitedSnapshot(text, snapshotRef.current, rateLimit));
          return;
        }
        // El 401 lo resuelve el shell con «Sesión vencida»: la búsqueda no pinta nada propio.
        const expired = error instanceof ApiError && error.status === 401;
        setSnapshot({ query: text, outcome: expired ? 'session-expired' : 'failed' });
      } finally {
        if (!controller.signal.aborted) loadingTextRef.current = null;
      }
    }, delay);

    return () => {
      controller.abort();
      window.clearTimeout(timeoutId);
      if (loadingTextRef.current === text) loadingTextRef.current = null;
    };
  }, [active, text, runId]);

  const flush = useCallback(() => {
    if (!active || settledRef.current || loadingTextRef.current === textRef.current) return;
    immediateRef.current = true;
    setRunId((current) => current + 1);
  }, [active]);

  const retry = useCallback(() => {
    immediateRef.current = true;
    setRunId((current) => current + 1);
  }, []);

  return { snapshot, text, searchable, settled, flush, retry };
}
