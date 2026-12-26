'use client';

import { AlertTriangle } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Checkbox,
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
import type {
  EligibleAssignee,
  WfmScheduleRecommendation,
  WfmVisitRequest,
} from '@/lib/api-client';
import { formatWfmDateTime, getTechnicianDisplayName, getWfmWorkTypeLabel } from './scheduling-ui';
import {
  getVisitRequestOriginLabel,
  getVisitRequestReferenceLabel,
  getVisitRequestTitle,
} from './pending-visits-ui';
import { toIsoFromLocalDateAndTime } from './schedule-event-time';
import { buildDurationSelectOptions } from './reschedule-visit-ui';
import type { MatrixManualScheduleDraft } from './matrix-scheduling-selection';
import { useAgendaTimeZone } from './agenda-zone';

/** ADR-076 — información de colisión para la advertencia del diálogo. */
export interface ScheduleCollisionInfo {
  hasOriginCollision: boolean;
  collisionWorkType?: string | null;
  collisionDate?: string | null;
  collisionTime?: string | null;
  collisionTechnician?: string | null;
  collisionVisitRequestId?: string | null;
}

interface ScheduleVisitRequestConfirmDialogProps {
  open: boolean;
  visitRequest: WfmVisitRequest | null;
  recommendation: WfmScheduleRecommendation | null;
  manualSelectionDraft?: MatrixManualScheduleDraft | null;
  techniciansById: Map<string, EligibleAssignee>;
  isSubmitting: boolean;
  createWorkOrder: boolean;
  workOrderNotes: string;
  /** ADR-076 — información de colisión detectada. */
  collisionInfo?: ScheduleCollisionInfo | null;
  /** ADR-076 — motivo de visita adicional sobre trabajo activo. */
  additionalReason?: string;
  onOpenChange: (open: boolean) => void;
  onCreateWorkOrderChange: (value: boolean) => void;
  onWorkOrderNotesChange: (value: string) => void;
  /** ADR-076 — callback para el motivo de visita adicional. */
  onAdditionalReasonChange?: (value: string) => void;
  /** Solo la franja que viene del borrador de la agenda: con ella se puede cambiar la duración. */
  onDurationChange?: (minutes: number) => void;
  /** Motivo por el que la franja con la duración elegida no se puede confirmar. */
  durationProblem?: string | null;
  /** Por qué falló el agendamiento; el diálogo sigue abierto para reintentar. */
  error?: string | null;
  onConfirm: () => Promise<void>;
}

