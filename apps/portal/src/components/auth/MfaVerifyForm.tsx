// apps/portal/src/components/auth/MfaVerifyForm.tsx
'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AUTH_FORM_FIELD_CLASS,
  AUTH_FORM_PRIMARY_BUTTON_CLASS,
  AUTH_FORM_STACK_CLASS,
  Button,
  CodeField,
  FormStatus,
} from '@iwana/ui';
import { ApiError } from '@/lib/api-client';
import { mfaLoginUnauthorizedMessage } from '@/lib/auth-error-codes';
import { useAuth } from './AuthProvider';

export function MfaVerifyForm() {
  const router = useRouter();
  const { completeMfaLogin } = useAuth();
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleVerify = async (codeToVerify: string) => {
    if (codeToVerify.length !== 6) return;
    setLoading(true);
    setError(null);
    try {
      const result = await completeMfaLogin(codeToVerify);
      if (result === 'password_reset_required') {
        router.push('/auth/change-password');
      } else {
        router.push('/dashboard');
      }
    } catch (err) {
      setCode('');
      if (err instanceof ApiError) {
        // El intento que bloquea la cuenta aún responde código inválido; el bloqueo se
        // informa desde el siguiente.
        if (err.status === 401) setError(mfaLoginUnauthorizedMessage(err));
        else if (err.status === 429)
          setError('Demasiados intentos. Cuenta temporalmente bloqueada.');
        else setError('Error al verificar el código.');
      } else {
        setError('Error de conexión. Verifica tu red.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCodeChange = (newCode: string) => {
    setCode(newCode);
    setError(null);
    if (newCode.length === 6) handleVerify(newCode);
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        handleVerify(code);
      }}
      className={AUTH_FORM_STACK_CLASS}
      noValidate
    >
      <CodeField
        label="Código de verificación"
        value={code}
        onValueChange={handleCodeChange}
        disabled={loading}
        className={AUTH_FORM_FIELD_CLASS}
        aria-invalid={error ? true : undefined}
      />

      <FormStatus status={error ? 'error' : 'idle'} message={error ?? undefined} />

      <Button
        type="submit"
        loading={loading}
        disabled={code.length !== 6}
        className={AUTH_FORM_PRIMARY_BUTTON_CLASS}
      >
        {loading ? 'Verificando...' : 'Verificar código'}
      </Button>

      <Button type="button" variant="link" onClick={() => router.push('/auth/login')}>
        Volver al inicio de sesión
      </Button>
    </form>
  );
}
