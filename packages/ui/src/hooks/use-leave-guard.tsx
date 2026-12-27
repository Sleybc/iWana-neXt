'use client';

import * as React from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';

/**
 * Guardia de salida con cambios sin guardar (contrato DS 2026-12-08 §3.13 y §3.41.6): una sola
 * para todo el sistema. Mientras `dirty` es `true`:
 * - cerrar la pestaña o recargar usa el aviso nativo (`beforeunload`);
 * - un clic en un enlace interno abre la confirmación y no navega hasta confirmar;
 * - «atrás» se detiene con una entrada centinela de la misma URL encima de la actual: el botón
 *   consume la centinela, se repone y se pregunta; «Seguir editando» deja el historial como estaba.
 * Sin `dirty` no hay diálogo ni escuchas ni centinela. `guarded(go)` pasa por la misma
 * confirmación la salida por código («Cancelar», cerrar un cajón).
 *
 * Al confirmar un enlace o `guarded`, la centinela se retira antes de salir (así «atrás» desde el
 * destino vuelve a la página y no a una copia de ella) y, si el destino era un enlace, se repite su
 * clic sin guardia: el router de la app lo resuelve como siempre. No usa `next/navigation`.
 */
const SENTINEL_KEY = '__iwanaLeaveGuard';

type Pending = { kind: 'go'; go: () => void } | { kind: 'back' };

type LeaveInterceptor = (proceed: () => void) => boolean;

const interceptors = new Set<LeaveInterceptor>();

/** Registra una guardia (la del hook, o una simulada en una spec); devuelve cómo retirarla. */
export function setLeaveInterceptor(interceptor: LeaveInterceptor): () => void {
  interceptors.add(interceptor);
  return () => {
    interceptors.delete(interceptor);
  };
}

/**
 * Salidas que no son enlaces (buscador global, «Cerrar sesión»): el hook registra aquí su guardia
 * y quien navega llama a `guardLeave`. Sin guardia activa o sin cambios, la salida ocurre al instante.
 */
export function guardLeave(proceed: () => void): boolean {
  for (const interceptor of interceptors) {
    if (interceptor(proceed)) return true;
  }
  proceed();
  return false;
}

function isOnSentinel(): boolean {
  const state = window.history.state as Record<string, unknown> | null;
  return state?.[SENTINEL_KEY] === true;
}

function pushSentinel(): void {
  const state = (window.history.state ?? {}) as Record<string, unknown>;
  window.history.pushState({ ...state, [SENTINEL_KEY]: true }, '', window.location.href);
}

/*
 * Recorridos propios en vuelo. `history.go` es asíncrono y el historial es uno para todas las
 * guardias, así que la marca es del módulo y su escucha no depende de ningún formulario.
 */
type Traversal = { then: (() => void) | undefined; timer: number };

/** Si el `popstate` no llega, la marca caduca; no la de un recorrido con `then`, que se perdería. */
const TRAVERSAL_TIMEOUT_MS = 1000;
const inFlight: Traversal[] = [];
/** Centinelas que esperan a que termine el recorrido para reponerse. */
const waiting = new Set<() => void>();
const ownPopStates = new WeakSet<Event>();

function settle(traversal: Traversal | undefined, arrived: boolean): void {
  const index = traversal ? inFlight.indexOf(traversal) : -1;
  if (!traversal || index < 0) return;
  inFlight.splice(index, 1);
  window.clearTimeout(traversal.timer);
  if (arrived) traversal.then?.();
  if (inFlight.length > 0) return;
  window.removeEventListener('popstate', markOwn, true);
  window.removeEventListener('popstate', onArrive);
  const arms = Array.from(waiting);
  waiting.clear();
  arms.forEach((arm) => arm());
}

// En captura: marca el evento antes de que lo vean las guardias, que escuchan en burbuja.
function markOwn(event: PopStateEvent): void {
  ownPopStates.add(event);
}

function onArrive(): void {
  settle(inFlight[0], true);
}

/** Recorrido propio: ninguna guardia lo toma por un «atrás»; `then` corre en su `popstate`. */
function traverse(delta: number, then?: () => void): void {
  const traversal: Traversal = { then, timer: 0 };
  if (!then) {
    traversal.timer = window.setTimeout(() => settle(traversal, false), TRAVERSAL_TIMEOUT_MS);
  }
  inFlight.push(traversal);
  window.addEventListener('popstate', markOwn, true);
  // Se vuelve a registrar para quedar detrás de los escuchas ya puestos (el del router): `then`
  // navega cuando ellos ya atendieron el `popstate`.
  window.removeEventListener('popstate', onArrive);
  window.addEventListener('popstate', onArrive);
  window.history.go(delta);
}

