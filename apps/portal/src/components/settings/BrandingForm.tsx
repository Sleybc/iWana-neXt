'use client';

import { useEffect, useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Camera,
  ExternalLink,
  ImageOff,
  ImageUp,
  Info,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  ChangeSummary,
  Checkbox,
  ConfirmDialog,
  Disclosure,
  FormActionBar,
  FormField,
  FormPage,
  FormStatus,
  InfoHint,
  Input,
  SectionAccordion,
  cn,
  interactiveFocusClassName,
  Tooltip,
} from '@iwana/ui';
import {
  tenantSelfApi,
  type BrandingThemeVariant,
  type BrandingUsage,
  type TenantSelf,
  type UpdateTenantSelfBrandingDto,
} from '@/lib/api-client';
import { BRANDING_SLOT_RULES, validateBrandingFileForUpload } from '@/lib/branding-validation';
import { TenantSeal } from '@/components/layout/TenantSeal';
import { SettingsSectionPanel } from './SettingsSectionPanel';
import { BRANDING_SETTINGS_COPY, SETTINGS_SAVE_COPY } from './mod00-settings-labels';
import { invalidateSettingsSource } from './settings-cache';
import { SettingsReadOnlyNotice } from './SettingsReadOnlyNotice';

/** `id` del `h1` de la pantalla, que nombra el formulario. */
export const BRANDING_HEADING_ID = 'branding-settings-title';

const BRANDING_EVENT_NAME = 'tenant-branding-updated';

const httpsUrl = z
  .string()
  .trim()
  .url('Ingresa una URL válida.')
  .startsWith('https://', 'La URL debe usar HTTPS.')
  .max(500, 'Máximo 500 caracteres.');

const brandingSchema = z.object({
  logoLightUrl: httpsUrl.optional().or(z.literal('')),
  logoDarkUrl: httpsUrl.optional().or(z.literal('')),
  sealLightUrl: httpsUrl.optional().or(z.literal('')),
  sealDarkUrl: httpsUrl.optional().or(z.literal('')),
  faviconLightUrl: httpsUrl.optional().or(z.literal('')),
  faviconDarkUrl: httpsUrl.optional().or(z.literal('')),
  loginBackgroundLightUrl: httpsUrl.optional().or(z.literal('')),
  loginBackgroundDarkUrl: httpsUrl.optional().or(z.literal('')),
  showTenantName: z.boolean(),
  brandingProductName: z.string().trim().min(2).max(120).optional().or(z.literal('')),
  brandingSurfaceName: z.string().trim().min(2).max(120).optional().or(z.literal('')),
  brandingMetadataTitle: z.string().trim().min(4).max(180).optional().or(z.literal('')),
  brandingMetadataDescription: z.string().trim().min(12).max(300).optional().or(z.literal('')),
});

type BrandingFormValues = z.infer<typeof brandingSchema>;
type BrandingUrlField =
  | 'logoLightUrl'
  | 'logoDarkUrl'
  | 'sealLightUrl'
  | 'sealDarkUrl'
  | 'faviconLightUrl'
  | 'faviconDarkUrl'
  | 'loginBackgroundLightUrl'
  | 'loginBackgroundDarkUrl';
type BrandingAssetField =
  | 'logoLightAssetId'
  | 'logoDarkAssetId'
  | 'sealLightAssetId'
  | 'sealDarkAssetId'
  | 'faviconLightAssetId'
  | 'faviconDarkAssetId'
  | 'loginBackgroundLightAssetId'
  | 'loginBackgroundDarkAssetId';
type BrandingResolvedUrlField =
  | 'logoLightUrl'
  | 'logoDarkUrl'
  | 'sealLightUrl'
  | 'sealDarkUrl'
  | 'faviconLightUrl'
  | 'faviconDarkUrl'
  | 'loginBackgroundLightUrl'
  | 'loginBackgroundDarkUrl';

interface BrandingFormProps {
  profile: TenantSelf;
  canEdit: boolean;
  onUpdated: (updated: TenantSelf) => void;
}

interface BrandingVariantConfig {
  themeVariant: BrandingThemeVariant;
  label: string;
  urlField: BrandingUrlField;
  assetField: BrandingAssetField;
  resolvedUrlField: BrandingResolvedUrlField;
  placeholder: string;
}

interface BrandingGroupConfig {
  usage: BrandingUsage;
  title: string;
  description: string;
  guidance: string;
  widePreview?: boolean;
  variants: [BrandingVariantConfig, BrandingVariantConfig];
}

type BrandingEventDetail = Pick<
  TenantSelf,
  | 'name'
  | 'showTenantName'
  | 'logoLightUrl'
  | 'logoDarkUrl'
  | 'sealLightUrl'
  | 'sealDarkUrl'
  | 'faviconLightUrl'
  | 'faviconDarkUrl'
  | 'loginBackgroundLightUrl'
  | 'loginBackgroundDarkUrl'
  | 'brandingProductName'
  | 'brandingSurfaceName'
  | 'brandingMetadataTitle'
  | 'brandingMetadataDescription'
>;

const TEXT_FIELDS = [
  ['brandingProductName', 'Nombre comercial'],
  ['brandingSurfaceName', 'Nombre del portal'],
  ['brandingMetadataTitle', 'Título en navegador'],
  ['brandingMetadataDescription', 'Descripción pública'],
] as const;

