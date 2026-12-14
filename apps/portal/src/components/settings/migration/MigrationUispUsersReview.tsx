'use client';

import { useEffect, useMemo, useState, type RefObject } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ConfirmDialog,
  EmptyState,
  FilterChip,
  FormField,
  Input,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import { Users } from 'lucide-react';
import {
  AccessPermissionKey,
  MIGRATION_UISP_USER_STATUSES,
  isAccessProfileEffectiveForUser,
  isMigrationImportableUserRole,
  type MigrationImportableUserRole,
  type MigrationUispUser,
  type MigrationUispUserResolveItem,
  type MigrationUispUserStatus,
  type UserRole,
} from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { accessControlApi, ApiError, migrationApi, type AccessProfileView } from '@/lib/api-client';
import { getAccessProfileDisplayName } from '@/lib/system-vocabulary';
import { getDefaultOperationalResource, getPortalUserRoleLabel } from '@/lib/user-labels';
import {
  UISP_IMPORTABLE_ROLE_OPTIONS,
  UISP_USERS_MAX_PER_ACTION,
  UISP_USER_STATUS_PRESENTATION,
  uispActivityLabel,
  uispUserDisplayName,
  uispUsersActionErrorMessage,
} from './migration-uisp-users-labels';
import { MigrationUispUserLinkDialog } from './MigrationUispUserLinkDialog';

type Filter = MigrationUispUserStatus | 'TODOS';
type Dialogs = 'create' | 'discard' | null;
type ProfilesStatus = 'idle' | 'loading' | 'ready' | 'error';
type Busy = 'create' | 'link' | 'discard' | 'reopen' | 'invite' | null;

