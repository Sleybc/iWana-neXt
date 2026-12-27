'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  BillingPolicyPreviewRequestSchema,
  BillingPolicyUpdateSchema,
  type BillingPolicy,
  type BillingPolicyPreview,
  type BillingPolicyPreviewRequest,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  ChangeSummary,
  Checkbox,
  EmptyState,
  FormActionBar,
  FormField,
  FormPage,
  Input,
  Panel,
  Select,
  SkeletonBlock,
  PageHeader,
} from '@iwana/ui';
import { CheckCircle2, CircleAlert, TriangleAlert } from 'lucide-react';
import { usePermissions } from '@/components/access-control/permissions-context';
import { ApiError, billingApi } from '@/lib/api-client';
import { AccessPermissionKey } from '@iwana/shared';
import {
  APPROVAL_OPTIONS,
  CUTOFF_MODE_OPTIONS,
  FIELD_LABELS,
  FIRST_PERIOD_OPTIONS,
  INCOMPATIBLE_CUTOFF_COPY,
  PERIOD_TIMING_OPTIONS,
  PRORATION_OPTIONS,
  billingSentences,
  changeEffect,
  changeItems,
  changedFields,
  fieldErrorCopy,
  type BillingPolicyDraft,
} from './billing-policy-copy';
import { LiveSentence } from './LiveSentence';
import { invalidateSettingsSource } from './settings-cache';
import { SettingsReadOnlyNotice } from './SettingsReadOnlyNotice';

const PAGE_SUBTITLE =
  'Define las reglas de emisión de facturas, plazos de vencimiento y cálculo de cortes para la cartera de tus clientes';
const HEADING_ID = 'billing-policy-title';
const ERROR_ID = 'billing-policy-error';

type NumericDraftField = 'generationLeadDays' | 'paymentTermDays' | 'graceDays' | 'generationHour';

function toDraft(policy: BillingPolicy): BillingPolicyDraft {
  return {
    periodTiming: policy.periodTiming,
    generationLeadDays: policy.generationLeadDays,
    prorationMethod: policy.prorationMethod,
    firstPeriodMode: policy.firstPeriodMode,
    cutoffMode: policy.cutoffMode,
    paymentTermDays: policy.paymentTermDays,
    graceDays: policy.graceDays,
    cutoffEnabled: policy.cutoffEnabled,
    minimumUnpaidForCutoff: String(policy.minimumUnpaidForCutoff),
    automaticGeneration: policy.automaticGeneration,
    approvalMode: policy.approvalMode,
    generationHour: policy.generationHour,
    autoApplyCredit: policy.autoApplyCredit,
    documentPrefix: policy.documentPrefix,
  };
}

function expectedVersion(policy: BillingPolicy): string | null {
  if (typeof policy.updatedAt === 'string') return policy.updatedAt;
  if (policy.updatedAt instanceof Date) return policy.updatedAt.toISOString();
  return null;
}

function isIncompatible(draft: BillingPolicyDraft): boolean {
  return draft.periodTiming === 'VENCIDO' && draft.cutoffMode === 'DIA_FIJO_CICLO';
}

function isPolicyConflict(error: unknown): boolean {
  return (
    error instanceof ApiError && (error.status === 409 || error.code === 'BILLING_POLICY_CHANGED')
  );
}

