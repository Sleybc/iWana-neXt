// apps/portal/src/app/auth/change-password/page.tsx
'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { changePasswordSchema, type ChangePasswordFormValues } from '@iwana/shared';
import { useRouter } from 'next/navigation';
import { ArrowRight, LockKeyhole, TriangleAlert } from 'lucide-react';
import { authApi, ApiError } from '@/lib/api-client';
import { AuthIntro } from '@/components/auth/AuthIntro';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { LoginBrandPanel } from '@/components/auth/LoginBrandPanel';
import {
  AUTH_FORM_FIELD_ICON_PASSWORD_CLASS,
  AUTH_FORM_FIELD_ICON_SLOT_CLASS,
  AUTH_FORM_PRIMARY_BUTTON_CLASS,
  AUTH_FORM_SECURE_FOOTER_CLASS,
  AUTH_FORM_STACK_CLASS,
  Alert,
  AuthBrandHeader,
  Button,
  FormField,
  FormStatus,
  Input,
} from '@iwana/ui';

const PASSWORD_REQUIREMENTS = [
  'Mínimo 10 caracteres',
  'Mayúscula',
  'Minúscula',
  'Número',
  'Carácter especial',
];

/**
 * Cambio obligatorio de contrasena: usa el esquema unico de `@iwana/shared`
 * (P-14, Ola 2), identico a la politica del servidor.
 */

/**
 * Pagina de cambio obligatorio de contrasena para el portal de suscriptores.
 *
 * Se muestra cuando un suscriptor o usuario del tenant inicia sesion con
 * credenciales temporales asignadas por el administrador (passwordResetRequired=true).
 *
 * Flujo: login → token limitado en memoria (ADR-117) → redirige aqui
 * → usuario cambia contrasena → vuelve a /auth/login.
 */
export default function ChangePasswordPage() {
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordFormValues>({
    resolver: zodResolver(changePasswordSchema),
  });

  const onSubmit = async (data: ChangePasswordFormValues) => {
    setServerError(null);
    try {
      await authApi.changeTemporaryPassword(data.currentPassword, data.newPassword);
      // No hay sesión que cerrar: se vuelve a entrar con la contraseña nueva.
      router.push('/auth/login');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'PASSWORD_CHANGE_TOKEN_MISSING') {
          setServerError(err.message);
        } else if (err.status === 401) {
          setServerError(
            'La contraseña temporal no es correcta o el tiempo para cambiarla terminó. Si la escribiste bien, inicia sesión de nuevo.',
          );
        } else if (err.status === 400 || err.status === 409) {
          setServerError(err.message);
        } else {
          setServerError('Ocurrió un error al cambiar la contraseña. Intenta de nuevo.');
        }
      } else {
        setServerError('Error de conexión. Verifica tu red e intenta de nuevo.');
      }
    }
  };

  return (
    <AuthScreen
      ariaLabel="Cambio obligatorio de contraseña"
      aside={
        <LoginBrandPanel
          title="Tu seguridad"
          subtitle="Debes establecer una nueva contraseña antes de acceder al portal. Elige una contraseña segura y única."
        />
      }
      mobileHeader={<AuthBrandHeader name="iWana neXt" className="mb-6 lg:hidden" />}
      intro={
        <>
          <Alert variant="warning" icon={<TriangleAlert />} className="mb-4">
            Acción requerida: cambia tu contraseña temporal
          </Alert>
          <AuthIntro
            as="h2"
            title="Nueva contraseña"
            description="Establece una contraseña segura para acceder al portal"
          />
        </>
      }
    >
      <form
        onSubmit={handleSubmit(onSubmit)}
        className={AUTH_FORM_STACK_CLASS}
        noValidate
        aria-label="Formulario de cambio de contraseña"
      >
        <FormField
          label="Contraseña temporal actual"
          errorOrigin="submit"
          {...(errors.currentPassword?.message ? { error: errors.currentPassword.message } : {})}
        >
          <Input
            type="password"
            placeholder="Contraseña temporal recibida"
            autoComplete="current-password"
            startIcon={<LockKeyhole />}
            startIconClassName={AUTH_FORM_FIELD_ICON_SLOT_CLASS}
            className={AUTH_FORM_FIELD_ICON_PASSWORD_CLASS}
            {...register('currentPassword')}
          />
        </FormField>

        <div className="flex flex-col gap-2">
          <FormField
            label="Nueva contraseña"
            errorOrigin="submit"
            {...(errors.newPassword?.message ? { error: errors.newPassword.message } : {})}
          >
            <Input
              type="password"
              placeholder="Nueva contraseña (mínimo 10 caracteres)"
              autoComplete="new-password"
              startIcon={<LockKeyhole />}
              startIconClassName={AUTH_FORM_FIELD_ICON_SLOT_CLASS}
              className={AUTH_FORM_FIELD_ICON_PASSWORD_CLASS}
              {...register('newPassword')}
            />
          </FormField>
          <ul aria-label="Requisitos de la contraseña" className="flex flex-wrap gap-x-4 gap-y-1">
            {PASSWORD_REQUIREMENTS.map((requirement) => (
              <li
                key={requirement}
                className="flex items-center gap-1 text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300"
              >
                <span
                  className="size-1.5 shrink-0 rounded-full bg-iwana-neutral-600"
                  aria-hidden="true"
                />
                {requirement}
              </li>
            ))}
          </ul>
        </div>

        <FormField
          label="Confirmar nueva contraseña"
          errorOrigin="submit"
          {...(errors.confirmPassword?.message ? { error: errors.confirmPassword.message } : {})}
        >
          <Input
            type="password"
            placeholder="Repite la nueva contraseña"
            autoComplete="new-password"
            startIcon={<LockKeyhole />}
            startIconClassName={AUTH_FORM_FIELD_ICON_SLOT_CLASS}
            className={AUTH_FORM_FIELD_ICON_PASSWORD_CLASS}
            {...register('confirmPassword')}
          />
        </FormField>

        {/* Error del servidor */}
        <FormStatus status={serverError ? 'error' : 'idle'} message={serverError ?? undefined} />

        <Button type="submit" loading={isSubmitting} className={AUTH_FORM_PRIMARY_BUTTON_CLASS}>
          {isSubmitting ? 'Guardando...' : 'Establecer nueva contraseña'}
          {!isSubmitting && <ArrowRight aria-hidden="true" />}
        </Button>

        <div className={AUTH_FORM_SECURE_FOOTER_CLASS}>
          <div className="flex items-center gap-1 text-xs font-bold uppercase tracking-wider text-iwana-neutral-800 dark:text-iwana-neutral-300">
            <LockKeyhole
              className="size-4 text-iwana-secondary-700 dark:text-iwana-secondary-400"
              aria-hidden="true"
            />
            <span>Política NIST SP 800-63B</span>
          </div>
          <p className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
            Cifrado en tránsito • Sesión segura
          </p>
        </div>
      </form>
    </AuthScreen>
  );
}
