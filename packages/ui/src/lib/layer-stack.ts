'use client';

import { useCallback, useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';

/**
 * Registro único de capas modales (contrato DS 2026-12-08 §3.16, requisitos 1-3 y 7).
 * `Dialog`, `ConfirmDialog` y el side peek se registran aquí: una sola escucha de Escape que cierra
 * solo la capa superior y un candado de scroll que se libera al cerrar la última, nunca la primera.
 * También devuelve el foco al cerrar (requisito 4): al control pulsado que abrió la capa.
 */
interface Layer {
  id: number;
  /** `false`: capa no modal (flyout del menú): sin candado de scroll ni foco de retorno propio. */
  modal: boolean;
  onEscape: { current: (() => void) | undefined };
}

// --- Disparador pulsado (§3.16, requisito 4) ----------------------------------------------------
// Un clic no siempre enfoca el botón (Safari y Firefox en Mac, táctil, `.click()` por script), así
// que `document.activeElement` no es el disparador: se registra el control sobre el que se hizo clic.

interface Opener {
  el: HTMLElement;
  /** Si el control es un ítem de menú que se cierra, el botón que abrió el menú. */
  owner: HTMLElement | null;
}

// atajo: una pulsación solo cuenta como disparador durante 10 s; pasado ese tiempo la capa se abrió
// por código (temporizador, respuesta de red) y se usa el elemento enfocado. Subir si hay aperturas
// legítimas más tardías que el clic que las provoca.
const PRESS_FRESH_MS = 10_000;
// `activeAtPress`: el foco en el instante del clic. Si al abrir la capa es otro, la pantalla lo movió
// a propósito entre el clic y la apertura (p. ej. enfocar el buscador antes de abrir el panel).
let pressed: (Opener & { at: number; activeAtPress: Element | null }) | null = null;

const PRESSABLE =
  'button, a[href], summary, input, select, textarea, [role="button"], [role^="menuitem"], [tabindex]:not([tabindex="-1"])';

function recordPress(event: Event): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const el = target.closest<HTMLElement>(PRESSABLE);
  if (!el) return;
  let owner: HTMLElement | null = null;
  if (el.getAttribute('role')?.startsWith('menuitem')) {
    const menu = el.closest('[role="menu"]');
    const labelledBy = menu?.getAttribute('aria-labelledby');
    owner =
      (labelledBy ? document.getElementById(labelledBy) : null) ??
      document.querySelector<HTMLElement>('[aria-haspopup="menu"][aria-expanded="true"]');
  }
  pressed = { el, owner, at: Date.now(), activeAtPress: document.activeElement };
}

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', recordPress, true);
  document.addEventListener('click', recordPress, true);
}

function takeOpener(): Opener | null {
  const press = pressed;
  pressed = null;
  if (
    press &&
    Date.now() - press.at <= PRESS_FRESH_MS &&
    (press.el.isConnected || press.owner?.isConnected)
  ) {
    // El foco cambió desde el clic y no es el control ni algo dentro de otra capa: es intencional.
    const moved = document.activeElement;
    if (
      moved !== press.activeAtPress &&
      isFocusDestination(moved as HTMLElement | null) &&
      moved?.closest('[aria-modal="true"]') === press.el.closest('[aria-modal="true"]')
    ) {
      return { el: moved as HTMLElement, owner: null };
    }
    return press;
  }
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body
    ? { el: active, owner: null }
    : null;
}

const isFocusDestination = (node: HTMLElement | null | undefined): node is HTMLElement =>
  !!node && node.isConnected && node !== document.body && node !== document.documentElement;

const layers: Layer[] = [];
// Destino al que un `focus()` no llegó porque quedaba bajo `inert` (otra capa anidada seguía contando
// en el marco). Se reintenta al cerrar la última capa, cuando el contenido ya es interactivo.
let pendingFocus: HTMLElement | null = null;
const subscribers = new Set<() => void>();
let nextLayerId = 0;

const notify = () => subscribers.forEach((listener) => listener());

function handleEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  const handler = layers[layers.length - 1]?.onEscape.current;
  if (!handler) return;
  event.preventDefault();
  handler();
}

const modalCount = () => layers.filter((layer) => layer.modal).length;

function lockScroll(): void {
  document.body.classList.add('overflow-hidden');
  // Reserva el hueco de la barra para que la página no salte al bloquear.
  document.documentElement.style.scrollbarGutter = 'stable';
}

function unlockScroll(): void {
  document.body.classList.remove('overflow-hidden');
  document.documentElement.style.scrollbarGutter = '';
}

