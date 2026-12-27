'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { Plus, RefreshCcw, Trash2 } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  FormStatus,
  Input,
  Panel,
  Select,
  SkeletonBlock,
  Textarea,
} from '@iwana/ui';
import {
  OPERATOR_CUSTOMER_SERVICE_CHANNEL_KINDS,
  UpdateOperatorContractProfileSchema,
  type OperatorContractProfile,
  type OperatorContractRequiredField,
  type OperatorCustomerServiceChannelKind,
  type UpdateOperatorContractProfileInput,
} from '@iwana/shared';
import { ApiError, organizationApi } from '@/lib/api-client';
import { SECTION_CHANGED_COPY, SETTINGS_SAVE_COPY } from './mod00-settings-labels';
import { rebaseForm, SectionChangedAlert, useSectionConflict } from './section-conflict';

/** Máximo de medios de atención (esquema compartido). */
export const MAX_CUSTOMER_SERVICE_CHANNELS = 10;

export const CUSTOMER_SERVICE_CHANNEL_KIND_LABELS: Record<
  OperatorCustomerServiceChannelKind,
  string
> = {
  PHONE: 'Teléfono',
  EMAIL: 'Correo',
  WEB: 'Sitio web',
  OFFICE: 'Oficina',
  OTHER: 'Otro',
};

export const OPERATOR_CONTRACT_FIELD_LABELS: Record<OperatorContractRequiredField, string> = {
  legalName: 'Razón social',
  nit: 'NIT',
  qualityAndCoverageUrl: 'Web de calidad y cobertura',
  customerServiceChannels: 'Medios de atención',
  reconnectionFee: 'Costo de reconexión',
  annualIncreaseCapPercent: 'Tope de incremento anual',
  equipmentIncidentReportChannel: 'Canal de reporte de hurto o daño de equipos',
};

const FIELD_ERROR_MESSAGES = {
  qualityAndCoverageUrl: 'Ingresa una dirección web válida que empiece por https://.',
  reconnectionFee: 'Ingresa un valor de 0 o más, con hasta dos decimales.',
  annualIncreaseCapPercent: 'Ingresa un porcentaje entre 0 y 100, con hasta dos decimales.',
  equipmentIncidentReportChannel: 'Escribe al menos 3 caracteres (máximo 500).',
  otherConditions: 'Máximo 10.000 caracteres.',
  channelValue: 'Escribe al menos 3 caracteres (máximo 255).',
  channelLabel: 'Máximo 80 caracteres.',
} as const;

const kindOptions = OPERATOR_CUSTOMER_SERVICE_CHANNEL_KINDS.map((kind) => ({
  value: kind,
  label: CUSTOMER_SERVICE_CHANNEL_KIND_LABELS[kind],
}));

interface ChannelFormValue {
  kind: OperatorCustomerServiceChannelKind;
  value: string;
  label: string;
}

interface ContractProfileFormValues {
  qualityAndCoverageUrl: string;
  customerServiceChannels: ChannelFormValue[];
  reconnectionFee: string;
  annualIncreaseCapPercent: string;
  equipmentIncidentReportChannel: string;
  otherConditions: string;
}

function toFormValues(profile: OperatorContractProfile): ContractProfileFormValues {
  return {
    qualityAndCoverageUrl: profile.qualityAndCoverageUrl ?? '',
    customerServiceChannels: profile.customerServiceChannels.map((channel) => ({
      kind: channel.kind,
      value: channel.value,
      label: channel.label ?? '',
    })),
    reconnectionFee: profile.reconnectionFee === null ? '' : String(profile.reconnectionFee),
    annualIncreaseCapPercent:
      profile.annualIncreaseCapPercent === null ? '' : String(profile.annualIncreaseCapPercent),
    equipmentIncidentReportChannel: profile.equipmentIncidentReportChannel ?? '',
    otherConditions: profile.otherConditions ?? '',
  };
}

