// apps/portal/src/components/users/UsersClient.tsx
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, Copy, ShieldAlert } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Panel,
  SkeletonBlock,
  PageHeader,
} from '@iwana/ui';
import { PortalActionHintButton } from '@/components/shared/PortalActionHintButton';
import { isUuid } from '@/components/assurance/assurance-ticket-links';
import { UsersTable } from './UsersTable';
import { CreateUserModal } from './CreateUserModal';
import { BulkImportUsersModal } from './BulkImportUsersModal';
import { resolveCompanyRolesAccess, type CompanyRolesLoadStatus } from './users-import-rules';
import { findStandardTemplate, hasSameIds } from './standard-template';
import { readActiveBulkJobId } from './bulk-import-job-storage';
import { buildUsersExportCsv, buildUsersExportFilename } from './users-export';
import { EditUserModal } from './EditUserModal';
import { DeleteUserDialog } from './DeleteUserDialog';
import { getForbiddenUsersMessage } from './users-api-error';
import { ResetPasswordDialog } from './ResetPasswordDialog';
import {
  accessControlApi,
  usersApi,
  type AccessPermissionsCatalog,
  type AccessProfileView,
  type InternalUser,
  type ListUsersParams,
  type CreateInternalUserDto,
  type UpdateInternalUserDto,
  type UsersPaginationMeta,
  ApiError,
} from '@/lib/api-client';
import { triggerBlobDownload } from '@/lib/blob-download';
import { ensureIdempotencyKey } from '@/lib/idempotency-key';
import { listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { useAuth } from '@/components/auth/AuthProvider';
import { usePermissions } from '@/components/access-control/permissions-context';
import { AccessPermissionKey, isPlatformOnlyRole, UserRole } from '@iwana/shared';

const PARTIAL_CREATE_PROFILES_ERROR =
  'El usuario se creó, pero no se pudieron asignar los roles de empresa. Reintenta solo la asignación desde editar usuario; no vuelvas a crearlo.';

const PARTIAL_EDIT_PROFILES_ERROR =
  'El usuario se actualizó, pero no se pudieron asignar los roles de empresa. Reintenta solo la asignación de roles; no hace falta volver a editar el resto de datos.';

const GENERIC_OPERATION_ERROR = 'No fue posible completar la operación. Intenta de nuevo.';
const OPEN_LINK_NOT_FOUND = 'No encontramos ese usuario. Puede que ya no exista.';

/** Status HTTP cuyos mensajes de API son seguros para mostrar al usuario (FE-16). */
const USER_FACING_API_STATUSES = new Set([400, 409, 422]);
const USERS_FILTER_KEYS = ['search', 'status', 'role'] as const;
/** Columnas de orden que revelan campos de seguridad (ADR-120 ola 7, D-3). */
const USERS_SECURITY_SORT_FIELDS: ReadonlySet<string> = new Set([
  'role',
  'mfa',
  'reset',
  'lastLogin',
]);

function mapError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Tu sesión expiró. Inicia sesión nuevamente.';
    if (error.status === 403) return getForbiddenUsersMessage(error);
    if (USER_FACING_API_STATUSES.has(error.status)) return error.message;
    return GENERIC_OPERATION_ERROR;
  }
  return GENERIC_OPERATION_ERROR;
}

