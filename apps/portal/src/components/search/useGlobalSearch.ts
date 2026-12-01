'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  globalSearchApi,
  type GlobalSearchRemoteResponse,
  type GlobalSearchRemoteType,
} from '@/lib/api-client';
import {
  buildSessionExpiredSnapshot,
  buildSnapshot,
  normalizeSearchText,
  remoteTypesFor,
  SEARCH_DEBOUNCE_MS,
  SEARCH_MIN_CHARS,
  SEARCH_ROWS_PER_GROUP,
  type GlobalSearchNavLink,
  type GlobalSearchSnapshot,
} from './search-model';

/** Spec §6: el esqueleto y el aviso «Buscando» solo aparecen pasados 300 ms. */
const BUSY_DELAY_MS = 300;

export interface UseGlobalSearchResult {
  /** Última captura recibida; puede ser de un texto anterior mientras se escribe. */
  snapshot: GlobalSearchSnapshot | null;
  /** Texto actual sin caracteres de control ni espacios en los extremos. */
  text: string;
  /** El texto llega al mínimo para consultar. */
  searchable: boolean;
  /** `snapshot` responde al texto actual. */
  settled: boolean;
  isLoading: boolean;
  /** Lleva más de 300 ms cargando. */
  isBusy: boolean;
  /** Pide la búsqueda ya (Enter adelanta la espera). */
  flush: () => void;
  /** Reintenta un listado o, sin argumento, toda la búsqueda. */
  retry: (group?: GlobalSearchRemoteType) => void;
}

function mergeRemote(
  base: GlobalSearchRemoteResponse | null,
  partial: GlobalSearchRemoteResponse | null,
  groups: ReadonlyArray<GlobalSearchRemoteType>,
  text: string,
): GlobalSearchRemoteResponse {
  const merged: GlobalSearchRemoteResponse = { ...(base ?? { query: text }) };
  for (const group of groups) {
    delete merged[group];
  }
  return { ...merged, ...(partial ? { ...partial, query: text } : {}) };
}

/**
 * Consulta los listados que el rol puede abrir, con espera de 250 ms y una sola petición activa:
 * cada texto nuevo cancela la anterior y las respuestas de textos que ya no son el actual se descartan.
 */
export function useGlobalSearch(
  query: string,
  enabled: boolean,
  links: ReadonlyArray<GlobalSearchNavLink>,
): UseGlobalSearchResult {
  const text = normalizeSearchText(query);
  const searchable = text.length >= SEARCH_MIN_CHARS;
  const active = enabled && searchable;
  const sourcesKey = links.map((link) => link.href).join('|');

  const [snapshot, setSnapshot] = useState<GlobalSearchSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [runId, setRunId] = useState(0);

  const linksRef = useRef(links);
  linksRef.current = links;
  const remoteRef = useRef<GlobalSearchRemoteResponse | null>(null);
  const immediateRef = useRef(false);
  const retryGroupsRef = useRef<GlobalSearchRemoteType[] | null>(null);
  const loadingTextRef = useRef<string | null>(null);
  const settled = snapshot?.query === text;
  const settledRef = useRef(settled);
  settledRef.current = settled;
  const textRef = useRef(text);
  textRef.current = text;

  useEffect(() => {
    if (!active) {
      setSnapshot(null);
      setIsLoading(false);
      remoteRef.current = null;
      return undefined;
    }

    const controller = new AbortController();
    const delay = immediateRef.current ? 0 : SEARCH_DEBOUNCE_MS;
    const retryGroups = retryGroupsRef.current;
    immediateRef.current = false;
    retryGroupsRef.current = null;

    const timeoutId = window.setTimeout(async () => {
      const allGroups = remoteTypesFor(linksRef.current);
      const groups = retryGroups ?? allGroups;
      loadingTextRef.current = text;
      setIsLoading(true);

      try {
        const partial =
          groups.length > 0
            ? await globalSearchApi.search(text, SEARCH_ROWS_PER_GROUP, {
                groups,
                signal: controller.signal,
              })
            : null;

        if (controller.signal.aborted) {
          return;
        }

        const base = remoteRef.current?.query === text ? remoteRef.current : null;
        const remote = retryGroups ? mergeRemote(base, partial, groups, text) : partial;
        remoteRef.current = remote;
        setSnapshot(buildSnapshot(text, remote, linksRef.current));
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }

        if (error instanceof ApiError && error.status === 401) {
          // El shell resuelve la sesión: se asienta el texto sin pintar nada, para que no quede `aria-busy`.
          remoteRef.current = null;
          setSnapshot(buildSessionExpiredSnapshot(text));
          return;
        }

        const failedGroups = retryGroups ?? allGroups;
        const base = retryGroups && remoteRef.current?.query === text ? remoteRef.current : null;
        const failed = mergeRemote(base, null, failedGroups, text);
        for (const group of failedGroups) {
          failed[group] = { status: 'error' };
        }
        remoteRef.current = failed;
        setSnapshot(buildSnapshot(text, failed, linksRef.current));
      } finally {
        if (!controller.signal.aborted) {
          loadingTextRef.current = null;
          setIsLoading(false);
        }
      }
    }, delay);

    return () => {
      controller.abort();
      window.clearTimeout(timeoutId);
      if (loadingTextRef.current === text) {
        loadingTextRef.current = null;
      }
    };
  }, [active, text, sourcesKey, runId]);

  useEffect(() => {
    if (!isLoading) {
      setIsBusy(false);
      return undefined;
    }

    const timeoutId = window.setTimeout(() => setIsBusy(true), BUSY_DELAY_MS);
    return () => window.clearTimeout(timeoutId);
  }, [isLoading]);

  const flush = useCallback(() => {
    if (!active || settledRef.current || loadingTextRef.current === textRef.current) {
      return;
    }

    immediateRef.current = true;
    setRunId((current) => current + 1);
  }, [active]);

  const retry = useCallback((group?: GlobalSearchRemoteType) => {
    immediateRef.current = true;
    retryGroupsRef.current = group ? [group] : null;
    setRunId((current) => current + 1);
  }, []);

  return { snapshot, text, searchable, settled, isLoading, isBusy, flush, retry };
}
