'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CheckboxGroup,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Panel,
  Select,
  SkeletonBlock,
} from '@iwana/ui';
import { ExternalLink, FilePlus2, ShieldCheck } from 'lucide-react';
import {
  ConsentChannel,
  type DataAuthorizationView,
  type DataPurpose,
  type LegalText,
  type RequestSummary,
} from '@iwana/shared';
import { ApiError, privacyApi } from '@/lib/api-client';
import { EvidenceUploadField } from './EvidenceUploadField';
import { LegalTextContent } from './LegalTextContent';
import { LegalTextReferences } from './LegalTextReferences';
import { useEnabledPurposes } from './use-enabled-purposes';
import { RequestForm } from './RequestForm';
import { formatCivilDate, formatLocalDateTime, DATA_PURPOSE_LABELS } from './privacy-labels';

const PURPOSES: DataPurpose[] = [
  'TRATAMIENTO_CONTRACTUAL',
  'CONTACTO_COMERCIAL',
  'DATOS_BIOMETRICOS',
];
const CONSENT_CHANNEL_OPTIONS = [
  { value: ConsentChannel.TELEFONO, label: 'Teléfono' },
  { value: ConsentChannel.PRESENCIAL, label: 'Presencial' },
  { value: ConsentChannel.EMAIL, label: 'Correo electrónico' },
  { value: ConsentChannel.MENSAJE_TEXTO, label: 'Mensaje de texto' },
  { value: ConsentChannel.MENSAJERIA_INSTANTANEA, label: 'Mensajería instantánea' },
];

function getConsentChannelLabel(channel: string): string {
  return (
    CONSENT_CHANNEL_OPTIONS.find((option) => option.value === channel)?.label ?? 'Medio histórico'
  );
}

type BadgeVariant = 'success' | 'warning' | 'info' | 'neutral' | 'error';

/** Estado del evento más reciente de una finalidad. */
function authorizationStatus(item: DataAuthorizationView): {
  label: string;
  variant: BadgeVariant;
} {
  if (item.kind === 'REVOCATION') return { label: 'Retirada', variant: 'neutral' };
  if (item.kind === 'LEGACY_IMPORT') return { label: 'Autorización importada', variant: 'info' };
  return item.granted
    ? { label: 'Autorización vigente', variant: 'success' }
    : { label: 'No autorizada', variant: 'warning' };
}

const REQUEST_KIND_LABELS: Record<RequestSummary['kind'], string> = {
  CONSULTA: 'Consulta',
  RECLAMO: 'Reclamo',
  SUPLANTACION: 'Reporte de suplantación',
};

const REQUEST_STATUS: Record<string, { label: string; variant: BadgeVariant }> = {
  RESUELTA: { label: 'Respondida', variant: 'success' },
  NO_PROCEDENTE: { label: 'No procede', variant: 'neutral' },
  TRASLADADA: { label: 'Trasladada', variant: 'neutral' },
  DESISTIDA: { label: 'Cerrada por falta de respuesta', variant: 'neutral' },
  INCOMPLETA: { label: 'Necesita información', variant: 'warning' },
  PRORROGADA: { label: 'Con plazo ampliado', variant: 'warning' },
  EN_TRAMITE: { label: 'En trámite', variant: 'info' },
};
const REQUEST_RECEIVED = { label: 'Recibida', variant: 'info' as const };

function currentAuthorizationByPurpose(
  records: DataAuthorizationView[],
): Map<DataPurpose, DataAuthorizationView> {
  const sorted = [...records].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const current = new Map<DataPurpose, DataAuthorizationView>();
  for (const record of sorted)
    if (!current.has(record.purpose)) current.set(record.purpose, record);
  return current;
}

