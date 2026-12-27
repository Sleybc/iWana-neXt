'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Controller, useForm, type SubmitErrorHandler } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Building2, Plus, RefreshCcw } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  CheckboxCard,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FormSectionTitle,
  Input,
  Panel,
  Select,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePageSizeSelect,
  TablePager,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  PageHeader,
  useLeaveGuard,
} from '@iwana/ui';
import {
  AccessPermissionKey,
  OrganizationSiteCapability,
  OrganizationSiteType,
  type ListMeta,
  SECTION_CHANGED,
} from '@iwana/shared';
import { useAuth } from '@/components/auth/AuthProvider';
import { useSessionUser } from '@/components/auth/use-session-user';
import { usePermissions } from '@/components/access-control/permissions-context';
import {
  ApiError,
  organizationApi,
  tenantSelfApi,
  type CreateOrganizationSiteDto,
  type OrganizationCompanyBusinessHoursDay,
  type OrganizationSiteDetail,
  type OrganizationSiteSummary,
  type TenantSelf,
  type TenantSelfSettings,
  type UpdateOrganizationSiteDto,
} from '@/lib/api-client';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { CompanyProfileForm } from './CompanyProfileForm';
import { OperationalSettingsForm } from './OperationalSettingsForm';
import { SettingsReadOnlyNotice } from './SettingsReadOnlyNotice';
import { OperatorContractProfileSection } from './OperatorContractProfileSection';
import {
  ORGANIZATION_SETTINGS_COPY,
  getOrganizationSiteCapabilityLabel,
  getOrganizationSiteTypeLabel,
  SECTION_CHANGED_COPY,
} from './mod00-settings-labels';
import { mergeKeys, rebaseForm, SectionChangedAlert, useSectionConflict } from './section-conflict';
import { countryOptionsWithCurrent } from './organization-settings-options';
import { invalidateSettingsSource } from './settings-cache';

const SITES_RESOURCE = { singular: 'sede', plural: 'sedes' } as const;
const SITES_NAMESPACE = 'sites';

const coordinateTokenPattern = /^[+-]?\d+(?:[.,]\d+)?$/u;

function roundCoordinate(value: number): number {
  return Number(value.toFixed(7));
}

function formatCoordinate(value: number | null): string {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return '';
  }

  return roundCoordinate(value).toString();
}

function formatCoordinatePair(latitude: number | null, longitude: number | null): string {
  if (typeof latitude !== 'number' || typeof longitude !== 'number') {
    return '';
  }

  return `${formatCoordinate(latitude)}, ${formatCoordinate(longitude)}`;
}

function parseCoordinateToken(value: string): number | null {
  const normalized = value.trim().replace(/\s+/gu, '');

  if (!coordinateTokenPattern.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized.replace(',', '.'));

  if (!Number.isFinite(parsed)) {
    return null;
  }

  return roundCoordinate(parsed);
}

function parseCoordinatePair(value: string): { latitude: number; longitude: number } | null {
  const trimmed = value.trim();

  if (!trimmed) {
    return null;
  }

  let latitudeSource: string | undefined;
  let longitudeSource: string | undefined;

  if (trimmed.includes(';')) {
    [latitudeSource, longitudeSource] = trimmed.split(';').map((part) => part.trim());
  } else {
    const pairMatch = trimmed.match(/^\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*$/u);

    if (pairMatch) {
      latitudeSource = pairMatch[1];
      longitudeSource = pairMatch[2];
    }
  }

  if (!latitudeSource || !longitudeSource) {
    return null;
  }

  const latitude = parseCoordinateToken(latitudeSource);
  const longitude = parseCoordinateToken(longitudeSource);

  if (latitude === null || longitude === null) {
    return null;
  }

  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return null;
  }

  return { latitude, longitude };
}

const siteFormSchema = z.object({
  name: z.string().trim().min(2, 'Mínimo 2 caracteres.').max(160, 'Máximo 160 caracteres.'),
  code: z.string(),
  siteType: z.nativeEnum(OrganizationSiteType),
  address: z.string().trim().max(240, 'Máximo 240 caracteres.').optional(),
  municipality: z.string().trim().max(120, 'Máximo 120 caracteres.').optional(),
  department: z.string().trim().max(120, 'Máximo 120 caracteres.').optional(),
  country: z.string().trim().length(2, 'Selecciona el país de la sede.'),
  coordinates: z
    .string()
    .trim()
    .min(1, 'Las coordenadas son requeridas.')
    .refine(
      (value) => parseCoordinatePair(value) !== null,
      'Usa el formato "latitud, longitud" o "latitud; longitud" si usas coma decimal.',
    ),
  contactName: z.string().trim().min(1, 'El nombre de contacto es requerido.').max(160),
  contactPhone: z.string().trim().min(1, 'El teléfono de contacto es requerido.').max(32),
  isPrimary: z.boolean(),
  isActive: z.boolean(),
});

type SiteFormValues = z.infer<typeof siteFormSchema>;
type PermissionsState = 'loading' | 'granted' | 'read-only' | 'denied' | 'unavailable';

