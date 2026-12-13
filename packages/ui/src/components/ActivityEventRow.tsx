import * as React from 'react';
import { ShieldCheck } from 'lucide-react';
import { Badge } from './Badge';
import {
  LifecycleTimelineItem,
  lifecycleRowClassName,
  type LifecycleTone,
} from './LifecycleTimeline';
import { interactiveFocusClassName } from '../focus';
import { cn } from '../lib/utils';

/**
 * Fila de actividad (contrato DS 2026-12-08 §3.26 «`ActivityEventRow`», v2.34): una sola pieza para
 * la campana, el Inicio y el historial. Presentacional: el mapa acción → icono, tono y etiqueta NO vive
 * aquí, lo resuelve la app (`audit-vocabulary` / `platform-audit-vocabulary`) y llega ya en el modelo.
 * Nunca recibe IP, valores anteriores o nuevos, agente de usuario ni identificadores.
 */
export type ActivityTone = LifecycleTone;

export interface ActivityEventRowProps {
  /** Tono del mapa de la app; refuerza el icono, no lo sustituye (§3.11). */
  tone: ActivityTone;
  /** Icono del mapa de la app (decorativo; la pastilla lo dimensiona a 20 px). */
  icon: React.ReactNode;
  /** «Acción · entidad» ya con etiquetas visibles («Actualización · suscriptor»); nunca un enum crudo. */
  summary: string;
  /** Persona que hizo el cambio. Sin actor identificado se omite: no se escribe «Desconocido». */
  actor?: string | undefined;
  /** Valor del atributo `datetime` de `<time>` (ISO, `AAAA-MM-DDThh:mm`). */
  dateTime: string;
  /** Hora ya formateada por la app: relativa en la campana y el Inicio («hace 12 minutos»). */
  timeLabel: string;
  /**
   * Ruta interna a la ficha, solo si la app la tiene como segura. Aquí se vuelve a validar: una ruta
   * que no empiece por `/` (o sea `//`, `/\`) se descarta y el resumen queda como texto plano.
   */
  href?: string | undefined;
  /** Destino para el lector de pantalla («ver suscriptor»); se lee tras el resumen. */
  hrefLabel?: string | undefined;
  /** Consulta a datos personales: `Badge neutral` con escudo dentro de la fila (§3.26). */
  personalData?: boolean | undefined;
  /** Componente de enlace de la app (p. ej. `next/link`). */
  linkComponent?: React.ElementType;
  className?: string | undefined;
}

/** Ruta interna absoluta; descarta esquemas (`javascript:`), `//host` y barras invertidas. */
export function isSafeActivityHref(href: string | undefined): href is string {
  return !!href && /^\/(?![/\\])/.test(href) && !/[\u0000-\u001f]/.test(href);
}

function ActivityEventRow({
  tone,
  icon,
  summary,
  actor,
  dateTime,
  timeLabel,
  href,
  hrefLabel,
  personalData = false,
  linkComponent: Link = 'a',
  className,
}: ActivityEventRowProps) {
  const safeHref = isSafeActivityHref(href) ? href : undefined;
  return (
    <LifecycleTimelineItem
      tabIndex={-1}
      icon={icon}
      tone={tone}
      className={cn(interactiveFocusClassName, className)}
    >
      {safeHref ? (
        <Link
          href={safeHref}
          className={cn(
            'rounded-sm text-sm font-semibold whitespace-normal text-iwana-primary underline [overflow-wrap:anywhere] dark:text-white/90',
            interactiveFocusClassName,
          )}
        >
          {summary}
          {hrefLabel ? <span className="sr-only">, {hrefLabel}</span> : null}
        </Link>
      ) : (
        <p className="text-sm font-semibold text-iwana-primary [overflow-wrap:anywhere] dark:text-white/90">
          {summary}
        </p>
      )}
      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {actor ? (
          <>
            <span className="[overflow-wrap:anywhere]">{actor}</span>
            <span aria-hidden="true">·</span>
          </>
        ) : null}
        <time dateTime={dateTime}>{timeLabel}</time>
        {personalData ? (
          <Badge variant="neutral">
            <ShieldCheck aria-hidden="true" className="size-3.5" />
            Datos personales
          </Badge>
        ) : null}
      </p>
    </LifecycleTimelineItem>
  );
}

/** Fila de esqueleto `aria-hidden`: círculo `size-8` y dos barras (`h-4 w-44`, `h-3 w-32`). */
function ActivityEventRowSkeleton({ className }: { className?: string | undefined }) {
  return (
    <li aria-hidden="true" className={cn(lifecycleRowClassName, className)}>
      <span className="size-8 animate-pulse rounded-full bg-iwana-neutral-100 motion-reduce:animate-none dark:bg-dark-surface-4" />
      <div className="flex min-w-0 flex-col gap-2 pt-1">
        <span className="h-4 w-44 max-w-full animate-pulse rounded-full bg-iwana-neutral-100 motion-reduce:animate-none dark:bg-dark-surface-4" />
        <span className="h-3 w-32 max-w-full animate-pulse rounded-full bg-iwana-neutral-100 motion-reduce:animate-none dark:bg-dark-surface-4" />
      </div>
    </li>
  );
}

export { ActivityEventRow, ActivityEventRowSkeleton };
