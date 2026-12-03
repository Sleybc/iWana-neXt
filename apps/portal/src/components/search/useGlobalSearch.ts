'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  PortalSearchRateLimitedSchema,
  AccessPermissionKey,
  type PortalSearchGroupType,
  type PortalSearchResult,
} from '@iwana/shared';
import { ApiError, globalSearchApi } from '@/lib/api-client';
import {
  buildFailedSnapshot,
  type SearchViewAccess,
  buildRateLimitedSnapshot,
  buildSessionExpiredSnapshot,
  buildSnapshot,
  looksLikePersonalIdentifier,
  mergeGroupRetry,
  normalizeSearchText,
  remoteTypesFor,
  SEARCH_DEBOUNCE_MS,
  SEARCH_MIN_CHARS,
  SEARCH_ROWS_PER_GROUP,
  type GlobalSearchNavLink,
  type GlobalSearchRateLimit,
  type GlobalSearchSnapshot,
} from './search-model';

/** Spec §6: el esqueleto y el aviso «Buscando» solo aparecen pasados 300 ms. */
const BUSY_DELAY_MS = 300;

/** Solo importan la ventana y la espera: lo demás del cuerpo del 429 se descarta. */
const RateLimitBodySchema = PortalSearchRateLimitedSchema.pick({
  window: true,
  retryAfterSeconds: true,
}).strip();

/** 429 propio de la búsqueda (ADR-119 D1). Cualquier otro 429 (throttler global) es un error genérico. */
function readRateLimit(error: unknown): GlobalSearchRateLimit | null {
  if (!(error instanceof ApiError) || error.status !== 429) {
    return null;
  }

  if (error.code !== 'PORTAL_SEARCH_RATE_LIMITED') {
    return null;
  }

  const body = RateLimitBodySchema.safeParse(error.details);
  return body.success ? { window: body.data.window, seconds: body.data.retryAfterSeconds } : null;
}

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
  /** Reintenta un grupo o, sin argumento, toda la búsqueda. */
  retry: (group?: PortalSearchGroupType) => void;
}

/**
 * Consulta `POST /portal/search` con espera de 250 ms y una sola petición activa: cada texto nuevo
 * cancela la anterior y las respuestas de textos que ya no son el actual se descartan.
 */
export function useGlobalSearch(
  query: string,
  enabled: boolean,
  links: ReadonlyArray<GlobalSearchNavLink>,
  linksReady = true,
  role?: string | null,
  hasPermission?: (permission: AccessPermissionKey) => boolean,
): UseGlobalSearchResult {
  const text = normalizeSearchText(query);
  const searchable = text.length >= SEARCH_MIN_CHARS;
  // Sin un módulo con algo que buscar no se consulta: el menú ya dice que el rol no ve nada ahí.
  const canSearch = remoteTypesFor(links, role, hasPermission).length > 0;
  // Con los permisos o la sesión en carga el menú y el rol aún no son definitivos: asentar ahora un
  // texto sin consulta gastaría el Enter diferido. El texto queda sin asentar hasta que lo sean.
  const active = enabled && searchable && linksReady;

  const [snapshot, setSnapshot] = useState<GlobalSearchSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [runId, setRunId] = useState(0);

  const linksRef = useRef(links);
  linksRef.current = links;
  // ADR-120 D-3: sin `address.list` el municipio de contratos y oportunidades no llega.
  const accessRef = useRef<SearchViewAccess>({ addressRestricted: false, canOpenExpediente: true });
  accessRef.current = {
    addressRestricted:
      !!hasPermission && !hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST),
    canOpenExpediente: !hasPermission || hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_READ),
  };
  const resultRef = useRef<PortalSearchResult | null>(null);
  const immediateRef = useRef(false);
  const retryGroupRef = useRef<PortalSearchGroupType | null>(null);
  const loadingTextRef = useRef<string | null>(null);
  // Mientras dura el límite de uso no se consulta lo que frena: no hay reintento automático (CA-46).
  const blockRef = useRef<{ until: number; window: GlobalSearchRateLimit['window'] } | null>(null);
  const settled = snapshot?.query === text;
  const settledRef = useRef(settled);
  settledRef.current = settled;
  const textRef = useRef(text);
  textRef.current = text;

  useEffect(() => {
    if (!active) {
      setSnapshot(null);
      setIsLoading(false);
      resultRef.current = null;
      return undefined;
    }

    const controller = new AbortController();
    const delay = immediateRef.current ? 0 : SEARCH_DEBOUNCE_MS;
    const retryGroup = retryGroupRef.current;
    immediateRef.current = false;
    retryGroupRef.current = null;

    const keepPreviousUnderLimit = (rateLimit: GlobalSearchRateLimit) =>
      setSnapshot((previous) =>
        buildRateLimitedSnapshot(text, previous, linksRef.current, rateLimit),
      );

    const timeoutId = window.setTimeout(async () => {
      if (!canSearch) {
        resultRef.current = null;
        setSnapshot(buildSnapshot(text, null, linksRef.current));
        return;
      }

      // La ventana por minuto frena toda consulta; la de por hora, solo las de documento, teléfono o correo.
      const block = blockRef.current;
      if (
        block &&
        block.until > Date.now() &&
        (block.window === 'minute' || looksLikePersonalIdentifier(text))
      ) {
        keepPreviousUnderLimit({
          window: block.window,
          seconds: Math.ceil((block.until - Date.now()) / 1000),
        });
        return;
      }

      loadingTextRef.current = text;
      setIsLoading(true);

      try {
        const response = await globalSearchApi.search(text, SEARCH_ROWS_PER_GROUP, {
          signal: controller.signal,
          ...(retryGroup ? { groups: [retryGroup] } : {}),
        });

        if (controller.signal.aborted) {
          return;
        }

        if (response.q !== text) {
          throw new Error('La respuesta no corresponde al texto buscado.');
        }

        const base = resultRef.current?.q === text ? resultRef.current : null;
        const result = retryGroup && base ? mergeGroupRetry(base, response, retryGroup) : response;
        resultRef.current = result;
        setSnapshot(buildSnapshot(text, result, linksRef.current, accessRef.current));
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }

        if (error instanceof ApiError && error.status === 401) {
          // El shell resuelve la sesión: se asienta el texto sin pintar nada, para que no quede `aria-busy`.
          resultRef.current = null;
          setSnapshot(buildSessionExpiredSnapshot(text));
          return;
        }

        if (error instanceof ApiError && error.status === 403) {
          // Rol sin búsqueda: no existe ni el aviso; solo «Ir a» (spec §2.4).
          resultRef.current = null;
          setSnapshot(buildSnapshot(text, null, linksRef.current));
          return;
        }

        const rateLimit = readRateLimit(error);
        if (rateLimit) {
          blockRef.current = {
            until: Date.now() + rateLimit.seconds * 1000,
            window: rateLimit.window,
          };
          keepPreviousUnderLimit(rateLimit);
          return;
        }

        // Un grupo que no se pudo reintentar sigue marcado con error; sin base, es error total.
        const base = retryGroup && resultRef.current?.q === text ? resultRef.current : null;
        resultRef.current = base;
        setSnapshot(
          base
            ? buildSnapshot(text, base, linksRef.current, accessRef.current)
            : buildFailedSnapshot(text, linksRef.current),
        );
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
  }, [active, text, canSearch, runId]);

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

  const retry = useCallback((group?: PortalSearchGroupType) => {
    immediateRef.current = true;
    retryGroupRef.current = group ?? null;
    setRunId((current) => current + 1);
  }, []);

  return { snapshot, text, searchable, settled, isLoading, isBusy, flush, retry };
}
