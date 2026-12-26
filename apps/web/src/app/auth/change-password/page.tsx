// apps/web/src/app/auth/change-password/page.tsx
'use client';

import { ArrowRight, CircleAlert, KeyRound, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import '@/lib/zod-es';
import { useRouter } from 'next/navigation';
import { authApi, ApiError, persistAccessToken } from '@/lib/api-client';
import { PlatformAuthExperience } from '@/components/auth/PlatformAuthExperience';
import {
  Alert,
  AUTH_FORM_FIELD_ICON_PASSWORD_CLASS,
  AUTH_FORM_FIELD_ICON_SLOT_CLASS,
  AUTH_FORM_PRIMARY_BUTTON_CLASS,
  AUTH_FORM_STACK_CLASS,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardTitle,
  Input,
} from '@iwana/ui';

/**
 * Esquema Zod para cambio de contraseña obligatorio.
 * Política NIST SP 800-63B: mín. 10 chars, mayúscula, minúscula, número, especial.
 */
const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'La contraseña actual es requerida'),
    newPassword: z
      .string()
      .min(10, 'Mínimo 10 caracteres')
      .regex(/[A-Z]/, 'Debe contener al menos una mayúscula')
      .regex(/[a-z]/, 'Debe contener al menos una minúscula')
      .regex(/[0-9]/, 'Debe contener al menos un número')
      .regex(/[^A-Za-z0-9]/, 'Debe contener al menos un carácter especial'),
    confirmPassword: z.string().min(1, 'Confirma tu nueva contraseña'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Las contraseñas no coinciden',
    path: ['confirmPassword'],
  });

type ChangePasswordFormValues = z.infer<typeof changePasswordSchema>;

const passwordRequirements = [
  'Mín. 10 caracteres',
  'Mayúscula',
  'Minúscula',
  'Número',
  'Carácter especial',
] as const;

/**
 * Página de cambio obligatorio de contraseña.
 *
 * Se muestra cuando el usuario inicia sesión por primera vez con credenciales
 * temporales (passwordResetRequired=true en el JWT).
 *
 * Flujo: login → AuthProvider detecta passwordResetRequired → redirige aquí
 * → usuario cambia contraseña → redirige a /dashboard.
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
      await authApi.changePassword(data.currentPassword, data.newPassword);

      // El token que trajo al usuario hasta aquí tiene alcance limitado y el
      // backend lo revoca al aplicar el cambio: no sirve para entrar a la
      // consola. Se limpia la sesión local y se pide un ingreso nuevo, que ya
      // será completo y sin cambio forzado.
      persistAccessToken('');
      router.replace('/auth/login?reason=password-changed');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setServerError('La contraseña actual es incorrecta.');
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
    <PlatformAuthExperience
      ariaLabel="Cambio de contraseña obligatorio"
      shellTestId="platform-change-password-shell"
      asideAccent="Seguridad de acceso"
      asideDescription="Debes establecer una nueva contraseña antes de continuar. Elige una contraseña segura que no hayas usado antes."
      panelClassName="max-w-[520px]"
      intro={
        <>
          <Alert variant="warning" icon={<ShieldAlert />} className="mb-4">
            <p className="font-medium">Acción requerida: cambia tu contraseña temporal</p>
          </Alert>

          <h2 className="mb-2 text-2xl font-bold wrap-break-word text-iwana-primary sm:text-3xl dark:text-white">
            Nueva contraseña
          </h2>
          <p className="text-base text-iwana-neutral-800 dark:text-iwana-neutral-300">
            Establece una contraseña segura para tu cuenta
          </p>
        </>
      }
      form={
        <form
          onSubmit={handleSubmit(onSubmit)}
          className={AUTH_FORM_STACK_CLASS}
          noValidate
          aria-label="Formulario de cambio de contraseña"
        >
          <Input
            label="Contraseña temporal actual"
            type="password"
            placeholder="Contraseña temporal"
            autoComplete="current-password"
            startIcon={<KeyRound />}
            startIconClassName={AUTH_FORM_FIELD_ICON_SLOT_CLASS}
            className={AUTH_FORM_FIELD_ICON_PASSWORD_CLASS}
            error={errors.currentPassword?.message}
            {...register('currentPassword')}
          />

          <div className="flex flex-col gap-2">
            <Input
              label="Nueva contraseña"
              type="password"
              placeholder="Nueva contraseña (mín. 10 caracteres)"
              autoComplete="new-password"
              startIcon={<KeyRound />}
              startIconClassName={AUTH_FORM_FIELD_ICON_SLOT_CLASS}
              className={AUTH_FORM_FIELD_ICON_PASSWORD_CLASS}
              error={errors.newPassword?.message}
              {...register('newPassword')}
            />
            {/* Indicadores de política de contraseña */}
            <ul className="flex flex-wrap gap-2">
              {passwordRequirements.map((req) => (
                <li key={req}>
                  <Badge variant="neutral" size="md">
                    <ShieldCheck className="size-3.5" aria-hidden="true" />
                    <span>{req}</span>
                  </Badge>
                </li>
              ))}
            </ul>
          </div>

          <Input
            label="Confirmar nueva contraseña"
            type="password"
            placeholder="Repite la nueva contraseña"
            autoComplete="new-password"
            startIcon={<KeyRound />}
            startIconClassName={AUTH_FORM_FIELD_ICON_SLOT_CLASS}
            className={AUTH_FORM_FIELD_ICON_PASSWORD_CLASS}
            error={errors.confirmPassword?.message}
            {...register('confirmPassword')}
          />

          {/* Error del servidor */}
          {serverError && (
            <Alert variant="error" icon={<CircleAlert />}>
              <p>{serverError}</p>
            </Alert>
          )}

          <Button type="submit" className={AUTH_FORM_PRIMARY_BUTTON_CLASS} loading={isSubmitting}>
            {isSubmitting ? (
              'Guardando cambios'
            ) : (
              <>
                <span>Establecer nueva contraseña</span>
                <ArrowRight aria-hidden="true" />
              </>
            )}
          </Button>

          <Card variant="soft" density="compact" className="mt-2">
            <CardContent>
              <CardTitle as="h3" className="flex items-center gap-2">
                <ShieldCheck
                  className="size-4 text-iwana-secondary-700 dark:text-iwana-secondary-400"
                  aria-hidden="true"
                />
                <span>Política NIST SP 800-63B</span>
              </CardTitle>
              <CardDescription>
                Cifrado en tránsito, sesión segura y control obligatorio de cambio de credencial en
                el primer ingreso.
              </CardDescription>
            </CardContent>
          </Card>
        </form>
      }
    />
  );
}
