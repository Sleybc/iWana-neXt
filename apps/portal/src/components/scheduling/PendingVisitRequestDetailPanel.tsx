'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, CircleAlert, ClipboardList, Info, X } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  EmptyState,
  Input,
  Panel,
  SkeletonBlock,
} from '@iwana/ui';
import type {
  UpdateWfmVisitRequestContextDto,
  WfmVisitRequest,
  EventNonRealizationAttempt,
} from '@/lib/api-client';
import { wfmApi } from '@/lib/api-client';
import { getOperatingWindowMessage, useOperatingWindow } from './useOperatingWindow';
import {
  formatVisitRequestTerritory,
  getVisitRequestMissingFields,
  getVisitRequestOriginLabel,
  getVisitRequestPresentationStatus,
  getVisitRequestReferenceLabel,
  getVisitRequestStatusDescription,
  getVisitRequestStatusLabel,
  getVisitRequestStatusVariant,
  isTerminalVisitRequestStatus,
  getVisitRequestTitle,
} from './pending-visits-ui';
import {
  getWorkOrderPriorityLabel,
  getWorkOrderPriorityVariant,
  getWfmWorkTypeLabel,
} from './scheduling-ui';
import { toIsoFromLocalDateAndTime, toLocalDateTimeParts } from './schedule-event-time';
import { DispatchDrawerPortal } from './DispatchDrawerPortal';
import {
  isRestrictedValue,
  useVisitRequestFieldAccess,
  VISIT_REQUEST_RESTRICTED_LABEL,
} from './visit-request-field-access';
import { formatInstantDate } from '@/lib/agenda-time';
import { useAgendaTimeZone } from './agenda-zone';

interface PendingVisitRequestDetailPanelProps {
  selectedVisitRequest: WfmVisitRequest | null;
  customerDisplayName?: string | null;
  isSavingContext: boolean;
  onSaveContext: (payload: UpdateWfmVisitRequestContextDto) => Promise<void>;
  schedulingHref: string | null;
  presentation?: 'inline' | 'drawer';
  open?: boolean;
  onClose?: () => void;
}

interface ContextDraft {
  address: string;
  municipality: string;
  sector: string;
  description: string;
  requestedWindowStartDate: string;
  requestedWindowStartTime: string;
  requestedWindowEndDate: string;
  requestedWindowEndTime: string;
}

function toNullableTrimmedText(value: string): string | null {
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
}

function toNullableIsoFromLocalDateAndTime(
  dateLocal: string,
  timeLocal: string,
  timeZone: string,
): string | null {
  return toIsoFromLocalDateAndTime(dateLocal, timeLocal, timeZone) ?? null;
}

function buildContextPayload(
  draft: ContextDraft,
  addressRestricted: boolean,
  organizationSiteId: string | null,
  timeZone: string,
): UpdateWfmVisitRequestContextDto {
  return {
    // B-06: la API valida la sede actual y la nueva; sin esta clave un perfil de sede recibe 403.
    organizationSiteId,
    // Con la dirección restringida no se envía: un `null` la borraría.
    ...(addressRestricted ? {} : { address: toNullableTrimmedText(draft.address) }),
    municipality: toNullableTrimmedText(draft.municipality),
    sector: toNullableTrimmedText(draft.sector),
    description: toNullableTrimmedText(draft.description),
    requestedWindowStartAt: toNullableIsoFromLocalDateAndTime(
      draft.requestedWindowStartDate,
      draft.requestedWindowStartTime,
      timeZone,
    ),
    requestedWindowEndAt: toNullableIsoFromLocalDateAndTime(
      draft.requestedWindowEndDate,
      draft.requestedWindowEndTime,
      timeZone,
    ),
  };
}

function toContextDraft(visitRequest: WfmVisitRequest | null, timeZone: string): ContextDraft {
  const startWindow = toLocalDateTimeParts(visitRequest?.requestedWindowStartAt, timeZone);
  const endWindow = toLocalDateTimeParts(visitRequest?.requestedWindowEndAt, timeZone);

  return {
    address: visitRequest?.address ?? '',
    municipality: visitRequest?.municipality ?? '',
    sector: visitRequest?.sector ?? '',
    description: visitRequest?.description ?? '',
    requestedWindowStartDate: startWindow.dateLocal,
    requestedWindowStartTime: startWindow.timeLocal,
    requestedWindowEndDate: endWindow.dateLocal,
    requestedWindowEndTime: endWindow.timeLocal,
  };
}

