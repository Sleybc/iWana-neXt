'use client';

import Link from 'next/link';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  isPqrSaturdayBusinessDay,
  isValidPqrOperatorCode,
  tenantTimeZoneOptions,
  TENANT_SETTINGS_SECTION_FIELDS,
  type TenantSettingsExpected,
} from '@iwana/shared';
import {
  Alert,
  AlertTitle,
  Button,
  Card,
  CardContent,
  FormField,
  FormStatus,
  Input,
  Panel,
  Select,
} from '@iwana/ui';
import { TriangleAlert } from 'lucide-react';
import {
  tenantSelfApi,
  type OrganizationCompanyBusinessHoursDay,
  type TenantSelfSettings,
} from '@/lib/api-client';
import {
  ORGANIZATION_SETTINGS_COPY,
  SECTION_CHANGED_COPY,
  SETTINGS_SAVE_COPY,
} from './mod00-settings-labels';
import { rebaseForm, SectionChangedAlert, useSectionConflict } from './section-conflict';

/** El IO del CUN no se puede borrar una vez configurado: vacío solo mientras no exista. */
function buildOperationalSettingsSchema(hasOperatorCode: boolean) {
  return z.object({
    timezone: z.string().min(1, 'Selecciona una zona horaria.'),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/, 'Usa un código de moneda de 3 letras, por ejemplo COP.'),
    language: z.string().min(2, 'Selecciona un idioma.'),
    country: z.string().regex(/^[A-Z]{2}$/, 'Usa un código de país de 2 letras, por ejemplo CO.'),
    pqrOperatorCode: z
      .string()
      .trim()
      .refine(
        (value) => (!hasOperatorCode && value === '') || isValidPqrOperatorCode(value),
        ORGANIZATION_SETTINGS_COPY.operationalPqrOperatorCodeError,
      ),
  });
}

type OperationalSettingsFormValues = z.infer<ReturnType<typeof buildOperationalSettingsSchema>>;

function toFormValues(settings: TenantSelfSettings): OperationalSettingsFormValues {
  return {
    timezone: settings.timezone,
    currency: settings.currency,
    language: settings.language,
    country: settings.country,
    pqrOperatorCode: settings.pqrOperatorCode ?? '',
  };
}

/** Solo las claves que se envían; `features` no se compara. */
function toExpected(settings: TenantSelfSettings, sent: object): TenantSettingsExpected {
  return Object.fromEntries(
    TENANT_SETTINGS_SECTION_FIELDS.filter((field) => field in sent).map((field) => [
      field,
      settings[field] ?? null,
    ]),
  );
}

interface OperationalSettingsFormProps {
  settings: TenantSelfSettings;
  canEdit: boolean;
  /** La pantalla ya avisa que todo es de solo lectura. */
  hideReadOnlyHint?: boolean;
  onUpdated: (updated: TenantSelfSettings) => void;
  /** Horario de atención de la empresa; sin él (sin permiso o con error) se muestra solo la regla. */
  companyHours?: ReadonlyArray<OrganizationCompanyBusinessHoursDay> | null;
  /** Avisa si hay cambios sin guardar; la guarda de salida es de la pantalla. */
  onDirtyChange?: (isDirty: boolean) => void;
}

const CURRENCY_OPTIONS = [
  { value: 'COP', label: 'COP — Peso colombiano' },
  { value: 'USD', label: 'USD — Dólar estadounidense' },
  { value: 'MXN', label: 'MXN — Peso mexicano' },
  { value: 'PEN', label: 'PEN — Sol peruano' },
  { value: 'EUR', label: 'EUR — Euro' },
];

const LANGUAGE_OPTIONS = [
  { value: 'es-CO', label: 'Español — Colombia' },
  { value: 'es-MX', label: 'Español — México' },
  { value: 'es-PE', label: 'Español — Perú' },
  { value: 'en-US', label: 'Inglés — Estados Unidos' },
];

const COUNTRY_OPTIONS = [
  { value: 'CO', label: 'Colombia' },
  { value: 'EC', label: 'Ecuador' },
  { value: 'MX', label: 'México' },
  { value: 'PE', label: 'Perú' },
  { value: 'US', label: 'Estados Unidos' },
];

const SUBSECTION_LABEL = 'portal-eyebrow';
const READONLY_FIELD_LABEL = 'portal-eyebrow-muted';

