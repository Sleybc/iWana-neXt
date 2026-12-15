// apps/portal/src/components/shared/metric-sparkline.tsx

/**
 * Una serie sin variación (incluso toda en cero) o de menos de dos puntos no dice nada: no se dibuja.
 * Es la única comprobación; la pantalla que decide un respaldo la reutiliza.
 */
export function hasSeriesVariation(values: readonly number[]): boolean {
  return values.length >= 2 && new Set(values).size >= 2;
}

// atajo: SVG propio de 72 x 28 px; se retira cuando exista `Sparkline` en `@iwana/ui` (contrato §3.5bis).
export function MetricSparkline({ values }: { values: readonly number[] }) {
  if (!hasSeriesVariation(values)) return null;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const range = max - min || 1;
  const width = 72;
  const height = 28;
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width;
      const y = height - ((value - min) / range) * (height - 2) - 1;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="mt-2 h-7 w-[4.5rem] text-iwana-primary dark:text-iwana-primary-200"
      aria-hidden={true}
      data-testid="portal-metric-sparkline"
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={points}
      />
    </svg>
  );
}