export function PendingVisitRequestDetailPanel({
  selectedVisitRequest,
  customerDisplayName,
  isSavingContext,
  onSaveContext,
  schedulingHref,
  presentation = 'inline',
  open = true,
  onClose,
}: PendingVisitRequestDetailPanelProps) {
  const timeZone = useAgendaTimeZone();
  const [contextDraft, setContextDraft] = useState<ContextDraft>(() =>
    toContextDraft(null, timeZone),
  );
  const [saveError, setSaveError] = useState<string | null>(null);
  /** ADR-077 — historial de intentos fallidos. */
  const [attempts, setAttempts] = useState<EventNonRealizationAttempt[] | null>(null);
  const [isLoadingAttempts, setIsLoadingAttempts] = useState(false);

  useEffect(() => {
    setContextDraft(toContextDraft(selectedVisitRequest, timeZone));
    setSaveError(null);
    // ADR-077 — cargar historial de intentos
    if (selectedVisitRequest?.scheduleEventId) {
      setIsLoadingAttempts(true);
      wfmApi.events
        .getAttempts(selectedVisitRequest.scheduleEventId)
        .then(setAttempts)
        .catch(() => setAttempts(null))
        .finally(() => setIsLoadingAttempts(false));
    } else {
      setAttempts(null);
    }
  }, [selectedVisitRequest, timeZone]);

  const presentationStatus = selectedVisitRequest
    ? getVisitRequestPresentationStatus(selectedVisitRequest)
    : null;
  const fieldAccess = useVisitRequestFieldAccess();
  const addressRestricted = isRestrictedValue(selectedVisitRequest?.address, fieldAccess.address);
  const missingFields = selectedVisitRequest
    ? getVisitRequestMissingFields(selectedVisitRequest, { addressRestricted })
    : [];
  const isTerminalVisitRequest = selectedVisitRequest
    ? isTerminalVisitRequestStatus(selectedVisitRequest.status)
    : false;
  const displayTitle =
    customerDisplayName && selectedVisitRequest?.originContext === 'CRM'
      ? customerDisplayName
      : selectedVisitRequest
        ? getVisitRequestTitle(selectedVisitRequest)
        : '';
  const { operatingWindow, operatingWindowError } = useOperatingWindow({
    workType: selectedVisitRequest?.workType,
    dateLocal: contextDraft.requestedWindowStartDate || null,
    organizationSiteId: selectedVisitRequest?.organizationSiteId ?? null,
    enabled: Boolean(selectedVisitRequest),
  });
  const operatingWindowMessage = getOperatingWindowMessage(operatingWindow);

  const isDrawer = presentation === 'drawer';

  if (!selectedVisitRequest) {
    if (isDrawer) {
      return null;
    }

    return (
      <Panel
        title="Solicitud pendiente"
        description="Selecciona una solicitud de la bandeja para revisar contexto y enviarla a la agenda central."
      >
        <EmptyState
          variant="embedded"
          icon={<ClipboardList />}
          title="Sin solicitud seleccionada"
          message="El detalle lateral se activará cuando elijas una fila de la bandeja de pendientes."
        />
      </Panel>
    );
  }

  const panelBody = (
    <Panel
      title={displayTitle}
      description="Prepara la solicitud y envíala a la agenda central para elegir técnico, fecha y hora."
      actions={
        isDrawer && onClose ? (
          <Button
            type="button"
            onClick={onClose}
            variant="secondary"
            size="icon-lg"
            aria-label="Cerrar panel"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <section className="space-y-3 rounded-2xl border border-gray-200 p-4 dark:border-dark-border dark:bg-dark-surface-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-gray-900 dark:text-white">{displayTitle}</p>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {getVisitRequestReferenceLabel(selectedVisitRequest)}
              </p>
            </div>
            {presentationStatus && (
              <Badge variant={getVisitRequestStatusVariant(presentationStatus)}>
                {getVisitRequestStatusLabel(presentationStatus)}
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <Badge variant="neutral">
              {getVisitRequestOriginLabel(selectedVisitRequest.originContext)}
            </Badge>
            <Badge variant={getWorkOrderPriorityVariant(selectedVisitRequest.priority)}>
              {getWorkOrderPriorityLabel(selectedVisitRequest.priority)}
            </Badge>
            <Badge variant="info">{getWfmWorkTypeLabel(selectedVisitRequest.workType)}</Badge>
          </div>

          {presentationStatus && (
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {getVisitRequestStatusDescription(presentationStatus)}
            </p>
          )}
        </section>

        {missingFields.length > 0 && (
          <Alert variant="warning" icon={<AlertTriangle />} live="polite">
            <AlertTitle>Hace falta completar contexto</AlertTitle>
            <AlertDescription>{`Aún faltan: ${missingFields.join(', ')}.`}</AlertDescription>
          </Alert>
        )}

        {selectedVisitRequest.workType === 'INSTALLATION' && operatingWindowError && (
          <Alert variant="warning" icon={<AlertTriangle />} live="polite">
            <AlertTitle>No fue posible resolver la ventana operativa</AlertTitle>
            <AlertDescription>{operatingWindowError}</AlertDescription>
          </Alert>
        )}

        {selectedVisitRequest.workType === 'INSTALLATION' &&
          !operatingWindowError &&
          operatingWindowMessage && (
            <Alert
              variant={operatingWindow?.status === 'OPEN' ? 'neutral' : 'warning'}
              icon={operatingWindow?.status === 'OPEN' ? <Info /> : <AlertTriangle />}
              live="polite"
            >
              <AlertTitle>
                {operatingWindow?.status === 'OPEN'
                  ? 'Ventana operativa aplicada'
                  : 'Fecha cerrada para recomendar'}
              </AlertTitle>
              <AlertDescription>{operatingWindowMessage}</AlertDescription>
            </Alert>
          )}

        {saveError && (
          <Alert variant="error" icon={<CircleAlert />} live="polite">
            <AlertTitle>No fue posible guardar el contexto</AlertTitle>
            <AlertDescription>{saveError}</AlertDescription>
          </Alert>
        )}

        {isTerminalVisitRequest && (
          <Alert variant="neutral" icon={<Info />} live="polite">
            <AlertTitle>Solicitud cerrada para despacho</AlertTitle>
            <AlertDescription>
              Esta solicitud ya no permite edición ni envío a la agenda central.
            </AlertDescription>
          </Alert>
        )}

        <section className="space-y-3 rounded-2xl border border-gray-200 p-4 dark:border-dark-border">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-gray-500 dark:text-gray-400">
              Contexto operativo
            </p>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
              Corrige la información mínima antes de abrir la agenda central.
            </p>
          </div>

          <Input
            id="pending-visit-address"
            label="Dirección operativa"
            value={contextDraft.address}
            disabled={isTerminalVisitRequest || addressRestricted}
            helperText={addressRestricted ? VISIT_REQUEST_RESTRICTED_LABEL : undefined}
            onChange={(event) => {
              setContextDraft((current) => ({ ...current, address: event.target.value }));
              setSaveError(null);
            }}
          />

          <div className="grid gap-3">
            <Input
              id="pending-visit-municipality"
              label="Municipio"
              value={contextDraft.municipality}
              disabled={isTerminalVisitRequest}
              onChange={(event) => {
                setContextDraft((current) => ({ ...current, municipality: event.target.value }));
                setSaveError(null);
              }}
            />
            <Input
              id="pending-visit-sector"
              label="Sector"
              value={contextDraft.sector}
              disabled={isTerminalVisitRequest}
              onChange={(event) => {
                setContextDraft((current) => ({ ...current, sector: event.target.value }));
                setSaveError(null);
              }}
            />
          </div>

          <Input
            id="pending-visit-description"
            label="Nota operativa"
            value={contextDraft.description}
            disabled={isTerminalVisitRequest}
            onChange={(event) => {
              setContextDraft((current) => ({ ...current, description: event.target.value }));
              setSaveError(null);
            }}
          />

          <div className="grid gap-3">
            <Input
              id="pending-visit-window-start-date"
              label="Inicio de ventana"
              type="date"
              value={contextDraft.requestedWindowStartDate}
              disabled={isTerminalVisitRequest}
              onChange={(event) => {
                setContextDraft((current) => ({
                  ...current,
                  requestedWindowStartDate: event.target.value,
                }));
                setSaveError(null);
              }}
            />
            <Input
              id="pending-visit-window-start-time"
              label="Hora inicio"
              type="time"
              value={contextDraft.requestedWindowStartTime}
              disabled={isTerminalVisitRequest}
              onChange={(event) => {
                setContextDraft((current) => ({
                  ...current,
                  requestedWindowStartTime: event.target.value,
                }));
                setSaveError(null);
              }}
            />
            <Input
              id="pending-visit-window-end-date"
              label="Fin de ventana"
              type="date"
              value={contextDraft.requestedWindowEndDate}
              disabled={isTerminalVisitRequest}
              onChange={(event) => {
                setContextDraft((current) => ({
                  ...current,
                  requestedWindowEndDate: event.target.value,
                }));
                setSaveError(null);
              }}
            />
            <Input
              id="pending-visit-window-end-time"
              label="Hora fin"
              type="time"
              value={contextDraft.requestedWindowEndTime}
              disabled={isTerminalVisitRequest}
              onChange={(event) => {
                setContextDraft((current) => ({
                  ...current,
                  requestedWindowEndTime: event.target.value,
                }));
                setSaveError(null);
              }}
            />
          </div>
        </section>

        {/* ADR-077 — historial de intentos */}
        {(selectedVisitRequest.retryCount ?? 0) > 0 && (
          <section className="space-y-3 rounded-2xl border border-gray-200 p-4 dark:border-dark-border">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-gray-500 dark:text-gray-400">
                Intentos anteriores
              </p>
              <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                Causas registradas en cada intento fallido de esta visita.
              </p>
            </div>
            {isLoadingAttempts ? (
              <SkeletonBlock className="h-16" />
            ) : attempts && attempts.length > 0 ? (
              <ul className="space-y-2" role="list">
                {attempts.map((attempt) => (
                  <li
                    key={attempt.eventId}
                    className="rounded-xl border border-gray-200 px-3 py-2 text-sm dark:border-dark-border"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-gray-900 dark:text-white">
                          {attempt.causeLabel ?? 'Causa no reportada'}
                        </p>
                        <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                          {formatInstantDate(attempt.scheduledStartAt, timeZone)} ·{' '}
                          {attempt.technicianName || 'Técnico no disponible'}
                        </p>
                        {attempt.reviewedCauseLabel &&
                          attempt.reviewedCauseLabel !== attempt.causeLabel && (
                            <p className="mt-0.5 text-xs text-warning-700 dark:text-warning-400">
                              Reclasificada: {attempt.reviewedCauseLabel}
                            </p>
                          )}
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        {attempt.evidenceSubmitted ? (
                          <Badge variant="info">Con evidencia</Badge>
                        ) : (
                          <Badge variant="warning">Sin evidencia</Badge>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Sin intentos registrados para esta solicitud.
              </p>
            )}
          </section>
        )}

        <section className="space-y-3 rounded-2xl border border-gray-200 p-4 dark:border-dark-border dark:bg-dark-surface-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-gray-500 dark:text-gray-400">
              Preparación para agenda
            </p>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
              La elección de técnico, fecha y hora ocurre en la agenda central.
            </p>
          </div>
          <dl className="grid gap-2 text-sm text-gray-600 dark:text-gray-300">
            <div>
              <dt className="font-semibold text-gray-900 dark:text-white">Territorio</dt>
              <dd>{formatVisitRequestTerritory(contextDraft.municipality, contextDraft.sector)}</dd>
            </div>
            <div>
              <dt className="font-semibold text-gray-900 dark:text-white">Acción principal</dt>
              <dd>Abrir la solicitud en la agenda central y completar el despacho allí.</dd>
            </div>
          </dl>

          <div className="flex flex-col gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              disabled={isTerminalVisitRequest}
              loading={isSavingContext}
              onClick={async () => {
                try {
                  setSaveError(null);
                  await onSaveContext(
                    buildContextPayload(
                      contextDraft,
                      addressRestricted,
                      selectedVisitRequest.organizationSiteId ?? null,
                      timeZone,
                    ),
                  );
                } catch (error) {
                  setSaveError(
                    error instanceof Error
                      ? error.message
                      : 'No fue posible guardar el contexto operativo.',
                  );
                }
              }}
            >
              Guardar contexto
            </Button>

            {schedulingHref ? (
              <Button asChild type="button" disabled={isTerminalVisitRequest}>
                <Link href={schedulingHref}>
                  Abrir en agenda
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            ) : (
              <Button type="button" disabled>
                Abrir en agenda
              </Button>
            )}

            {selectedVisitRequest.executionOrderId ? (
              <Button asChild type="button" variant="secondary">
                {/* Emisor actualizado a la URL canónica (F2, spec 2026-09-13 §4.2). */}
                <Link
                  href={`/dashboard/operations/execution-orders?executionOrderId=${selectedVisitRequest.executionOrderId}`}
                >
                  Abrir orden en Operaciones
                </Link>
              </Button>
            ) : null}
          </div>
        </section>
      </div>
    </Panel>
  );

  const panel = isDrawer ? (
    <aside className="min-h-0 flex-1 overflow-y-auto">{panelBody}</aside>
  ) : (
    panelBody
  );

  if (presentation === 'inline') {
    return panel;
  }

  return (
    <DispatchDrawerPortal open={open} onClose={() => onClose?.()} title={displayTitle}>
      {panel}
    </DispatchDrawerPortal>
  );
}
