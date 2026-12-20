'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AUTH_FORM_FIELD_CLASS,
  AUTH_FORM_FIELD_PASSWORD_CLASS,
  AUTH_FORM_PRIMARY_BUTTON_CLASS,
  AUTH_FORM_STACK_CLASS,
  Button,
  FormField,
  FormStatus,
  Input,
} from '@iwana/ui';
import { AuthIntro } from '@/components/auth/AuthIntro';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { LoginBrandPanel } from '@/components/auth/LoginBrandPanel';
import { ApiError, authApi } from '@/lib/api-client';

const passwordSchema = z
  .string()
  .min(10, 'Mínimo 10 caracteres.')
  .regex(/[A-Z]/, 'Debe contener al menos una mayúscula.')
  .regex(/[a-z]/, 'Debe contener al menos una minúscula.')
  .regex(/[0-9]/, 'Debe contener al menos un número.')
  .regex(/[^A-Za-z0-9]/, 'Debe contener al menos un carácter especial.');

const resetPasswordSchema = z
  .object({
    tenantSlug: z.string().trim().min(1, 'Ingresa el identificador de la empresa.'),
    token: z.string().trim().min(1, 'El enlace no es válido o ya venció. Pide uno nuevo.'),
    email: z.string().trim().email('Ingresa un correo válido.').optional().or(z.literal('')),
    newPassword: passwordSchema,
    confirmPassword: z.string().min(1, 'Confirma la nueva contraseña.'),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    message: 'Las contraseñas no coinciden.',
    path: ['confirmPassword'],
  });

type ResetPasswordFormValues = z.infer<typeof resetPasswordSchema>;

/** Valor de `origen` que el correo de invitación añade al enlace. */
export const RESET_PASSWORD_INVITATION_ORIGIN = 'invitacion';

export const INVALID_LINK_MESSAGE = 'El enlace no es válido o ya venció. Pide uno nuevo.';

const COPY = {
  invitation: {
    panelTitle: 'Activa tu acceso',
    panelSubtitle: 'Define tu contraseña y entra al portal de tu empresa.',
    title: 'Crea tu contraseña',
    description: 'Elige una contraseña para entrar al portal de tu empresa',
    submit: 'Crear contraseña',
    success: 'Tu contraseña quedó lista. Ya puedes entrar.',
  },
  reset: {
    panelTitle: 'Restablece tu contraseña',
    panelSubtitle: 'Define una nueva contraseña que cumpla la política de seguridad de tu empresa.',
    title: 'Nueva contraseña',
    description: 'Elige una contraseña nueva para volver a entrar al portal de tu empresa.',
    submit: 'Restablecer contraseña',
    success: 'Tu contraseña se actualizó. Ya puedes entrar.',
  },
} as const;

/**
 * La pantalla de inicio de sesión no lee la empresa de la URL (la toma de la configuración o
 * de la última empresa usada), así que el enlace de salida no la precarga.
 */
const LOGIN_HREF = '/auth/login';
const FORGOT_PASSWORD_HREF = '/auth/forgot-password';

type Outcome = 'form' | 'invalid-link' | 'success';

/**
 * Formulario para crear (invitación) o restablecer la contraseña desde el enlace del correo.
 * Empresa y código del enlace viajan ocultos cuando llegan en la URL; nunca se muestran.
 */