const BRANDING_GROUPS: BrandingGroupConfig[] = [
  {
    usage: 'seal',
    title: 'Sello compacto',
    description: 'Menú lateral y espacios compactos.',
    guidance: BRANDING_SLOT_RULES.seal.helpText,
    variants: [
      {
        themeVariant: 'light',
        label: 'Variante clara',
        urlField: 'sealLightUrl',
        assetField: 'sealLightAssetId',
        resolvedUrlField: 'sealLightUrl',
        placeholder: 'https://cdn.tuempresa.co/seal-light.svg',
      },
      {
        themeVariant: 'dark',
        label: 'Variante oscura',
        urlField: 'sealDarkUrl',
        assetField: 'sealDarkAssetId',
        resolvedUrlField: 'sealDarkUrl',
        placeholder: 'https://cdn.tuempresa.co/seal-dark.svg',
      },
    ],
  },
  {
    usage: 'logo',
    title: 'Logo horizontal',
    description: BRANDING_SETTINGS_COPY.logoDescription,
    guidance: BRANDING_SLOT_RULES.logo.helpText,
    variants: [
      {
        themeVariant: 'light',
        label: 'Variante clara',
        urlField: 'logoLightUrl',
        assetField: 'logoLightAssetId',
        resolvedUrlField: 'logoLightUrl',
        placeholder: 'https://cdn.tuempresa.co/logo-light.svg',
      },
      {
        themeVariant: 'dark',
        label: 'Variante oscura',
        urlField: 'logoDarkUrl',
        assetField: 'logoDarkAssetId',
        resolvedUrlField: 'logoDarkUrl',
        placeholder: 'https://cdn.tuempresa.co/logo-dark.svg',
      },
    ],
  },
  {
    usage: 'favicon',
    title: 'Favicon',
    description: 'Pestaña del navegador.',
    guidance: BRANDING_SLOT_RULES.favicon.helpText,
    variants: [
      {
        themeVariant: 'light',
        label: 'Variante clara',
        urlField: 'faviconLightUrl',
        assetField: 'faviconLightAssetId',
        resolvedUrlField: 'faviconLightUrl',
        placeholder: 'https://cdn.tuempresa.co/favicon-light.svg',
      },
      {
        themeVariant: 'dark',
        label: 'Variante oscura',
        urlField: 'faviconDarkUrl',
        assetField: 'faviconDarkAssetId',
        resolvedUrlField: 'faviconDarkUrl',
        placeholder: 'https://cdn.tuempresa.co/favicon-dark.svg',
      },
    ],
  },
  {
    usage: 'login_background',
    title: 'Fondo del inicio de sesión',
    description: BRANDING_SETTINGS_COPY.loginBackgroundDescription,
    guidance: BRANDING_SLOT_RULES.login_background.helpText,
    widePreview: true,
    variants: [
      {
        themeVariant: 'light',
        label: 'Variante clara',
        urlField: 'loginBackgroundLightUrl',
        assetField: 'loginBackgroundLightAssetId',
        resolvedUrlField: 'loginBackgroundLightUrl',
        placeholder: 'https://cdn.tuempresa.co/login-bg-light.jpg',
      },
      {
        themeVariant: 'dark',
        label: 'Variante oscura',
        urlField: 'loginBackgroundDarkUrl',
        assetField: 'loginBackgroundDarkAssetId',
        resolvedUrlField: 'loginBackgroundDarkUrl',
        placeholder: 'https://cdn.tuempresa.co/login-bg-dark.jpg',
      },
    ],
  },
];

function buildDefaultValues(profile: TenantSelf): BrandingFormValues {
  return {
    logoLightUrl: profile.logoLightAssetId ? '' : (profile.logoLightUrl ?? ''),
    logoDarkUrl: profile.logoDarkAssetId ? '' : (profile.logoDarkUrl ?? ''),
    sealLightUrl: profile.sealLightAssetId ? '' : (profile.sealLightUrl ?? ''),
    sealDarkUrl: profile.sealDarkAssetId ? '' : (profile.sealDarkUrl ?? ''),
    faviconLightUrl: profile.faviconLightAssetId ? '' : (profile.faviconLightUrl ?? ''),
    faviconDarkUrl: profile.faviconDarkAssetId ? '' : (profile.faviconDarkUrl ?? ''),
    loginBackgroundLightUrl: profile.loginBackgroundLightAssetId
      ? ''
      : (profile.loginBackgroundLightUrl ?? ''),
    loginBackgroundDarkUrl: profile.loginBackgroundDarkAssetId
      ? ''
      : (profile.loginBackgroundDarkUrl ?? ''),
    showTenantName: profile.showTenantName,
    brandingProductName: profile.brandingProductName ?? '',
    brandingSurfaceName: profile.brandingSurfaceName ?? '',
    brandingMetadataTitle: profile.brandingMetadataTitle ?? '',
    brandingMetadataDescription: profile.brandingMetadataDescription ?? '',
  };
}

