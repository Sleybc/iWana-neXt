'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { TENANT_PROFILE_SECTION_FIELDS, type TenantProfileExpected } from '@iwana/shared';
import { Button, FormSectionTitle, FormStatus, Input, Panel } from '@iwana/ui';
import { tenantSelfApi, type TenantSelf } from '@/lib/api-client';
import {
  ORGANIZATION_SETTINGS_COPY,
  SECTION_CHANGED_COPY,
  SETTINGS_SAVE_COPY,
} from './mod00-settings-labels';
import { rebaseForm, SectionChangedAlert, useSectionConflict } from './section-conflict';
import { invalidateSettingsSource } from './settings-cache';

const profileSchema = z.object({
  contactEmail: z.string().trim().email('Ingresa un correo válido.'),
  legalName: z.string().trim().max(300, 'Máximo 300 caracteres.').optional().or(z.literal('')),
  nit: z
    .string()
    .trim()
    .regex(/^[0-9]{6,15}$/, 'El NIT debe tener entre 6 y 15 dígitos.')
    .optional()
    .or(z.literal('')),
  nitDv: z
    .string()
    .trim()
    .regex(/^[0-9]{1}$/, 'El dígito de verificación debe ser un solo número.')
    .optional()
    .or(z.literal('')),
  city: z.string().trim().max(100, 'Máximo 100 caracteres.').optional().or(z.literal('')),
  department: z.string().trim().max(100, 'Máximo 100 caracteres.').optional().or(z.literal('')),
  countryCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2}$/, 'Usa un código ISO alpha-2, por ejemplo CO.')
    .optional()
    .or(z.literal('')),
  phone: z.string().trim().max(20, 'Máximo 20 caracteres.').optional().or(z.literal('')),
  website: z
    .string()
    .trim()
    .url('Ingresa una URL válida con https://.')
    .optional()
    .or(z.literal('')),
});

type CompanyProfileFormValues = z.infer<typeof profileSchema>;

interface CompanyProfileFormProps {
  profile: TenantSelf;
  canEdit: boolean;
  /** La pantalla ya avisa que todo es de solo lectura. */
  hideReadOnlyHint?: boolean;
  onUpdated: (updated: TenantSelf) => void;
  /** Avisa si hay cambios sin guardar; la guarda de salida es de la pantalla. */
  onDirtyChange?: (isDirty: boolean) => void;
}

