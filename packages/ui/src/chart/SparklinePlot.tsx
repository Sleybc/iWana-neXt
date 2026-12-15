'use client';

import * as React from 'react';
import { Area, AreaChart, ResponsiveContainer, YAxis } from 'recharts';
import type { DotItemDotProps } from 'recharts';
import { chartTokenColor } from '../components/Chart';
import type { SparklinePlotProps } from '../components/Sparkline';

/**
 * Trazo de `Sparkline` (contrato DS §3.5bis, §3.41.8). Vive en la entrada `@iwana/ui/chart` con
 * `ChartPlot`: la app la carga con `next/dynamic` y comparte el chunk del motor (ADR-112 D2/D4).
 * Línea de 2 px y área del 16 % al 0 % en `--chart-1`, punto final de 6 px, eje Y de mínimo a
 * máximo con 10 % de holgura (sin línea base en cero), sin ejes, rejilla, tooltip ni animación.
 */
const HEIGHT = 32;
// Aire para que el trazo de 2 px y el punto de 6 px no se recorten en los bordes del hueco.
const MARGIN = { top: 4, right: 4, bottom: 4, left: 4 };
const FILL_START_OPACITY = 0.16;

export function SparklinePlot({ data }: SparklinePlotProps) {
  const gradientId = `sparkline-${React.useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const color = chartTokenColor('chart-1');
  const rows = data.map((value, index) => ({ x: index, y: value }));
  const min = Math.min(...data);
  const max = Math.max(...data);
  const pad = (max - min) * 0.1;
  const lastIndex = data.length - 1;

  return (
    <ResponsiveContainer width="100%" height={HEIGHT}>
      <AreaChart data={rows} margin={MARGIN} accessibilityLayer={false}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity={FILL_START_OPACITY} />
            <stop offset="1" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <YAxis hide domain={[min - pad, max + pad]} />
        <Area
          type="linear"
          dataKey="y"
          stroke={color}
          strokeWidth={2}
          fill={`url(#${gradientId})`}
          isAnimationActive={false}
          activeDot={false}
          dot={(dot: DotItemDotProps) =>
            dot.index === lastIndex && dot.cx != null && dot.cy != null ? (
              <circle key={dot.key} cx={dot.cx} cy={dot.cy} r={3} fill={color} />
            ) : (
              <g key={dot.key} />
            )
          }
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
