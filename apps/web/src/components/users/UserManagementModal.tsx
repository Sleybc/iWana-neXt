'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useId, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  Alert,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardTitle,
  Checkbox,
  DescriptionItem,
  DescriptionList,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SkeletonBlock,
  ConfirmDialog,
} from '@iwana/ui';
import { formatFullName } from '@iwana/shared';
import {
  ApiError,
  usersApi,
  type ResetUserPasswordResponse,
  type UpdateUserPayload,
  type UserListItem,
} from '@/lib/api-client';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import {
  getWebUserRoleLabel,
  getWebUserStatusLabel,
  WEB_USER_ROLE_ASSIGNABLE_OPTIONS,
  WEB_USER_ROLE_OPTIONS,
  WEB_USER_ROLES,
  WEB_USER_STATUS_OPTIONS,
  WEB_USER_STATUSES,
} from '@/lib/user-labels';
import { CheckCircle2, CircleAlert, KeyRound, ShieldCheck, Trash2 } from 'lucide-react';
/** Alineado a USER_PHONE_E164_PATTERN del backend. */
const USER_PHONE_E164_PATTERN = /^\+\d{7,15}$/;

const DOCUMENT_TYPES = [
  { value: 'CC', label: 'Cédula de Ciudadanía (CC)' },
  { value: 'CE', label: 'Cédula de Extranjería (CE)' },
  { value: 'PASAPORTE', label: 'Pasaporte' },
  { value: 'NIT_PERSONA', label: 'NIT Persona Natural' },
];

function normalizePhoneE164(raw: string): string {
  const cleaned = raw.trim().replace(/\s/g, '');
  if (!cleaned) return '';
  return cleaned.startsWith('+') ? cleaned : `+57${cleaned}`;
}

/**
 * Incluye el campo en el payload solo si tiene contenido o si el usuario lo limpió
 * (el backend interpreta '' como clear vía trim → null).
 */
function optionalChangedTextField(
  next: string | undefined,
  previous: string | null | undefined,
): string | undefined {
  const trimmed = next?.trim() ?? '';
  const prev = previous?.trim() ?? '';
  if (trimmed === prev) {
    return trimmed ? trimmed : undefined;
  }
  return trimmed;
}

const updateUserSchema = z.object({
  role: z.enum(WEB_USER_ROLES),
  status: z.enum(WEB_USER_STATUSES),
  firstName: z.string().max(100).optional().or(z.literal('')),
  lastName: z.string().max(100).optional().or(z.literal('')),
  phone: z
    .string()
    .max(20, 'Máximo 20 caracteres')
    .optional()
    .or(z.literal(''))
    .refine(
      (val) => {
        if (!val?.trim()) return true;
        return USER_PHONE_E164_PATTERN.test(normalizePhoneE164(val));
      },
      { message: 'Usa formato internacional, por ejemplo +573001234567' },
    ),
  jobTitle: z.string().max(150).optional().or(z.literal('')),
  documentType: z.enum(['CC', 'CE', 'PASAPORTE', 'NIT_PERSONA']).optional().or(z.literal('')),
  documentNumber: z.string().max(30, 'Máximo 30 caracteres').optional().or(z.literal('')),
  avatarUrl: z.string().url('URL inválida').optional().or(z.literal('')),
  mfaRequired: z.boolean().default(false),
});

type UpdateUserFormValues = z.infer<typeof updateUserSchema>;

type PendingConfirm = 'delete' | 'resetPassword' | null;

const DOCUMENT_TYPE_OPTIONS = [
  { value: '', label: 'Sin definir' },
  ...DOCUMENT_TYPES.map((dt) => ({ value: dt.value, label: dt.label })),
];

