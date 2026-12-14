'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Building2, Mail, TriangleAlert } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  CodeField,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  FormStatus,
  Input,
} from '@iwana/ui';
import {
  SESSION_EXPIRED_EVENT,
  ApiError,
  clearPendingTenantMfaLogin,
  clearTerminalSessionError,
} from '@/lib/api-client';
import { mfaLoginUnauthorizedMessage } from '@/lib/auth-error-codes';
import { reloadPortalAt, resolveTenantSlug } from '@/lib/tenant-resolution';
import { isPortalModalDrawerOpen } from '@/components/shared/portal-side-drawer-layers';
import { useAuth } from './AuthProvider';

/**
 * Evento interno para abrir el modal de recuperación desde cualquier punto de
 * la app (p. ej. el CTA «Iniciar sesión» de la alerta del drawer de
 * proveedores). Mismo mecanismo de desacople que `SESSION_EXPIRED_EVENT`: sin
 * stores globales ni contextos transversales, un CustomEvent basta.
 */
export const SESSION_RECOVERY_OPEN_EVENT = 'iwana:session-recovery-open';

/** Abre el modal de re-autenticación en sitio. Seguro en SSR (no-op). */
export function openSessionRecovery(): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.dispatchEvent(new CustomEvent(SESSION_RECOVERY_OPEN_EVENT));
  } catch {
    // Best-effort: un entorno sin CustomEvent no debe romper al llamador.
  }
}

type RecoveryStep = 'credentials' | 'mfa';

/** Persona y empresa de una sesión: si cambian al recuperar, nada de lo cargado le pertenece. */
function sessionIdentity(user: { id: string; tenantId: string | null } | null): string | null {
  return user ? `${user.tenantId ?? ''}:${user.id}` : null;
}

/**
 * Degradación de caminos NO reutilizables dentro del modal (configuración
 * inicial de la verificación en dos pasos y cambio de contraseña temporal):
 * mensaje claro + salida explícita al flujo de página completa. Nunca un
 * dead-end silencioso.
 */
interface BlockedRecoveryPath {
  title: string;
  description: string;
  actionLabel: string;
  href: string;
}

const CREDENTIAL_ERROR_MESSAGES: Record<number, string> = {
  400: 'Falta o es inválido el identificador de la empresa.',
  401: 'Correo o contraseña incorrectos.',
  404: 'Empresa no encontrada o cuenta inexistente.',
  429: 'Demasiados intentos. Espera 1 minuto.',
  500: 'El servicio de autenticación no está disponible en este momento.',
  503: 'El servicio de autenticación no está disponible en este momento.',
};

/**
 * Modal global de recuperación de sesión: se abre cuando la renovación del
 * acceso falla de forma definitiva (`SESSION_EXPIRED_EVENT`) o cuando cualquier
 * superficie llama a `openSessionRecovery()`.
 *
 * Re-autentica EN SITIO reutilizando el flujo de login del AuthProvider
 * (`login` + `completeMfaLogin`), de modo que el usuario no pierde lo que tiene
 * en pantalla (p. ej. el formulario «Nuevo proveedor»). Al éxito libera el
 * estado terminal del cliente (`clearTerminalSessionError`) y cierra SIN
 * redirigir ni recargar. Si la sesión recuperada es de otra persona u otra
 * empresa, lo que hay en pantalla no le pertenece: carga el inicio desde cero.
 */
