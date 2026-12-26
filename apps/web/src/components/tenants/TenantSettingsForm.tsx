'use client';

import { CheckCircle2, CircleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import '@/lib/zod-es';
import { tenantTimeZoneOptions } from '@iwana/shared';
import {
  Alert,
  AlertTitle,
  Button,
  CheckboxCard,
  ConfirmDialog,
  FormFieldset,
  FormPanel,
  FormSectionTitle,
  Input,
  Select,
  SkeletonBlock,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@iwana/ui';
import {
  ApiError,
  tenantApi,
  type TenantListItem,
  type TenantSettings,
  type UpdateTenantSettingsPayload,
} from '@/lib/api-client';
import { labelForTenantStatus, type TenantStatus } from '@/lib/tenant-status-label';
import {
  COMPANY_TYPE_OPTIONS,
  COUNTRY_OPTIONS,
  CURRENCY_OPTIONS,
  LANGUAGE_OPTIONS,
} from '@/lib/tenant-form-options';
import {
  fieldError,
  optionalCompanyTypeSchema,
  optionalEconomicSectorSchema,
  optionalMaxSubscribersSchema,
  optionalNitDvSchema,
  optionalNitSchema,
  optionalPhoneSchema,
  optionalUrlSchema,
  numberOrNull,
} from '@/lib/tenant-form-validation';
import { TenantBrandingForm } from './TenantBrandingForm';

// ── Esquemas Zod ─────────────────────────────────────────────────────────────

const settingsSchema = z.object({
  timezone: z.string().min(1, 'Requerido'),
  currency: z.string().length(3, 'Código de 3 letras (ej: COP)'),
  language: z.string().min(2, 'Requerido'),
  country: z.string().length(2, 'Código ISO 2 letras (ej: CO)'),
  maxSubscribers: optionalMaxSubscribersSchema,
  billing: z.boolean().default(false),
  mfa_required_all: z.boolean().default(false),
});

const businessSchema = z.object({
  name: z.string().min(1, 'Nombre requerido').max(255),
  contactEmail: z.string().email('Correo inválido').max(255),
  legalName: z.string().max(300).optional().or(z.literal('')),
  nit: optionalNitSchema,
  nitDv: optionalNitDvSchema,
  companyType: optionalCompanyTypeSchema,
  address: z.string().max(500).optional().or(z.literal('')),
  city: z.string().max(100).optional().or(z.literal('')),
  department: z.string().max(100).optional().or(z.literal('')),
  countryCode: z
    .string()
    .length(2, 'Código ISO de 2 letras')
    .regex(/^[A-Z]{2}$/, 'Solo letras mayúsculas')
    .optional()
    .or(z.literal('')),
  postalCode: z.string().max(10).optional().or(z.literal('')),
  coordinates: z.string().max(50).optional().or(z.literal('')),
  phone: optionalPhoneSchema,
  website: optionalUrlSchema,
  economicSector: optionalEconomicSectorSchema,
});

type SettingsFormValues = z.infer<typeof settingsSchema>;
type BusinessFormValues = z.infer<typeof businessSchema>;

function toSettingsValues({ features, ...settings }: TenantSettings): SettingsFormValues {
  return {
    timezone: settings.timezone,
    currency: settings.currency,
    language: settings.language,
    country: settings.country,
    maxSubscribers: settings.maxSubscribers,
    billing: features.billing,
    mfa_required_all: features.mfa_required_all,
  };
}

// ── Componente ────────────────────────────────────────────────────────────────

export function TenantSettingsForm({ tenantId }: { tenantId: string }) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<'config' | 'empresa' | 'marca' | 'peligro'>('config');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [tenantName, setTenantName] = useState<string>('');
  const [tenantStatus, setTenantStatus] = useState<string>('');
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [tenant, setTenant] = useState<TenantListItem | null>(null);
  const [storedTimeZone, setStoredTimeZone] = useState<string | null>(null);

  const settingsForm = useForm<SettingsFormValues>({
    resolver: zodResolver(settingsSchema) as never,
    defaultValues: {
      timezone: 'America/Bogota',
      currency: 'COP',
      language: 'es-CO',
      country: 'CO',
      billing: false,
      mfa_required_all: false,
    },
  });

  const businessForm = useForm<BusinessFormValues>({
    resolver: zodResolver(businessSchema) as never,
    defaultValues: { countryCode: 'CO' },
  });
  // Leerlo en el render suscribe el formulario al seguimiento de campos modificados.
  const { dirtyFields } = settingsForm.formState;

  useEffect(() => {
    const load = async () => {
      setIsLoadingData(true);
      setLoadFailed(false);
      try {
        const [settings, tenant] = await Promise.all([
          tenantApi.getSettings(tenantId),
          tenantApi.getOne(tenantId),
        ]);

        setStoredTimeZone(settings.timezone);
        settingsForm.reset(toSettingsValues(settings));

        businessForm.reset({
          name: tenant.name,
          contactEmail: tenant.contactEmail,
          legalName: tenant.legalName ?? '',
          nit: tenant.nit ?? '',
          nitDv: tenant.nitDv ?? '',
          companyType: (tenant.companyType as BusinessFormValues['companyType']) ?? undefined,
          address: tenant.address ?? '',
          city: tenant.city ?? '',
          department: tenant.department ?? '',
          countryCode: tenant.countryCode ?? 'CO',
          postalCode: tenant.postalCode ?? '',
          coordinates: tenant.coordinates ?? '',
          phone: tenant.phone ?? '',
          website: tenant.website ?? '',
          economicSector: tenant.economicSector ?? '',
        });

        setTenantName(tenant.name);
        setTenantStatus(tenant.status);
        setTenant(tenant);
      } catch {
        setLoadFailed(true);
      } finally {
        setIsLoadingData(false);
      }
    };

    void load();
  }, [tenantId, loadAttempt, settingsForm, businessForm]);

  const onSaveSettings = async (values: SettingsFormValues) => {
    setError(null);
    setSuccess(null);
    // Solo lo que la persona cambió: reenviar el resto pisaría cambios hechos desde la empresa.
    const features = {
      ...(dirtyFields.billing ? { billing: values.billing } : {}),
      ...(dirtyFields.mfa_required_all ? { mfa_required_all: values.mfa_required_all } : {}),
    };
    const payload: UpdateTenantSettingsPayload = {
      ...(dirtyFields.timezone ? { timezone: values.timezone } : {}),
      ...(dirtyFields.currency ? { currency: values.currency } : {}),
      ...(dirtyFields.language ? { language: values.language } : {}),
      ...(dirtyFields.country ? { country: values.country } : {}),
      ...(dirtyFields.maxSubscribers ? { maxSubscribers: values.maxSubscribers ?? null } : {}),
      ...(Object.keys(features).length > 0 ? { features } : {}),
    };
    if (Object.keys(payload).length === 0) {
      setSuccess('No hay cambios por guardar.');
      return;
    }
    try {
      const saved = await tenantApi.updateSettings(tenantId, payload);
      setStoredTimeZone(saved.timezone);
      settingsForm.reset(toSettingsValues(saved));
      setSuccess('Configuración operativa actualizada.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No fue posible guardar la configuración.');
    }
  };

  const onSaveBusiness = async (values: BusinessFormValues) => {
    setError(null);
    setSuccess(null);
    try {
      const payload = {
        name: values.name,
        contactEmail: values.contactEmail,
        ...(values.legalName ? { legalName: values.legalName } : {}),
        ...(values.nit ? { nit: values.nit } : {}),
        ...(values.nitDv ? { nitDv: values.nitDv } : {}),
        ...(values.companyType ? { companyType: values.companyType } : {}),
        ...(values.address ? { address: values.address } : {}),
        ...(values.city ? { city: values.city } : {}),
        ...(values.department ? { department: values.department } : {}),
        ...(values.countryCode ? { countryCode: values.countryCode } : {}),
        ...(values.postalCode ? { postalCode: values.postalCode } : {}),
        ...(values.coordinates ? { coordinates: values.coordinates } : {}),
        ...(values.phone ? { phone: values.phone } : {}),
        ...(values.website ? { website: values.website } : {}),
        ...(values.economicSector ? { economicSector: values.economicSector } : {}),
      };
      const updatedTenant = await tenantApi.update(tenantId, payload);
      setTenant(updatedTenant);
      setTenantName(updatedTenant.name);
      setTenantStatus(updatedTenant.status);
      setSuccess('Datos de empresa actualizados.');
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'No fue posible actualizar los datos de empresa.',
      );
    }
  };

  const handleDelete = async () => {
    setError(null);
    setSuccess(null);
    setIsDeleting(true);

    try {
      await tenantApi.delete(tenantId);
      setDeleteConfirmOpen(false);
      router.push('/tenants');
    } catch (err) {
      setDeleteConfirmOpen(false);
      setError(err instanceof ApiError ? err.message : 'No fue posible eliminar la empresa.');
    } finally {
      setIsDeleting(false);
    }
  };

  const tabs = [
    { key: 'config' as const, label: 'Configuración operativa' },
    { key: 'empresa' as const, label: 'Datos de empresa' },
    { key: 'marca' as const, label: 'Marca empresarial' },
    { key: 'peligro' as const, label: 'Zona de peligro', danger: true },
  ];

  if (isLoadingData) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-11 w-full max-w-[620px]" />
        <FormPanel>
          <div className="space-y-4">
            <SkeletonBlock className="h-3 w-36 rounded-full" />
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
              <SkeletonBlock className="h-24 xl:col-span-8" />
              <SkeletonBlock className="h-24 xl:col-span-4" />
            </div>
            <hr className="border-line-subtle" />
            <SkeletonBlock className="h-3 w-24 rounded-full" />
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
              <SkeletonBlock className="h-24" />
              <SkeletonBlock className="h-24" />
            </div>
          </div>
        </FormPanel>
      </div>
    );
  }

  // Sin los datos guardados no se muestra ningún formulario: guardar los valores por defecto los pisaría.
  if (loadFailed) {
    return (
      <Alert
        variant="error"
        icon={<CircleAlert className="h-5 w-5" />}
        action={
          <Button
            type="button"
            variant="secondary"
            size="lg"
            onClick={() => setLoadAttempt((attempt) => attempt + 1)}
          >
            Reintentar
          </Button>
        }
      >
        No fue posible cargar los datos de la empresa.
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      {/* Alertas globales */}
      {error && (
        <Alert variant="error" icon={<CircleAlert className="h-5 w-5" />}>
          {error}
        </Alert>
      )}
      {success && (
        <Alert variant="success" icon={<CheckCircle2 className="h-5 w-5" />}>
          {success}
        </Alert>
      )}

      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          setActiveTab(value as typeof activeTab);
          setSuccess(null);
          setError(null);
        }}
      >
        {/* Navegación por tabs */}
        <div className="overflow-x-auto pb-1">
          <TabsList className="inline-flex min-w-full md:min-w-0">
            {tabs.map((tab) => (
              <TabsTrigger
                key={tab.key}
                value={tab.key}
                variant={tab.danger ? 'danger' : 'default'}
                className="flex-1 md:min-w-[190px] md:flex-none"
              >
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        {/* ── Tab: Configuración operativa ─────────────────────────────── */}
        <TabsContent value="config">
          <form
            className="space-y-4"
            noValidate
            onSubmit={settingsForm.handleSubmit(onSaveSettings)}
          >
            <FormPanel>
              {/* Configuración regional */}
              <FormSectionTitle className="mb-3">Configuración regional</FormSectionTitle>
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
                <div className="xl:col-span-8">
                  <FormFieldset legend="Parámetros regionales" title="Parámetros regionales">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Controller
                        control={settingsForm.control}
                        name="timezone"
                        render={({ field, fieldState }) => (
                          <Select
                            id="cfg-timezone"
                            label="Zona horaria"
                            options={tenantTimeZoneOptions(storedTimeZone)}
                            value={field.value}
                            name={field.name}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            ref={field.ref}
                            {...(fieldState.error ? { error: fieldState.error.message } : {})}
                          />
                        )}
                      />
                      <Controller
                        control={settingsForm.control}
                        name="currency"
                        render={({ field, fieldState }) => (
                          <Select
                            id="cfg-currency"
                            label="Moneda"
                            options={CURRENCY_OPTIONS}
                            value={field.value}
                            name={field.name}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            ref={field.ref}
                            {...(fieldState.error ? { error: fieldState.error.message } : {})}
                          />
                        )}
                      />
                      <Controller
                        control={settingsForm.control}
                        name="language"
                        render={({ field, fieldState }) => (
                          <Select
                            id="cfg-language"
                            label="Idioma"
                            options={LANGUAGE_OPTIONS}
                            value={field.value}
                            name={field.name}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            ref={field.ref}
                            {...(fieldState.error ? { error: fieldState.error.message } : {})}
                          />
                        )}
                      />
                      <Controller
                        control={settingsForm.control}
                        name="country"
                        render={({ field, fieldState }) => (
                          <Select
                            id="cfg-country"
                            label="País operativo"
                            options={COUNTRY_OPTIONS}
                            value={field.value}
                            name={field.name}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            ref={field.ref}
                            {...(fieldState.error ? { error: fieldState.error.message } : {})}
                          />
                        )}
                      />
                    </div>
                  </FormFieldset>
                </div>
                <div className="xl:col-span-4">
                  <FormFieldset legend="Límites operativos" title="Límites operativos">
                    <Input
                      id="cfg-max-sub"
                      type="number"
                      min={0}
                      label="Máximo suscriptores"
                      helperText="Déjalo en blanco para no aplicar límite. Usa 0 para bloquear nuevos suscriptores."
                      {...settingsForm.register('maxSubscribers', { setValueAs: numberOrNull })}
                      {...fieldError(settingsForm.formState.errors.maxSubscribers?.message)}
                    />
                  </FormFieldset>
                </div>
              </div>

              <hr className="my-4 border-line-subtle" />

              {/* Seguridad */}
              <FormSectionTitle className="mb-3">Seguridad</FormSectionTitle>
              <FormFieldset legend="Políticas activas" title="Políticas activas">
                <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                  <CheckboxCard
                    label="Facturación habilitada"
                    description="Activa el módulo de facturación y cobro dentro de la empresa."
                    {...settingsForm.register('billing')}
                  />
                  <CheckboxCard
                    label="Requerir verificación en dos pasos a todos los usuarios"
                    description="Obliga a completar verificación en dos pasos en el primer ingreso."
                    {...settingsForm.register('mfa_required_all')}
                  />
                </div>
              </FormFieldset>
            </FormPanel>

            <div className="flex justify-end">
              <Button type="submit" loading={settingsForm.formState.isSubmitting}>
                Guardar configuración
              </Button>
            </div>
          </form>
        </TabsContent>

        {/* ── Tab: Datos de empresa ─────────────────────────────────────── */}
        <TabsContent value="empresa">
          <form
            className="space-y-4"
            noValidate
            onSubmit={businessForm.handleSubmit(onSaveBusiness)}
          >
            {/* Datos básicos */}
            <FormPanel>
              <FormSectionTitle className="mb-3">Datos básicos</FormSectionTitle>
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
                <Input
                  containerClassName="xl:col-span-6"
                  label="Nombre comercial"
                  requiredIndicator
                  {...businessForm.register('name')}
                  {...fieldError(businessForm.formState.errors.name?.message)}
                />
                <Input
                  containerClassName="xl:col-span-6"
                  type="email"
                  label="Correo de contacto"
                  requiredIndicator
                  {...businessForm.register('contactEmail')}
                  {...fieldError(businessForm.formState.errors.contactEmail?.message)}
                />
              </div>

              <hr className="my-4 border-line-subtle" />

              {/* Datos legales */}
              <FormSectionTitle className="mb-3">Datos legales</FormSectionTitle>
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
                <Input
                  containerClassName="xl:col-span-5"
                  label="Razón social (Cámara de Comercio)"
                  placeholder="Empresa de Telecomunicaciones S.A.S."
                  {...businessForm.register('legalName')}
                  {...fieldError(businessForm.formState.errors.legalName?.message)}
                />
                <div className="xl:col-span-4">
                  <Controller
                    control={businessForm.control}
                    name="companyType"
                    render={({ field, fieldState }) => (
                      <Select
                        id="business-company-type"
                        label="Tipo de empresa"
                        options={COMPANY_TYPE_OPTIONS}
                        value={field.value ?? ''}
                        name={field.name}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                        ref={field.ref}
                        {...(fieldState.error ? { error: fieldState.error.message } : {})}
                      />
                    )}
                  />
                </div>
                <div className="xl:col-span-3">
                  <FormFieldset legend="NIT y dígito verificador" title="NIT y dígito verificador">
                    <div className="grid grid-cols-[minmax(0,1fr)_88px] gap-3">
                      <Input
                        label="NIT"
                        placeholder="900123456"
                        {...businessForm.register('nit')}
                        {...fieldError(businessForm.formState.errors.nit?.message)}
                      />
                      <Input
                        label="DV"
                        maxLength={1}
                        placeholder="DV"
                        {...businessForm.register('nitDv')}
                        {...fieldError(businessForm.formState.errors.nitDv?.message)}
                      />
                    </div>
                  </FormFieldset>
                </div>
              </div>

              <hr className="my-4 border-line-subtle" />

              {/* Dirección */}
              <FormSectionTitle className="mb-3">Dirección física</FormSectionTitle>
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
                <Input
                  containerClassName="xl:col-span-6"
                  label="Dirección completa"
                  placeholder="Calle 100 # 50-20"
                  {...businessForm.register('address')}
                  {...fieldError(businessForm.formState.errors.address?.message)}
                />
                <Input
                  containerClassName="xl:col-span-3"
                  label={
                    <>
                      Coordenadas GPS{' '}
                      <span className="font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        (lat,lng)
                      </span>
                    </>
                  }
                  placeholder="4.6097,-74.0817"
                  {...businessForm.register('coordinates')}
                  {...fieldError(businessForm.formState.errors.coordinates?.message)}
                />
                <div className="xl:col-span-6">
                  <FormFieldset legend="Ubicación administrativa" title="Ubicación administrativa">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Input
                        label="Ciudad"
                        placeholder="Bogotá"
                        {...businessForm.register('city')}
                        {...fieldError(businessForm.formState.errors.city?.message)}
                      />
                      <Input
                        label="Departamento"
                        placeholder="Cundinamarca"
                        {...businessForm.register('department')}
                        {...fieldError(businessForm.formState.errors.department?.message)}
                      />
                    </div>
                  </FormFieldset>
                </div>
                <div className="xl:col-span-3">
                  <FormFieldset legend="País y código postal" title="País y código postal">
                    <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-3">
                      <Input
                        label="ISO"
                        maxLength={2}
                        placeholder="CO"
                        {...businessForm.register('countryCode')}
                        {...fieldError(businessForm.formState.errors.countryCode?.message)}
                      />
                      <Input
                        label="Postal"
                        placeholder="110111"
                        {...businessForm.register('postalCode')}
                        {...fieldError(businessForm.formState.errors.postalCode?.message)}
                      />
                    </div>
                  </FormFieldset>
                </div>
              </div>

              <hr className="my-4 border-line-subtle" />

              {/* Contacto adicional */}
              <FormSectionTitle className="mb-3">Contacto adicional</FormSectionTitle>
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
                <Input
                  containerClassName="xl:col-span-4"
                  type="tel"
                  label="Teléfono principal"
                  placeholder="+573001234567"
                  {...businessForm.register('phone')}
                  {...fieldError(businessForm.formState.errors.phone?.message)}
                />
                <Input
                  containerClassName="xl:col-span-5"
                  type="url"
                  label="Sitio web"
                  placeholder="https://mi-isp.com"
                  {...businessForm.register('website')}
                  {...fieldError(businessForm.formState.errors.website?.message)}
                />
                <Input
                  containerClassName="xl:col-span-3"
                  label={
                    <>
                      Código CIIU{' '}
                      <span className="font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        (sector económico)
                      </span>
                    </>
                  }
                  placeholder="6110"
                  {...businessForm.register('economicSector')}
                  {...fieldError(businessForm.formState.errors.economicSector?.message)}
                />
              </div>
            </FormPanel>

            <div className="flex justify-end">
              <Button type="submit" loading={businessForm.formState.isSubmitting}>
                Guardar datos de empresa
              </Button>
            </div>
          </form>
        </TabsContent>

        {/* ── Tab: Zona de peligro ─────────────────────────────────────── */}
        <TabsContent value="marca">
          {tenant ? (
            <TenantBrandingForm
              tenantId={tenantId}
              tenant={tenant}
              onUpdated={(updatedTenant) => {
                setTenant(updatedTenant);
                setTenantName(updatedTenant.name);
                setTenantStatus(updatedTenant.status);
              }}
            />
          ) : (
            <FormPanel>
              <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                No fue posible cargar el branding actual de la empresa.
              </p>
            </FormPanel>
          )}
        </TabsContent>

        {/* ── Tab: Zona de peligro ─────────────────────────────────────── */}
        <TabsContent value="peligro">
          <div className="space-y-4">
            <Alert variant="error">
              <AlertTitle>Eliminar empresa</AlertTitle>
              <p className="mt-2 text-sm">
                Esta acción es <strong>irreversible</strong>. Se eliminará la empresa "{tenantName}"
                y todos sus datos asociados, incluyendo:
              </p>
              <ul className="mt-2 list-inside list-disc space-y-1 text-sm">
                <li>Todos los usuarios y sus credenciales</li>
                <li>Todos los registros de facturación</li>
                <li>Todos los histórico de operaciones</li>
                <li>El schema completo de base de datos</li>
              </ul>
              <p className="mt-3 text-xs font-medium">
                Estado actual:{' '}
                {labelForTenantStatus(tenantStatus as TenantStatus, { form: 'singular' })}
              </p>
            </Alert>

            <Button
              type="button"
              variant="destructive"
              onClick={() => setDeleteConfirmOpen(true)}
              className="w-full md:w-auto"
            >
              Eliminar empresa permanentemente
            </Button>
          </div>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setDeleteConfirmOpen(false);
        }}
        title="Eliminar empresa"
        description={
          <>
            Esta acción es irreversible. Se eliminará la empresa <strong>{tenantName}</strong> y
            todos sus datos asociados: usuarios y credenciales, facturación, histórico operativo y
            el schema completo de base de datos.
          </>
        }
        confirmation={{
          text: tenantName,
          matchAnnouncement: 'El nombre coincide. Ya puedes eliminar la empresa.',
          helperText:
            'Escribe el nombre de la empresa tal como aparece, respetando las mayúsculas.',
        }}
        confirmLabel="Sí, eliminar empresa"
        tone="destructive"
        loading={isDeleting}
        onConfirm={() => {
          void handleDelete();
        }}
      />
    </div>
  );
}