export function CompliancePanel({
  partyId,
  authorizations,
  requests,
  canManage,
  contracts = [],
  requesterDefaults,
  onChanged,
}: {
  partyId: string | null | undefined;
  authorizations: DataAuthorizationView[];
  requests: RequestSummary[];
  canManage: boolean;
  contracts?: import('@/lib/api-client').Contract[];
  requesterDefaults?: { name?: string | null; document?: string | null; contact?: string | null };
  onChanged?: () => void;
}) {
  const [records, setRecords] = useState(authorizations);
  const [currentText, setCurrentText] = useState<LegalText | null>(null);
  const [textError, setTextError] = useState(false);
  const [textRetry, setTextRetry] = useState(0);
  const purposes = useEnabledPurposes();
  const [loadingText, setLoadingText] = useState(canManage);
  const [consent, setConsent] = useState<Record<DataPurpose, boolean>>({
    TRATAMIENTO_CONTRACTUAL: false,
    CONTACTO_COMERCIAL: false,
    DATOS_BIOMETRICOS: false,
    REPORTE_CENTRALES_RIESGO: false,
  });
  const [evidenceId, setEvidenceId] = useState<string | null>(null);
  const [channel, setChannel] = useState<ConsentChannel | ''>('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creationNotice, setCreationNotice] = useState<string | null>(null);
  const [proof, setProof] = useState<{ version: string; hash: string } | null>(null);
  const [requestFormOpen, setRequestFormOpen] = useState(false);

  useEffect(() => setRecords(authorizations), [authorizations]);
  useEffect(() => {
    if (!canManage) return;
    let cancelled = false;
    void privacyApi
      .getCurrentLegalText('AUTORIZACION')
      .then((text) => {
        if (!cancelled) setCurrentText(text);
      })
      .catch((failure: unknown) => {
        if (!cancelled) {
          setCurrentText(null);
          setTextError(!(failure instanceof ApiError && failure.status === 404));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingText(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canManage, textRetry]);

  const latest = useMemo(() => currentAuthorizationByPurpose(records), [records]);
  const save = async () => {
    if (!partyId || !currentText || !channel) return;
    setSaving(true);
    setError(null);
    try {
      for (const purpose of PURPOSES.filter((item) => purposes.enabled.includes(item))) {
        if (!consent[purpose]) continue;
        await privacyApi.createAuthorization({
          partyId,
          purpose,
          granted: true,
          channel,
          legalTextId: currentText.id,
          ...(evidenceId ? { evidenceMediaId: evidenceId } : {}),
        });
      }
      setConsent({
        TRATAMIENTO_CONTRACTUAL: false,
        CONTACTO_COMERCIAL: false,
        DATOS_BIOMETRICOS: false,
        REPORTE_CENTRALES_RIESGO: false,
      });
      setEvidenceId(null);
      setChannel('');
      setRecords(await privacyApi.listAuthorizations(partyId));
    } catch (saveError) {
      setError(
        saveError instanceof ApiError
          ? saveError.message
          : 'No fue posible registrar la autorización.',
      );
    } finally {
      setSaving(false);
    }
  };

  const viewProof = async (authorizationId: string) => {
    if (!partyId) return;
    setError(null);
    try {
      const result = await privacyApi.getAuthorizationProof(partyId, authorizationId);
      setProof({ version: result.legalTextVersion, hash: result.sha256 });
      if (result.evidenceUrl) window.open(result.evidenceUrl, '_blank', 'noopener,noreferrer');
    } catch {
      setError('No fue posible consultar el comprobante.');
    }
  };

  if (!partyId)
    return (
      <Card>
        <EmptyState
          variant="block"
          title="No hay una persona vinculada"
          message="La información de cumplimiento aparece cuando el suscriptor tiene una ficha de persona asociada."
        />
      </Card>
    );

  return (
    <div className="space-y-6">
      {creationNotice ? (
        <Alert variant="success">
          <AlertTitle as="p">{creationNotice}</AlertTitle>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="error">
          <AlertTitle as="p">No se completó la operación</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <Panel
        title="Autorizaciones"
        description="El evento más reciente de cada finalidad, con su comprobante."
      >
        {records.length ? (
          <ul aria-label="Autorizaciones por finalidad" className="divide-y divide-line-subtle">
            {PURPOSES.map((purpose) => {
              const item = latest.get(purpose);
              const status = item ? authorizationStatus(item) : null;
              return (
                <li
                  key={purpose}
                  className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                        {DATA_PURPOSE_LABELS[purpose]}
                      </h3>
                      {status ? <Badge variant={status.variant}>{status.label}</Badge> : null}
                    </div>
                    <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      {item
                        ? `${formatLocalDateTime(item.capturedAt)} · Medio: ${getConsentChannelLabel(item.channel)}`
                        : 'Sin registro'}
                    </p>
                  </div>
                  {item ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="lg"
                      className="shrink-0"
                      onClick={() => void viewProof(item.id)}
                    >
                      <ShieldCheck aria-hidden />
                      Ver comprobante
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            variant="embedded"
            title="No hay autorizaciones registradas"
            message="Al registrar una nueva autorización se mostrará aquí su finalidad y versión."
          />
        )}
      </Panel>

      {canManage ? (
        <Panel
          title="Registrar una autorización"
          description="Cada decisión se guarda con el texto exacto que la persona revisa."
        >
          <div className="space-y-4">
            {loadingText ? (
              <SkeletonBlock className="h-24" />
            ) : currentText ? (
              <>
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                    Texto vigente · versión {currentText.version}
                  </p>
                  {/* El texto completo se conserva; solo se acota su alto para no empujar el formulario. */}
                  <Card
                    variant="soft"
                    role="region"
                    aria-label={`Texto de autorización, versión ${currentText.version}`}
                    tabIndex={0}
                    className="iwana-scroll-inset max-h-80 overflow-y-auto"
                  >
                    <div className="p-4 text-sm">
                      <LegalTextContent content={currentText.content} format={currentText.format} />
                    </div>
                  </Card>
                  <LegalTextReferences />
                </div>
                {purposes.enabled.length === 0 && purposes.failed ? (
                  <Alert
                    variant="error"
                    action={
                      <Button type="button" variant="secondary" size="sm" onClick={purposes.retry}>
                        Reintentar
                      </Button>
                    }
                  >
                    <AlertTitle>No fue posible cargar las finalidades.</AlertTitle>
                  </Alert>
                ) : null}
                <CheckboxGroup
                  size="lg"
                  legend="Finalidades que la persona autoriza"
                  options={PURPOSES.filter((purpose) => purposes.enabled.includes(purpose)).map(
                    (purpose) => ({
                      value: purpose,
                      label: `${
                        purpose === 'TRATAMIENTO_CONTRACTUAL'
                          ? 'Prestación del servicio, facturación y soporte'
                          : DATA_PURPOSE_LABELS[purpose]
                      }${
                        purpose === 'TRATAMIENTO_CONTRACTUAL'
                          ? ' (necesaria para continuar)'
                          : ' (opcional)'
                      }`,
                    }),
                  )}
                  value={PURPOSES.filter((purpose) => consent[purpose])}
                  onValueChange={(next) =>
                    setConsent((value) => {
                      const updated = { ...value };
                      for (const purpose of PURPOSES) updated[purpose] = next.includes(purpose);
                      return updated;
                    })
                  }
                />
                <div className="grid gap-4 md:grid-cols-2">
                  <Select
                    size="lg"
                    id="privacy-authorization-channel"
                    label="Medio por el que la persona otorgó la autorización"
                    value={channel}
                    options={CONSENT_CHANNEL_OPTIONS}
                    placeholder="Selecciona un medio"
                    onChange={(event) => setChannel(event.target.value as ConsentChannel | '')}
                    required
                    aria-required="true"
                  />
                  <EvidenceUploadField
                    label="Evidencia para este registro (opcional)"
                    onUploaded={setEvidenceId}
                  />
                </div>
                <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  El medio indica cómo la persona otorgó su autorización. La evidencia puede
                  asociarse a un nuevo registro.
                </p>
                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="lg"
                    loading={saving}
                    disabled={
                      saving ||
                      !channel ||
                      !PURPOSES.some(
                        (purpose) => purposes.enabled.includes(purpose) && consent[purpose],
                      )
                    }
                    onClick={() => void save()}
                  >
                    {saving ? 'Guardando…' : 'Guardar autorizaciones seleccionadas'}
                  </Button>
                </div>
              </>
            ) : textError ? (
              <Alert
                variant="error"
                action={
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setLoadingText(true);
                      setTextError(false);
                      setTextRetry((value) => value + 1);
                    }}
                  >
                    Reintentar
                  </Button>
                }
              >
                <AlertTitle>No fue posible cargar el texto vigente.</AlertTitle>
              </Alert>
            ) : (
              <Alert
                variant="warning"
                action={
                  <Button variant="secondary" asChild>
                    <Link href="/dashboard/privacy?view=legal">Administrar textos legales</Link>
                  </Button>
                }
              >
                <AlertTitle>No hay un texto de autorización vigente</AlertTitle>
                <AlertDescription>
                  Publica un texto para habilitar nuevos registros.
                </AlertDescription>
              </Alert>
            )}
          </div>
        </Panel>
      ) : null}

      <Panel
        title="Solicitudes de esta persona"
        description="El resumen no incluye datos de identidad ni evidencia."
        actions={
          canManage ? (
            <Button
              type="button"
              variant="secondary"
              size="lg"
              onClick={() => setRequestFormOpen(true)}
            >
              <FilePlus2 aria-hidden />
              Radicar solicitud
            </Button>
          ) : undefined
        }
      >
        {requests.length ? (
          <ul aria-label="Solicitudes de esta persona" className="divide-y divide-line-subtle">
            {requests.map((request) => {
              const status = REQUEST_STATUS[request.status] ?? REQUEST_RECEIVED;
              const kind = REQUEST_KIND_LABELS[request.kind] ?? 'Solicitud';
              return (
                <li
                  key={request.id}
                  className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                        {kind}
                      </span>
                      <Badge variant={status.variant}>{status.label}</Badge>
                    </div>
                    <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      Vence el {formatCivilDate(request.dueAt)}
                    </p>
                  </div>
                  <Button variant="secondary" size="lg" className="shrink-0" asChild>
                    <Link
                      href={`/dashboard/privacy?requestId=${encodeURIComponent(request.id)}`}
                      aria-label={`Abrir ${kind.toLowerCase()} que vence el ${formatCivilDate(request.dueAt)}`}
                    >
                      <ExternalLink aria-hidden />
                      Abrir
                    </Link>
                  </Button>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            variant="embedded"
            title="No hay solicitudes vinculadas"
            message="Las solicitudes asociadas a esta persona aparecerán aquí."
          />
        )}
      </Panel>
      <RequestForm
        open={requestFormOpen}
        onClose={() => setRequestFormOpen(false)}
        onCreated={(_id, outcome) => {
          setRequestFormOpen(false);
          const count = outcome.suspendedContractCount;
          setCreationNotice(
            outcome.submittedKind === 'SUPLANTACION' && outcome.registeredKind === 'SUPLANTACION'
              ? `El reporte quedó registrado. ${count} ${count === 1 ? 'contrato impugnado fue confirmado como suspendido.' : 'contratos impugnados fueron confirmados como suspendidos.'}`
              : outcome.submittedKind === 'SUPLANTACION'
                ? 'Sin contratos impugnados, el caso quedó registrado como reclamo.'
                : 'La solicitud quedó registrada.',
          );
          onChanged?.();
        }}
        partyId={partyId}
        {...(requesterDefaults ? { requesterDefaults } : {})}
        contracts={contracts}
        allowImpersonation
      />
      <Dialog
        open={proof !== null}
        onOpenChange={(open) => {
          if (!open) setProof(null);
        }}
      >
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Comprobante de autorización</DialogTitle>
            <DialogDescription>
              Si hay evidencia disponible, se abrió en una pestaña segura. El enlace firmado no se
              conserva en esta vista.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {proof ? (
              <div className="space-y-2 text-sm">
                <p>
                  <span className="font-medium text-iwana-primary dark:text-white/90">
                    Versión:
                  </span>{' '}
                  {proof.version}
                </p>
                <p className="break-all">
                  <span className="font-medium text-iwana-primary dark:text-white/90">
                    SHA-256:
                  </span>{' '}
                  <code className="font-mono">{proof.hash}</code>
                </p>
              </div>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" size="lg" onClick={() => setProof(null)}>
              Cerrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
