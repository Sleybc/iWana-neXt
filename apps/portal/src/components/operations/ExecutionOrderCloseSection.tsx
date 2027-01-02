'use client';

import type { ReactNode } from 'react';
import { Camera, CheckCircle2, AlertCircle, AlertTriangle } from 'lucide-react';
import { ExecutionOrderResult } from '@iwana/shared';
import type { ExecutionOrderTemplateVersion } from '@iwana/shared';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  Input,
  RadioCardGroup,
  Select,
  Textarea,
  cn,
  toneTextVariants,
} from '@iwana/ui';

import { NETWORK_PROVISIONING_COPY } from '@/components/network/network-provisioning-labels';
import type { NonRealizationCause } from '@/lib/api-client';
import type { ExecutionOrderDetailResponse } from '@/lib/api-client';
import type { ExecutionOrderCloseError } from './execution-order-console-types';
import { canInteract, isTerminalStatus } from './execution-order-moment';
import { getExecutionOrderCompletionDisplay } from './execution-order-view';
import { formatTaskDateTime } from './operations-labels';
import type { ExecutionOrderCloseForm } from './use-execution-order-close-form';
import { ExecutionOrderPendingConsumptionNotice } from './ExecutionOrderPendingConsumptionNotice';
import type { ExecutionOrderItemUsage } from '@iwana/shared';

// B0 — bloque de cierre y resultado. Va después de los requisitos (UX §4.1 punto
// 5); en estado terminal queda en lectura. El estado del formulario lo posee el
// shell mediante `useExecutionOrderCloseForm`.

const CAUSE_CATEGORY_LABELS: Record<NonRealizationCause['category'], string> = {
  CUSTOMER: 'Cliente',
  OPERATIONAL: 'Operación',
  FORCE_MAJEURE: 'Fuerza mayor',
};

/**
 * Acción de rótulo largo dentro de un `Alert`: `Button` no parte línea y a 320 px se sale
 * del aviso; aquí parte sin perder los 44 px.
 */
export const ALERT_ACTION_CLASS_NAME =
  'h-auto min-h-11 max-w-full py-2 whitespace-normal pointer-coarse:h-auto';

export interface ExecutionOrderCloseSectionProps {
  evidenceUnavailable?: boolean;
  /** El panel ya lista los requisitos que rechazó el servidor: no se repite el aviso. */
  missingListVisible?: boolean;
  itemUsage: ExecutionOrderItemUsage[];
  onRefreshDetail?: (() => void | Promise<void>) | undefined;
  order: ExecutionOrderDetailResponse;
  template: ExecutionOrderTemplateVersion | null;
  form: ExecutionOrderCloseForm;
  isSubmitting: boolean;
  offline: boolean;
  nonRealizationCauses: NonRealizationCause[] | null;
  provisioningRequired?: boolean;
  provisioningCertified?: boolean;
  provisioningStatusKnown?: boolean;
  closureGateError?: boolean;
  closeError?: ExecutionOrderCloseError | null;
  closeErrorAction?: ReactNode;
  onReviewProvisioning?: (() => void) | undefined;
}

