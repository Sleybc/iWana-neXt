'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CheckboxGroup,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  SkeletonBlock,
  Stepper,
  Textarea,
  useDeferredInitialFocus,
} from '@iwana/ui';
import {
  type LifecycleAction,
  type LifecyclePreviewRequest,
  type LifecyclePreviewResponse,
} from '@iwana/shared';
import type {
  LifecycleSuspendCommand,
  LifecycleReactivateCommand,
  LifecycleTerminateCommand,
} from '@iwana/shared';
import { ApiError, contractsApi, subscribersApi, type Contract } from '@/lib/api-client';
import { privacyDisplayValue } from '@/components/privacy/privacy-display';
import { CONTRACT_STATUS_META, SUBSCRIBER_STATUS_META } from './subscriber-ui';
import {
  contractServiceName,
  isEligibleLifecycleContract,
  lifecycleReasonOptions,
  type LifecycleReasonCode,
} from './subscriber-lifecycle-ui';

interface SubscriberLifecycleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subscriberId: string;
  contracts: Contract[];
  action: LifecycleAction;
  /** Si viene de una tarjeta, la operación queda limitada a ese contrato. */
  contractId?: string | null;
  onSuccess: (action: LifecycleAction, affectedCount: number) => Promise<void> | void;
  onGoToServices: () => void;
}

interface LifecycleFeedback {
  title: string;
  description: string;
  goToServices?: boolean;
  closeOnly?: boolean;
}

const LIFECYCLE_STEPS = [
  { id: 'services', label: 'Servicios y motivo' },
  { id: 'preview', label: 'Vista previa' },
] as const;

const ACTION_COPY: Record<LifecycleAction, { title: string; description: string }> = {
  SUSPEND: {
    title: 'Suspender servicios',
    description: 'Elige los servicios que quieres suspender y el motivo.',
  },
  REACTIVATE: {
    title: 'Reactivar servicios',
    description: 'Elige los servicios que quieres reactivar y el motivo.',
  },
  TERMINATE: {
    title: 'Terminar servicio',
    description: 'Revisa el servicio que quieres terminar y el motivo.',
  },
};

const WARNING_COPY = {
  EQUIPMENT_ON_LOAN: {
    title: 'Equipo en comodato',
    description:
      'Este servicio tiene equipos en comodato. La terminación no los retira automáticamente.',
  },
  OPEN_WITHDRAWAL_ORDERS: {
    title: 'Órdenes de retiro abiertas',
    description: 'Hay órdenes de retiro abiertas. Debes gestionarlas por separado.',
  },
} as const;

function buildPreviewRequest(
  action: LifecycleAction,
  reasonCode: LifecycleReasonCode,
  note: string,
  contractIds: string[],
): LifecyclePreviewRequest {
  const command = {
    reasonCode,
    ...(note.trim() ? { note: note.trim() } : {}),
  };

  switch (action) {
    case 'SUSPEND':
      return {
        action,
        ...command,
        reasonCode: reasonCode as Extract<
          LifecyclePreviewRequest,
          { action: 'SUSPEND' }
        >['reasonCode'],
        ...(contractIds.length ? { contractIds } : {}),
      };
    case 'REACTIVATE':
      return {
        action,
        ...command,
        reasonCode: reasonCode as Extract<
          LifecyclePreviewRequest,
          { action: 'REACTIVATE' }
        >['reasonCode'],
        ...(contractIds.length ? { contractIds } : {}),
      };
    case 'TERMINATE':
      return {
        action,
        ...command,
        reasonCode: reasonCode as Extract<
          LifecyclePreviewRequest,
          { action: 'TERMINATE' }
        >['reasonCode'],
        contractIds,
      };
  }
}

