'use client';

import { useEffect, useState } from 'react';
import { tabbableIn } from '../lib/focus-trap';

/**
 * WCAG 2.1.1: dice si una zona que desplaza necesita ser enfocable porque desborda y no tiene nada
 * alcanzable con Tab. El contenido puede llegar sin re-renderizar al dueño, de ahí el
 * `MutationObserver`. Devuelve el `ref` de la zona y la respuesta.
 */
export function useKeyboardScroll(): [(node: HTMLDivElement | null) => void, boolean] {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [needsFocus, setNeedsFocus] = useState(false);

  useEffect(() => {
    if (!node) return;
    const measure = () => {
      // Con la zona inerte `tabbableIn` descarta todo: se conserva la última respuesta.
      if (node.closest('[inert]')) return;
      // `tabbableIn` mira solo descendientes: la propia zona no cuenta.
      setNeedsFocus(node.scrollHeight > node.clientHeight && tabbableIn(node).length === 0);
    };
    measure();
    const mutations = new MutationObserver(measure);
    mutations.observe(node, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    resize?.observe(node);
    return () => {
      mutations.disconnect();
      resize?.disconnect();
    };
  }, [node]);

  return [setNode, needsFocus];
}
