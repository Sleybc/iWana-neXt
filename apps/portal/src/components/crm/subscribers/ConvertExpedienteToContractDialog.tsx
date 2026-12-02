'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { PersonType, ServiceUsage } from '@iwana/shared';
import { Button, FormStatus, ModalLayer, overlayEdgeClassName, cn } from '@iwana/ui';
import type { Subscriber360Response } from '@/lib/api-client';
import { ApiError, commercialApi, contractsApi, mapPickerSearchResponse } from '@/lib/api-client';
import type { SubscriberFiscalMissingField } from '@iwana/shared';
import { FiscalDataIncompleteAlert } from './FiscalDataIncompleteAlert';
import { RestrictedByRole, useSubscriberFieldAccess } from './subscriber-field-access';
import { readFiscalDataIncompleteError } from './subscriber-fiscal';
import { ServicePointFields } from './CreateContractDialog';
import { stratumEvidenceUploadErrorMessage } from './stratum-evidence';
import { usePortalModalDrawerBroadcast } from '@/components/shared/use-portal-modal-drawer-broadcast';
import { usePortalSideDrawerA11y } from '@/components/shared/use-portal-side-drawer-a11y';
import { SearchablePicker, type SearchablePickerItem } from '@/components/shared/SearchablePicker';
import { BillingCycleField } from './BillingCycleField';
import { suggestedCycleDay } from './billing-cycle-ui';
import { useBillingCycles } from './use-billing-cycles';

// ── Props ─────────────────────────────────────────────────────────────────────

interface ConvertExpedienteToContractDialogProps {
  subscriberId: string;
  personType?: PersonType;
  expedienteSummary: NonNullable<Subscriber360Response['expedienteSummary']>;
  onClose: () => void;
  onSuccess: () => Promise<void>;
}

// ── Componente ────────────────────────────────────────────────────────────────

