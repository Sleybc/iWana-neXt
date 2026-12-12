'use client';

import * as React from 'react';
import { RotateCcw, ShieldAlert } from 'lucide-react';
import { cn } from '../lib/utils';
import { Button } from './Button';

/** Página de estado (contrato DS 2026-12-08 §3.17): error, no encontrada y sin permiso. */
export type StatusPageKind = 'error' | 'not-found' | 'forbidden';

// Textos de la lámina sin «Tus datos están a salvo»: un `error.tsx` genérico no puede prometerlo.
// Cada módulo los revisa con `system-vocabulary-review` y puede sobrescribirlos.
const defaultCopy: Record<StatusPageKind, { title: string; description: string }> = {
  error: {
    title: 'Algo salió mal',
    description: 'No pudimos cargar esta pantalla. Inténtalo de nuevo o vuelve al inicio.',
  },
  'not-found': {
    title: 'No encontramos esta página',
    description: 'La dirección puede estar mal escrita o la página ya no existe.',
  },
  forbidden: {
    title: 'No tienes permiso para ver esta página',
    description:
      'Tu rol actual no incluye esta sección. Si la necesitas, pide acceso a un administrador de tu empresa.',
  },
};

export interface StatusPageProps {
  kind: StatusPageKind;
  title?: string;
  description?: string;
  /** Solo `kind="error"`: llama a `reset` de Next. Sin él no se pinta «Reintentar». */
  onRetry?: () => void;
  retryLabel?: string;
  homeHref: string;
  homeLabel?: string;
  /** Componente de enlace de la app (`next/link`); por defecto `<a>`. */
  linkComponent?: React.ElementType;
  className?: string;
}

export function StatusPage({
  kind,
  title = defaultCopy[kind].title,
  description = defaultCopy[kind].description,
  onRetry,
  retryLabel = 'Reintentar',
  homeHref,
  homeLabel = 'Volver al inicio',
  linkComponent: LinkComponent = 'a',
  className,
}: StatusPageProps) {
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const isError = kind === 'error';

  // Al montar el foco va al `h1` para que el lector anuncie el cambio de pantalla.
  React.useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <div className={cn('flex flex-col items-center gap-3 px-6 py-10 text-center', className)}>
      {kind === 'forbidden' ? (
        <ShieldAlert
          aria-hidden="true"
          className="size-10 text-iwana-neutral-600 [stroke-width:1.5] dark:text-iwana-neutral-400"
        />
      ) : (
        <span
          aria-hidden="true"
          className="grid size-12 place-items-center rounded-xl bg-iwana-secondary text-base font-semibold text-iwana-primary"
        >
          iW
        </span>
      )}
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="text-2xl font-semibold text-iwana-primary outline-none dark:text-white/90"
      >
        {title}
      </h1>
      <p className="max-w-md text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {description}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {isError && onRetry ? (
          <Button type="button" onClick={onRetry}>
            <RotateCcw aria-hidden="true" />
            {retryLabel}
          </Button>
        ) : null}
        <Button asChild variant={isError && onRetry ? 'secondary' : 'primary'}>
          <LinkComponent href={homeHref}>{homeLabel}</LinkComponent>
        </Button>
      </div>
    </div>
  );
}