export function UsersClient() {
  const { user } = useAuth();
  const { hasPermission, status: permissionsStatus } = usePermissions();
  // ADR-120 ola 7, D-9: ver, editar y exportar salen del permiso efectivo, no del rol. La consola de
  // plataforma no trae permisos efectivos (SR7-01) y conserva la lectura completa. Con los permisos
  // degradados, el administrador conserva el acceso (techo estático) y el API sigue siendo la autoridad.
  // `user !== null` primero: TypeScript usa esta condicion con alias para estrechar `user` en el JSX.
  const isPlatform = user !== null && isPlatformOnlyRole(user.role);
  const degradedAdmin =
    user !== null && permissionsStatus === 'degraded' && user.role === UserRole.ADMIN;
  const canRead =
    user !== null && (isPlatform || degradedAdmin || hasPermission(AccessPermissionKey.USERS_READ));
  const canManage = isPlatform || degradedAdmin || hasPermission(AccessPermissionKey.USERS_MANAGE);
  const canEditData = hasPermission(AccessPermissionKey.USERS_DATA_MANAGE);
  const canEdit = canManage || canEditData;
  const canExport = isPlatform || degradedAdmin || hasPermission(AccessPermissionKey.USERS_EXPORT);
  const canSeeSecurity =
    isPlatform || degradedAdmin || hasPermission(AccessPermissionKey.USERS_SECURITY_READ);
  const canReadProfiles = degradedAdmin || hasPermission(AccessPermissionKey.ACCESS_PROFILES_READ);
  const canReadCatalog =
    canReadProfiles &&
    (degradedAdmin || hasPermission(AccessPermissionKey.ACCESS_PERMISSIONS_READ));
  /** Orden por un campo de seguridad: el API lo rechaza (403) sin `users.security.read`. */
  const sortNeedsSecurity = (by: string) => USERS_SECURITY_SORT_FIELDS.has(by);

  const [users, setUsers] = useState<InternalUser[]>([]);
  const [meta, setMeta] = useState<UsersPaginationMeta | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { page, pageSize, filters, sort, setPage, setPageSize, setFilters, setQuery, setSort } =
    useTableQueryState({ filterKeys: USERS_FILTER_KEYS });
  const [resolvedParams, setResolvedParams] = useState<ListUsersParams | null>(null);
  /** Texto inmediato del input; el filtro aplicado permanece en la dirección. */

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isBulkImportOpen, setIsBulkImportOpen] = useState(false);
  const [activeBulkJobId, setActiveBulkJobId] = useState<string | null>(null);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isResetPasswordOpen, setIsResetPasswordOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<InternalUser | null>(null);
  const [preparingEditUserId, setPreparingEditUserId] = useState<string | null>(null);
  const [openLinkError, setOpenLinkError] = useState<string | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [actionError, setActionError] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [newUserEmail, setNewUserEmail] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<'ok' | 'error' | null>(null);
  const [tempSecretsSaved, setTempSecretsSaved] = useState(false);
  const [tempConfirmClose, setTempConfirmClose] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<{
    message: string;
    truncated: boolean;
  } | null>(null);
  const [accessCatalog, setAccessCatalog] = useState<AccessPermissionsCatalog | null>(null);
  const [availableProfiles, setAvailableProfiles] = useState<AccessProfileView[]>([]);
  /**
   * Roles de empresa para la importación: se cargan aparte del catálogo de permisos para
   * que un fallo del catálogo no los oculte (spec 2026-11-28 §2.3).
   */
  const [importProfiles, setImportProfiles] = useState<AccessProfileView[]>([]);
  const [importProfilesStatus, setImportProfilesStatus] =
    useState<CompanyRolesLoadStatus>('loading');
  // §2.3: importar roles de empresa exige verlos y asignarlos, con permisos y roles ya cargados.
  const companyRolesAccess = resolveCompanyRolesAccess({
    permissionsStatus,
    canRead: hasPermission(AccessPermissionKey.ACCESS_PROFILES_READ),
    canAssign: hasPermission(AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE),
    profilesStatus: importProfilesStatus,
  });
  const [selectedUserCompanyRoleIds, setSelectedUserCompanyRoleIds] = useState<string[]>([]);

  const listRequestRef = useRef(0);
  /** Trigger de fila (edit/delete/reset) para restaurar foco al cerrar dialogs. */
  const actionTriggerRef = useRef<HTMLElement | null>(null);

  /** FE-02: una clave por intención (abrir modal / primer submit); se reutiliza en reintentos. */
  const createIdempotencyKeyRef = useRef<string | null>(null);
  const editIdempotencyKeyRef = useRef<string | null>(null);
  const resetPasswordIdempotencyKeyRef = useRef<string | null>(null);

  const captureActionTrigger = () => {
    actionTriggerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
  };

  const restoreActionTriggerFocus = () => {
    const trigger = actionTriggerRef.current;
    actionTriggerRef.current = null;
    if (trigger?.isConnected) {
      trigger.focus();
    }
  };

  useEffect(() => {
    setActiveBulkJobId(readActiveBulkJobId());
  }, []);

  // append=true cuando el usuario pulsa "Cargar más"; en ese caso se concatenan los
  // resultados al final de la lista en lugar de reemplazarla.
  const loadUsers = useCallback(async (params: ListUsersParams, append = false) => {
    const requestId = ++listRequestRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const result = await usersApi.list(params);
      if (listRequestRef.current !== requestId) return;
      const data = Array.isArray(result?.data) ? result.data : [];
      const normalizedMeta = normalizeListMeta(result?.meta, {
        dataLength: data.length,
        ...(params.limit !== undefined ? { limit: params.limit } : {}),
      });
      setUsers((prev) => (append ? [...prev, ...data] : data));
      setMeta(normalizedMeta);
      setResolvedParams(params);
    } catch (err: unknown) {
      if (listRequestRef.current === requestId) setError(mapError(err));
    } finally {
      if (listRequestRef.current === requestId) setIsLoading(false);
    }
  }, []);

  const isPageMode = meta?.capabilities?.randomAccess === true;
  const cursorParams = useMemo((): ListUsersParams => {
    const params: ListUsersParams = { limit: pageSize };
    if (filters.search) params.search = filters.search;
    if (filters.status) params.status = filters.status;
    if (filters.role && canSeeSecurity) params.role = filters.role;
    return params;
  }, [canSeeSecurity, filters, pageSize]);
  const requestParams = useMemo(
    () => ({
      ...cursorParams,
      page,
      ...(sort && (canSeeSecurity || !sortNeedsSecurity(sort.by))
        ? { sortBy: sort.by, sortDir: sort.dir }
        : {}),
    }),
    [canSeeSecurity, cursorParams, page, sort],
  );

  useEffect(() => {
    if (!canRead) {
      return;
    }
    void loadUsers(requestParams);
  }, [canRead, loadUsers, requestParams]);

  useEffect(() => {
    if (resolvedParams === requestParams && meta) {
      const actualPage = isPageMode ? (meta.page ?? 1) : 1;
      if (actualPage !== page) setQuery({ page: actualPage });
    }
  }, [isPageMode, meta, page, requestParams, resolvedParams, setQuery]);

  useEffect(() => {
    // Los roles y el catálogo solo los usan el alta, la importación y la edición completa
    // (`users.manage`); quien solo lee o corrige datos no los pide (evita un 403 de fondo).
    if (!canRead || !canManage || !canReadProfiles) {
      return;
    }

    let mounted = true;

    // Una sola petición de roles: la importación la usa aunque falle el catálogo.
    const profilesRequest = accessControlApi.listProfiles();
    setImportProfilesStatus('loading');
    void profilesRequest.then(
      (profilesResponse) => {
        if (!mounted) return;
        setImportProfiles(profilesResponse);
        setImportProfilesStatus('ready');
      },
      () => {
        if (mounted) setImportProfilesStatus('error');
      },
    );

    if (canReadCatalog) {
      Promise.all([accessControlApi.listPermissions(), profilesRequest])
        .then(([catalogResponse, profilesResponse]) => {
          if (!mounted) {
            return;
          }

          setAccessCatalog(catalogResponse);
          setAvailableProfiles(profilesResponse);
          setCatalogError(null);
        })
        .catch((err: unknown) => {
          if (!mounted) {
            return;
          }

          setCatalogError(mapError(err));
        });
    }

    return () => {
      mounted = false;
    };
  }, [canRead, canManage, canReadProfiles, canReadCatalog]);

  const handleLoadMore = () => {
    if (meta?.nextCursor) {
      void loadUsers({ ...cursorParams, cursor: meta.nextCursor }, true);
    }
  };

  /** ADR-065: navegación a página arbitraria (push para soportar Atrás del navegador). */
  const handlePageChange = useCallback(
    (nextPage: number) => {
      setPage(nextPage);
    },
    [setPage],
  );

  /**
   * Actualiza el valor del input de búsqueda y dispara una nueva carga con debounce de 300ms.
   * Preserva status y role (FE-01).
   */
  // La pausa al teclear (200 ms) es la de `ListToolbar`: aquí no se suma otra.
  const handleSearchChange = (value: string) => {
    setFilters({ search: value });
  };

  const handleStatusChange = (value: string) => {
    setFilters({ status: value });
  };

  const handleRoleChange = (value: string) => {
    setFilters({ role: value });
  };

  const handleClearFilters = () => {
    setFilters({ search: null, status: null, role: null });
  };

  /**
   * Descarga los usuarios de los filtros aplicados con todos sus datos y roles
   * de empresa. Sin filtros, descarga todo el directorio (hasta el tope de la API).
   */
  const handleExport = async () => {
    setIsExporting(true);
    setExportError(null);
    setExportNotice(null);
    try {
      const result = await usersApi.exportAll({
        ...(filters.search ? { search: filters.search } : {}),
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.role && canSeeSecurity ? { role: filters.role } : {}),
      });
      const rows = Array.isArray(result?.data) ? result.data : [];
      const csv = buildUsersExportCsv(rows);
      triggerBlobDownload(
        new Blob([csv], { type: 'text/csv;charset=utf-8' }),
        buildUsersExportFilename(),
      );
      const truncated = result.meta?.truncated === true;
      setExportNotice({
        truncated,
        message: truncated
          ? `Se exportaron ${result.meta.exported} de ${result.meta.total} usuarios, el máximo por archivo. Usa los filtros para exportar el resto.`
          : `Se exportaron ${rows.length} usuario${rows.length !== 1 ? 's' : ''}.`,
      });
    } catch (err: unknown) {
      setExportError(
        err instanceof ApiError && err.status === 403
          ? 'No tienes permisos para exportar usuarios.'
          : mapError(err),
      );
    } finally {
      setIsExporting(false);
    }
  };

  const handleCreate = async (dto: CreateInternalUserDto, companyRoleIds: string[]) => {
    setActionError(null);
    setActionSuccess(null);
    setTempPassword(null);
    setNewUserEmail(null);
    setIsSubmitting(true);
    const idempotencyKey = ensureIdempotencyKey(createIdempotencyKeyRef);
    try {
      const result = await usersApi.create(dto, idempotencyKey);
      let profilesFailed = false;
      // El API ya asignó el acceso estándar de la categoría: solo se reemplaza el conjunto si
      // el administrador lo cambió (otros roles o el acceso estándar desmarcado).
      const assignedByDefault = findStandardTemplate(availableProfiles, dto.role);
      if (!hasSameIds(companyRoleIds, assignedByDefault ? [assignedByDefault.id] : [])) {
        try {
          await accessControlApi.replaceUserProfiles(result.id, { profileIds: companyRoleIds });
        } catch {
          profilesFailed = true;
          setActionError(PARTIAL_CREATE_PROFILES_ERROR);
        }
      }

      setNewUserEmail(dto.email);
      createIdempotencyKeyRef.current = null;

      if ('temporaryPassword' in result && result.temporaryPassword) {
        setTempSecretsSaved(false);
        setTempConfirmClose(false);
        setTempPassword(result.temporaryPassword);
      } else if (!profilesFailed) {
        setIsCreateOpen(false);
      }

      void loadUsers(requestParams);
    } catch (err: unknown) {
      setActionError(mapError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEdit = async (dto: UpdateInternalUserDto, companyRoleIds: string[]) => {
    if (!selectedUser) return;
    setActionError(null);
    setActionSuccess(null);
    setIsSubmitting(true);
    try {
      const userId = selectedUser.id;
      const normalizedInitialCompanyRoleIds = [...selectedUserCompanyRoleIds].sort();
      const normalizedNextCompanyRoleIds = [...companyRoleIds].sort();
      const companyRolesChanged =
        normalizedInitialCompanyRoleIds.join('|') !== normalizedNextCompanyRoleIds.join('|');

      let userUpdated = false;
      if (Object.keys(dto).length > 0) {
        const idempotencyKey = ensureIdempotencyKey(editIdempotencyKeyRef);
        // Sin `users.manage` solo se corrigen datos de la persona, por su ruta propia (D-2).
        await (canManage
          ? usersApi.update(userId, dto, idempotencyKey)
          : usersApi.updateProfile(userId, dto, idempotencyKey));
        userUpdated = true;
      }

      if (canManage && companyRolesChanged) {
        try {
          await accessControlApi.replaceUserProfiles(userId, { profileIds: companyRoleIds });
        } catch (err: unknown) {
          setActionError(userUpdated ? PARTIAL_EDIT_PROFILES_ERROR : mapError(err));
          return;
        }
      }

      editIdempotencyKeyRef.current = null;
      setActionSuccess('Usuario actualizado correctamente.');
      setIsEditOpen(false);
      setSelectedUser(null);
      setSelectedUserCompanyRoleIds([]);
      void loadUsers(requestParams);
    } catch (err: unknown) {
      setActionError(mapError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedUser) return;
    setActionError(null);
    setActionSuccess(null);
    setIsSubmitting(true);
    try {
      await usersApi.remove(selectedUser.id);
      setActionSuccess('Usuario eliminado correctamente.');
      setIsDeleteOpen(false);
      setSelectedUser(null);
      window.requestAnimationFrame(() => {
        restoreActionTriggerFocus();
      });
      void loadUsers(requestParams);
    } catch (err: unknown) {
      setActionError(mapError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  /**
   * Confirma el reinicio de contraseña para el usuario seleccionado.
   * Genera una contraseña temporal y la expone al admin para que la entregue manualmente.
   */
  const handleResetPasswordConfirm = async () => {
    if (!selectedUser) return;
    setActionError(null);
    setIsSubmitting(true);
    const idempotencyKey = ensureIdempotencyKey(resetPasswordIdempotencyKeyRef);
    try {
      const result = await usersApi.resetPassword(selectedUser.id, {
        idempotencyKey,
      });
      resetPasswordIdempotencyKeyRef.current = null;
      setTempSecretsSaved(false);
      setTempConfirmClose(false);
      setCopyFeedback(null);
      setTempPassword(result.temporaryPassword);
      setNewUserEmail(selectedUser.email);
      setIsResetPasswordOpen(false);
      window.requestAnimationFrame(() => {
        restoreActionTriggerFocus();
      });
    } catch (err: unknown) {
      setActionError(mapError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const openCreate = () => {
    setActionError(null);
    setActionSuccess(null);
    setTempPassword(null);
    setNewUserEmail(null);
    createIdempotencyKeyRef.current = crypto.randomUUID();
    setIsCreateOpen(true);
  };

  const openBulkImport = () => {
    setActionError(null);
    setActionSuccess(null);
    setTempPassword(null);
    setNewUserEmail(null);
    setIsBulkImportOpen(true);
  };

  /** FE-11: feedback inmediato en el botón Editar mientras cargan permisos. */
  const openEdit = async (userToEdit: InternalUser) => {
    captureActionTrigger();
    const editTrigger = actionTriggerRef.current;
    setPreparingEditUserId(userToEdit.id);
    setSelectedUser(userToEdit);
    setActionError(null);
    setActionSuccess(null);
    setTempPassword(null);
    setNewUserEmail(null);
    editIdempotencyKeyRef.current = crypto.randomUUID();
    try {
      if (canManage) {
        const summary = await accessControlApi.getEffectivePermissions(userToEdit.id);
        setSelectedUserCompanyRoleIds(
          (summary.profileSources ?? []).map((source) => source.profileId),
        );
      } else {
        setSelectedUserCompanyRoleIds([]);
      }
    } catch (err: unknown) {
      setActionError(mapError(err));
      setSelectedUserCompanyRoleIds([]);
    } finally {
      setPreparingEditUserId(null);
    }
    // OperationalSidePeek restaura foco al cerrar; reenfocar el trigger antes de abrir
    // para que capture el elemento correcto tras el await de permisos.
    if (editTrigger?.isConnected) {
      editTrigger.focus();
    }
    setIsEditOpen(true);
  };

  // Enlace de la búsqueda global (ADR-119, DEC-4): `?abrir={id}` abre la edición de ese usuario y se
  // quita de la URL. El usuario puede no estar en la página del listado, así que se carga por id.
  const userToOpen = searchParams.get('abrir')?.trim() ?? '';
  const handledOpenRef = useRef('');
  // `openEdit` se redefine en cada render; el efecto del enlace solo debe correr por el parámetro.
  const openEditRef = useRef(openEdit);
  useEffect(() => {
    openEditRef.current = openEdit;
  });
  useEffect(() => {
    if (!userToOpen) {
      handledOpenRef.current = '';
      return;
    }
    if (!canRead || !canEdit || handledOpenRef.current === userToOpen) {
      return;
    }

    handledOpenRef.current = userToOpen;
    const rest = new URLSearchParams(searchParams.toString());
    rest.delete('abrir');
    const restQuery = rest.toString();
    router.replace(restQuery ? `${pathname}?${restQuery}` : pathname, { scroll: false });
    setOpenLinkError(null);

    // El id viene de la URL: solo un UUID llega a la ruta de la API.
    if (!isUuid(userToOpen)) {
      setOpenLinkError(OPEN_LINK_NOT_FOUND);
      return;
    }
    usersApi.getById(userToOpen).then(
      (found) => openEditRef.current(found),
      (err: unknown) => {
        setOpenLinkError(
          err instanceof ApiError && (err.status === 400 || err.status === 404)
            ? OPEN_LINK_NOT_FOUND
            : mapError(err),
        );
      },
    );
  }, [canEdit, canRead, pathname, router, searchParams, userToOpen]);

  const openDelete = (userToDelete: InternalUser) => {
    captureActionTrigger();
    setSelectedUser(userToDelete);
    setActionError(null);
    setActionSuccess(null);
    setTempPassword(null);
    setNewUserEmail(null);
    setIsDeleteOpen(true);
  };

  /**
   * Abre el dialog de confirmación de reinicio de contraseña para el usuario seleccionado.
   * Resetea los estados de acción previos para evitar mensajes residuales.
   */
  const openResetPassword = (userToReset: InternalUser) => {
    captureActionTrigger();
    setSelectedUser(userToReset);
    setActionError(null);
    setActionSuccess(null);
    setTempPassword(null);
    setNewUserEmail(null);
    resetPasswordIdempotencyKeyRef.current = crypto.randomUUID();
    setIsResetPasswordOpen(true);
  };

  const closeModals = () => {
    const shouldRestoreFocus = isDeleteOpen || isResetPasswordOpen;
    setIsEditOpen(false);
    setIsDeleteOpen(false);
    setIsResetPasswordOpen(false);
    setSelectedUser(null);
    setActionError(null);
    setActionSuccess(null);
    setTempPassword(null);
    setNewUserEmail(null);
    setSelectedUserCompanyRoleIds([]);
    setPreparingEditUserId(null);
    editIdempotencyKeyRef.current = null;
    resetPasswordIdempotencyKeyRef.current = null;
    // Edit usa OperationalSidePeek (restaura foco solo). Delete/Reset necesitan restore explícito.
    if (shouldRestoreFocus) {
      window.requestAnimationFrame(() => {
        restoreActionTriggerFocus();
      });
    } else {
      actionTriggerRef.current = null;
    }
  };

  const dismissTempPassword = () => {
    setTempPassword(null);
    setNewUserEmail(null);
    setCopyFeedback(null);
    setTempSecretsSaved(false);
    setTempConfirmClose(false);
  };

  const requestDismissTempPassword = () => {
    if (tempPassword && !tempSecretsSaved) {
      setTempConfirmClose(true);
      return;
    }
    dismissTempPassword();
  };

  const handleCopyTempPassword = async () => {
    if (!tempPassword) return;
    setCopyFeedback(null);
    try {
      await navigator.clipboard.writeText(tempPassword);
      setCopyFeedback('ok');
      setTempSecretsSaved(true);
      setTempConfirmClose(false);
    } catch {
      setCopyFeedback('error');
    }
  };

  // ADR-065: la modalidad se deriva exclusivamente de capabilities.randomAccess.
  // La ausencia de page/totalPages solo deja al pager sin datos de navegación;
  // nunca convierte una respuesta cursor en una tabla numerada.
  const metaPage = meta?.page;
  const metaTotalPages = meta?.totalPages;
  const effectivePage = metaPage ?? 1;
  const pageCount = metaTotalPages ?? 1;
  const metaLimit = meta?.limit ?? pageSize;
  const metaTotal = meta?.total ?? 0;
  const { from, to } = listPageWindow({ page: effectivePage, limit: metaLimit, total: metaTotal });

  // Con los permisos sin cargar `hasPermission` responde false: no es una negativa real.
  if (!canRead && permissionsStatus === 'loading') {
    return (
      <div className="space-y-6" aria-busy="true">
        <PageHeader title="Usuarios" description="Verificando acceso" />
        <SkeletonBlock className="h-80" />
      </div>
    );
  }

  if (!canRead) {
    return (
      <div className="space-y-6">
        <PageHeader title="Usuarios" description="Acceso restringido" />
        <Alert variant="warning" icon={<ShieldAlert />}>
          <AlertTitle>Permisos insuficientes</AlertTitle>
          <AlertDescription>
            Tu usuario no tiene acceso al listado de usuarios internos.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Usuarios internos"
        description={`${meta?.total ?? 0} usuario${(meta?.total ?? 0) !== 1 ? 's' : ''} en total`}
      />

      {activeBulkJobId && !isBulkImportOpen && (
        <Alert
          variant="primary"
          action={
            <Button type="button" variant="outline" size="sm" onClick={openBulkImport}>
              Ver estado
            </Button>
          }
        >
          <AlertTitle>Importación de usuarios en curso</AlertTitle>
          <AlertDescription>
            La importación sigue en segundo plano. Puedes ver el estado o el resultado cuando
            termine.
          </AlertDescription>
        </Alert>
      )}

      {actionSuccess && !actionError && !tempPassword && (
        <Alert variant="success" onClose={() => setActionSuccess(null)}>
          <AlertTitle>Operación completada</AlertTitle>
          <AlertDescription>{actionSuccess}</AlertDescription>
        </Alert>
      )}

      {exportError && (
        <Alert variant="error" icon={<AlertTriangle />}>
          <AlertTitle>No se pudo exportar</AlertTitle>
          <AlertDescription>{exportError}</AlertDescription>
        </Alert>
      )}

      {exportNotice && !exportError && exportNotice.truncated && (
        <Alert variant="warning" icon={<AlertTriangle />}>
          <AlertTitle>Exportación parcial</AlertTitle>
          <AlertDescription>{exportNotice.message}</AlertDescription>
        </Alert>
      )}

      {exportNotice && !exportError && !exportNotice.truncated && (
        <Alert variant="success" onClose={() => setExportNotice(null)}>
          <AlertTitle>Operación completada</AlertTitle>
          <AlertDescription>{exportNotice.message}</AlertDescription>
        </Alert>
      )}

      {openLinkError && (
        <Alert
          variant="warning"
          icon={<AlertTriangle />}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setOpenLinkError(null)}
            >
              Cerrar aviso
            </Button>
          }
        >
          <AlertTitle>No fue posible abrir el usuario</AlertTitle>
          <AlertDescription>{openLinkError}</AlertDescription>
        </Alert>
      )}

      {catalogError && (
        <Alert variant="warning" icon={<AlertTriangle />}>
          <AlertTitle>Catálogo de perfiles</AlertTitle>
          <AlertDescription>{catalogError}</AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert
          variant="error"
          icon={<AlertTriangle />}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadUsers(requestParams)}
            >
              Reintentar
            </Button>
          }
        >
          <AlertTitle>Incidente en la carga</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Panel
        padding="none"
        title="Listado de usuarios"
        description="Filtra y gestiona los accesos del equipo interno de la empresa."
      >
        <UsersTable
          users={users}
          isLoading={isLoading}
          meta={meta}
          onEdit={openEdit}
          onDelete={openDelete}
          onResetPassword={openResetPassword}
          onLoadMore={handleLoadMore}
          page={isPageMode ? effectivePage : undefined}
          pageCount={isPageMode ? pageCount : undefined}
          from={isPageMode ? from : undefined}
          to={isPageMode ? to : undefined}
          onPageChange={isPageMode ? handlePageChange : undefined}
          pageSize={isPageMode ? pageSize : undefined}
          onPageSizeChange={isPageMode ? setPageSize : undefined}
          isPageMode={isPageMode}
          onSortChange={setSort}
          searchValue={filters.search ?? ''}
          statusFilter={filters.status ?? ''}
          roleFilter={filters.role ?? ''}
          onSearchChange={handleSearchChange}
          onStatusChange={handleStatusChange}
          onRoleChange={handleRoleChange}
          onClearFilters={handleClearFilters}
          onCreateUser={openCreate}
          onImportCsv={openBulkImport}
          onExportCsv={canExport ? () => void handleExport() : undefined}
          isExporting={isExporting}
          currentUserId={user?.id}
          currentUserRole={user?.role}
          preparingEditUserId={preparingEditUserId}
          canManage={canManage}
          canEdit={canEdit}
          canSeeSecurity={canSeeSecurity}
        />
      </Panel>

      <CreateUserModal
        isOpen={isCreateOpen}
        onClose={() => {
          setIsCreateOpen(false);
          createIdempotencyKeyRef.current = null;
        }}
        onSubmit={handleCreate}
        isSubmitting={isSubmitting}
        error={actionError}
        accessCatalog={accessCatalog}
        availableProfiles={availableProfiles}
        tempPassword={tempPassword}
        tempPasswordEmail={newUserEmail}
        onDismissSuccess={dismissTempPassword}
      />

      <BulkImportUsersModal
        isOpen={isBulkImportOpen}
        onClose={() => setIsBulkImportOpen(false)}
        resumeJobId={activeBulkJobId}
        onActiveJobChange={setActiveBulkJobId}
        onSuccess={() => {
          void loadUsers(requestParams);
        }}
        availableProfiles={importProfiles}
        companyRolesAccess={companyRolesAccess}
      />

      {/* Modal de contraseña temporal tras reset desde la tabla */}
      {!isCreateOpen && tempPassword && newUserEmail && (
        <Dialog
          open={true}
          onOpenChange={(open) => {
            if (!open) {
              requestDismissTempPassword();
            }
          }}
        >
          <DialogContent aria-labelledby="reset-success-title" size="sm">
            <DialogHeader className="space-y-1">
              <DialogTitle id="reset-success-title">Contraseña temporal generada</DialogTitle>
              <DialogDescription>
                Entrega esta contraseña a{' '}
                <span className="font-medium text-iwana-primary dark:text-white">
                  {newUserEmail}
                </span>
                . Deberá cambiarla en el próximo inicio de sesión.
              </DialogDescription>
            </DialogHeader>
            <DialogBody>
              {tempConfirmClose && (
                <Alert
                  variant="warning"
                  className="mt-4"
                  action={
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setTempConfirmClose(false)}
                      >
                        Seguir aquí
                      </Button>
                      <Button type="button" variant="lime" size="sm" onClick={dismissTempPassword}>
                        Ya la guardé
                      </Button>
                    </div>
                  }
                >
                  <AlertTitle>Contraseña temporal</AlertTitle>
                  <AlertDescription>
                    ¿Ya guardaste la contraseña temporal? No podrás verla de nuevo.
                  </AlertDescription>
                </Alert>
              )}

              <Alert variant="warning" className="mt-4">
                <AlertTitle>Contraseña de un solo uso</AlertTitle>
                <AlertDescription>
                  Esta contraseña solo se muestra una vez. El usuario deberá cambiarla en el próximo
                  inicio de sesión.
                </AlertDescription>
              </Alert>

              <div className="mt-4 flex items-center gap-2 rounded-2xl border border-line bg-iwana-surface-soft px-4 py-3 dark:bg-dark-surface-3">
                <code className="flex-1 break-all font-mono text-sm text-iwana-primary dark:text-white select-all">
                  {tempPassword}
                </code>
                <PortalActionHintButton
                  type="button"
                  variant="ghost"
                  onClick={() => void handleCopyTempPassword()}
                  className="shrink-0"
                  aria-label="Copiar contraseña temporal"
                  hint="Copiar"
                >
                  <Copy className="h-4 w-4" aria-hidden="true" />
                </PortalActionHintButton>
              </div>
              {copyFeedback === 'ok' && (
                <p
                  className="mt-2 text-xs text-iwana-secondary-700 dark:text-iwana-secondary-300"
                  role="status"
                >
                  Contraseña copiada al portapapeles.
                </p>
              )}
              {copyFeedback === 'error' && (
                <p className="mt-2 text-xs text-error-700 dark:text-error-400" role="alert">
                  No se pudo copiar. Selecciona el texto y cópialo manualmente.
                </p>
              )}
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="primary" onClick={requestDismissTempPassword}>
                Entendido
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {selectedUser && (
        <>
          <EditUserModal
            isOpen={isEditOpen}
            user={selectedUser}
            onClose={closeModals}
            onSubmit={handleEdit}
            onEmailChanged={() => void loadUsers(requestParams)}
            isSubmitting={isSubmitting}
            error={actionError}
            accessCatalog={accessCatalog}
            availableProfiles={availableProfiles}
            initialCompanyRoleIds={selectedUserCompanyRoleIds}
            mode={canManage ? 'full' : 'data'}
          />

          <DeleteUserDialog
            isOpen={isDeleteOpen}
            user={selectedUser}
            onClose={closeModals}
            onConfirm={handleDelete}
            isSubmitting={isSubmitting}
            error={actionError}
            isSelfDelete={selectedUser.id === user?.id}
          />

          <ResetPasswordDialog
            isOpen={isResetPasswordOpen}
            user={selectedUser}
            onClose={closeModals}
            onConfirm={handleResetPasswordConfirm}
            isSubmitting={isSubmitting}
            error={actionError}
          />
        </>
      )}
    </div>
  );
}