export function SessionRecoveryModal() {
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const { user, login, completeMfaLogin } = useAuth();

  const [requestedOpen, setRequestedOpen] = useState(false);
  const [step, setStep] = useState<RecoveryStep>('credentials');
  const [blocked, setBlocked] = useState<BlockedRecoveryPath | null>(null);
  const [tenantSlug, setTenantSlug] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const formId = useId();
  // Identidad de la sesión que expiró, tomada al enviar las credenciales (antes del login).
  const identityBeforeLoginRef = useRef<string | null>(null);
  const [recovered, setRecovered] = useState(false);

  // En rutas de autenticación el modal no aporta nada (ya hay un login en
  // pantalla): el evento se ignora y el modal permanece cerrado.
  const isAuthRoute = pathname.startsWith('/auth');
  const open = requestedOpen && !isAuthRoute;

  useEffect(() => {
    const handleOpen = () => {
      setRequestedOpen(true);
    };

    window.addEventListener(SESSION_EXPIRED_EVENT, handleOpen);
    window.addEventListener(SESSION_RECOVERY_OPEN_EVENT, handleOpen);
    return () => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, handleOpen);
      window.removeEventListener(SESSION_RECOVERY_OPEN_EVENT, handleOpen);
    };
  }, []);

  // Estado limpio en cada apertura: la empresa se resuelve de la sesión previa
  // (el login la persiste) para no pedirla dos veces al mismo usuario.
  useEffect(() => {
    if (!open) {
      return;
    }

    setStep('credentials');
    setBlocked(null);
    setTenantSlug(resolveTenantSlug().slug);
    setEmail('');
    setPassword('');
    setTotpCode('');
    setIsSubmitting(false);
    setErrorMessage(null);
  }, [open]);

  // El candado de desplazamiento lo cuenta la pila de capas del DS. Un panel
  // lateral del portal (`PortalSidePeek`) lo retira sin contar esa pila al
  // cerrarse: se reafirma mientras el modal vive y, al cerrarlo, se conserva si
  // queda un panel abierto.
  // atajo: se retira cuando `PortalSidePeek` pase a `OperationalSidePeek` (ola 6).
  useEffect(() => {
    if (!open) {
      return;
    }

    const observer = new MutationObserver(() => {
      if (!document.body.classList.contains('overflow-hidden')) {
        document.body.classList.add('overflow-hidden');
      }
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });

    return () => {
      observer.disconnect();
      if (isPortalModalDrawerOpen()) {
        document.body.classList.add('overflow-hidden');
      }
    };
  }, [open]);

  // `login` ya fijó el usuario nuevo antes de resolver, así que el render que trae `recovered`
  // trae también ese usuario.
  useEffect(() => {
    if (!recovered) {
      return;
    }
    setRecovered(false);

    if (sessionIdentity(user) !== identityBeforeLoginRef.current) {
      // Otra persona u otra empresa: el modal sigue encima, sin acciones, mientras carga el inicio.
      setIsSubmitting(true);
      reloadPortalAt('/dashboard');
      return;
    }

    // Contrato congelado con el cliente (frente B): libera el estado terminal
    // para que las peticiones vuelvan a salir. Sin redirección ni recarga: el
    // usuario continúa exactamente donde estaba.
    clearTerminalSessionError();
    setRequestedOpen(false);
  }, [recovered, user]);

  const finishRecovery = useCallback(() => setRecovered(true), []);

  const handleCredentialsSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    const tenantResolution = resolveTenantSlug(tenantSlug);
    if (!tenantResolution.slug) {
      setErrorMessage('Ingresa el identificador de la empresa.');
      return;
    }

    identityBeforeLoginRef.current = sessionIdentity(user);
    setIsSubmitting(true);
    try {
      const result = await login(email, password, tenantResolution.slug, {
        keepTerminalLock: true,
      });

      if (result === 'mfa_required') {
        setStep('mfa');
        return;
      }

      if (result === 'mfa_setup_required') {
        setBlocked({
          title: 'Configura la verificación en dos pasos',
          description:
            'Tu cuenta debe configurar la verificación en dos pasos antes de continuar. Al continuar saldrás de esta pantalla.',
          actionLabel: 'Configurar verificación',
          href: '/auth/mfa/setup',
        });
        return;
      }

      if (result === 'password_reset_required') {
        setBlocked({
          title: 'Cambia tu contraseña temporal',
          description:
            'Tu cuenta usa una contraseña temporal y debe actualizarla antes de continuar. Al continuar saldrás de esta pantalla.',
          actionLabel: 'Cambiar contraseña',
          href: '/auth/change-password',
        });
        return;
      }

      finishRecovery();
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(
          CREDENTIAL_ERROR_MESSAGES[err.status] ?? 'Error inesperado. Intenta de nuevo.',
        );
      } else {
        setErrorMessage('Error de conexión. Verifica tu red.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleMfaSubmit = async (codeToVerify: string) => {
    if (codeToVerify.length !== 6) {
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const result = await completeMfaLogin(codeToVerify, { keepTerminalLock: true });

      if (result === 'password_reset_required') {
        setBlocked({
          title: 'Cambia tu contraseña temporal',
          description:
            'Tu cuenta usa una contraseña temporal y debe actualizarla antes de continuar. Al continuar saldrás de esta pantalla.',
          actionLabel: 'Cambiar contraseña',
          href: '/auth/change-password',
        });
        return;
      }

      finishRecovery();
    } catch (err) {
      setTotpCode('');
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setErrorMessage(mfaLoginUnauthorizedMessage(err));
        } else if (err.status === 429) {
          setErrorMessage('Demasiados intentos. Espera 1 minuto.');
        } else {
          setErrorMessage('No fue posible verificar el código. Intenta de nuevo.');
        }
      } else {
        setErrorMessage('Error de conexión. Verifica tu red.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTotpChange = (value: string) => {
    setTotpCode(value);
    setErrorMessage(null);
    // Paridad con el flujo de login: al sexto dígito se verifica solo.
    if (value.length === 6) {
      void handleMfaSubmit(value);
    }
  };

  const backToCredentials = () => {
    // El correo y la contraseña del paso de verificación no esperan a otro ingreso en memoria.
    clearPendingTenantMfaLogin();
    setBlocked(null);
    setStep('credentials');
    setTotpCode('');
    setErrorMessage(null);
  };

  // Dialog no descartable (§3.31): `open` es controlado y `onOpenChange` no
  // hace nada, así que Escape y el velo no lo cierran, y no hay «×». Con la
  // sesión muerta es la única vía de recuperación; las salidas son explícitas
  // (re-autenticarse aquí o ir al inicio de sesión completo). La inercia del
  // shell y el candado de scroll los aporta el propio `Dialog` (pila de capas).
  return (
    <Dialog open={open} onOpenChange={() => undefined}>
      <DialogContent size="sm">
        <DialogHeader hideClose>
          <DialogTitle>Vuelve a iniciar sesión</DialogTitle>
          <DialogDescription>
            Por seguridad, confirma tu identidad para continuar. No perderás lo que tienes en
            pantalla.
          </DialogDescription>
        </DialogHeader>

        {blocked ? (
          <>
            <DialogBody>
              <Alert variant="warning" icon={<TriangleAlert />}>
                <AlertTitle>{blocked.title}</AlertTitle>
                <AlertDescription>{blocked.description}</AlertDescription>
              </Alert>
            </DialogBody>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                disabled={isSubmitting}
                onClick={backToCredentials}
              >
                Volver
              </Button>
              <Button type="button" onClick={() => router.push(blocked.href)}>
                {blocked.actionLabel}
              </Button>
            </DialogFooter>
          </>
        ) : step === 'mfa' ? (
          <>
            <DialogBody>
              <form
                id={formId}
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleMfaSubmit(totpCode);
                }}
                className="flex flex-col gap-4"
                noValidate
              >
                <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  Ingresa el código de tu aplicación de autenticación para verificar tu identidad.
                </p>
                <CodeField
                  label="Código de verificación"
                  value={totpCode}
                  onValueChange={handleTotpChange}
                  disabled={isSubmitting}
                  aria-invalid={errorMessage ? true : undefined}
                />
                <FormStatus
                  status={errorMessage ? 'error' : 'idle'}
                  message={errorMessage ?? undefined}
                />
              </form>
            </DialogBody>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                disabled={isSubmitting}
                onClick={backToCredentials}
              >
                Volver
              </Button>
              <Button
                type="submit"
                form={formId}
                loading={isSubmitting}
                disabled={totpCode.length !== 6}
              >
                Verificar código
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogBody>
              <form
                id={formId}
                onSubmit={(event) => void handleCredentialsSubmit(event)}
                className="flex flex-col gap-4"
                noValidate
                aria-label="Formulario de inicio de sesión"
              >
                <FormField label="Empresa">
                  <Input
                    type="text"
                    placeholder="ejemplo: isp-demo"
                    autoComplete="organization"
                    startIcon={<Building2 className="size-4" />}
                    value={tenantSlug}
                    onChange={(event) => setTenantSlug(event.target.value)}
                  />
                </FormField>

                <FormField label="Correo electrónico">
                  <Input
                    type="email"
                    placeholder="persona@example.com"
                    autoComplete="email"
                    startIcon={<Mail className="size-4" />}
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                </FormField>

                <FormField label="Contraseña">
                  <Input
                    type="password"
                    placeholder="••••••••"
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </FormField>

                <FormStatus
                  status={errorMessage ? 'error' : 'idle'}
                  message={errorMessage ?? undefined}
                />
              </form>
            </DialogBody>
            <DialogFooter>
              <Button type="submit" form={formId} loading={isSubmitting}>
                Iniciar sesión
              </Button>
              {/* Carga completa: quien entre después no hereda nada de esta pantalla. */}
              <Button
                type="button"
                variant="link"
                disabled={isSubmitting}
                onClick={() => reloadPortalAt('/auth/login')}
              >
                Ir al inicio de sesión completo
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
