'use client';

import { CheckCircle2, CircleAlert, KeyRound } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import '@/lib/zod-es';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardTitle,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
} from '@iwana/ui';
import { ApiError, usersApi, type CreateUserPayload, type UserListItem } from '@/lib/api-client';
import { WEB_USER_ROLE_ASSIGNABLE_OPTIONS } from '@/lib/user-labels';

const createUserSchema = z.object({
  // Credenciales
  email: z.string().email('Correo electrónico inválido'),
  role: z.string().min(1),
  password: z.string().min(10, 'Mínimo 10 caracteres').optional().or(z.literal('')),
  // Perfil (opcionales)
  firstName: z.string().max(100).optional().or(z.literal('')),
  lastName: z.string().max(100).optional().or(z.literal('')),
  phone: z.string().max(20, 'Máximo 20 caracteres').optional().or(z.literal('')),
  jobTitle: z.string().max(150).optional().or(z.literal('')),
  documentType: z.enum(['CC', 'CE', 'PASAPORTE', 'NIT_PERSONA']).optional(),
  documentNumber: z.string().max(30).optional().or(z.literal('')),
  avatarUrl: z.string().url('URL inválida').optional().or(z.literal('')),
  mfaRequired: z.boolean().default(false),
});

type CreateUserFormValues = z.infer<typeof createUserSchema>;