export function useLeaveGuard(dirty: boolean): {
  guarded: (go: () => void) => void;
  dialog: React.ReactNode;
} {
  const [pending, setPending] = React.useState<Pending | null>(null);
  const dirtyRef = React.useRef(dirty);
  const sentinelRef = React.useRef(false);
  // La persona ya confirmó salir: ni el aviso nativo ni la guardia vuelven a intervenir.
  const releasedRef = React.useRef(false);
  const bypassClickRef = React.useRef(false);

  const retireSentinel = React.useCallback((then?: () => void) => {
    if (sentinelRef.current && isOnSentinel()) {
      sentinelRef.current = false;
      traverse(-1, then);
      return;
    }
    sentinelRef.current = false;
    then?.();
  }, []);

  // Con una retirada propia en vuelo, la centinela espera a su `popstate`.
  const armSentinel = React.useCallback(() => {
    if (!dirtyRef.current || sentinelRef.current) return;
    if (inFlight.length > 0) {
      waiting.add(armSentinel);
      return;
    }
    // Cada guarda pone la suya: si compartieran una, la que guarda dejaría a la otra sin ella.
    pushSentinel();
    sentinelRef.current = true;
  }, []);

  const request = React.useCallback((go: () => void) => {
    if (!dirtyRef.current || releasedRef.current) {
      go();
      return;
    }
    setPending({ kind: 'go', go });
  }, []);

  // Centinela: una entrada de la misma URL mientras haya cambios.
  React.useEffect(() => {
    dirtyRef.current = dirty;
    // Sin cambios no hay nada que confirmar: si la pantalla se cierra o se guarda, el diálogo se va.
    if (!dirty) setPending(null);
    if (dirty) {
      releasedRef.current = false;
      armSentinel();
    } else if (sentinelRef.current) {
      // Ya no hay nada que proteger: «atrás» no debe quedar «muerto».
      retireSentinel();
    }
  }, [dirty, armSentinel, retireSentinel]);

  // Al desmontar con centinela puesta, y solo si seguimos sobre ella, se retira.
  React.useEffect(
    () => () => {
      waiting.delete(armSentinel);
      retireSentinel();
    },
    [armSentinel, retireSentinel],
  );

  React.useEffect(() => {
    if (!dirty) return;

    const onPopState = (event: PopStateEvent) => {
      if (ownPopStates.has(event) || !sentinelRef.current || releasedRef.current) return;
      // «Atrás» consumió la centinela: se repone y se pregunta.
      pushSentinel();
      setPending({ kind: 'back' });
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current || releasedRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const onClick = (event: MouseEvent) => {
      if (bypassClickRef.current || releasedRef.current) return;
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute('download')) return;
      if (anchor.target && anchor.target !== '_self') return;
      const url = new URL(anchor.href);
      const here = window.location;
      // `//otro.host` en la ruta: el router lo leería como URL externa; que decida el navegador.
      if (url.origin !== here.origin || url.pathname.startsWith('//')) return;
      if (url.pathname === here.pathname && url.search === here.search) return;
      // Captura en window: el router de la app no llega a ver el clic.
      event.preventDefault();
      event.stopPropagation();
      setPending({
        kind: 'go',
        go: () => {
          bypassClickRef.current = true;
          try {
            anchor.click();
          } finally {
            bypassClickRef.current = false;
          }
        },
      });
    };

    window.addEventListener('popstate', onPopState);
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('click', onClick, true);
    };
  }, [dirty]);

  React.useEffect(() => {
    const interceptor: LeaveInterceptor = (proceed) => {
      if (!dirtyRef.current || releasedRef.current) return false;
      setPending({ kind: 'go', go: proceed });
      return true;
    };
    return setLeaveInterceptor(interceptor);
  }, []);

  const stay = React.useCallback(() => setPending(null), []);
  const leave = () => {
    const action = pending;
    setPending(null);
    if (!action) return;
    releasedRef.current = true;
    if (action.kind === 'back') {
      // Se reproduce el «atrás» que la persona pidió: la centinela repuesta y la página.
      sentinelRef.current = false;
      traverse(-2);
      return;
    }
    retireSentinel(action.go);
  };

  return {
    guarded: request,
    dialog: (
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) stay();
        }}
        title="¿Salir sin guardar?"
        description="Los cambios de este formulario se perderán."
        confirmLabel="Salir sin guardar"
        cancelLabel="Seguir editando"
        tone="softDestructive"
        onConfirm={leave}
      />
    ),
  };
}
