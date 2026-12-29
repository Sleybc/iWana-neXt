'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { DocumentTypeParty } from '@iwana/shared';
import { createDataSubjectRequestSchema } from '@iwana/shared';
import type { Contract } from '@/lib/api-client';
import { ApiError, privacyApi } from '@/lib/api-client';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Checkbox,
  Input,
  OperationalSidePeek,
  Select,
  useLeaveGuard,
} from '@iwana/ui';
import { EvidenceUploadField } from './EvidenceUploadField';
import {
  DATA_PURPOSE_LABELS,
  DOCUMENT_TYPE_OPTIONS,
  IDENTITY_METHOD_OPTIONS,
  PRIVACY_REQUEST_KINDS,
  PRIVACY_REQUEST_RIGHTS,
  REQUESTER_KIND_OPTIONS,
} from './privacy-labels';

interface RequesterDefaults {
  name?: string | null;
  documentType?: DocumentTypeParty | null;
  document?: string | null;
  contact?: string | null;
}

interface RequestFormProps {
  open: boolean;
  onClose: () => void;
  onCreated: (
    requestId: string,
    outcome: {
      submittedKind: 'CONSULTA' | 'RECLAMO' | 'SUPLANTACION';
      registeredKind: 'CONSULTA' | 'RECLAMO' | 'SUPLANTACION';
      suspendedContractCount: number;
    },
  ) => void;
  partyId?: string;
  requesterDefaults?: RequesterDefaults;
  contracts?: Contract[];
  allowImpersonation?: boolean;
}

const PURPOSES = Object.entries(DATA_PURPOSE_LABELS).filter(
  ([purpose]) => purpose !== 'REPORTE_CENTRALES_RIESGO',
) as Array<[keyof typeof DATA_PURPOSE_LABELS, string]>;

function getContractLabel(contract: Contract, index: number): string {
  const planName = contract.planSnapshotJson['name'];
  const readableName =
    contract.alias.trim() ||
    (typeof planName === 'string' ? planName : '') ||
    `Servicio ${index + 1}`;
  const status =
    contract.status === 'ACTIVE'
      ? 'Activo'
      : contract.status === 'SUSPENDED'
        ? 'Suspendido'
        : contract.status === 'DRAFT'
          ? 'Borrador'
          : contract.status === 'TERMINATED'
            ? 'Terminado'
            : 'Archivado';
  return `${readableName} · ${status}`;
}

