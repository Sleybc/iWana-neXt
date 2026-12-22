import * as React from 'react';
import { Check, ChevronRight, CircleX } from 'lucide-react';
import { ExpedienteStatus } from '@iwana/shared';
import { cn } from '../lib/utils';
import { getStageDisplay } from './StageBadge';

/**
 * Recorrido de etapas de una oportunidad (contrato DS 2026-12-08 §3.24 «Ficha»): lista de solo
 * lectura con las 7 etapas del camino que envuelve en vez de desplazarse. No es un control ni
 * cambia la etapa. En «Descartado» añade una octava píldora y marca completadas hasta la anterior.
 */
const PATH: readonly ExpedienteStatus[] = [
  ExpedienteStatus.NUEVO_POTENCIAL,
  ExpedienteStatus.PRECALIFICADO,
  ExpedienteStatus.VALIDANDO_COBERTURA,
  ExpedienteStatus.EN_COTIZACION,
  ExpedienteStatus.LISTO_PARA_INSTALACION,
  ExpedienteStatus.INSTALACION_AGENDADA,
  ExpedienteStatus.CLIENTE_ACTIVO,
];

type StepState = 'done' | 'current' | 'pending';

const STATE_TEXT: Record<StepState, string> = {
  done: '(completada)',
  current: '(actual)',
  pending: '(pendiente)',
};

export interface StageProgressProps {
  /** Valor de `ExpedienteStatus`, como en `StageBadge`. */
  status: string;
  /** Etapa de la que se descartó; solo se usa con `status` «Descartado». */
  previousStatus?: string | null | undefined;
  className?: string;
}

export function StageProgress({ status, previousStatus, className }: StageProgressProps) {
  const discarded = status === ExpedienteStatus.DESCARTADO;
  const reached = PATH.indexOf((discarded ? previousStatus : status) as ExpedienteStatus);
  const steps: { stage: ExpedienteStatus; state: StepState }[] = PATH.map((stage, index) => ({
    stage,
    state:
      index < reached || (discarded && index === reached)
        ? 'done'
        : index === reached
          ? 'current'
          : 'pending',
  }));
  if (discarded) steps.push({ stage: ExpedienteStatus.DESCARTADO, state: 'current' });

  return (
    <ol
      aria-label="Etapas de la oportunidad"
      className={cn('flex flex-wrap items-center gap-x-1 gap-y-2', className)}
    >
      {steps.map(({ stage, state }, index) => (
        <li
          key={stage}
          {...(state === 'current' ? { 'aria-current': 'step' as const } : {})}
          className="flex items-center gap-1"
        >
          {index > 0 ? (
            <ChevronRight
              aria-hidden="true"
              className="hidden size-3.5 shrink-0 text-iwana-neutral-700 sm:block dark:text-iwana-neutral-400"
            />
          ) : null}
          <span
            className={cn(
              'flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-sm whitespace-nowrap',
              state === 'current'
                ? 'border-iwana-primary bg-iwana-primary font-semibold text-white dark:border-iwana-primary-300 dark:bg-iwana-primary-300 dark:text-iwana-primary-900'
                : 'border-line-control',
              state === 'done' && 'text-iwana-primary dark:text-white/90',
              state === 'pending' && 'text-iwana-neutral-700 dark:text-iwana-neutral-400',
            )}
          >
            {stage === ExpedienteStatus.DESCARTADO ? (
              <CircleX aria-hidden="true" className="size-3.5 shrink-0" />
            ) : state === 'done' ? (
              <Check
                aria-hidden="true"
                className="size-3.5 shrink-0 text-success-700 dark:text-success-400"
              />
            ) : state === 'pending' ? (
              <span aria-hidden="true" className="text-xs tabular-nums">
                {index + 1}
              </span>
            ) : null}
            {getStageDisplay(stage).label}
            <span className="sr-only"> {STATE_TEXT[state]}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
