'use client';

import * as React from 'react';
import { Check } from 'lucide-react';
import { interactiveFocusClassName } from '../focus';
import { cn } from '../lib/utils';

/**
 * Indicador de pasos del sistema iWana neXt (contrato DS 2026-12-08 §3.41.5 y receta de §3.35).
 * «Paso N de M · nombre» está siempre en texto; bajo `sm` los círculos van solos y el nombre sigue
 * en ese texto. El estado va también en texto para el lector («hecho», «pendiente»), no solo en
 * color. Volver a un paso lo decide la pantalla vía `onStepClick`, que solo se invoca para pasos
 * hechos; un paso futuro no es clicable ni recibe foco.
 */
export interface StepperStep {
  id: string;
  label: string;
}

export interface StepperProps {
  steps: readonly StepperStep[];
  /** `id` del paso actual. */
  current: string;
  onStepClick?: (id: string) => void;
  'aria-label': string;
}

const circleClassName =
  'grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums';

export function Stepper({ steps, current, onStepClick, 'aria-label': ariaLabel }: StepperProps) {
  const currentIndex = Math.max(
    0,
    steps.findIndex((step) => step.id === current),
  );
  const currentStep = steps[currentIndex];

  return (
    <nav aria-label={ariaLabel} className="flex flex-col gap-2">
      <p className="text-sm tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400">
        Paso {currentIndex + 1} de {steps.length}
        {currentStep ? ` · ${currentStep.label}` : ''}
      </p>
      <ol className="flex items-center gap-2">
        {steps.map((step, index) => {
          const state = index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'todo';
          const content = (
            <>
              <span
                aria-hidden="true"
                className={cn(
                  circleClassName,
                  state === 'current' &&
                    'bg-iwana-primary text-white shadow-iwana-active dark:bg-iwana-primary-500',
                  state === 'done' &&
                    'bg-iwana-primary-100 text-iwana-primary dark:bg-iwana-primary-800/50 dark:text-iwana-primary-100',
                  state === 'todo' &&
                    'border border-line-control text-iwana-neutral-700 dark:text-iwana-neutral-400',
                )}
              >
                {state === 'done' ? <Check className="size-4" strokeWidth={3} /> : index + 1}
              </span>
              <span
                className={cn(
                  'text-sm max-sm:sr-only',
                  state === 'current'
                    ? 'font-semibold text-iwana-neutral-800 dark:text-iwana-neutral-300'
                    : 'text-iwana-neutral-700 dark:text-iwana-neutral-400',
                )}
              >
                {step.label}
              </span>
              {state === 'current' ? null : (
                <span className="sr-only">{state === 'done' ? '(hecho)' : '(pendiente)'}</span>
              )}
            </>
          );

          return (
            <li
              key={step.id}
              {...(state === 'current' ? { 'aria-current': 'step' as const } : {})}
              className={cn('flex items-center gap-2', index < steps.length - 1 && 'flex-1')}
            >
              {state === 'done' && onStepClick ? (
                <button
                  type="button"
                  onClick={() => onStepClick(step.id)}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-lg pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center',
                    interactiveFocusClassName,
                  )}
                >
                  {content}
                </button>
              ) : (
                <span className="inline-flex items-center gap-2">{content}</span>
              )}
              {index < steps.length - 1 ? (
                <span aria-hidden="true" className="h-px min-w-4 flex-1 bg-line" />
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