const siteTypeOptions = Object.values(OrganizationSiteType).map((siteType) => ({
  value: siteType,
  label: getOrganizationSiteTypeLabel(siteType),
}));

const capabilityOptions = Object.values(OrganizationSiteCapability);
const SITE_INVALID_FOCUS_ORDER = [
  'name',
  'code',
  'siteType',
  'country',
  'coordinates',
  'contactName',
  'contactPhone',
] as const satisfies ReadonlyArray<keyof SiteFormValues>;

function mapOrganizationError(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) {
    return 'Tu sesión expiró. Inicia sesión nuevamente.';
  }
  if (error instanceof ApiError && error.status === 403) {
    return 'No tienes permisos para consultar esta sección.';
  }
  return 'No pudimos cargar la información de la empresa. Intenta nuevamente.';
}

function mapSitesError(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) {
    return 'No tienes permisos para consultar las sedes.';
  }
  return 'No pudimos cargar las sedes. Intenta nuevamente.';
}

function mapSiteSubmitError(editing: boolean, error: unknown): string {
  if (error instanceof ApiError && error.status === 409) {
    return 'Ya existe una sede con ese código. Usa uno diferente.';
  }
  return editing
    ? 'No pudimos actualizar la sede. Revisa la información e intenta nuevamente.'
    : 'No pudimos crear la sede. Revisa la información e intenta nuevamente.';
}

function createDefaultSiteFormValues(country = 'CO'): SiteFormValues {
  return {
    name: '',
    code: '',
    siteType: OrganizationSiteType.OFFICE,
    address: '',
    municipality: '',
    department: '',
    country,
    coordinates: '',
    contactName: '',
    contactPhone: '',
    isPrimary: false,
    isActive: true,
  };
}

function toSiteFormValues(site: OrganizationSiteDetail): SiteFormValues {
  return {
    name: site.name,
    code: site.code,
    siteType: site.siteType,
    address: site.address ?? '',
    municipality: site.municipality ?? '',
    department: site.department ?? '',
    country: site.country,
    coordinates: formatCoordinatePair(site.latitude, site.longitude),
    contactName: site.contactName ?? '',
    contactPhone: site.contactPhone ?? '',
    isPrimary: site.isPrimary,
    isActive: site.isActive,
  };
}

function formatSiteLocation(
  site: Pick<OrganizationSiteSummary, 'address' | 'municipality' | 'department'>,
) {
  const address = site.address?.trim() ?? '';
  const region = [site.municipality, site.department].filter(Boolean).join(', ');

  if (address) {
    return {
      primary: address,
      secondary: region || null,
    };
  }

  if (region) {
    return {
      primary: region,
      secondary: null,
    };
  }

  return {
    primary: 'Sin ubicación registrada',
    secondary: null,
  };
}

export function OrganizationSettingsClient() {
  return (
    <Suspense
      fallback={
        <div className="space-y-6">
          <PageHeader
            title={ORGANIZATION_SETTINGS_COPY.pageTitle}
            description="Cargando información de la empresa y sus sedes"
          />
          <SkeletonBlock className="h-36" />
          <SkeletonBlock className="h-80" />
        </div>
      }
    >
      <OrganizationSettingsClientInner />
    </Suspense>
  );
}

