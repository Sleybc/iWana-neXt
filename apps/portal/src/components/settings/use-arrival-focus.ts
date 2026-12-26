import { useEffect, type RefObject } from 'react';

/** Así oculta React (`Activity`) las rutas que Next conserva. */
const HIDDEN = '[style*="display: none"]';
/** Margen para que la pantalla termine de cargar antes de darla por asentada. */
const SETTLE_MS = 10_000;
const USER_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

const shown = (container: Element, selector: string) =>
  Array.from(container.querySelectorAll<HTMLElement>(selector)).find(
    (element) => !element.closest(HIDDEN),
  );

/**
 * Foco de llegada (spec 2026-12-26 §5 y §7): al navegar, al `h1`; con ancla, al encabezado de su
 * sección, aunque aparezca cuando termine la carga. Deja de insistir en cuanto la persona actúa.
 *
 * @param hash `''` sin ancla; `null` mientras no se haya leído la URL.
 */
export function useArrivalFocus(
  containerRef: RefObject<HTMLElement | null>,
  viewKey: string,
  hash: string | null,
): void {
  useEffect(() => {
    const container = containerRef.current;
    if (!container || hash === null) return;

    if (!hash) {
      // En la primera carga (aún sin interacción en el documento) el foco no se mueve.
      if (navigator.userActivation?.hasBeenActive === false) return;
      // Cambio de pestaña dentro de la pantalla: el foco sigue en la pestaña.
      const active = document.activeElement;
      if (active?.getAttribute('role') === 'tab' && container.contains(active)) return;
    }

    let focused: HTMLElement | null = null;
    const arrive = () => {
      const section = hash ? shown(container, `[id=${JSON.stringify(hash.slice(1))}]`) : container;
      if (!section) return;
      const heading = shown(section, hash ? 'h2, h3' : 'h1');
      if (!heading) return;
      // Lo que carga encima desplaza la sección: se vuelve a alinear.
      if (hash) section.scrollIntoView?.({ block: 'start' });
      // Solo se repite si la carga reemplazó el encabezado que tenía el foco.
      if (focused && (focused.isConnected || document.activeElement !== document.body)) return;
      heading.tabIndex = -1;
      heading.classList.add('outline-none');
      heading.focus({ preventScroll: true });
      focused = heading;
    };

    const observer = new MutationObserver(arrive);
    let timer = 0;
    const settle = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      USER_EVENTS.forEach((name) => window.removeEventListener(name, settle, true));
    };
    timer = window.setTimeout(settle, SETTLE_MS);
    USER_EVENTS.forEach((name) => window.addEventListener(name, settle, true));
    observer.observe(container, { childList: true, subtree: true });
    arrive();

    return settle;
  }, [containerRef, viewKey, hash]);
}
