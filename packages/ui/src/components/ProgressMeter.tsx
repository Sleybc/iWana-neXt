import { cn } from '../lib/utils';

interface DimensionBadgeProps {
  label: string;
  value: number;
}

interface ProgressMeterProps {
  /** Valor general 0–100 */
  value: number;
  /** Texto visible que describe qué se está midiendo. */
  label?: string;
  /** Nombre accesible de la barra; por defecto usa `label`. */
  ariaLabel?: string;
  /** Desglose por dimensión (opcional) */
  dimensions?: DimensionBadgeProps[];
  /**
   * Solo la barra (h-2), sin rótulo ni porcentaje visibles, para celdas densas donde la cifra ya
   * se lee al lado. El nombre accesible sigue siendo `ariaLabel` o `label` con el porcentaje.
   */
  compact?: boolean;
  /**
   * `error` (§3.41.14, carga sobre la capacidad): relleno liso `error-600` (oscuro `error-400`),
   * sin degradado. El tono no basta solo: va con texto («· sobrecarga») y `valueText`.
   */
  tone?: 'default' | 'error';
  /** Texto de `aria-valuetext` («sobre la capacidad»); sin él el lector dice el porcentaje. */
  valueText?: string;
  className?: string;
}

/**
 * ProgressMeter — barra de avance (contrato DS 2026-12-08 §3.5bis, v2.28).
 * - Pista `iwana-neutral-200` (oscuro `dark-surface-4`) con borde `line-control`: sin borde la pista
 *   mide 1,27:1 contra la tarjeta (riesgo 282).
 * - Relleno: degradado `--chart-1` → `--chart-2` en claro (único uso del degradado azul→lima);
 *   en oscuro, `--chart-1` liso: el lima no aporta y `--chart-3` no llega a 3:1 sobre la pista.
 * - Porcentaje grande en verde lima accesible (secondary-700).
 */
function ProgressMeter({
  value,
  label = 'Progreso',
  ariaLabel,
  dimensions,
  compact = false,
  tone = 'default',
  valueText,
  className,
}: ProgressMeterProps) {
  const pct = Math.max(0, Math.min(100, value));
  const bar = (
    <progress
      className={cn(
        'w-full appearance-none overflow-hidden rounded-full border border-line-control',
        '[&::-webkit-progress-bar]:bg-iwana-neutral-200 dark:[&::-webkit-progress-bar]:bg-dark-surface-4',
        tone === 'error'
          ? [
              '[&::-webkit-progress-value]:bg-error-600 [&::-moz-progress-bar]:bg-error-600',
              'dark:[&::-webkit-progress-value]:bg-error-400 dark:[&::-moz-progress-bar]:bg-error-400',
            ]
          : [
              '[&::-webkit-progress-value]:bg-linear-to-r [&::-webkit-progress-value]:from-(--chart-1) [&::-webkit-progress-value]:to-(--chart-2)',
              '[&::-moz-progress-bar]:bg-linear-to-r [&::-moz-progress-bar]:from-(--chart-1) [&::-moz-progress-bar]:to-(--chart-2)',
              'dark:[&::-webkit-progress-value]:bg-none dark:[&::-webkit-progress-value]:bg-(--chart-1)',
              'dark:[&::-moz-progress-bar]:bg-none dark:[&::-moz-progress-bar]:bg-(--chart-1)',
            ],
        compact ? 'block h-2' : 'block h-3',
      )}
      aria-label={ariaLabel ?? `${label}: ${pct}%`}
      aria-valuetext={valueText}
      value={pct}
      max={100}
    />
  );

  if (compact) {
    // §3.5bis: el hueco `visual` es flex; sin ancho propio la barra compact colapsa a ~2 px.
    return <div className={cn('w-full', className)}>{bar}</div>;
  }

  return (
    <div className={cn('space-y-4', className)}>
      <div className="mb-1 flex items-end justify-between gap-4">
        <span className="text-sm font-semibold text-iwana-primary dark:text-white/90">{label}</span>
        <span className="text-[2rem] leading-none font-bold tracking-tight text-iwana-secondary-700 dark:text-iwana-secondary-400">
          {pct}%
        </span>
      </div>

      {bar}

      {dimensions && dimensions.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-x-5 gap-y-2 text-xs">
          {dimensions.map((dim) => (
            <span
              key={dim.label}
              className={cn(
                'flex items-center gap-1',
                dim.value === 100
                  ? 'font-medium text-iwana-secondary-700 dark:text-iwana-secondary-400'
                  : 'text-iwana-neutral-700 dark:text-iwana-neutral-400',
              )}
            >
              {dim.value === 100 ? (
                <svg
                  className="size-4 shrink-0"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    fillRule="evenodd"
                    d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z"
                    clipRule="evenodd"
                  />
                </svg>
              ) : (
                <svg
                  className="size-4 shrink-0"
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden="true"
                >
                  <circle cx="10" cy="10" r="7.5" />
                </svg>
              )}
              {dim.label}: {dim.value}%
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export { ProgressMeter };