function countCopy(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`;
}

interface MigrationUispUsersReviewProps {
  users: MigrationUispUser[];
  hasConnection: boolean;
  /** Se llama tras cada acción para volver a leer la lista. */
  onChanged: () => Promise<void> | void;
  /** Tras recuperar descartados: vuelve a traer de UISP sus nombres y correos. */
  onReopened: () => void;
  /** Destino del foco al cerrar un diálogo cuyo botón de origen ya no existe (la fila se resolvió). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null>;
}

export function MigrationUispUsersReview({
  users,
  hasConnection,
  onChanged,
  onReopened,
  returnFocusFallbackRef,
}: MigrationUispUsersReviewProps) {
  const fallbackProps = returnFocusFallbackRef ? { returnFocusFallbackRef } : {};
  const [filter, setFilter] = useState<Filter>('PENDIENTE');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [role, setRole] = useState<MigrationImportableUserRole | ''>('');
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [nameErrors, setNameErrors] = useState<Record<string, string>>({});
  const [operational, setOperational] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Fila pendiente abierta en «Enlazar con…». */
  const [linkRow, setLinkRow] = useState<MigrationUispUser | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const { hasPermission, status: permissionsStatus } = usePermissions();
  // Roles de empresa al crear: exigen verlos y asignarlos (spec 2026-11-15 §2.3, v1.5).
  const canAssignCompanyRoles =
    permissionsStatus === 'ready' &&
    hasPermission(AccessPermissionKey.ACCESS_PROFILES_READ) &&
    hasPermission(AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE);
  const [profiles, setProfiles] = useState<AccessProfileView[]>([]);
  const [profilesStatus, setProfilesStatus] = useState<ProfilesStatus>('idle');
  const [profileIds, setProfileIds] = useState<string[]>([]);

  const counts = useMemo(() => {
    const result = { TODOS: users.length } as Record<Filter, number>;
    for (const status of MIGRATION_UISP_USER_STATUSES) {
      result[status] = users.filter((user) => user.status === status).length;
    }
    return result;
  }, [users]);

  const visible = useMemo(
    () => (filter === 'TODOS' ? users : users.filter((user) => user.status === filter)),
    [users, filter],
  );

  // La selección solo guarda filas visibles: al filtrar o recargar se descartan las demás.
  useEffect(() => {
    setSelected((current) => {
      const visibleIds = new Set(visible.map((user) => user.id));
      const next = new Set([...current].filter((id) => visibleIds.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [visible]);

  const selectedRows = visible.filter((user) => selected.has(user.id));
  const pendingRows = selectedRows.filter((user) => user.status === 'PENDIENTE');
  const linkableRows = pendingRows.filter((user) => user.matchedUserId !== null);
  const invitableRows = selectedRows.filter((user) => user.status === 'CREADO');
  const discardedRows = selectedRows.filter((user) => user.status === 'DESCARTADO');
  /** Solo lo escrito a mano vive en `names`; el nombre importado se calcula al leer. */
  const nameFor = (user: MigrationUispUser) => names[user.id] ?? user.displayName ?? '';
  const unnamedRows = pendingRows.filter((user) => user.source === 'SIN_DATOS');
  const activeRows = pendingRows.filter((user) => user.isActiveInUisp === true);
  const allVisibleSelected = visible.length > 0 && selectedRows.length === visible.length;

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allVisibleSelected ? new Set() : new Set(visible.map((user) => user.id)));
  }

  function tooMany(count: number): boolean {
    if (count <= UISP_USERS_MAX_PER_ACTION) return false;
    setError(`Elige máximo ${UISP_USERS_MAX_PER_ACTION} usuarios a la vez.`);
    return true;
  }

  async function loadProfiles() {
    setProfilesStatus('loading');
    try {
      setProfiles(await accessControlApi.listProfiles());
      setProfilesStatus('ready');
    } catch {
      setProfilesStatus('error');
    }
  }

  const assignableProfiles = useMemo(
    () =>
      role
        ? profiles.filter((profile) => isAccessProfileEffectiveForUser({ profile, user: { role } }))
        : [],
    [profiles, role],
  );

  function toggleProfile(id: string) {
    setProfileIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  async function run(
    kind: Exclude<Busy, null>,
    action: () => Promise<string>,
    mapError?: (actionError: unknown) => string | null,
  ) {
    setBusy(kind);
    setError(null);
    setNotice(null);
    setWarning(null);
    try {
      const message = await action();
      setSelected(new Set());
      setNotice(message);
      await onChanged();
    } catch (actionError) {
      setError(
        mapError?.(actionError) ??
          uispUsersActionErrorMessage(
            actionError,
            'No pudimos completar la acción. Intenta de nuevo.',
          ),
      );
    } finally {
      setBusy(null);
    }
  }

  function openCreate() {
    if (!role || pendingRows.length === 0 || tooMany(pendingRows.length)) return;
    setNameErrors({});
    setOperational(getDefaultOperationalResource(role));
    if (canAssignCompanyRoles && (profilesStatus === 'idle' || profilesStatus === 'error')) {
      void loadProfiles();
    }
    setDialog('create');
  }

  function confirmCreate() {
    if (!role) return;
    const missing: Record<string, string> = {};
    for (const user of unnamedRows) {
      const value = nameFor(user).trim();
      if (value === '') missing[user.id] = 'Escribe un nombre para este usuario.';
      else if (value.length > 120) missing[user.id] = 'Usa máximo 120 caracteres.';
    }
    setNameErrors(missing);
    if (Object.keys(missing).length > 0) return;
    const accessProfileIds = canAssignCompanyRoles
      ? assignableProfiles.filter((profile) => profileIds.includes(profile.id)).map((p) => p.id)
      : [];
    const items: MigrationUispUserResolveItem[] = pendingRows.map((user) => ({
      id: user.id,
      action: 'CREAR',
      role,
      ...(accessProfileIds.length > 0 ? { accessProfileIds } : {}),
      ...(user.source === 'SIN_DATOS' ? { displayName: nameFor(user).trim() } : {}),
      ...(user.isActiveInUisp === true ? { isOperationalResource: operational } : {}),
    }));
    setDialog(null);
    void run(
      'create',
      async () => {
        const result = await migrationApi.resolveUispUsers({ items });
        setNames({});
        setProfileIds([]);
        const missing = result.companyRolesNotAssigned;
        if (missing > 0) {
          setWarning(
            `${countCopy(missing, 'usuario quedó creado', 'usuarios quedaron creados')} sin sus roles de empresa: asígnalos al editar el usuario.`,
          );
        }
        return `${countCopy(items.length, 'usuario creado', 'usuarios creados')} sin acceso. Los activos en UISP podrán entrar cuando les envíes la invitación.`;
      },
      (actionError) =>
        accessProfileIds.length > 0 && actionError instanceof ApiError && actionError.status === 403
          ? 'No tienes permiso para asignar roles de empresa.'
          : null,
    );
  }

  function link() {
    if (linkableRows.length === 0 || tooMany(linkableRows.length)) return;
    const skipped = pendingRows.length - linkableRows.length;
    void run('link', async () => {
      await migrationApi.resolveUispUsers({
        items: linkableRows.map((user) => ({ id: user.id, action: 'ENLAZAR' })),
      });
      const base = `${countCopy(linkableRows.length, 'usuario enlazado', 'usuarios enlazados')} con su usuario de iWana.`;
      return skipped > 0
        ? `${base} ${countCopy(skipped, 'seleccionado no tenía', 'seleccionados no tenían')} coincidencia y siguen pendientes.`
        : base;
    });
  }

  function confirmDiscard() {
    setDialog(null);
    const items = pendingRows.map((user) => ({ id: user.id, action: 'DESCARTAR' as const }));
    void run('discard', async () => {
      await migrationApi.resolveUispUsers({ items });
      return `${countCopy(items.length, 'usuario descartado', 'usuarios descartados')}. Lo suyo queda a nombre de quien importó.`;
    });
  }

  function linkedManually(row: MigrationUispUser, targetLabel: string) {
    setLinkRow(null);
    setError(null);
    setNotice(`El usuario de UISP n.º ${row.uispUserId} quedó enlazado con ${targetLabel}.`);
    setSelected((current) => {
      if (!current.has(row.id)) return current;
      const next = new Set(current);
      next.delete(row.id);
      return next;
    });
    void onChanged();
  }

  function reopen() {
    if (discardedRows.length === 0 || tooMany(discardedRows.length)) return;
    void run('reopen', async () => {
      const result = await migrationApi.reopenUispUsers(discardedRows.map((user) => user.id));
      // Otra persona pudo revisarlas antes: sin filas recuperadas no hay nada que releer.
      if (result.recuperados === 0) return 'Esos usuarios ya no estaban descartados.';
      if (hasConnection) onReopened();
      const back = `${countCopy(result.recuperados, 'usuario volvió', 'usuarios volvieron')} a pendientes.`;
      return hasConnection
        ? `${back} Estamos trayendo otra vez sus nombres desde UISP.`
        : `${back} Registra la conexión con UISP y trae los usuarios para ver sus nombres.`;
    });
  }

  function invite() {
    if (invitableRows.length === 0 || tooMany(invitableRows.length)) return;
    void run('invite', async () => {
      const result = await migrationApi.inviteUispUsers(invitableRows.map((user) => user.id));
      const sent =
        result.invitados === 1
          ? 'Enviamos 1 invitación.'
          : `Enviamos ${result.invitados} invitaciones.`;
      return result.omitidos > 0
        ? `${sent} ${countCopy(result.omitidos, 'usuario no la recibió', 'usuarios no la recibieron')}: solo se invita a quien está pendiente de activar y tiene un correo real.`
        : sent;
    });
  }

  if (users.length === 0) {
    return (
      <EmptyState
        variant="embedded"
        icon={<Users />}
        title="Aún no has traído usuarios de UISP"
        message={
          hasConnection
            ? 'Usa «Traer usuarios de UISP» para ver aquí a tu personal y decidir qué hacer con cada uno.'
            : 'Primero registra la conexión con UISP y luego trae a tu personal.'
        }
      />
    );
  }

  const roleLabel = role ? getPortalUserRoleLabel(role) : '';
  const filters: Filter[] = ['PENDIENTE', 'ENLAZADO', 'CREADO', 'DESCARTADO', 'TODOS'];

  return (
    <div className="space-y-4">
      <Alert variant="primary">
        <AlertTitle>Nadie entra a iWana sin tu invitación</AlertTitle>
        <AlertDescription>
          Los usuarios activos en UISP se crean sin acceso hasta que les envíes la invitación. Los
          inactivos se crean sin acceso, no aparecen en Programación y no se pueden invitar; si
          vuelven a trabajar, reactívalos desde Usuarios.
        </AlertDescription>
      </Alert>
      <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
        Si la persona ya tiene usuario en iWana, usa «Enlazar con…» en vez de Crear para no
        duplicarla.
      </p>

      <div role="group" aria-label="Filtrar por estado" className="flex flex-wrap gap-2">
        {filters.map((value) => (
          <FilterChip
            key={value}
            pressed={filter === value}
            count={counts[value]}
            onClick={() => setFilter(value)}
          >
            {value === 'TODOS' ? 'Todos' : UISP_USER_STATUS_PRESENTATION[value].filterLabel}
          </FilterChip>
        ))}
      </div>

      <Card
        variant="soft"
        density="compact"
        role="toolbar"
        aria-label="Acciones con los usuarios seleccionados"
      >
        <CardContent className="flex flex-wrap items-end gap-3">
          <p
            className="w-full text-sm font-medium text-iwana-primary dark:text-white/90"
            aria-live="polite"
          >
            {selectedRows.length === 0
              ? 'Selecciona usuarios para crear, enlazar, descartar, recuperar o invitar.'
              : `${countCopy(selectedRows.length, 'usuario seleccionado', 'usuarios seleccionados')}.`}
          </p>
          <div className="sm:w-56">
            <Select
              label="Rol para crear"
              value={role}
              disabled={busy !== null}
              onChange={(event) => {
                const value = event.target.value as UserRole | '';
                setRole(value && isMigrationImportableUserRole(value) ? value : '');
                setProfileIds([]);
              }}
              options={[
                { value: '', label: 'Elige un rol' },
                ...UISP_IMPORTABLE_ROLE_OPTIONS.map((option) => ({
                  value: option.value,
                  label: option.label,
                })),
              ]}
            />
          </div>
          <Button
            size="lg"
            type="button"
            disabled={busy !== null || pendingRows.length === 0 || !role}
            loading={busy === 'create'}
            onClick={openCreate}
          >
            Crear{pendingRows.length > 0 ? ` (${pendingRows.length})` : ''}
          </Button>
          <Button
            size="lg"
            type="button"
            variant="secondary"
            disabled={busy !== null || linkableRows.length === 0}
            loading={busy === 'link'}
            onClick={link}
          >
            Enlazar{linkableRows.length > 0 ? ` (${linkableRows.length})` : ''}
          </Button>
          <Button
            size="lg"
            type="button"
            variant="softDestructive"
            disabled={busy !== null || pendingRows.length === 0}
            loading={busy === 'discard'}
            onClick={() => {
              if (!tooMany(pendingRows.length)) setDialog('discard');
            }}
          >
            Descartar{pendingRows.length > 0 ? ` (${pendingRows.length})` : ''}
          </Button>
          <Button
            size="lg"
            type="button"
            variant="secondary"
            disabled={busy !== null || discardedRows.length === 0}
            loading={busy === 'reopen'}
            onClick={reopen}
          >
            Recuperar{discardedRows.length > 0 ? ` (${discardedRows.length})` : ''}
          </Button>
          <Button
            size="lg"
            type="button"
            variant="secondary"
            disabled={busy !== null || invitableRows.length === 0}
            loading={busy === 'invite'}
            onClick={invite}
          >
            Enviar invitación{invitableRows.length > 0 ? ` (${invitableRows.length})` : ''}
          </Button>
          {pendingRows.length > 0 && !role ? (
            <p className="w-full text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
              Para crear, elige primero el rol. Enlazar en lote solo aplica a quien tiene el mismo
              correo en iWana.
            </p>
          ) : null}
        </CardContent>
      </Card>

      {notice ? (
        <Alert variant="success">
          <AlertTitle>{notice}</AlertTitle>
        </Alert>
      ) : null}
      {warning ? (
        <Alert variant="warning">
          <AlertTitle>{warning}</AlertTitle>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="error" live="assertive">
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      ) : null}

      {visible.length === 0 ? (
        <EmptyState
          variant="embedded"
          icon={<Users />}
          title={
            filter === 'TODOS'
              ? 'No hay usuarios de UISP'
              : `No hay usuarios en «${UISP_USER_STATUS_PRESENTATION[filter].filterLabel}»`
          }
          message="Cambia el filtro para ver los demás."
        />
      ) : (
        <Card padding="none" className="overflow-hidden">
          <Table caption="Usuarios de UISP para revisar" wide busy={busy !== null}>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">
                  <Checkbox
                    aria-label="Seleccionar todos los usuarios visibles"
                    checked={allVisibleSelected}
                    onChange={toggleAll}
                  />
                </TableHead>
                <TableHead>Nombre</TableHead>
                <TableHead>Correo</TableHead>
                <TableHead>En UISP</TableHead>
                <TableHead>Coincidencia en iWana</TableHead>
                <TableHead align="right">Lotes</TableHead>
                <TableHead>Rol</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>
                  <span className="sr-only">Acciones</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((user) => {
                const name = uispUserDisplayName(user);
                const status = UISP_USER_STATUS_PRESENTATION[user.status];
                return (
                  <TableRow key={user.id} inactive={user.isActiveInUisp === false}>
                    <TableCell>
                      <Checkbox
                        aria-label={`Seleccionar a ${name}`}
                        checked={selected.has(user.id)}
                        onChange={() => toggle(user.id)}
                      />
                    </TableCell>
                    <TableCell rowHeader>{name}</TableCell>
                    <TableCell className="break-all">{user.email ?? 'Sin correo'}</TableCell>
                    <TableCell>{uispActivityLabel(user.isActiveInUisp)}</TableCell>
                    <TableCell>
                      {user.matchedUserId ? 'Mismo correo' : 'Sin coincidencia'}
                    </TableCell>
                    <TableCell numeric>{user.referencedInBatches}</TableCell>
                    <TableCell>
                      {user.proposedRole ? getPortalUserRoleLabel(user.proposedRole) : '—'}
                    </TableCell>
                    <TableCell>
                      <Badge variant={status.variant}>{status.label}</Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      {user.status === 'PENDIENTE' ? (
                        <Button
                          size="lg"
                          type="button"
                          variant="secondary"
                          disabled={busy !== null}
                          onClick={() => setLinkRow(user)}
                        >
                          Enlazar con…
                          <span className="sr-only"> (usuario de UISP n.º {user.uispUserId})</span>
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}

      <Dialog open={dialog === 'create'} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent size="md" {...fallbackProps}>
          <DialogHeader>
            <DialogTitle>
              Crear {countCopy(pendingRows.length, 'usuario', 'usuarios')} como {roleLabel}
            </DialogTitle>
            <DialogDescription>
              Nadie recibe correo ni puede entrar todavía. Los activos en UISP quedan pendientes de
              activar hasta que les envíes la invitación; los inactivos y los que no tienen datos
              quedan inactivos y fuera de Programación.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {unnamedRows.length > 0 ? (
              <fieldset className="space-y-3">
                <legend className="text-sm font-medium text-iwana-primary dark:text-white/90">
                  UISP no trajo el nombre de estos usuarios. Escríbelo, o revisa el que importaste,
                  para crearlos.
                </legend>
                {unnamedRows.map((user) => {
                  const nameError = nameErrors[user.id];
                  return (
                    <FormField
                      key={user.id}
                      label={`Nombre para el usuario de UISP n.º ${user.uispUserId}`}
                      errorOrigin="submit"
                      {...(nameError ? { error: nameError } : {})}
                    >
                      <Input
                        type="text"
                        autoComplete="off"
                        maxLength={120}
                        value={nameFor(user)}
                        onChange={(event) =>
                          setNames((current) => ({ ...current, [user.id]: event.target.value }))
                        }
                      />
                    </FormField>
                  );
                })}
              </fieldset>
            ) : null}
            {canAssignCompanyRoles ? (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-iwana-primary dark:text-white/90">
                  Roles de empresa (opcional)
                </legend>
                {profilesStatus === 'loading' || profilesStatus === 'idle' ? (
                  <p
                    className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
                    role="status"
                  >
                    Cargando roles de empresa…
                  </p>
                ) : profilesStatus === 'error' ? (
                  <Alert
                    variant="error"
                    density="compact"
                    action={
                      <Button
                        size="lg"
                        type="button"
                        variant="secondary"
                        onClick={() => void loadProfiles()}
                      >
                        Reintentar
                      </Button>
                    }
                  >
                    No pudimos cargar los roles de empresa. Puedes crear los usuarios sin ellos o
                    intentarlo de nuevo.
                  </Alert>
                ) : assignableProfiles.length === 0 ? (
                  <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    No hay roles de empresa activos para asignar
                  </p>
                ) : (
                  assignableProfiles.map((profile) => (
                    <Checkbox
                      key={profile.id}
                      label={getAccessProfileDisplayName(profile)}
                      checked={profileIds.includes(profile.id)}
                      onChange={() => toggleProfile(profile.id)}
                    />
                  ))
                )}
              </fieldset>
            ) : null}
            {activeRows.length > 0 ? (
              <Checkbox
                label={`Mostrar en Programación a los activos en UISP (${countCopy(activeRows.length, 'usuario', 'usuarios')})`}
                checked={operational}
                onChange={(event) => setOperational(event.target.checked)}
              />
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button size="lg" type="button" variant="secondary" onClick={() => setDialog(null)}>
              Cancelar
            </Button>
            <Button size="lg" type="button" onClick={confirmCreate}>
              Crear
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <MigrationUispUserLinkDialog
        row={linkRow}
        onClose={() => setLinkRow(null)}
        onLinked={linkedManually}
        {...fallbackProps}
      />

      <ConfirmDialog
        open={dialog === 'discard'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`Descartar ${countCopy(pendingRows.length, 'usuario', 'usuarios')} de UISP`}
        description="No se crea ningún usuario. Los tickets, comentarios y pagos de estas personas quedan a nombre de quien importó, y sus datos se borran de esta lista. Puedes recuperarlos después desde «Descartados»."
        confirmLabel="Descartar"
        tone="destructive"
        onConfirm={confirmDiscard}
        {...fallbackProps}
      />
    </div>
  );
}
