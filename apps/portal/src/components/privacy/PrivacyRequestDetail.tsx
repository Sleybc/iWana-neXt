'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleDot } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  DescriptionItem,
  DescriptionList,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FormField,
  Input,
  LifecycleTimeline,
  LifecycleTimelineItem,
  OperationalSidePeek,
  Select,
  SkeletonBlock,
  Textarea,
  type TextareaProps,
} from '@iwana/ui';
import type {
  DataSubjectRequestDetail,
  ErasurePreview,
  RequestLegalBasis,
  RequestTaskKind,
  ResponseChannel,
} from '@iwana/shared';
import { ApiError, privacyApi } from '@/lib/api-client';
import { AssignTitularDialog } from './AssignTitularDialog';
import { EvidenceUploadField } from './EvidenceUploadField';
import {
  formatCivilDate,
  formatLocalDateTime,
  getPurposeLabel,
  getLabel,
  DOCUMENT_TYPE_LABELS,
  ERASURE_BLOCKER_LABELS,
  ERASURE_CATEGORY_OPTIONS,
  IDENTITY_METHOD_OPTIONS,
  LEGAL_BASIS_OPTIONS,
  PRIVACY_REQUEST_KINDS,
  PRIVACY_REQUEST_RIGHTS,
  PRIVACY_REQUEST_STATUSES,
  REQUESTER_KIND_OPTIONS,
  RESPONSE_CHANNEL_OPTIONS,
  getTodayInBogota,
} from './privacy-labels';

type Action = 'require-info' | 'complete' | 'extend' | 'resolve' | 'reject' | 'transfer' | 'verify';

const REQUEST_TASK_LABELS: Record<RequestTaskKind, string> = {
  SUSPENDER_COBRO_EXTERNO: 'Suspender el cobro en el sistema de facturación de la empresa',
  ENTREGAR_COPIA_DOCUMENTOS: 'Entregar copia de los documentos de aprobación',
  FORMULAR_DENUNCIA_OPERADOR: 'Formular la denuncia penal de la empresa',
  COMUNICAR_PLAZO_DENUNCIA: 'Comunicar al titular el plazo para denunciar',
  CLASIFICAR_DESTINO_TRASLADO: 'Clasificar la entidad destino del traslado',
  REVISAR_SUPRESION_NEGADA: 'Decidir si se suprimen los datos: el contrato terminó',
};
const REQUEST_TASK_NOTE_HELP: Record<RequestTaskKind, string> = {
  SUSPENDER_COBRO_EXTERNO: 'Describe la suspensión del cobro que quedó registrada.',
  ENTREGAR_COPIA_DOCUMENTOS: 'Indica los documentos que se entregaron.',
  FORMULAR_DENUNCIA_OPERADOR: 'Número de radicado o noticia criminal',
  COMUNICAR_PLAZO_DENUNCIA: 'Canal y fecha de la comunicación',
  CLASIFICAR_DESTINO_TRASLADO: 'Código institucional o decisión de la clasificación',
  REVISAR_SUPRESION_NEGADA:
    'Indica si los datos se anonimizaron o se conservan, y por qué. No escribas datos personales.',
};

/** Área de texto con «Insertar plantilla» junto a la etiqueta (§3.2, adorno de etiqueta). */
function TemplateTextarea({
  label,
  onInsertTemplate,
  ...textareaProps
}: Omit<TextareaProps, 'label'> & { label: string; onInsertTemplate: () => void }) {
  return (
    <FormField
      label={label}
      labelAdornment={
        <Button type="button" variant="ghost" size="sm" onClick={onInsertTemplate}>
          Insertar plantilla
        </Button>
      }
    >
      <Textarea {...textareaProps} />
    </FormField>
  );
}

function ChannelSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: ResponseChannel;
  onChange: (value: ResponseChannel) => void;
}) {
  return (
    <Select
      size="lg"
      label={label}
      value={value}
      onChange={(event) => onChange(event.target.value as ResponseChannel)}
    >
      {RESPONSE_CHANNEL_OPTIONS.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </Select>
  );
}

/** Declara que los datos con el mismo número y otro tipo de documento son de otra persona. */
function OtherDocumentReview({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div>
      <Checkbox
        size="lg"
        label={label}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        aria-describedby="privacy-other-document-help"
      />
      <p
        id="privacy-other-document-help"
        className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
      >
        Si son de la misma persona, no marques la casilla: corrige el tipo de documento y, si no
        puedes, escala el caso.
      </p>
    </div>
  );
}

/** Las fichas repetidas se anonimizan con la asignada: se avisa sin mostrar identificadores. */
function getAdditionalPartiesNotice(count: number): string | null {
  if (count === 0) return null;
  return count === 1
    ? 'También se anonimizará otra ficha con el mismo tipo y número de documento, aunque esté borrada.'
    : `También se anonimizarán ${count} fichas más con el mismo tipo y número de documento, aunque estén borradas.`;
}

function isClosed(status: string): boolean {
  return ['DESISTIDA', 'RESUELTA', 'NO_PROCEDENTE', 'TRASLADADA'].includes(status);
}

function getResponseTemplate(
  action: Action,
  kind: DataSubjectRequestDetail['request']['kind'],
  legalBasis: RequestLegalBasis,
): string | null {
  if (action === 'require-info')
    return 'Para continuar con la atención, necesitamos la siguiente información:';
  if (action === 'extend')
    return 'Solicitamos ampliar el plazo porque la revisión de la información requiere tiempo adicional. Explica aquí la razón concreta.';
  if (action === 'transfer')
    return 'Trasladamos la solicitud a la entidad competente para que continúe su atención. Explica aquí el motivo del traslado.';
  if (action === 'resolve') {
    if (kind === 'CONSULTA')
      return 'En respuesta a su consulta sobre el tratamiento de sus datos personales, le informamos:';
    if (kind === 'SUPLANTACION')
      return 'En respuesta al reporte recibido, le informamos sobre las medidas registradas para su caso:';
    return 'En respuesta a su reclamo relacionado con el tratamiento de sus datos personales, le informamos:';
  }
  if (action === 'reject') {
    if (legalBasis === 'DEBER_LEGAL_CONSERVACION')
      return 'La solicitud no procede respecto de los datos que debemos conservar por mandato legal. Explica aquí el deber aplicable.';
    if (legalBasis === 'DEBER_CONTRACTUAL')
      return 'La solicitud no procede mientras exista una obligación contractual vigente. Explica aquí la obligación aplicable.';
    if (legalBasis === 'SOLICITANTE_NO_LEGITIMADO')
      return 'No es posible atender la solicitud porque quien la presenta no acreditó legitimación para este trámite.';
    return 'La solicitud no procede por el siguiente motivo:';
  }
  return null;
}

export function PrivacyRequestDetail({
  requestId,
  open,
  onClose,
  canManage,
  canViewSensitive,
  onChanged,
}: {
  requestId: string | null;
  open: boolean;
  onClose: () => void;
  canManage: boolean;
  /** `privacy.requests.sensitive.read`: identidad de quien solicita, evidencia y vista previa de supresión. */
  canViewSensitive: boolean;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<DataSubjectRequestDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [missingItems, setMissingItems] = useState('');
  const [reason, setReason] = useState('');
  const [responseText, setResponseText] = useState('');
  const [channel, setChannel] = useState<ResponseChannel>('EMAIL');
  const [legalBasis, setLegalBasis] = useState<RequestLegalBasis>('SOLICITANTE_NO_LEGITIMADO');
  const [transferredTo, setTransferredTo] = useState('');
  const [dataChangeReference, setDataChangeReference] = useState('');
  const [identityMethod, setIdentityMethod] = useState('');
  const [evidenceMediaId, setEvidenceMediaId] = useState<string | null>(null);
  const [erasurePreview, setErasurePreview] = useState<ErasurePreview | null>(null);
  const [erasureDialogOpen, setErasureDialogOpen] = useState(false);
  const [erasureLoading, setErasureLoading] = useState(false);
  const [erasureError, setErasureError] = useState<string | null>(null);
  const [erasureNotice, setErasureNotice] = useState<string | null>(null);
  const [erasureConfirmed, setErasureConfirmed] = useState(false);
  const [otherDocumentReviewed, setOtherDocumentReviewed] = useState(false);
  // Sin vista previa (revocación), solo el rechazo de la API dice que hace falta revisar.
  const [reviewRequired, setReviewRequired] = useState(false);
  const [taskToComplete, setTaskToComplete] = useState<
    DataSubjectRequestDetail['tasks'][number] | null
  >(null);
  const [taskNote, setTaskNote] = useState('');
  const [taskCompletionError, setTaskCompletionError] = useState<string | null>(null);
  const [titularDialogOpen, setTitularDialogOpen] = useState(false);
  // Destino del foco si el disparador de un diálogo ya no existe (§3.16): el título de la identidad.
  const returnFocusRef = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    if (!requestId) return;
    setLoading(true);
    setError(null);
    try {
      setDetail(await privacyApi.getRequest(requestId));
    } catch (loadError) {
      setError(
        loadError instanceof ApiError ? loadError.message : 'No fue posible cargar el detalle.',
      );
    } finally {
      setLoading(false);
    }
  }, [requestId]);

  const loadErasurePreview = async (notice?: string) => {
    if (!requestId || !canViewSensitive) return;
    setErasureLoading(true);
    setErasureError(null);
    setOtherDocumentReviewed(false);
    if (notice) setErasureNotice(notice);
    try {
      setErasurePreview(await privacyApi.getErasurePreview(requestId));
    } catch (previewError) {
      setErasurePreview(null);
      setErasureError(
        previewError instanceof ApiError
          ? previewError.message
          : 'No fue posible cargar la vista previa de supresión.',
      );
    } finally {
      setErasureLoading(false);
    }
  };

  useEffect(() => {
    if (open && requestId) void load();
    else {
      setDetail(null);
      setAction(null);
      setNotice(null);
      setError(null);
      setErasureDialogOpen(false);
      setErasurePreview(null);
      setErasureConfirmed(false);
      setErasureError(null);
      setErasureNotice(null);
      setTaskToComplete(null);
      setTaskNote('');
      setTaskCompletionError(null);
      setTitularDialogOpen(false);
    }
  }, [load, open, requestId]);

  const resetDocumentReview = useCallback(() => {
    setOtherDocumentReviewed(false);
    setReviewRequired(false);
  }, []);

  useEffect(() => {
    resetDocumentReview();
  }, [open, requestId, resetDocumentReview]);

  const current = detail?.request;
  const editable = Boolean(current && !isClosed(current.status));
  const showVerify = Boolean(
    canManage &&
    current?.identityStatus === 'PENDIENTE' &&
    ['RADICADA', 'INCOMPLETA'].includes(current.status),
  );
  const showTransfer = Boolean(
    editable &&
    ['RADICADA', 'INCOMPLETA', 'EN_TRAMITE', 'PRORROGADA'].includes(current?.status ?? ''),
  );
  const showReject = Boolean(
    editable &&
    ['RADICADA', 'INCOMPLETA', 'EN_TRAMITE', 'PRORROGADA'].includes(current?.status ?? ''),
  );
  const showComplete = Boolean(
    current?.identityStatus === 'VERIFICADA' && ['RADICADA', 'INCOMPLETA'].includes(current.status),
  );
  const rejectBasisOptions =
    current?.identityStatus === 'PENDIENTE'
      ? LEGAL_BASIS_OPTIONS.filter((item) => item.value === 'SOLICITANTE_NO_LEGITIMADO')
      : LEGAL_BASIS_OPTIONS;
  const missingTitular = Boolean(
    current &&
    !current.partyId &&
    ['RADICADA', 'INCOMPLETA', 'EN_TRAMITE', 'PRORROGADA'].includes(current.status),
  );
  const erasureBlocked = current?.right === 'SUPRIMIR' && !canViewSensitive;
  const showErasureDialog = action === 'resolve' && current?.right === 'SUPRIMIR';

  const previewNeedsReview = Boolean(erasurePreview?.blockers.includes('TITULAR_DOCUMENT_REVIEW'));
  // Solo la revisión pendiente se puede levantar desde aquí; cualquier otro bloqueo impide.
  const erasureAllowed = Boolean(
    erasurePreview &&
    (erasurePreview.eligible ||
      (otherDocumentReviewed &&
        erasurePreview.blockers.every((blocker) => blocker === 'TITULAR_DOCUMENT_REVIEW'))),
  );
  const sendsDocumentReview =
    otherDocumentReviewed && (current?.right === 'SUPRIMIR' ? previewNeedsReview : reviewRequired);

  const additionalPartiesNotice = getAdditionalPartiesNotice(
    erasurePreview?.additionalPartyIds.length ?? 0,
  );

  const submitAction = async () => {
    if (!current || !requestId || !action) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (action === 'require-info') {
        await privacyApi.requireInfo(requestId, { missingItems, channel });
      } else if (action === 'complete') {
        await privacyApi.completeRequest(requestId);
      } else if (action === 'extend') {
        await privacyApi.extendRequest(requestId, { reason });
      } else if (action === 'resolve') {
        await privacyApi.resolveRequest(requestId, {
          responseText,
          responseChannel: channel,
          ...(dataChangeReference.trim()
            ? { dataChangeReference: dataChangeReference.trim() }
            : {}),
          ...(sendsDocumentReview ? { otherDocumentTypeReviewed: true as const } : {}),
          ...(current.right === 'SUPRIMIR' && erasurePreview
            ? {
                erasure: {
                  confirm: true,
                  expedienteIds: erasurePreview.candidateExpedienteIds,
                  additionalPartyIds: erasurePreview.additionalPartyIds,
                },
              }
            : {}),
        });
      } else if (action === 'reject') {
        await privacyApi.rejectRequest(requestId, {
          responseText,
          responseChannel: channel,
          legalBasis,
        });
      } else if (action === 'transfer') {
        await privacyApi.transferRequest(requestId, { transferredTo, reason, channel });
      } else if (action === 'verify') {
        await privacyApi.verifyIdentity(requestId, {
          identityVerificationMethod:
            identityMethod as (typeof IDENTITY_METHOD_OPTIONS)[number]['value'],
          ...(evidenceMediaId ? { requesterEvidenceMediaId: evidenceMediaId } : {}),
        });
      }
      setAction(null);
      setErasureDialogOpen(false);
      setErasurePreview(null);
      setErasureConfirmed(false);
      resetDocumentReview();
      setNotice(
        action === 'resolve'
          ? current.right === 'SUPRIMIR'
            ? 'La solicitud se resolvió y la supresión quedó registrada.'
            : 'La respuesta quedó registrada. Confirma el envío por el canal elegido.'
          : 'El cambio quedó registrado.',
      );
      await load();
      onChanged();
    } catch (submitError) {
      if (
        action === 'resolve' &&
        current.right === 'SUPRIMIR' &&
        submitError instanceof ApiError &&
        submitError.code === 'PRIVACY_ERASURE_CANDIDATES_CHANGED'
      ) {
        setErasureConfirmed(false);
        await loadErasurePreview(
          'El alcance cambió mientras revisabas la solicitud. Revisa el resumen actualizado antes de confirmar.',
        );
        return;
      }
      if (
        action === 'resolve' &&
        submitError instanceof ApiError &&
        submitError.code === 'PRIVACY_REQUEST_TITULAR_REVIEW_REQUIRED'
      ) {
        if (current.right === 'SUPRIMIR') {
          // La vista previa en pantalla no traía el bloqueo: se vuelve a pedir.
          setErasureConfirmed(false);
          await loadErasurePreview(submitError.message);
          return;
        }
        setReviewRequired(true);
        setOtherDocumentReviewed(false);
      }
      setError(
        submitError instanceof ApiError
          ? submitError.message
          : 'No fue posible guardar el cambio. Revisa los datos e inténtalo de nuevo.',
      );
    } finally {
      setBusy(false);
    }
  };

  const titularAssigned = async () => {
    setTitularDialogOpen(false);
    // La vista previa anterior se calculó sin la ficha.
    setErasurePreview(null);
    setErasureConfirmed(false);
    resetDocumentReview();
    setError(null);
    setNotice('La ficha del titular quedó asignada.');
    // La respuesta de la asignación no trae los datos de quien presenta: se relee el detalle.
    await load();
    onChanged();
  };

  const openEvidence = async () => {
    if (!requestId || !canViewSensitive) return;
    setBusy(true);
    setError(null);
    try {
      const { url } = await privacyApi.getRequesterEvidence(requestId);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      setError('No fue posible abrir la evidencia. Solicita una URL nueva e inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  const launch = (next: Action) => {
    setError(null);
    resetDocumentReview();
    if (next === 'resolve' && erasureBlocked) return;
    if (next === 'resolve' && current?.right === 'SUPRIMIR') {
      setAction('resolve');
      setErasureDialogOpen(true);
      setErasurePreview(null);
      setErasureConfirmed(false);
      setErasureError(null);
      setErasureNotice(null);
      setResponseText(getResponseTemplate('resolve', current.kind, legalBasis) ?? '');
      void loadErasurePreview();
      return;
    }
    setAction(action === next ? null : next);
  };

  const closeErasureDialog = () => {
    setErasureDialogOpen(false);
    setAction(null);
    setErasureConfirmed(false);
    setErasureError(null);
    setErasureNotice(null);
    resetDocumentReview();
  };

  const closeTaskCompletionDialog = () => {
    setTaskToComplete(null);
    setTaskNote('');
    setTaskCompletionError(null);
  };

  const completeTask = async () => {
    if (!requestId || !taskToComplete || !taskNote.trim()) return;
    setBusy(true);
    setTaskCompletionError(null);
    try {
      await privacyApi.completeTask(requestId, taskToComplete.id, taskNote.trim());
      closeTaskCompletionDialog();
      await load();
      onChanged();
    } catch {
      setTaskCompletionError(
        'No fue posible cerrar la tarea. Revisa la nota e inténtalo de nuevo.',
      );
    } finally {
      setBusy(false);
    }
  };

  const insertTemplate = () => {
    if (!current || !action) return;
    const template = getResponseTemplate(action, current.kind, legalBasis);
    if (!template) return;
    if (action === 'require-info') setMissingItems(template);
    else if (action === 'extend') setReason(template);
    else if (action === 'transfer') setReason(template);
    else setResponseText(template);
  };

  const actionTitle =
    action === 'verify'
      ? 'Verificar identidad'
      : action === 'require-info'
        ? 'Pedir información'
        : action === 'complete'
          ? 'Registrar información recibida'
          : action === 'extend'
            ? 'Solicitar prórroga'
            : action === 'resolve'
              ? 'Responder y cerrar'
              : action === 'reject'
                ? 'Indicar que no procede'
                : 'Trasladar solicitud';

  return (
    <OperationalSidePeek
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Detalle de solicitud"
      description="Consulta su estado, fechas, actuaciones y tareas pendientes."
      eyebrow="Privacidad"
      size="wide"
    >
      {loading ? (
        <div className="space-y-3" aria-busy="true">
          <SkeletonBlock className="h-24" />
          <SkeletonBlock className="h-60" />
        </div>
      ) : null}
      {error && !current ? (
        <Alert
          variant="error"
          action={
            <Button variant="secondary" onClick={() => void load()}>
              Reintentar
            </Button>
          }
        >
          <AlertTitle>No fue posible cargar el detalle</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {!loading && !error && !current ? (
        <Card>
          <EmptyState
            variant="block"
            title="Solicitud no disponible"
            message="Actualiza la bandeja e inténtalo de nuevo."
          />
        </Card>
      ) : null}
      {current ? (
        <div className="space-y-5">
          {notice ? (
            <Alert variant="success">
              <AlertTitle>Cambio registrado</AlertTitle>
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          ) : null}
          {error ? (
            <Alert variant="error">
              <AlertTitle>No se guardó el cambio</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          {missingTitular ? (
            <Alert
              variant="warning"
              action={
                canManage ? (
                  <Button variant="secondary" onClick={() => setTitularDialogOpen(true)}>
                    Asignar titular
                  </Button>
                ) : undefined
              }
            >
              <AlertTitle>Falta la ficha del titular</AlertTitle>
              <AlertDescription>
                Asígnala para poder resolver o rechazar una supresión o una revocación.
              </AlertDescription>
            </Alert>
          ) : null}
          <Card role="region" aria-label="Resumen de la solicitud" className="@container">
            <CardContent>
              <DescriptionList>
                <DescriptionItem label="Tipo">
                  {getLabel(PRIVACY_REQUEST_KINDS, current.kind)}
                </DescriptionItem>
                <DescriptionItem label="Derecho">
                  {getLabel(PRIVACY_REQUEST_RIGHTS, current.right)}
                </DescriptionItem>
                <DescriptionItem label="Presentada por">
                  {getLabel(REQUESTER_KIND_OPTIONS, current.requesterKind)}
                </DescriptionItem>
                {current.purpose ? (
                  <DescriptionItem label="Finalidad">
                    {getPurposeLabel(current.purpose)}
                  </DescriptionItem>
                ) : null}
                <DescriptionItem label="Estado">
                  {getLabel(PRIVACY_REQUEST_STATUSES, current.status)}
                </DescriptionItem>
                <DescriptionItem label="Recibida">
                  {formatLocalDateTime(current.receivedAt)}
                </DescriptionItem>
                <DescriptionItem label="Fecha límite">
                  {formatCivilDate(current.extendedUntil ?? current.dueAt)}
                </DescriptionItem>
                <DescriptionItem label="Plazo de traslado">
                  {formatCivilDate(current.transferDueAt)}
                  {current.transferredLate ? (
                    <Badge variant="warning" className="ml-2">
                      Traslado extemporáneo
                    </Badge>
                  ) : null}
                </DescriptionItem>
                {current.impersonationComplaintDueAt ? (
                  <DescriptionItem label="Fecha estimada para presentar la denuncia" wide>
                    {formatCivilDate(current.impersonationComplaintDueAt)}
                  </DescriptionItem>
                ) : null}
                {current.responseText ? (
                  <DescriptionItem label="Respuesta registrada" wide>
                    {current.responseText}
                  </DescriptionItem>
                ) : null}
              </DescriptionList>
            </CardContent>
          </Card>

          {current.erasedAt ? (
            <Card role="region" aria-labelledby="privacy-erasure-result-title">
              <CardHeader>
                <CardTitle id="privacy-erasure-result-title">Supresión ejecutada</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <p className="text-sm">Fecha: {formatLocalDateTime(current.erasedAt)}</p>
                {current.erasureCategories.length > 0 ? (
                  <ul className="list-inside list-disc text-sm">
                    {current.erasureCategories.map((category) => (
                      <li key={category}>
                        {ERASURE_CATEGORY_OPTIONS.find((option) => option.value === category)
                          ?.label ?? 'Información anonimizada'}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm">No había datos personales que anonimizar.</p>
                )}
              </CardContent>
            </Card>
          ) : null}

          <Card
            role="region"
            aria-labelledby="privacy-requester-detail-title"
            className="@container"
          >
            <CardHeader>
              <CardTitle id="privacy-requester-detail-title" ref={returnFocusRef} tabIndex={-1}>
                Identidad de quien solicita
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <DescriptionList>
                <DescriptionItem label="Estado">
                  {current.identityStatus === 'VERIFICADA'
                    ? 'Verificada'
                    : 'Pendiente de verificación'}
                </DescriptionItem>
                {canManage && current.identityVerificationMethod ? (
                  <DescriptionItem label="Método">
                    {getLabel(IDENTITY_METHOD_OPTIONS, current.identityVerificationMethod)}
                  </DescriptionItem>
                ) : null}
                {canManage && current.identityVerifiedAt ? (
                  <DescriptionItem label="Verificada el">
                    {formatLocalDateTime(current.identityVerifiedAt)}
                  </DescriptionItem>
                ) : null}
                {canViewSensitive && current.requester ? (
                  <>
                    <DescriptionItem label="Nombre">{current.requester.name}</DescriptionItem>
                    <DescriptionItem label="Documento">
                      {DOCUMENT_TYPE_LABELS[current.requester.documentType]} ·{' '}
                      {current.requester.document}
                    </DescriptionItem>
                    <DescriptionItem label="Contacto" wide>
                      {current.requester.contact}
                    </DescriptionItem>
                  </>
                ) : null}
              </DescriptionList>
              {canViewSensitive && !current.requester ? (
                <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  Los datos personales de esta solicitud se eliminaron.
                </p>
              ) : null}
              {canViewSensitive ? (
                current.hasRequesterEvidence ? (
                  <Button variant="secondary" disabled={busy} onClick={() => void openEvidence()}>
                    Ver evidencia
                  </Button>
                ) : null
              ) : (
                <>
                  {current.hasRequesterEvidence ? (
                    <p className="text-sm">Evidencia adjunta</p>
                  ) : null}
                  <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    Tu usuario no puede ver los datos de quien solicita.
                  </p>
                </>
              )}
            </CardContent>
          </Card>

          {current.suspendedContractIds.length || (detail?.tasks.length ?? 0) > 0 ? (
            <Card role="region" aria-label="Tareas de la solicitud">
              <CardContent className="space-y-3">
                {current.suspendedContractIds.length ? (
                  <p className="font-medium">
                    {current.suspendedContractIds.length} contratos impugnados confirmados como
                    suspendidos.
                  </p>
                ) : null}
                {(detail?.tasks ?? []).map((task) => (
                  <Card key={task.id} variant="soft" density="compact">
                    <CardContent className="space-y-1">
                      <p className="text-sm font-medium">{REQUEST_TASK_LABELS[task.kind]}</p>
                      <p className="text-sm">
                        Vence: {formatCivilDate(task.dueAt)} ·{' '}
                        {task.doneAt
                          ? `Completada ${formatLocalDateTime(task.doneAt)}`
                          : 'Pendiente'}
                      </p>
                      {task.kind === 'COMUNICAR_PLAZO_DENUNCIA' &&
                      task.doneAt &&
                      getTodayInBogota(new Date(task.doneAt)) > task.dueAt ? (
                        <Badge variant="warning">Comunicación tardía</Badge>
                      ) : null}
                      {task.note ? <p className="text-sm">Nota: {task.note}</p> : null}
                      {!task.doneAt && canManage ? (
                        <Button
                          variant="secondary"
                          disabled={busy}
                          onClick={() => {
                            setTaskToComplete(task);
                            setTaskNote('');
                            setTaskCompletionError(null);
                          }}
                        >
                          Marcar como completada
                        </Button>
                      ) : null}
                    </CardContent>
                  </Card>
                ))}
              </CardContent>
            </Card>
          ) : null}

          <Card role="region" aria-labelledby="privacy-history-title">
            <CardHeader>
              <CardTitle id="privacy-history-title">Historial</CardTitle>
            </CardHeader>
            <CardContent>
              {detail?.events.length ? (
                <LifecycleTimeline aria-label="Historial de actuaciones">
                  {detail.events.map((event) => (
                    <LifecycleTimelineItem key={event.id} icon={<CircleDot />}>
                      <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                        {getLabel(PRIVACY_REQUEST_STATUSES, event.toStatus)}
                      </p>
                      <time className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                        {formatLocalDateTime(event.occurredAt)}
                      </time>
                    </LifecycleTimelineItem>
                  ))}
                </LifecycleTimeline>
              ) : (
                <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  Aún no hay actuaciones para mostrar.
                </p>
              )}
            </CardContent>
          </Card>

          {canManage && editable ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Acciones disponibles">
              {showVerify ? (
                <Button variant="secondary" onClick={() => launch('verify')}>
                  Verificar identidad
                </Button>
              ) : null}
              {['RADICADA', 'INCOMPLETA'].includes(current.status) ? (
                <Button variant="secondary" onClick={() => launch('require-info')}>
                  Pedir información
                </Button>
              ) : null}
              {showComplete ? (
                <Button variant="secondary" onClick={() => launch('complete')}>
                  Registrar información recibida
                </Button>
              ) : null}
              {!current.extendedUntil ? (
                <Button variant="secondary" onClick={() => launch('extend')}>
                  Solicitar prórroga
                </Button>
              ) : null}
              <Button
                disabled={erasureBlocked}
                aria-describedby={erasureBlocked ? 'privacy-erasure-blocked' : undefined}
                onClick={() => launch('resolve')}
              >
                {current.right === 'SUPRIMIR' ? 'Resolver' : 'Responder y cerrar'}
              </Button>
              {showReject ? (
                <Button variant="secondary" onClick={() => launch('reject')}>
                  Indicar que no procede
                </Button>
              ) : null}
              {showTransfer ? (
                <Button variant="secondary" onClick={() => launch('transfer')}>
                  Trasladar
                </Button>
              ) : null}
            </div>
          ) : null}

          {canManage && editable && erasureBlocked ? (
            <p
              id="privacy-erasure-blocked"
              className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
            >
              Para resolver una supresión tu usuario debe poder ver los datos de quien solicita.
              Pide ese acceso a un administrador.
            </p>
          ) : null}

          {action && !showErasureDialog ? (
            <Card variant="soft" role="region" aria-label="Datos del cambio">
              <CardContent className="space-y-4">
                <CardTitle>{actionTitle}</CardTitle>
                {action === 'verify' ? (
                  <>
                    <Select
                      size="lg"
                      label="Método de verificación"
                      value={identityMethod}
                      onChange={(event) => setIdentityMethod(event.target.value)}
                    >
                      <option value="">Selecciona un método</option>
                      {IDENTITY_METHOD_OPTIONS.map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.label}
                        </option>
                      ))}
                    </Select>
                    {identityMethod && identityMethod !== 'DOCUMENTO_PRESENCIAL' ? (
                      <EvidenceUploadField onUploaded={setEvidenceMediaId} />
                    ) : null}
                  </>
                ) : null}
                {action === 'require-info' ? (
                  <TemplateTextarea
                    id="privacy-missing-items"
                    label="Información necesaria"
                    maxLength={1000}
                    value={missingItems}
                    onChange={(event) => setMissingItems(event.target.value)}
                    onInsertTemplate={insertTemplate}
                  />
                ) : null}
                {action === 'extend' ? (
                  <TemplateTextarea
                    id="privacy-extension-reason"
                    label="Motivo de la prórroga"
                    maxLength={1000}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    onInsertTemplate={insertTemplate}
                  />
                ) : null}
                {action === 'transfer' ? (
                  <>
                    <Input
                      size="lg"
                      label="Entidad o persona destinataria"
                      maxLength={200}
                      value={transferredTo}
                      onChange={(event) => setTransferredTo(event.target.value)}
                    />
                    <TemplateTextarea
                      id="privacy-transfer-reason"
                      label="Motivo"
                      maxLength={1000}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      onInsertTemplate={insertTemplate}
                    />
                  </>
                ) : null}
                {action === 'resolve' || action === 'reject' ? (
                  <>
                    <TemplateTextarea
                      id="privacy-response-text"
                      label="Respuesta"
                      maxLength={4000}
                      value={responseText}
                      onChange={(event) => setResponseText(event.target.value)}
                      onInsertTemplate={insertTemplate}
                    />
                    <ChannelSelect
                      label="Canal de respuesta"
                      value={channel}
                      onChange={setChannel}
                    />
                  </>
                ) : null}
                {action === 'reject' ? (
                  <>
                    <Select
                      size="lg"
                      label="Motivo por el que no procede"
                      value={legalBasis}
                      onChange={(event) => setLegalBasis(event.target.value as RequestLegalBasis)}
                    >
                      {rejectBasisOptions.map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.label}
                        </option>
                      ))}
                    </Select>
                    {current.identityStatus === 'PENDIENTE' ? (
                      <p className="text-sm">
                        Con la identidad pendiente, solo se puede indicar que quien presenta la
                        solicitud no está legitimado para este trámite.
                      </p>
                    ) : null}
                    {legalBasis === 'OTRO' ? (
                      <p className="text-sm">Explica la razón en el campo Respuesta.</p>
                    ) : null}
                  </>
                ) : null}
                {action === 'resolve' && ['ACTUALIZAR', 'RECTIFICAR'].includes(current.right) ? (
                  <Input
                    size="lg"
                    label="Referencia del cambio realizado (opcional)"
                    maxLength={200}
                    value={dataChangeReference}
                    onChange={(event) => setDataChangeReference(event.target.value)}
                  />
                ) : null}
                {action === 'resolve' && reviewRequired ? (
                  <OtherDocumentReview
                    label="Revisé esos datos y son de otra persona."
                    checked={otherDocumentReviewed}
                    onChange={setOtherDocumentReviewed}
                  />
                ) : null}
                {action === 'require-info' || action === 'transfer' ? (
                  <ChannelSelect label="Canal" value={channel} onChange={setChannel} />
                ) : null}
                {action === 'complete' && current.identityStatus !== 'VERIFICADA' ? (
                  <Alert variant="warning">
                    <AlertTitle>Falta verificar la identidad</AlertTitle>
                    <AlertDescription>
                      Registra la verificación antes de completar este requerimiento.
                    </AlertDescription>
                  </Alert>
                ) : null}
                <div className="flex justify-end gap-2">
                  <Button variant="secondary" disabled={busy} onClick={() => setAction(null)}>
                    Cancelar
                  </Button>
                  <Button
                    onClick={() => void submitAction()}
                    disabled={
                      busy ||
                      (action === 'verify' &&
                        (!identityMethod ||
                          (identityMethod !== 'DOCUMENTO_PRESENCIAL' && !evidenceMediaId))) ||
                      (action === 'require-info' && !missingItems.trim()) ||
                      (action === 'extend' && !reason.trim()) ||
                      (action === 'transfer' && (!transferredTo.trim() || !reason.trim())) ||
                      ((action === 'resolve' || action === 'reject') && !responseText.trim()) ||
                      (action === 'resolve' && reviewRequired && !otherDocumentReviewed) ||
                      (action === 'reject' &&
                        current.identityStatus === 'PENDIENTE' &&
                        legalBasis !== 'SOLICITANTE_NO_LEGITIMADO')
                    }
                  >
                    {busy ? 'Guardando…' : 'Confirmar'}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}
      {current ? (
        <AssignTitularDialog
          requestId={current.id}
          requesterKind={current.requesterKind}
          open={titularDialogOpen}
          onClose={() => setTitularDialogOpen(false)}
          onAssigned={() => void titularAssigned()}
          onStale={() => void load()}
          returnFocusFallbackRef={returnFocusRef}
        />
      ) : null}
      <Dialog
        open={erasureDialogOpen}
        onOpenChange={(next) => {
          if (!next) closeErasureDialog();
          else setErasureDialogOpen(true);
        }}
      >
        <DialogContent size="md" busy={busy} returnFocusFallbackRef={returnFocusRef}>
          <DialogHeader>
            <DialogTitle>Revisar supresión de datos</DialogTitle>
            <DialogDescription>
              Confirma el alcance antes de anonimizar los datos personales de forma irreversible.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {erasureNotice ? (
              <Alert variant="primary">
                <AlertTitle>Vista previa actualizada</AlertTitle>
                <AlertDescription>{erasureNotice}</AlertDescription>
              </Alert>
            ) : null}
            {erasureError ? (
              <Alert
                variant="error"
                action={
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={erasureLoading}
                    onClick={() => void loadErasurePreview()}
                  >
                    Reintentar
                  </Button>
                }
              >
                <AlertTitle>No fue posible cargar la vista previa</AlertTitle>
                <AlertDescription>{erasureError}</AlertDescription>
              </Alert>
            ) : null}
            {erasureLoading ? (
              <div className="space-y-3" aria-busy="true" aria-live="polite">
                <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  Cargando la vista previa…
                </p>
                <SkeletonBlock className="h-28" />
              </div>
            ) : null}
            {erasurePreview ? (
              <>
                <section aria-label="Resumen de datos que se anonimizarán" className="space-y-3">
                  <p className="font-medium">
                    Expedientes encontrados:{' '}
                    <span className="tabular-nums">
                      {erasurePreview.candidateExpedienteIds.length}
                    </span>
                  </p>
                  {current && current.requesterKind !== 'TITULAR' ? (
                    <Alert variant="warning">
                      <AlertTitle>Solicitud presentada por un tercero</AlertTitle>
                      <AlertDescription>
                        La solicitud la presenta el{' '}
                        {getLabel(REQUESTER_KIND_OPTIONS, current.requesterKind).toLowerCase()}. Se
                        anonimizan los datos de la persona titular, no los de quien la presenta.
                      </AlertDescription>
                    </Alert>
                  ) : null}
                  {additionalPartiesNotice ? (
                    <Alert variant="warning">
                      <AlertDescription id="privacy-erasure-additional-parties">
                        {additionalPartiesNotice}
                      </AlertDescription>
                    </Alert>
                  ) : null}
                  <h3 className="text-sm font-semibold">Conteo por categoría</h3>
                  <Card variant="soft" density="compact" className="@container">
                    <CardContent>
                      <DescriptionList>
                        {ERASURE_CATEGORY_OPTIONS.map((category) => (
                          <DescriptionItem key={category.value} label={category.label} numeric>
                            {erasurePreview.counts[category.value]}
                          </DescriptionItem>
                        ))}
                      </DescriptionList>
                    </CardContent>
                  </Card>
                </section>

                {!erasurePreview.eligible ? (
                  <Alert variant="warning">
                    <AlertTitle>La solicitud aún no se puede resolver</AlertTitle>
                    <ul className="mt-1 list-inside list-disc text-sm">
                      {erasurePreview.blockers.map((blocker) => (
                        <li key={blocker}>{ERASURE_BLOCKER_LABELS[blocker]}</li>
                      ))}
                    </ul>
                  </Alert>
                ) : (
                  <Alert variant="primary">
                    <AlertTitle>Supresión disponible</AlertTitle>
                    <AlertDescription>
                      Se anonimizarán los datos indicados arriba y no se podrán recuperar.
                    </AlertDescription>
                  </Alert>
                )}

                {previewNeedsReview ? (
                  <OtherDocumentReview
                    label="Revisé esos datos y son de otra persona. No se anonimizarán."
                    checked={otherDocumentReviewed}
                    onChange={setOtherDocumentReviewed}
                  />
                ) : null}

                <Checkbox
                  size="lg"
                  checked={erasureConfirmed}
                  onChange={(event) => setErasureConfirmed(event.target.checked)}
                  aria-describedby={
                    additionalPartiesNotice
                      ? 'privacy-erasure-additional-parties'
                      : 'privacy-erasure-confirmation-help'
                  }
                  label={
                    <>
                      Entiendo que los datos personales se anonimizarán de forma irreversible
                      <span id="privacy-erasure-confirmation-help" className="sr-only">
                        La casilla debe estar marcada y la vista previa debe estar habilitada para
                        continuar.
                      </span>
                    </>
                  }
                />

                <TemplateTextarea
                  id="privacy-erasure-response"
                  label="Respuesta"
                  maxLength={4000}
                  value={responseText}
                  onChange={(event) => setResponseText(event.target.value)}
                  onInsertTemplate={insertTemplate}
                />
                <ChannelSelect label="Canal de respuesta" value={channel} onChange={setChannel} />
              </>
            ) : null}
            {/* El aviso del panel queda detrás del diálogo: el rechazo se muestra también aquí. */}
            {error ? (
              <Alert variant="error">
                <AlertTitle>No se guardó el cambio</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
          </DialogBody>
          {erasurePreview ? (
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={closeErasureDialog}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={
                  busy ||
                  erasureLoading ||
                  !erasureAllowed ||
                  !erasureConfirmed ||
                  !responseText.trim()
                }
                onClick={() => void submitAction()}
              >
                {busy ? 'Anonimizando…' : 'Resolver y anonimizar'}
              </Button>
            </DialogFooter>
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog
        open={taskToComplete !== null}
        onOpenChange={(next) => {
          if (!next) closeTaskCompletionDialog();
        }}
      >
        <DialogContent size="md" busy={busy} returnFocusFallbackRef={returnFocusRef}>
          <DialogHeader>
            <DialogTitle>Completar tarea</DialogTitle>
            <DialogDescription>
              Registra la información necesaria para dejar constancia de esta actuación.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {taskToComplete ? (
              taskToComplete.kind === 'FORMULAR_DENUNCIA_OPERADOR' ||
              taskToComplete.kind === 'COMUNICAR_PLAZO_DENUNCIA' ? (
                <Input
                  size="lg"
                  label="Nota de cierre"
                  type="text"
                  maxLength={120}
                  value={taskNote}
                  helperText={REQUEST_TASK_NOTE_HELP[taskToComplete.kind]}
                  onChange={(event) => setTaskNote(event.target.value)}
                />
              ) : (
                <Textarea
                  label="Nota de cierre"
                  maxLength={1000}
                  rows={3}
                  value={taskNote}
                  helperText={REQUEST_TASK_NOTE_HELP[taskToComplete.kind]}
                  onChange={(event) => setTaskNote(event.target.value)}
                />
              )
            ) : null}
            {taskCompletionError ? (
              <Alert variant="error">
                <AlertTitle>No se guardó la tarea</AlertTitle>
                <AlertDescription>{taskCompletionError}</AlertDescription>
              </Alert>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={closeTaskCompletionDialog}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={busy || !taskNote.trim()}
              onClick={() => void completeTask()}
            >
              {busy ? 'Guardando…' : 'Completar tarea'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </OperationalSidePeek>
  );
}
