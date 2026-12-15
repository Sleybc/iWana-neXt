'use client';

import * as React from 'react';

export interface AnchoredMenuOptions {
  open: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  /** Ancho fijo; sin él, el del ancla (nunca menos de 160 px ni más que el viewport menos 1 rem). */
  width?: number | undefined;
  align?: 'start' | 'center' | 'end' | undefined;
  maxHeight?: string | undefined;
  /** Cualquier cambio de este valor recalcula la posición (p. ej. el número de opciones). */
  recomputeKey?: unknown;
}

/**
 * Posición de una lista anclada a un campo (§3.10): `fixed`, bajo el ancla o encima si abajo no hay
 * 220 px, siempre dentro del viewport. La comparten `Select` y `Combobox`; `null` mientras está cerrada.
 */
export function useAnchoredMenuStyle({
  open,
  anchorRef,
  width,
  align = 'start',
  maxHeight,
  recomputeKey,
}: AnchoredMenuOptions): React.CSSProperties | null {
  const [style, setStyle] = React.useState<React.CSSProperties | null>(null);

  React.useLayoutEffect(() => {
    if (!open) {
      setStyle(null);
      return;
    }

    const update = () => {
      const anchor = anchorRef.current;
      if (!anchor) {
        return;
      }

      const rect = anchor.getBoundingClientRect();
      const gap = 8;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const resolvedWidth = Math.max(
        width ?? 160,
        Math.min(width ?? rect.width, viewportWidth - 16),
      );
      const preferredLeft =
        align === 'center'
          ? rect.left + (rect.width - resolvedWidth) / 2
          : align === 'end'
            ? rect.right - resolvedWidth
            : rect.left;
      const left = Math.min(
        Math.max(preferredLeft, 8),
        Math.max(8, viewportWidth - resolvedWidth - 8),
      );
      const spaceBelow = viewportHeight - rect.bottom - gap;
      const spaceAbove = rect.top - gap;
      const placeAbove = spaceBelow < 220 && spaceAbove > spaceBelow;

      setStyle({
        position: 'fixed',
        left,
        width: resolvedWidth,
        // Capa popover (ADR-075): debe pintar sobre overlays/modales (--z-modal).
        zIndex: 'var(--z-popover)',
        maxHeight: maxHeight ?? '38vh',
        ...(placeAbove
          ? { bottom: Math.max(gap, viewportHeight - rect.top + gap) }
          : { top: rect.bottom + gap }),
      });
    };

    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, anchorRef, width, align, maxHeight, recomputeKey]);

  return style;
}
