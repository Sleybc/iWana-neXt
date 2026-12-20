// apps/portal/src/components/auth/MfaSetupForm.tsx
'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { CheckCircle2 } from 'lucide-react';
import {
  AUTH_FORM_FIELD_CLASS,
  AUTH_FORM_PRIMARY_BUTTON_CLASS,
  AUTH_FORM_STACK_CLASS,
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CodeField,
  ErrorState,
  FormStatus,
  SkeletonBlock,
} from '@iwana/ui';
import { ApiError, authApi } from '@/lib/api-client';
import { AUTH_ERROR_CODES, MFA_SETUP_TOKEN_MISSING } from '@/lib/auth-error-codes';

type SetupStep = 'loading' | 'qr' | 'verifying' | 'success' | 'error';

/** 401 que obliga a ingresar de nuevo; sin código reconocido no se afirma la causa. */
function setupAccessLostMessage(code: string): string {
  switch (code) {
    // También llega si la contraseña cambió: reintentar con el mismo token no sirve.
    case AUTH_ERROR_CODES.MFA_SETUP_NOT_PENDING:
    case MFA_SETUP_TOKEN_MISSING:
      return 'La configuración de la verificación en dos pasos venció. Inicia sesión de nuevo para empezar otra vez.';
    case AUTH_ERROR_CODES.SESSION_NOT_CURRENT:
      return 'Tu sesión ya no es vigente. Inicia sesión de nuevo.';
    default:
      return 'No fue posible confirmar tu acceso. Inicia sesión de nuevo.';
  }
}