export function UserManagementModal({
  open,
  tenantSlug,
  tenantName,
  user,
  onClose,
  onSaved,
  onDeleted,
}: {
  open: boolean;
  tenantSlug: string;
  tenantName?: string;
  user: UserListItem | null;
  onClose: () => void;
  onSaved: (user: UserListItem) => void;
  onDeleted: (userId: string) => void;
}) {
  const [detail, setDetail] = useState<UserListItem | null>(user);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSavingLoginEmail, setIsSavingLoginEmail] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [loginEmailDraft, setLoginEmailDraft] = useState('');
  const [generatedTemporaryPassword, setGeneratedTemporaryPassword] =
    useState<ResetUserPasswordResponse | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm>(null);
  const formId = useId();

  const {
    register,
    handleSubmit,
    reset,
    watch,
    control,
    formState: { errors },
  } = useForm<z.input<typeof updateUserSchema>, unknown, UpdateUserFormValues>({
    resolver: zodResolver(updateUserSchema),
    defaultValues: {
      role: user ? normalizeWebUserRole(user.role) : 'NOC',
      status: user ? normalizeWebUserStatus(user.status) : 'ACTIVE',
      firstName: '',
      lastName: '',
      phone: '',
      jobTitle: '',
      documentType: '',
      documentNumber: '',
      avatarUrl: '',
      mfaRequired: user?.mfaRequired ?? false,
    },
  });

  // Carga detalle del usuario al abrir el modal o al cambiar de usuario.
  // Dependencia en user?.id (no el objeto completo) para evitar recargar cuando
  // el padre actualiza la referencia del objeto tras guardar (onSaved → setSelectedUser).
  useEffect(() => {
    if (!open || !tenantSlug || !user) return;

    const loadDetail = async () => {
      setError(null);
      setSuccess(null);
      setIsLoading(true);
      try {
        const current = await usersApi.getOne(tenantSlug, user.id);
        setDetail(current);
        setLoginEmailDraft(current.email);
        setGeneratedTemporaryPassword(null);
        reset(mapUserToForm(current));
        // documentNumber nunca retorna del backend (PII sensible — Ley 1581)
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'No fue posible cargar el detalle.');
      } finally {
        setIsLoading(false);
      }
    };

    void loadDetail();
    // user?.id en deps: solo recargar cuando cambia el usuario seleccionado, no su referencia
  }, [open, tenantSlug, user?.id]);

  // Limpiar al cerrar
  useEffect(() => {
    if (!open) {
      setDetail(null);
      reset({
        role: 'NOC',
        status: 'ACTIVE',
        firstName: '',
        lastName: '',
        phone: '',
        jobTitle: '',
        documentType: '',
        documentNumber: '',
        avatarUrl: '',
        mfaRequired: false,
      });
      setError(null);
      setSuccess(null);
      setLoginEmailDraft('');
      setGeneratedTemporaryPassword(null);
      setPendingConfirm(null);
    }
  }, [open, reset]);

  if (!open || !user) return null;

  const firstName = watch('firstName');
  const lastName = watch('lastName');
  const fullName = formatFullName(firstName, lastName) || null;
  const currentRole = detail?.role ?? user.role;
  const currentStatus = detail?.status ?? user.status;
  const isPrincipalAdmin = detail?.isPrincipalAdmin === true;
  // ADR-120 D-10: la plataforma no edita nada de un usuario ADMIN (el API responde 403).
  const isAdminTarget = currentRole === 'ADMIN';
  const lockGovernance = isPrincipalAdmin || isAdminTarget;

  const handleSave = handleSubmit(async (values) => {
    if (isAdminTarget) return;
    setError(null);
    setSuccess(null);
    setIsSaving(true);
    try {
      const normalizedPhone = values.phone ? normalizePhoneE164(values.phone) : '';
      const firstNameValue = optionalChangedTextField(values.firstName, detail?.firstName);
      const lastNameValue = optionalChangedTextField(values.lastName, detail?.lastName);
      const jobTitleValue = optionalChangedTextField(values.jobTitle, detail?.jobTitle);

      const payload: UpdateUserPayload = {
        role: values.role,
        status: values.status,
        ...(firstNameValue !== undefined ? { firstName: firstNameValue } : {}),
        ...(lastNameValue !== undefined ? { lastName: lastNameValue } : {}),
        ...(normalizedPhone ? { phone: normalizedPhone } : {}),
        ...(jobTitleValue !== undefined ? { jobTitle: jobTitleValue } : {}),
        ...(values.documentType ? { documentType: values.documentType } : {}),
        ...(values.documentNumber ? { documentNumber: values.documentNumber } : {}),
        ...(values.avatarUrl?.trim() ? { avatarUrl: values.avatarUrl.trim() } : {}),
        mfaRequired: values.mfaRequired,
      };
      const updated = await usersApi.update(tenantSlug, user.id, payload, crypto.randomUUID());
      // Conservar isPrincipalAdmin si la escritura no lo reenvía (defensa en profundidad).
      const nextDetail: UserListItem = {
        ...updated,
        ...(updated.isPrincipalAdmin !== undefined
          ? { isPrincipalAdmin: updated.isPrincipalAdmin }
          : detail?.isPrincipalAdmin !== undefined
            ? { isPrincipalAdmin: detail.isPrincipalAdmin }
            : {}),
      };
      setDetail(nextDetail);
      reset(mapUserToForm(nextDetail));
      setSuccess('Usuario actualizado correctamente.');
      onSaved(nextDetail);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No fue posible actualizar el usuario.');
    } finally {
      setIsSaving(false);
    }
  });

  const handleDelete = async () => {
    setError(null);
    setSuccess(null);
    setIsDeleting(true);
    try {
      await usersApi.remove(tenantSlug, user.id);
      setPendingConfirm(null);
      onDeleted(user.id);
      onClose();
    } catch (err) {
      setPendingConfirm(null);
      setError(err instanceof ApiError ? err.message : 'No fue posible eliminar el usuario.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSaveLoginEmail = async () => {
    if (!detail) {
      return;
    }

    const normalizedEmail = loginEmailDraft.trim().toLowerCase();
    if (!normalizedEmail) {
      setError('El correo de acceso es obligatorio.');
      return;
    }

    if (normalizedEmail === detail.email.toLowerCase().trim()) {
      setSuccess('El correo de acceso no tuvo cambios.');
      setError(null);
      return;
    }

    setError(null);
    setSuccess(null);
    setIsSavingLoginEmail(true);

    try {
      const updated = await usersApi.changeLoginEmailAsAdmin(
        tenantSlug,
        user.id,
        {
          email: normalizedEmail,
          syncCompanyContactEmail: true,
        },
        crypto.randomUUID(),
      );

      setDetail(updated);
      setLoginEmailDraft(updated.email);
      setSuccess('Correo de acceso actualizado correctamente.');
      onSaved(updated);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'No fue posible actualizar el correo de acceso.',
      );
    } finally {
      setIsSavingLoginEmail(false);
    }
  };

  const handleResetPassword = async () => {
    if (!detail) {
      return;
    }

    setError(null);
    setSuccess(null);
    setGeneratedTemporaryPassword(null);
    setIsResettingPassword(true);

    try {
      const result = await usersApi.resetPassword(tenantSlug, user.id, {}, crypto.randomUUID());

      const updated: UserListItem = {
        ...detail,
        passwordResetRequired: true,
      };

      setDetail(updated);
      setGeneratedTemporaryPassword(result);
      setSuccess('Se generó una contraseña temporal para el usuario.');
      setPendingConfirm(null);
      onSaved(updated);
    } catch (err) {
      setPendingConfirm(null);
      setError(err instanceof ApiError ? err.message : 'No fue posible reiniciar la contraseña.');
    } finally {
      setIsResettingPassword(false);
    }
  };

  const userLabel = fullName ?? detail?.email ?? user.email;

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
        <DialogContent
          size="lg"
          busy={isSaving || isDeleting || isSavingLoginEmail || isResettingPassword}
        >
          <DialogHeader>
            <DialogTitle>{fullName ?? 'Gestión de usuario'}</DialogTitle>
            <DialogDescription>
              Rol actual: {getWebUserRoleLabel(currentRole)} · Estado:{' '}
              {getWebUserStatusLabel(currentStatus)}
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="space-y-4">
            {error && (
              <Alert variant="error" icon={<CircleAlert />}>
                <p>{error}</p>
              </Alert>
            )}
            {success && (
              <Alert variant="success" icon={<CheckCircle2 />}>
                <p>{success}</p>
              </Alert>
            )}

            {isLoading || !detail ? (
              <div role="status" aria-label="Cargando detalle" className="space-y-3">
                <SkeletonBlock className="h-5 w-48" />
                <SkeletonBlock className="h-10 w-full" />
                <SkeletonBlock className="h-10 w-full" />
              </div>
            ) : (
              <form id={formId} className="space-y-4" onSubmit={handleSave}>
                {isAdminTarget && (
                  <Alert variant="warning" icon={<ShieldCheck />} role="status">
                    <p>
                      {isPrincipalAdmin
                        ? 'Esta cuenta es el administrador principal de la empresa. '
                        : 'Esta cuenta es administradora de la empresa. '}
                      La plataforma no modifica sus datos. La gestión de administradores se hace con
                      la recuperación de acceso de la empresa, desde su ficha.
                    </p>
                  </Alert>
                )}
                <fieldset disabled={isAdminTarget} className="m-0 min-w-0 space-y-4 border-0 p-0">
                  {/* Info de seguridad */}
                  <div className="grid gap-3 md:grid-cols-2">
                    <Card variant="soft" density="compact">
                      <CardContent>
                        <CardTitle as="h3" className="mb-3">
                          Seguridad y acceso
                        </CardTitle>
                        <DescriptionList columns={1}>
                          <DescriptionItem label="Empresa">
                            {tenantName?.trim() || 'Empresa sin nombre'}
                          </DescriptionItem>
                          <DescriptionItem label="Verificación en dos pasos">
                            {detail.mfaEnabled ? 'Activa' : 'Inactiva'}
                          </DescriptionItem>
                          <DescriptionItem label="Correo verificado">
                            {detail.emailVerified ? 'Sí' : 'No'}
                          </DescriptionItem>
                          <DescriptionItem label="Restablecimiento de clave">
                            {detail.passwordResetRequired ? 'Pendiente' : 'No'}
                          </DescriptionItem>
                        </DescriptionList>
                      </CardContent>
                    </Card>
                    <Card variant="soft" density="compact">
                      <CardContent>
                        <CardTitle as="h3" className="mb-3">
                          Trazabilidad
                        </CardTitle>
                        <DescriptionList columns={1}>
                          <DescriptionItem label="Creado">
                            {new Date(detail.createdAt).toLocaleString('es-CO')}
                          </DescriptionItem>
                          <DescriptionItem label="Actualizado">
                            {new Date(detail.updatedAt).toLocaleString('es-CO')}
                          </DescriptionItem>
                          <DescriptionItem label="Último acceso">
                            {detail.lastLoginAt
                              ? new Date(detail.lastLoginAt).toLocaleString('es-CO')
                              : 'Nunca'}
                          </DescriptionItem>
                        </DescriptionList>
                      </CardContent>
                    </Card>
                  </div>

                  {/* Rol y Estado */}
                  <Card variant="soft" density="compact">
                    <CardContent className="space-y-3">
                      <div className="grid gap-3 md:grid-cols-2">
                        <Controller
                          control={control}
                          name="role"
                          render={({ field, fieldState }) => (
                            <Select
                              id="um-role"
                              label="Rol"
                              options={
                                isAdminTarget
                                  ? WEB_USER_ROLE_OPTIONS
                                  : WEB_USER_ROLE_ASSIGNABLE_OPTIONS
                              }
                              value={field.value}
                              name={field.name}
                              onChange={field.onChange}
                              onBlur={field.onBlur}
                              ref={field.ref}
                              disabled={lockGovernance}
                              {...(fieldState.error ? { error: fieldState.error.message } : {})}
                            />
                          )}
                        />
                        <Controller
                          control={control}
                          name="status"
                          render={({ field, fieldState }) => (
                            <Select
                              id="um-status"
                              label="Estado"
                              options={WEB_USER_STATUS_OPTIONS}
                              value={field.value}
                              name={field.name}
                              onChange={field.onChange}
                              onBlur={field.onBlur}
                              ref={field.ref}
                              disabled={lockGovernance}
                              {...(fieldState.error ? { error: fieldState.error.message } : {})}
                            />
                          )}
                        />
                      </div>
                      {isPrincipalAdmin && (
                        <CardDescription>
                          Rol y estado no se pueden cambiar mientras esta cuenta sea el
                          administrador principal de la empresa.
                        </CardDescription>
                      )}
                      {isAdminTarget && !isPrincipalAdmin && (
                        <CardDescription>
                          La plataforma no cambia el rol ni el estado de un administrador de la
                          empresa.
                        </CardDescription>
                      )}
                    </CardContent>
                  </Card>

                  {/* Seguridad */}
                  {!isAdminTarget && (
                    <Card variant="soft" density="compact">
                      <CardContent>
                        <CardTitle as="h3" className="mb-3">
                          Seguridad
                        </CardTitle>
                        <Checkbox
                          label="Requerir verificación en dos pasos"
                          {...register('mfaRequired')}
                        />
                        {detail?.mfaEnabled && (
                          <CardDescription>
                            La verificación en dos pasos ya está configurada. Desactivar esta opción
                            no la elimina.
                          </CardDescription>
                        )}
                      </CardContent>
                    </Card>
                  )}

                  {/* Perfil personal */}
                  <Card variant="soft" density="compact">
                    <CardContent className="space-y-3">
                      <div>
                        <CardTitle as="h3">Datos de perfil</CardTitle>
                        <CardDescription>
                          Edita la información visible y operativa del usuario.
                        </CardDescription>
                      </div>

                      <div className="grid gap-3 md:grid-cols-2">
                        <Input
                          id="um-firstname"
                          label="Nombres"
                          placeholder="Carlos"
                          error={errors.firstName?.message}
                          {...register('firstName')}
                        />
                        <Input
                          id="um-lastname"
                          label="Apellidos"
                          placeholder="García"
                          error={errors.lastName?.message}
                          {...register('lastName')}
                        />
                      </div>

                      <Input
                        id="um-jobtitle"
                        label="Cargo"
                        placeholder="Técnico de soporte"
                        error={errors.jobTitle?.message}
                        {...register('jobTitle')}
                      />

                      <Input
                        id="um-phone"
                        label="Teléfono (E.164)"
                        type="tel"
                        placeholder="+573001234567"
                        helperText="Formato internacional con código de país. Si omites el +, se asume Colombia (+57)."
                        error={errors.phone?.message}
                        {...register('phone')}
                      />

                      <div className="grid gap-3 md:grid-cols-2">
                        <Controller
                          control={control}
                          name="documentType"
                          render={({ field, fieldState }) => (
                            <Select
                              id="um-doctype"
                              label="Tipo de documento"
                              options={DOCUMENT_TYPE_OPTIONS}
                              value={field.value ?? ''}
                              name={field.name}
                              onChange={field.onChange}
                              onBlur={field.onBlur}
                              ref={field.ref}
                              {...(fieldState.error ? { error: fieldState.error.message } : {})}
                            />
                          )}
                        />
                        <Input
                          id="um-docnum"
                          label="N.° de documento (se cifra)"
                          placeholder="Dejar vacío para no modificar"
                          error={errors.documentNumber?.message}
                          {...register('documentNumber')}
                        />
                      </div>

                      <Input
                        id="um-avatar"
                        label="URL de avatar"
                        type="url"
                        placeholder="https://..."
                        error={errors.avatarUrl?.message}
                        {...register('avatarUrl')}
                      />
                    </CardContent>
                  </Card>

                  {isAdminTarget && (
                    <Card variant="soft" density="compact">
                      <CardContent>
                        <CardTitle as="h3">Credenciales de acceso</CardTitle>
                        <CardDescription>
                          La plataforma no cambia el correo ni la contraseña de un administrador de
                          la empresa. Si la empresa perdió el acceso, usa la recuperación del
                          administrador desde la ficha de la empresa.
                        </CardDescription>
                      </CardContent>
                    </Card>
                  )}
                  {!isAdminTarget && (
                    <Card variant="soft" density="compact">
                      <CardContent className="space-y-3">
                        <div>
                          <CardTitle as="h3">Credenciales de acceso</CardTitle>
                          <CardDescription>
                            Gestiona el correo de ingreso y genera una contraseña temporal cuando
                            sea necesario.
                          </CardDescription>
                        </div>

                        <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
                          <Input
                            id="um-login-email"
                            label="Correo de acceso"
                            type="email"
                            value={loginEmailDraft}
                            onChange={(event) => setLoginEmailDraft(event.target.value)}
                            placeholder="usuario@empresa.com"
                            autoComplete="off"
                            disabled={isPrincipalAdmin}
                          />

                          <Button
                            type="button"
                            variant="secondary"
                            onClick={handleSaveLoginEmail}
                            loading={isSavingLoginEmail}
                            disabled={isPrincipalAdmin}
                          >
                            Actualizar correo de acceso
                          </Button>
                        </div>
                        {isPrincipalAdmin && (
                          <CardDescription>
                            El correo de acceso del administrador principal no se puede cambiar
                            desde aquí.
                          </CardDescription>
                        )}

                        <div className="flex flex-wrap items-center gap-3">
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => setPendingConfirm('resetPassword')}
                            loading={isResettingPassword}
                          >
                            <KeyRound aria-hidden="true" />
                            Generar contraseña temporal
                          </Button>
                          <CardDescription className="mt-0">
                            El usuario deberá cambiarla en su siguiente ingreso.
                          </CardDescription>
                        </div>

                        {generatedTemporaryPassword && (
                          <Alert variant="warning">
                            <AlertTitle>Contraseña temporal generada</AlertTitle>
                            <Card variant="soft" density="compact" className="mt-2">
                              <CardContent>
                                <p
                                  className="select-all font-mono text-base font-semibold text-iwana-primary dark:text-white"
                                  aria-label="Contraseña temporal generada"
                                >
                                  {generatedTemporaryPassword.temporaryPassword}
                                </p>
                              </CardContent>
                            </Card>
                          </Alert>
                        )}
                      </CardContent>
                    </Card>
                  )}
                </fieldset>
              </form>
            )}
          </DialogBody>

          {detail && !isLoading && (
            <DialogFooter>
              {isAdminTarget ? (
                <CardDescription className="mr-auto mt-0">
                  La plataforma no elimina administradores de la empresa.
                </CardDescription>
              ) : (
                <>
                  <div className="mr-auto flex flex-col gap-1">
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => setPendingConfirm('delete')}
                      loading={isDeleting}
                      disabled={isPrincipalAdmin}
                    >
                      <Trash2 aria-hidden="true" />
                      Eliminar usuario
                    </Button>
                    {isPrincipalAdmin && (
                      <CardDescription className="mt-0">
                        No se puede eliminar al administrador principal de la empresa.
                      </CardDescription>
                    )}
                  </div>
                  <Button type="submit" form={formId} loading={isSaving}>
                    Guardar cambios
                  </Button>
                </>
              )}
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={pendingConfirm === 'delete'}
        title="Eliminar usuario"
        description={
          <>
            Se eliminará el usuario <strong>{userLabel}</strong> de esta empresa. Perderá el acceso
            de inmediato y la acción no se puede deshacer.
          </>
        }
        confirmLabel="Sí, eliminar usuario"
        tone="destructive"
        loading={isDeleting}
        onConfirm={() => {
          void handleDelete();
        }}
        onOpenChange={(next) => {
          if (!next) setPendingConfirm(null);
        }}
      />

      <ConfirmDialog
        open={pendingConfirm === 'resetPassword'}
        title="Generar contraseña temporal"
        description={
          <>
            Se invalidará la contraseña actual de <strong>{userLabel}</strong> y se generará una
            clave temporal. El usuario deberá cambiarla en su siguiente ingreso.
          </>
        }
        confirmLabel="Sí, generar contraseña"
        tone="destructive"
        loading={isResettingPassword}
        onConfirm={() => {
          void handleResetPassword();
        }}
        onOpenChange={(next) => {
          if (!next) setPendingConfirm(null);
        }}
      />
    </>
  );
}