export function ScheduleVisitRequestConfirmDialog({
  open,
  visitRequest,
  recommendation,
  manualSelectionDraft = null,
  techniciansById,
  isSubmitting,
  createWorkOrder,
  workOrderNotes,
  collisionInfo = null,
  additionalReason = '',
  onOpenChange,
  onCreateWorkOrderChange,
  onWorkOrderNotesChange,
  onAdditionalReasonChange,
  onDurationChange,
  durationProblem = null,
  error = null,
  onConfirm,
}: ScheduleVisitRequestConfirmDialogProps) {
  const timeZone = useAgendaTimeZone();
  const technician = recommendation
    ? (techniciansById.get(recommendation.technicianId) ?? null)
    : manualSelectionDraft
      ? (techniciansById.get(manualSelectionDraft.technicianId) ?? null)
      : null;
  const manualStartAt = manualSelectionDraft
    ? toIsoFromLocalDateAndTime(manualSelectionDraft.date, manualSelectionDraft.startTime, timeZone)
    : null;
  const manualEndAt =
    manualStartAt && manualSelectionDraft?.duration
      ? new Date(
          new Date(manualStartAt).getTime() + Number(manualSelectionDraft.duration) * 60 * 1000,
        ).toISOString()
      : null;
  const hasSelection = Boolean(recommendation) || Boolean(manualSelectionDraft && manualStartAt);
  const confirmTitle = recommendation ? 'Franja sugerida por el sistema' : 'Agenda manual validada';
  const hasOriginCollision = collisionInfo?.hasOriginCollision === true;
  const canEditDuration = Boolean(manualSelectionDraft && onDurationChange && !recommendation);
  const canConfirm =
    hasSelection && !durationProblem && (!hasOriginCollision || additionalReason.trim().length > 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" busy={isSubmitting}>
        <DialogHeader closeLabel="Cerrar revisión del agendamiento">
          <DialogTitle>Confirmar agendamiento</DialogTitle>
          <DialogDescription>
            Revisa la solicitud, la franja y el técnico antes de convertirla en visita programada.
          </DialogDescription>
        </DialogHeader>

        {visitRequest && hasSelection ? (
          <>
            <DialogBody className="space-y-4">
              <div className="space-y-2 rounded-2xl border border-line bg-iwana-neutral-50/70 p-4 dark:border-dark-border dark:bg-dark-surface-3">
                <p className="text-base font-semibold text-iwana-primary dark:text-white">
                  {getVisitRequestTitle(visitRequest)}
                </p>
                <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {getVisitRequestReferenceLabel(visitRequest)}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="neutral">
                    {getVisitRequestOriginLabel(visitRequest.originContext)}
                  </Badge>
                  <Badge variant="info">{getWfmWorkTypeLabel(visitRequest.workType)}</Badge>
                </div>
              </div>

              {/* ADR-076 — advertencia de colisión de origen */}
              {hasOriginCollision && (
                <Alert variant="warning" icon={<AlertTriangle />} live="polite">
                  <AlertTitle>
                    {collisionInfo?.collisionWorkType
                      ? `Este ${collisionInfo.collisionWorkType.toLowerCase()} ya tiene una visita agendada`
                      : 'Esta solicitud ya tiene una visita agendada'}
                  </AlertTitle>
                  <AlertDescription>
                    {collisionInfo?.collisionDate
                      ? `Ya hay trabajo agendado para el ${formatWfmDateTime(collisionInfo.collisionDate ?? '', timeZone)}${collisionInfo.collisionTechnician ? ` con ${collisionInfo.collisionTechnician}` : ''}. Si necesitas una segunda visita, explica el motivo antes de continuar.`
                      : 'Ya existe trabajo activo para este origen. Si necesitas una segunda visita, explica el motivo antes de continuar.'}
                  </AlertDescription>
                </Alert>
              )}

              {/* ADR-076 — motivo de visita adicional */}
              {hasOriginCollision && (
                <div className="rounded-2xl border border-line p-4 dark:border-dark-border">
                  <Input
                    id="confirm-visit-request-additional-reason"
                    label="Motivo de la segunda visita"
                    value={additionalReason}
                    disabled={isSubmitting}
                    placeholder="Ej. Trabajo quedó incompleto o el cliente cambió la fecha"
                    helperText="Se guarda en la orden de trabajo para que el técnico sepa por qué hay dos."
                    error={
                      additionalReason.trim().length === 0
                        ? 'Escribe el motivo para poder agendar la segunda visita.'
                        : undefined
                    }
                    onChange={(event) => onAdditionalReasonChange?.(event.target.value)}
                    requiredIndicator
                  />
                </div>
              )}

              <div className="grid gap-3 rounded-2xl border border-line p-4 text-sm text-iwana-neutral-800 dark:border-dark-border dark:text-iwana-neutral-300">
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-iwana-secondary-700 dark:text-iwana-secondary-400">
                  {confirmTitle}
                </p>
                <p>
                  <span className="font-semibold text-iwana-primary dark:text-white">Técnico:</span>{' '}
                  {technician
                    ? getTechnicianDisplayName(technician)
                    : (recommendation?.technicianId ?? manualSelectionDraft?.technicianId)}
                </p>
                <p>
                  <span className="font-semibold text-iwana-primary dark:text-white">Franja:</span>{' '}
                  {recommendation
                    ? `${formatWfmDateTime(recommendation.scheduledStartAt, timeZone)} - ${formatWfmDateTime(recommendation.scheduledEndAt, timeZone)}`
                    : manualStartAt && manualEndAt
                      ? `${formatWfmDateTime(manualStartAt, timeZone)} - ${formatWfmDateTime(manualEndAt, timeZone)}`
                      : 'Sin franja válida'}
                </p>
                {canEditDuration && manualSelectionDraft ? (
                  <div className="max-w-xs">
                    <Select
                      id="confirm-visit-request-duration"
                      label="Duración"
                      value={manualSelectionDraft.duration}
                      options={buildDurationSelectOptions([Number(manualSelectionDraft.duration)])}
                      disabled={isSubmitting}
                      {...(durationProblem ? { error: durationProblem } : {})}
                      errorOrigin="blur"
                      onChange={(event) => onDurationChange?.(Number(event.target.value))}
                    />
                  </div>
                ) : null}
                {recommendation ? (
                  <p>
                    <span className="font-semibold text-iwana-primary dark:text-white">Score:</span>{' '}
                    {recommendation.score}
                  </p>
                ) : (
                  <p>
                    <span className="font-semibold text-iwana-primary dark:text-white">
                      Origen:
                    </span>{' '}
                    Hora libre seleccionada desde la agenda
                  </p>
                )}
                {/* ADR-076 — consolidado: advertencias operativas de franja como Alert */}
                {manualSelectionDraft?.riskMessages.length ? (
                  <Alert variant="warning" icon={<AlertTriangle />} live="polite">
                    <AlertTitle>Advertencias operativas</AlertTitle>
                    <AlertDescription>
                      {manualSelectionDraft.riskMessages.length === 1
                        ? manualSelectionDraft.riskMessages[0]
                        : manualSelectionDraft.riskMessages.map((m) => `· ${m}`).join('\n')}
                    </AlertDescription>
                  </Alert>
                ) : null}
              </div>

              <div className="space-y-3 rounded-2xl border border-line p-4 dark:border-dark-border">
                <Checkbox
                  checked={createWorkOrder}
                  onChange={(event) => onCreateWorkOrderChange(event.target.checked)}
                  label={
                    <>
                      <span className="block font-semibold text-iwana-primary dark:text-white">
                        Crear orden de trabajo operativa
                      </span>
                      <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        Desactívala si por ahora solo quieres reservar la franja en agenda.
                      </span>
                    </>
                  }
                />

                <Input
                  id="confirm-visit-request-work-order-notes"
                  label="Notas para la orden de trabajo"
                  value={workOrderNotes}
                  disabled={!createWorkOrder}
                  placeholder="Ej. Coordinar ingreso con portería o validar material antes de salir"
                  onChange={(event) => onWorkOrderNotesChange(event.target.value)}
                />
              </div>

              {error ? (
                <Alert variant="error" icon={<AlertTriangle />}>
                  <AlertTitle>No se pudo agendar la visita</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
            </DialogBody>

            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                disabled={isSubmitting}
                onClick={() => onOpenChange(false)}
              >
                Volver
              </Button>
              <Button
                type="button"
                loading={isSubmitting}
                disabled={!canConfirm}
                onClick={() => void onConfirm()}
              >
                {hasOriginCollision ? 'Agendar de todas formas' : 'Confirmar agenda'}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