function nullableText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function nullableNumber(value: string): number | null {
  const normalized = value.trim().replace(',', '.');
  if (!normalized) return null;
  const parsed = Number(normalized);
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

function toPayload(
  values: ContractProfileFormValues,
): Omit<UpdateOperatorContractProfileInput, 'expectedUpdatedAt'> {
  return {
    qualityAndCoverageUrl: nullableText(values.qualityAndCoverageUrl),
    customerServiceChannels: values.customerServiceChannels.map((channel) => ({
      kind: channel.kind,
      value: channel.value.trim(),
      label: nullableText(channel.label),
    })),
    reconnectionFee: nullableNumber(values.reconnectionFee),
    annualIncreaseCapPercent: nullableNumber(values.annualIncreaseCapPercent),
    equipmentIncidentReportChannel: nullableText(values.equipmentIncidentReportChannel),
    otherConditions: nullableText(values.otherConditions),
  };
}

type LoadState = 'loading' | 'ready' | 'error' | 'denied';

interface OperatorContractProfileSectionProps {
  /** Con `organization.sites.manage` (PUT). */
  canEdit: boolean;
  /** La pantalla ya avisa que todo es de solo lectura. */
  hideReadOnlyHint?: boolean;
  /** Avisa si hay cambios sin guardar; la guarda de salida es de la pantalla. */
  onDirtyChange?: (isDirty: boolean) => void;
}

export function OperatorContractProfileSection({
  canEdit,
  hideReadOnlyHint = false,
  onDirtyChange,
}: OperatorContractProfileSectionProps) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [profile, setProfile] = useState<OperatorContractProfile | null>(null);
  const [missingFields, setMissingFields] = useState<OperatorContractRequiredField[]>([]);
  const [serverError, setServerError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const {
    control,
    register,
    handleSubmit,
    reset,
    getValues,
    setError,
    clearErrors,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<ContractProfileFormValues>({
    defaultValues: {
      qualityAndCoverageUrl: '',
      customerServiceChannels: [],
      reconnectionFee: '',
      annualIncreaseCapPercent: '',
      equipmentIncidentReportChannel: '',
      otherConditions: '',
    },
  });

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);
  const { fields, append, remove } = useFieldArray({ control, name: 'customerServiceChannels' });

  const load = useCallback(async () => {
    setLoadState('loading');
    try {
      const response = await organizationApi.getContractProfile();
      setProfile(response.data);
      setMissingFields(response.meta?.missingFields ?? []);
      reset(toFormValues(response.data));
      setLoadState('ready');
    } catch (error) {
      setLoadState(error instanceof ApiError && error.status === 403 ? 'denied' : 'error');
    }
  }, [reset]);

  useEffect(() => {
    void load();
  }, [load]);

  const titleRef = useRef<HTMLHeadingElement>(null);
  const conflict = useSectionConflict();

  async function loadCurrentVersion() {
    if (!profile) return;
    const response = await organizationApi.getContractProfile();
    rebaseForm({ getValues, reset }, toFormValues(profile), toFormValues(response.data));
    setProfile(response.data);
    setMissingFields(response.meta?.missingFields ?? []);
    titleRef.current?.focus();
  }

  const saveReason = canEdit
    ? (conflict.blockedReason ?? (!isDirty && !isSubmitting ? SETTINGS_SAVE_COPY.noChanges : ''))
    : '';
  const saveHintId = useId();

  const onSubmit = async (values: ContractProfileFormValues) => {
    setServerError(null);
    setSuccess(null);
    clearErrors();

    const parsed = UpdateOperatorContractProfileSchema.safeParse({
      ...toPayload(values),
      expectedUpdatedAt: profile?.updatedAt ?? null,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const [root, index, leaf] = issue.path;
        if (root === 'customerServiceChannels' && typeof index === 'number') {
          if (leaf === 'value' || leaf === 'label') {
            setError(`customerServiceChannels.${index}.${leaf}`, {
              message:
                leaf === 'value'
                  ? FIELD_ERROR_MESSAGES.channelValue
                  : FIELD_ERROR_MESSAGES.channelLabel,
            });
          }
          continue;
        }
        if (typeof root === 'string' && root in FIELD_ERROR_MESSAGES) {
          setError(root as keyof ContractProfileFormValues, {
            message: FIELD_ERROR_MESSAGES[root as keyof typeof FIELD_ERROR_MESSAGES],
          });
        }
      }
      return;
    }

    try {
      const response = await organizationApi.updateContractProfile(parsed.data);
      setProfile(response.data);
      setMissingFields(response.meta?.missingFields ?? []);
      reset(toFormValues(response.data));
      setSuccess('Los datos del operador para contratos quedaron guardados.');
    } catch (error) {
      if (conflict.report(error)) return;
      setServerError(
        error instanceof ApiError && error.status === 403
          ? 'No tienes permiso para cambiar estos datos.'
          : 'No fue posible guardar los datos. Revisa la información e intenta de nuevo.',
      );
    }
  };

  const disabled = !canEdit || isSubmitting;

  return (
    <Panel
      titleRef={titleRef}
      title="Datos del operador para contratos"
      description="Información que se imprime en el contrato único de servicios. Sin los datos obligatorios no se puede generar el contrato."
      busy={loadState === 'loading'}
    >
      {loadState === 'loading' ? <SkeletonBlock className="h-64" /> : null}

      {loadState === 'denied' ? (
        <Alert variant="warning">
          <AlertTitle>Datos no disponibles</AlertTitle>
          <AlertDescription>
            No tienes permiso para consultar los datos del operador para contratos.
          </AlertDescription>
        </Alert>
      ) : null}

      {loadState === 'error' ? (
        <Alert
          variant="error"
          action={
            <Button type="button" variant="secondary" onClick={() => void load()}>
              <RefreshCcw aria-hidden={true} />
              Reintentar
            </Button>
          }
        >
          <AlertTitle>No se cargaron los datos del operador</AlertTitle>
          <AlertDescription>
            Ocurrió un problema al consultar la información. Intenta de nuevo.
          </AlertDescription>
        </Alert>
      ) : null}

      {loadState === 'ready' && profile ? (
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="min-w-0 space-y-6">
          {conflict.hasConflict ? (
            <SectionChangedAlert
              {...conflict.alert}
              title={SECTION_CHANGED_COPY.contractTitle}
              onReload={() => void conflict.reload(loadCurrentVersion)}
            />
          ) : null}

          {missingFields.length > 0 ? (
            <Alert variant="warning">
              <AlertTitle>Faltan datos obligatorios para generar contratos</AlertTitle>
              <AlertDescription>
                {`Completa: ${missingFields
                  .map((field) => OPERATOR_CONTRACT_FIELD_LABELS[field])
                  .join(', ')}.${
                  missingFields.includes('legalName') || missingFields.includes('nit')
                    ? ' La razón social y el NIT se editan en el perfil de la empresa.'
                    : ''
                }`}
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
            <Input
              id="contract-legal-name"
              label="Razón social"
              value={profile.legalName ?? ''}
              placeholder="Sin registrar"
              readOnly
              disabled
            />
            <Input
              id="contract-nit"
              label="NIT"
              value={profile.nit ?? ''}
              placeholder="Sin registrar"
              readOnly
              disabled
            />
            <div className="md:col-span-2">
              <Input
                id="contract-quality-url"
                label="Web de calidad y cobertura"
                type="url"
                placeholder="https://empresa.co/calidad"
                disabled={disabled}
                error={errors.qualityAndCoverageUrl?.message}
                {...register('qualityAndCoverageUrl')}
              />
            </div>
            <Input
              id="contract-reconnection-fee"
              label="Costo de reconexión (COP)"
              inputMode="decimal"
              disabled={disabled}
              error={errors.reconnectionFee?.message}
              {...register('reconnectionFee')}
            />
            <Input
              id="contract-annual-cap"
              label="Tope de incremento anual (%)"
              inputMode="decimal"
              disabled={disabled}
              error={errors.annualIncreaseCapPercent?.message}
              {...register('annualIncreaseCapPercent')}
            />
            <div className="md:col-span-2">
              <Input
                id="contract-equipment-channel"
                label="Canal de reporte de hurto o daño de equipos"
                placeholder="Línea de atención, correo u oficina"
                disabled={disabled}
                error={errors.equipmentIncidentReportChannel?.message}
                {...register('equipmentIncidentReportChannel')}
              />
            </div>
          </div>

          <fieldset className="min-w-0 space-y-3">
            <legend className="portal-eyebrow">Medios de atención</legend>
            {fields.length === 0 ? (
              <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                Aún no hay medios de atención registrados.
              </p>
            ) : null}
            <ul className="space-y-3">
              {fields.map((field, index) => (
                <li key={field.id}>
                  <Card variant="outline" density="compact">
                    <CardContent className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-[10rem_minmax(0,1fr)_minmax(0,12rem)_auto] md:items-start">
                      <Controller
                        control={control}
                        name={`customerServiceChannels.${index}.kind`}
                        render={({ field: kindField }) => (
                          <Select
                            id={`contract-channel-${index}-kind`}
                            label="Tipo"
                            options={kindOptions}
                            name={kindField.name}
                            value={kindField.value}
                            onChange={(event) => kindField.onChange(event.target.value)}
                            onBlur={kindField.onBlur}
                            ref={kindField.ref}
                            disabled={disabled}
                          />
                        )}
                      />
                      <Input
                        id={`contract-channel-${index}-value`}
                        label="Dato de contacto"
                        disabled={disabled}
                        error={errors.customerServiceChannels?.[index]?.value?.message}
                        {...register(`customerServiceChannels.${index}.value`)}
                      />
                      <Input
                        id={`contract-channel-${index}-label`}
                        label="Etiqueta (opcional)"
                        disabled={disabled}
                        error={errors.customerServiceChannels?.[index]?.label?.message}
                        {...register(`customerServiceChannels.${index}.label`)}
                      />
                      {canEdit ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="md:mt-6"
                          aria-label={`Quitar medio de atención ${index + 1}`}
                          disabled={isSubmitting}
                          onClick={() => remove(index)}
                        >
                          <Trash2 aria-hidden={true} />
                        </Button>
                      ) : null}
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
            {canEdit ? (
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={isSubmitting || fields.length >= MAX_CUSTOMER_SERVICE_CHANNELS}
                  onClick={() => append({ kind: 'PHONE', value: '', label: '' })}
                >
                  <Plus aria-hidden={true} />
                  Agregar medio de atención
                </Button>
                {fields.length >= MAX_CUSTOMER_SERVICE_CHANNELS ? (
                  <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    Puedes registrar hasta {MAX_CUSTOMER_SERVICE_CHANNELS} medios de atención.
                  </p>
                ) : null}
              </div>
            ) : null}
          </fieldset>

          <Textarea
            id="contract-other-conditions"
            label="Otras condiciones (opcional)"
            rows={4}
            maxLength={10_000}
            disabled={disabled}
            error={errors.otherConditions?.message}
            {...register('otherConditions')}
          />

          <FormStatus
            status={serverError ? 'error' : success ? 'success' : 'idle'}
            message={serverError ?? success ?? undefined}
          />

          {canEdit || !hideReadOnlyHint ? (
            <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p
                id={saveHintId}
                className="min-w-0 break-words text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
              >
                {canEdit
                  ? saveReason || 'Los cambios aplican a los contratos que se generen desde ahora.'
                  : 'Para cambiar estos datos necesitas acceso para gestionar sedes.'}
              </p>
              {canEdit ? (
                <Button
                  type="submit"
                  className="w-full shrink-0 sm:w-auto"
                  loading={isSubmitting}
                  disabled={isSubmitting || !isDirty || conflict.hasConflict}
                  aria-describedby={saveReason ? saveHintId : undefined}
                >
                  Guardar datos del operador
                </Button>
              ) : null}
            </div>
          ) : null}
        </form>
      ) : null}
    </Panel>
  );
}
