'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { isPqrSaturdayBusinessDay, isValidPqrOperatorCode } from '@iwana/shared';
import { Button, Card, CardContent, CardHeader, FormStatus, Input, Select } from '@iwana/ui';
import {
  tenantSelfApi,
  type OrganizationCompanyBusinessHoursDay,
  type TenantSelfSettings,
} from '@/lib/api-client';
import {
  PortalAlert,
  PortalSectionHeader,
  portalInlineTextLinkClassName,
} from '@/components/shared/portal-ui';
import { ORGANIZATION_SETTINGS_COPY } from './mod00-settings-labels';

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

interface OperationalSettingsFormProps {
  settings: TenantSelfSettings;
  canEdit: boolean;
  onUpdated: (updated: TenantSelfSettings) => void;
  /** Horario de atención de la empresa; sin él (sin permiso o con error) se muestra solo la regla. */
  companyHours?: ReadonlyArray<OrganizationCompanyBusinessHoursDay> | null;
}

// Opciones con etiquetas legibles para el usuario
const TIMEZONE_OPTIONS = [
  { value: 'America/Bogota', label: 'Colombia (Bogotá)' },
  { value: 'America/Guayaquil', label: 'Ecuador (Guayaquil)' },
  { value: 'America/Lima', label: 'Perú (Lima)' },
  { value: 'America/Mexico_City', label: 'México (Ciudad de México)' },
  { value: 'America/New_York', label: 'Estados Unidos (Nueva York)' },
];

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

const LABEL_CLASS = 'mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300';
const ERROR_CLASS = 'mt-1 text-xs text-red-600 dark:text-red-400';
const SUBSECTION_LABEL = 'portal-eyebrow';
const READONLY_FIELD_LABEL = 'portal-eyebrow-muted';
const SELECT_MENU_CLASS = 'rounded-2xl p-1.5 [&_[role=option]]:min-h-11 [&_[role=option]]:px-3';

// Resuelve la etiqueta legible dado un valor; si no hay match, devuelve el valor crudo
function labelFor(options: { value: string; label: string }[], value: string): string {
  return options.find((o) => o.value === value)?.label ?? value;
}