function nullable(value: string | undefined): string | null {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

function toFormValues(profile: TenantSelf): CompanyProfileFormValues {
  return {
    contactEmail: profile.contactEmail,
    legalName: profile.legalName ?? '',
    nit: profile.nit ?? '',
    nitDv: profile.nitDv ?? '',
    city: profile.city ?? '',
    department: profile.department ?? '',
    countryCode: profile.countryCode ?? '',
    phone: profile.phone ?? '',
    website: profile.website ?? '',
  };
}

function toExpected(profile: TenantSelf): TenantProfileExpected {
  return Object.fromEntries(
    TENANT_PROFILE_SECTION_FIELDS.map((field) => [field, profile[field] ?? null]),
  );
}

export function CompanyProfileForm({
  profile,
  canEdit,
  hideReadOnlyHint = false,
  onUpdated,
  onDirtyChange,
}: CompanyProfileFormProps) {
  const [serverError, setServerError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Lo cargado: es la precondición del guardado y la base de «Cargar la versión actual».
  const loadedRef = useRef(profile);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const conflict = useSectionConflict();
  const clearConflict = conflict.clear;

  const {
    register,
    handleSubmit,
    reset,
    getValues,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<CompanyProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: toFormValues(profile),
  });

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    // Lo guardado o recargado aquí ya es la base; solo una lectura ajena rehace el formulario.
    if (profile === loadedRef.current) return;
    loadedRef.current = profile;
    reset(toFormValues(profile));
    clearConflict();
  }, [clearConflict, profile, reset]);

  async function loadCurrentVersion() {
    const latest = await tenantSelfApi.getProfile();
    rebaseForm({ getValues, reset }, toFormValues(loadedRef.current), toFormValues(latest));
    loadedRef.current = latest;
    onUpdated(latest);
    titleRef.current?.focus();
  }

  const saveReason = canEdit
    ? (conflict.blockedReason ?? (!isDirty && !isSubmitting ? SETTINGS_SAVE_COPY.noChanges : ''))
    : '';
  const saveHintId = useId();

  const onSubmit = async (values: CompanyProfileFormValues) => {
    setServerError(null);
    setSuccess(null);

    try {
      const updated = await tenantSelfApi.updateMeProfile({
        contactEmail: values.contactEmail.trim(),
        legalName: nullable(values.legalName),
        nit: nullable(values.nit),
        nitDv: nullable(values.nitDv),
        city: nullable(values.city),
        department: nullable(values.department),
        countryCode: nullable(values.countryCode)?.toUpperCase() ?? null,
        phone: nullable(values.phone),
        website: nullable(values.website),
        expected: toExpected(loadedRef.current),
      });

      loadedRef.current = updated;
      reset(toFormValues(updated));
      onUpdated(updated);
      invalidateSettingsSource('profile');
      setSuccess(ORGANIZATION_SETTINGS_COPY.companyProfileSaveSuccess);
    } catch (error) {
      if (!conflict.report(error)) {
        setServerError(ORGANIZATION_SETTINGS_COPY.companyProfileSaveError);
      }
    }
  };

  return (
    <Panel
      titleRef={titleRef}
      title={ORGANIZATION_SETTINGS_COPY.companyProfileTitle}
      description={ORGANIZATION_SETTINGS_COPY.companyProfileDescription}
      className="min-w-0 w-full"
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="min-w-0 space-y-6">
        {conflict.hasConflict ? (
          <SectionChangedAlert
            {...conflict.alert}
            title={SECTION_CHANGED_COPY.profileTitle}
            onReload={() => void conflict.reload(loadCurrentVersion)}
          />
        ) : null}
        <div className="space-y-6">
          <section className="min-w-0 space-y-4">
            <FormSectionTitle>
              {ORGANIZATION_SETTINGS_COPY.companyProfileContactSection}
            </FormSectionTitle>
            <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-12">
              <div className="min-w-0 xl:col-span-6">
                <Input
                  id="contactEmail"
                  label="Correo de contacto"
                  autoComplete="email"
                  disabled={!canEdit}
                  error={errors.contactEmail?.message}
                  {...register('contactEmail')}
                />
              </div>
              <div className="min-w-0 xl:col-span-6">
                <Input
                  id="legalName"
                  label="Razón social"
                  disabled={!canEdit}
                  error={errors.legalName?.message}
                  {...register('legalName')}
                />
              </div>
              <div className="min-w-0 xl:col-span-4">
                <Input
                  id="phone"
                  label="Teléfono"
                  disabled={!canEdit}
                  placeholder="+573001234567"
                  error={errors.phone?.message}
                  {...register('phone')}
                />
              </div>
              <div className="min-w-0 xl:col-span-8">
                <Input
                  id="website"
                  label="Sitio web"
                  disabled={!canEdit}
                  placeholder="https://empresa.co"
                  error={errors.website?.message}
                  {...register('website')}
                />
              </div>
            </div>
          </section>

          <section className="min-w-0 space-y-4">
            <FormSectionTitle>
              {ORGANIZATION_SETTINGS_COPY.companyProfileIdentitySection}
            </FormSectionTitle>
            <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-6">
              <div className="min-w-0 xl:col-span-2">
                <Input
                  id="nit"
                  label="NIT"
                  disabled={!canEdit}
                  error={errors.nit?.message}
                  {...register('nit')}
                />
              </div>
              <div className="min-w-0 xl:col-span-2">
                <Input
                  id="nitDv"
                  label="Dígito de verificación (DV)"
                  disabled={!canEdit}
                  placeholder="7"
                  error={errors.nitDv?.message}
                  {...register('nitDv')}
                />
              </div>
              <div className="min-w-0 xl:col-span-2">
                <Input
                  id="countryCode"
                  label="País de registro"
                  disabled={!canEdit}
                  placeholder="CO"
                  error={errors.countryCode?.message}
                  {...register('countryCode')}
                />
              </div>
              <div className="min-w-0 xl:col-span-3">
                <Input
                  id="city"
                  label="Ciudad"
                  disabled={!canEdit}
                  error={errors.city?.message}
                  {...register('city')}
                />
              </div>
              <div className="min-w-0 xl:col-span-3">
                <Input
                  id="department"
                  label="Departamento"
                  disabled={!canEdit}
                  error={errors.department?.message}
                  {...register('department')}
                />
              </div>
            </div>
          </section>
        </div>

        <FormStatus
          status={serverError ? 'error' : success ? 'success' : 'idle'}
          message={
            serverError ? (
              <>
                <span>{ORGANIZATION_SETTINGS_COPY.companyProfileErrorTitle}.</span>{' '}
                <span>{serverError}</span>
              </>
            ) : success ? (
              <>
                <span>{ORGANIZATION_SETTINGS_COPY.companyProfileSuccessTitle}.</span>{' '}
                <span>{success}</span>
              </>
            ) : undefined
          }
        />

        {canEdit || !hideReadOnlyHint ? (
          <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p
              id={saveHintId}
              className="min-w-0 break-words text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
            >
              {canEdit
                ? saveReason || ORGANIZATION_SETTINGS_COPY.companyProfileEditableHint
                : ORGANIZATION_SETTINGS_COPY.companyProfileReadOnlyHint}
            </p>
            {canEdit && (
              <Button
                type="submit"
                className="w-full shrink-0 sm:w-auto"
                loading={isSubmitting}
                disabled={isSubmitting || !isDirty || conflict.hasConflict}
                aria-describedby={saveReason ? saveHintId : undefined}
              >
                {ORGANIZATION_SETTINGS_COPY.companyProfileSaveAction}
              </Button>
            )}
          </div>
        ) : null}
      </form>
    </Panel>
  );
}
