'use client';

import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { useDeferredInitialFocus } from '@iwana/ui';

/**
 * Al abrir un modo de creación, muestra la cabecera completa (con `scroll-mt-24` queda bajo el
 * submenú fijo) y enfoca su título.
 */
export function useCreateModeTitleFocus() {
  const headerRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const scheduleFocus = useDeferredInitialFocus();

  useEffect(() => {
    headerRef.current?.scrollIntoView?.({ block: 'start' });
    return scheduleFocus(titleRef.current);
  }, [scheduleFocus]);

  return { headerRef, titleRef };
}

/** Devuelve el foco al botón que abrió el modo de creación cuando reaparece el listado. */
export function useReturnFocusOnInbox(isInbox: boolean) {
  const pendingRef = useRef<RefObject<HTMLElement | null> | null>(null);
  const scheduleFocus = useDeferredInitialFocus();

  useEffect(() => {
    if (!isInbox || !pendingRef.current) return;
    const target = pendingRef.current.current;
    pendingRef.current = null;
    target?.scrollIntoView?.({ block: 'nearest' });
    return scheduleFocus(target);
  }, [isInbox, scheduleFocus]);

  return useCallback((target: RefObject<HTMLElement | null>) => {
    pendingRef.current = target;
  }, []);
}