function getErrorFeedback(error: unknown, isPreview: boolean): LifecycleFeedback {
  if (error instanceof ApiError && error.status === 409) {
    if (error.code === 'SUBSCRIBER_STATUS_DERIVED') {
      return {
        title: 'Usa las acciones de servicios',
        description:
          'El estado del suscriptor se actualiza con sus servicios. Usa “Suspender servicios” o “Reactivar servicios” en la ficha.',
        goToServices: true,
        closeOnly: true,
      };
    }
    if (error.code === 'SUBSCRIBER_CANCELLED') {
      return {
        title: 'No puedes crear ni activar servicios',
        description: 'No puedes crear ni activar servicios para un suscriptor cancelado.',
        closeOnly: true,
      };
    }
    if (error.code === 'SUBSCRIBER_SUSPENDED_FOR_DELINQUENCY') {
      return {
        title: 'No puedes activar este servicio',
        description:
          'No puedes activar este servicio porque el suscriptor está suspendido por mora. Puedes guardarlo como borrador.',
        closeOnly: true,
      };
    }
  }

  return {
    title: isPreview ? 'No pudimos cargar la vista previa' : 'No pudimos completar el cambio',
    description:
      error instanceof ApiError && error.message
        ? error.message
        : isPreview
          ? 'Intenta de nuevo antes de confirmar.'
          : 'Revisa los servicios e inténtalo de nuevo.',
  };
}

function contractDisplayName(contract: Contract): string {
  const name = contractServiceName(contract);
  return privacyDisplayValue(name, {
    anonymizedAt: contract.titularAnonymizedAt,
    emptyValue: 'Servicio',
  });
}

function countCopy(action: LifecycleAction, count: number): string {
  const service = count === 1 ? 'servicio' : 'servicios';
  const one = count === 1;
  if (action === 'SUSPEND') return `Se ${one ? 'suspenderá' : 'suspenderán'} ${count} ${service}.`;
  if (action === 'REACTIVATE')
    return `Se ${one ? 'reactivará' : 'reactivarán'} ${count} ${service}.`;
  return count === 1 ? 'Se terminará 1 servicio.' : `Se terminarán ${count} servicios.`;
}

function confirmationLabel(action: LifecycleAction, count: number): string {
  const service = count === 1 ? 'servicio' : 'servicios';
  if (action === 'SUSPEND') return `Suspender ${count} ${service}`;
  if (action === 'REACTIVATE') return `Reactivar ${count} ${service}`;
  return count === 1 ? 'Terminar servicio' : `Terminar ${count} servicios`;
}

