'use client';

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import Link from 'next/link';
import {
  Controller,
  useForm,
  type Control,
  type FieldErrors,
  type UseFormClearErrors,
  type UseFormRegister,
} from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Pencil, Plus, RefreshCcw, Save, ShieldCheck, Trash2 } from 'lucide-react';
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
  CheckboxCard,
  ConfirmDialog,
  DataList,
  DataListItem,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FormActionBar,
  Input,
  ListRow,
  OperationalSidePeek,
  Panel,
  Select,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  PageHeader,
  useLeaveGuard,
} from '@iwana/ui';
import {
  ACCESS_CONTROL_ERROR_CODES,
  ACCESS_PROFILE_PURPOSE_MAX_LENGTH,
  AccessPermissionAvailability,
  AccessPermissionKey,
  UserRole,
  accessProfilePurposeSchema,
  accessProfileRequiresPurpose,
  isAdminOnlyPermissionKey,
  isCompanyWideOnlyPermissionKey,
  SECTION_CHANGED,
  ACCESS_PROFILE_SECTION_FIELDS,
  type AccessProfileExpected,
} from '@iwana/shared';
import { useAuth } from '@/components/auth/AuthProvider';
import { usePermissions } from '@/components/access-control/permissions-context';
import {
  accessControlApi,
  ApiError,
  tenantSelfApi,
  type AccessPermissionCatalogEntry,
  type AccessPermissionsCatalog,
  type AccessProfileView,
  type CreateAccessProfileDto,
  type TenantSelfSettings,
  type UpdateAccessProfileDto,
} from '@/lib/api-client';
import { getAccessProfileDisplayName, getSystemBaseRoleLabel } from '@/lib/system-vocabulary';
import { getPortalActiveBadgeVariant } from '@/lib/portal-status-badge-rules';
import { PORTAL_TENANT_ASSIGNABLE_ROLES } from '@/lib/user-labels';
import {
  ACCESS_SETTINGS_COPY,
  SETTINGS_SAVE_COPY,
  getAccessModuleLabel,
  formatAccessCount,
  SECTION_CHANGED_COPY,
} from './mod00-settings-labels';
import { mergeKeys, rebaseForm, SectionChangedAlert, useSectionConflict } from './section-conflict';
import { invalidateSettingsSource } from './settings-cache';
import { normalize as normalizeSearchText } from './settings-search';
import { SettingsReadOnlyNotice } from './SettingsReadOnlyNotice';

const profileFormSchema = z.object({
  name: z.string().trim().min(2, 'Mínimo 2 caracteres.').max(120, 'Máximo 120 caracteres.'),
  description: z.string().trim().max(1000, 'Máximo 1000 caracteres.').optional(),
  // La categoría es informativa y opcional: '' = sin categoría.
  baseRoleConstraint: z.union([z.nativeEnum(UserRole), z.literal('')]),
  purpose: z
    .string()
    .max(
      ACCESS_PROFILE_PURPOSE_MAX_LENGTH,
      `Máximo ${ACCESS_PROFILE_PURPOSE_MAX_LENGTH} caracteres.`,
    ),
  isActive: z.boolean(),
});

type AccessControlErrorContext = 'load' | 'save' | 'delete';

type ProfileFormValues = z.infer<typeof profileFormSchema>;

type CreationDraftState = {
  sourceName: string | null;
  initialPermissionKeys: AccessPermissionKey[];
};

type NextStepBannerState = {
  origin: 'suggested' | 'scratch';
  profileName: string;
};

const roleOptions = [
  { value: '', label: ACCESS_SETTINGS_COPY.roleFieldEmptyOption },
  ...PORTAL_TENANT_ASSIGNABLE_ROLES.map((role) => ({
    value: role,
    label: getSystemBaseRoleLabel(role),
  })),
];

/** Mensaje de la finalidad: obligatoria con datos personales; si se escribe, 20 a 500 caracteres. */
function getPurposeError(rawPurpose: string, required: boolean): string | null {
  const purpose = rawPurpose.trim();
  if (!purpose) {
    return required ? ACCESS_SETTINGS_COPY.purposeRequiredError : null;
  }

  const parsed = accessProfilePurposeSchema.safeParse(purpose);
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? null);
}

/** Las claves de gobierno (`ADMIN_ONLY`) no se envían: el API las rechaza en cualquier rol de empresa. */
function sendablePermissionKeys(permissionKeys: readonly AccessPermissionKey[]) {
  return permissionKeys.filter((permissionKey) => !isAdminOnlyPermissionKey(permissionKey));
}

function ProfilePurposeField({
  id,
  control,
  clearErrors,
  errors,
  required,
}: {
  id: string;
  control: Control<ProfileFormValues>;
  clearErrors: UseFormClearErrors<ProfileFormValues>;
  errors: FieldErrors<ProfileFormValues>;
  required: boolean;
}) {
  const error = errors.purpose?.message;

  return (
    <Controller
      name="purpose"
      control={control}
      render={({ field }) => (
        <Textarea
          id={id}
          label={ACCESS_SETTINGS_COPY.purposeFieldLabel}
          requiredIndicator={required}
          helperText={
            required
              ? ACCESS_SETTINGS_COPY.purposeFieldHelpRequired
              : ACCESS_SETTINGS_COPY.purposeFieldHelpOptional
          }
          error={error}
          rows={3}
          maxLength={ACCESS_PROFILE_PURPOSE_MAX_LENGTH}
          required={required}
          name={field.name}
          value={field.value}
          onChange={(event) => {
            clearErrors('purpose');
            field.onChange(event.target.value);
          }}
          onBlur={field.onBlur}
          ref={field.ref}
        />
      )}
    />
  );
}

function ProfileIdentityFields({
  register,
  control,
  clearErrors,
  errors,
  nameInputRef,
  purposeRequired,
}: {
  register: UseFormRegister<ProfileFormValues>;
  control: Control<ProfileFormValues>;
  clearErrors: UseFormClearErrors<ProfileFormValues>;
  errors: FieldErrors<ProfileFormValues>;
  nameInputRef: MutableRefObject<HTMLInputElement | null>;
  purposeRequired: boolean;
}) {
  const nameRegister = register('name');

  return (
    <div className="space-y-4">
      <Input
        size="lg"
        id="profile-name"
        label="Nombre"
        error={errors.name?.message}
        {...nameRegister}
        ref={(element) => {
          nameRegister.ref(element);
          nameInputRef.current = element;
        }}
      />

      <Input
        size="lg"
        id="profile-description"
        label="Descripción"
        error={errors.description?.message}
        {...register('description')}
      />

      <Controller
        name="baseRoleConstraint"
        control={control}
        render={({ field }) => (
          <Select
            size="lg"
            id="profile-role"
            label={ACCESS_SETTINGS_COPY.roleFieldLabel}
            helperText={ACCESS_SETTINGS_COPY.roleFieldHelp}
            error={errors.baseRoleConstraint?.message ?? ''}
            options={roleOptions}
            name={field.name}
            value={field.value}
            onChange={(event) => field.onChange(event.target.value)}
            onBlur={field.onBlur}
            ref={field.ref}
          />
        )}
      />

      <ProfilePurposeField
        id="profile-purpose"
        control={control}
        clearErrors={clearErrors}
        errors={errors}
        required={purposeRequired}
      />

      <CheckboxCard label={ACCESS_SETTINGS_COPY.keepProfileActiveLabel} {...register('isActive')} />
    </div>
  );
}

function mapAccessControlError(
  error: unknown,
  context: AccessControlErrorContext = 'load',
): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return ACCESS_SETTINGS_COPY.sessionExpiredError;
    }
    if (error.status === 403) {
      return ACCESS_SETTINGS_COPY.forbiddenProfilesError;
    }
    if (error.code === ACCESS_CONTROL_ERROR_CODES.PERMISSION_COMPANY_WIDE_ONLY) {
      return ACCESS_SETTINGS_COPY.companyOnlyPermissionError;
    }
    if (error.code === ACCESS_CONTROL_ERROR_CODES.PERMISSION_ADMIN_ONLY) {
      return ACCESS_SETTINGS_COPY.adminOnlyPermissionError;
    }
  }

  if (context === 'save') {
    return ACCESS_SETTINGS_COPY.saveProfileError;
  }

  if (context === 'delete') {
    return ACCESS_SETTINGS_COPY.deleteProfileError;
  }

  return ACCESS_SETTINGS_COPY.loadProfilesError;
}

function mapAuthenticationPolicyError(
  error: unknown,
  fallback: string = ACCESS_SETTINGS_COPY.authPolicyLoadError,
): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return ACCESS_SETTINGS_COPY.sessionExpiredError;
    }
    if (error.status === 403) {
      return ACCESS_SETTINGS_COPY.authPolicyForbiddenError;
    }
  }

  return fallback;
}

function createDefaultProfileFormValues(): ProfileFormValues {
  return {
    name: '',
    description: '',
    baseRoleConstraint: '',
    purpose: '',
    isActive: true,
  };
}

/** Orden canónico de los 10 sugeridos (spec MOD00 §3.3; Compras y almacén va al final). */
const SYSTEM_TEMPLATE_PROFILE_ORDER: readonly UserRole[] = [
  UserRole.ADMIN,
  UserRole.NOC,
  UserRole.SUPPORT,
  UserRole.SALES,
  UserRole.TECHNICIAN,
  UserRole.ACCOUNTANT,
  UserRole.HR,
  UserRole.CONTRACTOR,
  UserRole.AUDITOR,
  UserRole.WAREHOUSE,
];

