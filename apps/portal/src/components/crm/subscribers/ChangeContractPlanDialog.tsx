'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  SkeletonBlock,
} from '@iwana/ui';
import { ApiError, commercialApi, contractsApi, mapPickerSearchResponse } from '@/lib/api-client';
import type { Contract, PlanCatalogItem } from '@/lib/api-client';
import { SearchablePicker, type SearchablePickerItem } from '@/components/shared/SearchablePicker';
import { CUSTOMER_SEGMENT_REQUIRED_CHANGE_MESSAGE, useContractPlan } from './use-contract-plan';

type PlanSummary = Pick<
  ReturnType<typeof useContractPlan>,
  'name' | 'price' | 'technology' | 'downloadSpeedMbps' | 'uploadSpeedMbps'
>;

const TECHNOLOGY_LABELS: Record<string, string> = {
  FTTH: 'Fibra óptica',
  FIBER: 'Fibra óptica',
  WIRELESS: 'Inalámbrico',
  HFC: 'Cable híbrido',
};

/** Mantiene la misma lectura comercial en el detalle y la comparación. */
export function ContractPlanSummary({ plan }: { plan: PlanSummary }) {
  return (
    <div className="min-w-0 space-y-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
      <p className="break-words font-semibold text-iwana-primary dark:text-white/90">{plan.name}</p>
      <p>
        {plan.technology && TECHNOLOGY_LABELS[plan.technology]
          ? `Tecnología: ${TECHNOLOGY_LABELS[plan.technology]}`
          : 'Tecnología no especificada'}
      </p>
      <p
        className="tabular-nums"
        aria-label={`Bajada: ${plan.downloadSpeedMbps ?? 'no disponible'} Mbps. Subida: ${plan.uploadSpeedMbps ?? 'no disponible'} Mbps`}
      >
        {plan.downloadSpeedMbps !== undefined && `↓ ${plan.downloadSpeedMbps} Mbps`}
        {plan.downloadSpeedMbps !== undefined && plan.uploadSpeedMbps !== undefined && ' · '}
        {plan.uploadSpeedMbps !== undefined && `↑ ${plan.uploadSpeedMbps} Mbps`}
        {plan.downloadSpeedMbps === undefined &&
          plan.uploadSpeedMbps === undefined &&
          'Velocidad no disponible'}
      </p>
      <p className="tabular-nums">
        {plan.price !== undefined
          ? `${new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(plan.price)}/mes`
          : 'Precio no disponible'}
      </p>
    </div>
  );
}

async function searchPlans(query: string, signal: AbortSignal) {
  return mapPickerSearchResponse(
    await commercialApi.searchPlansForPicker({ q: query, isActive: true }, { signal }),
  );
}

interface Props {
  contract: Contract;
  onClose: () => void;
  onUpdated: (contract: Contract, changed: boolean) => void;
}