export function UserCreateModal({
  tenantSlug,
  open,
  onClose,
  onCreated,
}: {
  tenantSlug: string;
  open: boolean;
  onClose: () => void;
  onCreated: (user: UserListItem) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  /**
   * Estado de éxito con contraseña temporal.
   * Cuando está presente se muestra la pantalla de confirmación en lugar del formulario.
   * El admin DEBE hacer clic en "Entendido" — así no pierde la clave antes de copiarla.
   */
  const [createdResult, setCreatedResult] = useState<{
    user: UserListItem;
    email: string;
    temporaryPassword: string;
  } | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const formId = useId();

  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CreateUserFormValues>({
    resolver: zodResolver(createUserSchema) as never,
    defaultValues: { role: 'NOC', password: '', mfaRequired: false },
  });

  useEffect(() => {
    if (!open) {
      setError(null);
      setCreatedResult(null);
      setShowProfile(false);
      reset({ email: '', role: 'NOC', password: '', mfaRequired: false });
    }
  }, [open, reset]);

  if (!open) {
    return null;
  }

  const onSubmit = async (values: CreateUserFormValues) => {
    setError(null);

    try {
      const payload: CreateUserPayload = {
        email: values.email,
        role: values.role,
        ...(values.password ? { password: values.password } : {}),
        ...(values.firstName ? { firstName: values.firstName } : {}),
        ...(values.lastName ? { lastName: values.lastName } : {}),
        ...(values.phone ? { phone: values.phone } : {}),
        ...(values.jobTitle ? { jobTitle: values.jobTitle } : {}),
        ...(values.documentType ? { documentType: values.documentType } : {}),
        ...(values.documentNumber ? { documentNumber: values.documentNumber } : {}),
        ...(values.avatarUrl ? { avatarUrl: values.avatarUrl } : {}),
        mfaRequired: values.mfaRequired ?? false,
      };

      const created = await usersApi.create(tenantSlug, payload, crypto.randomUUID());

      if (created.temporaryPassword) {
        /**
         * Contraseña temporal: NO cerrar el modal todavía.
         * Se muestra la clave en pantalla hasta que el admin confirme que la copió.
         */
        setCreatedResult({
          user: created,
          email: values.email,
          temporaryPassword: created.temporaryPassword,
        });
      } else {
        // El admin asignó su propia contraseña — cerrar directamente
        onCreated(created);
        reset({ email: '', role: values.role, password: '' });
        onClose();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No fue posible crear el usuario.');
    }
  };

  /** El admin confirmó que ya copió la clave temporal — cerrar y refrescar lista */
  const handleConfirmTempPassword = () => {
    if (createdResult) {
      onCreated(createdResult.user);
    }
    onClose();
  };

  /**
   * Cierre unificado (botón, Escape o clic fuera vía Dialog).
   * Si hay contraseña temporal en pantalla, el cierre equivale a "Entendido":
   * se propaga onCreated para no perder el refresco de la lista.
   */
  const handleRequestClose = () => {
    if (createdResult) {
      handleConfirmTempPassword();
      return;
    }
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && handleRequestClose()}>
      <DialogContent size="md" busy={isSubmitting}>
        <DialogHeader>
          <DialogTitle>Crear usuario</DialogTitle>
          <DialogDescription>
            Registra un nuevo operador de plataforma y define si usará contraseña temporal o una
            credencial asignada manualmente.
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          {/* ── Pantalla de éxito con contraseña temporal ─────────────── */}
          {createdResult ? (
            <div className="space-y-4">
              <Alert variant="success" icon={<CheckCircle2 />}>
                <AlertTitle>Usuario creado exitosamente</AlertTitle>
                <AlertDescription>
                  <strong>Correo electrónico:</strong> {createdResult.email}
                </AlertDescription>
              </Alert>

              <Alert variant="warning" icon={<KeyRound />}>
                <AlertTitle>Contraseña temporal: copia esta clave antes de cerrar</AlertTitle>
                {/* select-all permite seleccionar y copiar con un solo clic */}
                <Card variant="soft" density="compact" className="mt-2">
                  <CardContent>
                    <p
                      className="select-all font-mono text-lg font-bold text-iwana-primary dark:text-white"
                      aria-label="Contraseña temporal"
                    >
                      {createdResult.temporaryPassword}
                    </p>
                  </CardContent>
                </Card>
                <AlertDescription>
                  El usuario deberá cambiar esta contraseña en su primer ingreso al portal.
                </AlertDescription>
              </Alert>
            </div>
          ) : (
            /* ── Formulario de creación ────────────────────────────────── */
            <div className="space-y-4">
              {error && (
                <Alert variant="error" icon={<CircleAlert />}>
                  <p>{error}</p>
                </Alert>
              )}

              <form id={formId} className="space-y-4" onSubmit={handleSubmit(onSubmit)}>
                {/* ── Credenciales ────────────────────────────────────────── */}
                <Card variant="soft" density="compact">
                  <CardContent className="space-y-4">
                    <div>
                      <CardTitle as="h3">Credenciales</CardTitle>
                      <CardDescription>
                        Define acceso, rol operativo y si el usuario deberá completar la
                        verificación en dos pasos en su primer ingreso.
                      </CardDescription>
                    </div>

                    <Input
                      id="uc-email"
                      label="Correo electrónico"
                      requiredIndicator
                      type="email"
                      placeholder="persona@example.com"
                      autoComplete="off"
                      error={errors.email?.message}
                      {...register('email')}
                    />

                    <Controller
                      control={control}
                      name="role"
                      render={({ field, fieldState }) => (
                        <Select
                          id="uc-role"
                          label="Rol"
                          options={WEB_USER_ROLE_ASSIGNABLE_OPTIONS}
                          value={field.value}
                          name={field.name}
                          onChange={field.onChange}
                          onBlur={field.onBlur}
                          ref={field.ref}
                          {...(fieldState.error ? { error: fieldState.error.message } : {})}
                        />
                      )}
                    />

                    <Input
                      id="uc-password"
                      label="Contraseña"
                      type="password"
                      placeholder="Mín. 10 caracteres"
                      autoComplete="new-password"
                      helperText="Dejar vacío para generar una temporal."
                      error={errors.password?.message}
                      {...register('password')}
                    />

                    <div>
                      <Checkbox
                        label="Requerir verificación en dos pasos"
                        {...register('mfaRequired')}
                      />
                      <CardDescription className="mt-0">
                        Si se activa, el usuario será redirigido a la configuración de la
                        verificación en dos pasos en su primer ingreso.
                      </CardDescription>
                    </div>
                  </CardContent>
                </Card>

                {/* ── Perfil (colapsable) ─────────────────────────────────── */}
                <Card variant="soft" density="compact">
                  <CardContent>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <CardTitle as="h3">Datos de perfil</CardTitle>
                        <CardDescription>
                          Información complementaria para identificar al usuario en la operación
                          interna.
                        </CardDescription>
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setShowProfile((v) => !v)}
                        aria-expanded={showProfile}
                        aria-controls={`${formId}-perfil`}
                      >
                        {showProfile ? 'Ocultar datos de perfil' : 'Mostrar datos de perfil'}
                      </Button>
                    </div>

                    {showProfile && (
                      <div id={`${formId}-perfil`} className="mt-4 space-y-4">
                        <div className="grid grid-cols-2 gap-3">
                          <Input
                            id="uc-firstname"
                            label="Nombres"
                            placeholder="Carlos"
                            error={errors.firstName?.message}
                            {...register('firstName')}
                          />
                          <Input
                            id="uc-lastname"
                            label="Apellidos"
                            placeholder="García"
                            error={errors.lastName?.message}
                            {...register('lastName')}
                          />
                        </div>

                        <Input
                          id="uc-jobtitle"
                          label="Cargo"
                          placeholder="Técnico de soporte"
                          error={errors.jobTitle?.message}
                          {...register('jobTitle')}
                        />

                        <Input
                          id="uc-phone"
                          label="Teléfono (E.164)"
                          type="tel"
                          placeholder="+573001234567"
                          error={errors.phone?.message}
                          {...register('phone')}
                        />

                        <div className="grid grid-cols-2 gap-3">
                          <Controller
                            control={control}
                            name="documentType"
                            render={({ field, fieldState }) => (
                              <Select
                                id="uc-doctype"
                                label="Tipo de documento"
                                options={[
                                  { value: '', label: 'Sin definir' },
                                  { value: 'CC', label: 'Cédula de Ciudadanía (CC)' },
                                  { value: 'CE', label: 'Cédula de Extranjería (CE)' },
                                  { value: 'PASAPORTE', label: 'Pasaporte' },
                                  { value: 'NIT_PERSONA', label: 'NIT Persona Natural' },
                                ]}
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
                            id="uc-docnum"
                            label="Número de documento"
                            error={errors.documentNumber?.message}
                            {...register('documentNumber')}
                          />
                        </div>

                        <Input
                          id="uc-avatar"
                          label="URL de avatar"
                          type="url"
                          placeholder="https://..."
                          error={errors.avatarUrl?.message}
                          {...register('avatarUrl')}
                        />
                      </div>
                    )}
                  </CardContent>
                </Card>
              </form>
            </div>
          )}
        </DialogBody>

        <DialogFooter>
          {createdResult ? (
            <Button type="button" onClick={handleConfirmTempPassword}>
              Entendido, cerrar
            </Button>
          ) : (
            <>
              <Button type="button" variant="secondary" onClick={onClose} disabled={isSubmitting}>
                Cancelar
              </Button>
              <Button type="submit" form={formId} loading={isSubmitting}>
                Crear usuario
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