function OrganizationSettingsClientInner() {
  const { user, isLoading: authLoading } = useAuth();
  const [profile, setProfile] = useState<TenantSelf | null>(null);
  const [settings, setSettings] = useState<TenantSelfSettings | null>(null);
  const [companyHours, setCompanyHours] = useState<OrganizationCompanyBusinessHoursDay[] | null>(
    null,
  );
  const [sites, setSites] = useState<OrganizationSiteSummary[]>([]);
  const [sitesMeta, setSitesMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [draftCapabilities, setDraftCapabilities] = useState<OrganizationSiteCapability[]>([]);
  const { status: permissionsStatus, hasPermission, retry: retryPermissions } = usePermissions();
  const [isLoading, setIsLoading] = useState(true);
  const [isSitesInitialLoading, setIsSitesInitialLoading] = useState(true);
  const [isSitesRefreshing, setIsSitesRefreshing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sitesError, setSitesError] = useState<string | null>(null);
  // `error` también lo escriben las acciones sobre sedes: la lectura de la empresa se marca aparte.
  const [organizationReadFailed, setOrganizationReadFailed] = useState(false);
  const [siteDialogError, setSiteDialogError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [sitePendingDeactivation, setSitePendingDeactivation] =
    useState<OrganizationSiteSummary | null>(null);
  const [isDeactivating, setIsDeactivating] = useState(false);
  const [editingSiteId, setEditingSiteId] = useState<string | null>(null);
  const [dialogTab, setDialogTab] = useState('informacion');
  const [profileDirty, setProfileDirty] = useState(false);
  const [preferencesDirty, setPreferencesDirty] = useState(false);
  const [contractDirty, setContractDirty] = useState(false);
  const { dialog: leaveDialog } = useLeaveGuard(profileDirty || preferencesDirty || contractDirty);
  const hasLoadedSitesOnceRef = useRef(false);
  // Valor de «sede principal» con el que se abrió la edición: solo se envía si cambia.
  const initialIsPrimaryRef = useRef(false);
  // La lectura que alimenta el formulario: de ella sale también la versión que se envía.
  const loadedSiteRef = useRef<OrganizationSiteDetail | null>(null);
  const siteDialogTitleRef = useRef<HTMLHeadingElement>(null);
  const siteConflict = useSectionConflict();

  const {
    page: sitesPage,
    pageSize: sitesPageSize,
    setPage: setSitesPage,
    setPageSize: setSitesPageSize,
    setQuery: setSitesQuery,
  } = useTableQueryState({
    namespace: SITES_NAMESPACE,
    defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
  });

  // ADR-120 D-8: la lectura y la gestión de sedes salen de los permisos efectivos, sin techo de rol.
  // Sin permisos confirmados (degradado) se muestra el aviso «Permisos no confirmados»; el API sigue cerrado.
  const permissionsResolved = permissionsStatus !== 'loading';
  const permissionsState: PermissionsState =
    permissionsStatus === 'loading'
      ? 'loading'
      : permissionsStatus === 'degraded'
        ? 'unavailable'
        : hasPermission(AccessPermissionKey.ORGANIZATION_SITES_MANAGE)
          ? 'granted'
          : hasPermission(AccessPermissionKey.ORGANIZATION_SITES_READ)
            ? 'read-only'
            : 'denied';
  // `sites.read` gobierna solo la sección de sedes: el perfil y los ajustes no dependen de esa clave.
  const canRead = permissionsState !== 'denied';
  const canManageSites = permissionsState === 'granted';
  // Cada formulario decide por la clave de su `PATCH tenants/me/*`: el perfil con
  // `tenant.profile.manage` y las preferencias con `tenant.settings.manage` (gobierno de la empresa).
  const canEditProfile = hasPermission(AccessPermissionKey.TENANT_PROFILE_MANAGE);
  const canEditSettings = hasPermission(AccessPermissionKey.TENANT_SETTINGS_MANAGE);
  // Cada lectura sale solo con su clave; sin permisos confirmados se intenta y decide el API.
  const permissionsDegraded = permissionsStatus === 'degraded';
  const canReadTenant = permissionsDegraded || hasPermission(AccessPermissionKey.TENANT_READ);
  const canReadHours =
    permissionsDegraded || hasPermission(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE);
  const screenReadOnly =
    permissionsStatus === 'ready' &&
    (canReadTenant || canRead) &&
    !canEditProfile &&
    !canEditSettings &&
    !canManageSites;

  const {
    control,
    register,
    handleSubmit,
    reset,
    getValues,
    setError: setFieldError,
    setFocus,
    formState: { errors },
  } = useForm<SiteFormValues>({
    resolver: zodResolver(siteFormSchema),
    defaultValues: createDefaultSiteFormValues(),
  });

  const loadSites = useCallback(
    async (opts?: { soft?: boolean }) => {
      void opts;
      if (!canRead) {
        setSites([]);
        setSitesMeta(EMPTY_LIST_META);
        setIsSitesInitialLoading(false);
        setIsSitesRefreshing(false);
        return;
      }

      const initialLoad = !hasLoadedSitesOnceRef.current;
      if (initialLoad) setIsSitesInitialLoading(true);
      if (!initialLoad) setIsSitesRefreshing(true);

      setSitesError(null);

      try {
        const response = await organizationApi.list({
          page: sitesPage,
          limit: sitesPageSize,
        });
        const nextMeta = normalizeListMeta(response.meta, {
          dataLength: response.data.length,
          limit: sitesPageSize,
        });
        // sortableFields: [] — no inventar orden de columnas.
        const totalPages = nextMeta.totalPages ?? 0;

        if (response.data.length === 0 && sitesPage > 1 && nextMeta.total > 0) {
          setSitesQuery({ page: Math.max(1, totalPages || sitesPage - 1) }, { history: 'replace' });
          return;
        }

        setSites(response.data);
        setSitesMeta(nextMeta);
        hasLoadedSitesOnceRef.current = true;
      } catch (loadError) {
        if (initialLoad) {
          setSites([]);
          setSitesMeta(EMPTY_LIST_META);
        }
        setSitesError(mapSitesError(loadError));
      } finally {
        setIsSitesInitialLoading(false);
        setIsSitesRefreshing(false);
      }
    },
    [canRead, setSitesQuery, sitesPage, sitesPageSize],
  );

  const loadOrganization = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    setSitesError(null);
    setOrganizationReadFailed(false);

    try {
      const [profileResult, settingsResult, companyHoursResult] = await Promise.allSettled([
        canReadTenant ? tenantSelfApi.getProfile() : null,
        canReadTenant ? tenantSelfApi.getSettings() : null,
        // El mismo horario que carga Calendario; sin permiso, la sección PQR omite los días hábiles.
        canReadHours ? organizationApi.getCompanyHours() : null,
      ]);
      setCompanyHours(companyHoursResult.status === 'fulfilled' ? companyHoursResult.value : null);

      let sectionError: string | null = null;

      if (profileResult.status === 'fulfilled') {
        setProfile(profileResult.value);
      } else {
        sectionError = mapOrganizationError(profileResult.reason);
      }

      if (settingsResult.status === 'fulfilled') {
        setSettings(settingsResult.value);
      } else if (!sectionError) {
        sectionError = mapOrganizationError(settingsResult.reason);
      }

      if (sectionError) {
        setError(sectionError);
        setOrganizationReadFailed(true);
      }
    } catch (loadError) {
      setError(mapOrganizationError(loadError));
      setOrganizationReadFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, [canReadHours, canReadTenant]);

  // Con cambios sin guardar la empresa no se recarga sola: queda «Reintentar».
  const organizationUser = useSessionUser(
    user,
    organizationReadFailed && !profileDirty && !preferencesDirty && !contractDirty,
  );
  const sitesUser = useSessionUser(user, sitesError !== null);

  useEffect(() => {
    if (authLoading) {
      return;
    }

    if (!organizationUser) {
      setIsLoading(false);
      setError('No pudimos validar tu sesión. Inicia sesión de nuevo.');
      return;
    }

    if (!permissionsResolved) {
      return;
    }

    void loadOrganization();
  }, [authLoading, loadOrganization, organizationUser, permissionsResolved]);

  useEffect(() => {
    if (authLoading || isLoading || !sitesUser || !canRead) {
      return;
    }

    void loadSites({ soft: true });
  }, [authLoading, canRead, isLoading, loadSites, sitesUser]);

  function openCreateDialog() {
    setSitePendingDeactivation(null);
    setEditingSiteId(null);
    setSiteDialogError(null);
    loadedSiteRef.current = null;
    siteConflict.clear();
    reset(createDefaultSiteFormValues(profile?.countryCode ?? settings?.country ?? 'CO'));
    setDraftCapabilities([]);
    setDialogTab('informacion');
    setIsDialogOpen(true);
  }

  async function openEditDialog(siteId: string) {
    setError(null);
    setFeedback(null);
    setSiteDialogError(null);
    setSitePendingDeactivation(null);

    try {
      const site = await organizationApi.get(siteId);
      setEditingSiteId(site.id);
      initialIsPrimaryRef.current = site.isPrimary;
      loadedSiteRef.current = site;
      siteConflict.clear();
      reset(toSiteFormValues(site));
      setDraftCapabilities(site.capabilities);
      setDialogTab('informacion');
      setIsDialogOpen(true);
    } catch (loadError) {
      setError(mapSitesError(loadError));
    }
  }

  function handleDialogOpenChange(open: boolean) {
    setIsDialogOpen(open);
    setSiteDialogError(null);

    if (!open) {
      loadedSiteRef.current = null;
      siteConflict.clear();
      setDialogTab('informacion');
    }
  }

  async function loadCurrentSite() {
    const base = loadedSiteRef.current;
    if (!base) return;
    const latest = await organizationApi.get(base.id);
    // El diálogo se cerró o cambió de sede mientras llegaba la respuesta.
    if (loadedSiteRef.current !== base) return;

    rebaseForm({ getValues, reset }, toSiteFormValues(base), toSiteFormValues(latest));
    setDraftCapabilities((current) => mergeKeys(base.capabilities, current, latest.capabilities));
    loadedSiteRef.current = latest;
    initialIsPrimaryRef.current = latest.isPrimary;
    siteDialogTitleRef.current?.focus();
  }

  async function onSubmit(values: SiteFormValues) {
    if (siteConflict.hasConflict) return;
    setIsSaving(true);
    setError(null);
    setFeedback(null);
    setSiteDialogError(null);

    // La sede puede cerrarse o cambiar mientras se guarda: la respuesta ya no es de este diálogo.
    const loadedSite = loadedSiteRef.current;
    const dialogChanged = () => loadedSiteRef.current !== loadedSite;

    try {
      const coordinates = parseCoordinatePair(values.coordinates);

      if (!coordinates) {
        setFieldError('coordinates', {
          type: 'manual',
          message: 'Usa el formato "latitud, longitud" o "latitud; longitud" si usas coma decimal.',
        });
        return;
      }

      const payload: CreateOrganizationSiteDto = {
        name: values.name.trim(),
        siteType: values.siteType,
        capabilities: draftCapabilities,
        address: values.address?.trim() || null,
        municipality: values.municipality?.trim() || null,
        department: values.department?.trim() || null,
        country: values.country.trim().toUpperCase(),
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
        contactName: values.contactName,
        contactPhone: values.contactPhone,
        isPrimary: values.isPrimary,
        isActive: values.isActive,
      };

      if (editingSiteId) {
        // Con acceso solo a una sede, el API rechaza (403) cualquier `isPrimary`: se envía solo si cambió.
        if (values.isPrimary === initialIsPrimaryRef.current) {
          delete payload.isPrimary;
        }
        if (!loadedSite) return;
        const update: UpdateOrganizationSiteDto = {
          ...payload,
          expectedUpdatedAt: loadedSite.updatedAt,
        };
        await organizationApi.update(editingSiteId, update);
      } else {
        await organizationApi.create(payload);
      }

      if (!dialogChanged()) {
        setIsDialogOpen(false);
        setSiteDialogError(null);
      }
      invalidateSettingsSource('sites');
      setFeedback(editingSiteId ? 'Sede actualizada correctamente.' : 'Sede creada correctamente.');
      await loadSites({ soft: true });
    } catch (submitError) {
      // El 409 de edición simultánea se distingue por `code`; el otro 409 es el código repetido.
      if (dialogChanged()) {
        setError(
          loadedSite && (submitError as { code?: unknown }).code === SECTION_CHANGED
            ? SECTION_CHANGED_COPY.siteNotSaved(loadedSite.name)
            : mapSiteSubmitError(Boolean(editingSiteId), submitError),
        );
        return;
      }
      if (siteConflict.report(submitError)) return;
      setSiteDialogError(mapSiteSubmitError(Boolean(editingSiteId), submitError));
    } finally {
      setIsSaving(false);
    }
  }

  function requestSiteDeactivation(site: OrganizationSiteSummary) {
    handleDialogOpenChange(false);
    setSitePendingDeactivation(site);
  }

  function closeDeactivationDialog() {
    if (isDeactivating) {
      return;
    }

    setSitePendingDeactivation(null);
  }

  async function confirmSiteDeactivation() {
    if (!sitePendingDeactivation) {
      return;
    }

    setIsDeactivating(true);
    setError(null);
    setFeedback(null);

    try {
      await organizationApi.delete(sitePendingDeactivation.id);
      invalidateSettingsSource('sites');
      setSitePendingDeactivation(null);
      setFeedback('Sede dada de baja correctamente.');
      await loadSites({ soft: true });
    } catch (deleteError) {
      setError(mapOrganizationError(deleteError));
    } finally {
      setIsDeactivating(false);
    }
  }

  function toggleCapability(capability: OrganizationSiteCapability) {
    setDraftCapabilities((current) =>
      current.includes(capability)
        ? current.filter((item) => item !== capability)
        : [...current, capability],
    );
  }

  const onInvalid: SubmitErrorHandler<SiteFormValues> = (formErrors) => {
    setDialogTab('informacion');
    const firstField = SITE_INVALID_FOCUS_ORDER.find((field) => formErrors[field]);
    if (!firstField) {
      return;
    }

    setFocus(firstField);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => setFocus(firstField));
    });
  };

  const sitesPageCount = sitesMeta.totalPages ?? (sitesMeta.total > 0 ? 1 : 0);
  const effectiveSitesPage = sitesMeta.page ?? sitesPage;
  const { from: sitesFrom, to: sitesTo } = listPageWindow({
    page: effectiveSitesPage,
    limit: sitesMeta.limit || sitesPageSize,
    total: sitesMeta.total,
  });
  const sitesRandomAccess = sitesMeta.capabilities.randomAccess;
  const showSitesPager = !isLoading && !isSitesInitialLoading && !sitesError && sitesMeta.total > 0;
  const showSitesPageSize =
    showSitesPager && sitesRandomAccess && sitesMeta.total > Math.min(...[10, 20, 50]);
  const showSitesPanel =
    permissionsState !== 'denied' && (isSitesInitialLoading || sites.length > 0 || !sitesError);

  if (authLoading || isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={ORGANIZATION_SETTINGS_COPY.pageTitle}
          description="Cargando información de la empresa y sus sedes"
        />
        <SkeletonBlock className="h-36" />
        <SkeletonBlock className="h-80" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={ORGANIZATION_SETTINGS_COPY.pageTitle}
          description="Sesión no disponible"
        />
        <Alert variant="error">
          <AlertTitle>No fue posible abrir la vista</AlertTitle>
          <AlertDescription>
            {error ?? 'Inicia sesión nuevamente para consultar esta sección.'}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title={ORGANIZATION_SETTINGS_COPY.pageTitle}
        description={ORGANIZATION_SETTINGS_COPY.pageSubtitle}
      />

      {screenReadOnly ? <SettingsReadOnlyNotice /> : null}

      {feedback ? (
        <Alert variant="success">
          <AlertTitle>Operación completada</AlertTitle>
          <AlertDescription>{feedback}</AlertDescription>
        </Alert>
      ) : null}

      {error ? (
        <Alert
          variant="error"
          action={
            <Button type="button" variant="secondary" onClick={() => void loadOrganization()}>
              <RefreshCcw aria-hidden={true} />
              Reintentar
            </Button>
          }
        >
          <AlertTitle>No fue posible completar la operación</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {profile || settings ? (
        <div className="grid min-w-0 grid-cols-1 gap-6">
          {profile ? (
            <div className="min-w-0 w-full">
              <CompanyProfileForm
                profile={profile}
                canEdit={canEditProfile}
                hideReadOnlyHint={screenReadOnly}
                onUpdated={setProfile}
                onDirtyChange={setProfileDirty}
              />
            </div>
          ) : null}

          {settings ? (
            <div className="min-w-0 w-full">
              <OperationalSettingsForm
                settings={settings}
                canEdit={canEditSettings}
                hideReadOnlyHint={screenReadOnly}
                onUpdated={setSettings}
                companyHours={companyHours}
                onDirtyChange={setPreferencesDirty}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {permissionsState !== 'loading' && permissionsState !== 'denied' ? (
        <OperatorContractProfileSection
          canEdit={canManageSites}
          hideReadOnlyHint={screenReadOnly}
          onDirtyChange={setContractDirty}
        />
      ) : null}

      {sitesError ? (
        <Alert
          variant="warning"
          {...(canRead
            ? {
                action: (
                  <Button type="button" variant="secondary" onClick={() => void loadSites()}>
                    <RefreshCcw aria-hidden={true} />
                    {ORGANIZATION_SETTINGS_COPY.retrySitesAction}
                  </Button>
                ),
              }
            : {})}
        >
          <AlertTitle>Sedes no disponibles</AlertTitle>
          <AlertDescription>{sitesError}</AlertDescription>
        </Alert>
      ) : null}

      {permissionsState === 'denied' ? (
        <Alert variant="warning">
          <AlertTitle>Sedes no disponibles</AlertTitle>
          <AlertDescription>{ORGANIZATION_SETTINGS_COPY.sitesDeniedDescription}</AlertDescription>
        </Alert>
      ) : null}

      {permissionsState === 'unavailable' ? (
        <Alert
          variant="warning"
          action={
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                retryPermissions();
                void loadOrganization();
              }}
            >
              <RefreshCcw aria-hidden={true} />
              {ORGANIZATION_SETTINGS_COPY.retryPermissionsAction}
            </Button>
          }
        >
          <AlertTitle>Permisos no confirmados</AlertTitle>
          <AlertDescription>
            {ORGANIZATION_SETTINGS_COPY.sitesPermissionsUnavailable}
          </AlertDescription>
        </Alert>
      ) : null}

      {showSitesPanel ? (
        <Panel
          id="sedes"
          className="scroll-mt-20"
          busy={isSitesRefreshing}
          title={ORGANIZATION_SETTINGS_COPY.sitesPanelTitle}
          description={ORGANIZATION_SETTINGS_COPY.sitesPanelDescription}
          {...(canManageSites && sites.length > 0 && !isSitesInitialLoading
            ? {
                actions: (
                  <Button type="button" onClick={openCreateDialog}>
                    <Plus aria-hidden={true} />
                    {ORGANIZATION_SETTINGS_COPY.createSiteAction}
                  </Button>
                ),
              }
            : {})}
        >
          {isSitesInitialLoading ? (
            <div role="status" aria-live="polite" aria-label="Cargando sedes" className="space-y-4">
              <span className="sr-only">Cargando información de la empresa y sus sedes.</span>
              <SkeletonBlock className="h-14" />
              <SkeletonBlock className="h-56" />
            </div>
          ) : sites.length === 0 && !isSitesRefreshing ? (
            <EmptyState
              variant="block"
              icon={<Building2 />}
              title={ORGANIZATION_SETTINGS_COPY.emptySitesTitle}
              message={
                canManageSites
                  ? ORGANIZATION_SETTINGS_COPY.emptySitesDescription
                  : ORGANIZATION_SETTINGS_COPY.emptySitesReadOnlyDescription
              }
              {...(canManageSites
                ? {
                    action: (
                      <Button type="button" onClick={openCreateDialog}>
                        {ORGANIZATION_SETTINGS_COPY.createFirstSiteAction}
                      </Button>
                    ),
                  }
                : {})}
            />
          ) : (
            <div className="space-y-3">
              {permissionsState === 'read-only' && !screenReadOnly ? (
                <Alert variant="primary">
                  <AlertTitle>{ORGANIZATION_SETTINGS_COPY.sitesReadOnlyNotice}</AlertTitle>
                </Alert>
              ) : null}
              <Table
                caption="Listado de sedes"
                // Con el raíl la columna no alcanza para el relleno normal y las acciones se cortan.
                className="@max-3xl/settings:[&_td]:px-2 @max-3xl/settings:[&_th]:px-2"
                busy={isSitesRefreshing}
                busyLabel="Actualizando sedes"
              >
                <TableHeader>
                  <TableRow>
                    <TableHead>Sede</TableHead>
                    <TableHead>Tipo</TableHead>
                    <TableHead>Ubicación</TableHead>
                    <TableHead>Servicios</TableHead>
                    <TableHead>Estado</TableHead>
                    {canManageSites ? <TableHead>Acciones</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sites.map((site) => {
                    const location = formatSiteLocation(site);

                    return (
                      <TableRow key={site.id}>
                        <TableCell>
                          <p className="font-medium">{site.name}</p>
                          <p className="font-mono text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            {site.code}
                          </p>
                        </TableCell>
                        <TableCell>{getOrganizationSiteTypeLabel(site.siteType)}</TableCell>
                        <TableCell>
                          <p className="font-medium">{location.primary}</p>
                          {location.secondary ? (
                            <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                              {location.secondary}
                            </p>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-2">
                            {site.capabilities.length > 0 ? (
                              site.capabilities.map((capability) => (
                                <Badge key={capability} variant="neutral">
                                  {getOrganizationSiteCapabilityLabel(capability)}
                                </Badge>
                              ))
                            ) : (
                              <span className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                {ORGANIZATION_SETTINGS_COPY.noServices}
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={site.isActive ? 'success' : 'neutral'}>
                            {site.isActive
                              ? ORGANIZATION_SETTINGS_COPY.activeStatus
                              : ORGANIZATION_SETTINGS_COPY.inactiveStatus}
                          </Badge>
                        </TableCell>
                        {canManageSites ? (
                          <TableCell>
                            <div className="flex flex-wrap justify-end gap-2">
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => void openEditDialog(site.id)}
                              >
                                {ORGANIZATION_SETTINGS_COPY.editSiteAction}
                                <span className="sr-only"> {site.name}</span>
                              </Button>
                              {site.isActive ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => requestSiteDeactivation(site)}
                                >
                                  {ORGANIZATION_SETTINGS_COPY.deactivateSiteAction}
                                  <span className="sr-only"> {site.name}</span>
                                </Button>
                              ) : null}
                            </div>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              {showSitesPager && sitesRandomAccess ? (
                <TablePager
                  page={effectiveSitesPage}
                  pageCount={Math.max(1, sitesPageCount)}
                  onPageChange={setSitesPage}
                  from={sitesFrom}
                  to={sitesTo}
                  total={sitesMeta.total}
                  resource={SITES_RESOURCE}
                  loading={isSitesRefreshing}
                  {...(showSitesPageSize
                    ? {
                        pageSizeControl: (
                          <TablePageSizeSelect
                            value={sitesPageSize}
                            onChange={setSitesPageSize}
                            disabled={isSitesRefreshing}
                          />
                        ),
                      }
                    : {})}
                />
              ) : null}
            </div>
          )}
        </Panel>
      ) : null}

      {leaveDialog}

      <Dialog open={isDialogOpen} onOpenChange={handleDialogOpenChange}>
        <DialogContent aria-labelledby="organization-site-dialog-title" size="lg">
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={handleSubmit(onSubmit, onInvalid)}
            noValidate
          >
            <DialogHeader {...(editingSiteId ? {} : { closeLabel: 'Cerrar formulario de sede' })}>
              <DialogTitle
                ref={siteDialogTitleRef}
                tabIndex={-1}
                id="organization-site-dialog-title"
              >
                {editingSiteId
                  ? ORGANIZATION_SETTINGS_COPY.editDialogTitle
                  : ORGANIZATION_SETTINGS_COPY.createDialogTitle}
              </DialogTitle>
              <DialogDescription>
                {editingSiteId
                  ? ORGANIZATION_SETTINGS_COPY.editDialogDescription
                  : ORGANIZATION_SETTINGS_COPY.createDialogDescription}
              </DialogDescription>
            </DialogHeader>
            <DialogBody className="space-y-4">
              {siteConflict.hasConflict ? (
                <SectionChangedAlert
                  {...siteConflict.alert}
                  title={SECTION_CHANGED_COPY.siteTitle}
                  onReload={() =>
                    void siteConflict.reload(loadCurrentSite, SECTION_CHANGED_COPY.siteGone)
                  }
                />
              ) : null}
              {siteDialogError ? (
                <Alert variant="error" live="assertive">
                  <AlertTitle>{ORGANIZATION_SETTINGS_COPY.siteDialogErrorTitle}</AlertTitle>
                  <AlertDescription>{siteDialogError}</AlertDescription>
                </Alert>
              ) : null}
              <Tabs size="lg" value={dialogTab} onValueChange={setDialogTab}>
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="informacion">
                    {ORGANIZATION_SETTINGS_COPY.informationTab}
                  </TabsTrigger>
                  <TabsTrigger value="servicios">
                    {ORGANIZATION_SETTINGS_COPY.servicesTab}
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="informacion" forceMount className="space-y-6">
                  <section className="space-y-4">
                    <FormSectionTitle>Datos básicos</FormSectionTitle>
                    <div className="grid gap-4 md:grid-cols-2">
                      <Input
                        size="lg"
                        id="site-name"
                        label="Nombre"
                        required
                        error={errors.name?.message}
                        containerClassName="md:col-span-2"
                        {...register('name')}
                      />
                      {editingSiteId ? (
                        <Input
                          size="lg"
                          id="site-code"
                          label="Código"
                          readOnly
                          {...register('code')}
                        />
                      ) : null}
                      <Controller
                        name="siteType"
                        control={control}
                        render={({ field }) => (
                          <Select
                            size="lg"
                            id="site-type"
                            label="Tipo de sede"
                            required
                            options={siteTypeOptions}
                            name={field.name}
                            value={field.value}
                            onChange={(event) => field.onChange(event.target.value)}
                            onBlur={field.onBlur}
                            ref={field.ref}
                            error={errors.siteType?.message ?? ''}
                          />
                        )}
                      />
                    </div>
                  </section>

                  <section className="space-y-4">
                    <div>
                      <FormSectionTitle>Ubicación y contacto del sitio</FormSectionTitle>
                      <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        Completa estos datos para ubicar la sede y dejar un contacto operativo
                        local.
                      </p>
                    </div>
                    <div className="grid gap-4 md:grid-cols-2">
                      <Controller
                        name="country"
                        control={control}
                        render={({ field }) => (
                          <Select
                            size="lg"
                            id="site-country"
                            label="País"
                            required
                            options={countryOptionsWithCurrent(field.value)}
                            value={field.value}
                            onChange={(event) => field.onChange(event.target.value)}
                            onBlur={field.onBlur}
                            ref={field.ref}
                            error={errors.country?.message ?? ''}
                          />
                        )}
                      />
                      <Input
                        size="lg"
                        id="site-address"
                        label="Dirección"
                        error={errors.address?.message}
                        containerClassName="md:col-span-2"
                        {...register('address')}
                      />
                      <Input
                        size="lg"
                        id="site-municipality"
                        label="Municipio"
                        error={errors.municipality?.message}
                        {...register('municipality')}
                      />
                      <Input
                        size="lg"
                        id="site-department"
                        label="Departamento"
                        error={errors.department?.message}
                        {...register('department')}
                      />
                      <Input
                        size="lg"
                        id="site-coordinates"
                        type="text"
                        label="Coordenadas"
                        required
                        placeholder="4.5837296, -74.4454695"
                        helperText="Usa el formato latitud, longitud. Si escribes coma decimal, separa ambos valores con punto y coma."
                        error={errors.coordinates?.message}
                        containerClassName="md:col-span-2"
                        {...register('coordinates')}
                      />
                      <Input
                        size="lg"
                        id="site-contact-name"
                        type="text"
                        label="Nombre de contacto"
                        required
                        error={errors.contactName?.message}
                        {...register('contactName')}
                      />
                      <Input
                        size="lg"
                        id="site-contact-phone"
                        type="tel"
                        label="Teléfono de contacto"
                        required
                        error={errors.contactPhone?.message}
                        {...register('contactPhone')}
                      />
                    </div>
                  </section>

                  <section className="space-y-3">
                    <FormSectionTitle>Estado de la sede</FormSectionTitle>
                    <CheckboxCard
                      label="Marcar como sede principal"
                      description="Identifica esta sede como referencia principal de la empresa."
                      {...register('isPrimary')}
                    />
                    <CheckboxCard label="Mantener activa" {...register('isActive')} />
                  </section>
                </TabsContent>

                <TabsContent value="servicios" className="space-y-4">
                  <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Selecciona los servicios que opera esta sede.
                  </p>
                  <Badge variant="neutral">
                    {draftCapabilities.length} de {capabilityOptions.length} servicios seleccionados
                  </Badge>
                  {draftCapabilities.length === 0 ? (
                    <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      Aún no has seleccionado servicios para esta sede.
                    </p>
                  ) : null}
                  <div className="grid gap-3 md:grid-cols-2">
                    {capabilityOptions.map((capability) => (
                      <CheckboxCard
                        key={capability}
                        label={getOrganizationSiteCapabilityLabel(capability)}
                        checked={draftCapabilities.includes(capability)}
                        disabled={!canManageSites}
                        onChange={() => toggleCapability(capability)}
                      />
                    ))}
                  </div>
                </TabsContent>
              </Tabs>
            </DialogBody>
            <DialogFooter>
              {siteConflict.blockedReason ? (
                <p
                  id="organization-site-save-blocked"
                  className="min-w-0 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400 max-sm:basis-full! sm:mr-auto sm:self-center"
                >
                  {siteConflict.blockedReason}
                </p>
              ) : null}
              <DialogClose asChild>
                <Button type="button" variant="ghost">
                  Cancelar
                </Button>
              </DialogClose>
              <Button
                type="submit"
                disabled={isSaving || siteConflict.hasConflict}
                {...(siteConflict.hasConflict
                  ? { 'aria-describedby': 'organization-site-save-blocked' }
                  : {})}
              >
                {editingSiteId ? 'Guardar cambios' : 'Crear sede'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={sitePendingDeactivation !== null}
        onOpenChange={(open) => {
          if (!open) {
            closeDeactivationDialog();
          }
        }}
      >
        <DialogContent aria-labelledby="organization-site-deactivate-dialog-title" size="sm">
          <DialogBody>
            <DialogTitle id="organization-site-deactivate-dialog-title">
              {sitePendingDeactivation
                ? ORGANIZATION_SETTINGS_COPY.deactivateDialogTitle(sitePendingDeactivation.name)
                : ''}
            </DialogTitle>
            <DialogDescription className="mt-1">
              {ORGANIZATION_SETTINGS_COPY.deactivateDialogDescription}
            </DialogDescription>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={isDeactivating}
              onClick={closeDeactivationDialog}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              loading={isDeactivating}
              disabled={isDeactivating}
              onClick={() => void confirmSiteDeactivation()}
            >
              {ORGANIZATION_SETTINGS_COPY.deactivateConfirmAction}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
