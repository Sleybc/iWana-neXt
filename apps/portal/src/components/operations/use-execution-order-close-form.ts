import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExecutionOrderResult } from '@iwana/shared';
import type {
  ExecutionOrderEvidence,
  ExecutionOrderItemUsage,
  ExecutionOrderTemplateVersion,
} from '@iwana/shared';
import type { CloseExecutionOrderDto, NonRealizationCause } from '@/lib/api-client';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import { formatTaskDateTime } from './operations-labels';
import { isEffectiveCustomerInstall } from './execution-order-item-usage';

// B0 — estado del formulario de cierre. Vive en un hook que monta el shell para
// que el borrador sobreviva a los refrescos de la orden (el cuerpo del drawer se
// desmonta mientras carga); el cierre es de B0 y ningún slot lo toca.

type CustomerAcceptanceMethod = NonNullable<CloseExecutionOrderDto['customerAcceptance']>['method'];

/** Tope de las notas de cierre (resumen y nota juntos) que admite la API. */
const CLOSE_NOTES_MAX_LENGTH = 4000;

const EMPTY_EVIDENCE: ExecutionOrderEvidence[] = [];

function templateRequiresCustomerAcceptance(
  template: ExecutionOrderTemplateVersion | null,
): boolean {
  return (
    template?.requirements.some(
      (requirement) => requirement.required && requirement.kind === 'COMPLIANCE',
    ) ?? false
  );
}

function closureRequiresCustomerAcceptance(
  result: ExecutionOrderResult,
  itemUsage: ExecutionOrderItemUsage[],
  template: ExecutionOrderTemplateVersion | null,
): boolean {
  // La API no exige aceptación ni requisitos de plantilla a una visita no ejecutada.
  if (result === ExecutionOrderResult.NOT_EXECUTED) return false;
  const resultImpliesInstallation = [
    ExecutionOrderResult.EXECUTED,
    ExecutionOrderResult.EXECUTED_WITH_OBSERVATIONS,
  ].includes(result);
  const materialInstalledAtCustomer = itemUsage.some(isEffectiveCustomerInstall);

  return (
    templateRequiresCustomerAcceptance(template) ||
    (resultImpliesInstallation && materialInstalledAtCustomer)
  );
}

function isCustomerAcceptanceComplete(
  artifactId: string,
  method: CustomerAcceptanceMethod | '',
): boolean {
  return artifactId.trim().length > 0 && method === 'SIGNATURE';
}

export interface ExecutionOrderCloseFormInput {
  orderId: string | undefined;
  itemUsage: ExecutionOrderItemUsage[];
  template: ExecutionOrderTemplateVersion | null;
  evidence: ExecutionOrderEvidence[] | null | undefined;
  nonRealizationCauses: NonRealizationCause[] | null;
  /** Registra la foto en la orden; `false` = no quedó registrada. */
  onUploadNonRealizationEvidence?: ((file: File) => Promise<void | boolean>) | undefined;
  onCloseOrder: (payload: CloseExecutionOrderDto) => Promise<void>;
}

