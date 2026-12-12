import { cn } from '../lib/utils';

/**
 * Avance de recepción de una orden o de una línea (contrato DS 2026-12-08 §3.39): barra con el
 * texto «N de M» al lado. Pista `h-2.5 w-24` con borde `line-control` sobre `iwana-neutral-200`
 * (oscuro `dark-surface-4`): los mismos tres tokens que la de `ProgressMeter` (§3.5bis, riesgo
 * 282), pero allí la pista es un `<progress>` nativo con pseudo-elementos y aquí un `div`, así que
 * no comparten la cadena de clases. Relleno sólido `iwana-primary-700` (oscuro `iwana-primary-300`),
 * no el degradado de una cifra de tablero.
 */
export interface ReceiptProgressProps {
  /** Unidades recibidas; `null` = la orden aún no tiene recepción (Borrador y Pendiente). */
  received: number | null;
  /** Unidades pedidas (`aria-valuemax`). */
  ordered: number;
  /** Nombre accesible con el objeto: «Recepción de la orden 2026-0141» o de la línea. */
  label: string;
  className?: string | undefined;
}

const textClassName =
  'whitespace-nowrap text-sm tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400';

export function ReceiptProgress({ received, ordered, label, className }: ReceiptProgressProps) {
  if (received === null || ordered <= 0) {
    return <span className={cn(textClassName, className)}>Sin recepción</span>;
  }

  const now = Math.max(0, Math.min(ordered, received));
  const unit = ordered === 1 ? 'unidad' : 'unidades';

  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <span
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={ordered}
        aria-valuenow={now}
        aria-valuetext={`${now} de ${ordered} ${unit}`}
        className="block h-2.5 w-24 shrink-0 overflow-hidden rounded-full border border-line-control bg-iwana-neutral-200 dark:bg-dark-surface-4"
      >
        <span
          className="block h-full bg-iwana-primary-700 dark:bg-iwana-primary-300"
          style={{ width: `${(now / ordered) * 100}%` }}
        />
      </span>
      {/* El valor completo ya lo dice `aria-valuetext`: el texto visible no se repite al lector. */}
      <span aria-hidden="true" className={textClassName}>
        {now} de {ordered}
      </span>
    </span>
  );
}
