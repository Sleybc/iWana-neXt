'use client';

import { useCallback, useEffect, useState } from 'react';
import { PersonType, ServiceUsage } from '@iwana/shared';
import {
  Button,
  Card,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldList,
  FieldRow,
  FormStatus,
} from '@iwana/ui';
import type { Subscriber360Response } from '@/lib/api-client';
import { ApiError, commercialApi, contractsApi, mapPickerSearchResponse } from '@/lib/api-client';
import type { SubscriberFiscalMissingField } from '@iwana/shared';
import { FiscalDataIncompleteAlert } from './FiscalDataIncompleteAlert';
import { RestrictedByRole, useSubscriberFieldAccess } from './subscriber-field-access';
import { readFiscalDataIncompleteError } from './subscriber-fiscal';
import { ServicePointFields } from './CreateContractDialog';
import { stratumEvidenceUploadErrorMessage } from './stratum-evidence';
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
        setHasStratumEvidence(Boolean(updated.hasStratumEvidence));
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
          setHasStratumEvidence(Boolean(updated.hasStratumEvidence));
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

  return (
    <Dialog open onOpenChange={(open) => (!open && !loading ? onClose() : undefined)}>
      <DialogContent size="md" busy={loading}>
        <DialogHeader>
          <DialogTitle>Convertir a contrato</DialogTitle>
          <DialogDescription>
            Se creará un contrato en estado <strong>Borrador</strong> con los datos de la
            oportunidad.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-5">
          {/* Resumen del expediente */}
          <Card variant="soft" density="compact">
            <FieldList>
              <FieldRow label="Método de pago">{expedienteSummary.paymentMethod ?? '—'}</FieldRow>
              <FieldRow label="Dato anterior del expediente">
                {expedienteSummary.billingCycle ?? '—'}
              </FieldRow>
              {(expedienteSummary.additionalProductIds?.length ?? 0) > 0 && (
                <FieldRow label="Productos adicionales">
                  {`${(expedienteSummary.additionalProductIds ?? []).length} producto(s)`}
                </FieldRow>
              )}
              {(expedienteSummary.additionalServiceIds?.length ?? 0) > 0 && (
                <FieldRow label="Servicios adicionales">
                  {`${(expedienteSummary.additionalServiceIds ?? []).length} servicio(s)`}
                </FieldRow>
              )}
              {!fieldAccess.personal ? (
                <FieldRow label="Notas">
                  <RestrictedByRole className="text-xs" />
                </FieldRow>
              ) : expedienteSummary.commercialNotes ? (
                <FieldRow label="Notas">{expedienteSummary.commercialNotes}</FieldRow>
              ) : null}
            </FieldList>
            {expedienteSummary.billingCycle ? (
              <p className="px-4 pb-3 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Este dato no asigna un ciclo de facturación.
              </p>
            ) : null}
          </Card>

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
                      setHasStratumEvidence(Boolean(updated.hasStratumEvidence));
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

          {/* Selector de plan (confirmación / cambio) */}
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

          {/* Error */}
          {fiscalMissing && <FiscalDataIncompleteAlert missing={fiscalMissing} />}
          <FormStatus status={error ? 'error' : 'idle'} message={error ?? undefined} />
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={loading}>
            Cancelar
          </Button>
          <Button
            loading={loading}
            type="button"
            onClick={() => void handleConvert()}
            disabled={loading}
          >
            Convertir a contrato
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