function CheckboxField({
  id,
  checked,
  disabled,
  onChange,
  label,
  description,
}: {
  id: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
}) {
  return (
    <Card variant="soft" density="compact">
      <CardContent>
        <Checkbox
          id={id}
          label={label}
          checked={checked}
          disabled={disabled}
          {...(description ? { 'aria-describedby': `${id}-description` } : {})}
          onChange={(event) => onChange(event.target.checked)}
        />
        {description ? (
          <p
            id={`${id}-description`}
            className="mt-1 text-xs leading-5 text-iwana-neutral-700 dark:text-iwana-neutral-400"
          >
            {description}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function NumberField({
  id,
  label,
  value,
  minimum,
  maximum,
  disabled,
  readOnly,
  onChange,
  unit,
  description,
}: {
  id: string;
  label: string;
  value: number | '';
  minimum: number;
  maximum: number;
  disabled?: boolean;
  readOnly: boolean;
  onChange: (value: number | '') => void;
  unit?: string;
  description?: string;
}) {
  return (
    <FormField label={label} {...(description ? { hint: description } : {})}>
      <Input
        id={id}
        type="number"
        min={minimum}
        max={maximum}
        step={1}
        value={value}
        disabled={disabled}
        readOnly={readOnly}
        onChange={(event) => onChange(event.target.value === '' ? '' : Number(event.target.value))}
        {...(unit ? { endAdornment: <UnitText>{unit}</UnitText> } : {})}
      />
    </FormField>
  );
}

function UnitText({ children }: { children: ReactNode }) {
  return (
    <span className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">{children}</span>
  );
}

function SelectField({
  id,
  label,
  value,
  disabled,
  onChange,
  children,
  description,
}: {
  id: string;
  label: string;
  value: string | number;
  disabled: boolean;
  onChange: (value: string) => void;
  children: ReactNode;
  description?: string | undefined;
}) {
  return (
    <FormField label={label} {...(description ? { hint: description } : {})}>
      <Select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </Select>
    </FormField>
  );
}

export function BillingPolicySettingsClient() {
  const { hasPermission } = usePermissions();
  const canEdit = hasPermission(AccessPermissionKey.BILLING_POLICY_MANAGE);
  const [draft, setDraft] = useState<BillingPolicyDraft | null>(null);
  const [baseline, setBaseline] = useState<BillingPolicyDraft | null>(null);
  const [expectedUpdatedAt, setExpectedUpdatedAt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [emptyPolicy, setEmptyPolicy] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [hasConflict, setHasConflict] = useState(false);
  const [isReloading, setIsReloading] = useState(false);
  const [reloadError, setReloadError] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const conflictRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<BillingPolicyPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const [previewRetry, setPreviewRetry] = useState(0);

  /** Con `previousBase`, encima de la política quedan solo los campos cambiados respecto de ella. */
  const applyPolicy = useCallback(
    (policy: BillingPolicy, previousBase?: BillingPolicyDraft | null) => {
      const nextDraft = toDraft(policy);
      // Sobre el borrador vigente: incluye lo escrito mientras se cargaba.
      setDraft((current) =>
        current && previousBase
          ? {
              ...nextDraft,
              ...Object.fromEntries(
                changedFields(current, previousBase).map((field) => [field, current[field]]),
              ),
            }
          : nextDraft,
      );
      setBaseline(nextDraft);
      setExpectedUpdatedAt(expectedVersion(policy));
      setEmptyPolicy(false);
      setLoadError(false);
    },
    [],
  );

  const loadPolicy = useCallback(async () => {
    setIsLoading(true);
    setLoadError(false);
    try {
      const policy = await billingApi.getPolicy();
      if (!policy) {
        setEmptyPolicy(true);
        setDraft(null);
        setBaseline(null);
        setExpectedUpdatedAt(null);
        return;
      }
      applyPolicy(policy);
    } catch {
      setLoadError(true);
    } finally {
      setIsLoading(false);
    }
  }, [applyPolicy]);

  useEffect(() => {
    void loadPolicy();
  }, [loadPolicy]);

  const incompatible = draft ? isIncompatible(draft) : false;
  const previewPeriodTiming = draft?.periodTiming;
  const previewGenerationLeadDays = draft?.generationLeadDays;
  const previewCutoffMode = draft?.cutoffMode;
  const previewPaymentTermDays = draft?.paymentTermDays;
  const previewGraceDays = draft?.graceDays;
  const previewCutoffEnabled = draft?.cutoffEnabled;
  const previewInput = useMemo<BillingPolicyPreviewRequest | null>(() => {
    if (
      previewPeriodTiming === undefined ||
      incompatible ||
      previewGenerationLeadDays === undefined ||
      previewGenerationLeadDays === '' ||
      previewCutoffMode === undefined ||
      previewPaymentTermDays === undefined ||
      previewPaymentTermDays === '' ||
      previewGraceDays === undefined ||
      previewGraceDays === '' ||
      previewCutoffEnabled === undefined
    ) {
      return null;
    }
    const result = BillingPolicyPreviewRequestSchema.safeParse({
      policy: {
        periodTiming: previewPeriodTiming,
        generationLeadDays: previewGenerationLeadDays,
        cutoffMode: previewCutoffMode,
        paymentTermDays: previewPaymentTermDays,
        graceDays: previewGraceDays,
        cutoffEnabled: previewCutoffEnabled,
      },
    });
    return result.success ? result.data : null;
  }, [
    previewPeriodTiming,
    previewGenerationLeadDays,
    previewCutoffMode,
    previewPaymentTermDays,
    previewGraceDays,
    previewCutoffEnabled,
    incompatible,
  ]);

  useEffect(() => {
    if (!previewInput) {
      setPreview(null);
      setPreviewLoading(false);
      setPreviewError(false);
      return;
    }

    let isCurrent = true;
    setPreview(null);
    setPreviewLoading(true);
    setPreviewError(false);
    const timeoutId = window.setTimeout(() => {
      void billingApi
        .preview(previewInput)
        .then((result) => {
          if (isCurrent) setPreview(result);
        })
        .catch(() => {
          if (isCurrent) setPreviewError(true);
        })
        .finally(() => {
          if (isCurrent) setPreviewLoading(false);
        });
    }, 250);

    return () => {
      isCurrent = false;
      window.clearTimeout(timeoutId);
    };
  }, [previewInput, previewRetry]);

  function updateDraft<K extends keyof BillingPolicyDraft>(key: K, value: BillingPolicyDraft[K]) {
    setDraft((current) => (current ? { ...current, [key]: value } : current));
    setSaveError(false);
    setSaveSuccess(false);
  }

  function updateNumber(key: NumericDraftField, value: number | '') {
    updateDraft(key, value);
  }

  const fields = draft && baseline ? changedFields(draft, baseline) : [];
  const changed = fields.length > 0;
  const updatePayload = useMemo(() => {
    if (!draft || !expectedUpdatedAt) return null;
    return BillingPolicyUpdateSchema.safeParse({ ...draft, expectedUpdatedAt });
  }, [draft, expectedUpdatedAt]);
  const validationError = incompatible
    ? INCOMPATIBLE_CUTOFF_COPY
    : changed && updatePayload && !updatePayload.success
      ? fieldErrorCopy(updatePayload.error.issues[0]?.path[0])
      : undefined;
  // Texto: motivo visible en el pie. `true`: el motivo es el error del resumen.
  const blocked: boolean | string = hasConflict
    ? 'Carga la versión actual antes de guardar.'
    : !expectedUpdatedAt
      ? 'No se puede guardar sin la versión vigente de la política.'
      : validationError
        ? true
        : !changed && !isSaving
          ? 'No hay cambios por guardar.'
          : false;

  useEffect(() => {
    if (hasConflict) conflictRef.current?.focus();
  }, [hasConflict]);

  async function loadCurrentVersion() {
    setIsReloading(true);
    setReloadError(false);
    try {
      const latest = await billingApi.getPolicy();
      if (!latest) {
        setReloadError(true);
        return;
      }
      applyPolicy(latest, baseline);
      setHasConflict(false);
      headingRef.current?.focus();
    } catch {
      setReloadError(true);
    } finally {
      setIsReloading(false);
    }
  }

  function discardChanges() {
    setDraft(baseline);
    setSaveError(false);
    saveRef.current?.focus();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || blocked || !updatePayload?.success) return;

    setIsSaving(true);
    setSaveError(false);
    setSaveSuccess(false);
    try {
      const updated = await billingApi.updatePolicy(updatePayload.data);
      invalidateSettingsSource('billingPolicy');
      applyPolicy(updated);
      setSaveSuccess(true);
    } catch (error) {
      if (isPolicyConflict(error)) {
        setReloadError(false);
        setHasConflict(true);
      } else {
        setSaveError(true);
      }
    } finally {
      setIsSaving(false);
    }
  }

  const sentences = draft && baseline ? billingSentences(draft, baseline) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Política de facturación"
        description={PAGE_SUBTITLE}
        headingId={HEADING_ID}
        headingRef={headingRef}
      />

      {isLoading ? (
        <div className="grid gap-4" aria-busy="true">
          <div className="space-y-4">
            <SkeletonBlock className="h-64" />
            <SkeletonBlock className="h-72" />
          </div>
          <SkeletonBlock className="h-96" />
        </div>
      ) : loadError ? (
        <Alert
          variant="error"
          icon={<CircleAlert />}
          action={
            <Button type="button" variant="secondary" size="sm" onClick={() => void loadPolicy()}>
              Reintentar
            </Button>
          }
        >
          <AlertTitle>No pudimos cargar la política de facturación</AlertTitle>
          <AlertDescription>Intenta nuevamente en unos segundos.</AlertDescription>
        </Alert>
      ) : emptyPolicy || !draft || !baseline || !sentences ? (
        <Panel title="Política de facturación">
          <EmptyState
            variant="block"
            title="No hay una política disponible"
            message="La empresa todavía no tiene una política de facturación para consultar."
          />
        </Panel>
      ) : (
        <FormPage
          labelledBy={HEADING_ID}
          dirty={changed}
          busy={isSaving}
          onSubmit={handleSubmit}
          actions={
            canEdit ? (
              <FormActionBar
                pinned={changed}
                blocked={blocked}
                message={
                  changed
                    ? `${fields.length} ${fields.length === 1 ? 'cambio' : 'cambios'} sin guardar`
                    : ''
                }
                summary={
                  <ChangeSummary
                    items={changeItems(draft, baseline)}
                    effect={changeEffect(fields)}
                    error={validationError}
                    errorId={ERROR_ID}
                  />
                }
                secondary={
                  changed ? (
                    <Button type="button" variant="secondary" onClick={discardChanges}>
                      Descartar cambios
                    </Button>
                  ) : null
                }
                primary={
                  <Button
                    ref={saveRef}
                    type="submit"
                    variant="primary"
                    loading={isSaving}
                    {...(validationError ? { 'aria-describedby': ERROR_ID } : {})}
                  >
                    {isSaving ? 'Guardando…' : 'Guardar cambios'}
                  </Button>
                }
              />
            ) : null
          }
        >
          {hasConflict ? (
            <Alert
              ref={conflictRef}
              tabIndex={-1}
              variant="warning"
              live="assertive"
              icon={<TriangleAlert />}
              action={
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={isReloading}
                  onClick={() => void loadCurrentVersion()}
                >
                  Cargar la versión actual
                </Button>
              }
            >
              <AlertTitle>Otra persona cambió esta política mientras la editabas</AlertTitle>
              <AlertDescription>
                No guardamos nada. Al cargar la versión actual conservamos lo que cambiaste, para
                que lo revises antes de guardar.
                {reloadError ? ' No pudimos cargar la versión actual. Intenta de nuevo.' : ''}
              </AlertDescription>
            </Alert>
          ) : null}
          {saveError ? (
            <Alert variant="error" icon={<CircleAlert />}>
              <AlertTitle>No se pudo guardar la política de facturación</AlertTitle>
              <AlertDescription>
                Lo que escribiste sigue aquí. Revisa la conexión e intenta de nuevo.
              </AlertDescription>
            </Alert>
          ) : null}
          <div role="status" className="empty:sr-only">
            {saveSuccess ? (
              <Alert variant="success" live="off" icon={<CheckCircle2 />}>
                <AlertTitle>Cambios guardados</AlertTitle>
                <AlertDescription>La política de facturación se actualizó.</AlertDescription>
              </Alert>
            ) : null}
          </div>
          {canEdit ? null : <SettingsReadOnlyNotice />}
          {!expectedUpdatedAt ? (
            <Alert variant="warning" icon={<TriangleAlert />}>
              <AlertTitle>No se puede guardar la política</AlertTitle>
              <AlertDescription>
                La respuesta no incluyó una versión vigente para proteger cambios simultáneos.
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="grid items-start gap-4">
            <div className="space-y-4">
              <Panel title="Periodo y momento de cobro">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="md:col-span-2">
                    <LiveSentence parts={sentences.period} />
                  </div>
                  <SelectField
                    id="billing-period-timing"
                    label={FIELD_LABELS.periodTiming}
                    value={draft.periodTiming}
                    disabled={!canEdit}
                    onChange={(value) =>
                      updateDraft('periodTiming', value as BillingPolicyDraft['periodTiming'])
                    }
                  >
                    <option value="ANTICIPADO">{PERIOD_TIMING_OPTIONS.ANTICIPADO}</option>
                    <option value="VENCIDO">{PERIOD_TIMING_OPTIONS.VENCIDO}</option>
                  </SelectField>
                  <NumberField
                    id="billing-generation-lead-days"
                    label={FIELD_LABELS.generationLeadDays}
                    value={draft.generationLeadDays}
                    minimum={0}
                    maximum={15}
                    unit="días"
                    description="De 0 a 15 días."
                    readOnly={!canEdit}
                    onChange={(value) => updateNumber('generationLeadDays', value)}
                  />
                  <SelectField
                    id="billing-proration-method"
                    label={FIELD_LABELS.prorationMethod}
                    value={draft.prorationMethod}
                    disabled={!canEdit}
                    onChange={(value) =>
                      updateDraft('prorationMethod', value as BillingPolicyDraft['prorationMethod'])
                    }
                  >
                    <option value="DIAS_REALES">{PRORATION_OPTIONS.DIAS_REALES}</option>
                    <option value="MES_30">{PRORATION_OPTIONS.MES_30}</option>
                  </SelectField>
                  <SelectField
                    id="billing-first-period-mode"
                    label={FIELD_LABELS.firstPeriodMode}
                    value={draft.firstPeriodMode}
                    disabled={!canEdit}
                    onChange={(value) =>
                      updateDraft('firstPeriodMode', value as BillingPolicyDraft['firstPeriodMode'])
                    }
                  >
                    <option value="SEPARADO">{FIRST_PERIOD_OPTIONS.SEPARADO}</option>
                    <option value="JUNTO_AL_SIGUIENTE">
                      {FIRST_PERIOD_OPTIONS.JUNTO_AL_SIGUIENTE}
                    </option>
                  </SelectField>
                </div>
              </Panel>

              <Panel title="Vencimiento y corte">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="md:col-span-2">
                    <LiveSentence parts={sentences.due} />
                  </div>
                  <SelectField
                    id="billing-cutoff-mode"
                    label={FIELD_LABELS.cutoffMode}
                    value={draft.cutoffMode}
                    disabled={!canEdit}
                    description={incompatible ? INCOMPATIBLE_CUTOFF_COPY : undefined}
                    onChange={(value) =>
                      updateDraft('cutoffMode', value as BillingPolicyDraft['cutoffMode'])
                    }
                  >
                    <option value="DIA_FIJO_CICLO" disabled={draft.periodTiming === 'VENCIDO'}>
                      {CUTOFF_MODE_OPTIONS.DIA_FIJO_CICLO}
                    </option>
                    <option value="VENCIMIENTO_MAS_GRACIA">
                      {CUTOFF_MODE_OPTIONS.VENCIMIENTO_MAS_GRACIA}
                    </option>
                  </SelectField>
                  <NumberField
                    id="billing-payment-term-days"
                    label={FIELD_LABELS.paymentTermDays}
                    value={draft.paymentTermDays}
                    minimum={0}
                    maximum={60}
                    unit="días"
                    disabled={draft.cutoffMode === 'DIA_FIJO_CICLO'}
                    readOnly={!canEdit}
                    description={
                      draft.cutoffMode === 'DIA_FIJO_CICLO'
                        ? 'De 0 a 60 días. En el modo de día fijo, el pago vence el día anterior al corte y el plazo solo cuenta para facturas generadas tarde.'
                        : 'De 0 a 60 días.'
                    }
                    onChange={(value) => updateNumber('paymentTermDays', value)}
                  />
                  <NumberField
                    id="billing-grace-days"
                    label={FIELD_LABELS.graceDays}
                    value={draft.graceDays}
                    minimum={0}
                    maximum={30}
                    unit="días"
                    description="De 0 a 30 días."
                    readOnly={!canEdit}
                    onChange={(value) => updateNumber('graceDays', value)}
                  />
                  <FormField label={FIELD_LABELS.minimumUnpaidForCutoff} hint="Todavía no se usa.">
                    <Input
                      id="billing-minimum-unpaid"
                      type="number"
                      min="0"
                      max="999999999999.99"
                      step="0.01"
                      inputMode="decimal"
                      value={draft.minimumUnpaidForCutoff}
                      readOnly={!canEdit}
                      onChange={(event) =>
                        updateDraft('minimumUnpaidForCutoff', event.target.value)
                      }
                      startIcon={
                        <span
                          aria-hidden="true"
                          className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400"
                        >
                          $
                        </span>
                      }
                      endAdornment={<UnitText>COP</UnitText>}
                    />
                  </FormField>
                  <div className="md:col-span-2">
                    <CheckboxField
                      id="billing-cutoff-enabled"
                      checked={draft.cutoffEnabled}
                      disabled={!canEdit}
                      onChange={(checked) => updateDraft('cutoffEnabled', checked)}
                      label={FIELD_LABELS.cutoffEnabled}
                      description="Guarda en cada factura una fecha de corte informativa. La agenda de corte sigue el día del ciclo de cada contrato y no suspende el servicio."
                    />
                  </div>
                </div>
              </Panel>

              <Panel title="Automatización y emisión">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="md:col-span-2">
                    <LiveSentence parts={sentences.issue} />
                  </div>
                  <div className="md:col-span-2">
                    <CheckboxField
                      id="billing-automatic-generation"
                      checked={draft.automaticGeneration}
                      disabled={!canEdit}
                      onChange={(checked) => updateDraft('automaticGeneration', checked)}
                      label={FIELD_LABELS.automaticGeneration}
                      description="Cuando está activa, el proceso diario prepara las facturas según esta política."
                    />
                  </div>
                  {/* Su opción más larga no cabe en media columna bajo 768 px. */}
                  <div className="md:col-span-2 @3xl/settings:col-span-1">
                    <SelectField
                      id="billing-approval-mode"
                      label={FIELD_LABELS.approvalMode}
                      value={draft.approvalMode}
                      disabled={!canEdit}
                      onChange={(value) =>
                        updateDraft('approvalMode', value as BillingPolicyDraft['approvalMode'])
                      }
                    >
                      <option value="BORRADOR">{APPROVAL_OPTIONS.BORRADOR}</option>
                      <option value="AUTOMATICA">{APPROVAL_OPTIONS.AUTOMATICA}</option>
                    </SelectField>
                  </div>
                  <SelectField
                    id="billing-generation-hour"
                    label={FIELD_LABELS.generationHour}
                    value={draft.generationHour}
                    disabled={!canEdit}
                    description="Hora local de Colombia."
                    onChange={(value) =>
                      updateNumber('generationHour', value === '' ? '' : Number(value))
                    }
                  >
                    {Array.from({ length: 24 }, (_, hour) => (
                      <option key={hour} value={hour}>
                        {String(hour).padStart(2, '0')}:00
                      </option>
                    ))}
                  </SelectField>
                  <div className="md:col-span-2">
                    <CheckboxField
                      id="billing-auto-apply-credit"
                      checked={draft.autoApplyCredit}
                      disabled={!canEdit}
                      onChange={(checked) => updateDraft('autoApplyCredit', checked)}
                      label={FIELD_LABELS.autoApplyCredit}
                      description="Aplica el saldo a favor del cliente a las nuevas facturas al emitirlas."
                    />
                  </div>
                  <FormField label={FIELD_LABELS.documentPrefix} hint="De 1 a 10 caracteres.">
                    <Input
                      id="billing-document-prefix"
                      type="text"
                      minLength={1}
                      maxLength={10}
                      value={draft.documentPrefix}
                      readOnly={!canEdit}
                      onChange={(event) => updateDraft('documentPrefix', event.target.value)}
                    />
                  </FormField>
                </div>
              </Panel>
            </div>

            <aside className="min-w-0">
              <Panel
                title="Vista previa de fechas"
                description="Fechas calculadas según la zona horaria configurada para esta empresa."
              >
                {incompatible ? (
                  <EmptyState
                    variant="block"
                    title="Ajusta el modo de corte"
                    message="La vista previa estará disponible cuando selecciones un modo de corte compatible."
                  />
                ) : previewLoading ? (
                  <div className="space-y-3" aria-busy="true" aria-label="Calculando vista previa">
                    <p role="status" aria-live="polite" className="sr-only">
                      Calculando vista previa
                    </p>
                    <SkeletonBlock className="h-28" />
                    <SkeletonBlock className="h-28" />
                  </div>
                ) : previewError ? (
                  <Alert
                    variant="error"
                    icon={<CircleAlert />}
                    action={
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setPreviewRetry((value) => value + 1)}
                      >
                        Reintentar
                      </Button>
                    }
                  >
                    <AlertTitle>No pudimos calcular la vista previa</AlertTitle>
                    <AlertDescription>Intenta nuevamente.</AlertDescription>
                  </Alert>
                ) : preview?.cycles.length ? (
                  <div className="space-y-3">
                    <p role="status" aria-live="polite" className="sr-only">
                      Vista previa actualizada para {preview.cycles.length}{' '}
                      {preview.cycles.length === 1 ? 'ciclo' : 'ciclos'}.
                    </p>
                    {preview.cycles.map((cycle) => (
                      <Card
                        key={`${cycle.cycleDay}-${cycle.cutoffDay}`}
                        variant="soft"
                        density="compact"
                        role="region"
                        aria-label={`Ciclo día ${cycle.cycleDay}`}
                      >
                        <CardContent>
                          <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                            Ciclo día {cycle.cycleDay} · corte día {cycle.cutoffDay}
                          </h3>
                          <ol className="mt-3 space-y-3">
                            {cycle.items.map((item, index) => (
                              <li
                                key={`${item.periodStart}-${item.periodEnd}-${index}`}
                                className="border-t border-line pt-3 first:border-0 first:pt-0"
                              >
                                <p className="portal-eyebrow-muted">Periodo {index + 1}</p>
                                <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
                                  <dt className="text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                    Cobertura
                                  </dt>
                                  <dd className="text-right font-medium text-iwana-primary dark:text-white/90">
                                    {item.periodStart} a {item.periodEnd}
                                  </dd>
                                  <dt className="text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                    Generación
                                  </dt>
                                  <dd className="text-right font-medium text-iwana-primary dark:text-white/90">
                                    {item.generationDate}
                                  </dd>
                                  <dt className="text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                    Vencimiento
                                  </dt>
                                  <dd className="text-right font-medium text-iwana-primary dark:text-white/90">
                                    {item.dueDate}
                                  </dd>
                                  <dt className="text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                    Corte programado
                                  </dt>
                                  <dd className="text-right font-medium text-iwana-primary dark:text-white/90">
                                    {item.cutoffDate ?? 'No programado'}
                                  </dd>
                                </dl>
                              </li>
                            ))}
                          </ol>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                ) : preview ? (
                  <EmptyState
                    variant="block"
                    title="No hay ciclos activos para previsualizar"
                    message="Cuando la empresa tenga ciclos de facturación activos, sus próximas fechas aparecerán aquí."
                  />
                ) : (
                  <EmptyState
                    variant="block"
                    title="Vista previa no disponible"
                    message="La vista previa se calculará con los valores actuales de la política."
                  />
                )}
              </Panel>
            </aside>
          </div>
        </FormPage>
      )}
    </div>
  );
}
