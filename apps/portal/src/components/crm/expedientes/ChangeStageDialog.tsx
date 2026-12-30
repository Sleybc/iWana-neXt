'use client';

import { useEffect, useState, type RefObject } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
} from '@iwana/ui';
import {
  isManualStageChangeAllowed,
  type ExpedienteStatus as SharedExpedienteStatus,
} from '@iwana/shared';
import type { ExpedienteStatus, InstallationReadinessSummary } from '@/lib/api-client';
import { getDefaultTransitionTarget } from './expediente-overview';
import { describeInstallationBlock } from './expediente-scheduling';
import { getStatusMeta, INSTALLATION_STATUSES } from './expediente-ui';
import { DiscardBlockedAlert } from './DiscardBlockedAlert';

const STAGE_OPTIONS: ExpedienteStatus[] = [
  'NUEVO_POTENCIAL',
  'PRECALIFICADO',
  'VALIDANDO_COBERTURA',
  'EN_COTIZACION',
  'LISTO_PARA_INSTALACION',
  'INSTALACION_AGENDADA',
  'CLIENTE_ACTIVO',
  'DESCARTADO',
];

/** Como etapa de destino se llama «Cliente activo»; la insignia de la cabecera dice «Activo». */
function stageLabel(status: ExpedienteStatus): string {
  return status === 'CLIENTE_ACTIVO' ? 'Cliente activo' : getStatusMeta(status).label;
}

/** Destinos que ofrece «Cambiar etapa»: nunca uno que la API rechace (ADR-026). */
export function getStageChangeTargets(
  currentStatus: ExpedienteStatus,
  canCloseByException: boolean,
): ExpedienteStatus[] {
  return STAGE_OPTIONS.filter(
    (option) =>
      option !== currentStatus &&
      isManualStageChangeAllowed(
        currentStatus as SharedExpedienteStatus,
        option as SharedExpedienteStatus,
      ) &&
      (option !== 'CLIENTE_ACTIVO' || canCloseByException),
  );
}

export type StageChangeFailure = { kind: 'error'; message: string } | { kind: 'discard-blocked' };

/** Diálogo «Cambiar etapa» (spec MOD05 ficha §3). */
export function ChangeStageDialog({
  open,
  onOpenChange,
  currentStatus,
  canCloseByException,
  readiness,
  onApply,
  onCloseByException,
  returnFocusFallbackRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentStatus: ExpedienteStatus;
  canCloseByException: boolean;
  readiness: InstallationReadinessSummary | null;
  /** Aplica el cambio; `null` si salió bien (o si la coordinación de la visita toma el relevo). */
  onApply: (target: ExpedienteStatus, reason: string) => Promise<StageChangeFailure | null>;
  onCloseByException: () => void;
  returnFocusFallbackRef: RefObject<HTMLElement | null>;
}) {
  const [target, setTarget] = useState<ExpedienteStatus | ''>('');
  const [reason, setReason] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [failure, setFailure] = useState<StageChangeFailure | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Cada apertura, y cada etapa nueva, parte de la preselección vigente y sin motivo heredado.
  useEffect(() => {
    if (!open) return;
    setTarget(getDefaultTransitionTarget(currentStatus));
    setReason('');
    setFieldError(null);
    setFailure(null);
  }, [open, currentStatus]);

  const selected = target === 'CLIENTE_ACTIVO' && !canCloseByException ? '' : target;
  const blockedByReadiness =
    selected === 'LISTO_PARA_INSTALACION' && readiness?.canTransition === false;

  const handleSubmit = async () => {
    if (submitting) return;
    if (!selected) {
      setFieldError('Elige la nueva etapa.');
      return;
    }
    // R3: el cierre manual pide un motivo y un permiso propios; se resuelve en su diálogo.
    if (selected === 'CLIENTE_ACTIVO') {
      onOpenChange(false);
      onCloseByException();
      return;
    }
    setSubmitting(true);
    setFailure(null);
    const result = await onApply(selected, reason.trim());
    setSubmitting(false);
    if (result) setFailure(result);
    else onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm" busy={submitting} returnFocusFallbackRef={returnFocusFallbackRef}>
        <DialogHeader>
          <DialogTitle>Cambiar etapa</DialogTitle>
          <DialogDescription>
            Etapa actual: {stageLabel(currentStatus)}. El cambio queda en el historial.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {failure?.kind === 'discard-blocked' ? <DiscardBlockedAlert /> : null}
          {failure?.kind === 'error' ? (
            <Alert variant="error">
              <AlertTitle as="p">No fue posible cambiar la etapa</AlertTitle>
              <AlertDescription>{failure.message}</AlertDescription>
            </Alert>
          ) : null}
          <Select
            id="transition-target"
            label="Nueva etapa"
            placeholder="Selecciona una etapa"
            value={selected}
            options={getStageChangeTargets(currentStatus, canCloseByException).map((value) => ({
              value,
              label: stageLabel(value),
            }))}
            {...(fieldError ? { error: fieldError, errorOrigin: 'submit' as const } : {})}
            {...(!canCloseByException && INSTALLATION_STATUSES.includes(currentStatus)
              ? {
                  helperText:
                    'El cierre como cliente activo ocurre solo al terminar la instalación.',
                }
              : {})}
            onChange={(event) => {
              setTarget(event.target.value as ExpedienteStatus);
              setFieldError(null);
              setFailure(null);
            }}
          />
          {/* Con «Cliente activo» el motivo se pide en el diálogo de cierre. */}
          {selected === 'CLIENTE_ACTIVO' ? null : (
            <Input
              id="transition-reason"
              label="Motivo (opcional)"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Registra el contexto del cambio"
            />
          )}
          {selected === 'LISTO_PARA_INSTALACION' && readiness ? (
            <Alert variant="neutral" live="off">
              <AlertTitle as="p">{readiness.title}</AlertTitle>
              <AlertDescription>
                {readiness.blockingRequirements?.length
                  ? describeInstallationBlock(
                      'pasar a Listo para instalación',
                      readiness.blockingRequirements,
                    )
                  : readiness.message}
              </AlertDescription>
            </Alert>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            loading={submitting}
            disabled={blockedByReadiness}
            onClick={() => void handleSubmit()}
          >
            Aplicar cambio
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
