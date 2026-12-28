'use client';

import { CheckCircle2, CircleAlert, Lock, Mail, Shield } from 'lucide-react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useId, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import '@/lib/zod-es';
import {
  Alert,
  Avatar,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Select,
  SkeletonBlock,
} from '@iwana/ui';
import {
  ApiError,
  type ChangePlatformUserLoginEmailPayload,
  platformUsersApi,
  type PlatformUserProfile,
  type UpdatePlatformUserPayload,
} from '@/lib/api-client';
import { useAuth } from '@/components/auth/AuthProvider';
import { PlatformProfileMfa } from './PlatformProfileMfa';

export const profileSchema = z.object({
  firstName: z.string().max(100).optional().or(z.literal('')),
  lastName: z.string().max(100).optional().or(z.literal('')),
  phone: z.string().max(20, 'Máximo 20 caracteres').optional().or(z.literal('')),
  timezone: z.string().max(50).optional(),
  language: z.string().max(10).optional(),
});

export const loginEmailSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Ingresa el nuevo correo de acceso.')
    .email('Ingresa un correo de acceso válido.')
    .max(255, 'El correo de acceso no puede superar los 255 caracteres.'),
  currentPassword: z
    .string()
    .min(1, 'Ingresa tu contraseña actual para confirmar el cambio.')
    .max(128, 'La contraseña actual no puede superar los 128 caracteres.'),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, 'Ingresa tu contraseña actual para confirmar el cambio.')
      .max(128, 'La contraseña actual no puede superar los 128 caracteres.'),
    newPassword: z
      .string()
      .min(10, 'La nueva contraseña debe tener al menos 10 caracteres.')
      .max(128, 'La nueva contraseña no puede superar los 128 caracteres.'),
    confirmPassword: z
      .string()
      .min(1, 'Confirma la nueva contraseña.')
      .max(128, 'La confirmación no puede superar los 128 caracteres.'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Las contraseñas no coinciden',
    path: ['confirmPassword'],
  });

type ProfileFormValues = z.infer<typeof profileSchema>;
type LoginEmailFormValues = z.infer<typeof loginEmailSchema>;
type ChangePasswordFormValues = z.infer<typeof changePasswordSchema>;

const TIMEZONES = ['America/Bogota', 'America/Lima', 'America/Mexico_City', 'UTC'];

const TIMEZONE_OPTIONS = TIMEZONES.map((timezone) => ({ value: timezone, label: timezone }));

const LANGUAGE_OPTIONS = [
  { value: 'es-CO', label: 'es-CO' },
  { value: 'en-US', label: 'en-US' },
];

