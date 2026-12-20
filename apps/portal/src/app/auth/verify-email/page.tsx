'use client';

import Link from 'next/link';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AUTH_FORM_CONTROL_SURFACE_CLASS,
  AUTH_FORM_FIELD_CLASS,
  AUTH_FORM_PRIMARY_BUTTON_CLASS,
  AUTH_FORM_SECONDARY_SHAPE_CLASS,
  AUTH_FORM_STACK_CLASS,
  Button,
  FormField,
  FormStatus,
  Input,
  Textarea,
} from '@iwana/ui';
import { AuthIntro } from '@/components/auth/AuthIntro';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { LoginBrandPanel } from '@/components/auth/LoginBrandPanel';
import { ApiError, authApi } from '@/lib/api-client';

const verifyEmailSchema = z.object({
  tenantSlug: z.string().trim().min(1, 'Ingresa el identificador de la empresa.'),
  token: z.string().trim().min(1, 'Ingresa el código de verificación.'),
});

const resendSchema = z.object({
  tenantSlug: z.string().trim().min(1, 'Ingresa el identificador de la empresa.'),
  email: z.string().trim().email('Ingresa un correo válido.'),
});

type VerifyEmailFormValues = z.infer<typeof verifyEmailSchema>;
type ResendVerificationFormValues = z.infer<typeof resendSchema>;

/**
 * Contenido interno del formulario de verificación de email.
 * Separado del export default para poder envolver con <Suspense> y satisfacer
 * el requisito de Next.js 15+: useSearchParams() solo se puede usar dentro de
 * un árbol con límite Suspense (evita bloqueo de prerenderizado estático).
 */
function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);

  const verifyForm = useForm<VerifyEmailFormValues>({
    resolver: zodResolver(verifyEmailSchema),
    defaultValues: {
      tenantSlug: searchParams.get('tenant') ?? process.env.NEXT_PUBLIC_TENANT_SLUG ?? '',
      token: searchParams.get('token') ?? '',
    },
  });

  const resendForm = useForm<ResendVerificationFormValues>({
    resolver: zodResolver(resendSchema),
    defaultValues: {
      tenantSlug: searchParams.get('tenant') ?? process.env.NEXT_PUBLIC_TENANT_SLUG ?? '',
      email: searchParams.get('email') ?? '',
    },
  });

  const onVerify = async (values: VerifyEmailFormValues) => {
    setVerifyError(null);
    setVerifyMessage(null);

    try {
      const result = await authApi.verifyEmail(values.token, values.tenantSlug);
      setVerifyMessage(result.message);
    } catch (error) {
      setVerifyError(
        error instanceof ApiError
          ? error.message
          : 'No fue posible verificar el correo. Intenta nuevamente.',
      );
    }
  };

  const onResend = async (values: ResendVerificationFormValues) => {
    setResendError(null);
    setResendMessage(null);

    try {
      const result = await authApi.resendVerification(values.email, values.tenantSlug);
      setResendMessage(result.message);
    } catch (error) {
      setResendError(
        error instanceof ApiError
          ? error.message
          : 'No fue posible reenviar el correo de verificación.',
      );
    }
  };

  const verifyErrors = verifyForm.formState.errors;
  const resendErrors = resendForm.formState.errors;

  return (
    <AuthScreen
      ariaLabel="Verificar correo"
      aside={
        <LoginBrandPanel
          title="Verifica tu correo"
          subtitle="Confirma la identidad del usuario antes del primer acceso operativo al portal empresarial."
        />
      }
      intro={
        <AuthIntro
          title="Confirmar correo"
          description="Usa el código recibido en el mensaje de alta para activar la cuenta de la empresa."
        />
      }
    >
      <div className="space-y-8">
        <form
          onSubmit={verifyForm.handleSubmit(onVerify)}
          className={AUTH_FORM_STACK_CLASS}
          noValidate
        >
          <FormField
            label="Empresa"
            errorOrigin="submit"
            {...(verifyErrors.tenantSlug?.message
              ? { error: verifyErrors.tenantSlug.message }
              : {})}
          >
            <Input
              type="text"
              placeholder="isp-demo"
              className={AUTH_FORM_FIELD_CLASS}
              {...verifyForm.register('tenantSlug')}
            />
          </FormField>

          <FormField
            label="Código de verificación"
            errorOrigin="submit"
            {...(verifyErrors.token?.message ? { error: verifyErrors.token.message } : {})}
          >
            <Textarea
              rows={3}
              className={AUTH_FORM_CONTROL_SURFACE_CLASS}
              placeholder="Pega aquí el código"
              {...verifyForm.register('token')}
            />
          </FormField>

          <FormStatus
            status={verifyError ? 'error' : verifyMessage ? 'success' : 'idle'}
            message={verifyError ?? verifyMessage ?? undefined}
          />

          <Button
            type="submit"
            className={AUTH_FORM_PRIMARY_BUTTON_CLASS}
            loading={verifyForm.formState.isSubmitting}
          >
            {verifyForm.formState.isSubmitting ? 'Verificando...' : 'Verificar correo'}
          </Button>
        </form>

        <section className="space-y-4 border-t border-line pt-8">
          <div className="space-y-2">
            <h2 className="text-xl font-bold text-iwana-primary dark:text-white">
              Reenviar correo
            </h2>
            <p className="text-iwana-neutral-800 dark:text-iwana-neutral-300">
              Si el código venció, solicita una nueva notificación sin revelar si el correo existe.
            </p>
          </div>

          <form
            onSubmit={resendForm.handleSubmit(onResend)}
            className={AUTH_FORM_STACK_CLASS}
            noValidate
          >
            <div className="grid gap-4 md:grid-cols-2">
              <FormField
                label="Empresa"
                errorOrigin="submit"
                {...(resendErrors.tenantSlug?.message
                  ? { error: resendErrors.tenantSlug.message }
                  : {})}
              >
                <Input
                  type="text"
                  placeholder="isp-demo"
                  className={AUTH_FORM_FIELD_CLASS}
                  {...resendForm.register('tenantSlug')}
                />
              </FormField>

              <FormField
                label="Correo electrónico"
                errorOrigin="submit"
                {...(resendErrors.email?.message ? { error: resendErrors.email.message } : {})}
              >
                <Input
                  type="email"
                  placeholder="persona@example.com"
                  className={AUTH_FORM_FIELD_CLASS}
                  {...resendForm.register('email')}
                />
              </FormField>
            </div>

            <FormStatus
              status={resendError ? 'error' : resendMessage ? 'success' : 'idle'}
              message={resendError ?? resendMessage ?? undefined}
            />

            <Button
              type="submit"
              variant="secondary"
              className={`${AUTH_FORM_SECONDARY_SHAPE_CLASS} w-full`}
              loading={resendForm.formState.isSubmitting}
            >
              {resendForm.formState.isSubmitting ? 'Enviando...' : 'Reenviar verificación'}
            </Button>
          </form>
        </section>

        <div className="border-t border-line pt-6">
          <Button asChild variant="link">
            <Link href="/auth/login">Volver al inicio de sesión</Link>
          </Button>
        </div>
      </div>
    </AuthScreen>
  );
}

/**
 * Página pública para verificar email y reenviar verificación cuando el token vence.
 * Envuelve el contenido en <Suspense> para permitir el uso de useSearchParams()
 * sin bloquear el prerenderizado estático de Next.js.
 */
export default function VerifyEmailPage() {
  return (
    <Suspense fallback={null}>
      <VerifyEmailContent />
    </Suspense>
  );
}