export function ExecutionOrderCloseSection({
  order,
  template,
  form,
  isSubmitting,
  offline,
  nonRealizationCauses,
  provisioningRequired = false,
  provisioningCertified = false,
  provisioningStatusKnown = false,
  closureGateError = false,
  closeError = null,
  closeErrorAction,
  onReviewProvisioning,
  itemUsage,
  onRefreshDetail,
  evidenceUnavailable = false,
  missingListVisible = false,
}: ExecutionOrderCloseSectionProps) {
  const timeZone = useOptionalCompanyTimeZone();
  const terminal = isTerminalStatus(order.status);
  const canClose = template !== null && order.allowedActions?.includes('CLOSE') === true;
  const completion = getExecutionOrderCompletionDisplay(order.completion);
  // El rechazo de aprovisionamiento ya tiene su propia alerta arriba de la sección.
  const closeErrorAlert =
    closeError && !(closureGateError && !form.isNotExecuted) ? (
      <Alert variant="error" icon={<AlertCircle />} live="assertive" action={closeErrorAction}>
        <AlertTitle>No se pudo cerrar la orden</AlertTitle>
        <AlertDescription>{closeError.message}</AlertDescription>
      </Alert>
    ) : null;

  return (
    <section aria-labelledby="eo-close-heading">
      <Card density="compact">
        <CardContent className="space-y-3">
          <h3
            id="eo-close-heading"
            tabIndex={-1}
            className="text-sm font-semibold text-iwana-primary dark:text-white/90"
          >
            Cierre
          </h3>

          {closureGateError && !form.isNotExecuted ? (
            <Alert
              variant="error"
              icon={<AlertCircle />}
              live="assertive"
              action={
                onReviewProvisioning ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className={ALERT_ACTION_CLASS_NAME}
                    onClick={onReviewProvisioning}
                  >
                    Revisar aprovisionamiento
                  </Button>
                ) : undefined
              }
            >
              <AlertTitle>No se puede cerrar la instalación</AlertTitle>
              <AlertDescription>{NETWORK_PROVISIONING_COPY.closureGateIncomplete}</AlertDescription>
            </Alert>
          ) : provisioningRequired && !provisioningCertified && provisioningStatusKnown ? (
            <Alert
              variant="warning"
              icon={<AlertTriangle />}
              live="polite"
              action={
                onReviewProvisioning ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className={ALERT_ACTION_CLASS_NAME}
                    onClick={onReviewProvisioning}
                  >
                    Revisar aprovisionamiento
                  </Button>
                ) : undefined
              }
            >
              <AlertTitle>Aprovisionamiento certificado pendiente</AlertTitle>
              <AlertDescription>
                Completa la certificación antes de cerrar esta instalación ejecutada.
              </AlertDescription>
            </Alert>
          ) : null}

          {terminal ? (
            <div>
              <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                {order.allowedActions?.includes('EXTEND_RETENTION')
                  ? 'La orden está cerrada. Solo puedes consultarla y ampliar el plazo de su historial.'
                  : 'La orden está cerrada y solo puede consultarse.'}
              </p>
              {closeErrorAlert}
              {order.completion.closedAt && (
                <p className="mt-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  Cerrada el {formatTaskDateTime(order.completion.closedAt, timeZone)}
                </p>
              )}
            </div>
          ) : canInteract(order, offline) && canClose ? (
            <div className="space-y-3">
              <Select
                id="eo-close-result"
                label="Resultado"
                value={form.closeResult}
                options={form.resultOptions}
                disabled={isSubmitting}
                onChange={(event) => {
                  const next = event.target.value as ExecutionOrderResult;
                  form.setCloseResult(next);
                  if (next !== ExecutionOrderResult.NOT_EXECUTED) {
                    form.setSelectedNonRealizationCauseId('');
                    form.setNonRealizationNote('');
                    form.setNonRealizationEvidenceFile(null);
                  } else {
                    form.setCustomerAcceptanceArtifactId('');
                    form.setCustomerAcceptanceMethod('');
                  }
                }}
              />
              {form.isNotExecuted && nonRealizationCauses && nonRealizationCauses.length > 0 && (
                <div className="space-y-3 border-t border-line-subtle pt-3">
                  <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Elige la causa antes de confirmar el cierre. Es obligatoria para conservar la
                    trazabilidad.
                  </p>
                  <RadioCardGroup
                    legend="Causa de la visita no realizada"
                    name="eo-non-realization-cause"
                    value={form.selectedNonRealizationCauseId || null}
                    onChange={form.setSelectedNonRealizationCauseId}
                    disabled={isSubmitting}
                    options={nonRealizationCauses.map((cause) => ({
                      value: cause.id,
                      title: cause.label,
                      description: `${CAUSE_CATEGORY_LABELS[cause.category] ?? 'Fuerza mayor'}${
                        cause.requiresEvidence ? ' · Requiere evidencia' : ''
                      }`,
                    }))}
                  />
                  {form.nonRealizationRequiresEvidence && (
                    <div className="space-y-2">
                      <p
                        className={cn('text-xs font-medium', toneTextVariants({ tone: 'warning' }))}
                      >
                        Toma una foto del sitio. Es lo que respalda que la visita se intentó.
                      </p>
                      <input
                        ref={form.nonRealizationEvidenceRef}
                        type="file"
                        aria-label="Evidencia de intento fallido"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (!file) return;
                          form.setNonRealizationEvidenceFile(file);
                        }}
                      />
                      {form.nonRealizationEvidenceFile ? (
                        <div
                          className={cn(
                            'flex items-center gap-2 text-xs',
                            toneTextVariants({ tone: 'success' }),
                          )}
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          <span>{form.nonRealizationEvidenceFile.name}</span>
                          <Button
                            type="button"
                            variant="link"
                            size="sm"
                            onClick={() => form.setNonRealizationEvidenceFile(null)}
                          >
                            Quitar
                          </Button>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isSubmitting}
                          onClick={() => form.nonRealizationEvidenceRef.current?.click()}
                        >
                          <Camera className="h-4 w-4" />
                          Adjuntar evidencia
                        </Button>
                      )}
                    </div>
                  )}
                  <Input
                    id="eo-non-realization-note"
                    label="Cuéntanos qué pasó"
                    value={form.nonRealizationNote}
                    disabled={isSubmitting}
                    onChange={(event) => form.setNonRealizationNote(event.target.value)}
                    placeholder="Una línea ayuda a la reclasificación..."
                  />
                  {form.closeNotesExcess > 0 && (
                    <p className={cn('text-xs', toneTextVariants({ tone: 'error' }))} role="alert">
                      El resumen y la nota juntos superan el máximo por {form.closeNotesExcess}{' '}
                      {form.closeNotesExcess === 1 ? 'carácter' : 'caracteres'}. Acórtalos para
                      cerrar la orden.
                    </p>
                  )}
                </div>
              )}
              {form.isNotExecuted &&
                (!nonRealizationCauses || nonRealizationCauses.length === 0) && (
                  <Alert variant="warning" icon={<AlertTriangle />} live="polite">
                    <AlertTitle>Causas no disponibles</AlertTitle>
                    <AlertDescription>
                      El catálogo de causas aún no está disponible. Consulta al coordinador para
                      registrar este caso.
                    </AlertDescription>
                  </Alert>
                )}
              <Textarea
                id="eo-close-summary"
                label="Resumen de cierre"
                value={form.closeSummary}
                disabled={isSubmitting}
                onChange={(event) => form.setCloseSummary(event.target.value)}
                placeholder="Describe el resultado final del trabajo..."
                requiredIndicator
                // Tres filas reales: sin el alto mínimo de la primitive.
                className="min-h-0"
              />

              {!form.isNotExecuted && (
                <div className="border-t border-line-subtle pt-3">
                  <fieldset className="min-w-0 space-y-3">
                    <legend>
                      <h4 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                        Aceptación del cliente{' '}
                        {form.customerAcceptanceRequired ? '(obligatoria)' : '(opcional)'}
                      </h4>
                    </legend>
                    {/* Sin firma que elegir basta la ayuda del propio selector. */}
                    {form.customerAcceptanceEvidenceOptions.length > 0 ? (
                      <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        Selecciona una firma del cliente disponible y validada en esta orden.
                      </p>
                    ) : null}
                    {evidenceUnavailable && (
                      <Alert
                        variant="warning"
                        icon={<AlertTriangle />}
                        live="polite"
                        action={
                          onRefreshDetail ? (
                            <Button
                              type="button"
                              variant="secondary"
                              className="min-h-11"
                              onClick={() => void onRefreshDetail()}
                            >
                              Reintentar
                            </Button>
                          ) : undefined
                        }
                      >
                        <AlertTitle>No pudimos leer las evidencias</AlertTitle>
                        <AlertDescription>
                          Puede que la firma ya esté cargada. Reintenta antes de cargarla otra vez.
                        </AlertDescription>
                      </Alert>
                    )}
                    <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
                      <Select
                        id="eo-customer-acceptance-artifact"
                        label="Referencia de evidencia"
                        value={form.customerAcceptanceArtifactId}
                        options={form.customerAcceptanceEvidenceOptions}
                        placeholder="Selecciona una firma disponible"
                        disabled={
                          isSubmitting || form.customerAcceptanceEvidenceOptions.length === 0
                        }
                        required={form.customerAcceptanceRequired}
                        {...(form.customerAcceptanceEvidenceOptions.length === 0 &&
                        !evidenceUnavailable
                          ? {
                              helperText:
                                'No hay una firma de cliente disponible y validada. Carga la evidencia de firma del cliente antes de cerrar.',
                            }
                          : {})}
                        onChange={(event) =>
                          form.setCustomerAcceptanceArtifactId(event.target.value)
                        }
                      />
                      <Select
                        id="eo-customer-acceptance-method"
                        label="Forma de aceptación"
                        value={form.customerAcceptanceMethod}
                        placeholder="Selecciona una forma"
                        options={form.customerAcceptanceMethodOptions}
                        disabled={isSubmitting}
                        onChange={(event) =>
                          form.setCustomerAcceptanceMethod(
                            event.target.value as typeof form.customerAcceptanceMethod,
                          )
                        }
                      />
                    </div>
                    {form.customerAcceptanceIncomplete && (
                      <p
                        className={cn('text-xs', toneTextVariants({ tone: 'warning' }))}
                        role="alert"
                      >
                        Completa la referencia y la forma de aceptación para enviarlas.
                      </p>
                    )}
                  </fieldset>
                </div>
              )}

              {/* Requisitos incompletos: una visita no ejecutada no cumple la plantilla. */}
              {!form.isNotExecuted && template && !completion.isComplete && !missingListVisible && (
                <Alert variant="warning" icon={<AlertTriangle />} live="polite">
                  <AlertTitle>Requisitos pendientes</AlertTitle>
                  <AlertDescription>{`Aún faltan requisitos de la plantilla. Progreso actual: ${completion.label}`}</AlertDescription>
                </Alert>
              )}

              {closeErrorAlert}

              {!form.isNotExecuted && (
                <ExecutionOrderPendingConsumptionNotice
                  itemUsage={itemUsage}
                  onRefresh={onRefreshDetail}
                  closing={form.closeSummary.trim().length > 0}
                />
              )}

              <Button
                type="button"
                disabled={
                  isSubmitting ||
                  form.closeSummary.trim().length === 0 ||
                  form.customerAcceptanceIncomplete ||
                  !form.nonRealizationCanConfirm ||
                  form.closeNotesExcess > 0
                }
                onClick={() => {
                  form.setCloseValidationError(null);
                  form.setCloseConfirmOpen(true);
                }}
              >
                Cerrar orden
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {closeErrorAlert}
              {template === null ? (
                <Alert variant="error" icon={<AlertCircle />} live="polite">
                  <AlertTitle>Plantilla no disponible</AlertTitle>
                  <AlertDescription>
                    No es posible validar los requisitos de cierre. La orden permanece abierta hasta
                    recuperar la versión asignada.
                  </AlertDescription>
                </Alert>
              ) : (
                <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  {offline ? 'Sin conexión.' : 'No puedes cerrar esta orden.'}
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
