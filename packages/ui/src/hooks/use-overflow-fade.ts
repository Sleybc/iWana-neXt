'use client';

import * as React from 'react';

/** Margen igual al degradado de `.iwana-tabs-fade`: lo activo no queda bajo la zona atenuada. */
const FADE_WIDTH = 24;

/** Mueve solo el eje horizontal del raíl: `scrollIntoView` también desplazaría la página. */
export function revealHorizontally(scroller: HTMLElement, target: Element) {
  const view = scroller.getBoundingClientRect();
  const item = target.getBoundingClientRect();
  // Sin caja (oculto o sin maquetar) no hay nada que mostrar.
  if (item.right <= item.left) return;
  if (item.left < view.left + FADE_WIDTH) {
    scroller.scrollLeft -= view.left + FADE_WIDTH - item.left;
  } else if (item.right > view.right - FADE_WIDTH) {
    scroller.scrollLeft += item.right - (view.right - FADE_WIDTH);
  }
}

/**
 * Desborde (§3.8): con más contenido que ancho, `data-fade-start` / `data-fade-end` atenúan solo
 * el lado con contenido oculto; el CSS (`.iwana-tabs-fade`, globals.css) compone la máscara.
 *
 * Con `activeSelector`, lo activo queda a la vista al abrir, al cambiar `activeValue` o qué enlace
 * lleva `aria-current`, y cuando cambia el ancho.
 */
export function useOverflowFade(
  ref: React.RefObject<HTMLElement | null>,
  enabled: boolean,
  activeSelector?: string,
  activeValue?: string,
) {
  React.useEffect(() => {
    const list = ref.current;
    if (!enabled || !list) return;
    const update = () => {
      const start = list.scrollLeft > 1;
      const end = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
      list.toggleAttribute('data-fade-start', start);
      list.toggleAttribute('data-fade-end', end);
    };
    const reveal = () => {
      const active = activeSelector ? list.querySelector(activeSelector) : null;
      if (active) revealHorizontally(list, active);
      update();
    };
    list.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reveal);
    // Cada pestaña se observa también: un conteo o una fuente que llegan tarde ensanchan la fila
    // sin cambiar el tamaño de la lista, y sin esto el atenuado quedaba desactualizado.
    const observeTabs = () => {
      observer?.observe(list);
      for (const child of Array.from(list.children)) observer?.observe(child);
      reveal();
    };
    observeTabs();
    // En los enlaces de ruta (`TabsNav`) lo activo cambia solo por atributo, p. ej. con «atrás».
    // De la lista de hijos interesa la propia; los cambios más adentro no desplazan nada.
    const mutations =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver((records) => {
            if (records.some((record) => record.type === 'attributes' || record.target === list))
              observeTabs();
          });
    mutations?.observe(list, { childList: true, subtree: true, attributeFilter: ['aria-current'] });
    return () => {
      list.removeEventListener('scroll', update);
      observer?.disconnect();
      mutations?.disconnect();
    };
  }, [ref, enabled, activeSelector, activeValue]);
}