export function OperationalSettingsForm({
  settings,
  canEdit,
  onUpdated,
  companyHours = null,
}: OperationalSettingsFormProps) {
  const [serverError, setServerError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const hasOperatorCode = settings.pqrOperatorCode !== null;
  const schema = useMemo(() => buildOperationalSettingsSchema(hasOperatorCode), [hasOperatorCode]);
  const {
    control,
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<OperationalSettingsFormValues>({
    resolver: zodResolver(schema),
    defaultValues: toFormValues(settings),
  });

  useEffect(() => {
    reset(toFormValues(settings));
  }, [reset, settings]);

  // Spec MOD10 2026-11-29 §3.1.5: sin IO, cada PQR nueva queda sin CUN y se impide entregarlo al radicar (§3.1.7).
  const pqrOperatorCodeWarning = hasOperatorCode ? null : (
    <PortalAlert
      variant="warning"
      density="compact"
      live="off"
      title={ORGANIZATION_SETTINGS_COPY.operationalPqrOperatorCodeMissingWarning}
    />
  );

  // Spec MOD10 2026-11-29 §3.7: el sábado cuenta si el horario de atención lo tiene abierto.
  const pqrBusinessDays = companyHours ? (
    <div className="space-y-1 rounded-xl border border-gray-100 bg-gray-50 px-4 py-3 dark:border-dark-border dark:bg-dark-surface-3">
      <p className="text-sm font-medium text-gray-900 dark:text-white">
        {isPqrSaturdayBusinessDay(companyHours)
          ? ORGANIZATION_SETTINGS_COPY.operationalPqrBusinessDaysWithSaturday
          : ORGANIZATION_SETTINGS_COPY.operationalPqrBusinessDaysWithoutSaturday}
      </p>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        {ORGANIZATION_SETTINGS_COPY.operationalPqrBusinessDaysHelp}
      </p>
      <Link
        href="/dashboard/settings/calendar"
        className={`${portalInlineTextLinkClassName} inline-flex min-h-11 items-center text-sm`}
      >
        {ORGANIZATION_SETTINGS_COPY.operationalPqrBusinessDaysAction}
      </Link>
    </div>
  ) : (
    <p className="rounded-xl border border-gray-100 bg-gray-50 px-4 py-3 text-sm text-gray-700 dark:border-dark-border dark:bg-dark-surface-3 dark:text-gray-300">
      {ORGANIZATION_SETTINGS_COPY.operationalPqrBusinessDaysUnknown}
    </p>
  );

  const onSubmit = async ({ pqrOperatorCode, ...values }: OperationalSettingsFormValues) => {
    setServerError(null);
    setSuccess(null);

    try {
      // Solo se envía si cambió: cada guardado del IO recompone los CUN pendientes.
      const updated = await tenantSelfApi.updateSettings(
        pqrOperatorCode !== '' && pqrOperatorCode !== settings.pqrOperatorCode
          ? { ...values, pqrOperatorCode }
          : values,
      );
      onUpdated(updated);
      setSuccess(ORGANIZATION_SETTINGS_COPY.operationalSaveSuccess);
    } catch {
      setServerError(ORGANIZATION_SETTINGS_COPY.operationalSaveError);
    }
  };

  return (
    <Card className="rounded-2xl border border-gray-200 shadow-iwana-card dark:border-dark-border dark:bg-dark-surface-2">
      <CardHeader>
        <PortalSectionHeader
          className="gap-0"
          title={ORGANIZATION_SETTINGS_COPY.operationalTitle}
          description={ORGANIZATION_SETTINGS_COPY.operationalDescription}
        />
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Vista consulta: info-pills en lugar de selects deshabilitados */}
        {!canEdit ? (
          <div className="space-y-5">
            {/* Grupo Ubicación */}
            <p className={`mb-3 ${SUBSECTION_LABEL}`}>
              {ORGANIZATION_SETTINGS_COPY.operationalLocationSection}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-gray-100 bg-gray-50 px-4 py-3 dark:border-dark-border dark:bg-dark-surface-3">
                <span className={`block ${READONLY_FIELD_LABEL}`}>
                  {ORGANIZATION_SETTINGS_COPY.operationalTimezoneLabel}
                </span>
                <span className="mt-0.5 block text-sm font-medium text-gray-900 dark:text-white">
                  {labelFor(TIMEZONE_OPTIONS, settings.timezone)}
                </span>
              </div>
              <div className="rounded-xl border border-gray-100 bg-gray-50 px-4 py-3 dark:border-dark-border dark:bg-dark-surface-3">
                <span className={`block ${READONLY_FIELD_LABEL}`}>
                  {ORGANIZATION_SETTINGS_COPY.operationalCountryLabel}
                </span>
                <span className="mt-0.5 block text-sm font-medium text-gray-900 dark:text-white">
                  {labelFor(COUNTRY_OPTIONS, settings.country)}
                </span>
              </div>
            </div>

            <hr className="my-4 border-gray-100 dark:border-dark-border" />

            {/* Grupo Preferencias */}
            <p className={`mb-3 ${SUBSECTION_LABEL}`}>
              {ORGANIZATION_SETTINGS_COPY.operationalPreferencesSection}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-gray-100 bg-gray-50 px-4 py-3 dark:border-dark-border dark:bg-dark-surface-3">
                <span className={`block ${READONLY_FIELD_LABEL}`}>
                  {ORGANIZATION_SETTINGS_COPY.operationalLanguageLabel}
                </span>
                <span className="mt-0.5 block text-sm font-medium text-gray-900 dark:text-white">
                  {labelFor(LANGUAGE_OPTIONS, settings.language)}
                </span>
              </div>
              <div className="rounded-xl border border-gray-100 bg-gray-50 px-4 py-3 dark:border-dark-border dark:bg-dark-surface-3">
                <span className={`block ${READONLY_FIELD_LABEL}`}>
                  {ORGANIZATION_SETTINGS_COPY.operationalCurrencyLabel}
                </span>
                <span className="mt-0.5 block text-sm font-medium text-gray-900 dark:text-white">
                  {labelFor(CURRENCY_OPTIONS, settings.currency)}
                </span>
              </div>
            </div>

            <hr className="my-4 border-gray-100 dark:border-dark-border" />

            <p className={`mb-3 ${SUBSECTION_LABEL}`}>
              {ORGANIZATION_SETTINGS_COPY.operationalPqrSection}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-gray-100 bg-gray-50 px-4 py-3 dark:border-dark-border dark:bg-dark-surface-3">
                <span className={`block ${READONLY_FIELD_LABEL}`}>
                  {ORGANIZATION_SETTINGS_COPY.operationalPqrOperatorCodeLabel}
                </span>
                <span className="mt-0.5 block text-sm font-medium text-gray-900 dark:text-white">
                  {settings.pqrOperatorCode ??
                    ORGANIZATION_SETTINGS_COPY.operationalPqrOperatorCodeMissing}
                </span>
              </div>
            </div>
            {pqrBusinessDays}
            {pqrOperatorCodeWarning}

            <p className="text-xs text-gray-500 dark:text-gray-400">
              {ORGANIZATION_SETTINGS_COPY.operationalReadOnlyHint}
            </p>
          </div>
        ) : (
          /* Vista edición: formulario sin panel anidado */
          <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
            {/* Grupo: Ubicación */}
            <p className={`mb-3 ${SUBSECTION_LABEL}`}>
              {ORGANIZATION_SETTINGS_COPY.operationalLocationSection}
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="timezone" className={LABEL_CLASS}>
                  {ORGANIZATION_SETTINGS_COPY.operationalTimezoneLabel}
                </label>
                <Controller
                  name="timezone"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="timezone"
                      options={TIMEZONE_OPTIONS}
                      menuClassName={SELECT_MENU_CLASS}
                      className="min-h-11"
                      name={field.name}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                    />
                  )}
                />
                {errors.timezone?.message && (
                  <p className={ERROR_CLASS}>{errors.timezone.message}</p>
                )}
              </div>
              <div>
                <label htmlFor="country" className={LABEL_CLASS}>
                  {ORGANIZATION_SETTINGS_COPY.operationalCountryLabel}
                </label>
                <Controller
                  name="country"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="country"
                      options={COUNTRY_OPTIONS}
                      menuClassName={SELECT_MENU_CLASS}
                      className="min-h-11"
                      name={field.name}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                    />
                  )}
                />
                {errors.country?.message && <p className={ERROR_CLASS}>{errors.country.message}</p>}
              </div>
            </div>

            <hr className="my-4 border-gray-100 dark:border-dark-border" />

            {/* Grupo: Preferencias */}
            <p className={`mb-3 ${SUBSECTION_LABEL}`}>
              {ORGANIZATION_SETTINGS_COPY.operationalPreferencesSection}
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="language" className={LABEL_CLASS}>
                  {ORGANIZATION_SETTINGS_COPY.operationalLanguageLabel}
                </label>
                <Controller
                  name="language"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="language"
                      options={LANGUAGE_OPTIONS}
                      menuClassName={SELECT_MENU_CLASS}
                      className="min-h-11"
                      name={field.name}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                    />
                  )}
                />
                {errors.language?.message && (
                  <p className={ERROR_CLASS}>{errors.language.message}</p>
                )}
              </div>
              <div>
                <label htmlFor="currency" className={LABEL_CLASS}>
                  {ORGANIZATION_SETTINGS_COPY.operationalCurrencyLabel}
                </label>
                <Controller
                  name="currency"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="currency"
                      options={CURRENCY_OPTIONS}
                      menuClassName={SELECT_MENU_CLASS}
                      className="min-h-11"
                      name={field.name}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                    />
                  )}
                />
                {errors.currency?.message && (
                  <p className={ERROR_CLASS}>{errors.currency.message}</p>
                )}
              </div>
            </div>

            <hr className="my-4 border-gray-100 dark:border-dark-border" />

            <p className={`mb-3 ${SUBSECTION_LABEL}`}>
              {ORGANIZATION_SETTINGS_COPY.operationalPqrSection}
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                id="pqrOperatorCode"
                label={ORGANIZATION_SETTINGS_COPY.operationalPqrOperatorCodeLabel}
                helperText={ORGANIZATION_SETTINGS_COPY.operationalPqrOperatorCodeHelp}
                inputMode="numeric"
                autoComplete="off"
                maxLength={4}
                error={errors.pqrOperatorCode?.message}
                className="h-11"
                {...register('pqrOperatorCode')}
              />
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
            <div className="flex min-w-0 flex-col gap-3 2xl:flex-row 2xl:items-center 2xl:justify-between">
              <p className="min-w-0 break-words text-xs text-gray-500 dark:text-gray-400 2xl:flex-1">
                {ORGANIZATION_SETTINGS_COPY.operationalEditableHint}
              </p>
              <Button
                type="submit"
                size="lg"
                className="w-full 2xl:w-auto 2xl:shrink-0"
                loading={isSubmitting}
                disabled={isSubmitting || !isDirty}
              >
                {ORGANIZATION_SETTINGS_COPY.operationalSaveAction}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