function toProfileFormValues(profile: AccessProfileView): ProfileFormValues {
  return {
    name: profile.name,
    description: profile.description ?? '',
    baseRoleConstraint: profile.baseRoleConstraint ?? '',
    purpose: profile.purpose ?? '',
    isActive: profile.isActive,
  };
}

/** Lo cargado de cada campo que se envía (§15); `null` si estaba vacío. */
function expectedProfileValues(
  base: AccessProfileView,
  changes: Omit<UpdateAccessProfileDto, 'expected'>,
): AccessProfileExpected {
  return Object.fromEntries(
    ACCESS_PROFILE_SECTION_FIELDS.filter((field) => field in changes).map((field) => [
      field,
      base[field] ?? null,
    ]),
  );
}

function ProfileRowActions({
  profile,
  onEdit,
  onDelete,
}: {
  profile: AccessProfileView;
  onEdit: (profile: AccessProfileView) => void;
  onDelete: (profile: AccessProfileView) => void;
}) {
  return (
    <div className="flex items-center justify-end gap-1">
      <Button
        type="button"
        variant="ghost"
        size="icon-lg"
        aria-label={`Editar perfil ${profile.name}`}
        onClick={() => onEdit(profile)}
      >
        <Pencil aria-hidden={true} />
      </Button>
      {!profile.isSystem ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          aria-label={`Eliminar perfil ${profile.name}`}
          onClick={() => onDelete(profile)}
        >
          <Trash2 className="text-error-700 dark:text-error-400" aria-hidden={true} />
        </Button>
      ) : null}
    </div>
  );
}

function ProfileAccessAction({
  profile,
  canWrite,
  onOpen,
}: {
  profile: AccessProfileView;
  canWrite: boolean;
  onOpen: (profile: AccessProfileView) => void;
}) {
  const label = canWrite
    ? ACCESS_SETTINGS_COPY.changeAccessAction
    : ACCESS_SETTINGS_COPY.viewAccessAction;

  return (
    <Button
      type="button"
      variant="link"
      size="lg"
      // A dos columnas la tabla no tiene holgura: el rótulo se parte antes que desplazarla.
      className="text-left whitespace-normal"
      aria-label={`${label} de ${profile.name}`}
      onClick={() => onOpen(profile)}
    >
      {label}
    </Button>
  );
}

