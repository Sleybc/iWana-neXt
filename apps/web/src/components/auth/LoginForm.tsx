// apps/web/src/components/auth/LoginForm.tsx
'use client';

import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  LockKeyhole,
  Mail,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  createBootstrapPasswordSchema,
  loginSchema,
  type CreateBootstrapPasswordFormValues,
  type LoginFormValues,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  AUTH_FORM_FIELD_ICON_CLASS,
  AUTH_FORM_FIELD_ICON_PASSWORD_CLASS,
  AUTH_FORM_FIELD_ICON_SLOT_CLASS,
  AUTH_FORM_FORGOT_LINK_CLASS,
  AUTH_FORM_FORGOT_ROW_CLASS,
  AUTH_FORM_PRIMARY_BUTTON_CLASS,
  AUTH_FORM_SECONDARY_BUTTON_CLASS,
  AUTH_FORM_SECURE_FOOTER_CLASS,
  AUTH_FORM_STACK_CLASS,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardTitle,
  Input,
  SkeletonBlock,
} from '@iwana/ui';
import { ApiError, persistAccessToken, platformUsersApi } from '@/lib/api-client';
import { useAuth } from './AuthProvider';

type BootstrapStep = 'loading' | 'bootstrap_email' | 'bootstrap_password' | 'login';

const loginErrorMessages: Record<number, string> = {
  401: 'Correo o contraseña incorrectos.',
  403: 'No tienes permisos para acceder a la plataforma.',
  429: 'Demasiados intentos fallidos. Espera 1 minuto e intenta de nuevo.',
  503: 'El servicio no está disponible por ahora. Intenta de nuevo en unos minutos.',
};

const defaultBootstrapEmail = 'admin@iwana.co';

const passwordRequirements = [
  'Min. 10 caracteres',
  'Mayúscula',
  'Minúscula',
  'Número',
  'Especial',
] as const;