function subscribe(listener: () => void): () => void {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}

const getLayerCount = () => modalCount();

export interface LayerOptions {
  /**
   * Por defecto `true`. `false` registra una capa no modal (el flyout del menú contraído, §3.6):
   * participa en Escape (solo la superior) pero no bloquea el scroll, no cuenta para
   * `useHasOpenLayer` y no devuelve el foco: lo gobierna quien la abre.
   */
  modal?: boolean;
}

export interface LayerHandle {
  /** `true` si esta capa es la superior del registro en este momento. */
  isTop: () => boolean;
}

/**
 * Registra la capa mientras `open` sea `true`. `onEscape` corre solo si esta capa es la superior;
 * el consumidor pone ahí su propia guarda (`busy`, edición en curso).
 */
export function useLayerStack(
  open: boolean,
  onEscape?: () => void,
  /**
   * Destino de respaldo que declara la pantalla cuando el disparador ya no está en el DOM. Sin
   * disparador, sin botón de menú y sin respaldo, el foco va al `<main>` (decisión del DS-OWNER,
   * B9: §3.16 solo dice «nunca a `body`»); si no tiene `tabindex`, se le pone `-1` antes. Solo si
   * el foco sigue en `body` y no queda otra capa abierta: no pisa un foco ya colocado.
   */
  returnFocusFallbackRef?: RefObject<HTMLElement | null>,
  options?: LayerOptions,
): LayerHandle {
  const modal = options?.modal ?? true;
  const idRef = useRef(0);
  if (idRef.current === 0) {
    nextLayerId += 1;
    idRef.current = nextLayerId;
  }
  const id = idRef.current;
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;
  const fallbackRef = useRef(returnFocusFallbackRef);
  fallbackRef.current = returnFocusFallbackRef;

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    // Una capa no modal no consume la pulsación guardada: es del siguiente modal.
    const opener = modal ? takeOpener() : null;
    if (layers.length === 0) document.addEventListener('keydown', handleEscape);
    if (modal && modalCount() === 0) lockScroll();
    layers.push({ id, modal, onEscape: escapeRef });
    notify();
    return () => {
      const index = layers.findIndex((layer) => layer.id === id);
      if (index >= 0) layers.splice(index, 1);
      if (modal && modalCount() === 0) unlockScroll();
      if (layers.length === 0) document.removeEventListener('keydown', handleEscape);
      notify();
      if (!modal) return;
      // Foco de vuelta: disparador, su dueño (menú cerrado), el respaldo de la pantalla y, al final,
      // el `<main>`; nunca `body`.
      const last = layers.length === 0;
      const target = [
        opener?.el,
        opener?.owner,
        last ? pendingFocus : null,
        fallbackRef.current?.current,
      ].find(isFocusDestination);
      pendingFocus = last ? null : pendingFocus;
      if (target) {
        target.focus();
        // Capas anidadas que se cierran juntas: la exterior cierra primero y el marco sigue `inert`.
        if (!last && document.activeElement !== target) {
          pendingFocus ??= target;
          // Si la exterior sigue abierta (cajón del menú bajo un panel), su `inert` se retira cuando React
          // procesa este cambio de capas: se reintenta justo después y solo si el foco se perdió en `body`.
          queueMicrotask(() => {
            if (
              target.isConnected &&
              !isFocusDestination(document.activeElement as HTMLElement | null)
            ) {
              target.focus();
            }
          });
        }
        return;
      }
      // Último recurso: no pisa un foco que otra capa o la pantalla ya colocó. Al desmontar una
      // capa anidada, la exterior (que se cierra antes) ya devolvió el foco a su disparador; y si
      // queda otra capa abierta, el foco es de ella.
      const active = document.activeElement;
      if (layers.length > 0 || isFocusDestination(active as HTMLElement | null)) return;
      const main = document.querySelector<HTMLElement>('main');
      if (!main) return;
      if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
      main.focus({ preventScroll: true });
    };
  }, [id, open, modal]);

  const isTop = useCallback(() => layers[layers.length - 1]?.id === id, [id]);
  return { isTop };
}

/** Número de capas modales abiertas (reactivo); el menú lateral lo usa para saber si hay otra por encima. */
export function useModalLayerCount(): number {
  return useSyncExternalStore(subscribe, getLayerCount, () => 0);
}

/** `true` mientras haya una capa modal abierta (el temporizador de los toasts se pausa, §3.4). */
export function useHasOpenLayer(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => getLayerCount() > 0,
    () => false,
  );
}
