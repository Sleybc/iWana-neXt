// apps/portal/src/components/auth/LoginForm.tsx
'use client';

import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ArrowRight, Building2, LockKeyhole, Mail, ShieldCheck } from 'lucide-react';
import { loginSchema, type LoginFormValues } from '@iwana/shared';
import { ApiError } from '@/lib/api-client';
import { resolveTenantSlug } from '@/lib/tenant-resolution';
import { useAuth } from './AuthProvider';
import {
  AUTH_FORM_FIELD_ICON_CLASS,
  AUTH_FORM_FIELD_ICON_PASSWORD_CLASS,
  AUTH_FORM_FIELD_ICON_SLOT_CLASS,
  AUTH_FORM_FORGOT_LINK_CLASS,
  AUTH_FORM_FORGOT_ROW_CLASS,
  AUTH_FORM_PRIMARY_BUTTON_CLASS,
  AUTH_FORM_SECURE_FOOTER_CLASS,
  AUTH_FORM_STACK_CLASS,
  Button,
  FormField,
  FormStatus,
  Input,
} from '@iwana/ui';

const errorMessages: Record<number, string> = {
  400: 'Falta o es inválido el identificador de la empresa.',
  401: 'Correo o contraseña incorrectos.',
  404: 'Empresa no encontrada o cuenta inexistente.',
  429: 'Demasiados intentos. Espera 1 minuto.',
  500: 'El servicio de autenticación no está disponible en este momento.',
  503: 'El servicio de autenticación no está disponible en este momento.',
};

interface LoginFormProps {
  tenantSlug: string;
  tenantLocked: boolean;
  onTenantSlugChange: (value: string) => void;
  onTenantSlugCommit?: (value: string) => void;
}

export function LoginForm({
  tenantSlug,
  tenantLocked,
  onTenantSlugChange,
  onTenantSlugCommit,
}: LoginFormProps) {
  const router = useRouter();
  const { login } = useAuth();
  const [serverError, setServerError] = useState<string | null>(null);
  const [tenantError, setTenantError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = async (data: LoginFormValues) => {
    setServerError(null);
    setTenantError(null);

    const tenantResolution = resolveTenantSlug(tenantSlug);
    if (!tenantResolution.slug) {
      setTenantError('Ingresa el identificador de la empresa.');
      return;
    }

    try {
      const result = await login(data.email, data.password, tenantResolution.slug);

      if (result === 'mfa_required') {
        router.push('/auth/mfa/verify');
      } else if (result === 'mfa_setup_required') {
        // MFA exigido por la cuenta o por la empresa y sin configurar:
        // token limitado ya almacenado — configurar MFA antes de continuar
        router.push('/auth/mfa/setup');
      } else if (result === 'password_reset_required') {
        // El usuario debe cambiar su contrasena temporal antes de continuar
        router.push('/auth/change-password');
      } else {
        router.push('/dashboard');
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError(errorMessages[err.status] ?? 'Error inesperado. Intenta de nuevo.');
      } else {
        setServerError('Error de conexión. Verifica tu red.');
      }
    }
  };

  return (
    <form
      method="post"
      onSubmit={handleSubmit(onSubmit)}
      className={AUTH_FORM_STACK_CLASS}
      noValidate
      aria-label="Formulario de inicio de sesión"
    >
      <FormField
        label="Empresa"
        errorOrigin="submit"
        {...(tenantError ? { error: tenantError } : {})}
        {...(tenantLocked
          ? { hint: 'Empresa bloqueada por configuración global del sistema.' }
          : {})}
      >
        <Input
          type="text"
          placeholder="ejemplo: empresa-demo"
          autoComplete="organization"
          startIcon={<Building2 />}
          startIconClassName={AUTH_FORM_FIELD_ICON_SLOT_CLASS}
          className={AUTH_FORM_FIELD_ICON_CLASS}
          value={tenantSlug}
          onChange={(event) => {
            setTenantError(null);
            onTenantSlugChange(event.target.value);
          }}
          onBlur={(event) => onTenantSlugCommit?.(event.target.value)}
          readOnly={tenantLocked}
          disabled={tenantLocked}
          required
        />
      </FormField>

      <FormField
        label="Correo electrónico"
        errorOrigin="submit"
        {...(errors.email?.message ? { error: errors.email.message } : {})}
      >
        <Input
          type="email"
          placeholder="persona@example.com"
          autoComplete="email"
          startIcon={<Mail />}
          startIconClassName={AUTH_FORM_FIELD_ICON_SLOT_CLASS}
          className={AUTH_FORM_FIELD_ICON_CLASS}
          {...register('email')}
        />
      </FormField>

      <div className={AUTH_FORM_FORGOT_ROW_CLASS}>
        <FormField
          className="contents"
          label="Contraseña"
          errorOrigin="submit"
          {...(errors.password?.message ? { error: errors.password.message } : {})}
        >
          <Input
            type="password"
            placeholder="••••••••"
            autoComplete="current-password"
            startIcon={<LockKeyhole />}
            startIconClassName={AUTH_FORM_FIELD_ICON_SLOT_CLASS}
            className={AUTH_FORM_FIELD_ICON_PASSWORD_CLASS}
            {...register('password')}
          />
        </FormField>
        <Button asChild variant="link" className={AUTH_FORM_FORGOT_LINK_CLASS}>
          <a href="/auth/forgot-password">¿Olvidaste tu contraseña?</a>
        </Button>
      </div>

      <FormStatus status={serverError ? 'error' : 'idle'} message={serverError ?? undefined} />

      <Button type="submit" loading={isSubmitting} className={AUTH_FORM_PRIMARY_BUTTON_CLASS}>
        {isSubmitting ? 'Ingresando...' : 'Ingresar'}
        {!isSubmitting && <ArrowRight aria-hidden="true" />}
      </Button>

      <div className={AUTH_FORM_SECURE_FOOTER_CLASS}>
        <div className="flex items-center gap-2 text-xs font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
          <ShieldCheck
            className="size-4 text-iwana-secondary-700 dark:text-iwana-secondary-400"
            aria-hidden="true"
          />
          <span>Verificación en dos pasos disponible</span>
        </div>
      </div>
    </form>
  );
}