/** Lo que guarda el botón. Las imágenes subidas no entran: se guardan al subirlas. */
function buildBrandingChanges(profile: TenantSelf, values: BrandingFormValues) {
  const changes: Array<{ id: string; label: string; before: string; after: string }> = [];

  for (const group of BRANDING_GROUPS) {
    for (const variant of group.variants) {
      const hasAsset = Boolean(profile[variant.assetField]);
      const currentUrl = hasAsset ? '' : (profile[variant.resolvedUrlField] ?? '');
      const nextUrl = values[variant.urlField]?.trim() ?? '';
      if (nextUrl === currentUrl) continue;
      changes.push({
        id: variant.urlField,
        label: `${group.title}, ${variant.label.toLowerCase()}`,
        before:
          hasAsset || profile[variant.resolvedUrlField] ? BRANDING_SETTINGS_COPY.currentImage : '',
        after: nextUrl,
      });
    }
  }

  for (const [field, label] of TEXT_FIELDS) {
    const before = normalizeOptionalText(profile[field]);
    const after = normalizeOptionalText(values[field]);
    if (before !== after) changes.push({ id: field, label, before, after });
  }

  if (values.showTenantName !== profile.showTenantName) {
    changes.push({
      id: 'showTenantName',
      label: BRANDING_SETTINGS_COPY.showTenantNameChange,
      before: profile.showTenantName ? 'Sí' : 'No',
      after: values.showTenantName ? 'Sí' : 'No',
    });
  }

  return changes;
}

function emitBrandingUpdated(updated: TenantSelf): void {
  window.dispatchEvent(
    new CustomEvent<BrandingEventDetail>(BRANDING_EVENT_NAME, {
      detail: {
        name: updated.name,
        showTenantName: updated.showTenantName,
        logoLightUrl: updated.logoLightUrl,
        logoDarkUrl: updated.logoDarkUrl,
        sealLightUrl: updated.sealLightUrl,
        sealDarkUrl: updated.sealDarkUrl,
        faviconLightUrl: updated.faviconLightUrl,
        faviconDarkUrl: updated.faviconDarkUrl,
        loginBackgroundLightUrl: updated.loginBackgroundLightUrl,
        loginBackgroundDarkUrl: updated.loginBackgroundDarkUrl,
        brandingProductName: updated.brandingProductName,
        brandingSurfaceName: updated.brandingSurfaceName,
        brandingMetadataTitle: updated.brandingMetadataTitle,
        brandingMetadataDescription: updated.brandingMetadataDescription,
      },
    }),
  );
}

function normalizeOptionalText(value: string | null | undefined): string {
  if (!value) {
    return '';
  }

  return value.trim();
}

function resolveSourceLabel(profile: TenantSelf, variant: BrandingVariantConfig): string {
  if (profile[variant.assetField]) {
    return BRANDING_SETTINGS_COPY.slotSourceUploaded;
  }

  if (profile[variant.resolvedUrlField]) {
    return BRANDING_SETTINGS_COPY.slotSourceExternalUrl;
  }

  return BRANDING_SETTINGS_COPY.slotSourceNone;
}

function resolveUsageLabel(usage: BrandingUsage): string {
  return BRANDING_GROUPS.find((group) => group.usage === usage)?.title.toLowerCase() ?? 'activo';
}

function resolveThemeLabel(themeVariant: BrandingThemeVariant): string {
  return themeVariant === 'light' ? 'variante clara' : 'variante oscura';
}

