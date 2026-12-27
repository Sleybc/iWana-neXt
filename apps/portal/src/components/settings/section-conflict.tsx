'use client';

import { forwardRef, useCallback, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import type { FieldValues, UseFormReturn } from 'react-hook-form';
import { SECTION_CHANGED } from '@iwana/shared';
import { Alert, AlertDescription, AlertTitle, Button } from '@iwana/ui';
import { SECTION_CHANGED_COPY } from './mod00-settings-labels';
import { useRevealAlert } from './use-reveal-alert';

interface SectionChangedAlertProps {
  title: string;
  reloading: boolean;
  /** Por qué no se pudo cargar la versión actual. */
  problem?: string | null | undefined;
  text?: string | undefined;
  onReload: () => void;
}

/** Aviso de edición simultánea (spec 2026-12-26 §15). */
export const SectionChangedAlert = forwardRef<HTMLDivElement, SectionChangedAlertProps>(
  function SectionChangedAlert(
    { title, reloading, problem, text = SECTION_CHANGED_COPY.text, onReload },
    ref,
  ) {
    return (
      <Alert
        ref={ref}
        tabIndex={-1}
        variant="warning"
        live="assertive"
        icon={<TriangleAlert />}
        action={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={reloading}
            onClick={onReload}
          >
            {SECTION_CHANGED_COPY.action}
          </Button>
        }
      >
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>
          {text}
          {problem ? ` ${problem}` : ''}
        </AlertDescription>
      </Alert>
    );
  },
);

/** `code` y `status` del `ApiError`, sin exigir la clase. */
function errorField(error: unknown, field: 'code' | 'status'): unknown {
  return typeof error === 'object' && error !== null
    ? (error as Record<string, unknown>)[field]
    : undefined;
}

/** Estado del conflicto de una sección; `alert` son las props de `SectionChangedAlert`. */
export function useSectionConflict() {
  const [hasConflict, setHasConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ref = useRevealAlert(hasConflict);

  const clear = useCallback(() => {
    setHasConflict(false);
    setProblem(null);
  }, []);

  /** `true` si el error es el 409 de edición simultánea; los demás siguen su camino. */
  function report(error: unknown): boolean {
    if (errorField(error, 'code') !== SECTION_CHANGED) return false;
    setProblem(null);
    setHasConflict(true);
    return true;
  }

  /** `load` devuelve un motivo si ya no hay nada que cargar; el aviso y el borrador se quedan. */
  async function reload(load: () => Promise<string | void>, goneMessage?: string) {
    setReloading(true);
    setProblem(null);
    try {
      const gone = await load();
      if (gone) setProblem(gone);
      else clear();
    } catch (error) {
      setProblem(
        goneMessage && errorField(error, 'status') === 404
          ? goneMessage
          : SECTION_CHANGED_COPY.reloadFailed,
      );
    } finally {
      setReloading(false);
    }
  }

  return {
    hasConflict,
    blockedReason: hasConflict ? SECTION_CHANGED_COPY.blocked : null,
    report,
    reload,
    clear,
    alert: { ref, reloading, problem },
  };
}

/** Pasa el formulario a la versión vigente: lo que la persona tocó (frente a `base`) se conserva. */
export function rebaseForm<T extends FieldValues>(
  form: Pick<UseFormReturn<T>, 'getValues' | 'reset'>,
  base: T,
  latest: T,
) {
  const draft = form.getValues();
  const merged: T = { ...latest };
  for (const key of Object.keys(latest) as (keyof T)[]) {
    if (JSON.stringify(draft[key]) !== JSON.stringify(base[key])) merged[key] = draft[key];
  }
  // Primero la base nueva y luego los valores con un segundo `reset`: tras un `reset`, `setValue`
  // ya no repinta las filas de `useFieldArray`.
  form.reset(latest);
  form.reset(merged, { keepDefaultValues: true });
}

/** Por clave: cada una que la persona marcó o quitó frente a `base` se conserva sobre lo vigente. */
export function mergeKeys<T>(
  base: ReadonlyArray<T>,
  current: ReadonlyArray<T>,
  latest: ReadonlyArray<T>,
): T[] {
  return [
    ...latest.filter((key) => !base.includes(key) || current.includes(key)),
    ...current.filter((key) => !base.includes(key) && !latest.includes(key)),
  ];
}
