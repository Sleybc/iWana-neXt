'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@iwana/ui';
import { PageHeader } from '@/components/layout/PageHeader';
import { PlatformTenantPicker } from '@/components/shared/PlatformTenantPicker';
import { UserCreateModal } from '@/components/users/UserCreateModal';
import { UserManagementModal } from '@/components/users/UserManagementModal';
import { UsersTable, type UserTableSort } from '@/components/users/UsersTable';
import { tenantApi, type TenantListItem, type UserListItem, usersApi } from '@/lib/api-client';
import { mergeUrlSearchParams, withSearchParams } from '@/lib/merge-url-search-params';
import { PLATFORM_UI_COPY, getPlatformUsersSubtitle } from '@/lib/platform-ui-copy';
import { PICKER_SOFT_CAP } from '@/lib/picker-soft-cap';

const PAGE_SIZE = 20;

function pickTenant(tenants: TenantListItem[], slug: string): TenantListItem | null {
  return tenants.find((item) => item.slug === slug) ?? tenants[0] ?? null;
}

export default function UsersPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [tenants, setTenants] = useState<TenantListItem[]>([]);
  const [tenantSlug, setTenantSlug] = useState('');
  const [users, setUsers] = useState<UserListItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [totalUsers, setTotalUsers] = useState(0);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<UserTableSort | null>(null);
  const [openCreateModal, setOpenCreateModal] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserListItem | null>(null);
  /** Incrementar para forzar recarga del listado desde el servidor. */
  const [refreshKey, setRefreshKey] = useState(0);
  /** Error visible al cargar usuarios — muestra el mensaje real del API. */
  const [loadError, setLoadError] = useState<string | null>(null);

  const requestedTenantSlug = searchParams.get('tenant')?.trim() ?? '';
  const requestedSearch = searchParams.get('search')?.trim() ?? '';
  const requestedStatus = searchParams.get('status')?.trim() ?? '';
  const requestedRole = searchParams.get('role')?.trim() ?? '';
  const requestedUserId = searchParams.get('openUser')?.trim() ?? '';
  // `openUser` que el cierre acaba de retirar: `router.replace` es asíncrono, así
  // que durante unos renders la URL aún lo trae con la ficha ya cerrada. Sin esta
  // marca, una recarga de `users` en ese intervalo reabría la ficha.
  const closingUserIdRef = useRef<string | null>(null);

  // La carga de empresas lee la de la URL por ref: con `requestedTenantSlug` en sus dependencias
  // volvía a pedir la lista cuando la URL pasaba a llevar la empresa elegida.
  const requestedTenantSlugRef = useRef(requestedTenantSlug);
  requestedTenantSlugRef.current = requestedTenantSlug;

  useEffect(() => {
    const loadTenants = async () => {
      try {
        // ADR-064 excepción picker: soft-cap, no tabla operativa.
        const active = await tenantApi.list({
          limit: PICKER_SOFT_CAP,
          offset: 0,
          status: 'ACTIVE',
        });
        setTenants(active);
        const initialTenant = pickTenant(active, requestedTenantSlugRef.current);

        if (initialTenant) {
          setTenantSlug(initialTenant.slug);
        }
      } catch {
        setTenants([]);
        setTenantSlug('');
      }
    };

    void loadTenants();
  }, []);

  // Una empresa distinta en la URL (p. ej. «Atrás») cambia la elegida sin pedir la lista otra vez.
  useEffect(() => {
    const requested = tenants.find((item) => item.slug === requestedTenantSlug);

    if (requested) {
      setTenantSlug((current) => (current === requested.slug ? current : requested.slug));
    }
  }, [requestedTenantSlug, tenants]);

  // Persistencia URL: tenant (+ conserva search/status/role/openUser)
  const lastRequestedTenantSlugRef = useRef(requestedTenantSlug);
  useEffect(() => {
    const urlChanged = lastRequestedTenantSlugRef.current !== requestedTenantSlug;
    lastRequestedTenantSlugRef.current = requestedTenantSlug;

    if (!tenantSlug) {
      return;
    }

    // Una empresa nueva en la URL (p. ej. «Atrás») la adopta el efecto anterior. Escribir aquí la
    // elegida, aún la vieja, la revertiría y los dos efectos se pelearían sin fin.
    if (
      urlChanged &&
      requestedTenantSlug !== tenantSlug &&
      tenants.some((item) => item.slug === requestedTenantSlug)
    ) {
      return;
    }

    const query = mergeUrlSearchParams(searchParams, {
      tenant: tenantSlug,
      search: requestedSearch || null,
      status: requestedStatus || null,
      role: requestedRole || null,
      openUser: requestedUserId || null,
    });
    const current = searchParams.toString();
    if (query === current) {
      return;
    }
    router.replace(withSearchParams(pathname, query), { scroll: false });
  }, [
    pathname,
    requestedRole,
    requestedSearch,
    requestedStatus,
    requestedTenantSlug,
    requestedUserId,
    router,
    searchParams,
    tenants,
    tenantSlug,
  ]);

  useEffect(() => {
    setPage(1);
  }, [tenantSlug, requestedSearch, requestedStatus, requestedRole]);

  useEffect(() => {
    if (!tenantSlug) {
      setUsers([]);
      setTotalUsers(0);
      setIsLoading(false);
      return;
    }

    let active = true;
    const loadUsers = async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const response = await usersApi.list(tenantSlug, {
          page,
          limit: PAGE_SIZE,
          ...(sort ? { sortBy: sort.by, sortDir: sort.dir } : {}),
          ...(requestedSearch ? { search: requestedSearch } : {}),
          ...(requestedStatus ? { status: requestedStatus } : {}),
          ...(requestedRole ? { role: requestedRole } : {}),
        });
        if (active) {
          setUsers(response.data ?? []);
          setTotalUsers(response.meta?.total ?? 0);
        }
      } catch (err) {
        if (active) {
          setLoadError(
            err instanceof Error ? err.message : 'Error desconocido al cargar usuarios.',
          );
          setUsers([]);
          setTotalUsers(0);
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void loadUsers();
    return () => {
      active = false;
    };
  }, [tenantSlug, page, sort, refreshKey, requestedSearch, requestedStatus, requestedRole]);

  useEffect(() => {
    if (closingUserIdRef.current !== null && closingUserIdRef.current !== requestedUserId) {
      closingUserIdRef.current = null;
    }
    if (!requestedUserId || closingUserIdRef.current === requestedUserId) {
      return;
    }

    const matchedUser = users.find((user) => user.id === requestedUserId);
    if (matchedUser) {
      setSelectedUser(matchedUser);
    }
  }, [requestedUserId, users]);

  // La ficha abierta por `?openUser=` (búsqueda global) se cierra retirando el
  // parámetro: si quedara en la URL, cada recarga de `users` la reabriría.
  const closeUserManagement = useCallback(() => {
    setSelectedUser(null);
    if (!requestedUserId) {
      return;
    }
    closingUserIdRef.current = requestedUserId;
    router.replace(
      withSearchParams(pathname, mergeUrlSearchParams(searchParams, { openUser: null })),
      { scroll: false },
    );
  }, [pathname, requestedUserId, router, searchParams]);

  const selectedTenantName = useMemo(() => {
    return tenants.find((tenant) => tenant.slug === tenantSlug)?.name ?? 'Sin empresa';
  }, [tenantSlug, tenants]);

  const emptyState = useMemo(() => {
    if (loadError && tenantSlug) {
      return {
        title: `No pudimos mostrar los usuarios de ${selectedTenantName}.`,
        description: 'Reintenta la carga para volver a consultar los accesos internos.',
      };
    }

    if (!tenantSlug) {
      if (tenants.length === 0) {
        return {
          title: 'No hay empresas activas disponibles.',
          description: 'Cuando actives una empresa, podrás revisar aquí sus usuarios.',
        };
      }

      return {
        title: 'Selecciona una empresa para revisar sus usuarios.',
        description: 'Elige una empresa del listado para ver su equipo y gestionar accesos.',
      };
    }

    if (requestedSearch || requestedStatus || requestedRole) {
      return {
        title: `No encontramos usuarios en ${selectedTenantName}.`,
        description: 'Revisa el criterio de búsqueda o crea un usuario interno para continuar.',
      };
    }

    return {
      title: `Aún no hay usuarios en ${selectedTenantName}.`,
      description: 'Crea el primer usuario interno para empezar a gestionar accesos.',
    };
  }, [
    loadError,
    requestedRole,
    requestedSearch,
    requestedStatus,
    selectedTenantName,
    tenantSlug,
    tenants.length,
  ]);

  const totalPages = Math.max(1, Math.ceil(totalUsers / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);

  return (
    <div className="space-y-6">
      <PageHeader
        title={PLATFORM_UI_COPY.users.title}
        subtitle={getPlatformUsersSubtitle(tenantSlug ? selectedTenantName : null)}
      />

      <div className="flex flex-wrap items-center gap-2">
        <PlatformTenantPicker
          tenants={tenants}
          value={tenantSlug}
          onChange={(slug) => {
            setTenantSlug(slug);
            setPage(1);
          }}
          ariaLabel={PLATFORM_UI_COPY.shared.selectTenant}
        />

        <Button
          type="button"
          variant="primary"
          onClick={() => setOpenCreateModal(true)}
          disabled={!tenantSlug}
        >
          {PLATFORM_UI_COPY.users.createAction}
        </Button>
      </div>

      {/* Error visible — facilita el diagnóstico de problemas de API */}
      {loadError && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400"
        >
          <strong>Error al cargar usuarios:</strong> {loadError}
          <button
            type="button"
            className="ml-3 inline-flex min-h-11 items-center underline hover:no-underline"
            onClick={() => setRefreshKey((k) => k + 1)}
          >
            Reintentar
          </button>
        </div>
      )}

      <UsersTable
        users={users}
        isLoading={isLoading}
        total={totalUsers}
        hasNextPage={currentPage < totalPages}
        hasPrevPage={currentPage > 1}
        sort={sort}
        onSortChange={(nextSort) => {
          setSort(nextSort);
          setPage(1);
        }}
        {...(tenantSlug ? { tenantName: selectedTenantName } : {})}
        emptyStateTitle={emptyState.title}
        emptyStateDescription={emptyState.description}
        onPrev={() => setPage(Math.max(1, currentPage - 1))}
        onNext={() => setPage(currentPage + 1)}
        onManage={(user) => setSelectedUser(user)}
      />

      <UserCreateModal
        open={openCreateModal}
        tenantSlug={tenantSlug}
        onClose={() => setOpenCreateModal(false)}
        onCreated={() => {
          // Volver a la primera página y recargar desde el servidor
          setPage(1);
          setRefreshKey((k) => k + 1);
        }}
      />

      <UserManagementModal
        open={Boolean(selectedUser)}
        tenantSlug={tenantSlug}
        tenantName={selectedTenantName}
        user={selectedUser}
        onClose={closeUserManagement}
        onSaved={(updatedUser) => {
          setUsers((prev) => prev.map((item) => (item.id === updatedUser.id ? updatedUser : item)));
          setSelectedUser(updatedUser);
          if (sort) setRefreshKey((k) => k + 1);
        }}
        onDeleted={() => {
          // Recargar lista desde el servidor tras eliminar
          setPage(1);
          setRefreshKey((k) => k + 1);
        }}
      />
    </div>
  );
}
