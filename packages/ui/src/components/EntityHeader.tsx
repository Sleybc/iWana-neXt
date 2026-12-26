import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '../lib/utils';
import { SkeletonBlock } from '../skeleton';
import { Avatar } from './Avatar';

/**
 * Cabecera de ficha (contrato DS 2026-12-08 §3.14 «EntityHeader»): migas, baldosa con iniciales,
 * nombre como `h1`, estado, subtítulo, metadatos y acciones. La pantalla compone los `Badge`, los
 * botones y sus menús (una `primary` y «Más acciones»; abrir un menú cierra el otro, §3.10) y omite
 * la acción para la que no hay permiso. `compact` es la variante de side peek (propuesta del
 * DS-OWNER, por verificar al construir el peek): sin migas, subtítulo ni metadatos.
 */
export interface EntityHeaderCrumb {
  label: string;
  /** Sin `href` es la miga actual (`aria-current="page"`); debe ser la última. */
  href?: string;
}

export interface EntityHeaderProps {
  /** Nombre de la entidad; da las iniciales de la baldosa. Nunca un nombre inventado. */
  name: string;
  /** `h1` de la página (defecto); en un peek, el nivel que corresponda al orden de la pantalla. */
  headingLevel?: 1 | 2 | 3;
  /** Para dar el foco al nombre al llegar a la ficha (`tabIndex={-1}`). */
  headingRef?: React.Ref<HTMLHeadingElement>;
  /** `Badge` del estado, junto al nombre. Nunca solo color. */
  status?: React.ReactNode;
  /** Tipo y segmento en una línea («Persona natural · Residencial»). */
  subtitle?: React.ReactNode;
  breadcrumbs?: readonly EntityHeaderCrumb[];
  /** Fila de metadatos: chips de etiqueta (`Badge neutral size="md"`), «Editar etiquetas», pares. */
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  avatarUrl?: string | null;
  compact?: boolean;
  /** Skeleton con la forma de la cabecera. El error lo pinta la pantalla con `ErrorState`. */
  loading?: boolean;
  /** Componente de enlace de la app (`next/link`); por defecto `<a>`. */
  linkComponent?: React.ElementType;
  className?: string;
}

// `inline-flex items-center pointer-coarse:min-h-11`: objetivo táctil de 44 px, como el `Button link` suelto (v2.35, E3c).
const linkClassName =
  'inline-flex items-center rounded-sm pointer-coarse:min-h-11 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-iwana-neutral-50 dark:focus-visible:ring-offset-dark-surface';

export function EntityHeader({
  name,
  headingLevel,
  headingRef,
  status,
  subtitle,
  breadcrumbs,
  meta,
  actions,
  avatarUrl,
  compact = false,
  loading = false,
  linkComponent: LinkComponent = 'a',
  className,
}: EntityHeaderProps) {
  const Heading = `h${headingLevel ?? (compact ? 2 : 1)}` as 'h1' | 'h2' | 'h3';
  const nameId = React.useId();

  if (loading) {
    return (
      <div role="status" className={cn('flex flex-col gap-4', className)}>
        <span className="sr-only">Cargando…</span>
        <div
          aria-hidden="true"
          className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3"
        >
          <div className="flex min-w-0 flex-1 basis-96 items-start gap-4">
            <SkeletonBlock className={compact ? 'size-9 rounded-xl' : 'size-12'} />
            <div className="flex-1 space-y-2">
              <SkeletonBlock className="h-7 w-2/5 rounded-md" />
              {compact ? null : <SkeletonBlock className="h-4 w-1/4 rounded-md" />}
            </div>
          </div>
          <div className="flex items-center gap-2 max-sm:w-full">
            <SkeletonBlock className="h-10 w-28 rounded-xl" />
            <SkeletonBlock className="h-10 w-28 rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <header className={cn('flex flex-col gap-4', className)}>
      {!compact && breadcrumbs && breadcrumbs.length > 0 ? (
        <nav aria-label="Ruta de navegación">
          <ol className="flex flex-wrap items-center gap-2 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {breadcrumbs.map((crumb, index) => (
              <li key={`${index}-${crumb.label}`} className="flex items-center gap-2">
                {index > 0 ? <ChevronRight aria-hidden="true" className="size-3" /> : null}
                {crumb.href ? (
                  <LinkComponent href={crumb.href} className={linkClassName}>
                    {crumb.label}
                  </LinkComponent>
                ) : (
                  <span
                    aria-current="page"
                    className="font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300"
                  >
                    {crumb.label}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </nav>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-96 items-start gap-4">
          <Avatar
            shape="tile"
            size={compact ? 'md' : 'lg'}
            name={name}
            avatarUrl={avatarUrl}
            labelledById={nameId}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Heading
                id={nameId}
                ref={headingRef}
                tabIndex={-1}
                className={cn(
                  'font-semibold break-words text-iwana-primary outline-none dark:text-white/90',
                  compact ? 'text-lg' : 'text-2xl',
                )}
              >
                {name}
              </Heading>
              {status}
              {/* v2.35 (E3a): el subtítulo va en la fila del nombre y el estado; envuelve si no cabe. */}
              {!compact && subtitle != null ? (
                <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {subtitle}
                </p>
              ) : null}
            </div>
            {!compact && meta != null ? (
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">{meta}</div>
            ) : null}
          </div>
        </div>
        {actions != null ? (
          <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2 max-sm:w-full max-sm:*:flex-1">
            {actions}
          </div>
        ) : null}
      </div>
    </header>
  );
}