// Resuelve la etiqueta legible dado un valor; si no hay match, devuelve el valor crudo
function labelFor(options: { value: string; label: string }[], value: string): string {
  return options.find((o) => o.value === value)?.label ?? value;
}

export function OperationalSettingsForm({
  settings,
  canEdit,
  hideReadOnlyHint = false,
  onUpdated,
  companyHours = null,
  onDirtyChange,
}: OperationalSettingsFormProps) {
  const [serverError, setServerError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const hasOperatorCode = settings.pqrOperatorCode !== null;
  const timeZoneOptions = useMemo(
    () => tenantTimeZoneOptions(settings.timezone),
    [settings.timezone],
  );
  const schema = useMemo(() => buildOperationalSettingsSchema(hasOperatorCode), [hasOperatorCode]);
  // Lo cargado: es la precondición del guardado y la base de «Cargar la versión actual».
  const loadedRef = useRef(settings);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const conflict = useSectionConflict();
  const clearConflict = conflict.clear;
  const {
    control,
    register,
    handleSubmit,
    reset,
    getValues,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<OperationalSettingsFormValues>({
    resolver: zodResolver(schema),
    defaultValues: toFormValues(settings),
  });

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    // Lo guardado o recargado aquí ya es la base; solo una lectura ajena rehace el formulario.
    if (settings === loadedRef.current) return;
    loadedRef.current = settings;
    reset(toFormValues(settings));
    clearConflict();
  }, [clearConflict, reset, settings]);

  async function loadCurrentVersion() {
    const latest = await tenantSelfApi.getSettings();
    rebaseForm({ getValues, reset }, toFormValues(loadedRef.current), toFormValues(latest));
    loadedRef.current = latest;
    onUpdated(latest);
    titleRef.current?.focus();
  }

  // Spec MOD10 2026-11-29 §3.1.5: sin IO, cada PQR nueva queda sin CUN y se impide entregarlo al radicar (§3.1.7).
  const pqrOperatorCodeWarning = hasOperatorCode ? null : (
    <Alert variant="warning" density="compact" live="off" icon={<TriangleAlert />}>
      <AlertTitle>{ORGANIZATION_SETTINGS_COPY.operationalPqrOperatorCodeMissingWarning}</AlertTitle>
    </Alert>
  );

  // Spec MOD10 2026-11-29 §3.7: el sábado cuenta si el horario de atención lo tiene abierto.
  const pqrBusinessDays = companyHours ? (
    <Card variant="soft" density="compact">
      <CardContent className="space-y-1">
        <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
          {isPqrSaturdayBusinessDay(companyHours)
            ? ORGANIZATION_SETTINGS_COPY.operationalPqrBusinessDaysWithSaturday
            : ORGANIZATION_SETTINGS_COPY.operationalPqrBusinessDaysWithoutSaturday}
        </p>
        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {ORGANIZATION_SETTINGS_COPY.operationalPqrBusinessDaysHelp}
        </p>
        <Button asChild variant="link">
          <Link href="/dashboard/settings/calendar">
            {ORGANIZATION_SETTINGS_COPY.operationalPqrBusinessDaysAction}
          </Link>
        </Button>
      </CardContent>
    </Card>
  ) : (
    <Card variant="soft" density="compact">
      <CardContent>
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {ORGANIZATION_SETTINGS_COPY.operationalPqrBusinessDaysUnknown}
        </p>
      </CardContent>
    </Card>
  );

  const saveReason = canEdit
    ? (conflict.blockedReason ?? (!isDirty && !isSubmitting ? SETTINGS_SAVE_COPY.noChanges : ''))
    : '';
  const saveHintId = useId();

  const onSubmit = async ({ pqrOperatorCode, ...values }: OperationalSettingsFormValues) => {
    setServerError(null);
    setSuccess(null);

    try {
      // Solo se envía si cambió: cada guardado del IO recompone los CUN pendientes.
      const loaded = loadedRef.current;
      const sent =
        pqrOperatorCode !== '' && pqrOperatorCode !== loaded.pqrOperatorCode
          ? { ...values, pqrOperatorCode }
          : values;
      const updated = await tenantSelfApi.updateSettings({
        ...sent,
        expected: toExpected(loaded, sent),
      });
      loadedRef.current = updated;
      reset(toFormValues(updated));
      onUpdated(updated);
      setSuccess(ORGANIZATION_SETTINGS_COPY.operationalSaveSuccess);
    } catch (error) {
      if (!conflict.report(error)) {
        setServerError(ORGANIZATION_SETTINGS_COPY.operationalSaveError);
      }
    }
  };

  return (
    <Panel
      titleRef={titleRef}
      title={ORGANIZATION_SETTINGS_COPY.operationalTitle}
      description={ORGANIZATION_SETTINGS_COPY.operationalDescription}
    >
      <div className="space-y-5">
        {/* Vista consulta: info-pills en lugar de selects deshabilitados */}
        {!canEdit ? (
          <div className="space-y-5">
            {/* Grupo Ubicación */}
            <p className={`mb-3 ${SUBSECTION_LABEL}`}>
              {ORGANIZATION_SETTINGS_COPY.operationalLocationSection}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Card variant="soft" density="compact">
                <CardContent>
                  <span className={`block ${READONLY_FIELD_LABEL}`}>
                    {ORGANIZATION_SETTINGS_COPY.operationalTimezoneLabel}
                  </span>
                  <span className="mt-0.5 block text-sm font-medium text-iwana-primary dark:text-white/90">
                    {labelFor(timeZoneOptions, settings.timezone)}
                  </span>
                </CardContent>
              </Card>
              <Card variant="soft" density="compact">
                <CardContent>
                  <span className={`block ${READONLY_FIELD_LABEL}`}>
                    {ORGANIZATION_SETTINGS_COPY.operationalCountryLabel}
                  </span>
                  <span className="mt-0.5 block text-sm font-medium text-iwana-primary dark:text-white/90">
                    {labelFor(COUNTRY_OPTIONS, settings.country)}
                  </span>
                </CardContent>
              </Card>
            </div>

            <hr className="my-4 border-line-subtle" />

            {/* Grupo Preferencias */}
            <p className={`mb-3 ${SUBSECTION_LABEL}`}>
              {ORGANIZATION_SETTINGS_COPY.operationalPreferencesSection}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Card variant="soft" density="compact">
                <CardContent>
                  <span className={`block ${READONLY_FIELD_LABEL}`}>
                    {ORGANIZATION_SETTINGS_COPY.operationalLanguageLabel}
                  </span>
                  <span className="mt-0.5 block text-sm font-medium text-iwana-primary dark:text-white/90">
                    {labelFor(LANGUAGE_OPTIONS, settings.language)}
                  </span>
                </CardContent>
              </Card>
              <Card variant="soft" density="compact">
                <CardContent>
                  <span className={`block ${READONLY_FIELD_LABEL}`}>
                    {ORGANIZATION_SETTINGS_COPY.operationalCurrencyLabel}
                  </span>
                  <span className="mt-0.5 block text-sm font-medium text-iwana-primary dark:text-white/90">
                    {labelFor(CURRENCY_OPTIONS, settings.currency)}
                  </span>
                </CardContent>
              </Card>
            </div>

            <hr className="my-4 border-line-subtle" />

            <p className={`mb-3 ${SUBSECTION_LABEL}`}>
              {ORGANIZATION_SETTINGS_COPY.operationalPqrSection}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Card variant="soft" density="compact">
                <CardContent>
                  <span className={`block ${READONLY_FIELD_LABEL}`}>
                    {ORGANIZATION_SETTINGS_COPY.operationalPqrOperatorCodeLabel}
                  </span>
                  <span className="mt-0.5 block text-sm font-medium text-iwana-primary dark:text-white/90">
                    {settings.pqrOperatorCode ??
                      ORGANIZATION_SETTINGS_COPY.operationalPqrOperatorCodeMissing}
                  </span>
                </CardContent>
              </Card>
            </div>
            {pqrBusinessDays}
            {pqrOperatorCodeWarning}

            {hideReadOnlyHint ? null : (
              <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {ORGANIZATION_SETTINGS_COPY.operationalReadOnlyHint}
              </p>
            )}
          </div>
        ) : (
          /* Vista edición: formulario sin panel anidado */
          <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
            {conflict.hasConflict ? (
              <SectionChangedAlert
                {...conflict.alert}
                title={SECTION_CHANGED_COPY.settingsTitle}
                onReload={() => void conflict.reload(loadCurrentVersion)}
              />
            ) : null}
            {/* Grupo: Ubicación */}
            <p className={`mb-3 ${SUBSECTION_LABEL}`}>
              {ORGANIZATION_SETTINGS_COPY.operationalLocationSection}
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Controller
                name="timezone"
                control={control}
                render={({ field }) => (
                  <FormField
                    label={ORGANIZATION_SETTINGS_COPY.operationalTimezoneLabel}
                    errorOrigin="submit"
                    {...(errors.timezone?.message ? { error: errors.timezone.message } : {})}
                  >
                    <Select
                      id="timezone"
                      options={timeZoneOptions}
                      name={field.name}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                    />
                  </FormField>
                )}
              />
              <Controller
                name="country"
                control={control}
                render={({ field }) => (
                  <FormField
                    label={ORGANIZATION_SETTINGS_COPY.operationalCountryLabel}
                    errorOrigin="submit"
                    {...(errors.country?.message ? { error: errors.country.message } : {})}
                  >
                    <Select
                      id="country"
                      options={COUNTRY_OPTIONS}
                      name={field.name}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                    />
                  </FormField>
                )}
              />
            </div>

            <hr className="my-4 border-line-subtle" />

            {/* Grupo: Preferencias */}
            <p className={`mb-3 ${SUBSECTION_LABEL}`}>
              {ORGANIZATION_SETTINGS_COPY.operationalPreferencesSection}
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Controller
                name="language"
                control={control}
                render={({ field }) => (
                  <FormField
                    label={ORGANIZATION_SETTINGS_COPY.operationalLanguageLabel}
                    errorOrigin="submit"
                    {...(errors.language?.message ? { error: errors.language.message } : {})}
                  >
                    <Select
                      id="language"
                      options={LANGUAGE_OPTIONS}
                      name={field.name}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                    />
                  </FormField>
                )}
              />
              <Controller
                name="currency"
                control={control}
                render={({ field }) => (
                  <FormField
                    label={ORGANIZATION_SETTINGS_COPY.operationalCurrencyLabel}
                    errorOrigin="submit"
                    {...(errors.currency?.message ? { error: errors.currency.message } : {})}
                  >
                    <Select
                      id="currency"
                      options={CURRENCY_OPTIONS}
                      name={field.name}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                    />
                  </FormField>
                )}
              />
            </div>

            <hr className="my-4 border-line-subtle" />

            <p className={`mb-3 ${SUBSECTION_LABEL}`}>
              {ORGANIZATION_SETTINGS_COPY.operationalPqrSection}
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                label={ORGANIZATION_SETTINGS_COPY.operationalPqrOperatorCodeLabel}
                hint={ORGANIZATION_SETTINGS_COPY.operationalPqrOperatorCodeHelp}
                {...(errors.pqrOperatorCode?.message
                  ? { error: errors.pqrOperatorCode.message }
                  : {})}
              >
                <Input
                  id="pqrOperatorCode"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={4}
                  {...register('pqrOperatorCode')}
                />
              </FormField>
            </div>
            {pqrBusinessDays}
            {pqrOperatorCodeWarning}

            {/* Feedback de servidor */}
            <FormStatus
              status={serverError ? 'error' : success ? 'success' : 'idle'}
              message={
                serverError ? (
                  <>
                    <span>{ORGANIZATION_SETTINGS_COPY.operationalErrorTitle}.</span>{' '}
                    <span>{serverError}</span>
                  </>
                ) : success ? (
                  <>
                    <span>{ORGANIZATION_SETTINGS_COPY.operationalSuccessTitle}.</span>{' '}
                    <span>{success}</span>
                  </>
                ) : undefined
              }
            />

            {/* Footer y CTA */}
            <div className="flex min-w-0 flex-col gap-3 @xl/settings:flex-row @xl/settings:items-center @xl/settings:justify-between">
              <p
                id={saveHintId}
                className="min-w-0 break-words text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400 @xl/settings:flex-1"
              >
                {saveReason || ORGANIZATION_SETTINGS_COPY.operationalEditableHint}
              </p>
              <Button
                type="submit"
                className="w-full @xl/settings:w-auto @xl/settings:shrink-0"
                loading={isSubmitting}
                disabled={isSubmitting || !isDirty || conflict.hasConflict}
                aria-describedby={saveReason ? saveHintId : undefined}
              >
                {ORGANIZATION_SETTINGS_COPY.operationalSaveAction}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Panel>
  );
}