export function RequestForm({
  open,
  onClose,
  onCreated,
  partyId,
  requesterDefaults,
  contracts = [],
  allowImpersonation = false,
}: RequestFormProps) {
  const [kind, setKind] = useState<'CONSULTA' | 'RECLAMO' | 'SUPLANTACION'>('CONSULTA');
  const [right, setRight] = useState<(typeof PRIVACY_REQUEST_RIGHTS)[number]['value']>('CONOCER');
  const [purpose, setPurpose] =
    useState<keyof typeof DATA_PURPOSE_LABELS>('TRATAMIENTO_CONTRACTUAL');
  const [requesterKind, setRequesterKind] =
    useState<(typeof REQUESTER_KIND_OPTIONS)[number]['value']>('TITULAR');
  const [requesterName, setRequesterName] = useState(requesterDefaults?.name ?? '');
  const [documentType, setDocumentType] = useState<DocumentTypeParty>(
    requesterDefaults?.documentType ?? DocumentTypeParty.CC,
  );
  const [document, setDocument] = useState(requesterDefaults?.document ?? '');
  const [contact, setContact] = useState(requesterDefaults?.contact ?? '');
  const [method, setMethod] = useState('');
  const [evidenceMediaId, setEvidenceMediaId] = useState<string | null>(null);
  const [selectedContracts, setSelectedContracts] = useState<string[]>([]);
  const [contextConfirmed, setContextConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [contractDowngrade, setContractDowngrade] = useState(false);
  // Guarda los datos sobre los que se avisó: la confirmación solo vale para ellos.
  const [mismatchFor, setMismatchFor] = useState<string | null>(null);
  const documentKey = `${requesterKind}|${documentType}|${document.trim()}`;
  const documentMismatch = mismatchFor === documentKey;
  const mismatchRef = useRef<HTMLDivElement>(null);

  // Con el foco, el aviso se anuncia y queda a la vista aunque el cuerpo esté desplazado.
  useEffect(() => {
    if (documentMismatch) mismatchRef.current?.focus();
  }, [documentMismatch]);

  useEffect(() => {
    if (!open) setMismatchFor(null);
  }, [open]);

  const availableKinds = useMemo(
    () =>
      PRIVACY_REQUEST_KINDS.filter((item) => item.value !== 'SUPLANTACION' || allowImpersonation),
    [allowImpersonation],
  );
  const availableMethods = useMemo(() => {
    if (requesterKind === 'REPRESENTANTE' || requesterKind === 'APODERADO') {
      return IDENTITY_METHOD_OPTIONS.filter((item) => item.value === 'PODER_O_REPRESENTACION');
    }
    if (requesterKind === 'CAUSAHABIENTE') {
      return IDENTITY_METHOD_OPTIONS.filter((item) => item.value === 'DECLARACION_CAUSAHABIENTE');
    }
    return IDENTITY_METHOD_OPTIONS.filter(
      (item) => item.value === 'DOCUMENTO_PRESENCIAL' || item.value === 'COPIA_DOCUMENTO',
    );
  }, [requesterKind]);

  const toggleContract = (id: string) => {
    setSelectedContracts((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : current.length >= 20
          ? current
          : [...current, id],
    );
  };

  const dirty =
    kind !== 'CONSULTA' ||
    right !== 'CONOCER' ||
    purpose !== 'TRATAMIENTO_CONTRACTUAL' ||
    requesterKind !== 'TITULAR' ||
    requesterName !== (requesterDefaults?.name ?? '') ||
    documentType !== (requesterDefaults?.documentType ?? DocumentTypeParty.CC) ||
    document !== (requesterDefaults?.document ?? '') ||
    contact !== (requesterDefaults?.contact ?? '') ||
    method !== '' ||
    evidenceMediaId !== null ||
    selectedContracts.length > 0 ||
    contextConfirmed;
  const { guarded, dialog: leaveDialog } = useLeaveGuard(open && dirty);

  const reset = () => {
    setKind('CONSULTA');
    setRight('CONOCER');
    setPurpose('TRATAMIENTO_CONTRACTUAL');
    setRequesterKind('TITULAR');
    setRequesterName(requesterDefaults?.name ?? '');
    setDocumentType(requesterDefaults?.documentType ?? DocumentTypeParty.CC);
    setDocument(requesterDefaults?.document ?? '');
    setContact(requesterDefaults?.contact ?? '');
    setMethod('');
    setEvidenceMediaId(null);
    setSelectedContracts([]);
    setContextConfirmed(false);
    setError(null);
    setContractDowngrade(false);
    setMismatchFor(null);
  };
  // «Cancelar», la × y Escape: con algo escrito pregunta, y al salir descarta.
  const requestClose = () =>
    guarded(() => {
      reset();
      onClose();
    });

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setContractDowngrade(false);

    if (partyId && !contextConfirmed) {
      setError('Confirma que la solicitud corresponde a la persona de esta ficha.');
      return;
    }
    if (!requesterName.trim() || !document.trim() || !contact.trim()) {
      setError(
        'Completa el nombre, el documento y el medio de respuesta de la persona solicitante.',
      );
      return;
    }
    if (evidenceMediaId && !method) {
      setError('Selecciona el método de verificación para asociar la evidencia.');
      return;
    }
    if (method && method !== 'DOCUMENTO_PRESENCIAL' && !evidenceMediaId) {
      setError('Este método requiere adjuntar evidencia de identidad.');
      return;
    }

    const actualKind = kind === 'SUPLANTACION' && selectedContracts.length === 0 ? 'RECLAMO' : kind;
    if (actualKind !== kind) setContractDowngrade(true);
    if (
      actualKind === 'SUPLANTACION' &&
      (selectedContracts.length < 1 || selectedContracts.length > 20)
    ) {
      setError(
        'Selecciona de 1 a 20 contratos impugnados para registrar un reporte de suplantación.',
      );
      return;
    }

    const payload = {
      kind: actualKind,
      right,
      ...(right === 'REVOCAR' ? { purpose } : {}),
      requesterKind,
      requesterName: requesterName.trim(),
      requesterDocumentType: documentType,
      requesterDocument: document.trim(),
      requesterContact: contact.trim(),
      ...(evidenceMediaId ? { requesterEvidenceMediaId: evidenceMediaId } : {}),
      ...(method ? { identityVerificationMethod: method } : {}),
      ...(partyId ? { partyId } : {}),
      ...(actualKind === 'SUPLANTACION' ? { disputedContractIds: selectedContracts } : {}),
      ...(documentMismatch ? { documentMismatchConfirmed: true as const } : {}),
    };

    const parsed = createDataSubjectRequestSchema.safeParse(payload);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Revisa los datos de la solicitud.');
      return;
    }

    setBusy(true);
    try {
      const result = await privacyApi.createRequest(parsed.data);
      reset();
      onCreated(result.request.id, {
        submittedKind: kind,
        registeredKind: actualKind,
        suspendedContractCount: result.suspendedContractIds.length,
      });
    } catch (submitError) {
      if (
        submitError instanceof ApiError &&
        submitError.code === 'PRIVACY_REQUEST_DOCUMENT_MISMATCH'
      ) {
        setMismatchFor(documentKey);
        return;
      }
      setError(
        submitError instanceof ApiError
          ? 'No fue posible registrar la solicitud. Revisa los datos e inténtalo de nuevo.'
          : 'No fue posible registrar la solicitud. Inténtalo de nuevo.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <OperationalSidePeek
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        title="Radicar solicitud"
        description="Registra lo recibido. La fecha límite comienza al radicar."
        eyebrow="Privacidad"
        size="wide"
        busy={busy}
        footer={
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="secondary" disabled={busy} onClick={requestClose}>
              Cancelar
            </Button>
            <Button type="submit" form="privacy-request-form" disabled={busy}>
              {busy
                ? 'Registrando…'
                : documentMismatch
                  ? 'Registrar de todos modos'
                  : 'Registrar solicitud'}
            </Button>
          </div>
        }
      >
        <form
          id="privacy-request-form"
          className="space-y-6"
          onSubmit={(event) => void submit(event)}
        >
          <section className="space-y-4" aria-labelledby="privacy-request-heading">
            <h3
              id="privacy-request-heading"
              className="text-sm font-semibold text-iwana-primary dark:text-white/90"
            >
              Solicitud
            </h3>
            <Select
              size="lg"
              label="Tipo de solicitud"
              value={kind}
              options={availableKinds.map((item) => ({ value: item.value, label: item.label }))}
              onChange={(event) => setKind(event.target.value as typeof kind)}
            />
            <Select
              size="lg"
              label="Derecho de la persona"
              value={right}
              options={PRIVACY_REQUEST_RIGHTS.map((item) => ({
                value: item.value,
                label: item.label,
              }))}
              onChange={(event) => setRight(event.target.value as typeof right)}
            />
            {right === 'REVOCAR' ? (
              <Select
                size="lg"
                label="Finalidad que desea retirar"
                value={purpose}
                options={PURPOSES.map(([value, label]) => ({ value, label }))}
                onChange={(event) => setPurpose(event.target.value as typeof purpose)}
              />
            ) : null}
          </section>

          <section className="space-y-4" aria-labelledby="privacy-requester-heading">
            <h3
              id="privacy-requester-heading"
              className="text-sm font-semibold text-iwana-primary dark:text-white/90"
            >
              Persona solicitante
            </h3>
            {partyId ? (
              <Checkbox
                size="lg"
                label="Confirmo que la solicitud corresponde a la persona de esta ficha."
                checked={contextConfirmed}
                onChange={(event) => setContextConfirmed(event.target.checked)}
              />
            ) : null}
            <Select
              size="lg"
              label="Relación de quien presenta la solicitud"
              value={requesterKind}
              options={REQUESTER_KIND_OPTIONS.map((item) => ({
                value: item.value,
                label: item.label,
              }))}
              onChange={(event) => {
                setRequesterKind(event.target.value as typeof requesterKind);
                setMismatchFor(null);
                setMethod('');
              }}
            />
            <Input
              size="lg"
              label="Nombre completo"
              autoComplete="name"
              value={requesterName}
              maxLength={220}
              onChange={(event) => setRequesterName(event.target.value)}
            />
            <div className="grid gap-4 md:grid-cols-2">
              <Select
                size="lg"
                label="Tipo de documento"
                value={documentType}
                options={DOCUMENT_TYPE_OPTIONS}
                onChange={(event) => {
                  setDocumentType(event.target.value as DocumentTypeParty);
                  setMismatchFor(null);
                }}
              />
              <Input
                size="lg"
                label="Número de documento"
                autoComplete="off"
                value={document}
                maxLength={100}
                onChange={(event) => {
                  setDocument(event.target.value);
                  setMismatchFor(null);
                }}
              />
            </div>
            <Input
              size="lg"
              label="Correo o dirección para responder"
              autoComplete="email"
              value={contact}
              maxLength={220}
              onChange={(event) => setContact(event.target.value)}
            />
          </section>

          <section className="space-y-4" aria-labelledby="privacy-verification-heading">
            <h3
              id="privacy-verification-heading"
              className="text-sm font-semibold text-iwana-primary dark:text-white/90"
            >
              Verificación de identidad
            </h3>
            <Select
              size="lg"
              label="Método"
              value={method}
              options={[
                { value: '', label: 'Verificar después' },
                ...availableMethods.map((item) => ({ value: item.value, label: item.label })),
              ]}
              onChange={(event) => setMethod(event.target.value)}
            />
            <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {kind === 'SUPLANTACION'
                ? 'El reporte de suplantación requiere verificar la identidad al radicar.'
                : 'La solicitud queda registrada y el plazo comienza aunque la verificación se haga después.'}
            </p>
            <EvidenceUploadField onUploaded={setEvidenceMediaId} />
          </section>

          {kind === 'SUPLANTACION' ? (
            <section className="space-y-3" aria-labelledby="privacy-disputed-contracts-heading">
              <div>
                <h3
                  id="privacy-disputed-contracts-heading"
                  className="text-sm font-semibold text-iwana-primary dark:text-white/90"
                >
                  Contratos impugnados
                </h3>
                <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  Selecciona de 1 a 20 contratos de esta persona.
                </p>
              </div>
              {contracts.length ? (
                <ul className="space-y-2">
                  {contracts.map((contract, index) => (
                    <li key={contract.id}>
                      <Checkbox
                        size="lg"
                        label={getContractLabel(contract, index)}
                        checked={selectedContracts.includes(contract.id)}
                        disabled={
                          !selectedContracts.includes(contract.id) && selectedContracts.length >= 20
                        }
                        onChange={() => toggleContract(contract.id)}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  No hay contratos para elegir. La solicitud se registrará como reclamo.
                </p>
              )}
              <p
                aria-live="polite"
                className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
              >
                Seleccionados: {selectedContracts.length} de 20
              </p>
            </section>
          ) : null}

          {contractDowngrade ? (
            <Alert variant="primary">
              <AlertTitle>Se registrará como reclamo</AlertTitle>
              <AlertDescription>
                Sin contratos impugnados, el sistema tramita el caso como reclamo.
              </AlertDescription>
            </Alert>
          ) : null}
          {documentMismatch ? (
            <div ref={mismatchRef} tabIndex={-1}>
              <Alert variant="warning">
                <AlertTitle>El número no es el de esta ficha</AlertTitle>
                <AlertDescription>
                  Si está mal digitado, corrígelo. Si lo registras así, no se podrán eliminar los
                  datos ni retirar una autorización con esta solicitud.
                </AlertDescription>
              </Alert>
            </div>
          ) : null}
          {error ? (
            <Alert variant="error">
              <AlertTitle>Revisa la solicitud</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </form>
      </OperationalSidePeek>
      {leaveDialog}
    </>
  );
}
