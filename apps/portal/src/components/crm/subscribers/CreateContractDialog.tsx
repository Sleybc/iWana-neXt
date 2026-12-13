'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  AccessPermissionKey,
  CustomerSegment,
  PersonType,
  ServiceUsage,
  type SubscriberFiscalMissingField,
} from '@iwana/shared';
import {
  Panel,
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  FormSectionTitle,
  FormStatus,
  Input,
  SectionAccordion,
  Select,
  SkeletonBlock,
  Textarea,
} from '@iwana/ui';
import type { PlanCatalogItem } from '@/lib/api-client';
import { ApiError, commercialApi, contractsApi, mapPickerSearchResponse } from '@/lib/api-client';
import { PageHeader } from '@/components/layout/PageHeader';
import { usePermissions } from '@/components/access-control/permissions-context';
import { DOCUMENT_RESTRICTED_CREATE_HELP } from './subscriber-document-access';
import { formatBillingMoney } from '@/components/billing/billing-copy';
import { FirstChargePreview } from './FirstChargePreview';
import { FiscalDataIncompleteAlert } from './FiscalDataIncompleteAlert';
import { readFiscalDataIncompleteError } from './subscriber-fiscal';
import { BillingCycleField } from './BillingCycleField';
import { useBillingCycles } from './use-billing-cycles';
import { CUSTOMER_SEGMENT_REQUIRED_MESSAGE } from './use-contract-plan';
import {
  SearchableMultiPicker,
  SearchablePicker,
  type SearchablePickerItem,
} from '@/components/shared/SearchablePicker';
import {
  STRATUM_EVIDENCE_ACCEPT,
  STRATUM_EVIDENCE_FORMATS_LABEL,
  stratumEvidenceFileError,
  stratumEvidenceUploadErrorMessage,
} from './stratum-evidence';

// ── Opciones estáticas ────────────────────────────────────────────────────────

const SEGMENT_OPTIONS = [
  { value: CustomerSegment.RESIDENTIAL, label: 'Residencial' },
  { value: CustomerSegment.SOHO, label: 'SOHO' },
  { value: CustomerSegment.PYME, label: 'Pyme' },
  { value: CustomerSegment.CORPORATE, label: 'Corporativo' },
  { value: CustomerSegment.GOVERNMENT, label: 'Gobierno' },
  { value: CustomerSegment.WHOLESALE, label: 'Mayorista' },
];

const PAYMENT_METHOD_OPTIONS = [
  { value: 'PSE', label: 'PSE' },
  { value: 'Efectivo', label: 'Efectivo' },
  { value: 'Tarjeta débito', label: 'Tarjeta débito' },
  { value: 'Tarjeta crédito', label: 'Tarjeta crédito' },
  { value: 'Domiciliación bancaria', label: 'Domiciliación bancaria' },
];

// ── Props ─────────────────────────────────────────────────────────────────────

interface CreateContractDialogProps {
  subscriberId: string;
  personType?: PersonType;
  /** Segmento del titular: define la tarifa; el servicio siempre lo hereda (solo lectura). */
  customerSegment?: CustomerSegment | null;
  onClose: () => void;
  onSuccess: () => Promise<void>;
}

/** Alta en panel (`dialog`) o en página completa (`page`, spec MOD05 UISP §3 E). */
export interface CreateContractFormProps extends CreateContractDialogProps {
  layout: 'dialog' | 'page';
}

const PLAN_UNAVAILABLE_MESSAGE = 'Este plan ya no está disponible. Elige otro.';
const SEGMENT_REQUIRED_MESSAGE = CUSTOMER_SEGMENT_REQUIRED_MESSAGE;

/** Tarifa vigente del plan para el segmento del servicio (`amount` null = sin tarifa). */
type PlanPriceState =
  | { status: 'idle' | 'loading' }
  | { status: 'error'; message?: string }
  | { status: 'ready'; amount: number | null };

// ── Estado del formulario ─────────────────────────────────────────────────────