export function ChangeContractPlanDialog({ contract, onClose, onUpdated }: Props) {
  const currentPlan = useContractPlan(contract);
  const [selection, setSelection] = useState<SearchablePickerItem | null>(() =>
    contract.planId ? { id: contract.planId, label: currentPlan.name } : null,
  );
  const selectedItem = useMemo(
    () =>
      selection?.id === contract.planId ? { ...selection, label: currentPlan.name } : selection,
    [selection, contract.planId, currentPlan.name],
  );
  const [resolved, setResolved] = useState<PlanCatalogItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const [detailError, setDetailError] = useState(false);
  const [segmentMissing, setSegmentMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [priceChanged, setPriceChanged] = useState(false);
  const [stale, setStale] = useState(false);
  const [saving, setSaving] = useState(false);
  const close = () => {
    if (!saving) onClose();
  };

  // La limpieza invalida respuestas anteriores incluso si la petición no admite abortar.
  useEffect(() => {
    setResolved(null);
    setDetailError(false);
    setSegmentMissing(false);
    if (!selection || selection.id === contract.planId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void Promise.all([
      commercialApi.getPlanById(selection.id),
      contractsApi.getPlanPriceForChange(contract.id, selection.id).then(
        (price) => ({ amount: price.monthlyPrice, unavailable: false }),
        (cause: unknown) => {
          // 422 PLAN_PRICE_REQUIRED: sin tarifa vigente para el segmento. 404 es contrato inexistente.
          if (cause instanceof ApiError && cause.code === 'PLAN_PRICE_REQUIRED')
            return { amount: null, unavailable: false };
          if (cause instanceof ApiError && cause.code === 'PLAN_UNAVAILABLE')
            return { amount: null, unavailable: true };
          throw cause;
        },
      ),
    ]).then(
      ([plan, { amount, unavailable }]) => {
        if (!cancelled) {
          setResolved({ ...plan, isActive: plan.isActive && !unavailable, basePrice: amount });
          setLoading(false);
        }
      },
      (cause: unknown) => {
        if (cancelled) return;
        if (cause instanceof ApiError && cause.code === 'CUSTOMER_SEGMENT_REQUIRED') {
          setSegmentMissing(true);
        } else {
          setDetailError(true);
        }
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [selection, contract.id, contract.planId, retry]);

  const available = resolved?.id === selection?.id && resolved?.isActive;
  const hasPrice =
    resolved?.basePrice != null && Number.isFinite(resolved.basePrice) && resolved.basePrice >= 0;
  const canConfirm =
    available &&
    hasPrice &&
    !loading &&
    !detailError &&
    !segmentMissing &&
    !saving &&
    !stale &&
    !priceChanged &&
    selection?.id !== contract.planId;

  async function confirm() {
    if (!canConfirm || !selection || resolved?.basePrice == null) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await contractsApi.changePlan(contract.id, {
        planId: selection.id,
        expectedUpdatedAt: contract.updatedAt,
        expectedMonthlyPrice: resolved.basePrice,
      });
      onUpdated(updated, true);
      onClose();
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'CONTRACT_CHANGED') {
        setStale(true);
        setError(
          'El contrato cambió mientras lo revisabas. Actualiza los datos y revisa el plan antes de confirmar.',
        );
      } else if (cause instanceof ApiError && cause.code === 'PLAN_PRICE_CHANGED') {
        setPriceChanged(true);
        setError(
          'La tarifa del plan cambió. Actualiza el precio y revísalo antes de confirmar nuevamente.',
        );
      } else if (cause instanceof ApiError && cause.code === 'CUSTOMER_SEGMENT_REQUIRED') {
        setSegmentMissing(true);
        setError(CUSTOMER_SEGMENT_REQUIRED_CHANGE_MESSAGE);
      } else {
        setError(
          cause instanceof ApiError
            ? cause.message
            : 'No fue posible cambiar el plan. Reintenta conservando tu selección.',
        );
      }
    } finally {
      setSaving(false);
    }
  }

  async function reload() {
    setSaving(true);
    try {
      const updated = await contractsApi.getById(contract.id);
      onUpdated(updated, false);
      onClose();
    } catch {
      setError('No fue posible actualizar los datos. Reintenta.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (!open ? close() : undefined)}>
      <DialogContent size="md" busy={saving}>
        <DialogHeader>
          <DialogTitle>Cambiar plan</DialogTitle>
          <DialogDescription>
            El nuevo plan se aplicará inmediatamente. Las facturas ya emitidas conservarán sus
            valores.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-5">
          <section aria-labelledby="current-plan-title">
            <h3
              id="current-plan-title"
              className="mb-2 text-sm font-semibold text-iwana-primary dark:text-white/90"
            >
              Plan actual
            </h3>
            <ContractPlanSummary plan={currentPlan} />
          </section>
          {currentPlan.loading ? (
            <div role="status" aria-label="Cargando plan actual">
              <SkeletonBlock className="h-12 w-full" />
            </div>
          ) : (
            <SearchablePicker
              id="change-contract-plan-picker"
              resource={{ singular: 'plan', plural: 'planes' }}
              label="Nuevo plan"
              value={selection?.id ?? null}
              selectedItem={selectedItem}
              onSearch={searchPlans}
              disabled={saving || stale}
              onChange={(item) => {
                setSelection(item);
                setPriceChanged(false);
                setError(null);
              }}
            />
          )}
          {loading ? (
            <div role="status" aria-label="Cargando detalle del plan">
              <SkeletonBlock className="h-20 w-full" />
            </div>
          ) : null}
          {detailError ? (
            <Alert
              variant="error"
              action={
                <Button variant="secondary" onClick={() => setRetry((value) => value + 1)}>
                  Reintentar
                </Button>
              }
            >
              <AlertTitle>No fue posible cargar el plan seleccionado</AlertTitle>
              <AlertDescription>
                El plan actual se conserva. Reintenta para revisar el nuevo plan.
              </AlertDescription>
            </Alert>
          ) : null}
          {segmentMissing ? (
            <Alert variant="warning">
              <AlertTitle>{CUSTOMER_SEGMENT_REQUIRED_CHANGE_MESSAGE}</AlertTitle>
            </Alert>
          ) : null}
          {resolved && selection?.id === resolved.id && !loading ? (
            <section aria-labelledby="selected-plan-title" className="space-y-3">
              <h3
                id="selected-plan-title"
                className="text-sm font-semibold text-iwana-primary dark:text-white/90"
              >
                Plan seleccionado
              </h3>
              <ContractPlanSummary
                plan={{
                  name: resolved.name,
                  technology: resolved.technology,
                  price: resolved.basePrice ?? undefined,
                  downloadSpeedMbps: resolved.downloadSpeedMbps,
                  uploadSpeedMbps: resolved.uploadSpeedMbps,
                }}
              />
              {!available ? (
                <Alert variant="warning">
                  <AlertTitle>Este plan ya no está disponible. Elige otro.</AlertTitle>
                </Alert>
              ) : !hasPrice ? (
                <Alert variant="warning">
                  <AlertTitle>Este plan no tiene una tarifa vigente. Elige otro.</AlertTitle>
                </Alert>
              ) : null}
            </section>
          ) : null}
          {error ? (
            <Alert variant="error" live="assertive">
              <AlertTitle>No fue posible cambiar el plan</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          {priceChanged ? (
            <Button
              variant="secondary"
              disabled={saving}
              onClick={() => {
                setPriceChanged(false);
                setError(null);
                setResolved(null);
                setRetry((value) => value + 1);
              }}
            >
              Actualizar precio del plan
            </Button>
          ) : null}
          {stale ? (
            <Button
              variant="secondary"
              loading={saving}
              disabled={saving}
              onClick={() => void reload()}
            >
              Actualizar datos del contrato
            </Button>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" disabled={saving} onClick={close}>
            Cancelar
          </Button>
          <Button loading={saving} disabled={!canConfirm} onClick={() => void confirm()}>
            Confirmar cambio de plan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