export function SubscriberLifecycleDialog({
  open,
  onOpenChange,
  subscriberId,
  contracts,
  action,
  contractId,
  onSuccess,
  onGoToServices,
}: SubscriberLifecycleDialogProps) {
  const applyingRef = useRef(false);
  const previousStepRef = useRef<1 | 2>(1);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const scheduleInitialFocus = useDeferredInitialFocus();
  const eligibleContracts = useMemo(
    () =>
      contracts.filter(
        (contract) =>
          isEligibleLifecycleContract(contract, action) &&
          (!contractId || contract.id === contractId),
      ),
    [action, contractId, contracts],
  );
  const [step, setStep] = useState<1 | 2>(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [reasonCode, setReasonCode] = useState<LifecycleReasonCode | ''>('');
  const [reasonTouched, setReasonTouched] = useState(false);
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<LifecyclePreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [feedback, setFeedback] = useState<LifecycleFeedback | null>(null);
  const reasonOptions = useMemo(() => lifecycleReasonOptions(action), [action]);
  const selectionLocked =
    Boolean(contractId) || action === 'TERMINATE' || eligibleContracts.length <= 1;
  const selectedContracts = eligibleContracts.filter((contract) =>
    selectedIds.includes(contract.id),
  );
  const canPreview = selectedIds.length > 0 && Boolean(reasonCode) && !previewLoading;
  const canApply = Boolean(preview && preview.affectedContracts.length > 0) && !applying;

  useEffect(() => {
    if (!open) return;

    setStep(1);
    setSelectedIds(eligibleContracts.map((contract) => contract.id));
    setReasonCode('');
    setReasonTouched(false);
    setNote('');
    setPreview(null);
    setFeedback(null);
    setPreviewLoading(false);
    setApplying(false);
    applyingRef.current = false;
    previousStepRef.current = 1;
  }, [eligibleContracts, open]);

  useEffect(() => {
    if (previousStepRef.current === step) return;
    previousStepRef.current = step;

    return scheduleInitialFocus(titleRef.current);
  }, [scheduleInitialFocus, step]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && applyingRef.current) return;
    onOpenChange(nextOpen);
  };

  const invalidatePreview = () => {
    setPreview(null);
    setFeedback(null);
    setStep(1);
  };

  const handlePreview = async () => {
    if (!canPreview || !reasonCode) return;
    setPreviewLoading(true);
    setFeedback(null);
    try {
      const response = await subscribersApi.previewServices(
        subscriberId,
        buildPreviewRequest(action, reasonCode, note, selectedIds),
      );
      setPreview(response);
      setStep(2);
    } catch (error) {
      setFeedback(getErrorFeedback(error, true));
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleApply = async () => {
    if (!preview || preview.affectedContracts.length === 0 || applying) return;
    applyingRef.current = true;
    setApplying(true);
    setFeedback(null);
    const affectedContractIds = preview.affectedContracts.map((contract) => contract.id);
    const notePayload = note.trim() ? { note: note.trim() } : {};

    try {
      if (contractId) {
        if (action === 'SUSPEND') {
          const command: LifecycleSuspendCommand = {
            reasonCode: reasonCode as LifecycleSuspendCommand['reasonCode'],
            ...notePayload,
          };
          await contractsApi.suspend(contractId, command);
        } else if (action === 'REACTIVATE') {
          const command: LifecycleReactivateCommand = {
            reasonCode: reasonCode as LifecycleReactivateCommand['reasonCode'],
            ...notePayload,
          };
          await contractsApi.reactivate(contractId, command);
        } else {
          const command: LifecycleTerminateCommand = {
            reasonCode: reasonCode as LifecycleTerminateCommand['reasonCode'],
            contractIds: affectedContractIds,
            ...notePayload,
          };
          await contractsApi.terminate(contractId, command);
        }
      } else if (action === 'SUSPEND') {
        const command: LifecycleSuspendCommand = {
          reasonCode: reasonCode as LifecycleSuspendCommand['reasonCode'],
          ...(affectedContractIds.length ? { contractIds: affectedContractIds } : {}),
          ...notePayload,
        };
        await subscribersApi.suspendServices(subscriberId, command);
      } else if (action === 'REACTIVATE') {
        const command: LifecycleReactivateCommand = {
          reasonCode: reasonCode as LifecycleReactivateCommand['reasonCode'],
          ...(affectedContractIds.length ? { contractIds: affectedContractIds } : {}),
          ...notePayload,
        };
        await subscribersApi.reactivateServices(subscriberId, command);
      } else {
        const command: LifecycleTerminateCommand = {
          reasonCode: reasonCode as LifecycleTerminateCommand['reasonCode'],
          contractIds: affectedContractIds,
          ...notePayload,
        };
        await subscribersApi.terminateServices(subscriberId, command);
      }

      await onSuccess(action, preview.affectedContracts.length);
      applyingRef.current = false;
      setApplying(false);
      onOpenChange(false);
    } catch (error) {
      applyingRef.current = false;
      setApplying(false);
      setFeedback(getErrorFeedback(error, false));
    }
  };

  const title = step === 1 ? ACTION_COPY[action].title : 'Revisa el cambio';
  const previewCount = preview?.affectedContracts.length ?? 0;

  const skeletons = (
    <div className="space-y-3" aria-busy="true">
      <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
        Calculando la vista previa…
      </p>
      <SkeletonBlock className="h-14 rounded-xl" />
      <SkeletonBlock className="h-12 rounded-xl" />
    </div>
  );

  // Suspender y terminar cortan el servicio: su botón final lo dice (reactivar no).
  const applyVariant = action === 'REACTIVATE' ? 'primary' : 'destructive';

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="md" busy={applying}>
        <DialogHeader>
          <DialogTitle ref={titleRef} tabIndex={-1}>
            {title}
          </DialogTitle>
          <DialogDescription>
            {step === 1
              ? ACTION_COPY[action].description
              : 'Confirma el efecto antes de aplicar el cambio.'}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-4">
          <Stepper
            steps={LIFECYCLE_STEPS}
            current={step === 1 ? 'services' : 'preview'}
            aria-label="Pasos del cambio de estado"
          />

          {feedback && (
            <Alert
              variant={feedback.goToServices ? 'neutral' : 'error'}
              live="assertive"
              action={
                feedback.goToServices ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      handleOpenChange(false);
                      onGoToServices();
                    }}
                  >
                    Ir a servicios
                  </Button>
                ) : undefined
              }
            >
              <AlertTitle>{feedback.title}</AlertTitle>
              <AlertDescription>{feedback.description}</AlertDescription>
            </Alert>
          )}

          {step === 1 ? (
            <>
              {eligibleContracts.length === 0 ? (
                <Alert variant="neutral">
                  <AlertTitle>No hay servicios disponibles</AlertTitle>
                  <AlertDescription>
                    Revisa los servicios registrados antes de continuar.
                  </AlertDescription>
                </Alert>
              ) : eligibleContracts.length === 1 || selectionLocked ? (
                <Card variant="soft" density="compact">
                  <CardContent>
                    <p className="text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      Se incluirá 1 servicio
                    </p>
                    <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      {contractDisplayName(eligibleContracts[0]!)}
                    </p>
                  </CardContent>
                </Card>
              ) : (
                <CheckboxGroup
                  legend="Servicios a incluir"
                  value={selectedIds}
                  onValueChange={(next) => {
                    invalidatePreview();
                    setSelectedIds(next);
                  }}
                  options={eligibleContracts.map((contract) => ({
                    value: contract.id,
                    label: (
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">
                          {contractDisplayName(contract)}
                        </span>
                        <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {CONTRACT_STATUS_META[contract.status].label}
                        </span>
                      </span>
                    ),
                  }))}
                />
              )}

              {selectedIds.length === 0 && (
                <p className="text-sm text-error-700 dark:text-error-400" role="alert">
                  Selecciona al menos un servicio para continuar.
                </p>
              )}

              <Select
                id="lifecycle-reason"
                label="Motivo *"
                required
                aria-required="true"
                value={reasonCode}
                onChange={(event) => {
                  setReasonCode(event.target.value as LifecycleReasonCode | '');
                  invalidatePreview();
                }}
                onBlur={() => setReasonTouched(true)}
                options={reasonOptions}
                placeholder="Selecciona un motivo"
              >
                <option value="">Selecciona un motivo</option>
              </Select>
              {reasonTouched && !reasonCode && (
                <p className="text-sm text-error-700 dark:text-error-400" role="status">
                  Selecciona un motivo.
                </p>
              )}

              <Textarea
                id="lifecycle-note"
                label="Nota (opcional)"
                value={note}
                maxLength={500}
                showCount
                rows={3}
                placeholder="Agrega un detalle para el historial."
                onChange={(event) => {
                  setNote(event.target.value);
                  invalidatePreview();
                }}
              />

              {previewLoading && skeletons}
            </>
          ) : (
            <>
              {previewLoading ? (
                skeletons
              ) : preview ? (
                <>
                  {preview.affectedContracts.length === 0 ? (
                    <Alert
                      variant="neutral"
                      action={
                        <Button type="button" variant="secondary" onClick={() => setStep(1)}>
                          Volver a editar
                        </Button>
                      }
                    >
                      <AlertTitle>No hay cambios para aplicar.</AlertTitle>
                      <AlertDescription>
                        Revisa los servicios seleccionados y vuelve a intentarlo.
                      </AlertDescription>
                    </Alert>
                  ) : (
                    <>
                      <Card variant="soft" density="compact">
                        <CardContent>
                          <p className="font-semibold text-iwana-primary dark:text-white/90">
                            {countCopy(action, previewCount)}
                          </p>
                          <ul className="mt-3 space-y-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                            {preview.affectedContracts.map((affected) => {
                              const contract = contracts.find((item) => item.id === affected.id);
                              return (
                                <li
                                  key={affected.id}
                                  className="flex flex-wrap justify-between gap-2"
                                >
                                  <span>
                                    {contract ? contractDisplayName(contract) : 'Servicio'}
                                  </span>
                                  <span>
                                    {CONTRACT_STATUS_META[affected.fromStatus].label} →{' '}
                                    {CONTRACT_STATUS_META[affected.toStatus].label}
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        </CardContent>
                      </Card>

                      <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                        {preview.subscriberStatus.from === preview.subscriberStatus.to
                          ? 'El estado del suscriptor no cambia.'
                          : `El suscriptor quedará ${SUBSCRIBER_STATUS_META[preview.subscriberStatus.to].label}.`}
                      </p>

                      {action === 'TERMINATE' && !preview.hasLiveContracts && (
                        <Alert variant="neutral">
                          <AlertTitle>Sin servicios vigentes</AlertTitle>
                          <AlertDescription>
                            El suscriptor no tendrá servicios activos ni suspendidos. Su estado no
                            cambiará automáticamente.
                          </AlertDescription>
                        </Alert>
                      )}

                      {preview.warnings.map((warning) => {
                        const warningCopy = WARNING_COPY[warning.code];
                        const relatedServices = warning.contractIds
                          .map((id) => contracts.find((contract) => contract.id === id))
                          .filter((contract): contract is Contract => Boolean(contract))
                          .map(contractDisplayName);
                        return (
                          <Alert key={warning.code} variant="warning">
                            <AlertTitle>{warningCopy.title}</AlertTitle>
                            <AlertDescription>
                              {warningCopy.description}
                              {relatedServices.length > 0 && (
                                <span className="mt-1 block">
                                  Servicios relacionados: {relatedServices.join(', ')}.
                                </span>
                              )}
                            </AlertDescription>
                          </Alert>
                        );
                      })}
                    </>
                  )}
                </>
              ) : null}
            </>
          )}
        </DialogBody>

        <DialogFooter>
          {step === 1 ? (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={previewLoading}
                onClick={() => handleOpenChange(false)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                loading={previewLoading}
                disabled={!canPreview || eligibleContracts.length === 0}
                onClick={() => void handlePreview()}
              >
                {feedback?.title === 'No pudimos cargar la vista previa'
                  ? 'Reintentar vista previa'
                  : 'Ver vista previa'}
              </Button>
            </>
          ) : (
            <>
              {feedback?.closeOnly ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={applying}
                  onClick={() => handleOpenChange(false)}
                >
                  Cerrar
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={applying}
                    onClick={() => setStep(1)}
                  >
                    Volver
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={applying}
                    onClick={() => handleOpenChange(false)}
                  >
                    Cancelar
                  </Button>
                </>
              )}
              {feedback && !feedback.closeOnly && (
                <Button
                  type="button"
                  variant={applyVariant}
                  loading={applying}
                  disabled={applying || !preview || preview.affectedContracts.length === 0}
                  onClick={() => void handleApply()}
                >
                  Reintentar
                </Button>
              )}
              {!feedback && (
                <Button
                  type="button"
                  variant={applyVariant}
                  loading={applying}
                  disabled={!canApply}
                  onClick={() => void handleApply()}
                >
                  {applying
                    ? action === 'SUSPEND'
                      ? 'Suspendiendo…'
                      : action === 'REACTIVATE'
                        ? 'Reactivando…'
                        : 'Terminando…'
                    : confirmationLabel(action, previewCount)}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
