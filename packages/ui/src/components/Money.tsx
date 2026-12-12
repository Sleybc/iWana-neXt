import * as React from 'react';
import { cn } from '../lib/utils';

/**
 * Pesos colombianos sin centavos (`$ 1.234.567`): el único formateador del producto (contrato DS
 * 2026-12-08 §3.23, riesgos 68 y 75). Sin centavos mientras D-BIL-8 siga abierta; el redondeo es el
 * de `Intl` (mitad hacia arriba). Lo usan también los textos de gráficas que muestran dinero.
 */
const copFormatter = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

export function formatMoney(value: number): string {
  return copFormatter.format(value);
}

export interface MoneyProps extends Omit<React.HTMLAttributes<HTMLSpanElement>, 'children'> {
  /** Importe en pesos. */
  value: number;
  /**
   * `amount` (defecto): el importe tal cual. `balance`: un saldo negativo se pinta en positivo con
   * «a favor» al lado. `deduction`: resta (cortesías); signo «−» visible y «menos» para el lector.
   */
  kind?: 'amount' | 'balance' | 'deduction';
  /** Peso `font-bold` de catálogo (§3.40, v2.29); sin él hereda el peso del contexto. */
  bold?: boolean;
}

/**
 * Importe monoespaciado (`font-mono tabular-nums`) que no parte línea. Es dinero de un documento o de
 * una cuenta; la cifra de un indicador va en `MetricCard` (riesgo 74). Alinéalo a la derecha en tablas.
 */
export function Money({ value, kind = 'amount', bold = false, className, ...props }: MoneyProps) {
  const credit = kind === 'balance' && value < 0;
  const amount = formatMoney(credit ? -value : value);

  return (
    <span
      className={cn(
        'font-mono tabular-nums whitespace-nowrap',
        bold && 'font-bold',
        credit && 'inline-flex items-baseline gap-1.5',
        className,
      )}
      {...props}
    >
      {kind === 'deduction' ? (
        <>
          <span aria-hidden="true">−</span>
          <span className="sr-only">menos </span>
        </>
      ) : null}
      {amount}
      {credit ? (
        <span className="font-sans text-xs font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400">
          a favor
        </span>
      ) : null}
    </span>
  );
}