export function MfaSetupForm() {
  const router = useRouter();
  const [step, setStep] = useState<SetupStep>('loading');
  const [qrCodeBase64, setQrCodeBase64] = useState<string>('');
  const [otpauthUri, setOtpauthUri] = useState<string>('');
  const [code, setCode] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Cargar el QR al montar el componente usando el token limitado almacenado
  useEffect(() => {
    let mounted = true;

    const loadQr = async () => {
      try {
        const response = await authApi.mfaSetup();
        if (mounted) {
          setQrCodeBase64(response.qrCodeBase64);
          setOtpauthUri(response.otpauthUri);
          setStep('qr');
        }
      } catch (err) {
        if (!mounted) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 409)) {
          // Token limitado expirado o inválido — volver al login
          authApi.clearMfaSetupToken();
          router.replace('/auth/login');
        } else {
          setErrorMessage(
            'No se pudo iniciar la configuración de la verificación en dos pasos. Intenta de nuevo.',
          );
          setStep('error');
        }
      }
    };

    loadQr();
    return () => {
      mounted = false;
    };
  }, []);

  const handleCodeChange = (newCode: string) => {
    setCode(newCode);
    setErrorMessage(null);
    if (newCode.length === 6) handleVerify(newCode);
  };

  const handleVerify = async (codeToVerify: string) => {
    if (codeToVerify.length !== 6) return;
    setLoading(true);
    setStep('verifying');
    setErrorMessage(null);

    try {
      await authApi.mfaVerifySetup(codeToVerify);
      // Verificación activada: eliminar el acceso limitado y redirigir al inicio de sesión completo
      authApi.clearMfaSetupToken();
      setStep('success');
      // Pequeña pausa para que el usuario vea el éxito antes de redirigir
      setTimeout(() => router.replace('/auth/login'), 1800);
    } catch (err) {
      setCode('');
      setStep('qr');
      if (err instanceof ApiError) {
        if (err.status === 401 && err.code === AUTH_ERROR_CODES.MFA_CODE_INVALID) {
          setErrorMessage('Código incorrecto. Verifica tu aplicación de autenticación.');
        } else if (err.status === 401 || err.status === 409) {
          // 409: la verificación ya está activa y el servidor lo explica.
          authApi.clearMfaSetupToken();
          setErrorMessage(err.status === 409 ? err.message : setupAccessLostMessage(err.code));
          setTimeout(() => router.replace('/auth/login'), 2000);
        } else if (err.status === 403) {
          authApi.clearMfaSetupToken();
          setErrorMessage('La configuración venció. Inicia sesión de nuevo.');
          setTimeout(() => router.replace('/auth/login'), 2000);
        } else {
          setErrorMessage('Error al activar la verificación en dos pasos. Intenta de nuevo.');
        }
      } else {
        setErrorMessage('Error de conexión. Verifica tu red.');
      }
    } finally {
      setLoading(false);
    }
  };

  // Pantalla de carga
  if (step === 'loading') {
    return (
      <div className="flex flex-col items-center gap-4 py-8" aria-live="polite" aria-busy="true">
        <SkeletonBlock className="size-44" />
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Generando código QR...
        </p>
      </div>
    );
  }

  // Pantalla de éxito
  if (step === 'success') {
    return (
      <Alert variant="success" icon={<CheckCircle2 />}>
        <AlertTitle>Verificación en dos pasos activada</AlertTitle>
        <AlertDescription>
          Redirigiendo al inicio de sesión. Usa el siguiente código de tu aplicación.
        </AlertDescription>
      </Alert>
    );
  }

  // Pantalla de error de carga
  if (step === 'error') {
    return (
      <ErrorState
        message={errorMessage}
        retryLabel="Volver al inicio de sesión"
        onRetry={() => router.replace('/auth/login')}
      />
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        handleVerify(code);
      }}
      className={AUTH_FORM_STACK_CLASS}
      noValidate
      aria-label="Formulario de configuración de verificación en dos pasos"
    >
      {/* Instrucciones */}
      <ol className="list-inside list-decimal space-y-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
        <li>Instala Google Authenticator, Authy o cualquier aplicación de autenticación.</li>
        <li>Escanea el código QR con la aplicación.</li>
        <li>Ingresa el código de 6 dígitos que aparece en la app.</li>
      </ol>

      {/* QR Code */}
      {qrCodeBase64 && (
        <div className="flex flex-col items-center gap-3">
          <div className="rounded-xl border border-line bg-white p-3">
            <Image
              src={qrCodeBase64}
              alt="Código QR para configurar la verificación en dos pasos"
              width={180}
              height={180}
              className="block"
              priority
            />
          </div>
          {/* URI manual para casos donde el QR no escanea */}
          <details className="w-full text-center">
            <summary className="cursor-pointer text-xs text-iwana-neutral-800 hover:text-iwana-primary dark:text-iwana-neutral-300 dark:hover:text-white">
              ¿No puedes escanear el QR?
            </summary>
            <Card variant="soft" density="compact" className="mt-2">
              <CardContent>
                <p className="mb-1 text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  Ingresa este código manualmente:
                </p>
                <code className="break-all font-mono text-xs text-iwana-primary dark:text-white">
                  {otpauthUri.match(/secret=([A-Z2-7]+)/i)?.[1] ?? ''}
                </code>
              </CardContent>
            </Card>
          </details>
        </div>
      )}

      <CodeField
        label="Código de tu aplicación"
        value={code}
        onValueChange={handleCodeChange}
        disabled={loading}
        className={AUTH_FORM_FIELD_CLASS}
        aria-invalid={errorMessage ? true : undefined}
      />

      {/* Error */}
      <FormStatus status={errorMessage ? 'error' : 'idle'} message={errorMessage ?? undefined} />

      <Button
        type="submit"
        loading={loading}
        disabled={code.length !== 6 || loading}
        className={AUTH_FORM_PRIMARY_BUTTON_CLASS}
      >
        {loading ? 'Activando verificación...' : 'Activar verificación en dos pasos'}
      </Button>

      <Button type="button" variant="link" onClick={() => router.push('/auth/login')}>
        Volver al inicio de sesión
      </Button>
    </form>
  );
}