interface FormState {
  planId: string | null;
  selectedPlan: PlanCatalogItem | null;
  selectedPlanItem: Pick<SearchablePickerItem, 'label' | 'sublabel'> | null;
  alias: string;
  installationAddress: string;
  installationCity: string;
  installationDepartment: string;
  installationPostalCode: string;
  installationNotes: string;
  additionalProducts: SearchablePickerItem[];
  additionalServices: SearchablePickerItem[];
  paymentMethod: string;
  billingCycleDay: string;
  fiscalName: string;
  fiscalDocument: string;
  fiscalAddress: string;
}

const INITIAL_FORM: FormState = {
  planId: null,
  selectedPlan: null,
  selectedPlanItem: null,
  alias: '',
  installationAddress: '',
  installationCity: '',
  installationDepartment: '',
  installationPostalCode: '',
  installationNotes: '',
  additionalProducts: [],
  additionalServices: [],
  paymentMethod: '',
  billingCycleDay: '',
  fiscalName: '',
  fiscalDocument: '',
  fiscalAddress: '',
};

// ── Componente ────────────────────────────────────────────────────────────────

export function CreateContractDialog(props: CreateContractDialogProps) {
  return <CreateContractForm layout="dialog" {...props} />;
}

export function CreateContractForm({
  layout,
  subscriberId,
  personType = PersonType.NATURAL,
  customerSegment = null,
  onClose,
  onSuccess,
}: CreateContractFormProps) {
  const isPage = layout === 'page';
  const fieldId = useId();
  // Sin `crm.subscribers.document.read` la API rechaza registrar el documento fiscal (S-13).
  const fiscalDocumentRestricted = !usePermissions().hasPermission(
    AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
  );
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const billingCycles = useBillingCycles();
  const [planResolving, setPlanResolving] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fiscalMissing, setFiscalMissing] = useState<SubscriberFiscalMissingField[] | null>(null);
  const [serviceUsage, setServiceUsage] = useState<ServiceUsage | ''>('');
  const [installationStratum, setInstallationStratum] = useState('');
  const [hasStratumEvidence, setHasStratumEvidence] = useState(false);
  const [pendingEvidenceFile, setPendingEvidenceFile] = useState<File | null>(null);
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
  // Cargo de instalación congelado en el borrador ya creado (fase 2, CA-6).
  const [savedDraftInstallationFee, setSavedDraftInstallationFee] = useState<number | null>(null);
  const [evidenceUploadError, setEvidenceUploadError] = useState<string | null>(null);
  const [usageError, setUsageError] = useState<string | undefined>();
  const [stratumError, setStratumError] = useState<string | undefined>();

  const segment = customerSegment;
  const segmentLabel = SEGMENT_OPTIONS.find((o) => o.value === segment)?.label ?? '';
  const [priceState, setPriceState] = useState<PlanPriceState>({ status: 'idle' });
  const [priceReload, setPriceReload] = useState(0);
  const selectedPlanId = form.planId;

  useEffect(() => {
    if (!selectedPlanId || !segment) {
      setPriceState({ status: 'idle' });
      return;
    }
    let cancelled = false;
    setPriceState({ status: 'loading' });
    contractsApi.getPlanPrice(subscriberId, selectedPlanId).then(
      ({ monthlyPrice: amount }) => {
        if (!cancelled)
          setPriceState({ status: 'ready', amount: Number.isFinite(amount) ? amount : null });
      },
      (cause: unknown) => {
        if (cancelled) return;
        const code = cause instanceof ApiError ? cause.code : undefined;
        if (code === 'PLAN_PRICE_REQUIRED') setPriceState({ status: 'ready', amount: null });
        else if (code === 'PLAN_UNAVAILABLE')
          setPriceState({ status: 'error', message: PLAN_UNAVAILABLE_MESSAGE });
        else if (code === 'CUSTOMER_SEGMENT_REQUIRED')
          setPriceState({ status: 'error', message: SEGMENT_REQUIRED_MESSAGE });
        else setPriceState({ status: 'error' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [subscriberId, selectedPlanId, segment, priceReload]);

  const monthlyPrice =
    priceState.status === 'ready' && priceState.amount != null ? priceState.amount : null;

  const searchPlans = useCallback(async (query: string, signal: AbortSignal) => {
    const response = await commercialApi.searchPlansForPicker(
      { q: query, isActive: true },
      { signal },
    );
    return mapPickerSearchResponse(response);
  }, []);

  const searchProducts = useCallback(async (query: string, signal: AbortSignal) => {
    const response = await commercialApi.searchAdditionalProductsForPicker(
      { q: query, isActive: true },
      { signal },
    );
    return mapPickerSearchResponse(response);
  }, []);

  const searchServices = useCallback(async (query: string, signal: AbortSignal) => {
    const response = await commercialApi.searchAdditionalServicesForPicker(
      { q: query, isActive: true },
      { signal },
    );
    return mapPickerSearchResponse(response);
  }, []);

  // ── Helpers del formulario ───────────────────────────────────────────────

  const set =
    (field: keyof FormState) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm((prev) => ({ ...prev, [field]: e.target.value }));

  const handlePlanSelect = async (item: SearchablePickerItem | null) => {
    if (!item) {
      setForm((prev) => ({
        ...prev,
        planId: null,
        selectedPlan: null,
        selectedPlanItem: null,
      }));
      return;
    }

    setPlanResolving(true);
    setSaveError(null);
    try {
      const plan = await commercialApi.getPlanById(item.id);
      setForm((prev) => ({
        ...prev,
        planId: plan.id,
        selectedPlan: plan,
        selectedPlanItem: { label: item.label, sublabel: item.sublabel },
      }));
    } catch (err) {
      setSaveError(
        err instanceof ApiError ? err.message : 'No fue posible cargar el detalle del plan.',
      );
      setForm((prev) => ({
        ...prev,
        planId: null,
        selectedPlan: null,
        selectedPlanItem: null,
      }));
    } finally {
      setPlanResolving(false);
    }
  };

  // ── Submit ───────────────────────────────────────────────────────────────

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUsageError(undefined);
    setStratumError(undefined);

    if (savedDraftId) {
      if (!pendingEvidenceFile) {
        await onSuccess();
        return;
      }

      setSaving(true);
      setEvidenceUploadError(null);
      try {
        const updated = await contractsApi.uploadStratumEvidence(savedDraftId, pendingEvidenceFile);
        setHasStratumEvidence(Boolean(updated.hasStratumEvidence));
        setPendingEvidenceFile(null);
        await onSuccess();
      } catch (uploadError) {
        setEvidenceUploadError(stratumEvidenceUploadErrorMessage(uploadError));
      } finally {
        setSaving(false);
      }
      return;
    }

    if (serviceUsage === ServiceUsage.RESIDENTIAL && !installationStratum) {
      setStratumError('Selecciona el estrato del predio de instalación.');
      return;
    }
    if (!form.planId || !form.selectedPlan) {
      setSaveError('Selecciona un plan antes de continuar.');
      return;
    }
    if (monthlyPrice == null) {
      setSaveError('Espera a que cargue la tarifa del plan para crear el servicio.');
      return;
    }

    setSaving(true);
    setSaveError(null);
    setFiscalMissing(null);
    try {
      const additionalProductIds = form.additionalProducts.map((item) => item.id);
      const additionalServiceIds = form.additionalServices.map((item) => item.id);

      const created = await contractsApi.createForSubscriber(subscriberId, {
        planId: form.planId,
        expectedMonthlyPrice: monthlyPrice,
        ...(form.alias ? { alias: form.alias } : {}),
        ...(form.installationAddress ? { installationAddress: form.installationAddress } : {}),
        ...(form.installationCity ? { installationCity: form.installationCity } : {}),
        ...(form.installationDepartment
          ? { installationDepartment: form.installationDepartment }
          : {}),
        ...(form.installationPostalCode
          ? { installationPostalCode: form.installationPostalCode }
          : {}),
        ...(form.installationNotes ? { installationNotes: form.installationNotes } : {}),
        ...(serviceUsage ? { serviceUsage } : {}),
        installationStratum:
          serviceUsage === ServiceUsage.RESIDENTIAL ? Number(installationStratum) : null,
        ...(additionalProductIds.length > 0 ? { additionalProductIds } : {}),
        ...(additionalServiceIds.length > 0 ? { additionalServiceIds } : {}),
        ...(form.paymentMethod ? { paymentMethod: form.paymentMethod } : {}),
        ...(form.billingCycleDay ? { billingCycleDay: Number(form.billingCycleDay) } : {}),
        ...(form.fiscalName ? { fiscalName: form.fiscalName } : {}),
        ...(form.fiscalDocument ? { fiscalDocument: form.fiscalDocument } : {}),
        ...(form.fiscalAddress ? { fiscalAddress: form.fiscalAddress } : {}),
      });

      if (pendingEvidenceFile) {
        setSavedDraftId(created.id);
        setSavedDraftInstallationFee(created.installationFee ?? null);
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
        err.status === 409 &&
        err.code === 'SUBSCRIBER_CANCELLED'
      ) {
        setSaveError('No puedes crear ni activar servicios para un suscriptor cancelado.');
      } else if (err instanceof ApiError && err.code === 'PLAN_PRICE_CHANGED') {
        // Se conserva el formulario: solo se recarga la tarifa para que el usuario la revise.
        setPriceReload((value) => value + 1);
        setSaveError('La tarifa del plan cambió. Revisa el nuevo valor y confirma de nuevo.');
      } else if (err instanceof ApiError && err.code === 'PLAN_PRICE_REQUIRED') {
        setPriceReload((value) => value + 1);
        setSaveError(
          'Este plan no tiene una tarifa vigente para el segmento del cliente. Elige otro plan.',
        );
      } else if (err instanceof ApiError && err.code === 'PLAN_UNAVAILABLE') {
        setSaveError(PLAN_UNAVAILABLE_MESSAGE);
      } else if (err instanceof ApiError && err.code === 'CUSTOMER_SEGMENT_REQUIRED') {
        setSaveError(SEGMENT_REQUIRED_MESSAGE);
      } else if (err instanceof ApiError && err.status === 422) {
        const detail = `${err.message} ${JSON.stringify(err.details ?? '')}`.toLowerCase();
        if (detail.includes('installationstratum')) {
          setStratumError('Revisa el estrato del predio de instalación.');
        } else if (detail.includes('serviceusage')) {
          setUsageError('Selecciona el uso del servicio para continuar.');
        } else {
          setSaveError(err.message);
        }
      } else {
        setSaveError(err instanceof ApiError ? err.message : 'Error al crear el contrato.');
      }
    } finally {
      setSaving(false);
    }
  };

  // ── Bloques compartidos por el panel y la página ─────────────────────────

  const planInner = (
    <>
      <SearchablePicker
        label={
          <>
            Plan <span className="text-error-700 dark:text-error-400">*</span>
          </>
        }
        resource={{ singular: 'plan', plural: 'planes' }}
        value={form.planId}
        selectedItem={form.selectedPlanItem}
        onChange={(item) => {
          void handlePlanSelect(item);
        }}
        onSearch={searchPlans}
        placeholder="Buscar plan…"
        disabled={saving || planResolving}
      />
      {planResolving && (
        <div role="status" aria-label="Cargando detalle del plan" className="mt-1.5">
          <SkeletonBlock className="h-4 w-48 rounded" />
        </div>
      )}
      {form.selectedPlan && !planResolving && (
        <p className="mt-1.5 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {form.selectedPlan.technology} · ↓{form.selectedPlan.downloadSpeedMbps} Mbps · ↑
          {form.selectedPlan.uploadSpeedMbps} Mbps
        </p>
      )}
      {!segment && (
        <div className="mt-2" data-testid="contract-segment-required">
          <Alert variant="warning">
            <AlertTitle>{SEGMENT_REQUIRED_MESSAGE}</AlertTitle>
          </Alert>
        </div>
      )}
      {segment && form.selectedPlan && !planResolving && (
        <div className="mt-2" data-testid="contract-plan-price">
          {priceState.status === 'error' ? (
            <Alert
              variant="error"
              action={
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setPriceReload((value) => value + 1)}
                >
                  Reintentar
                </Button>
              }
            >
              <AlertTitle>
                {priceState.message ?? 'No fue posible cargar la tarifa del plan'}
              </AlertTitle>
            </Alert>
          ) : priceState.status === 'ready' && monthlyPrice == null ? (
            <Alert variant="warning">
              <AlertTitle>{`Este plan no tiene una tarifa vigente para el segmento ${segmentLabel}. Elige otro plan.`}</AlertTitle>
            </Alert>
          ) : monthlyPrice != null ? (
            <p className="text-sm font-medium tabular-nums text-iwana-primary dark:text-white/90">
              {`Tarifa mensual (${segmentLabel}): ${formatBillingMoney(monthlyPrice)}`}
            </p>
          ) : (
            <div role="status" aria-label="Cargando la tarifa del plan">
              <SkeletonBlock className="h-4 w-48 rounded" />
            </div>
          )}
        </div>
      )}
    </>
  );

  const identInner = (
    <div className="grid gap-4 sm:grid-cols-2">
      <Input
        id={`${fieldId}-alias`}
        label="Alias del servicio"
        containerClassName="sm:col-span-2"
        value={form.alias}
        onChange={set('alias')}
        placeholder="Ej: Hogar Cra 10 · se autogenera si se deja en blanco"
        maxLength={120}
      />
    </div>
  );

  const addressInner = (
    <div className="grid gap-4 sm:grid-cols-2">
      <Input
        id={`${fieldId}-installationAddress`}
        label="Dirección"
        containerClassName="sm:col-span-2"
        value={form.installationAddress}
        onChange={set('installationAddress')}
        placeholder="Cra 10 #23-45"
      />
      <Input
        id={`${fieldId}-installationCity`}
        label="Ciudad"
        value={form.installationCity}
        onChange={set('installationCity')}
        placeholder="Bogotá"
      />
      <Input
        id={`${fieldId}-installationDepartment`}
        label="Departamento"
        value={form.installationDepartment}
        onChange={set('installationDepartment')}
        placeholder="Cundinamarca"
      />
      <Input
        id={`${fieldId}-installationPostalCode`}
        label="Código postal"
        value={form.installationPostalCode}
        onChange={set('installationPostalCode')}
        placeholder="110111"
      />
      <Textarea
        id={`${fieldId}-installationNotes`}
        label="Notas de instalación"
        containerClassName="sm:col-span-2"
        value={form.installationNotes}
        onChange={set('installationNotes')}
        rows={2}
        placeholder="Instrucciones de acceso, referencias, etc."
      />
    </div>
  );

  const servicePoint = (
    <ServicePointFields
      fieldIdPrefix="create-contract"
      personType={personType}
      serviceUsage={serviceUsage}
      onServiceUsageChange={(value) => {
        setServiceUsage(value);
        setUsageError(undefined);
        if (value !== ServiceUsage.RESIDENTIAL) {
          setInstallationStratum('');
          setPendingEvidenceFile(null);
          setEvidenceUploadError(null);
          setStratumError(undefined);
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
      disabled={saving}
      {...(usageError ? { usageError } : {})}
      {...(stratumError ? { stratumError } : {})}
    />
  );

  const addonsInner = (
    <div className="grid gap-4 sm:grid-cols-2">
      <SearchableMultiPicker
        label="Productos adicionales"
        resource={{ singular: 'producto adicional', plural: 'productos adicionales' }}
        value={form.additionalProducts}
        onChange={(next) => setForm((prev) => ({ ...prev, additionalProducts: next }))}
        onSearch={searchProducts}
        placeholder="Buscar producto adicional…"
        disabled={saving}
      />
      <SearchableMultiPicker
        label="Servicios adicionales"
        resource={{ singular: 'servicio adicional', plural: 'servicios adicionales' }}
        value={form.additionalServices}
        onChange={(next) => setForm((prev) => ({ ...prev, additionalServices: next }))}
        onSearch={searchServices}
        placeholder="Buscar servicio adicional…"
        disabled={saving}
      />
    </div>
  );

  const billingInner = (
    <div className="grid gap-4 sm:grid-cols-2">
      <Select
        id={`${fieldId}-paymentMethod`}
        label="Método de pago"
        value={form.paymentMethod}
        onChange={set('paymentMethod')}
      >
        <option value="">— Sin especificar —</option>
        {PAYMENT_METHOD_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
      <BillingCycleField
        cycles={billingCycles.cycles}
        value={form.billingCycleDay}
        onChange={(value) => setForm((current) => ({ ...current, billingCycleDay: value }))}
        loading={billingCycles.loading}
        catalogError={billingCycles.error}
        onRetry={billingCycles.retry}
        disabled={saving}
        allowUnassigned
        id="create-contract-billing-cycle"
      />
    </div>
  );

  const fiscalInner = (
    <div className="grid gap-4 sm:grid-cols-2">
      <Input
        id={`${fieldId}-fiscalName`}
        label="Nombre fiscal"
        value={form.fiscalName}
        onChange={set('fiscalName')}
        placeholder="Razón social o nombre"
      />
      <Input
        id={`${fieldId}-fiscalDocument`}
        label="Documento / NIT"
        value={form.fiscalDocument}
        onChange={set('fiscalDocument')}
        placeholder="900.123.456-7"
        readOnly={fiscalDocumentRestricted}
        {...(fiscalDocumentRestricted ? { helperText: DOCUMENT_RESTRICTED_CREATE_HELP } : {})}
      />
      <Input
        id={`${fieldId}-fiscalAddress`}
        label="Dirección fiscal"
        containerClassName="sm:col-span-2"
        value={form.fiscalAddress}
        onChange={set('fiscalAddress')}
        placeholder="Dirección de facturación"
      />
    </div>
  );

  const firstChargePreview = isPage ? (
    <FirstChargePreview
      plan={
        form.selectedPlan
          ? { ...form.selectedPlan, basePrice: monthlyPrice, currentPrice: null }
          : null
      }
      billingCycleDay={form.billingCycleDay ? Number(form.billingCycleDay) : null}
      {...(savedDraftId ? { contractInstallationFee: savedDraftInstallationFee } : {})}
    />
  ) : null;

  const submitDisabled =
    saving ||
    planResolving ||
    (!savedDraftId && (!segment || !form.planId || monthlyPrice == null));

  const formStatus = (
    <>
      {fiscalMissing && <FiscalDataIncompleteAlert missing={fiscalMissing} />}
      <FormStatus status={saveError ? 'error' : 'idle'} message={saveError ?? undefined} />
    </>
  );

  // ── Render en página (spec MOD05 UISP §3 E y §4) ──────────────────────────

  if (isPage) {
    const pageActions = (
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
          Cancelar
        </Button>
        <Button
          loading={saving}
          type="submit"
          form="create-contract-form"
          disabled={submitDisabled}
        >
          {!saving && <Plus className="h-4 w-4" aria-hidden />}
          Crear servicio en borrador
        </Button>
      </div>
    );
    const accordionItems = [
      {
        id: 'complementos',
        label: 'Complementos del plan',
        description: 'Productos y servicios adicionales',
        children: addonsInner,
      },
      ...(personType !== PersonType.NATURAL
        ? [
            {
              id: 'datos-fiscales',
              label: 'Datos fiscales (opcional)',
              description: 'Solo si el contrato se factura con otros datos',
              children: fiscalInner,
            },
          ]
        : []),
    ];
    return (
      <div className="space-y-4">
        <PageHeader
          title="Nuevo servicio contratado"
          subtitle={
            <>
              Se creará un contrato en estado <strong>Borrador</strong>
            </>
          }
          actions={pageActions}
        />
        <form onSubmit={handleSubmit} id="create-contract-form" className="space-y-4">
          {formStatus}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
            <div className="flex min-w-0 flex-col gap-4">
              <Panel title="Plan de conectividad">{planInner}</Panel>
              <Panel title="Identificación del servicio">{identInner}</Panel>
              <Panel title="Dirección de instalación">{addressInner}</Panel>
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              <Card density="compact">
                <CardContent>{servicePoint}</CardContent>
              </Card>
              <Panel title="Facturación">{billingInner}</Panel>
              {firstChargePreview}
            </div>
          </div>
          <SectionAccordion variant="card" keepMounted items={accordionItems} />
          <div className="flex justify-end">{pageActions}</div>
        </form>
      </div>
    );
  }

  // ── Render en panel ───────────────────────────────────────────────────────

  return (
    <Dialog open onOpenChange={(open) => (!open && !saving ? onClose() : undefined)}>
      <DialogContent size="lg" busy={saving}>
        <DialogHeader>
          <DialogTitle>Nuevo servicio contratado</DialogTitle>
          <DialogDescription>
            Se creará un contrato en estado <strong>Borrador</strong>
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          <form onSubmit={handleSubmit} id="create-contract-form" className="space-y-6">
            {formStatus}

            <div>
              <FormSectionTitle className="mb-3">Plan de conectividad</FormSectionTitle>
              {planInner}
            </div>

            <div>
              <FormSectionTitle className="mb-3">Identificación del servicio</FormSectionTitle>
              {identInner}
            </div>

            <div>
              <FormSectionTitle className="mb-3">Dirección de instalación</FormSectionTitle>
              {addressInner}
            </div>

            {servicePoint}

            <div>
              <FormSectionTitle className="mb-3">Complementos del plan</FormSectionTitle>
              {addonsInner}
            </div>

            <div>
              <FormSectionTitle className="mb-3">Facturación</FormSectionTitle>
              {billingInner}
            </div>

            {/* Persona natural: el nombre y el documento ya son los del suscriptor. */}
            {personType !== PersonType.NATURAL && (
              <div>
                <FormSectionTitle className="mb-3">Datos fiscales (opcional)</FormSectionTitle>
                {fiscalInner}
              </div>
            )}
          </form>
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button
            loading={saving}
            type="submit"
            form="create-contract-form"
            disabled={submitDisabled}
          >
            {!saving && <Plus className="h-4 w-4" aria-hidden />}
            Crear servicio en borrador
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Campos compartidos del punto de servicio para crear, convertir y editar. */
export function ServicePointFields({
  fieldIdPrefix = 'service-point',
  personType,
  serviceUsage,
  onServiceUsageChange,
  installationStratum,
  onInstallationStratumChange,
  hasStratumEvidence,
  pendingEvidenceFile,
  onPendingEvidenceFileChange,
  onRemoveEvidence,
  uploadErrorMessage,
  usageError,
  stratumError,
  disabled = false,
}: {
  /** Prefijo estable de ids para enfocar los campos desde el formulario que los usa. */
  fieldIdPrefix?: string;
  personType: PersonType;
  serviceUsage: ServiceUsage | '';
  onServiceUsageChange: (value: ServiceUsage | '') => void;
  installationStratum: string;
  onInstallationStratumChange: (value: string) => void;
  hasStratumEvidence: boolean;
  pendingEvidenceFile: File | null;
  onPendingEvidenceFileChange: (file: File | null) => void;
  onRemoveEvidence?: () => Promise<void>;
  uploadErrorMessage?: string | null;
  usageError?: string;
  stratumError?: string;
  disabled?: boolean;
}) {
  const [uploadError, setUploadError] = useState<string | null>(null);
  const requiresEvidence =
    serviceUsage === ServiceUsage.RESIDENTIAL && ['1', '2', '3'].includes(installationStratum);

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const fileError = stratumEvidenceFileError(file);
    if (fileError) {
      setUploadError(fileError);
      return;
    }

    setUploadError(null);
    onPendingEvidenceFileChange(file);
  }

  async function handleRemoveEvidence() {
    setUploadError(null);
    try {
      if (hasStratumEvidence && onRemoveEvidence) await onRemoveEvidence();
      onPendingEvidenceFileChange(null);
    } catch {
      setUploadError('No se pudo cargar el soporte. Intenta de nuevo.');
    }
  }

  return (
    <section className="space-y-4" aria-labelledby="service-point-title">
      <div>
        <FormSectionTitle id="service-point-title" className="mb-3">
          Punto de servicio
        </FormSectionTitle>
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          El uso del predio determina el tratamiento de IVA de este contrato. Si allí también
          funciona un negocio, selecciona No residencial mientras el contador no indique otra
          clasificación.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Select
            id={`${fieldIdPrefix}-usage`}
            label="Uso del servicio"
            helperText="Puedes dejarlo pendiente si aún no conoces el uso; será necesario al activar el contrato."
            value={serviceUsage}
            onChange={(event) => onServiceUsageChange(event.target.value as ServiceUsage | '')}
            disabled={disabled}
            {...(usageError ? { error: usageError } : {})}
            placeholder="Selecciona el uso"
          >
            <option value={ServiceUsage.RESIDENTIAL} disabled={personType === PersonType.JURIDICA}>
              Residencial
            </option>
            <option value={ServiceUsage.NON_RESIDENTIAL}>No residencial</option>
          </Select>
          {personType === PersonType.JURIDICA ? (
            <Alert variant="neutral" live="off">
              <AlertTitle>
                Las personas jurídicas no pueden registrar un servicio como residencial. Selecciona
                No residencial.
              </AlertTitle>
            </Alert>
          ) : null}
        </div>

        {serviceUsage === ServiceUsage.RESIDENTIAL ? (
          <Select
            id={`${fieldIdPrefix}-stratum`}
            label="Estrato del predio de instalación"
            value={installationStratum}
            onChange={(event) => onInstallationStratumChange(event.target.value)}
            disabled={disabled}
            {...(stratumError ? { error: stratumError } : {})}
            placeholder="Selecciona el estrato"
            options={[1, 2, 3, 4, 5, 6].map((stratum) => ({
              value: String(stratum),
              label: `Estrato ${stratum}`,
            }))}
          />
        ) : null}
      </div>

      {requiresEvidence ? (
        <div className="space-y-3">
          <FormField
            label={hasStratumEvidence ? 'Reemplazar soporte' : 'Soporte del estrato'}
            hint={`Adjunta un recibo de un servicio público o el certificado municipal de estratificación de la dirección de instalación. Formatos admitidos: ${STRATUM_EVIDENCE_FORMATS_LABEL}.`}
          >
            <input
              type="file"
              accept={STRATUM_EVIDENCE_ACCEPT}
              disabled={disabled}
              onChange={(event) => void handleFileChange(event)}
              className="w-full rounded-xl border border-line-control bg-white px-3 py-2 text-sm text-iwana-neutral-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:bg-dark-surface dark:text-iwana-neutral-300"
            />
          </FormField>
          {hasStratumEvidence || pendingEvidenceFile ? (
            <div className="flex flex-wrap items-center gap-3">
              {hasStratumEvidence ? (
                <p
                  role="status"
                  className="text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300"
                >
                  Soporte cargado
                </p>
              ) : null}
              <Button
                type="button"
                variant="link"
                size="sm"
                disabled={disabled}
                onClick={() => void handleRemoveEvidence()}
              >
                Quitar soporte
              </Button>
            </div>
          ) : pendingEvidenceFile ? null : (
            <Alert variant="warning" live="off">
              <AlertTitle>
                Sin soporte del estrato, a este servicio se le aplicará IVA del 19 %.
              </AlertTitle>
            </Alert>
          )}
          {uploadError || uploadErrorMessage ? (
            <Alert variant="error" live="assertive">
              <AlertTitle>No se guardó el soporte</AlertTitle>
              <AlertDescription>{uploadError ?? uploadErrorMessage ?? undefined}</AlertDescription>
            </Alert>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
