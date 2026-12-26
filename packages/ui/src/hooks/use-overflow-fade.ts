'use client';

import * as React from 'react';

/**
 * Desborde (§3.8): con más contenido que ancho, `data-fade-start` / `data-fade-end` atenúan solo
 * el lado con contenido oculto; el CSS (`.iwana-tabs-fade`, globals.css) compone la máscara.
 */
export function useOverflowFade(ref: React.RefObject<HTMLElement | null>, enabled: boolean) {
  React.useEffect(() => {
    const list = ref.current;
    if (!enabled || !list) return;
    const update = () => {
      const start = list.scrollLeft > 1;
      const end = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
      list.toggleAttribute('data-fade-start', start);
      list.toggleAttribute('data-fade-end', end);
    };
    list.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    // Cada pestaña se observa también: un conteo o una fuente que llegan tarde ensanchan la fila
    // sin cambiar el tamaño de la lista, y sin esto el atenuado quedaba desactualizado.
    const observeTabs = () => {
      observer?.observe(list);
      for (const child of Array.from(list.children)) observer?.observe(child);
      update();
    };
    observeTabs();
    const mutations =
      typeof MutationObserver === 'undefined' ? null : new MutationObserver(observeTabs);
    mutations?.observe(list, { childList: true });
    return () => {
      list.removeEventListener('scroll', update);
      observer?.disconnect();
      mutations?.disconnect();
    };
  }, [ref, enabled]);
}
