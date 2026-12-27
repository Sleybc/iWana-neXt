import * as React from 'react';
import { interactiveFocusClassName } from '../focus';
import { cn } from '../lib/utils';

/**
 * «Antes → Después» (spec MOD00 2026-12-26 §13): los cambios sin guardar y su efecto, pensado para
 * `FormActionBar summary`. Sin cambios ni error no se ve; el contenedor `alert` queda montado.
 */
export interface ChangeSummaryProps {
  items: readonly { id: string; label: string; before: string; after: string }[];
  /** Consecuencia de guardar; un salto de línea separa frases. */
  effect?: string | undefined;
  /** Error de validación; queda fuera del desplazamiento. */
  error?: string | undefined;
  /** `id` del error, para el `aria-describedby` de la acción principal. */
  errorId: string;
}

const shown = (value: string) => value.trim() || 'Sin definir';

export function ChangeSummary({ items, effect, error, errorId }: ChangeSummaryProps) {
  const titleId = React.useId();
  return (
    <>
      {items.length > 0 ? (
        <div className="mb-3 rounded-xl bg-iwana-surface-soft p-2 text-sm dark:bg-dark-surface-3">
          <p id={titleId} className="px-1 font-semibold text-iwana-primary dark:text-white/90">
            Antes → Después
          </p>
          <div
            role="group"
            aria-labelledby={titleId}
            tabIndex={0}
            className={cn(
              'max-h-[28dvh] overflow-y-auto rounded-lg p-1 text-iwana-neutral-800 dark:text-iwana-neutral-300',
              interactiveFocusClassName,
              'focus-visible:ring-inset focus-visible:ring-offset-0',
            )}
          >
            <dl className="flex flex-col gap-1">
              {items.map((item) => (
                <div key={item.id} className="flex flex-wrap gap-x-2">
                  <dt className="font-medium">{item.label}:</dt>
                  <dd className="min-w-0 break-words">
                    <span className="sr-only">antes </span>
                    <del className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      {shown(item.before)}
                    </del>
                    <span aria-hidden="true"> → </span>
                    <span className="sr-only">, ahora </span>
                    <ins className="font-semibold no-underline">{shown(item.after)}</ins>
                  </dd>
                </div>
              ))}
            </dl>
            {effect ? <p className="mt-2 whitespace-pre-line">{effect}</p> : null}
          </div>
        </div>
      ) : null}
      <div
        id={errorId}
        role="alert"
        className="mb-2 text-sm font-medium text-error-700 empty:sr-only dark:text-error-400"
      >
        {error}
      </div>
    </>
  );
}