export function ConvertExpedienteToContractDialog({
  subscriberId,
  personType = PersonType.NATURAL,
  expedienteSummary,
  onClose,
  onSuccess,
}: ConvertExpedienteToContractDialogProps) {
  const fieldAccess = useSubscriberFieldAccess();
  const [loading, setLoading] = useState(false);
  const billingCycles = useBillingCycles();
  // Estos diálogos se montan/desmontan desde el padre, así que su apertura es su
  // propia presencia: se difunde `true` mientras vivan y el hook libera el estado
  // al desmontar. Sin esto el chrome queda bajo el velo pero NO inerte y el foco
  // escapa (mismo defecto que M9 corrigió en `PortalSidePeek`).
  usePortalModalDrawerBroadcast(true);

  const [error, setError] = useState<string | null>(null);
  const [fiscalMissing, setFiscalMissing] = useState<SubscriberFiscalMissingField[] | null>(null);
  const [serviceUsage, setServiceUsage] = useState<ServiceUsage | ''>('');
  const [installationStratum, setInstallationStratum] = useState('');
  const [hasStratumEvidence, setHasStratumEvidence] = useState(false);
  const [pendingEvidenceFile, setPendingEvidenceFile] = useState<File | null>(null);
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
  const [evidenceUploadError, setEvidenceUploadError] = useState<string | null>(null);
  const [stratumError, setStratumError] = useState<string | undefined>();
  const [billingCycleDay, setBillingCycleDay] = useState('');
  const [suggestionApplied, setSuggestionApplied] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(
    expedienteSummary.interestedPlanId ?? null,
  );
  const [selectedPlanItem, setSelectedPlanItem] = useState<Pick<
    SearchablePickerItem,
    'label' | 'sublabel'
  > | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  // Escape, trampa de foco, foco inicial y retorno al disparador. Es
  // PRERREQUISITO del velo, no un extra: el velo dejó de ser un `<button>`
  // etiquetado, así que Escape y el botón «Cerrar» de la cabecera son el único
  // affordance de cierre para teclado y AT (contrato del velo §2). Escape
  // replica ese botón, que aquí cierra sin guarda.
  usePortalSideDrawerA11y(true, dialogRef, onClose);

  useEffect(() => {
    if (billingCycles.loading || billingCycles.error || suggestionApplied) return;
    const suggestion = suggestedCycleDay(billingCycles.cycles, expedienteSummary.billingCycle);
    setBillingCycleDay(suggestion == null ? '' : String(suggestion));
    setSuggestionApplied(true);
  }, [
    billingCycles.cycles,
    billingCycles.error,
    billingCycles.loading,
    expedienteSummary.billingCycle,
    suggestionApplied,
  ]);

  useEffect(() => {
    const planId = expedienteSummary.interestedPlanId;
    if (!planId) {
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const plan = await commercialApi.getPlanById(planId);
        if (!cancelled) {
          setSelectedPlanItem({
            label: plan.name,
            sublabel: `${plan.technology} · ↓${plan.downloadSpeedMbps}Mbps · ↑${plan.uploadSpeedMbps}Mbps`,
          });
        }
      } catch {
        // El picker sigue usable; solo falta el label del plan del expediente.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [expedienteSummary.interestedPlanId]);

  const searchPlans = useCallback(async (query: string, signal: AbortSignal) => {
    const response = await commercialApi.searchPlansForPicker(
      { q: query, isActive: true },
      { signal },
    );
    return mapPickerSearchResponse(response);
  }, []);

  const handleConvert = async () => {
    setStratumError(undefined);

    if (savedDraftId) {
      if (!pendingEvidenceFile) {
        await onSuccess();
        return;
      }

      setLoading(true);
      setEvidenceUploadError(null);
      try {
        const updated = await contractsApi.uploadStratumEvidence(savedDraftId, pendingEvidenceFile);
        setHasStratumEvidence(Boolean(updated.stratumEvidenceMediaId));
        setPendingEvidenceFile(null);
        await onSuccess();
      } catch (uploadError) {
        setEvidenceUploadError(stratumEvidenceUploadErrorMessage(uploadError));
      } finally {
        setLoading(false);
      }
      return;
    }

    if (serviceUsage === ServiceUsage.RESIDENTIAL && !installationStratum) {
      setStratumError('Selecciona el estrato del predio de instalación.');
      return;
    }
    setLoading(true);
    setError(null);
    setFiscalMissing(null);
    try {
      const created = await contractsApi.createFromExpediente(subscriberId, {
        expedienteId: expedienteSummary.id,
        ...(billingCycleDay ? { billingCycleDay: Number(billingCycleDay) } : {}),
        ...(serviceUsage ? { serviceUsage } : {}),
        ...(serviceUsage === ServiceUsage.RESIDENTIAL
          ? { installationStratum: Number(installationStratum) }
          : serviceUsage === ServiceUsage.NON_RESIDENTIAL
            ? { installationStratum: null }
            : {}),
      });

      if (pendingEvidenceFile) {
        setSavedDraftId(created.id);
        try {
          const updated = await contractsApi.uploadStratumEvidence(created.id, pendingEvidenceFile);
          setHasStratumEvidence(Boolean(updated.stratumEvidenceMediaId));
          setPendingEvidenceFile(null);
        } catch (uploadError) {
          setEvidenceUploadError(stratumEvidenceUploadErrorMessage(uploadError));
          return;
        }
      }
      await onSuccess();
    } catch (err) {
      const fiscalMissingFields = readFiscalDataIncompleteError(err);
      if (fiscalMissingFields) {
        setFiscalMissing(fiscalMissingFields);
      } else if (
        err instanceof ApiError &&
        err.status === 422 &&
        /installationStratum/i.test(err.message)
      ) {
        setStratumError('Revisa el estrato del predio de instalación.');
      } else {
        setError(
          err instanceof ApiError ? err.message : 'No fue posible convertir la oportunidad.',
        );
      }
    } finally {
      setLoading(false);
    }
  };

  // Capa única ADR-075 **portalada a `document.body`** (enmienda C-DS-04 §2bis):
  // velo y diálogo comparten UNA capa `--z-modal`, por encima del chrome. El
  // velo vive dentro de la capa y el panel es hermano posterior posicionado:
  // pinta sobre el velo por orden de documento.
  //
  // Velo /40 → /45 (token `--color-veil`): el /40 fallaba WCAG 1.4.11 con
  // 2,85:1 entre el borde del panel blanco y el fondo velado.
  return (
    <ModalLayer align="center" className="p-4" onVeilClick={onClose}>
      {/* Dialog */}
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="convert-dialog-title"
        className={cn(
          overlayEdgeClassName,
          'border relative w-full max-w-md rounded-2xl bg-white p-6 shadow-xl outline-none dark:bg-dark-surface-2',
        )}
      >
        {/* Cabecera */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="convert-dialog-title"
              className="text-lg font-bold text-gray-900 dark:text-white"
            >
              Convertir a contrato
            </h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Se creará un contrato en estado <strong>Borrador</strong> con los datos de la
              oportunidad.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-400 transition hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-dark-border"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        {/* Resumen del expediente */}
        <div className="mt-5 rounded-xl border border-gray-100 bg-gray-50/60 px-4 py-4 dark:border-dark-border dark:bg-dark-surface">
          <dl className="space-y-2">
            <SummaryRow label="Método de pago" value={expedienteSummary.paymentMethod ?? '—'} />
            <SummaryRow
              label="Dato anterior del expediente"
              value={expedienteSummary.billingCycle ?? '—'}
            />
            {(expedienteSummary.additionalProductIds?.length ?? 0) > 0 && (
              <SummaryRow
                label="Productos adicionales"
                value={`${(expedienteSummary.additionalProductIds ?? []).length} producto(s)`}
              />
            )}
            {(expedienteSummary.additionalServiceIds?.length ?? 0) > 0 && (
              <SummaryRow
                label="Servicios adicionales"
                value={`${(expedienteSummary.additionalServiceIds ?? []).length} servicio(s)`}
              />
            )}
            {!fieldAccess.personal ? (
              <SummaryRow label="Notas" value={<RestrictedByRole className="text-xs" />} />
            ) : expedienteSummary.commercialNotes ? (
              <SummaryRow label="Notas" value={expedienteSummary.commercialNotes} />
            ) : null}
          </dl>
          {expedienteSummary.billingCycle ? (
            <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
              Este dato no asigna un ciclo de facturación.
            </p>
          ) : null}
        </div>

        <div className="mt-5">
          <BillingCycleField
            cycles={billingCycles.cycles}
            value={billingCycleDay}
            onChange={setBillingCycleDay}
            loading={billingCycles.loading}
            catalogError={billingCycles.error}
            onRetry={billingCycles.retry}
            disabled={loading || Boolean(savedDraftId)}
            allowUnassigned
            helperText={
              suggestedCycleDay(billingCycles.cycles, expedienteSummary.billingCycle) ===
              Number(billingCycleDay)
                ? 'Revisa el ciclo sugerido antes de crear el borrador.'
                : undefined
            }
            id="convert-contract-billing-cycle"
          />
        </div>

        <div className="mt-5">
          <ServicePointFields
            personType={personType}
            serviceUsage={serviceUsage}
            onServiceUsageChange={(value) => {
              setServiceUsage(value);
              setStratumError(undefined);
              if (value !== ServiceUsage.RESIDENTIAL) {
                setInstallationStratum('');
                setPendingEvidenceFile(null);
                setEvidenceUploadError(null);
              }
            }}
            installationStratum={installationStratum}
            onInstallationStratumChange={(value) => {
              setInstallationStratum(value);
              setStratumError(undefined);
              if (!['1', '2', '3'].includes(value)) {
                setPendingEvidenceFile(null);
                setEvidenceUploadError(null);
              }
            }}
            hasStratumEvidence={hasStratumEvidence}
            pendingEvidenceFile={pendingEvidenceFile}
            onPendingEvidenceFileChange={(file) => {
              setPendingEvidenceFile(file);
              setEvidenceUploadError(null);
            }}
            {...(savedDraftId
              ? {
                  onRemoveEvidence: async () => {
                    if (hasStratumEvidence) {
                      const updated = await contractsApi.deleteStratumEvidence(savedDraftId);
                      setHasStratumEvidence(Boolean(updated.stratumEvidenceMediaId));
                    }
                    setPendingEvidenceFile(null);
                    setEvidenceUploadError(null);
                  },
                }
              : {})}
            {...(evidenceUploadError ? { uploadErrorMessage: evidenceUploadError } : {})}
            disabled={loading}
            {...(stratumError ? { stratumError } : {})}
          />
        </div>

        {/* Selector de plan (confirmación / cambio) */}
        <div className="mt-5">
          <SearchablePicker
            label="Confirmar plan de conectividad"
            resource={{ singular: 'plan', plural: 'planes' }}
            value={selectedPlanId}
            selectedItem={selectedPlanItem}
            onChange={(item) => {
              setSelectedPlanId(item?.id ?? null);
              setSelectedPlanItem(item ? { label: item.label, sublabel: item.sublabel } : null);
            }}
            onSearch={searchPlans}
            placeholder="Buscar plan (opcional)…"
            disabled={loading}
          />
        </div>

        {/* Error */}
        {fiscalMissing && <FiscalDataIncompleteAlert missing={fiscalMissing} />}
        <FormStatus status={error ? 'error' : 'idle'} message={error ?? undefined} />

        {/* Acciones */}
        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-600 transition hover:border-gray-300 disabled:opacity-60 dark:border-dark-border dark:bg-dark-surface dark:text-gray-300"
          >
            Cancelar
          </button>
          <Button
            loading={loading}
            type="button"
            onClick={() => void handleConvert()}
            disabled={loading}
            className="min-h-11"
          >
            Convertir a contrato
          </Button>
        </div>
      </div>
    </ModalLayer>
  );
}

// ── Subcomponente fila resumen ────────────────────────────────────────────────

function SummaryRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="shrink-0 text-xs font-medium text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className="text-right text-xs text-gray-700 dark:text-gray-300">{value}</dd>
    </div>
  );
}