export function ProfileForm() {
  const { user, refreshProfile, logout } = useAuth();
  const nameId = useId();
  const displayName = user?.displayName ?? 'Usuario';
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isSavingEmail, setIsSavingEmail] = useState(false);
  const [isSavingPassword, setIsSavingPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailSuccessMessage, setEmailSuccessMessage] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccessMessage, setPasswordSuccessMessage] = useState<string | null>(null);
  const [currentEmail, setCurrentEmail] = useState<string>('');
  const [mfaEnabled, setMfaEnabled] = useState<boolean | null>(null);
  const [isEmailSectionExpanded, setIsEmailSectionExpanded] = useState(false);
  const [isPasswordSectionExpanded, setIsPasswordSectionExpanded] = useState(false);

  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      firstName: '',
      lastName: '',
      phone: '',
      timezone: 'America/Bogota',
      language: 'es-CO',
    },
  });

  const {
    register: registerEmail,
    handleSubmit: handleSubmitEmail,
    reset: resetEmailForm,
    formState: { errors: emailErrors },
  } = useForm<LoginEmailFormValues>({
    resolver: zodResolver(loginEmailSchema),
    defaultValues: {
      email: '',
      currentPassword: '',
    },
  });

  const {
    register: registerPassword,
    handleSubmit: handleSubmitPassword,
    reset: resetPasswordForm,
    formState: { errors: passwordErrors },
  } = useForm<ChangePasswordFormValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    },
  });

  useEffect(() => {
    const loadProfile = async () => {
      try {
        setIsLoading(true);
        const profile = await platformUsersApi.me();
        reset(mapProfileToForm(profile));
        setCurrentEmail(profile.email);
        setMfaEnabled(profile.mfaEnabled);
        resetEmailForm({ email: profile.email, currentPassword: '' });
      } catch {
        setServerError('No fue posible cargar tu perfil.');
      } finally {
        setIsLoading(false);
      }
    };

    loadProfile();
  }, [reset, resetEmailForm, setCurrentEmail]);

  const onSubmit = async (values: ProfileFormValues) => {
    setServerError(null);
    setSuccessMessage(null);
    setIsSaving(true);

    try {
      const payload: UpdatePlatformUserPayload = {};
      if (values.firstName !== undefined) payload.firstName = values.firstName;
      if (values.lastName !== undefined) payload.lastName = values.lastName;
      if (values.phone !== undefined) payload.phone = values.phone;
      if (values.timezone !== undefined) payload.timezone = values.timezone;
      if (values.language !== undefined) payload.language = values.language;
      const updated = await platformUsersApi.updateMe(payload);
      reset(mapProfileToForm(updated));
      await refreshProfile();
      setSuccessMessage('Perfil actualizado correctamente.');
    } catch (error) {
      if (error instanceof ApiError) {
        setServerError(error.message);
      } else {
        setServerError('No fue posible actualizar el perfil.');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const onSubmitLoginEmail = async (values: LoginEmailFormValues) => {
    setEmailError(null);
    setEmailSuccessMessage(null);
    setIsSavingEmail(true);

    try {
      const payload: ChangePlatformUserLoginEmailPayload = {
        email: values.email,
        currentPassword: values.currentPassword,
      };
      const updated = await platformUsersApi.changeLoginEmail(payload);
      resetEmailForm({ email: updated.email, currentPassword: '' });
      setCurrentEmail(updated.email);
      await refreshProfile();
      setEmailSuccessMessage('Correo de acceso actualizado correctamente.');
      setIsEmailSectionExpanded(false);
    } catch (error) {
      if (error instanceof ApiError) {
        setEmailError(error.message);
      } else {
        setEmailError('No fue posible actualizar el correo de acceso.');
      }
    } finally {
      setIsSavingEmail(false);
    }
  };

  const onSubmitPassword = async (values: ChangePasswordFormValues) => {
    setPasswordError(null);
    setPasswordSuccessMessage(null);
    setIsSavingPassword(true);

    try {
      await platformUsersApi.changePassword({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
      resetPasswordForm();
      setPasswordSuccessMessage('Contraseña actualizada. Debes iniciar sesión de nuevo.');
      setIsPasswordSectionExpanded(false);
      setTimeout(() => {
        // Si falla, el aviso con «Reintentar» lo muestra la cabecera (DropdownUser).
        void logout().catch(() => undefined);
      }, 2000);
    } catch (error) {
      if (error instanceof ApiError) {
        setPasswordError(error.message);
      } else {
        setPasswordError('No fue posible cambiar la contraseña.');
      }
    } finally {
      setIsSavingPassword(false);
    }
  };

  useEffect(() => {
    if (!isLoading && window.location.hash === '#profile-security-heading') {
      document.getElementById('profile-security-heading')?.focus();
    }
  }, [isLoading]);

  if (isLoading) {
    return (
      <Card variant="soft" density="compact" aria-busy="true">
        <CardContent>
          <div role="status" className="space-y-3">
            <span className="sr-only">Cargando perfil...</span>
            <SkeletonBlock className="h-5 w-40" />
            <SkeletonBlock className="h-10 w-full" />
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <Card role="region" aria-labelledby="profile-details-heading" className="min-w-0">
        <CardHeader>
          <CardTitle as="h2" id="profile-details-heading">
            Datos de perfil
          </CardTitle>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
            <Card variant="soft" density="compact">
              <CardContent className="flex items-center gap-3">
                <div className="shrink-0">
                  <Avatar size="md" name={displayName} labelledById={nameId} />
                </div>
                <div className="min-w-0">
                  <p
                    id={nameId}
                    className="font-semibold break-words text-iwana-primary dark:text-white"
                  >
                    {displayName}
                  </p>
                  {user?.subtitle && (
                    <CardDescription className="mt-0">{user.subtitle}</CardDescription>
                  )}
                </div>
              </CardContent>
            </Card>
            {serverError && (
              <Alert variant="error" icon={<CircleAlert />}>
                <p>{serverError}</p>
              </Alert>
            )}
            {successMessage && (
              <Alert variant="success" icon={<CheckCircle2 />}>
                <p>{successMessage}</p>
              </Alert>
            )}

            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Input
                  id="profile-first-name"
                  label="Nombres"
                  maxLength={100}
                  error={errors.firstName?.message}
                  {...register('firstName')}
                />

                <Input
                  id="profile-last-name"
                  label="Apellidos"
                  maxLength={100}
                  error={errors.lastName?.message}
                  {...register('lastName')}
                />
              </div>

              <Input
                id="profile-phone"
                type="tel"
                label="Teléfono"
                autoComplete="tel"
                error={errors.phone?.message}
                {...register('phone')}
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <Controller
                  control={control}
                  name="timezone"
                  render={({ field, fieldState }) => (
                    <Select
                      id="profile-timezone"
                      label="Zona horaria"
                      options={TIMEZONE_OPTIONS}
                      value={field.value ?? ''}
                      name={field.name}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      ref={field.ref}
                      {...(fieldState.error ? { error: fieldState.error.message } : {})}
                    />
                  )}
                />

                <Controller
                  control={control}
                  name="language"
                  render={({ field, fieldState }) => (
                    <Select
                      id="profile-language"
                      label="Idioma"
                      options={LANGUAGE_OPTIONS}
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
            </div>

            <div className="flex justify-end border-t border-line-subtle pt-4">
              <Button type="submit" size="lg" loading={isSaving} className="w-full sm:w-auto">
                Guardar cambios
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card role="region" aria-labelledby="profile-security-heading" className="min-w-0">
        <CardHeader className="items-center">
          <div className="flex items-center gap-2">
            <Shield
              aria-hidden="true"
              className="size-5 shrink-0 text-iwana-primary dark:text-white"
            />
            <CardTitle as="h2" id="profile-security-heading" tabIndex={-1} className="scroll-mt-24">
              Seguridad de la cuenta
            </CardTitle>
          </div>
        </CardHeader>

        <div className="divide-y divide-line-subtle px-5">
          {mfaEnabled !== null && (
            <div className="py-4">
              <PlatformProfileMfa enabled={mfaEnabled} onEnabled={() => setMfaEnabled(true)} />
            </div>
          )}
          <div className="py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-iwana-primary dark:text-white">
                  <Mail className="size-4 shrink-0" aria-hidden="true" /> Correo de acceso
                </h3>
                <CardDescription className="break-all">{currentEmail}</CardDescription>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="lg"
                aria-expanded={isEmailSectionExpanded}
                aria-controls={isEmailSectionExpanded ? 'profile-email-form' : undefined}
                onClick={() => {
                  setIsEmailSectionExpanded(!isEmailSectionExpanded);
                  setIsPasswordSectionExpanded(false);
                  setEmailError(null);
                  setEmailSuccessMessage(null);
                  resetEmailForm({ email: currentEmail, currentPassword: '' });
                }}
              >
                {isEmailSectionExpanded ? 'Cerrar' : 'Cambiar correo'}
              </Button>
            </div>

            <div role="status">
              {emailSuccessMessage && (
                <Alert variant="success" live="off" icon={<CheckCircle2 />} className="mt-4">
                  <p>{emailSuccessMessage}</p>
                </Alert>
              )}
            </div>

            {isEmailSectionExpanded && (
              <form
                id="profile-email-form"
                onSubmit={handleSubmitEmail(onSubmitLoginEmail)}
                className="mt-4 space-y-4 border-t border-line-subtle pt-4"
              >
                <div className="max-w-2xl space-y-4">
                  <Input
                    id="profile-login-email"
                    type="email"
                    label="Nuevo correo de acceso"
                    error={emailErrors.email?.message}
                    {...registerEmail('email')}
                  />

                  <Input
                    id="profile-login-current-password"
                    type="password"
                    label="Contraseña actual"
                    error={emailErrors.currentPassword?.message}
                    {...registerEmail('currentPassword')}
                  />

                  {emailError && (
                    <Alert variant="error" icon={<CircleAlert />}>
                      <p>{emailError}</p>
                    </Alert>
                  )}
                </div>

                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setIsEmailSectionExpanded(false);
                      setEmailError(null);
                      setEmailSuccessMessage(null);
                    }}
                  >
                    Cancelar
                  </Button>
                  <Button type="submit" size="lg" loading={isSavingEmail}>
                    Actualizar correo de acceso
                  </Button>
                </div>
              </form>
            )}
          </div>

          <div className="py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-iwana-primary dark:text-white">
                  <Lock className="size-4 shrink-0" aria-hidden="true" /> Contraseña
                </h3>
                <CardDescription>Confirma el cambio con tu contraseña actual.</CardDescription>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="lg"
                aria-expanded={isPasswordSectionExpanded}
                aria-controls={isPasswordSectionExpanded ? 'profile-password-form' : undefined}
                onClick={() => {
                  setIsPasswordSectionExpanded(!isPasswordSectionExpanded);
                  setIsEmailSectionExpanded(false);
                  setPasswordError(null);
                  setPasswordSuccessMessage(null);
                  resetPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
                }}
              >
                {isPasswordSectionExpanded ? 'Cerrar' : 'Cambiar contraseña'}
              </Button>
            </div>

            <div role="status">
              {passwordSuccessMessage && (
                <Alert variant="success" live="off" icon={<CheckCircle2 />} className="mt-4">
                  <p>{passwordSuccessMessage}</p>
                </Alert>
              )}
            </div>

            {isPasswordSectionExpanded && (
              <form
                id="profile-password-form"
                onSubmit={handleSubmitPassword(onSubmitPassword)}
                className="mt-4 space-y-4 border-t border-line-subtle pt-4"
              >
                <div className="max-w-2xl space-y-4">
                  <Input
                    id="profile-password-current"
                    type="password"
                    label="Contraseña actual"
                    error={passwordErrors.currentPassword?.message}
                    {...registerPassword('currentPassword')}
                  />

                  <Input
                    id="profile-password-new"
                    type="password"
                    label="Nueva contraseña"
                    error={passwordErrors.newPassword?.message}
                    {...registerPassword('newPassword')}
                  />

                  <Input
                    id="profile-password-confirm"
                    type="password"
                    label="Confirmar nueva contraseña"
                    error={passwordErrors.confirmPassword?.message}
                    {...registerPassword('confirmPassword')}
                  />

                  <CardDescription className="mt-0">
                    Al cambiar tu contraseña, tendrás que iniciar sesión de nuevo.
                  </CardDescription>

                  {passwordError && (
                    <Alert variant="error" icon={<CircleAlert />}>
                      <p>{passwordError}</p>
                    </Alert>
                  )}
                </div>

                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setIsPasswordSectionExpanded(false);
                      setPasswordError(null);
                      setPasswordSuccessMessage(null);
                    }}
                  >
                    Cancelar
                  </Button>
                  <Button type="submit" size="lg" loading={isSavingPassword}>
                    Cambiar contraseña
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}

function mapProfileToForm(profile: PlatformUserProfile): ProfileFormValues {
  return {
    firstName: profile.firstName ?? '',
    lastName: profile.lastName ?? '',
    phone: profile.phone ?? '',
    timezone: profile.timezone,
    language: profile.language,
  };
}