export function useExecutionOrderCloseForm({
  orderId,
  itemUsage,
  template,
  evidence,
  nonRealizationCauses,
  onUploadNonRealizationEvidence,
  onCloseOrder,
}: ExecutionOrderCloseFormInput) {
  const timeZone = useOptionalCompanyTimeZone();
  const [closeResult, setCloseResult] = useState<ExecutionOrderResult>(
    ExecutionOrderResult.EXECUTED,
  );
  const [closeSummary, setCloseSummary] = useState('');
  const [customerAcceptanceArtifactId, setCustomerAcceptanceArtifactId] = useState('');
  const [customerAcceptanceMethod, setCustomerAcceptanceMethod] = useState<
    CustomerAcceptanceMethod | ''
  >('');
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const [closeValidationError, setCloseValidationError] = useState<string | null>(null);
  // La confirmación sigue abierta y ocupada mientras sale el cierre.
  const [isClosing, setIsClosing] = useState(false);
  // ADR-077 — cierre con causa de no realización
  const [selectedNonRealizationCauseId, setSelectedNonRealizationCauseId] = useState('');
  const [nonRealizationNote, setNonRealizationNote] = useState('');
  const [nonRealizationEvidenceFile, setNonRealizationEvidenceFile] = useState<File | null>(null);
  const nonRealizationEvidenceRef = useRef<HTMLInputElement>(null);
  // Foto ya registrada en la OT: si el cierre falla, el reintento no la vuelve a subir.
  const registeredPhotoRef = useRef<{ orderId: typeof orderId; file: File } | null>(null);

  // El borrador pertenece a una orden: al cambiar de OT (o cerrar el drawer) no se arrastra.
  // `draftRef` cambia con él para que un cierre en vuelo sepa que ya se abandonó.
  const draftRef = useRef(0);
  useEffect(() => {
    setCloseResult(ExecutionOrderResult.EXECUTED);
    setCloseSummary('');
    setCustomerAcceptanceArtifactId('');
    setCustomerAcceptanceMethod('');
    setCloseConfirmOpen(false);
    setCloseValidationError(null);
    setSelectedNonRealizationCauseId('');
    setNonRealizationNote('');
    setNonRealizationEvidenceFile(null);
    return () => {
      draftRef.current += 1;
    };
  }, [orderId]);

  const isNotExecuted = closeResult === ExecutionOrderResult.NOT_EXECUTED;
  const selectedNonRealizationCause = isNotExecuted
    ? ((nonRealizationCauses ?? []).find((cause) => cause.id === selectedNonRealizationCauseId) ??
      null)
    : null;
  const nonRealizationRequiresEvidence = selectedNonRealizationCause?.requiresEvidence === true;
  const nonRealizationCanConfirm =
    !isNotExecuted ||
    (selectedNonRealizationCause !== null &&
      (!nonRealizationRequiresEvidence || nonRealizationEvidenceFile !== null));

  const trimmedNote = nonRealizationNote.trim();
  const closeNotes = isNotExecuted && trimmedNote ? `${closeSummary.trim()}\n${trimmedNote}` : null;
  const closeNotesExcess = Math.max(0, (closeNotes?.length ?? 0) - CLOSE_NOTES_MAX_LENGTH);

  const resultOptions = useMemo(
    () => [
      { value: ExecutionOrderResult.EXECUTED, label: 'Ejecutada' },
      {
        value: ExecutionOrderResult.EXECUTED_WITH_OBSERVATIONS,
        label: 'Ejecutada con observaciones',
      },
      ...(nonRealizationCauses && nonRealizationCauses.length > 0
        ? [{ value: ExecutionOrderResult.NOT_EXECUTED, label: 'No ejecutada' }]
        : []),
    ],
    [nonRealizationCauses],
  );

  const customerAcceptanceRequired = closureRequiresCustomerAcceptance(
    closeResult,
    itemUsage,
    template,
  );
  const customerAcceptanceProvided =
    customerAcceptanceArtifactId.trim().length > 0 || customerAcceptanceMethod !== '';
  const customerAcceptanceIncomplete =
    customerAcceptanceRequired || customerAcceptanceProvided
      ? !isCustomerAcceptanceComplete(customerAcceptanceArtifactId, customerAcceptanceMethod)
      : false;

  const customerAcceptanceMethodOptions = useMemo(
    () => [{ value: 'SIGNATURE', label: 'Firma' }],
    [],
  );
  const normalizedEvidence = evidence ?? EMPTY_EVIDENCE;
  const customerAcceptanceEvidenceOptions = useMemo(
    () =>
      normalizedEvidence
        .filter(
          (entry) =>
            entry.status === 'AVAILABLE' &&
            entry.evidenceType === 'SIGNATURE' &&
            entry.requirementKey === 'CUSTOMER_SIGNATURE',
        )
        .map((entry) => ({
          value: entry.mediaAssetId,
          label: `Firma del cliente · ${formatTaskDateTime(entry.capturedAt ?? entry.receivedAt, timeZone)}`,
        })),
    [normalizedEvidence, timeZone],
  );

  const handleCloseConfirm = useCallback(async () => {
    // El exceso ya se avisa en la sección de cierre; no se recorta ni se envía.
    if (!closeSummary.trim() || closeNotesExcess > 0) return;
    if (nonRealizationRequiresEvidence) {
      if (!onUploadNonRealizationEvidence) {
        setCloseValidationError(
          'Desde esta pantalla no se puede adjuntar la foto que exige la causa. Actualiza la página o consulta al coordinador.',
        );
        return;
      }
      if (!nonRealizationEvidenceFile) {
        setCloseValidationError('Adjunta la foto del sitio antes de cerrar.');
        return;
      }
    }

    // La confirmación puede permanecer abierta mientras cambia el formulario. Revalidar aquí
    // contra el requisito contractual evita enviar un cierre sin aceptación cuando la plantilla
    // exige conformidad del cliente.
    const customerAcceptanceRequiredAtSend = closureRequiresCustomerAcceptance(
      closeResult,
      itemUsage,
      template,
    );
    const artifactId = customerAcceptanceArtifactId.trim();
    const acceptanceMethod = customerAcceptanceMethod;
    const acceptanceProvided = artifactId.length > 0 || acceptanceMethod !== '';
    const acceptanceComplete = isCustomerAcceptanceComplete(artifactId, acceptanceMethod);
    if (
      (customerAcceptanceRequiredAtSend && !acceptanceComplete) ||
      (acceptanceProvided && !acceptanceComplete)
    ) {
      setCloseValidationError(
        'La aceptación del cliente debe incluir una firma disponible y validada en esta orden.',
      );
      return;
    }

    setCloseValidationError(null);
    setIsClosing(true);
    const draft = draftRef.current;
    try {
      // La foto se registra antes del cierre: si falla, el cierre no sale y el handler ya mostró el error.
      if (
        nonRealizationRequiresEvidence &&
        nonRealizationEvidenceFile &&
        onUploadNonRealizationEvidence &&
        (registeredPhotoRef.current?.orderId !== orderId ||
          registeredPhotoRef.current?.file !== nonRealizationEvidenceFile)
      ) {
        const registered = await onUploadNonRealizationEvidence(nonRealizationEvidenceFile);
        if (registered === false) return;
        registeredPhotoRef.current = { orderId, file: nonRealizationEvidenceFile };
        // La foto queda registrada en su orden, pero el cierre abandonado no sale.
        if (draftRef.current !== draft) return;
      }
      const payload: CloseExecutionOrderDto = {
        result: closeResult,
        summary: closeSummary.trim(),
      };
      if (isNotExecuted && selectedNonRealizationCauseId) {
        payload.reasonCode = selectedNonRealizationCauseId;
        if (closeNotes) payload.closeNotes = closeNotes;
        if (selectedNonRealizationCause) {
          payload.followUp = {
            reasonCode: selectedNonRealizationCause.code,
          };
        }
      }
      if (acceptanceComplete) {
        payload.customerAcceptance = {
          artifactId,
          method: 'SIGNATURE',
        };
      }
      await onCloseOrder(payload);
    } finally {
      setIsClosing(false);
      setCloseConfirmOpen(false);
    }
  }, [
    closeResult,
    closeSummary,
    customerAcceptanceArtifactId,
    customerAcceptanceMethod,
    itemUsage,
    template,
    onCloseOrder,
    isNotExecuted,
    selectedNonRealizationCauseId,
    selectedNonRealizationCause,
    closeNotes,
    closeNotesExcess,
    nonRealizationRequiresEvidence,
    nonRealizationEvidenceFile,
    onUploadNonRealizationEvidence,
    orderId,
  ]);

  return {
    closeResult,
    setCloseResult,
    closeSummary,
    setCloseSummary,
    customerAcceptanceArtifactId,
    setCustomerAcceptanceArtifactId,
    customerAcceptanceMethod,
    setCustomerAcceptanceMethod,
    closeConfirmOpen,
    setCloseConfirmOpen,
    isClosing,
    closeValidationError,
    setCloseValidationError,
    selectedNonRealizationCauseId,
    setSelectedNonRealizationCauseId,
    nonRealizationNote,
    setNonRealizationNote,
    nonRealizationEvidenceFile,
    setNonRealizationEvidenceFile,
    nonRealizationEvidenceRef,
    isNotExecuted,
    nonRealizationRequiresEvidence,
    nonRealizationCanConfirm,
    closeNotesExcess,
    resultOptions,
    customerAcceptanceRequired,
    customerAcceptanceIncomplete,
    customerAcceptanceMethodOptions,
    customerAcceptanceEvidenceOptions,
    handleCloseConfirm,
  };
}

export type ExecutionOrderCloseForm = ReturnType<typeof useExecutionOrderCloseForm>;
