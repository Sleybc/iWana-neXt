'use client';

import type { ExecutionOrderAllowedAction } from '@iwana/shared';
import { Badge, Button, Alert, AlertTitle, AlertDescription } from '@iwana/ui';

import type { ExecutionOrderDetailResponse } from '@/lib/api-client';
import {
  START_ALERT_TITLE,
  commitmentContextOf,
  getBlockedCopy,
  getPreStartHelp,
  getStartAlertDescription,
  shouldRenderStartAlert,
} from './execution-order-commitment-copy';
import { canInteract, getExecutionOrderMoment } from './execution-order-moment';
import {
  EXECUTION_ORDER_RESULT_LABELS,
  EXECUTION_ORDER_RESULT_VARIANTS,
  EXECUTION_ORDER_STATUS_LABELS,
  EXECUTION_ORDER_STATUS_VARIANTS,
  EXECUTION_ORDER_WORK_TYPE_LABELS,
} from './operations-labels';
import { Info, AlertTriangle } from 'lucide-react';

// B0 — bloque «Compromiso»: estado operativo y acción de inicio, con el copy por
// lente de OLA 1 (derivado solo de `allowedActions`) y, en bloqueada, el copy sin
// motivo de UX §5 (adenda A1). Sin decisión de permisos en el cliente.

export interface ExecutionOrderCommitmentSectionProps {
  order: ExecutionOrderDetailResponse;
  isSubmitting: boolean;
  offline: boolean;
  onStart: (notes?: string | null) => Promise<void>;
  /** Solo condiciona la leyenda de bloqueo; el desbloqueo no tiene ruta utilizable. */
  onBlock?: ((payload: { reasonCode: string; note?: string }) => Promise<void>) | undefined;
}

export function ExecutionOrderCommitmentSection({
  order,
  isSubmitting,
  offline,
  onStart,
  onBlock,
}: ExecutionOrderCommitmentSectionProps) {
  const moment = getExecutionOrderMoment(order.status);
  const interactive = canInteract(order, offline);
  const allowed = (action: ExecutionOrderAllowedAction) =>
    order.allowedActions?.includes(action) === true;
  const canStart = allowed('START');
  const context = commitmentContextOf(order);
  const showStartAlert = interactive && shouldRenderStartAlert(context);
  const preStartHelp = moment === 'pre-start' ? getPreStartHelp(context) : null;
  const blockedCopy = moment === 'blocked' ? getBlockedCopy(context) : null;

  return (
    <>
      <section
        aria-labelledby="eo-commitment-heading"
        className="rounded-2xl border border-line bg-white p-3 dark:bg-dark-surface-2"
      >
        {/* Cabecera compacta (bloque A): título y estado operativo en una sola fila. */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <h3
            id="eo-commitment-heading"
            className="mr-auto text-sm font-semibold text-iwana-primary dark:text-white/90"
          >
            Compromiso
          </h3>
          <div className="flex items-center gap-2">
            <p className="portal-eyebrow-muted">Tipo de trabajo</p>
            <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {EXECUTION_ORDER_WORK_TYPE_LABELS[order.workType] ?? 'Trabajo operativo'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <p className="portal-eyebrow-muted">Estado</p>
            <Badge variant={EXECUTION_ORDER_STATUS_VARIANTS[order.status]}>
              {EXECUTION_ORDER_STATUS_LABELS[order.status] ?? 'Estado operativo'}
            </Badge>
          </div>
          {order.result && (
            <div className="flex items-center gap-2">
              <p className="portal-eyebrow-muted">Resultado</p>
              <Badge variant={EXECUTION_ORDER_RESULT_VARIANTS[order.result]}>
                {EXECUTION_ORDER_RESULT_LABELS[order.result] ?? 'Resultado registrado'}
              </Badge>
            </div>
          )}
        </div>
        {blockedCopy ? (
          <Alert variant="primary" icon={<Info />} live="polite" className="mt-4">
            <AlertTitle>{blockedCopy.title}</AlertTitle>
            <AlertDescription>{blockedCopy.description}</AlertDescription>
          </Alert>
        ) : null}
        {interactive && canStart ? (
          <>
            <Button
              type="button"
              className="mt-4"
              disabled={isSubmitting}
              loading={isSubmitting}
              onClick={() => void onStart('Inicio de ejecución en campo')}
            >
              Iniciar ejecución
            </Button>
            {preStartHelp ? (
              <p className="mt-2 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {preStartHelp}
              </p>
            ) : null}
          </>
        ) : showStartAlert ? (
          <Alert variant="primary" icon={<Info />} live="polite" className="mt-4">
            <AlertTitle>{START_ALERT_TITLE}</AlertTitle>
            <AlertDescription>{getStartAlertDescription(order.assignee != null)}</AlertDescription>
          </Alert>
        ) : interactive && preStartHelp ? (
          <p className="mt-4 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {preStartHelp}
          </p>
        ) : null}
        {/* Adenda A1: si UNBLOCK está ofrecido pero no hay catálogo ni ruta, se declara tal cual. */}
        {allowed('UNBLOCK') && !offline && (
          <div className="mt-4 space-y-3">
            <Alert variant="warning" icon={<AlertTriangle />} live="polite">
              <AlertTitle>Desbloqueo no disponible</AlertTitle>
              <AlertDescription>
                Esta acción todavía no dispone de una ruta utilizable.
              </AlertDescription>
            </Alert>
          </div>
        )}
        {interactive && allowed('BLOCK') && onBlock && (
          <div className="mt-4 space-y-3">
            <Alert variant="warning" icon={<AlertTriangle />} live="polite">
              <AlertTitle>Bloqueo no disponible</AlertTitle>
              <AlertDescription>
                Esta acción todavía no dispone de una ruta utilizable.
              </AlertDescription>
            </Alert>
          </div>
        )}
      </section>

      {moment === 'pre-start' && canStart && (
        <Alert variant="primary" icon={<Info />} live="polite">
          <AlertTitle>Inicia la ejecución para habilitar el checklist</AlertTitle>
          <AlertDescription>
            Aquí consultarás los requisitos; el registro queda bloqueado hasta el inicio. Pulsa
            Iniciar ejecución en Compromiso para comenzar.
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}
