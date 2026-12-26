import * as React from 'react';
import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { cn } from '../lib/utils';
import { SkeletonBlock } from '../skeleton';
import { Alert } from './Alert';
import { Badge, badgeVariants } from './Badge';
import { Button } from './Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './Card';
import { toneSurfaceVariants, toneTextVariants, type Tone } from './Tone';

/** `at-risk` → Tone `error`; `attention` → Tone `warning` (contrato DS v1.3 §7bis.3). */
export type AttentionSeverity = 'at-risk' | 'attention';

export interface AttentionRow {
  id: string;
  severity: AttentionSeverity;
  title: string;
  area: string;
  /** Destino de la fila; sin él la fila solo informa y no pinta botón. */
  href?: string | undefined;
  /** Rótulo del botón de la fila; por defecto `labels.action`. El nombre accesible es «{acción}: {asunto}». */
  actionLabel?: string | undefined;
}

export interface AttentionQueueProps {
  /** `error`: la lista entera no cargó; sin filas ni «todo al día» (contrato 2026-12-08 §3.33). */
  state: 'loading' | 'ready' | 'error';
  /** Ya ordenadas por el consumidor: `at-risk` primero. */
  rows: readonly AttentionRow[];
  /** Alguna fuente falló: nunca se afirma «todo al día». */
  partial?: boolean | undefined;
  onRetry?: (() => void) | undefined;
  /** Filas visibles antes de «Ver N más». Por defecto 4 (contrato DS v2.32, §3.33). */
  maxVisible?: number | undefined;
  title: string;
  description?: string | undefined;
  labels: {
    severity: Record<AttentionSeverity, string>;
    partial: string;
    retry: string;
    allClear: string;
    allClearHint: string;
    showMore: (hidden: number) => string;
    showLess: string;
    /** Rótulo por defecto del botón de cada fila. Por defecto «Ver». */
    action?: string | undefined;
    /** Texto del estado `error`. Por defecto «No se pudo cargar la lista». */
    loadError?: string | undefined;
    /** Lo que lee el lector junto al contador: «4 asuntos». Por defecto «asuntos». */
    countNoun?: string | undefined;
  };
  linkComponent?: React.ElementType | undefined;
  className?: string | undefined;
}

const severityTone: Record<AttentionSeverity, Tone> = { 'at-risk': 'error', attention: 'warning' };

/**
 * Cola «Requiere atención»: lo más urgente primero, tope visible y estado parcial. Una `Card` con
 * contador en `Badge` neutro (cuenta asuntos, no dice un estado) y filas `divide-y` de icono de
 * estado, texto en dos líneas y un `Button secondary sm` (contrato DS 2026-12-08 §3.5ter y §3.33).
 */
export function AttentionQueue({
  state,
  rows,
  partial = false,
  onRetry,
  maxVisible = 4,
  title,
  description,
  labels,
  linkComponent: LinkComponent = 'a',
  className,
}: AttentionQueueProps) {
  const [expanded, setExpanded] = React.useState(false);

  const header = (withCount: boolean) => (
    <CardHeader>
      <div className="min-w-0">
        <CardTitle as="h2">{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </div>
      {withCount && rows.length > 0 ? (
        <Badge variant="neutral" className="tabular-nums">
          {rows.length}
          <span className="sr-only">
            {' '}
            {/* «1 asunto», «1 alerta»: los sustantivos del contador hacen el plural con «s». */}
            {rows.length === 1
              ? (labels.countNoun ?? 'asuntos').replace(/s$/, '')
              : (labels.countNoun ?? 'asuntos')}
          </span>
        </Badge>
      ) : null}
    </CardHeader>
  );

  if (state === 'loading') {
    return (
      <Card className={className} aria-busy={true}>
        {header(false)}
        {/* Cuatro filas con la altura de una fila real (py-3 + 40 px): la cola no salta al cargar (§3.33 v2.32). */}
        <ul className="divide-y divide-line-subtle">
          {Array.from({ length: 4 }).map((_, index) => (
            <li key={index} className="px-5 py-3">
              <SkeletonBlock className="h-10 rounded-xl" />
            </li>
          ))}
        </ul>
      </Card>
    );
  }

  if (state === 'error') {
    return (
      <Card className={className}>
        {header(false)}
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <p role="alert" className="text-sm font-medium text-error-700 dark:text-error-400">
            {labels.loadError ?? 'No se pudo cargar la lista'}
          </p>
          {onRetry ? (
            <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
              {labels.retry}
            </Button>
          ) : null}
        </CardContent>
      </Card>
    );
  }

  const hidden = Math.max(0, rows.length - maxVisible);
  const visibleRows = expanded ? rows : rows.slice(0, maxVisible);

  return (
    <Card className={className}>
      {header(true)}
      {partial ? (
        <CardContent className="pb-0">
          <Alert variant="warning" live="polite">
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              <p className="font-medium">{labels.partial}</p>
              {onRetry ? (
                <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
                  {labels.retry}
                </Button>
              ) : null}
            </div>
          </Alert>
        </CardContent>
      ) : null}

      {rows.length === 0 ? (
        partial ? null : (
          <CardContent className="flex items-center gap-3">
            <span
              className={cn(
                badgeVariants({ variant: 'lime' }),
                'size-9 shrink-0 justify-center rounded-xl p-0',
              )}
            >
              <CheckCircle2 className="size-4" aria-hidden={true} />
            </span>
            <div>
              <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                {labels.allClear}
              </p>
              <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {labels.allClearHint}
              </p>
            </div>
          </CardContent>
        )
      ) : (
        <ul className={cn('divide-y divide-line-subtle', partial && 'mt-3')}>
          {visibleRows.map((row) => {
            const Icon = row.severity === 'at-risk' ? AlertTriangle : Clock;
            const tone = severityTone[row.severity];
            const action = row.actionLabel ?? labels.action ?? 'Ver';
            return (
              <li key={row.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <span
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-xl border',
                    toneSurfaceVariants({ tone }),
                    toneTextVariants({ tone }),
                  )}
                >
                  <Icon className="size-4" aria-hidden={true} />
                </span>
                <span className="min-w-0 flex-1 basis-40">
                  <span className="block text-sm font-semibold text-iwana-primary dark:text-white/90">
                    <span className="sr-only">{labels.severity[row.severity]}: </span>
                    {row.title}
                  </span>
                  <span className="block text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {row.area}
                  </span>
                </span>
                {row.href ? (
                  <Button asChild variant="secondary" size="sm">
                    <LinkComponent href={row.href} aria-label={`${action}: ${row.title}`}>
                      {action}
                    </LinkComponent>
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {hidden > 0 ? (
        <CardContent className="border-t border-line-subtle py-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setExpanded((open) => !open)}
            aria-expanded={expanded}
          >
            {expanded ? labels.showLess : labels.showMore(hidden)}
          </Button>
        </CardContent>
      ) : null}
    </Card>
  );
}