export function BrandingForm({ profile, canEdit, onUpdated }: BrandingFormProps) {
  const [serverError, setServerError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);
  const [clearingSlot, setClearingSlot] = useState<string | null>(null);
  const [isResettingBase, setIsResettingBase] = useState(false);
  const [restoreDialogOpen, setRestoreDialogOpen] = useState(false);
  const [liveMessage, setLiveMessage] = useState('');
  const [identityAccordionOpenIds, setIdentityAccordionOpenIds] = useState<Set<string>>(
    () => new Set(),
  );
  // URLs de preview que fallaron al cargar en el <img>. Se registran por URL
  // (sin probing ni fetch — decisión SEC-ENG): al cambiar la URL del slot el
  // estado de error se reinicia de forma natural porque la nueva URL no está
  // en el conjunto. El estado de error es distinto del estado vacío.
  const [failedImageUrls, setFailedImageUrls] = useState<Set<string>>(() => new Set());

  const handleImageLoadError = (url: string) => {
    setFailedImageUrls((prev) => {
      if (prev.has(url)) {
        return prev;
      }

      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  const {
    register,
    handleSubmit,
    watch,
    reset,
    resetField,
    formState: { dirtyFields, errors, isDirty, isSubmitting },
  } = useForm<BrandingFormValues>({
    resolver: zodResolver(brandingSchema),
    defaultValues: buildDefaultValues(profile),
  });

  useEffect(() => {
    reset(buildDefaultValues(profile), { keepDirtyValues: true });
  }, [profile, reset]);

  const watchedValues = watch();
  const watchedShowTenantName = watchedValues.showTenantName;
  const tenantDisplayName = profile.legalName?.trim() || profile.name;
  const watchedProductName = normalizeOptionalText(watchedValues.brandingProductName);
  const watchedSurfaceName = normalizeOptionalText(watchedValues.brandingSurfaceName);
  const watchedMetadataTitle = normalizeOptionalText(watchedValues.brandingMetadataTitle);
  const watchedMetadataDescription = normalizeOptionalText(
    watchedValues.brandingMetadataDescription,
  );
  const profileProductName = normalizeOptionalText(profile.brandingProductName);
  const profileSurfaceName = normalizeOptionalText(profile.brandingSurfaceName);
  const profileMetadataTitle = normalizeOptionalText(profile.brandingMetadataTitle);
  const profileMetadataDescription = normalizeOptionalText(profile.brandingMetadataDescription);
  const effectiveProductName = watchedProductName || profileProductName || tenantDisplayName;
  const effectiveSurfaceName = watchedSurfaceName || profileSurfaceName || 'Portal empresarial';
  const effectiveMetadataTitle =
    watchedMetadataTitle || profileMetadataTitle || `${effectiveProductName} — Portal empresarial`;
  const effectiveMetadataDescription =
    watchedMetadataDescription ||
    profileMetadataDescription ||
    `Portal empresarial para la operación de ${effectiveProductName} en iWana neXt.`;

  const identityPreview = {
    productName: effectiveProductName,
    surfaceName: effectiveSurfaceName,
    metadataTitle: effectiveMetadataTitle,
    metadataDescription: effectiveMetadataDescription,
  };

  const faviconPreviewUrl = watchedValues.faviconLightUrl?.trim() || profile.faviconLightUrl || '';

  const summaryErrorId = useId();
  const changes = buildBrandingChanges(profile, watchedValues);
  const validationError =
    Object.keys(errors).length > 0 ? BRANDING_SETTINGS_COPY.validationError : undefined;
  const blocked = changes.length === 0 ? SETTINGS_SAVE_COPY.noChanges : Boolean(validationError);

  const applyUpdatedProfile = (
    updated: TenantSelf,
    successMessage: string,
    // Subir o eliminar una imagen se guarda solo: lo demás sigue pendiente, salvo esa casilla.
    savedSlot?: BrandingUrlField,
  ) => {
    const values = buildDefaultValues(updated);
    reset(values, { keepDirtyValues: savedSlot !== undefined });
    if (savedSlot) resetField(savedSlot, { defaultValue: values[savedSlot] ?? '' });
    onUpdated(updated);
    emitBrandingUpdated(updated);
    invalidateSettingsSource('profile');
    setServerError(null);
    setSuccess(successMessage);
    setLiveMessage(successMessage);
  };

  const onSubmit = async (values: BrandingFormValues) => {
    setServerError(null);
    setSuccess(null);

    const payload: UpdateTenantSelfBrandingDto = {};

    if (dirtyFields.showTenantName) {
      payload.showTenantName = values.showTenantName;
    }

    const metadataFields: Array<
      | 'brandingProductName'
      | 'brandingSurfaceName'
      | 'brandingMetadataTitle'
      | 'brandingMetadataDescription'
    > = [
      'brandingProductName',
      'brandingSurfaceName',
      'brandingMetadataTitle',
      'brandingMetadataDescription',
    ];

    for (const field of metadataFields) {
      if (!dirtyFields[field]) {
        continue;
      }

      const nextValue = values[field]?.trim() ?? '';
      payload[field] = nextValue === '' ? null : nextValue;
    }

    for (const group of BRANDING_GROUPS) {
      for (const variant of group.variants) {
        const isFieldDirty = Boolean(dirtyFields[variant.urlField]);
        if (!isFieldDirty) {
          continue;
        }

        const nextValue = values[variant.urlField]?.trim() ?? '';
        const hasCurrentAsset = Boolean(profile[variant.assetField]);
        const hasCurrentResolvedUrl = Boolean(profile[variant.resolvedUrlField]);

        if (nextValue) {
          payload[variant.urlField] = nextValue;
          payload[variant.assetField] = null;
          continue;
        }

        if (!hasCurrentAsset && hasCurrentResolvedUrl) {
          payload[variant.urlField] = null;
          payload[variant.assetField] = null;
        }
      }
    }

    if (Object.keys(payload).length === 0) {
      setSuccess('No hay cambios pendientes por guardar.');
      setLiveMessage('No hay cambios pendientes por guardar.');
      return;
    }

    try {
      const updated = await tenantSelfApi.updateBranding(payload);
      applyUpdatedProfile(updated, 'La marca se actualizó correctamente.');
    } catch {
      const errorMessage = 'No fue posible guardar la marca. Intenta de nuevo.';
      setServerError(errorMessage);
      setLiveMessage(errorMessage);
    }
  };

  const handleUpload = async (
    usage: BrandingUsage,
    themeVariant: BrandingThemeVariant,
    file: File | undefined,
  ) => {
    if (!file) {
      return;
    }

    const slotKey = `${usage}-${themeVariant}`;
    setServerError(null);
    setSuccess(null);
    setLiveMessage(`Subiendo ${resolveUsageLabel(usage)} en ${resolveThemeLabel(themeVariant)}.`);

    const validationError = await validateBrandingFileForUpload(file, usage);
    if (validationError) {
      setServerError(validationError);
      setLiveMessage(validationError);
      return;
    }

    setUploadingSlot(slotKey);

    try {
      await tenantSelfApi.uploadBrandingAsset({ usage, themeVariant, file });
      const updated = await tenantSelfApi.getProfile();
      const slot = BRANDING_GROUPS.find((group) => group.usage === usage)?.variants.find(
        (variant) => variant.themeVariant === themeVariant,
      );
      applyUpdatedProfile(updated, 'El activo se subió y asignó correctamente.', slot?.urlField);
    } catch {
      const errorMessage =
        'No fue posible subir el activo. Revisa los requisitos del archivo y vuelve a intentar.';
      setServerError(errorMessage);
      setLiveMessage(errorMessage);
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleClearSlot = async (variant: BrandingVariantConfig) => {
    const slotKey = `${variant.urlField}-clear`;
    setServerError(null);
    setSuccess(null);
    setClearingSlot(slotKey);

    try {
      const updated = await tenantSelfApi.updateBranding({
        [variant.urlField]: null,
        [variant.assetField]: null,
      } as UpdateTenantSelfBrandingDto);
      applyUpdatedProfile(
        updated,
        `Se eliminó la imagen de ${variant.label.toLowerCase()}.`,
        variant.urlField,
      );
    } catch {
      const errorMessage = 'No fue posible eliminar la imagen de esta variante.';
      setServerError(errorMessage);
      setLiveMessage(errorMessage);
    } finally {
      setClearingSlot(null);
    }
  };

  const handleRestoreBaseBranding = async () => {
    setServerError(null);
    setSuccess(null);
    setIsResettingBase(true);

    const basePayload: UpdateTenantSelfBrandingDto = {
      logoLightUrl: null,
      logoLightAssetId: null,
      logoDarkUrl: null,
      logoDarkAssetId: null,
      sealLightUrl: null,
      sealLightAssetId: null,
      sealDarkUrl: null,
      sealDarkAssetId: null,
      faviconLightUrl: null,
      faviconLightAssetId: null,
      faviconDarkUrl: null,
      faviconDarkAssetId: null,
      loginBackgroundLightUrl: null,
      loginBackgroundLightAssetId: null,
      loginBackgroundDarkUrl: null,
      loginBackgroundDarkAssetId: null,
      brandingProductName: null,
      brandingSurfaceName: null,
      brandingMetadataTitle: null,
      brandingMetadataDescription: null,
    };

    try {
      const updated = await tenantSelfApi.updateBranding(basePayload);
      applyUpdatedProfile(updated, 'La marca base se restauró correctamente.');
      setRestoreDialogOpen(false);
    } catch {
      const errorMessage = 'No fue posible restaurar la marca base.';
      setServerError(errorMessage);
      setLiveMessage(errorMessage);
    } finally {
      setIsResettingBase(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </div>

      <FormStatus
        status={serverError ? 'error' : success ? 'success' : 'idle'}
        message={
          serverError ? (
            <>
              <span>No fue posible actualizar la marca.</span> <span>{serverError}</span>
            </>
          ) : success ? (
            <>
              <span>Marca actualizada.</span> <span>{success}</span>
            </>
          ) : undefined
        }
      />

      {!canEdit && <SettingsReadOnlyNotice />}

      <FormPage
        labelledBy={BRANDING_HEADING_ID}
        dirty={changes.length > 0}
        busy={isSubmitting}
        onSubmit={handleSubmit(onSubmit)}
        actions={
          canEdit ? (
            <FormActionBar
              pinned={changes.length > 0}
              message={SETTINGS_SAVE_COPY.unsaved(changes.length)}
              blocked={blocked}
              summary={
                <ChangeSummary
                  items={changes}
                  effect={BRANDING_SETTINGS_COPY.saveEffect}
                  error={validationError}
                  errorId={summaryErrorId}
                />
              }
              primary={
                <Button
                  type="submit"
                  variant="primary"
                  loading={isSubmitting}
                  {...(validationError ? { 'aria-describedby': summaryErrorId } : {})}
                >
                  <Save className="h-4 w-4" aria-hidden="true" />
                  Guardar marca
                </Button>
              }
            />
          ) : null
        }
      >
        <SettingsSectionPanel
          title="Identidad visual"
          description={BRANDING_SETTINGS_COPY.formDescription}
          toolbar={
            canEdit ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setRestoreDialogOpen(true)}
                disabled={!canEdit || isSubmitting || isResettingBase}
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Restaurar marca base
              </Button>
            ) : null
          }
        >
          <div className="space-y-6">
            <section className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                  Activos visuales
                </h3>
                <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  Define las imágenes que verá tu empresa en el portal.
                </p>
                <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {BRANDING_SETTINGS_COPY.uploadEffect} {BRANDING_SETTINGS_COPY.saveEffect}
                </p>
                <p
                  id="branding-source-precedence"
                  className="mt-2 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                >
                  {BRANDING_SETTINGS_COPY.slotPrecedenceHint}
                </p>
              </div>

              <div
                data-testid="branding-assets-grid"
                className="grid grid-cols-1 gap-4 @xl/settings:grid-cols-2 @5xl/settings:grid-cols-4"
              >
                {BRANDING_GROUPS.map((group) => (
                  <Card
                    key={group.usage}
                    variant="soft"
                    density="compact"
                    className="flex h-full flex-col"
                  >
                    <CardContent className="flex flex-1 flex-col gap-4">
                      <div className="min-h-24 space-y-2">
                        <div>
                          <h4 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                            {group.title}
                          </h4>
                          <p
                            id={`${group.usage}-description`}
                            className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
                          >
                            {group.description}
                          </p>
                        </div>

                        <div id={`${group.usage}-guidance`}>
                          <Disclosure summary="Requisitos">
                            <p className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                              {group.guidance}
                            </p>
                          </Disclosure>
                        </div>
                      </div>

                      <div className="space-y-4">
                        {group.variants.map((variant) => {
                          const slotKey = `${group.usage}-${variant.themeVariant}`;
                          const fieldError = errors[variant.urlField];
                          const previewUrl =
                            watchedValues[variant.urlField]?.trim() ||
                            profile[variant.resolvedUrlField] ||
                            '';
                          const isSlotUploading = uploadingSlot === slotKey;
                          const isSlotClearing = clearingSlot === `${variant.urlField}-clear`;
                          const hasConfiguredValue = Boolean(
                            previewUrl ||
                            profile[variant.assetField] ||
                            profile[variant.resolvedUrlField],
                          );
                          const assetDirectory =
                            previewUrl.substring(0, previewUrl.lastIndexOf('/') + 1) || '/';
                          const slotSourceId = `${slotKey}-source`;
                          const slotStatusId = `${slotKey}-status`;
                          const slotGuidanceId = `${group.usage}-guidance`;
                          const slotDescriptionId = `${group.usage}-description`;

                          return (
                            <Card
                              key={slotKey}
                              variant="outline"
                              density="compact"
                              busy={isSlotUploading}
                            >
                              <CardContent className="space-y-3">
                                <div>
                                  <div className="flex items-center justify-between gap-2">
                                    <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                                      {variant.label}
                                    </p>
                                    <Badge
                                      className="shrink-0"
                                      aria-label={`${BRANDING_SETTINGS_COPY.slotSourcePrefix}${resolveSourceLabel(profile, variant)}`}
                                    >
                                      {resolveSourceLabel(profile, variant)}
                                    </Badge>
                                  </div>
                                  <p id={slotSourceId} className="sr-only">
                                    {BRANDING_SETTINGS_COPY.slotSourcePrefix}
                                    {resolveSourceLabel(profile, variant)}
                                  </p>
                                  <p id={slotStatusId} className="sr-only">
                                    {isSlotUploading
                                      ? `Subiendo ${group.title.toLowerCase()} en ${variant.label.toLowerCase()}.`
                                      : `Estado actual: ${resolveSourceLabel(profile, variant)}.`}
                                  </p>
                                </div>

                                <label
                                  htmlFor={`${slotKey}-file`}
                                  tabIndex={canEdit ? 0 : -1}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter' || event.key === ' ') {
                                      event.preventDefault();
                                      document.getElementById(`${slotKey}-file`)?.click();
                                    }
                                  }}
                                  className={cn(
                                    'group relative block cursor-pointer overflow-hidden rounded-2xl border-2 border-dashed border-line-control bg-white transition-colors hover:border-iwana-primary/40 dark:bg-dark-surface-3',
                                    interactiveFocusClassName,
                                  )}
                                >
                                  {previewUrl && !failedImageUrls.has(previewUrl) ? (
                                    <div className={group.widePreview ? 'h-32 p-2' : 'h-32 p-4'}>
                                      <img
                                        src={previewUrl}
                                        alt={`${group.title} ${variant.label}`}
                                        className="h-full w-full object-contain"
                                        onError={() => handleImageLoadError(previewUrl)}
                                      />
                                    </div>
                                  ) : previewUrl && failedImageUrls.has(previewUrl) ? (
                                    <div className="flex h-32 flex-col items-center justify-center gap-1 px-4 text-center">
                                      <ImageOff
                                        className="h-8 w-8 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                                        aria-hidden="true"
                                      />
                                      <p className="text-xs font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                        {BRANDING_SETTINGS_COPY.slotImageLoadErrorTitle}
                                      </p>
                                      <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                        {BRANDING_SETTINGS_COPY.slotImageLoadErrorDescription}
                                      </p>
                                    </div>
                                  ) : (
                                    <div className="flex h-32 flex-col items-center justify-center gap-2 text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                      <ImageUp className="h-8 w-8" aria-hidden="true" />
                                      <span className="text-xs">Subir imagen</span>
                                    </div>
                                  )}

                                  {canEdit && (
                                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 rounded-lg bg-black/45 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:hidden">
                                      <Camera className="h-5 w-5 text-white" aria-hidden="true" />
                                      <span className="text-xs font-medium text-white">
                                        {previewUrl ? 'Cambiar imagen' : 'Seleccionar archivo'}
                                      </span>
                                    </div>
                                  )}

                                  {canEdit && previewUrl && !isSlotUploading && (
                                    <span className="hidden min-h-11 items-center justify-center gap-2 border-t border-line px-3 text-sm font-semibold text-iwana-primary dark:text-iwana-primary-200 [@media(hover:none)]:flex">
                                      <Camera className="h-4 w-4" aria-hidden="true" />
                                      Cambiar imagen
                                    </span>
                                  )}

                                  {isSlotUploading && (
                                    <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-white/80 text-sm text-iwana-neutral-700 dark:bg-dark-surface-2/80 dark:text-iwana-neutral-300">
                                      Subiendo…
                                    </div>
                                  )}
                                </label>

                                <input
                                  id={`${slotKey}-file`}
                                  type="file"
                                  accept={BRANDING_SLOT_RULES[group.usage].allowedMimes.join(',')}
                                  disabled={
                                    !canEdit || isSubmitting || isSlotUploading || isSlotClearing
                                  }
                                  className="sr-only"
                                  aria-label={`Subir archivo para ${group.title}, ${variant.label.toLowerCase()}`}
                                  aria-describedby={`${slotDescriptionId} ${slotGuidanceId} ${slotSourceId} ${slotStatusId} branding-source-precedence`}
                                  onChange={(event) => {
                                    const selectedFile = event.target.files?.[0];
                                    void handleUpload(
                                      group.usage,
                                      variant.themeVariant,
                                      selectedFile,
                                    );
                                    event.currentTarget.value = '';
                                  }}
                                />

                                {previewUrl ? (
                                  <Tooltip label="Abrir el enlace en el navegador" side="top">
                                    <a
                                      href={assetDirectory}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      aria-label={`Abrir el enlace en el navegador para ${group.title}, ${variant.label.toLowerCase()}`}
                                      className="flex min-h-11 items-center gap-1.5 overflow-hidden rounded-md border border-line-subtle bg-white px-3 py-2 text-xs text-iwana-neutral-700 transition-colors hover:text-iwana-primary dark:bg-dark-surface-2 dark:text-iwana-neutral-400 dark:hover:text-iwana-primary-300"
                                    >
                                      <ExternalLink
                                        className="h-3.5 w-3.5 shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span
                                        aria-hidden="true"
                                        className="hidden shrink-0 [@media(hover:none)]:inline"
                                      >
                                        Abrir enlace
                                      </span>
                                      <span className="min-w-0 truncate font-mono">
                                        {assetDirectory}
                                      </span>
                                    </a>
                                  </Tooltip>
                                ) : null}

                                <Input
                                  id={variant.urlField}
                                  label={`URL HTTPS para ${group.title.toLowerCase()} · ${variant.label.toLowerCase()}`}
                                  placeholder={variant.placeholder}
                                  // [BLOQUEO-DS] reserva dos líneas de etiqueta para alinear los campos entre tarjetas (CA de alineación); sin receta en el contrato.
                                  containerClassName="[&>label]:flex [&>label]:min-h-10 [&>label]:items-start"
                                  disabled={!canEdit || isSubmitting || isSlotUploading}
                                  error={
                                    typeof fieldError?.message === 'string'
                                      ? fieldError.message
                                      : undefined
                                  }
                                  aria-describedby={`${variant.urlField}-error ${slotDescriptionId} ${slotGuidanceId} branding-source-precedence`}
                                  {...register(variant.urlField)}
                                />

                                <div className="flex justify-end">
                                  <Button
                                    type="button"
                                    variant="softDestructive"
                                    size="sm"
                                    onClick={() => void handleClearSlot(variant)}
                                    disabled={
                                      !canEdit ||
                                      !hasConfiguredValue ||
                                      isSlotClearing ||
                                      isSubmitting
                                    }
                                    loading={isSlotClearing}
                                  >
                                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                                    Eliminar imagen
                                  </Button>
                                </div>
                              </CardContent>
                            </Card>
                          );
                        })}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>

            <Card variant="soft" density="compact">
              <CardContent className="space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                    Vista previa de navegación y pestaña
                  </h3>
                  <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    Revisa cómo se verá la marca en el menú lateral y en la pestaña del navegador.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 @xl/settings:grid-cols-2">
                  <Card variant="outline" density="compact" className="flex h-full flex-col">
                    <CardContent className="flex flex-1 flex-col">
                      <p className="mb-3 portal-eyebrow-muted">Vista previa de navegación</p>
                      <div className="flex min-h-22 flex-1 items-center rounded-2xl border border-line bg-iwana-surface-soft px-3 py-3 dark:bg-dark-surface-3">
                        <div className="flex min-h-12 w-fit items-center gap-3 rounded-2xl border border-line bg-white px-3 py-2 dark:bg-dark-surface-2">
                          <TenantSeal
                            sealLightUrl={
                              watchedValues.sealLightUrl?.trim() || profile.sealLightUrl
                            }
                            sealDarkUrl={watchedValues.sealDarkUrl?.trim() || profile.sealDarkUrl}
                            name={identityPreview.productName}
                            size="sm"
                          />
                          {watchedShowTenantName && (
                            <span className="max-w-[180px] truncate text-sm font-bold text-iwana-primary dark:text-white">
                              {identityPreview.productName}
                            </span>
                          )}
                        </div>
                      </div>
                    </CardContent>
                  </Card>

                  <Card variant="outline" density="compact" className="flex h-full flex-col">
                    <CardContent className="flex flex-1 flex-col">
                      <p className="mb-3 portal-eyebrow-muted">Vista previa de pestaña</p>
                      <div className="flex min-h-22 flex-1 items-center rounded-2xl border border-line bg-iwana-surface-soft px-3 py-3 dark:bg-dark-surface-3">
                        <div className="flex min-h-12 min-w-0 max-w-full items-center gap-2 rounded-2xl border border-line bg-white px-3 py-2 dark:bg-dark-surface-2">
                          <div className="h-8 w-8 shrink-0 overflow-hidden rounded-md bg-white dark:bg-dark-surface-2">
                            {faviconPreviewUrl ? (
                              failedImageUrls.has(faviconPreviewUrl) ? (
                                <ImageOff
                                  className="h-full w-full p-1 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                                  aria-label={BRANDING_SETTINGS_COPY.slotImageLoadErrorTitle}
                                />
                              ) : (
                                <img
                                  src={faviconPreviewUrl}
                                  alt={BRANDING_SETTINGS_COPY.faviconAlt}
                                  className="h-full w-full object-contain"
                                  onError={() => handleImageLoadError(faviconPreviewUrl)}
                                />
                              )
                            ) : (
                              <TenantSeal
                                sealLightUrl={
                                  watchedValues.sealLightUrl?.trim() || profile.sealLightUrl
                                }
                                sealDarkUrl={
                                  watchedValues.sealDarkUrl?.trim() || profile.sealDarkUrl
                                }
                                name={identityPreview.productName}
                                size="sm"
                              />
                            )}
                          </div>
                          <InfoHint
                            label="Consultar título completo de la pestaña"
                            trigger={
                              <Button
                                type="button"
                                variant="ghost"
                                size="lg"
                                className="min-w-0 text-left"
                              >
                                <span className="min-w-0 max-w-[180px] truncate">
                                  {identityPreview.metadataTitle}
                                </span>
                                <Info className="h-4 w-4" aria-hidden="true" />
                              </Button>
                            }
                          >
                            <p className="font-semibold">Título de la pestaña</p>
                            <p>{identityPreview.metadataTitle}</p>
                          </InfoHint>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </div>

                <Card variant="outline" density="compact">
                  <CardContent>
                    <Checkbox
                      disabled={!canEdit}
                      label="Mostrar nombre comercial junto al sello en el menú lateral"
                      aria-describedby="branding-show-name-description"
                      {...register('showTenantName')}
                    />
                    <p
                      id="branding-show-name-description"
                      className="mt-0.5 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                    >
                      {BRANDING_SETTINGS_COPY.showCompanyNameDescription}
                    </p>
                  </CardContent>
                </Card>
              </CardContent>
            </Card>

            <SectionAccordion
              variant="card"
              openIds={identityAccordionOpenIds}
              onOpenIdsChange={(ids) => setIdentityAccordionOpenIds(new Set(ids))}
              items={[
                {
                  id: 'identity-metadata',
                  label: 'Nombres e identidad',
                  description: BRANDING_SETTINGS_COPY.identitySectionDescription,
                  children: (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 gap-4 @xl/settings:grid-cols-2">
                        <FormField
                          label="Nombre comercial"
                          hint={BRANDING_SETTINGS_COPY.productHelperText}
                          {...(typeof errors.brandingProductName?.message === 'string'
                            ? { error: errors.brandingProductName.message }
                            : {})}
                        >
                          <Input
                            placeholder="Ej: ISP Demo"
                            disabled={!canEdit || isSubmitting}
                            {...register('brandingProductName')}
                          />
                        </FormField>
                        <FormField
                          label="Nombre del portal"
                          hint={'Se muestra en el acceso público como nombre del portal.'}
                          {...(typeof errors.brandingSurfaceName?.message === 'string'
                            ? { error: errors.brandingSurfaceName.message }
                            : {})}
                        >
                          <Input
                            placeholder="Ej: Portal empresarial"
                            disabled={!canEdit || isSubmitting}
                            {...register('brandingSurfaceName')}
                          />
                        </FormField>
                        <FormField
                          label="Título en navegador"
                          hint={
                            'Se muestra como título en la pestaña del navegador y en el inicio de sesión.'
                          }
                          {...(typeof errors.brandingMetadataTitle?.message === 'string'
                            ? { error: errors.brandingMetadataTitle.message }
                            : {})}
                        >
                          <Input
                            placeholder="Ej: ISP Demo — Portal empresarial"
                            disabled={!canEdit || isSubmitting}
                            {...register('brandingMetadataTitle')}
                          />
                        </FormField>
                        <FormField
                          label="Descripción pública"
                          hint={'Se muestra en el inicio de sesión del portal.'}
                          {...(typeof errors.brandingMetadataDescription?.message === 'string'
                            ? { error: errors.brandingMetadataDescription.message }
                            : {})}
                        >
                          <Input
                            placeholder="Ej: Portal empresarial para la operación de ISP Demo en iWana neXt."
                            disabled={!canEdit || isSubmitting}
                            {...register('brandingMetadataDescription')}
                          />
                        </FormField>
                      </div>

                      <Card variant="soft" density="compact">
                        <CardContent>
                          <dl className="grid grid-cols-1 gap-3 text-sm @xl/settings:grid-cols-2">
                            <div>
                              <dt className="portal-eyebrow-muted">Nombre comercial</dt>
                              <dd className="mt-1 font-semibold text-iwana-primary dark:text-white/90">
                                {identityPreview.productName}
                              </dd>
                            </div>
                            <div>
                              <dt className="portal-eyebrow-muted">Nombre del portal</dt>
                              <dd className="mt-1 font-semibold text-iwana-primary dark:text-white/90">
                                {identityPreview.surfaceName}
                              </dd>
                            </div>
                            <div>
                              <dt className="portal-eyebrow-muted">Título en navegador</dt>
                              <dd className="mt-1 font-medium text-iwana-primary dark:text-white/90">
                                {identityPreview.metadataTitle}
                              </dd>
                            </div>
                            <div>
                              <dt className="portal-eyebrow-muted">Descripción</dt>
                              <dd className="mt-1 text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                {identityPreview.metadataDescription}
                              </dd>
                            </div>
                          </dl>
                        </CardContent>
                      </Card>
                    </div>
                  ),
                },
              ]}
            />
          </div>
        </SettingsSectionPanel>
      </FormPage>

      <ConfirmDialog
        open={restoreDialogOpen}
        onOpenChange={setRestoreDialogOpen}
        title="Restaurar marca base"
        description="Esta acción eliminará logos, sellos, favicons, fondos y textos públicos para volver a la identidad base del portal."
        confirmLabel="Restaurar marca base"
        tone="destructive"
        loading={isResettingBase}
        onConfirm={() => void handleRestoreBaseBranding()}
      >
        <div className="space-y-4">
          <Alert variant="warning" density="compact" live="off">
            <AlertDescription className="mt-0">
              {BRANDING_SETTINGS_COPY.restoreDialogConfirmMessage}
            </AlertDescription>
          </Alert>

          <FormStatus
            status={serverError && isResettingBase === false ? 'error' : 'idle'}
            message={
              serverError && isResettingBase === false ? (
                <>
                  <span>No fue posible restaurar la marca.</span> <span>{serverError}</span>
                </>
              ) : undefined
            }
          />
        </div>
      </ConfirmDialog>
    </div>
  );
}