export function LoginForm() {
  const router = useRouter();
  const { login } = useAuth();
  const [step, setStep] = useState<BootstrapStep>('loading');
  const [bootstrapEmail, setBootstrapEmail] = useState(defaultBootstrapEmail);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    const checkBootstrapStatus = async () => {
      try {
        const status = await platformUsersApi.bootstrapStatus();
        if (status.hasUsers) {
          setStep('login');
        } else {
          setStep('bootstrap_email');
        }
      } catch {
        setStep('login');
      }
    };
    checkBootstrapStatus();
  }, []);

  const loginForm = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
  });

  const onLoginSubmit = async (data: LoginFormValues) => {
    setServerError(null);
    try {
      const result = await login(data.email, data.password);
      if (result === 'mfa_required') {
        router.push('/auth/mfa/verify');
      } else if (result === 'mfa_setup_required') {
        router.push('/auth/mfa/setup');
      } else if (result === 'password_reset_required') {
        router.push('/auth/change-password');
      } else {
        router.push('/dashboard');
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError(
          loginErrorMessages[err.status] ?? 'Ocurrió un error inesperado. Intenta de nuevo.',
        );
      } else {
        setServerError('Error de conexión. Verifica tu red e intenta de nuevo.');
      }
    }
  };

  const emailForm = useForm<{ email: string }>({
    defaultValues: { email: defaultBootstrapEmail },
  });

  const onEmailSubmit = emailForm.handleSubmit(({ email }) => {
    setBootstrapEmail(email);
    setStep('bootstrap_password');
  });

  const passwordForm = useForm<CreateBootstrapPasswordFormValues>({
    defaultValues: { email: defaultBootstrapEmail, password: '', confirmPassword: '' },
    resolver: zodResolver(createBootstrapPasswordSchema),
  });

  useEffect(() => {
    if (step === 'bootstrap_password') {
      passwordForm.setValue('email', bootstrapEmail);
    }
  }, [step, bootstrapEmail, passwordForm]);

  const onPasswordSubmit = passwordForm.handleSubmit(async ({ password }) => {
    setServerError(null);
    try {
      const result = await platformUsersApi.createBootstrapUser({
        email: bootstrapEmail,
        password,
        confirmPassword: password,
      });
      if (result.accessToken) {
        persistAccessToken(result.accessToken);
        router.push('/auth/mfa/setup');
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError(err.message ?? 'Ocurrió un error al crear el usuario. Intenta de nuevo.');
      } else {
        setServerError('Error de conexión. Verifica tu red e intenta de nuevo.');
      }
    }
  });

  const handleBackToEmail = () => {
    setStep('bootstrap_email');
    setServerError(null);
    passwordForm.reset();
  };

  if (step === 'loading') {
    return (
      <div className="space-y-4" role="status" aria-label="Preparando el acceso">
        <SkeletonBlock className="h-5 w-40" />
        <SkeletonBlock className="h-10 w-full" />
        <SkeletonBlock className="h-10 w-full" />
      </div>
    );
  }

  if (step === 'bootstrap_email') {
    return (
      <form
        onSubmit={onEmailSubmit}
        className={AUTH_FORM_STACK_CLASS}
        noValidate
        aria-label="Formulario de correo inicial"
      >
        <Alert variant="primary" icon={<Mail />}>
          <AlertTitle>Configuración inicial</AlertTitle>
          <AlertDescription>
            Aún no existe ningún usuario en la plataforma. Ingresa el correo del administrador
            inicial para crear tu cuenta.
          </AlertDescription>
        </Alert>

        <Input
          label="Correo del administrador"
          type="email"
          autoComplete="email"
          placeholder="persona@example.com"
          startIcon={<Mail />}
          startIconClassName={AUTH_FORM_FIELD_ICON_SLOT_CLASS}
          className={AUTH_FORM_FIELD_ICON_CLASS}
          error={emailForm.formState.errors.email?.message}
          {...emailForm.register('email')}
        />

        {serverError && (
          <Alert variant="error" icon={<CircleAlert />}>
            <p>{serverError}</p>
          </Alert>
        )}

        <Button
          type="submit"
          className={AUTH_FORM_PRIMARY_BUTTON_CLASS}
          loading={emailForm.formState.isSubmitting}
        >
          {emailForm.formState.isSubmitting ? (
            'Validando correo'
          ) : (
            <>
              <span>Continuar</span>
              <ArrowRight aria-hidden="true" />
            </>
          )}
        </Button>
      </form>
    );
  }

  if (step === 'bootstrap_password') {
    return (
      <form
        onSubmit={onPasswordSubmit}
        className={AUTH_FORM_STACK_CLASS}
        noValidate
        aria-label="Formulario de creación de contraseña"
      >
        <Alert variant="primary" icon={<ShieldCheck />}>
          <AlertTitle>Crear contraseña de administrador</AlertTitle>
          <AlertDescription>
            La contraseña debe tener al menos 10 caracteres e incluir mayúsculas, minúsculas,
            números y caracteres especiales.
          </AlertDescription>
        </Alert>

        <Card variant="soft" density="compact">
          <CardContent>
            <CardDescription className="mt-0">Usuario principal de plataforma</CardDescription>
            <p className="mt-1 text-sm font-semibold text-iwana-primary dark:text-white">
              {bootstrapEmail}
            </p>
          </CardContent>
        </Card>

        <Input
          label="Nueva contraseña"
          type="password"
          placeholder="••••••••••"
          autoComplete="new-password"
          startIcon={<LockKeyhole />}
          startIconClassName={AUTH_FORM_FIELD_ICON_SLOT_CLASS}
          className={AUTH_FORM_FIELD_ICON_PASSWORD_CLASS}
          error={passwordForm.formState.errors.password?.message}
          {...passwordForm.register('password')}
        />

        <Input
          label="Confirmar contraseña"
          type="password"
          placeholder="••••••••••"
          autoComplete="new-password"
          startIcon={<LockKeyhole />}
          startIconClassName={AUTH_FORM_FIELD_ICON_SLOT_CLASS}
          className={AUTH_FORM_FIELD_ICON_PASSWORD_CLASS}
          error={passwordForm.formState.errors.confirmPassword?.message}
          {...passwordForm.register('confirmPassword')}
        />

        {serverError && (
          <Alert variant="error" icon={<CircleAlert />}>
            <p>{serverError}</p>
          </Alert>
        )}

        <div className="mt-2 flex gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={handleBackToEmail}
            className={`${AUTH_FORM_SECONDARY_BUTTON_CLASS} flex-1`}
          >
            <ArrowLeft aria-hidden="true" />
            Atrás
          </Button>
          <Button
            type="submit"
            className={`${AUTH_FORM_PRIMARY_BUTTON_CLASS} mt-0 flex-[2]`}
            loading={passwordForm.formState.isSubmitting}
          >
            {passwordForm.formState.isSubmitting ? 'Creando cuenta' : 'Crear cuenta'}
          </Button>
        </div>

        <Card variant="soft" density="compact">
          <CardContent>
            <CardTitle as="h3">Requisitos mínimos</CardTitle>
            <ul className="mt-3 flex flex-wrap gap-2">
              {passwordRequirements.map((requirement) => (
                <li key={requirement}>
                  <Badge variant="neutral" size="md">
                    <CheckCircle2 className="size-3.5" aria-hidden="true" />
                    <span>{requirement}</span>
                  </Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </form>
    );
  }

  // ---- Login form (step === 'login') ----
  return (
    <form
      onSubmit={loginForm.handleSubmit(onLoginSubmit)}
      className={AUTH_FORM_STACK_CLASS}
      noValidate
      aria-label="Formulario de inicio de sesión"
    >
      <Input
        label="Correo electrónico"
        type="email"
        placeholder="persona@example.com"
        autoComplete="email"
        startIcon={<UserRound />}
        startIconClassName={AUTH_FORM_FIELD_ICON_SLOT_CLASS}
        className={AUTH_FORM_FIELD_ICON_CLASS}
        error={loginForm.formState.errors.email?.message}
        {...loginForm.register('email')}
      />

      <div className={AUTH_FORM_FORGOT_ROW_CLASS}>
        <Input
          containerClassName="contents"
          label="Contraseña"
          type="password"
          placeholder="••••••••"
          autoComplete="current-password"
          startIcon={<LockKeyhole />}
          startIconClassName={AUTH_FORM_FIELD_ICON_SLOT_CLASS}
          className={AUTH_FORM_FIELD_ICON_PASSWORD_CLASS}
          error={loginForm.formState.errors.password?.message}
          {...loginForm.register('password')}
        />
        <Button asChild variant="link" inline className={AUTH_FORM_FORGOT_LINK_CLASS}>
          <a href="/auth/forgot-password">¿Olvidaste tu contraseña?</a>
        </Button>
      </div>

      {serverError && (
        <Alert variant="error" icon={<CircleAlert />}>
          <p>{serverError}</p>
        </Alert>
      )}

      <Button
        type="submit"
        className={AUTH_FORM_PRIMARY_BUTTON_CLASS}
        loading={loginForm.formState.isSubmitting}
      >
        {loginForm.formState.isSubmitting ? (
          'Ingresando'
        ) : (
          <>
            <span>Ingresar</span>
            <ArrowRight aria-hidden="true" />
          </>
        )}
      </Button>

      <div className={AUTH_FORM_SECURE_FOOTER_CLASS}>
        <div className="flex items-center gap-2 text-xs font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
          <ShieldCheck
            className="size-4 text-iwana-secondary-700 dark:text-iwana-secondary-400"
            aria-hidden="true"
          />
          <span>Protegido con verificación en dos pasos</span>
        </div>
      </div>
    </form>
  );
}
