import { ArrowDown, ArrowUp } from 'lucide-react';
import { Badge } from '../components/Badge';
import type { Tone } from '../components/Tone';

/**
 * Pieza única de variación (contrato DS 2026-12-08 §3.5bis, v2.1): la comparten la franja
 * (`PulseStrip`), la tarjeta de cifra (`MetricCard`) y la gráfica principal. Plomería interna,
 * fuera del barrel. El tono dice si el cambio es bueno o malo; `progress` (lima) es de avance.
 */
export type DeltaTone = Tone | 'progress';

export interface DeltaData {
  label: string;
  tone: DeltaTone;
  /** Con dirección se dibuja la flecha y se antepone «Subió» / «Bajó» solo para el lector. */
  direction?: 'up' | 'down' | undefined;
}

const deltaBadgeVariant = {
  progress: 'lime',
  neutral: 'neutral',
  primary: 'primary',
  success: 'success',
  warning: 'warning',
  error: 'error',
} as const satisfies Record<DeltaTone, string>;

export function DeltaBadge({ delta }: { delta: DeltaData }) {
  const Arrow = delta.direction === 'down' ? ArrowDown : ArrowUp;
  return (
    <Badge variant={deltaBadgeVariant[delta.tone]}>
      {delta.direction ? (
        <>
          <Arrow className="size-3" aria-hidden="true" />
          <span className="sr-only">{delta.direction === 'down' ? 'Bajó ' : 'Subió '}</span>
        </>
      ) : null}
      {delta.label}
    </Badge>
  );
}
