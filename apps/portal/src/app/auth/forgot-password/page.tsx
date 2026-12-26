'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AUTH_FORM_FIELD_CLASS,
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

const forgotPasswordSchema = z.object({
  tenantSlug: z.string().trim().min(1, 'Ingresa el identificador de la empresa.'),
  email: z.string().trim().email('Ingresa un correo válido.'),
});

type ForgotPasswordFormValues = z.infer<typeof forgotPasswordSchema>;

/**
 * Pantalla pública de recuperación de contraseña para usuarios tenant.
 * Requiere slug para que el backend resuelva el TenantContext correctamente.
 */
export default function ForgotPasswordPage() {
  const [serverMessage, setServerMessage] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: {
      tenantSlug: process.env.NEXT_PUBLIC_TENANT_SLUG ?? '',
      email: '',
    },
  });

  const onSubmit = async (values: ForgotPasswordFormValues) => {
    setServerError(null);
    setServerMessage(null);

    try {
      await authApi.forgotPassword(values.email, values.tenantSlug);
    } catch {
      // Ignoramos errores intencionalmente para evitar user-enumeration
    } finally {
      // El mensaje se muestra siempre, simulando exito
      setServerMessage('Si la cuenta existe, recibirás un enlace de recuperación pronto.');
    }
  };

  return (
    <AuthScreen
      ariaLabel="Recuperar contraseña"
      aside={
        <LoginBrandPanel
          title="Recupera tu acceso"
          subtitle="Solicita un enlace temporal para restablecer la contraseña del portal empresarial."
        />
      }
      intro={
        <AuthIntro
          title="Recuperar contraseña"
          description="Ingresa tu correo y el identificador de la empresa. Si la cuenta existe, recibirás el enlace de recuperación."
        />
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} className={AUTH_FORM_STACK_CLASS} noValidate>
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

        <FormField
          label="Correo electrónico"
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

        <FormStatus
          status={serverError ? 'error' : serverMessage ? 'success' : 'idle'}
          message={serverError ?? serverMessage ?? undefined}
        />

        <Button type="submit" className={AUTH_FORM_PRIMARY_BUTTON_CLASS} loading={isSubmitting}>
          {isSubmitting ? 'Enviando...' : 'Enviar enlace de recuperación'}
        </Button>
      </form>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6">
        <Button asChild variant="link">
          <Link href="/auth/login">Volver al inicio de sesión</Link>
        </Button>
        <Button asChild variant="link">
          <Link href="/auth/verify-email">Verificar correo</Link>
        </Button>
      </div>
    </AuthScreen>
  );
}
