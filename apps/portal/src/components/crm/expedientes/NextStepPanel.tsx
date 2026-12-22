'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Alert, AlertDescription, AlertTitle, Button, Panel, Textarea } from '@iwana/ui';
import type { NextStep, NextStepAction } from './expediente-overview';

/** «Siguiente paso» (spec MOD05 ficha §4): un texto corto, una acción principal y a lo sumo otra. */
export function NextStepPanel({
  step,
  busy = false,
  coordinationError = null,
  onAction,
  onAdditionalVisit,
}: {
  step: NextStep;
  /** Hay una acción en curso: no se repite. */
  busy?: boolean;
  coordinationError?: string | null;
  onAction: (action: NextStepAction) => void;
  onAdditionalVisit: (reason: string) => void;
}) {
  const [additional, setAdditional] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const showForm = additional && step.secondary?.kind === 'another-visit';

  const renderAction = (action: NextStepAction, variant: 'primary' | 'secondary') => {
    const className = 'max-sm:w-full';
    if (action.kind === 'link') {
      return (
        <Button asChild variant={variant} className={className}>
          <Link href={action.href}>{action.label}</Link>
        </Button>
      );
    }
    return (
      <Button
        type="button"
        variant={variant}
        className={className}
        loading={
          busy &&
          ['schedule-now', 'send-to-pending', 'transition', 'reactivate'].includes(action.kind)
        }
        onClick={() => (action.kind === 'another-visit' ? setAdditional(true) : onAction(action))}
      >
        {action.label}
      </Button>
    );
  };

  const [main, ...rest] = step.lines;
  let actions: ReactNode = null;
  if (!showForm && (step.primary || step.secondary)) {
    actions = (
      <div className="flex shrink-0 flex-wrap gap-2 max-sm:w-full">
        {step.primary ? renderAction(step.primary, 'primary') : null}
        {step.secondary ? renderAction(step.secondary, 'secondary') : null}
      </div>
    );
  }

  return (
    <Panel title="Siguiente paso" density="compact">
      <div className="space-y-3">
        {coordinationError ? (
          <Alert variant="error">
            <AlertTitle as="p">No fue posible coordinar la visita</AlertTitle>
            <AlertDescription>{coordinationError}</AlertDescription>
          </Alert>
        ) : null}
        <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <p
              {...(step.loading ? { role: 'status' } : {})}
              className="text-sm font-medium text-iwana-primary dark:text-white/90"
            >
              {main}
            </p>
            {rest.map((line) => (
              <p key={line} className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {line}
              </p>
            ))}
          </div>
          {actions}
        </div>
        {showForm ? (
          <div className="space-y-3">
            <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Se creará una solicitud nueva sobre el trabajo ya existente.
            </p>
            <Textarea
              id="crm-additional-visit-reason"
              label="Motivo de la segunda visita"
              value={reason}
              maxLength={200}
              rows={3}
              error={reasonError ?? undefined}
              errorOrigin="submit"
              placeholder="Describe por qué se necesita otra visita"
              onChange={(event) => {
                setReason(event.target.value);
                setReasonError(null);
              }}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                className="max-sm:w-full"
                loading={busy}
                onClick={() => {
                  const trimmed = reason.trim();
                  if (!trimmed) {
                    setReasonError('Indica el motivo de la visita adicional.');
                    return;
                  }
                  onAdditionalVisit(trimmed);
                }}
              >
                Agendar de todas formas
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="max-sm:w-full"
                disabled={busy}
                onClick={() => {
                  setAdditional(false);
                  setReason('');
                  setReasonError(null);
                }}
              >
                Cancelar
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}