function mapUserToForm(user: UserListItem): UpdateUserFormValues {
  return {
    role: normalizeWebUserRole(user.role),
    status: normalizeWebUserStatus(user.status),
    firstName: user.firstName ?? '',
    lastName: user.lastName ?? '',
    phone: user.phone ?? '',
    jobTitle: user.jobTitle ?? '',
    documentType: normalizeDocumentType(user.documentType),
    documentNumber: '',
    avatarUrl: user.avatarUrl ?? '',
    mfaRequired: user.mfaRequired ?? false,
  };
}

function normalizeWebUserRole(value: string): UpdateUserFormValues['role'] {
  return (WEB_USER_ROLES as readonly string[]).includes(value)
    ? (value as UpdateUserFormValues['role'])
    : 'NOC';
}

function normalizeWebUserStatus(value: string): UpdateUserFormValues['status'] {
  return (WEB_USER_STATUSES as readonly string[]).includes(value)
    ? (value as UpdateUserFormValues['status'])
    : 'ACTIVE';
}

function normalizeDocumentType(
  value: string | null | undefined,
): UpdateUserFormValues['documentType'] {
  switch (value) {
    case 'CC':
    case 'CE':
    case 'PASAPORTE':
    case 'NIT_PERSONA':
      return value;
    default:
      return '';
  }
}
