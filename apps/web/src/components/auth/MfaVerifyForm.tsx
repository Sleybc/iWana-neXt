// apps/web/src/components/auth/MfaVerifyForm.tsx
'use client';

import { CircleAlert, ShieldCheck } from 'lucide-react';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  Alert,
  AUTH_FORM_FIELD_CLASS,
  AUTH_FORM_PRIMARY_BUTTON_CLASS,
  AUTH_FORM_STACK_CLASS,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardTitle,
  CodeField,
} from '@iwana/ui';
import { ApiError, getPendingPlatformMfaLogin } from '@/lib/api-client';
import { useAuth } from './AuthProvider';

/** Verificación en dos pasos (TOTP de 6 dígitos). Sin cuenta atrás (contrato DS §3.31). */

const CONTEXT_MISSING_MESSAGE =
  'La página se recargó y debes volver a ingresar tu contraseña. Vuelve al login para continuar.';

export function MfaVerifyForm() {
  const router = useRouter();
  const { completeMfaLogin } = useAuth();
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);
  const [contextMissing, setContextMissing] = useState(false);

  // El primer paso vive solo en memoria: una recarga completa (p. ej. tras un
  // despliegue) lo pierde y ningún código podría enviarse.
  useEffect(() => {
    if (!getPendingPlatformMfaLogin()) {
      setContextMissing(true);
      setError(CONTEXT_MISSING_MESSAGE);
    }
  }, []);

  const handleVerify = async (codeToVerify: string) => {
    if (codeToVerify.length !== 6) return;
    setLoading(true);
    setError(null);
    setHasError(false);
    try {
      const result = await completeMfaLogin(codeToVerify);
      if (result === 'password_reset_required') {
        router.push('/auth/change-password');
      } else {
        router.push('/dashboard');
      }
    } catch (err) {
      setHasError(true);
      setCode('');
      if (err instanceof ApiError) {
        // En espera, el mensaje del servidor dice cuánto falta.
        if (err.code === 'MFA_CONTEXT_MISSING') {
          setContextMissing(true);
          setError(CONTEXT_MISSING_MESSAGE);
        } else if (err.code === 'AUTH_ACCOUNT_LOCKED') setError(err.message);
        else if (err.status === 401 && err.code.endsWith('MFA_CODE_INVALID'))
          setError('Código incorrecto o ya usado. Espera el siguiente código.');
        else if (err.status === 401)
          setError('No fue posible verificar tu ingreso. Inicia sesión de nuevo.');
        else if (err.status === 429)
          setError('Demasiados intentos. Cuenta temporalmente bloqueada.');
        else setError('Error al verificar el código. Intenta de nuevo.');
      } else {
        setError('Error de conexión. Verifica tu red.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCodeChange = (newCode: string) => {
    setCode(newCode);
    setHasError(false);
    setError(null);
    if (newCode.length === 6) {
      void handleVerify(newCode);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void handleVerify(code);
  };

  return (
    <form onSubmit={handleSubmit} className={`${AUTH_FORM_STACK_CLASS} items-center`} noValidate>
      <CodeField
        label="Código de verificación"
        value={code}
        onValueChange={handleCodeChange}
        aria-invalid={hasError ? true : undefined}
        disabled={loading || contextMissing}
        containerClassName="w-full"
        className={AUTH_FORM_FIELD_CLASS}
      />

      {error && (
        <Alert variant="error" icon={<CircleAlert />} className="w-full">
          <p>{error}</p>
        </Alert>
      )}

      <Button
        type="submit"
        loading={loading}
        disabled={code.length !== 6 || contextMissing}
        className={AUTH_FORM_PRIMARY_BUTTON_CLASS}
      >
        {loading ? 'Verificando...' : 'Verificar código'}
      </Button>

      <Card variant="soft" density="compact" className="w-full">
        <CardContent>
          <CardTitle as="h3" className="flex items-center gap-2">
            <ShieldCheck
              className="size-4 text-iwana-secondary-700 dark:text-iwana-secondary-400"
              aria-hidden="true"
            />
            <span>Verificación segura</span>
          </CardTitle>
          <CardDescription>
            El código se valida en tiempo real y respeta la misma política de acceso segura de la
            plataforma.
          </CardDescription>
        </CardContent>
      </Card>

      <Button type="button" variant="link" onClick={() => router.push('/auth/login')}>
        Volver al inicio de sesión
      </Button>
    </form>
  );
}
