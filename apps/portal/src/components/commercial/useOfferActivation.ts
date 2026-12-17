'use client';

import { useEffect, useState, type RefObject } from 'react';
import { ApiError } from '@/lib/api-client';

interface OfferActivationOptions {
  /** `true` si el sustantivo es femenino (promoción). */
  feminine: boolean;
  /** «combo» o «promoción». */
  noun: string;
  setActive: (id: string, isActive: boolean) => Promise<unknown>;
  /** Relee el listado sin vaciarlo, para que los botones de las filas conserven el foco. */
  refresh: () => Promise<void>;
  onSuccess: (message: string) => void;
  /** Destino del foco si la fila ya no está en el listado (p. ej. filtrada por estado). */
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

function focusToggle(id: string, fallback: RefObject<HTMLElement | null>) {
  const buttons = Array.from(document.querySelectorAll<HTMLElement>(`[data-offer-toggle="${id}"]`));
  // Tabla y tarjetas conviven en el DOM; el foco va al que se ve.
  const visible = buttons.find((button) => button.getClientRects().length > 0) ?? buttons[0];
  (visible ?? fallback.current)?.focus();
}

/**
 * «Desactivar» con confirmación y «Activar» sin ella (contrato DS §3.40): nunca muestra el mensaje
 * del servidor, y al terminar devuelve el foco al botón de estado de la fila.
 */
export function useOfferActivation({
  feminine,
  noun,
  setActive,
  refresh,
  onSuccess,
  fallbackFocusRef,
}: OfferActivationOptions) {
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [focusAfterRefreshId, setFocusAfterRefreshId] = useState<string | null>(null);

  useEffect(() => {
    if (!focusAfterRefreshId || busyId === focusAfterRefreshId) return;
    const frame = window.requestAnimationFrame(() => {
      focusToggle(focusAfterRefreshId, fallbackFocusRef);
      setFocusAfterRefreshId(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [busyId, fallbackFocusRef, focusAfterRefreshId]);

  const Noun = noun.charAt(0).toUpperCase() + noun.slice(1);
  const failure = (verb: string, cause: unknown) => {
    if (
      cause instanceof ApiError &&
      cause.status === 409 &&
      cause.code === 'PROMOTION_USES_EXHAUSTED'
    ) {
      return 'Esta promoción agotó sus usos y no se puede activar.';
    }
    return cause instanceof ApiError && cause.status === 403
      ? `No tienes permiso para ${verb} ${feminine ? 'la' : 'el'} ${noun}.`
      : `No pudimos ${verb} ${feminine ? 'la' : 'el'} ${noun}. Inténtalo de nuevo.`;
  };

  const run = async (id: string, name: string, isActive: boolean) => {
    setBusyId(id);
    setError(null);
    try {
      await setActive(id, isActive);
      setTarget(null);
      onSuccess(
        isActive
          ? `${Noun} ${feminine ? 'activada' : 'activado'}: ${name}.`
          : `${Noun} ${feminine ? 'desactivada' : 'desactivado'}: ${name}. Se puede volver a activar.`,
      );
      await refresh();
      setFocusAfterRefreshId(id);
    } catch (cause) {
      setError(failure(isActive ? 'activar' : 'desactivar', cause));
    } finally {
      setBusyId(null);
    }
  };

  return {
    target,
    busyId,
    error,
    clearError: () => setError(null),
    requestDeactivate: (id: string, name: string) => {
      setError(null);
      setTarget({ id, name });
    },
    cancelDeactivate: () => {
      setTarget(null);
      setError(null);
    },
    confirmDeactivate: () => {
      if (target) void run(target.id, target.name, false);
    },
    activate: (id: string, name: string) => void run(id, name, true),
  };
}
