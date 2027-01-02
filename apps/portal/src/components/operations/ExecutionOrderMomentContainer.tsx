'use client';

import { useEffect, useRef, useState } from 'react';
import { ExecutionOrderResult, WfmWorkType } from '@iwana/shared';
import {
  Button,
  ConfirmDialog,
  OperationalSidePeek,
  SkeletonBlock,
  Alert,
  AlertTitle,
  AlertDescription,
  EmptyState,
} from '@iwana/ui';
import { NETWORK_PROVISIONING_COPY } from '@/components/network/network-provisioning-labels';

import { ExecutionOrderProvisioningBody } from './ExecutionOrderProvisioningPanel';
import { ALERT_ACTION_CLASS_NAME, ExecutionOrderCloseSection } from './ExecutionOrderCloseSection';
import { ExecutionOrderCommandDialog } from './ExecutionOrderCommandDialog';
import type { ExecutionOrderCommandKind } from './execution-order-command-copy';
import { ExecutionOrderCommitmentSection } from './ExecutionOrderCommitmentSection';
import { ExecutionOrderContractStep } from './ExecutionOrderContractStep';
import { ExecutionOrderLastBlock } from './ExecutionOrderLastBlock';
import {
  ExecutionOrderRequirementIndex,
  PROVISIONING_BODY_HEADING_ID,
  provisioningLineKey,
} from './ExecutionOrderRequirementIndex';
import { ExecutionOrderClosureBar } from './ExecutionOrderClosureBar';
import { ExecutionOrderSummary } from './ExecutionOrderSummary';
import { isEffectiveCustomerInstall } from './execution-order-item-usage';
import type { RequirementActionDescriptor } from './execution-order-actions';
import type { ExecutionOrderDrawerProps } from './execution-order-console-types';
import { contractStepDisabledReason } from './execution-order-contract-signing';
import { canInteract, getExecutionOrderMoment, isTerminalStatus } from './execution-order-moment';
import { requirementKindLabel } from './execution-order-requirements';
import { EXECUTION_ORDER_WORK_TYPE_LABELS } from './operations-labels';
import { syncCopy, toSummarySyncState } from './execution-order-sync-copy';
import { useExecutionOrderCloseForm } from './use-execution-order-close-form';
import { useExecutionOrderProvisioning } from './use-execution-order-provisioning';
import { AlertCircle, Info, CheckCircle2, AlertTriangle } from 'lucide-react';

/**
 * Contenedor por momento del expediente de OT (B0, Ola 2b).
 *
 * Solo compone: estados de la vista (carga, error, sin acceso, sin conexión,
 * sincronización), resumen, compromiso, índice de requisitos y cierre. No conoce
 * el contenido de ningún acto: cada requisito delega en su slot
 * (`ExecutionOrderRequirementIndex`) y los slots viven en archivos propios, así
 * que R2 (evidencia), R3 (consumo), R4 (refresco) y E4-portal (tabla y resumen)
 * no necesitan editar este archivo ni la fachada del hook.
 *
 * La selección del acto abierto vive aquí, no en el índice: el cuerpo se
 * desmonta mientras la orden se vuelve a leer y la hoja debe reaparecer.
 */
