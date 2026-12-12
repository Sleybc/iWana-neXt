'use client';

import * as React from 'react';
import { cn } from '../lib/utils';
import { Alert, AlertTitle } from './Alert';

/**
 * Resumen de errores de un formulario de página (contrato DS 2026-12-08 §3.13 «FormErrorSummary»).
 * `Alert error` dentro del `<form>`, sobre la primera sección. **No es `role="alert"`**: es un
 * `group` con nombre al que la pantalla da el foco (`ref`) al enviar con dos o más errores; el foco
 * es el mecanismo de anuncio y una región viva lo leería dos veces. Solo existe tras un intento de
 * envío y con ≥ 2 errores; con menos se oculta y se vacía. React no toca el DOM si el contenido no
 * cambia, así que mientras el usuario corrige solo se reescribe lo que cambió.
 */
export interface FormErrorSummaryItem {
  /** `id` del control: el ancla le da el foco. */
  fieldId: string;
  /** Etiqueta del campo, tal como la ve el usuario. */
  label: string;
  message: string;
}

export interface FormErrorSummaryProps {
  errors: readonly FormErrorSummaryItem[];
  /** Hubo un intento de envío; el error por blur nunca abre el resumen. */
  attempted: boolean;
  /** Para dar el foco al enviar con ≥ 2 errores. */
  ref?: React.Ref<HTMLDivElement> | undefined;
  className?: string;
}

const anchorClassName =
  'rounded-sm font-medium underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-iwana-neutral-50 dark:focus-visible:ring-offset-dark-surface';

export function FormErrorSummary({ errors, attempted, ref, className }: FormErrorSummaryProps) {
  const titleId = React.useId();
  const visible = attempted && errors.length >= 2;

  return (
    <Alert
      ref={ref}
      variant="error"
      role="group"
      aria-labelledby={titleId}
      tabIndex={-1}
      hidden={!visible}
      className={cn(
        'focus:ring-2 focus:ring-focus focus:ring-offset-2 focus:ring-offset-iwana-neutral-50 focus:outline-none dark:focus:ring-offset-dark-surface',
        className,
      )}
    >
      {visible ? (
        <>
          <AlertTitle id={titleId}>Hay {errors.length} campos por corregir</AlertTitle>
          <ul className="mt-2 space-y-1">
            {errors.map((error) => (
              <li key={error.fieldId}>
                <a
                  href={`#${error.fieldId}`}
                  className={anchorClassName}
                  onClick={(event) => {
                    event.preventDefault();
                    document.getElementById(error.fieldId)?.focus();
                  }}
                >
                  {error.label}
                </a>
                : {error.message}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Alert>
  );
}