export function AccessControlSettingsClient() {
  const { user, isLoading: authLoading } = useAuth();
  const [catalog, setCatalog] = useState<AccessPermissionsCatalog | null>(null);
  const [profiles, setProfiles] = useState<AccessProfileView[]>([]);
  const [tenantSettings, setTenantSettings] = useState<TenantSelfSettings | null>(null);
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [draftPermissionKeys, setDraftPermissionKeys] = useState<AccessPermissionKey[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isPolicySaving, setIsPolicySaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [nextStepBanner, setNextStepBanner] = useState<NextStepBannerState | null>(null);
  const [policyError, setPolicyError] = useState<string | null>(null);
  const policyErrorId = useId();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [creationPeekOpen, setCreationPeekOpen] = useState(false);
  const [creationPeekDetailId, setCreationPeekDetailId] = useState<string | null>(null);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [creationDraft, setCreationDraft] = useState<CreationDraftState | null>(null);
  const [profilePendingDeletion, setProfilePendingDeletion] = useState<AccessProfileView | null>(
    null,
  );
  // Perfil que se quiere abrir con cambios sin guardar en el actual; espera la confirmación.
  const [profilePendingOpen, setProfilePendingOpen] = useState<{
    profile: AccessProfileView;
    focusPanel: boolean;
  } | null>(null);
  const [activePermissionModule, setActivePermissionModule] = useState<string | null>(null);
  const [permissionSearch, setPermissionSearch] = useState('');
  const [draftMfaRequiredAll, setDraftMfaRequiredAll] = useState(false);
  const profileNameInputRef = useRef<HTMLInputElement | null>(null);
  const peekMomentRef = useRef<HTMLDivElement | null>(null);
  const peekFooterRef = useRef<HTMLDivElement | null>(null);
  const profilesTitleRef = useRef<HTMLHeadingElement | null>(null);
  const peekWasOpenRef = useRef(false);
  const shouldFocusNameRef = useRef(false);
  const creationDraftRef = useRef<CreationDraftState | null>(null);
  const selectedProfileIdRef = useRef<string | null>(null);
  const profilesRef = useRef<AccessProfileView[]>([]);
  const permissionsPanelRef = useRef<HTMLDivElement>(null);
  const permissionsTitleRef = useRef<HTMLHeadingElement>(null);
  // Tras «Cargar la versión actual»: la sección abierta y la finalidad escrita no se pierden.
  const keepModuleRef = useRef(false);
  const purposeToKeepRef = useRef<{ profileId: string; value: string } | null>(null);
  const [purposeWasSaved, setPurposeWasSaved] = useState(false);
  const conflict = useSectionConflict();
  const clearConflict = conflict.clear;
  // Diálogo «Editar perfil»: lo cargado al abrirlo. Contra esto se compara y esto se envía como
  // esperado; una relectura de la lista no lo cambia.
  const editingBaseRef = useRef<AccessProfileView | null>(null);
  const editDialogTitleRef = useRef<HTMLHeadingElement>(null);
  const dialogConflict = useSectionConflict();

  // ADR-120 ola 7, D-9: leer sale de las lecturas de access-control, escribir de las `ADMIN_ONLY`
  // (perfiles y política de autenticación). El API sigue siendo la autoridad.
  const { hasPermission, status: permissionsStatus } = usePermissions();
  const canRead =
    hasPermission(AccessPermissionKey.ACCESS_PERMISSIONS_READ) &&
    hasPermission(AccessPermissionKey.ACCESS_PROFILES_READ);
  const canWrite = hasPermission(AccessPermissionKey.ACCESS_PROFILES_MANAGE);
  const canReadPolicy = hasPermission(AccessPermissionKey.TENANT_READ);
  const canManagePolicy =
    canReadPolicy && hasPermission(AccessPermissionKey.TENANT_SETTINGS_MANAGE);
  const screenReadOnly = canRead && !canWrite && !canManagePolicy;
  const permissionsLoading = permissionsStatus === 'loading';
  const tenantMfaRequiredAll = tenantSettings?.features.mfa_required_all ?? false;
  const isPolicyDirty = tenantSettings ? draftMfaRequiredAll !== tenantMfaRequiredAll : false;

  const {
    control,
    register,
    handleSubmit,
    reset,
    watch,
    getValues,
    setValue,
    setError: setFieldError,
    clearErrors,
    formState: { errors },
  } = useForm<ProfileFormValues>({
    resolver: zodResolver(profileFormSchema),
    defaultValues: createDefaultProfileFormValues(),
  });

  const watchedName = watch('name');
  const watchedDescription = watch('description');
  const watchedBaseRoleConstraint = watch('baseRoleConstraint');
  const watchedPurpose = watch('purpose');
  const watchedIsActive = watch('isActive');
  const isFormProfileActive = watchedIsActive !== false;

  useEffect(() => {
    creationDraftRef.current = creationDraft;
  }, [creationDraft]);

  useEffect(() => {
    selectedProfileIdRef.current = selectedProfileId;
  }, [selectedProfileId]);

  useEffect(() => {
    profilesRef.current = profiles;
  }, [profiles]);

  useEffect(() => {
    if (!creationDraft || !shouldFocusNameRef.current) {
      return;
    }

    let cancelled = false;
    const tryFocus = () => {
      if (cancelled) {
        return;
      }

      const field = document.getElementById('profile-name');
      if (field instanceof HTMLElement) {
        shouldFocusNameRef.current = false;
        field.focus();
        return;
      }

      window.requestAnimationFrame(tryFocus);
    };

    const frame = window.requestAnimationFrame(tryFocus);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [creationDraft]);

  useEffect(() => {
    const justOpened = creationPeekOpen && !peekWasOpenRef.current;
    peekWasOpenRef.current = creationPeekOpen;

    if (!creationPeekOpen || justOpened) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      const root = peekMomentRef.current;
      if (!root) {
        return;
      }

      const firstInChildren = root.querySelector<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (firstInChildren) {
        firstInChildren.focus();
        return;
      }

      peekFooterRef.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [creationPeekDetailId, creationPeekOpen]);

  const loadAccessControl = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    clearConflict();

    try {
      const [permissionsCatalog, accessProfiles] = await Promise.all([
        accessControlApi.listPermissions(),
        accessControlApi.listProfiles(),
      ]);

      setCatalog(permissionsCatalog);
      setProfiles(accessProfiles);

      if (creationDraftRef.current) {
        return;
      }

      const customProfiles = accessProfiles.filter((p) => !p.isSystem);
      const nextSelectedProfileId = selectedProfileIdRef.current ?? customProfiles[0]?.id ?? null;
      setSelectedProfileId(nextSelectedProfileId);

      if (nextSelectedProfileId) {
        const selectedProfile = accessProfiles.find(
          (profile) => profile.id === nextSelectedProfileId,
        );
        setDraftPermissionKeys(selectedProfile?.permissions ?? []);
      } else {
        setDraftPermissionKeys([]);
      }
    } catch (loadError) {
      setError(mapAccessControlError(loadError));
    } finally {
      setIsLoading(false);
    }
    // Sin `selectedProfileId` en las dependencias: la selección se lee por ref. Con ella, cada cambio
    // de selección recreaba el callback, relanzaba el efecto de carga y dos cargas en vuelo se
    // devolvían la selección una a la otra sin parar.
  }, [clearConflict]);

  const loadAuthenticationPolicy = useCallback(async () => {
    setPolicyError(null);

    try {
      const settings = await tenantSelfApi.getSettings();
      setTenantSettings(settings);
    } catch (loadError) {
      setTenantSettings(null);
      setPolicyError(mapAuthenticationPolicyError(loadError));
    }
  }, []);

  useEffect(() => {
    if (authLoading) {
      return;
    }

    if (!user) {
      setIsLoading(false);
      setError('No fue posible resolver la sesión del portal.');
      return;
    }

    // Con los permisos sin cargar `hasPermission` responde false: no es una negativa real.
    if (permissionsLoading) {
      return;
    }

    if (!canRead) {
      setIsLoading(false);
      return;
    }

    void Promise.all([
      loadAccessControl(),
      canReadPolicy ? loadAuthenticationPolicy() : Promise.resolve(),
    ]);
  }, [
    authLoading,
    canRead,
    canReadPolicy,
    loadAccessControl,
    loadAuthenticationPolicy,
    permissionsLoading,
    user,
  ]);

  useEffect(() => {
    setDraftMfaRequiredAll(tenantMfaRequiredAll);
  }, [tenantMfaRequiredAll]);

  const selectedProfile = useMemo(
    () => profiles.find((profile) => profile.id === selectedProfileId) ?? null,
    [profiles, selectedProfileId],
  );

  const draftProfile = useMemo<AccessProfileView | null>(() => {
    if (!creationDraft) {
      return null;
    }

    const fallbackName = creationDraft.sourceName
      ? `Basado en ${creationDraft.sourceName}`
      : 'Nuevo perfil';

    return {
      id: 'draft-profile',
      name: watchedName?.trim() || fallbackName,
      description: watchedDescription?.trim() || null,
      baseRoleConstraint: watchedBaseRoleConstraint || null,
      purpose: watchedPurpose?.trim() || null,
      standardTemplateRole: null,
      scopeSiteId: null,
      isSystem: false,
      isActive: watchedIsActive ?? true,
      permissions: draftPermissionKeys,
      createdAt: '',
      updatedAt: '',
    };
  }, [
    creationDraft,
    draftPermissionKeys,
    watchedBaseRoleConstraint,
    watchedDescription,
    watchedIsActive,
    watchedName,
    watchedPurpose,
  ]);

  const profileForPermissions = draftProfile ?? selectedProfile;

  const permissionEntries = catalog?.permissions ?? [];
  const purposeRequiredFor = useCallback(
    // Las claves `ADMIN_ONLY` no se envían, así que no cuentan para exigir finalidad.
    (permissionKeys: readonly AccessPermissionKey[]) =>
      accessProfileRequiresPurpose(
        sendablePermissionKeys(permissionKeys),
        catalog?.permissions ?? [],
      ),
    [catalog],
  );
  const editingProfile = editingProfileId
    ? (profiles.find((profile) => profile.id === editingProfileId) ?? null)
    : null;
  // Con un perfil ya guardado, los accesos con datos personales piden la finalidad en el mismo panel.
  const showPanelPurpose =
    !creationDraft &&
    !isDialogOpen &&
    selectedProfile !== null &&
    (purposeRequiredFor(draftPermissionKeys) || Boolean(errors.purpose));

  useEffect(() => {
    if (creationDraft || isDialogOpen) {
      return;
    }

    const kept = purposeToKeepRef.current;
    setValue(
      'purpose',
      kept && kept.profileId === selectedProfile?.id
        ? kept.value
        : (selectedProfile?.purpose ?? ''),
    );
    purposeToKeepRef.current = null;
    clearErrors('purpose');
  }, [
    clearErrors,
    creationDraft,
    isDialogOpen,
    selectedProfile?.id,
    selectedProfile?.purpose,
    setValue,
  ]);

  const getTemplatePermissionKeys = useCallback(
    (profile: AccessProfileView): AccessPermissionKey[] => {
      if (
        profile.permissions.length > 0 ||
        !profile.isSystem ||
        !profile.baseRoleConstraint ||
        !catalog
      ) {
        return profile.permissions;
      }

      return catalog.compatibilityMatrix[profile.baseRoleConstraint] ?? [];
    },
    [catalog],
  );

  // Solo `ASSIGNABLE`: las claves `ADMIN_ONLY` nunca se ofrecen en un rol de empresa (RF-ACC-24) y
  // la categoría base, que es informativa, no filtra los accesos (RF-ACC-22).
  const assignablePermissionEntries = useMemo(
    () =>
      permissionEntries.filter(
        (permission) =>
          permission.isActive &&
          permission.availability === AccessPermissionAvailability.ASSIGNABLE,
      ),
    [permissionEntries],
  );

  const permissionModules = useMemo(() => {
    const groups: Array<{
      moduleKey: string;
      permissions: AccessPermissionCatalogEntry[];
    }> = [];
    const byModule = new Map<string, AccessPermissionCatalogEntry[]>();

    for (const entry of assignablePermissionEntries) {
      let bucket = byModule.get(entry.moduleKey);

      if (!bucket) {
        bucket = [];
        byModule.set(entry.moduleKey, bucket);
        groups.push({ moduleKey: entry.moduleKey, permissions: bucket });
      }

      bucket.push(entry);
    }

    // Ordenar para coincidir con el menú lateral (Sidebar.tsx navGroups)
    const sidebarOrder: Record<string, number> = {
      crm: 0, // Oportunidades / Suscriptores
      wfm: 1, // Programación
      assurance: 2, // Mesa de ayuda
      operations: 3, // Operaciones
      inventory: 4, // Inventario
      settings: 5, // Configuración
      users: 6, // Usuarios
      commercial: 7, // Comercial
      organization: 8,
      access: 9,
      'access-control': 10,
      billing: 11,
    };

    return [...groups].sort((a, b) => {
      const orderA = sidebarOrder[a.moduleKey] ?? 99;
      const orderB = sidebarOrder[b.moduleKey] ?? 99;
      return orderA - orderB;
    });
  }, [assignablePermissionEntries]);

  const activePermissionModuleConfig = useMemo(
    () => permissionModules.find((module) => module.moduleKey === activePermissionModule) ?? null,
    [activePermissionModule, permissionModules],
  );

  const normalizedSearch = normalizeSearchText(permissionSearch);

  // Con texto se busca en todas las secciones, por acceso o por nombre de sección; sin texto, la elegida.
  const visiblePermissionGroups = useMemo(() => {
    if (!normalizedSearch) {
      return activePermissionModuleConfig ? [activePermissionModuleConfig] : [];
    }

    return permissionModules
      .map(({ moduleKey, permissions }) => ({
        moduleKey,
        permissions: permissions.filter((permission) =>
          normalizeSearchText(
            `${getAccessModuleLabel(moduleKey)} ${permission.description}`,
          ).includes(normalizedSearch),
        ),
      }))
      .filter((group) => group.permissions.length > 0);
  }, [activePermissionModuleConfig, normalizedSearch, permissionModules]);
  const visiblePermissionCount = visiblePermissionGroups.reduce(
    (total, group) => total + group.permissions.length,
    0,
  );
  const searchablePermissionCount = normalizedSearch
    ? assignablePermissionEntries.length
    : (activePermissionModuleConfig?.permissions.length ?? 0);

  const systemTemplates = useMemo(() => profiles.filter((profile) => profile.isSystem), [profiles]);

  // Orden congelado por tipo de usuario (spec MOD00 §3.3): lista fija en el
  // cliente, invariante ante reordenamientos del array de la API (CA-ACV2-03).
  // SUBSCRIBER/PARTNER/INVESTOR no tienen perfil sugerido; bases desconocidas van al
  // final conservando su orden de llegada.
  const orderedSystemTemplates = useMemo(() => {
    const orderIndex = new Map<UserRole, number>(
      SYSTEM_TEMPLATE_PROFILE_ORDER.map((role, index) => [role, index]),
    );

    return systemTemplates
      .map((profile, index) => ({
        profile,
        rank: orderIndex.get(profile.baseRoleConstraint as UserRole) ?? Number.MAX_SAFE_INTEGER,
        index,
      }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map((entry) => entry.profile);
  }, [systemTemplates]);

  const creationPeekDetail = useMemo(
    () => systemTemplates.find((profile) => profile.id === creationPeekDetailId) ?? null,
    [creationPeekDetailId, systemTemplates],
  );

  const creationPeekDetailGroups = useMemo(() => {
    if (!creationPeekDetail) {
      return [] as Array<{
        moduleKey: string;
        items: Array<{ key: AccessPermissionKey; description: string }>;
      }>;
    }

    const keys = getTemplatePermissionKeys(creationPeekDetail);
    const groups: Array<{
      moduleKey: string;
      items: Array<{ key: AccessPermissionKey; description: string }>;
    }> = [];
    const byModule = new Map<string, Array<{ key: AccessPermissionKey; description: string }>>();

    for (const key of keys) {
      const entry = permissionEntries.find((permission) => permission.permissionKey === key);
      const moduleKey = entry?.moduleKey ?? 'unknown';
      let bucket = byModule.get(moduleKey);
      if (!bucket) {
        bucket = [];
        byModule.set(moduleKey, bucket);
        groups.push({ moduleKey, items: bucket });
      }
      bucket.push({
        key,
        description: entry?.description ?? ACCESS_SETTINGS_COPY.permissionFallback,
      });
    }

    return groups;
  }, [creationPeekDetail, getTemplatePermissionKeys, permissionEntries]);

  const customRoles = useMemo(() => profiles.filter((profile) => !profile.isSystem), [profiles]);

  // Solo importa si hay perfil: el borrador es un objeto nuevo con cada marca o tecla.
  const hasProfileForPermissions = profileForPermissions !== null;

  useEffect(() => {
    if (!hasProfileForPermissions || permissionModules.length === 0) {
      setActivePermissionModule(null);
      return;
    }

    const preferredPermissionKeys =
      creationDraft?.initialPermissionKeys ?? selectedProfile?.permissions ?? [];

    const preferredModule =
      permissionModules.reduce<{
        moduleKey: string;
        permissions: AccessPermissionCatalogEntry[];
        selectedCount: number;
      } | null>((best, module) => {
        const selectedCount = module.permissions.filter((permission) =>
          preferredPermissionKeys.includes(permission.permissionKey),
        ).length;

        if (!best || selectedCount > best.selectedCount) {
          return { ...module, selectedCount };
        }

        return best;
      }, null) ?? null;

    const nextModule = preferredModule?.selectedCount
      ? preferredModule.moduleKey
      : (permissionModules[0]?.moduleKey ?? null);
    const keepModule = keepModuleRef.current;
    keepModuleRef.current = false;
    setActivePermissionModule((current) => (keepModule && current ? current : nextModule));
  }, [creationDraft, hasProfileForPermissions, permissionModules, selectedProfile]);

  useEffect(() => {
    setPermissionSearch('');
  }, [activePermissionModule, creationDraft, selectedProfileId]);

  useEffect(() => {
    clearConflict();
  }, [clearConflict, selectedProfileId]);

  const handleSaveAuthenticationPolicy = useCallback(async () => {
    if (!tenantSettings) {
      return;
    }

    setIsPolicySaving(true);
    setPolicyError(null);
    setFeedback(null);

    try {
      const updated = await tenantSelfApi.updateSettings({
        features: { mfa_required_all: draftMfaRequiredAll },
      });

      setTenantSettings(updated);
      invalidateSettingsSource('tenantSettings');
      setFeedback(ACCESS_SETTINGS_COPY.authPolicySaveSuccess);
    } catch (saveError) {
      setPolicyError(
        mapAuthenticationPolicyError(saveError, ACCESS_SETTINGS_COPY.authPolicySaveError),
      );
    } finally {
      setIsPolicySaving(false);
    }
  }, [draftMfaRequiredAll, tenantSettings]);

  function openProfile(profile: AccessProfileView, focusPanel: boolean) {
    setProfilePendingOpen(null);
    // Volver a abrir el perfil ya abierto no descarta lo marcado sin guardar.
    if (creationDraft || profile.id !== selectedProfileId) {
      setCreationDraft(null);
      setIsDialogOpen(false);
      setSelectedProfileId(profile.id);
      setDraftPermissionKeys(profile.permissions);
    }
    if (!focusPanel) return;
    // En el siguiente cuadro: la confirmación ya devolvió el foco y la página ya tiene su alto.
    window.requestAnimationFrame(() => {
      permissionsPanelRef.current?.scrollIntoView({ block: 'nearest' });
      permissionsTitleRef.current?.focus({ preventScroll: true });
    });
  }

  function requestProfile(profile: AccessProfileView, focusPanel = false) {
    // No usa `guarded` de `useLeaveGuard`: su condición incluye la política de autenticación, que
    // no se pierde aquí, y al confirmar dejaría de protegerla.
    const losesChanges =
      creationDraft !== null ||
      (selectedProfile !== null &&
        profile.id !== selectedProfile.id &&
        (hasPermissionChanges ||
          (getValues('purpose').trim() || null) !== (selectedProfile.purpose ?? null)));
    if (losesChanges) {
      setProfilePendingOpen({ profile, focusPanel });
      return;
    }
    openProfile(profile, focusPanel);
  }

  function cancelCreationDraft() {
    setCreationDraft(null);
    setIsDialogOpen(false);
    reset(createDefaultProfileFormValues());
    setDraftPermissionKeys(selectedProfile?.permissions ?? []);
  }

  function beginCreationFromTemplate(profile: AccessProfileView) {
    const visibleProfileName = getAccessProfileDisplayName(profile);
    const initialPermissionKeys = getTemplatePermissionKeys(profile);

    setNextStepBanner(null);
    setCreationPeekOpen(false);
    setCreationPeekDetailId(null);
    setCreationDraft({
      sourceName: visibleProfileName,
      initialPermissionKeys,
    });
    setSelectedProfileId(null);
    setEditingProfileId(null);
    reset({
      name: `Basado en ${visibleProfileName}`,
      description: profile.description ?? '',
      baseRoleConstraint: profile.baseRoleConstraint ?? '',
      // La finalidad la escribe el administrador: no se hereda de la plantilla.
      purpose: '',
      isActive: true,
    });
    setDraftPermissionKeys(initialPermissionKeys);
    shouldFocusNameRef.current = true;
    setIsDialogOpen(false);
    setFeedback(null);
    setError(null);
  }

  function closeCreationPeek() {
    setCreationPeekOpen(false);
    setCreationPeekDetailId(null);
  }

  function openCreatePeek() {
    setNextStepBanner(null);
    setCreationPeekDetailId(null);
    setCreationPeekOpen(true);
  }

  function startFromScratch() {
    setNextStepBanner(null);
    setCreationPeekOpen(false);
    setCreationPeekDetailId(null);
    setCreationDraft({
      sourceName: null,
      initialPermissionKeys: [],
    });
    setSelectedProfileId(null);
    setEditingProfileId(null);
    reset(createDefaultProfileFormValues());
    setDraftPermissionKeys([]);
    shouldFocusNameRef.current = true;
    setIsDialogOpen(false);
    setFeedback(null);
    setError(null);
  }

  function returnToCreationPeekList() {
    setCreationPeekDetailId(null);
  }

  /**
   * Guarda la finalidad escrita en el panel para reponerla. El panel y el diálogo comparten el
   * campo: con un diálogo abierto lo que se lee es del diálogo y no se conserva.
   */
  function keepPanelPurpose(panelBase: AccessProfileView) {
    if (editingBaseRef.current !== null) return;
    const typed = getValues('purpose');
    if (typed !== (panelBase.purpose ?? '')) {
      purposeToKeepRef.current = { profileId: panelBase.id, value: typed };
    }
  }

  /**
   * Renueva un solo perfil. El borrador del panel se mezcla contra la base que tenía ese perfil en
   * la lista; renovar otros dejaría su base nueva con un borrador viejo.
   */
  function applyProfile(latest: AccessProfileView) {
    const panelBase = profilesRef.current.find((profile) => profile.id === latest.id);
    setProfiles((current) =>
      current.map((profile) => (profile.id === latest.id ? latest : profile)),
    );
    if (panelBase && selectedProfileIdRef.current === latest.id) {
      keepModuleRef.current = true;
      setDraftPermissionKeys((current) =>
        mergeKeys(panelBase.permissions, current, latest.permissions),
      );
      // Solo si la finalidad guardada cambia: es cuando el panel repone el campo.
      if ((latest.purpose ?? '') !== (panelBase.purpose ?? '')) keepPanelPurpose(panelBase);
    }
  }

  function openEditDialog(profile: AccessProfileView) {
    if (!creationDraft && selectedProfile) keepPanelPurpose(selectedProfile);
    setCreationDraft(null);
    setEditingProfileId(profile.id);
    // Una copia por apertura: reabrir el mismo perfil no puede confundirse con la anterior.
    editingBaseRef.current = { ...profile };
    dialogConflict.clear();
    reset(toProfileFormValues(profile));
    setIsDialogOpen(true);
  }

  /** Un rol de empresa que ya no puede guardarse por la finalidad deja el error visible en su campo. */
  function reportSaveError(saveError: unknown) {
    if (
      saveError instanceof ApiError &&
      saveError.code === ACCESS_CONTROL_ERROR_CODES.PROFILE_PURPOSE_REQUIRED
    ) {
      setFieldError('purpose', {
        type: 'server',
        message: ACCESS_SETTINGS_COPY.purposeRequiredError,
      });
      return;
    }

    setError(mapAccessControlError(saveError, 'save'));
  }

  function closeEditDialog() {
    setIsDialogOpen(false);
    setEditingProfileId(null);
    editingBaseRef.current = null;
    dialogConflict.clear();
  }

  async function loadCurrentProfile() {
    const base = editingBaseRef.current;
    if (!base) return undefined;

    const list = await accessControlApi.listProfiles();
    // El diálogo se cerró o cambió de perfil mientras llegaba la respuesta.
    if (editingBaseRef.current !== base) return undefined;
    const latest = list.find((profile) => profile.id === base.id);
    if (!latest) return SECTION_CHANGED_COPY.profileDataGone;

    rebaseForm({ getValues, reset }, toProfileFormValues(base), toProfileFormValues(latest));
    editingBaseRef.current = latest;
    applyProfile(latest);
    editDialogTitleRef.current?.focus();
    return undefined;
  }

  async function onSubmit(values: ProfileFormValues) {
    const base = editingProfileId ? editingBaseRef.current : null;
    if (base && dialogConflict.hasConflict) return;
    // La finalidad exige los accesos que el perfil tendrá: el borrador al crear y los guardados al editar.
    const permissionKeysInPlay = base
      ? (editingProfile?.permissions ?? base.permissions)
      : draftPermissionKeys;
    const purposeRequired = purposeRequiredFor(permissionKeysInPlay) && values.isActive;
    const purposeError = getPurposeError(values.purpose, purposeRequired);
    if (purposeError) {
      setFieldError('purpose', { type: 'validate', message: purposeError });
      return;
    }

    setIsSaving(true);
    setError(null);
    setFeedback(null);

    try {
      const nextBaseRole = values.baseRoleConstraint || null;
      const nextPurpose = values.purpose.trim() || null;
      const basePayload = {
        name: values.name.trim(),
        description: values.description?.trim() || null,
      };

      // Al editar solo se envía lo que cambió: el API revalida la finalidad al tocar la
      // categoría o la finalidad, y un perfil antiguo sin finalidad no debe fallar por renombrarlo.
      const changes: Omit<UpdateAccessProfileDto, 'expected'> | null = base
        ? {
            ...basePayload,
            ...(nextBaseRole !== base.baseRoleConstraint
              ? { baseRoleConstraint: nextBaseRole }
              : {}),
            ...(nextPurpose !== (base.purpose ?? null) ? { purpose: nextPurpose } : {}),
            isActive: values.isActive,
          }
        : null;
      const payload: CreateAccessProfileDto | UpdateAccessProfileDto =
        base && changes
          ? { ...changes, expected: expectedProfileValues(base, changes) }
          : {
              ...basePayload,
              baseRoleConstraint: nextBaseRole,
              ...(nextPurpose ? { purpose: nextPurpose } : {}),
              ...(creationDraft
                ? { permissionKeys: sendablePermissionKeys(draftPermissionKeys) }
                : {}),
            };

      const isCreating = !editingProfileId;
      const createdFromSuggested = Boolean(creationDraft?.sourceName);
      const profile = editingProfileId
        ? await accessControlApi.updateProfile(editingProfileId, payload as UpdateAccessProfileDto)
        : await accessControlApi.createProfile(payload as CreateAccessProfileDto);
      invalidateSettingsSource('accessProfiles');

      // Con el diálogo ya cerrado o en otro perfil, la respuesta no mueve lo que está abierto.
      if (base && editingBaseRef.current !== base) {
        applyProfile(profile);
        setFeedback('Perfil actualizado correctamente.');
        return;
      }

      // Lo que guardó el diálogo sustituye a lo que se hubiera escrito antes en el panel.
      if (changes?.purpose !== undefined && base?.id === purposeToKeepRef.current?.profileId) {
        purposeToKeepRef.current = null;
      }
      // Con accesos o finalidad sin guardar en el panel no se recarga ni se cambia de perfil.
      const keepPanel = base && (hasPermissionChanges || purposeToKeepRef.current !== null);
      if (keepPanel) applyProfile(profile);
      closeEditDialog();
      setCreationDraft(null);
      if (keepPanel) {
        setFeedback('Perfil actualizado correctamente.');
        return;
      }
      if (isCreating) {
        setNextStepBanner({
          origin: createdFromSuggested ? 'suggested' : 'scratch',
          profileName: profile.name,
        });
        setFeedback(null);
      } else {
        setFeedback('Perfil actualizado correctamente.');
      }
      setSelectedProfileId(profile.id);
      await loadAccessControl();
    } catch (submitError) {
      setNextStepBanner(null);
      if (base && editingBaseRef.current !== base) {
        setError(
          (submitError as { code?: unknown }).code === SECTION_CHANGED
            ? SECTION_CHANGED_COPY.profileDataNotSaved(base.name)
            : mapAccessControlError(submitError, 'save'),
        );
        return;
      }
      if (base && dialogConflict.report(submitError)) return;
      if (base && (submitError as { status?: unknown }).status === 404) {
        closeEditDialog();
        removeProfile(base.id);
        setError(SECTION_CHANGED_COPY.profileRemoved(base.name));
        return;
      }
      reportSaveError(submitError);
    } finally {
      setIsSaving(false);
    }
  }

  /**
   * Quita de la lista un perfil que ya no existe, sin recargar: una relectura descartaría los
   * accesos y la finalidad sin guardar de otro. Si era el del panel, pasa al siguiente.
   */
  function removeProfile(profileId: string) {
    invalidateSettingsSource('accessProfiles');
    const remaining = profilesRef.current.filter((profile) => profile.id !== profileId);
    setProfiles(remaining);
    if (selectedProfileIdRef.current === profileId) {
      const next = remaining.find((profile) => !profile.isSystem) ?? null;
      setSelectedProfileId(next?.id ?? null);
      setDraftPermissionKeys(next?.permissions ?? []);
    }
  }

  function requestProfileDeletion(profile: AccessProfileView) {
    setProfilePendingDeletion(profile);
  }

  function closeDeletionDialog() {
    setProfilePendingDeletion(null);
  }

  async function confirmProfileDeletion() {
    if (!profilePendingDeletion) {
      return;
    }

    const { id: profileId, name } = profilePendingDeletion;
    setIsSaving(true);
    setError(null);
    setFeedback(null);

    try {
      await accessControlApi.deleteProfile(profileId);
      removeProfile(profileId);
      setProfilePendingDeletion(null);
      setNextStepBanner(null);
      setFeedback('Perfil eliminado correctamente.');
    } catch (deleteError) {
      setNextStepBanner(null);
      // Otra persona ya lo eliminó: también sale de la lista.
      if ((deleteError as { status?: unknown }).status === 404) {
        removeProfile(profileId);
        setProfilePendingDeletion(null);
        setError(SECTION_CHANGED_COPY.profileAlreadyDeleted(name));
        return;
      }
      setError(mapAccessControlError(deleteError, 'delete'));
    } finally {
      setIsSaving(false);
    }
  }

  async function handleSaveProfilePermissions() {
    if (!selectedProfile) {
      return;
    }

    const permissionKeys = sendablePermissionKeys(draftPermissionKeys);
    const purposeError = getPurposeError(getValues('purpose'), purposeRequiredFor(permissionKeys));
    if (purposeError) {
      setFieldError('purpose', { type: 'validate', message: purposeError });
      return;
    }

    setIsSaving(true);
    setError(null);
    setFeedback(null);

    // El API valida los accesos contra la finalidad ya guardada: primero se guarda la nueva.
    const nextPurpose = getValues('purpose').trim() || null;
    let purposeSaved = false;

    try {
      if (nextPurpose !== (selectedProfile.purpose ?? null)) {
        await accessControlApi.updateProfile(selectedProfile.id, {
          purpose: nextPurpose,
          expected: { purpose: selectedProfile.purpose ?? null },
        });
        purposeSaved = true;
        // La base ya es la nueva: un reintento no puede chocar contra el propio guardado.
        if (selectedProfileIdRef.current === selectedProfile.id) keepModuleRef.current = true;
        setProfiles((current) =>
          current.map((profile) =>
            profile.id === selectedProfile.id ? { ...profile, purpose: nextPurpose } : profile,
          ),
        );
      }
      const updated = await accessControlApi.replaceProfilePermissions(selectedProfile.id, {
        permissionKeys,
        expectedPermissionKeys: selectedProfile.permissions,
      });
      // Guardar no cambia la sección elegida ni borra la búsqueda.
      if (selectedProfileIdRef.current === updated.id) keepModuleRef.current = true;
      setProfiles((current) =>
        current.map((profile) => (profile.id === updated.id ? updated : profile)),
      );
      setSelectedProfileId(updated.id);
      setDraftPermissionKeys(updated.permissions);
      setFeedback('Accesos del perfil actualizados correctamente.');
    } catch (saveError) {
      setNextStepBanner(null);
      // La persona pudo cambiar de perfil con el guardado en curso: el aviso es solo del suyo.
      const stillSelected = selectedProfileIdRef.current === selectedProfile.id;
      const changedByOther = (saveError as { code?: unknown }).code === SECTION_CHANGED;
      if (changedByOther && !stillSelected) {
        setError(SECTION_CHANGED_COPY.profileNotSaved(selectedProfile.name, purposeSaved));
      } else if (!conflict.report(saveError)) {
        reportSaveError(saveError);
        return;
      } else {
        setPurposeWasSaved(purposeSaved);
      }
    } finally {
      setIsSaving(false);
    }
  }

  async function loadCurrentPermissions() {
    if (!selectedProfile) return undefined;

    const list = await accessControlApi.listProfiles();
    if (selectedProfileIdRef.current !== selectedProfile.id) return undefined;
    const latest = list.find((profile) => profile.id === selectedProfile.id);
    if (!latest) return SECTION_CHANGED_COPY.profileGone;

    // Cada clave marcada o quitada se aplica sobre el conjunto vigente.
    applyProfile(latest);
    permissionsTitleRef.current?.focus();
    return undefined;
  }

  function togglePermission(permissionKey: AccessPermissionKey) {
    setDraftPermissionKeys((current) =>
      current.includes(permissionKey)
        ? current.filter((item) => item !== permissionKey)
        : [...current, permissionKey],
    );
  }

  // Un perfil nuevo sin crear, accesos marcados sin guardar o la política cambiada.
  const hasPermissionChanges =
    selectedProfile !== null &&
    [...draftPermissionKeys].sort().join() !== [...selectedProfile.permissions].sort().join();
  const { dialog: leaveDialog } = useLeaveGuard(
    isPolicyDirty || creationDraft !== null || hasPermissionChanges,
  );

  if (authLoading || isLoading) {
    return (
      <div className="space-y-4">
        <PageHeader
          title={ACCESS_SETTINGS_COPY.pageTitle}
          description={ACCESS_SETTINGS_COPY.loadingSubtitle}
        />
        <SkeletonBlock className="h-36" />
        <SkeletonBlock className="h-80" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="space-y-4">
        <PageHeader title={ACCESS_SETTINGS_COPY.pageTitle} description="Sesión no disponible" />
        <Alert variant="error">
          <AlertTitle>No fue posible abrir la vista</AlertTitle>
          <AlertDescription>{error ?? 'Inicia sesión nuevamente para continuar.'}</AlertDescription>
        </Alert>
      </div>
    );
  }

  if (permissionsLoading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <PageHeader title={ACCESS_SETTINGS_COPY.pageTitle} description="Verificando acceso" />
        <SkeletonBlock className="h-80" />
      </div>
    );
  }

  if (!canRead) {
    return (
      <div className="space-y-4">
        <PageHeader title={ACCESS_SETTINGS_COPY.pageTitle} description="Acceso restringido" />
        <Alert variant="neutral">
          <AlertTitle>{ACCESS_SETTINGS_COPY.restrictedTitle}</AlertTitle>
          <AlertDescription>{ACCESS_SETTINGS_COPY.restrictedDescription}</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={ACCESS_SETTINGS_COPY.pageTitle}
        description={ACCESS_SETTINGS_COPY.pageSubtitle}
      />
      {screenReadOnly ? <SettingsReadOnlyNotice /> : null}
      {leaveDialog}

      {nextStepBanner ? (
        <Alert
          variant="success"
          live="polite"
          action={
            <Button asChild={true}>
              <Link href={ACCESS_SETTINGS_COPY.usersPath}>
                {ACCESS_SETTINGS_COPY.nextStepBannerAction}
              </Link>
            </Button>
          }
        >
          <AlertTitle>{ACCESS_SETTINGS_COPY.nextStepBannerTitle}</AlertTitle>
          <AlertDescription>
            {nextStepBanner.origin === 'suggested'
              ? ACCESS_SETTINGS_COPY.nextStepBannerFromSuggestedDescription(
                  nextStepBanner.profileName,
                )
              : ACCESS_SETTINGS_COPY.nextStepBannerFromScratchDescription(
                  nextStepBanner.profileName,
                )}
          </AlertDescription>
        </Alert>
      ) : null}

      {feedback && !nextStepBanner ? (
        <Alert variant="success">
          <AlertTitle>Operación completada</AlertTitle>
          <AlertDescription>{feedback}</AlertDescription>
        </Alert>
      ) : null}

      {error ? (
        <Alert
          variant="error"
          action={
            <Button size="lg" type="button" variant="link" onClick={() => void loadAccessControl()}>
              <RefreshCcw aria-hidden={true} />
              {ACCESS_SETTINGS_COPY.retryAction}
            </Button>
          }
        >
          <AlertTitle>No fue posible completar la operación</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {creationDraft ? (
        <Alert
          variant="primary"
          action={
            <Button type="button" variant="ghost" size="sm" onClick={cancelCreationDraft}>
              Cancelar nuevo perfil
            </Button>
          }
        >
          <AlertTitle>{ACCESS_SETTINGS_COPY.draftBannerTitle}</AlertTitle>
          <AlertDescription>
            {ACCESS_SETTINGS_COPY.draftBannerDescription(creationDraft.sourceName)}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* 1,1/0,9: la tabla de perfiles necesita la media columna un poco más ancha a 1280 px; el editor sigue en una fila. */}
      <div className="grid grid-cols-1 items-start gap-4 @6xl/settings:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="space-y-4">
          <Panel
            density={customRoles.length === 0 && !creationDraft ? 'compact' : 'default'}
            {...(creationDraft ? { variant: 'active' as const } : {})}
            titleRef={profilesTitleRef}
            title={ACCESS_SETTINGS_COPY.profilesTitle}
            description={
              customRoles.length === 0 ? undefined : ACCESS_SETTINGS_COPY.profilesDescription
            }
            actions={
              canWrite && customRoles.length > 0 && !creationDraft ? (
                <Button type="button" onClick={openCreatePeek}>
                  <Plus aria-hidden={true} />
                  {ACCESS_SETTINGS_COPY.createProfileAction}
                </Button>
              ) : undefined
            }
          >
            <div className="space-y-4">
              {creationDraft ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                      {ACCESS_SETTINGS_COPY.draftFieldsTitle}
                    </p>
                    <Badge variant="lime">En edición</Badge>
                  </div>
                  <ProfileIdentityFields
                    register={register}
                    control={control}
                    clearErrors={clearErrors}
                    errors={errors}
                    nameInputRef={profileNameInputRef}
                    purposeRequired={purposeRequiredFor(draftPermissionKeys) && isFormProfileActive}
                  />
                </div>
              ) : null}
              {customRoles.length === 0 && !creationDraft ? (
                <EmptyState
                  variant="block"
                  title={
                    systemTemplates.length > 0
                      ? ACCESS_SETTINGS_COPY.profilesEmptyPostCutTitle
                      : ACCESS_SETTINGS_COPY.profilesEmptyTitle
                  }
                  message={
                    systemTemplates.length > 0
                      ? ACCESS_SETTINGS_COPY.profilesEmptyPostCutDescription
                      : ACCESS_SETTINGS_COPY.profilesEmptyDescription
                  }
                  action={
                    canWrite ? (
                      <Button type="button" onClick={openCreatePeek}>
                        {ACCESS_SETTINGS_COPY.createProfileAction}
                      </Button>
                    ) : undefined
                  }
                  icon={<ShieldCheck />}
                />
              ) : customRoles.length > 0 ? (
                <>
                  <DataList
                    label={ACCESS_SETTINGS_COPY.profilesTitle}
                    className="md:block @xl/settings:hidden"
                  >
                    {customRoles.map((profile) => {
                      const isSelected = !creationDraft && profile.id === selectedProfileId;

                      return (
                        <DataListItem
                          key={`${profile.id}-mobile`}
                          selected={isSelected}
                          title={
                            <Button
                              type="button"
                              variant="link"
                              size="lg"
                              aria-label={`Gestionar accesos de ${profile.name}`}
                              aria-pressed={isSelected}
                              onClick={() => requestProfile(profile)}
                            >
                              {profile.name}
                            </Button>
                          }
                          subtitle={profile.description || 'Sin descripción'}
                          actions={
                            canWrite ? (
                              <ProfileRowActions
                                profile={profile}
                                onEdit={openEditDialog}
                                onDelete={requestProfileDeletion}
                              />
                            ) : undefined
                          }
                          meta={
                            <>
                              <Badge variant={getPortalActiveBadgeVariant(profile.isActive)}>
                                {profile.isActive ? 'Activo' : 'Inactivo'}
                              </Badge>
                              {isSelected ? <Badge variant="lime">En edición</Badge> : null}
                              <ProfileAccessAction
                                profile={profile}
                                canWrite={canWrite}
                                onOpen={(target) => requestProfile(target, true)}
                              />
                            </>
                          }
                          fields={[
                            {
                              label: ACCESS_SETTINGS_COPY.roleColumnLabel,
                              value: getSystemBaseRoleLabel(profile.baseRoleConstraint),
                            },
                            {
                              label: 'Accesos',
                              value: formatAccessCount(profile.permissions.length),
                              numeric: true,
                            },
                          ]}
                        />
                      );
                    })}
                  </DataList>

                  {/* atajo: solo a dos columnas, tabla en media columna y sin holgura a 1280 px (con nombres largos vuelve a desplazarse); subir a una prop de densidad de `Table` al segundo consumidor. */}
                  <Table
                    caption={ACCESS_SETTINGS_COPY.profilesTitle}
                    className="@max-xl/settings:hidden @6xl/settings:[&_td]:px-2 @6xl/settings:[&_th]:px-2"
                  >
                    <TableHeader>
                      <TableRow>
                        <TableHead>Perfil</TableHead>
                        <TableHead>{ACCESS_SETTINGS_COPY.roleColumnLabel}</TableHead>
                        <TableHead>Accesos</TableHead>
                        <TableHead>Estado</TableHead>
                        <TableHead align="right">Acciones</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {customRoles.map((profile) => {
                        const isSelected = !creationDraft && profile.id === selectedProfileId;

                        return (
                          <TableRow key={profile.id} selected={isSelected}>
                            <TableCell>
                              <Button
                                type="button"
                                variant="link"
                                size="lg"
                                aria-label={`Gestionar accesos de ${profile.name}`}
                                aria-pressed={isSelected}
                                onClick={() => requestProfile(profile)}
                              >
                                {profile.name}
                              </Button>
                              <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                {profile.description || 'Sin descripción'}
                              </p>
                            </TableCell>
                            <TableCell>
                              <Badge variant="neutral">
                                {getSystemBaseRoleLabel(profile.baseRoleConstraint)}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-col items-start">
                                <Badge variant="primary">
                                  {formatAccessCount(profile.permissions.length)}
                                </Badge>
                                <ProfileAccessAction
                                  profile={profile}
                                  canWrite={canWrite}
                                  onOpen={(target) => requestProfile(target, true)}
                                />
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge variant={getPortalActiveBadgeVariant(profile.isActive)}>
                                  {profile.isActive ? 'Activo' : 'Inactivo'}
                                </Badge>
                                {isSelected ? <Badge variant="lime">En edición</Badge> : null}
                              </div>
                            </TableCell>
                            <TableCell>
                              {canWrite ? (
                                <ProfileRowActions
                                  profile={profile}
                                  onEdit={openEditDialog}
                                  onDelete={requestProfileDeletion}
                                />
                              ) : null}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </>
              ) : null}
            </div>
          </Panel>
          {canReadPolicy ? (
            <div id="politicas-de-autenticacion" className="scroll-mt-20">
              <Panel
                density="compact"
                title={ACCESS_SETTINGS_COPY.authPolicyTitle}
                description={ACCESS_SETTINGS_COPY.authPolicyDescription}
              >
                <div className="space-y-4">
                  <CheckboxCard
                    label={ACCESS_SETTINGS_COPY.authPolicyToggleTitle}
                    description={ACCESS_SETTINGS_COPY.authPolicyToggleDescription}
                    aria-label={ACCESS_SETTINGS_COPY.authPolicyToggleLabel}
                    checked={draftMfaRequiredAll}
                    disabled={!canManagePolicy || !tenantSettings || isPolicySaving}
                    onChange={(event) => {
                      setDraftMfaRequiredAll(event.target.checked);
                      setPolicyError(null);
                      setFeedback(null);
                    }}
                  />

                  {policyError ? (
                    <Alert variant="error">
                      <AlertTitle>No fue posible actualizar la política</AlertTitle>
                      <AlertDescription>{policyError}</AlertDescription>
                    </Alert>
                  ) : null}

                  <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {ACCESS_SETTINGS_COPY.authPolicyAdminHint}
                  </p>

                  {canManagePolicy ? (
                    <form
                      noValidate
                      onSubmit={(event) => {
                        event.preventDefault();
                        // La barra bloquea el clic; `requestSubmit` entra por aquí.
                        if (isPolicyDirty && !isPolicySaving) {
                          void handleSaveAuthenticationPolicy();
                        }
                      }}
                    >
                      <FormActionBar
                        pinned={false}
                        className="mx-0 rounded-2xl border md:mx-0 md:px-4"
                        message={SETTINGS_SAVE_COPY.unsaved(isPolicyDirty ? 1 : 0)}
                        blocked={isPolicyDirty ? false : SETTINGS_SAVE_COPY.noChanges}
                        summary={
                          <ChangeSummary
                            items={
                              isPolicyDirty
                                ? [
                                    {
                                      id: 'mfa',
                                      label: ACCESS_SETTINGS_COPY.authPolicyTitle,
                                      before: tenantMfaRequiredAll
                                        ? ACCESS_SETTINGS_COPY.authPolicyRequiredValue
                                        : ACCESS_SETTINGS_COPY.authPolicyOptionalValue,
                                      after: draftMfaRequiredAll
                                        ? ACCESS_SETTINGS_COPY.authPolicyRequiredValue
                                        : ACCESS_SETTINGS_COPY.authPolicyOptionalValue,
                                    },
                                  ]
                                : []
                            }
                            effect={
                              draftMfaRequiredAll
                                ? ACCESS_SETTINGS_COPY.authPolicyRequireEffect
                                : ACCESS_SETTINGS_COPY.authPolicyOptionalEffect
                            }
                            errorId={policyErrorId}
                          />
                        }
                        primary={
                          <Button type="submit" loading={isPolicySaving}>
                            {ACCESS_SETTINGS_COPY.authPolicySaveAction}
                          </Button>
                        }
                      />
                    </form>
                  ) : null}
                </div>
              </Panel>
            </div>
          ) : null}
        </div>

        <div className="space-y-4">
          <Panel
            ref={permissionsPanelRef}
            className="scroll-mt-20"
            titleRef={permissionsTitleRef}
            density={!profileForPermissions ? 'compact' : 'default'}
            title={creationDraft ? 'Accesos del nuevo perfil' : 'Accesos del perfil'}
            description={
              profileForPermissions
                ? creationDraft
                  ? ACCESS_SETTINGS_COPY.draftSelectedProfileDescription(profileForPermissions.name)
                  : ACCESS_SETTINGS_COPY.selectedProfileDescription(profileForPermissions.name)
                : ACCESS_SETTINGS_COPY.noProfileSelectedDescription
            }
          >
            {profileForPermissions ? (
              permissionModules.length > 0 ? (
                <div className="space-y-4">
                  {conflict.hasConflict && !creationDraft ? (
                    <SectionChangedAlert
                      {...conflict.alert}
                      title={SECTION_CHANGED_COPY.permissionsTitle}
                      text={
                        purposeWasSaved
                          ? SECTION_CHANGED_COPY.textPurposeSaved
                          : SECTION_CHANGED_COPY.text
                      }
                      onReload={() => void conflict.reload(loadCurrentPermissions)}
                    />
                  ) : null}
                  {canWrite && showPanelPurpose ? (
                    <ProfilePurposeField
                      id="profile-purpose-panel"
                      control={control}
                      clearErrors={clearErrors}
                      errors={errors}
                      required={purposeRequiredFor(draftPermissionKeys)}
                    />
                  ) : null}
                  <div className="flex flex-wrap items-center gap-3 border-b border-line-subtle py-2">
                    <div className="min-w-[180px] flex-1 max-w-[260px]">
                      <Select
                        size="lg"
                        id="permission-section-select"
                        label="Sección de accesos"
                        value={activePermissionModule ?? ''}
                        onChange={(event) => setActivePermissionModule(event.target.value)}
                        options={permissionModules.map((module) => ({
                          value: module.moduleKey,
                          label: getAccessModuleLabel(module.moduleKey),
                        }))}
                      />
                    </div>
                    {canWrite ? (
                      <div
                        role="toolbar"
                        aria-label="Acciones de accesos"
                        className="ml-auto flex flex-wrap items-center gap-1 sm:gap-2"
                      >
                        <Button
                          type="button"
                          variant="ghost"
                          size="lg"
                          aria-label="Limpiar accesos"
                          onClick={() => setDraftPermissionKeys([])}
                          disabled={isSaving}
                        >
                          <Trash2 aria-hidden={true} />
                          Limpiar
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="lg"
                          aria-label="Restablecer cambios"
                          onClick={() =>
                            setDraftPermissionKeys(
                              creationDraft?.initialPermissionKeys ??
                                profileForPermissions.permissions,
                            )
                          }
                          disabled={isSaving}
                        >
                          <RefreshCcw aria-hidden={true} />
                          Restablecer
                        </Button>
                        <Button
                          type="button"
                          size="lg"
                          onClick={() => {
                            if (creationDraft) {
                              void handleSubmit(onSubmit)();
                              return;
                            }

                            void handleSaveProfilePermissions();
                          }}
                          disabled={isSaving || conflict.hasConflict}
                          loading={isSaving}
                          {...(conflict.hasConflict
                            ? { 'aria-describedby': 'access-permissions-save-blocked' }
                            : {})}
                        >
                          {isSaving ? null : <Save aria-hidden={true} />}
                          {creationDraft
                            ? ACCESS_SETTINGS_COPY.saveDraftAction
                            : ACCESS_SETTINGS_COPY.saveChangesAction}
                        </Button>
                      </div>
                    ) : null}
                  </div>

                  {conflict.blockedReason && !creationDraft ? (
                    <p
                      id="access-permissions-save-blocked"
                      className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                    >
                      {conflict.blockedReason}
                    </p>
                  ) : null}

                  {activePermissionModuleConfig ? (
                    <div
                      id={`access-permission-panel-${activePermissionModuleConfig.moduleKey}`}
                      role="group"
                      aria-label={
                        normalizedSearch
                          ? ACCESS_SETTINGS_COPY.searchResultsLabel
                          : getAccessModuleLabel(activePermissionModuleConfig.moduleKey)
                      }
                      className="space-y-3"
                    >
                      <Card variant="soft" density="compact">
                        <CardContent className="flex flex-col gap-3 @xl/settings:flex-row @xl/settings:items-center @xl/settings:justify-between">
                          <div>
                            <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                              {normalizedSearch ? (
                                ACCESS_SETTINGS_COPY.searchScopeDescription
                              ) : (
                                <>
                                  Ajusta solo los accesos de la sección{' '}
                                  <span className="font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                    {getAccessModuleLabel(activePermissionModuleConfig.moduleKey)}
                                  </span>
                                  .
                                </>
                              )}
                            </p>
                            <p
                              role="status"
                              className="mt-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                            >
                              {visiblePermissionCount} de {searchablePermissionCount}{' '}
                              {searchablePermissionCount === 1
                                ? 'acceso visible'
                                : 'accesos visibles'}
                            </p>
                          </div>

                          {/* min-w-60: con la columna del editor más estrecha el texto de ayuda del campo quedaba cortado. */}
                          <div className="w-full @xl/settings:min-w-60 @xl/settings:max-w-xs">
                            <Input
                              size="lg"
                              id="permission-search"
                              aria-label={ACCESS_SETTINGS_COPY.searchLabel}
                              value={permissionSearch}
                              onChange={(event) => setPermissionSearch(event.target.value)}
                              placeholder={ACCESS_SETTINGS_COPY.searchLabel}
                            />
                          </div>
                        </CardContent>
                      </Card>

                      {visiblePermissionGroups.length > 0 ? (
                        visiblePermissionGroups.map((group) => (
                          <div key={group.moduleKey} className="space-y-2">
                            {normalizedSearch ? (
                              <h3 className="text-xs font-semibold text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                {getAccessModuleLabel(group.moduleKey)}
                              </h3>
                            ) : null}
                            <Card variant="outline" padding="none">
                              <ul className="divide-y divide-line-subtle">
                                {group.permissions.map((permission) => {
                                  // Un perfil limitado a una sede no admite las claves solo de empresa: si ya
                                  // la trae, la casilla sirve únicamente para quitarla; si no, no se marca.
                                  const companyOnlyScoped =
                                    profileForPermissions?.scopeSiteId != null &&
                                    isCompanyWideOnlyPermissionKey(permission.permissionKey);
                                  const isChecked = draftPermissionKeys.includes(
                                    permission.permissionKey,
                                  );
                                  const hint = companyOnlyScoped
                                    ? ACCESS_SETTINGS_COPY.companyOnlyPermissionHint
                                    : permission.personalData
                                      ? ACCESS_SETTINGS_COPY.personalDataPermissionHint
                                      : undefined;
                                  const checkboxId = `access-permission-${permission.id}`;

                                  return (
                                    <li key={permission.id} className="px-3 py-2">
                                      <Checkbox
                                        size="lg"
                                        id={checkboxId}
                                        label={permission.description}
                                        checked={isChecked}
                                        disabled={!canWrite || (companyOnlyScoped && !isChecked)}
                                        onChange={() => togglePermission(permission.permissionKey)}
                                        {...(hint
                                          ? { 'aria-describedby': `${checkboxId}-hint` }
                                          : {})}
                                      />
                                      {hint ? (
                                        <p
                                          id={`${checkboxId}-hint`}
                                          className="pl-8 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400 pointer-coarse:pl-11"
                                        >
                                          {hint}
                                        </p>
                                      ) : null}
                                    </li>
                                  );
                                })}
                              </ul>
                            </Card>
                          </div>
                        ))
                      ) : (
                        <EmptyState
                          variant="embedded"
                          title={ACCESS_SETTINGS_COPY.searchEmptyTitle}
                          message={ACCESS_SETTINGS_COPY.searchEmptyDescription}
                          action={
                            <Button
                              type="button"
                              variant="link"
                              size="lg"
                              onClick={() => setPermissionSearch('')}
                            >
                              {ACCESS_SETTINGS_COPY.clearSearchAction}
                            </Button>
                          }
                        />
                      )}
                    </div>
                  ) : null}
                </div>
              ) : (
                <EmptyState
                  variant="embedded"
                  title={ACCESS_SETTINGS_COPY.noCompatiblePermissionsTitle}
                  message={ACCESS_SETTINGS_COPY.noCompatiblePermissionsDescription}
                />
              )
            ) : null}
          </Panel>
        </div>
      </div>

      <OperationalSidePeek
        open={creationPeekOpen}
        onOpenChange={(open) => {
          if (!open) {
            closeCreationPeek();
          }
        }}
        returnFocusFallbackRef={profilesTitleRef}
        title={
          creationPeekDetail
            ? getAccessProfileDisplayName(creationPeekDetail)
            : ACCESS_SETTINGS_COPY.templatesTitle
        }
        {...(creationPeekDetail
          ? {
              description: ACCESS_SETTINGS_COPY.suggestedMeta(
                getSystemBaseRoleLabel(creationPeekDetail.baseRoleConstraint),
                getTemplatePermissionKeys(creationPeekDetail).length,
              ),
            }
          : {})}
        {...(creationPeekDetail
          ? {
              footer: (
                <div ref={peekFooterRef} className="flex flex-col gap-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    className="w-full"
                    onClick={() => beginCreationFromTemplate(creationPeekDetail)}
                  >
                    {ACCESS_SETTINGS_COPY.useThisProfileAction}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="lg"
                    className="w-full"
                    onClick={returnToCreationPeekList}
                  >
                    {ACCESS_SETTINGS_COPY.backToListAction}
                  </Button>
                </div>
              ),
            }
          : {})}
      >
        {creationPeekDetail ? (
          <div ref={peekMomentRef} className="space-y-6">
            <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
              {ACCESS_SETTINGS_COPY.peekDetailHeading}
            </p>
            {creationPeekDetailGroups.length > 0 ? (
              <div className="space-y-6">
                {creationPeekDetailGroups.map((group) => (
                  <div key={group.moduleKey} className="space-y-2">
                    <p className="text-xs font-semibold text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      {getAccessModuleLabel(group.moduleKey)}
                    </p>
                    <ul className="divide-y divide-line-subtle">
                      {group.items.map((item) => (
                        <li
                          key={item.key}
                          className="py-3 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
                        >
                          {item.description}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {ACCESS_SETTINGS_COPY.peekEmptyDescription}
              </p>
            )}
          </div>
        ) : (
          <div ref={peekMomentRef} className="space-y-6">
            <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
              {ACCESS_SETTINGS_COPY.peekListIntro}
            </p>
            <Card padding="none" className="overflow-hidden">
              <div className="divide-y divide-line-subtle">
                {orderedSystemTemplates.map((profile) => {
                  const visibleProfileName = getAccessProfileDisplayName(profile);
                  const accessCount = getTemplatePermissionKeys(profile).length;

                  return (
                    <ListRow
                      size="lg"
                      key={profile.id}
                      aria-label={ACCESS_SETTINGS_COPY.previewSuggestedAria(visibleProfileName)}
                      className="flex-row items-center gap-3"
                      onClick={() => setCreationPeekDetailId(profile.id)}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-iwana-primary dark:text-white/90">
                          {visibleProfileName}
                        </span>
                        <span className="block text-xs tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {ACCESS_SETTINGS_COPY.suggestedMeta(
                            getSystemBaseRoleLabel(profile.baseRoleConstraint),
                            accessCount,
                          )}
                        </span>
                      </span>
                      <span className="shrink-0 text-sm font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        {ACCESS_SETTINGS_COPY.previewAction}
                      </span>
                    </ListRow>
                  );
                })}
              </div>
            </Card>
            <Card variant="soft" padding="none" className="overflow-hidden">
              <ListRow
                size="lg"
                aria-label={ACCESS_SETTINGS_COPY.startFromScratchLabel}
                className="flex-row items-start gap-3"
                onClick={startFromScratch}
              >
                <Plus
                  className="mt-0.5 size-4 shrink-0 text-iwana-secondary-700 dark:text-iwana-secondary-400"
                  aria-hidden={true}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-iwana-primary dark:text-white/90">
                    {ACCESS_SETTINGS_COPY.startFromScratchLabel}
                  </span>
                  <span className="mt-0.5 block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {ACCESS_SETTINGS_COPY.startFromScratchHelp}
                  </span>
                </span>
              </ListRow>
            </Card>
          </div>
        )}
      </OperationalSidePeek>

      {editingProfileId ? (
        <Dialog
          open={isDialogOpen}
          onOpenChange={(open) => {
            if (open) {
              setIsDialogOpen(true);
              return;
            }
            closeEditDialog();
          }}
        >
          <DialogContent
            aria-labelledby="access-profile-dialog-title"
            initialFocusRef={profileNameInputRef}
            size="md"
          >
            <form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit(onSubmit)}>
              <DialogHeader>
                <DialogTitle
                  ref={editDialogTitleRef}
                  tabIndex={-1}
                  id="access-profile-dialog-title"
                >
                  Editar perfil
                </DialogTitle>
                <DialogDescription>{ACCESS_SETTINGS_COPY.editProfileDescription}</DialogDescription>
              </DialogHeader>
              <DialogBody className="space-y-4">
                {dialogConflict.hasConflict ? (
                  <SectionChangedAlert
                    {...dialogConflict.alert}
                    title={SECTION_CHANGED_COPY.profileDataTitle}
                    onReload={() => void dialogConflict.reload(loadCurrentProfile)}
                  />
                ) : null}
                <ProfileIdentityFields
                  register={register}
                  control={control}
                  clearErrors={clearErrors}
                  errors={errors}
                  nameInputRef={profileNameInputRef}
                  purposeRequired={
                    purposeRequiredFor(editingProfile?.permissions ?? []) && isFormProfileActive
                  }
                />
              </DialogBody>
              <DialogFooter>
                {dialogConflict.blockedReason ? (
                  <p
                    id="access-profile-save-blocked"
                    className="min-w-0 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400 max-sm:basis-full! sm:mr-auto sm:self-center"
                  >
                    {dialogConflict.blockedReason}
                  </p>
                ) : null}
                <DialogClose asChild>
                  <Button type="button" variant="ghost">
                    {ACCESS_SETTINGS_COPY.cancelAction}
                  </Button>
                </DialogClose>
                <Button
                  type="submit"
                  loading={isSaving}
                  disabled={isSaving || dialogConflict.hasConflict}
                  {...(dialogConflict.hasConflict
                    ? { 'aria-describedby': 'access-profile-save-blocked' }
                    : {})}
                >
                  {ACCESS_SETTINGS_COPY.saveChangesAction}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      <ConfirmDialog
        open={profilePendingOpen !== null}
        onOpenChange={(open) => {
          if (!open) setProfilePendingOpen(null);
        }}
        title={
          profilePendingOpen
            ? ACCESS_SETTINGS_COPY.discardDialogTitle(profilePendingOpen.profile.name)
            : ''
        }
        description={
          creationDraft
            ? ACCESS_SETTINGS_COPY.discardDraftDescription
            : ACCESS_SETTINGS_COPY.discardChangesDescription(selectedProfile?.name ?? '')
        }
        confirmLabel={ACCESS_SETTINGS_COPY.discardConfirmAction}
        cancelLabel={ACCESS_SETTINGS_COPY.keepEditingAction}
        tone="softDestructive"
        onConfirm={() => {
          if (profilePendingOpen) {
            openProfile(profilePendingOpen.profile, profilePendingOpen.focusPanel);
          }
        }}
      />

      <ConfirmDialog
        open={profilePendingDeletion !== null}
        onOpenChange={(open) => {
          if (!open) {
            closeDeletionDialog();
          }
        }}
        title={
          profilePendingDeletion
            ? ACCESS_SETTINGS_COPY.deleteDialogTitle(profilePendingDeletion.name)
            : ''
        }
        description={ACCESS_SETTINGS_COPY.deleteDialogDescription}
        confirmLabel={ACCESS_SETTINGS_COPY.deleteConfirmAction}
        cancelLabel={ACCESS_SETTINGS_COPY.cancelAction}
        tone="destructive"
        loading={isSaving}
        returnFocusFallbackRef={profilesTitleRef}
        onConfirm={() => void confirmProfileDeletion()}
      />
    </div>
  );
}