export function ExecutionOrderMomentContainer(props: ExecutionOrderDrawerProps) {
  const {
    open,
    order,
    isLoading,
    isSubmitting,
    error,
    closeError = null,
    successMessage = null,
    offline,
    onClose,
    onOpenRequirementAction,
    onRefreshDetail,
    onStart,
    onRunCommand,
    template = null,
    missingRequirements = [],
    evidenceState = 'available',
    itemUsage,
    evidence,
    nonRealizationCauses = null,
    onUploadNonRealizationEvidence,
    onCloseOrder,
  } = props;
  const [selectedAction, setSelectedAction] = useState<RequirementActionDescriptor | null>(null);
  const [signedContractId, setSignedContractId] = useState<string | null>(null);
  // Requisito activo del índice (D3). `undefined` = el de por defecto; se fija al
  // elegir una línea o abrir una acción, así no salta solo tras una mutación.
  const [activeRequirementKey, setActiveRequirementKey] = useState<string | null | undefined>(
    undefined,
  );
  const selectedActionRef = useRef<RequirementActionDescriptor | null>(null);
  // El diálogo vive fuera del cuerpo: releer la orden no lo cierra.
  const [commandKind, setCommandKind] = useState<ExecutionOrderCommandKind | null>(null);
  const nextStepHeadingRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // Tras el comando, el foco va al título del bloque y, si el bloque ya no se pinta, al cuerpo.
  const [commandFocusFallbackRef] = useState(() => ({
    get current(): HTMLElement | null {
      return nextStepHeadingRef.current ?? bodyRef.current;
    },
  }));
  // Al cerrar la confirmación, si su botón ya no existe, el foco va al título del cierre.
  const [closeFocusFallbackRef] = useState(() => ({
    get current(): HTMLElement | null {
      return document.getElementById('eo-close-heading') ?? bodyRef.current;
    },
  }));
  const previousOrderState = useRef({ id: order?.id, status: order?.status });
  useEffect(() => {
    const previous = previousOrderState.current;
    if (previous.id === order?.id && previous.status === order?.status) return;
    previousOrderState.current = { id: order?.id, status: order?.status };
    if (selectedActionRef.current) {
      selectedActionRef.current = null;
      onOpenRequirementAction?.(null);
    }
    setSelectedAction(null);
  }, [order?.id, order?.status, onOpenRequirementAction]);
  useEffect(() => {
    setSignedContractId(null);
    setActiveRequirementKey(undefined);
    setCommandKind(null);
  }, [order?.id]);
  useEffect(() => {
    if (!open) setCommandKind(null);
  }, [open]);
  const closeForm = useExecutionOrderCloseForm({
    orderId: order?.id,
    itemUsage,
    template,
    evidence,
    nonRealizationCauses,
    onUploadNonRealizationEvidence,
    onCloseOrder,
  });
  const forbidden = order !== null && order.allowedActions === null;
  // D1: la lectura de aprovisionamiento vive aquí; el gate de cierre y el paso
  // «Contrato» no dependen de que su cuerpo esté montado. `active` reproduce el
  // ciclo de montaje del panel anterior (se relee al volver de la carga).
  // Una anulada solo se consulta: sin aprovisionamiento, contrato ni cierre.
  const annulled = order?.annulled === true;
  // Lo único que admite una anulada además de consultarse.
  const canExtendRetention = order?.allowedActions?.includes('EXTEND_RETENTION') === true;
  const isInstallation = !annulled && order?.workType === WfmWorkType.INSTALLATION;
  const provisioning = useExecutionOrderProvisioning({
    executionOrderId: order?.id ?? null,
    active: open && !isLoading && order !== null && !forbidden && isInstallation,
  });
  const provisioningSnapshot = provisioning.snapshot;
  const contractContext = provisioning.contractContext;
  const selectAction = (action: RequirementActionDescriptor | null) => {
    if (action) setActiveRequirementKey(action.requirementKey);
    selectedActionRef.current = action;
    setSelectedAction(action);
    onOpenRequirementAction?.(action);
  };
  const activateRequirement = (key: string) => {
    setActiveRequirementKey(key);
    // Un acto abierto sobre otro requisito se cierra: su cuerpo deja de estar montado.
    if (selectedActionRef.current && selectedActionRef.current.requirementKey !== key) {
      selectAction(null);
    }
  };
  const focusCloseSection = () => {
    const heading = document.getElementById('eo-close-heading');
    heading?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    heading?.focus();
  };
  const provisioningRequired =
    isInstallation &&
    provisioningSnapshot.enabled === true &&
    closeForm.closeResult !== ExecutionOrderResult.NOT_EXECUTED;
  const moment = order ? getExecutionOrderMoment(order.status) : null;
  const missingListVisible = moment !== 'pre-start' && missingRequirements.length > 0;
  // Solo en progreso: en pre-inicio y bloqueada se omite; en terminal no existe (R0 §3).
  const showClosureBar =
    !!order && !isLoading && !forbidden && moment === 'in-progress' && !closeForm.isNotExecuted;
  const provisioningKey = provisioningLineKey(
    template?.requirements ?? order?.template?.requirements,
  );
  const focusRequirementBody = (key: string) => {
    activateRequirement(key);
    window.setTimeout(() => {
      const heading = document.getElementById(
        key === provisioningKey ? PROVISIONING_BODY_HEADING_ID : `requirement-body-heading-${key}`,
      );
      heading?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      heading?.focus();
    }, 0);
  };
  // Requisito de material donde se registró el equipo instalado: ahí se revierte.
  const installedUsageKey = itemUsage.find(
    (usage) =>
      isEffectiveCustomerInstall(usage) &&
      template?.requirements.some((requirement) => requirement.key === usage.requirementKey),
  )?.requirementKey;
  const refreshAction = onRefreshDetail ? (
    <Button type="button" onClick={() => void onRefreshDetail()}>
      Actualizar detalle
    </Button>
  ) : undefined;

  return (
    <>
      <OperationalSidePeek
        open={open}
        onOpenChange={(next) => !next && onClose()}
        title={forbidden ? 'Orden de trabajo' : (order?.number ?? 'Orden')}
        // El × cierra el detalle; «Cerrar orden» (botón del cierre) finaliza la orden. Con el nombre por
        // defecto, «Cerrar {número}» se leía casi igual y un lector de pantalla los confundía.
        closeLabel={
          forbidden || !order ? 'Cerrar detalle de la orden' : `Cerrar detalle de ${order.number}`
        }
        description={
          forbidden || !order
            ? undefined
            : (EXECUTION_ORDER_WORK_TYPE_LABELS[order.workType] ?? 'Trabajo operativo')
        }
        size="wide"
        busy={isSubmitting}
        footer={
          showClosureBar && order ? (
            <ExecutionOrderClosureBar
              order={order}
              template={template}
              provisioning={
                provisioningRequired
                  ? {
                      known: provisioningSnapshot.enabled !== null,
                      certified: provisioningSnapshot.certified === true,
                    }
                  : null
              }
              onActivateRequirement={focusRequirementBody}
              onGoToClose={focusCloseSection}
            />
          ) : undefined
        }
      >
        {isLoading ? (
          <div className="space-y-4" aria-busy="true" aria-label="Cargando orden">
            <SkeletonBlock className="h-28" />
            <SkeletonBlock className="h-16" />
            <SkeletonBlock className="h-48" />
          </div>
        ) : !order ? (
          error ? (
            <Alert
              variant="error"
              icon={<AlertCircle />}
              live="polite"
              action={
                onRefreshDetail ? (
                  <Button type="button" onClick={() => void onRefreshDetail()}>
                    Reintentar
                  </Button>
                ) : undefined
              }
            >
              <AlertTitle>No pudimos cargar esta orden</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : (
            <EmptyState
              variant="block"
              icon={<Info />}
              title="Sin orden seleccionada"
              message="Abre una orden de trabajo desde Agenda u Operaciones."
            />
          )
        ) : forbidden ? (
          <Alert variant="primary" icon={<Info />} live="polite">
            <AlertTitle>Sin acceso</AlertTitle>
            <AlertDescription>No tienes acceso a esta orden.</AlertDescription>
          </Alert>
        ) : (
          <div ref={bodyRef} tabIndex={-1} className="space-y-3 focus:outline-none">
            {error && !selectedAction ? (
              <Alert variant="error" icon={<AlertCircle />} live="polite" action={refreshAction}>
                <AlertTitle>No fue posible completar la operación</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}

            {successMessage ? (
              <Alert variant="success" icon={<CheckCircle2 />} live="polite">
                <AlertTitle>Operación completada</AlertTitle>
                <AlertDescription>{successMessage}</AlertDescription>
              </Alert>
            ) : null}

            {offline && (
              <Alert variant="warning" icon={<AlertTriangle />} live="polite">
                <AlertTitle>Sin conexión</AlertTitle>
                <AlertDescription>
                  Sin conexión; vuelve a intentar cuando recuperes la red.
                </AlertDescription>
              </Alert>
            )}

            {order.syncState !== 'IN_SYNC' && (
              <Alert
                variant={order.syncState === 'FAILED' ? 'error' : 'warning'}
                icon={order.syncState === 'FAILED' ? <AlertCircle /> : <AlertTriangle />}
                live="polite"
                // El aviso de error ya trae la acción: no se repite.
                action={error && !selectedAction ? undefined : refreshAction}
              >
                <AlertTitle>Sincronización</AlertTitle>
                <AlertDescription>{`${syncCopy(toSummarySyncState(order.syncState))}. Solo puedes consultar o actualizar el detalle.`}</AlertDescription>
              </Alert>
            )}

            {annulled ? (
              <Alert variant="primary" icon={<Info />} live="polite">
                <AlertDescription>
                  {canExtendRetention
                    ? 'Orden anulada porque no debió existir. Solo puedes consultarla y ampliar el plazo de su historial.'
                    : 'Orden anulada porque no debió existir. Solo puedes consultarla.'}
                </AlertDescription>
              </Alert>
            ) : null}

            <ExecutionOrderSummary
              order={order}
              syncState={toSummarySyncState(order.syncState)}
              readonly={isTerminalStatus(order.status) || offline || order.syncState !== 'IN_SYNC'}
              variant="console"
            />

            {annulled && !canExtendRetention ? null : (
              <ExecutionOrderCommitmentSection
                order={order}
                isSubmitting={isSubmitting}
                offline={offline}
                onStart={onStart}
                onOpenCommand={onRunCommand ? setCommandKind : undefined}
                headingRef={nextStepHeadingRef}
              />
            )}

            {order.lastBlock ? <ExecutionOrderLastBlock block={order.lastBlock} /> : null}

            <ExecutionOrderRequirementIndex
              order={order}
              context={props}
              selectedAction={selectedAction}
              onSelectAction={selectAction}
              {...(activeRequirementKey !== undefined ? { activeRequirementKey } : {})}
              onActivateRequirement={activateRequirement}
              notice={
                !template && !annulled ? (
                  <EmptyState
                    variant="block"
                    size="compact"
                    icon={<Info />}
                    title="Requisitos no disponibles"
                    message="Revisa la plantilla aplicada antes de cerrar la orden."
                    action={
                      onRefreshDetail ? (
                        <Button
                          type="button"
                          variant="secondary"
                          className="min-h-11"
                          onClick={() => void onRefreshDetail()}
                        >
                          Actualizar detalle
                        </Button>
                      ) : undefined
                    }
                  />
                ) : null
              }
              {...(isInstallation
                ? {
                    provisioningRequirement: {
                      enabled: provisioningSnapshot.enabled,
                      certified: provisioningSnapshot.certified,
                      required: provisioningRequired,
                      // C: Aprovisionamiento es el cuerpo de su línea del índice; su
                      // lectura vive en el contenedor (D1), así que puede no estar montado.
                      body: (
                        <ExecutionOrderProvisioningBody
                          key={order.id}
                          executionOrderId={order.id}
                          state={provisioning}
                          showOrderFacts={false}
                          heading="Aprovisionamiento certificado"
                        />
                      ),
                    },
                  }
                : {})}
            />
            {isInstallation &&
            contractContext &&
            (contractContext.status === 'DRAFT' ||
              signedContractId === contractContext.contractId) ? (
              <ExecutionOrderContractStep
                key={`${order.id}:${contractContext.contractId}`}
                executionOrderId={order.id}
                contract={contractContext}
                signed={signedContractId === contractContext.contractId}
                onSigned={setSignedContractId}
                disabledReason={contractStepDisabledReason({
                  inProgress: getExecutionOrderMoment(order.status) === 'in-progress',
                  canRegister: order.allowedActions?.includes('REGISTER_EVIDENCE') ?? false,
                  offline,
                  inSync: order.syncState === 'IN_SYNC',
                  provisioningStatus: contractContext.provisioningStatus,
                })}
              />
            ) : null}
            {missingListVisible && (
              <Alert
                variant="error"
                icon={<AlertCircle />}
                role="alert"
                aria-label="Requisitos pendientes"
              >
                <AlertTitle>Requisitos pendientes</AlertTitle>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-sm text-iwana-neutral-800 [overflow-wrap:anywhere] dark:text-iwana-neutral-200">
                  {missingRequirements.map((requirement) => (
                    <li key={requirement.requirementId}>
                      <p className="font-medium">
                        {requirement.label?.trim() || requirementKindLabel(requirement.kind)}
                      </p>
                      <p>
                        {requirement.reason?.trim() ||
                          'Completa el requisito pendiente antes de cerrar la orden.'}
                      </p>
                    </li>
                  ))}
                </ul>
              </Alert>
            )}
            {evidenceState === 'unavailable' &&
              !template?.requirements.some((requirement) => requirement.kind === 'EVIDENCE') && (
                <Alert variant="warning" icon={<AlertTriangle />} live="polite">
                  <AlertTitle>Evidencias no disponibles</AlertTitle>
                  <AlertDescription>
                    No pudimos consultar las evidencias en este momento.
                  </AlertDescription>
                </Alert>
              )}

            {annulled ? null : (
              <ExecutionOrderCloseSection
                order={order}
                itemUsage={itemUsage}
                onRefreshDetail={onRefreshDetail}
                evidenceUnavailable={evidenceState === 'unavailable'}
                missingListVisible={missingListVisible}
                template={template}
                form={closeForm}
                isSubmitting={isSubmitting}
                offline={offline}
                nonRealizationCauses={nonRealizationCauses}
                provisioningRequired={provisioningRequired}
                provisioningCertified={provisioningSnapshot.certified === true}
                provisioningStatusKnown={provisioningSnapshot.enabled !== null}
                closureGateError={
                  closeError?.message === NETWORK_PROVISIONING_COPY.closureGateIncomplete
                }
                closeError={closeError}
                closeErrorAction={
                  closeError?.code === 'CLOSE_NOT_EXECUTED_HAS_INSTALLED_EQUIPMENT' &&
                  installedUsageKey ? (
                    <Button
                      type="button"
                      variant="secondary"
                      className={ALERT_ACTION_CLASS_NAME}
                      onClick={() => focusRequirementBody(installedUsageKey)}
                    >
                      Revisar materiales y equipos
                    </Button>
                  ) : (
                    refreshAction
                  )
                }
                onReviewProvisioning={() => focusRequirementBody(provisioningKey)}
              />
            )}
          </div>
        )}
      </OperationalSidePeek>
      {/* Fuera del cuerpo: releer la orden mientras envía no la desmonta. */}
      <ConfirmDialog
        open={
          closeForm.closeConfirmOpen &&
          order !== null &&
          (closeForm.isClosing ||
            (canInteract(order, offline) && order.allowedActions?.includes('CLOSE') === true))
        }
        onOpenChange={closeForm.setCloseConfirmOpen}
        title={`¿Cerrar la orden ${order?.number ?? ''}?`}
        description="Esta acción es definitiva. No podrás editar la orden después del cierre."
        confirmLabel="Cerrar orden"
        loading={closeForm.isClosing || isSubmitting}
        onConfirm={() => void closeForm.handleCloseConfirm()}
        returnFocusFallbackRef={closeFocusFallbackRef}
      >
        {closeForm.closeValidationError ? (
          <Alert variant="error" icon={<AlertCircle />} live="assertive">
            <AlertDescription>{closeForm.closeValidationError}</AlertDescription>
          </Alert>
        ) : null}
      </ConfirmDialog>
      {commandKind && order && onRunCommand ? (
        <ExecutionOrderCommandDialog
          kind={commandKind}
          order={order}
          offline={offline}
          onSubmit={onRunCommand}
          onClose={() => setCommandKind(null)}
          returnFocusFallbackRef={commandFocusFallbackRef}
        />
      ) : null}
    </>
  );
}

// Reexport for convenience
export { ExecutionOrderMomentContainer as default };