export function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const linkTenant = searchParams.get('tenant')?.trim() ?? '';
  const linkToken = searchParams.get('token')?.trim() ?? '';
  const isInvitation = searchParams.get('origen') === RESET_PASSWORD_INVITATION_ORIGIN;
  const copy = isInvitation ? COPY.invitation : COPY.reset;
  const tenantFromLink = linkTenant !== '';

  const [outcome, setOutcome] = useState<Outcome>(linkToken ? 'form' : 'invalid-link');
  const [serverError, setServerError] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    titleRef.current?.focus();
  }, [outcome]);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetPasswordFormValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: {
      tenantSlug: linkTenant || process.env.NEXT_PUBLIC_TENANT_SLUG || '',
      token: linkToken,
      email: searchParams.get('email') ?? '',
      newPassword: '',
      confirmPassword: '',
    },
  });

  const onSubmit = async (values: ResetPasswordFormValues) => {
    setServerError(null);
    try {
      await authApi.resetPassword(
        values.token,
        values.newPassword,
        values.email || undefined,
        values.tenantSlug,
      );
      setOutcome('success');
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setOutcome('invalid-link');
        return;
      }
      setServerError('No pudimos guardar la contraseña. Intenta de nuevo en unos minutos.');
    }
  };

  return (
    <AuthScreen
      ariaLabel="Restablecer o crear contraseña"
      aside={<LoginBrandPanel title={copy.panelTitle} subtitle={copy.panelSubtitle} />}
      intro={
        <AuthIntro
          title={copy.title}
          titleRef={titleRef}
          {...(outcome === 'form' ? { description: copy.description } : {})}
        />
      }
    >
      {outcome === 'invalid-link' && (
        <div className="space-y-5">
          <FormStatus status="error" message={INVALID_LINK_MESSAGE} />
          <Button asChild className={AUTH_FORM_PRIMARY_BUTTON_CLASS}>
            <Link href={FORGOT_PASSWORD_HREF}>Pedir un enlace nuevo</Link>
          </Button>
        </div>
      )}

      {outcome === 'success' && (
        <div className="space-y-5">
          <FormStatus status="success" message={copy.success} />
          <Button asChild className={AUTH_FORM_PRIMARY_BUTTON_CLASS}>
            <Link href={LOGIN_HREF}>Iniciar sesión</Link>
          </Button>
        </div>
      )}

      {outcome === 'form' && (
        <form onSubmit={handleSubmit(onSubmit)} className={AUTH_FORM_STACK_CLASS} noValidate>
          <input type="hidden" {...register('token')} />
          {tenantFromLink ? (
            <input type="hidden" {...register('tenantSlug')} />
          ) : (
            <FormField
              label="Empresa"
              errorOrigin="submit"
              {...(errors.tenantSlug?.message ? { error: errors.tenantSlug.message } : {})}
            >
              <Input
                type="text"
                placeholder="isp-demo"
                autoComplete="organization"
                className={AUTH_FORM_FIELD_CLASS}
                {...register('tenantSlug')}
              />
            </FormField>
          )}

          <FormField
            label="Correo"
            optional
            errorOrigin="submit"
            {...(errors.email?.message ? { error: errors.email.message } : {})}
          >
            <Input
              type="email"
              placeholder="persona@example.com"
              autoComplete="email"
              className={AUTH_FORM_FIELD_CLASS}
              {...register('email')}
            />
          </FormField>

          <div className="grid gap-5 md:grid-cols-2">
            <FormField
              label="Nueva contraseña"
              errorOrigin="submit"
              {...(errors.newPassword?.message ? { error: errors.newPassword.message } : {})}
            >
              <Input
                type="password"
                placeholder="Nueva contraseña"
                autoComplete="new-password"
                className={AUTH_FORM_FIELD_PASSWORD_CLASS}
                {...register('newPassword')}
              />
            </FormField>

            <FormField
              label="Confirmar contraseña"
              errorOrigin="submit"
              {...(errors.confirmPassword?.message
                ? { error: errors.confirmPassword.message }
                : {})}
            >
              <Input
                type="password"
                placeholder="Confirma la contraseña"
                autoComplete="new-password"
                className={AUTH_FORM_FIELD_PASSWORD_CLASS}
                {...register('confirmPassword')}
              />
            </FormField>
          </div>

          <FormStatus status={serverError ? 'error' : 'idle'} message={serverError ?? undefined} />

          <Button type="submit" className={AUTH_FORM_PRIMARY_BUTTON_CLASS} loading={isSubmitting}>
            {isSubmitting ? 'Guardando...' : copy.submit}
          </Button>
        </form>
      )}

      <div className="mt-6 border-t border-line pt-6">
        <Button asChild variant="link">
          <Link href={LOGIN_HREF}>Volver al inicio de sesión</Link>
        </Button>
      </div>
    </AuthScreen>
  );
}
