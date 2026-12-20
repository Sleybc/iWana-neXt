import Link from 'next/link';
import {
  Alert,
  AUTH_FORM_INTRO_EYEBROW_CLASS,
  AUTH_FORM_PRIMARY_BUTTON_CLASS,
  AUTH_FORM_SECONDARY_BUTTON_CLASS,
  Button,
  Card,
  CardContent,
  CardTitle,
} from '@iwana/ui';
import { PlatformAuthExperience } from '@/components/auth/PlatformAuthExperience';

/**
 * La API actual no expone un flujo self-service de recuperación para usuarios de plataforma.
 * Esta pantalla evita un enlace roto y deja explícita la ruta operativa aprobada hoy.
 */
export default function PlatformForgotPasswordPage() {
  return (
    <PlatformAuthExperience
      ariaLabel="Recuperación de acceso administrada"
      shellTestId="platform-forgot-password-shell"
      asideAccent="Recuperación administrada"
      asideDescription="El acceso de plataforma se restablece por un canal controlado para proteger la operación interna."
      panelClassName="max-w-[520px]"
      intro={
        <>
          <p className={AUTH_FORM_INTRO_EYEBROW_CLASS}>Seguridad de acceso</p>
          <h2 className="mb-2 text-2xl font-bold wrap-break-word text-iwana-primary sm:text-3xl dark:text-white">
            Coordina el restablecimiento con un administrador
          </h2>
          <p className="text-base text-iwana-neutral-800 dark:text-iwana-neutral-300">
            Esta consola no ofrece recuperación autoservicio. Si perdiste tu contraseña o no puedes
            completar el ingreso, solicita apoyo por el canal interno autorizado para que un
            administrador de plataforma o soporte valide tu identidad y gestione el
            restablecimiento.
          </p>
        </>
      }
      form={
        <div className="space-y-4">
          <Card variant="soft" density="compact">
            <CardContent>
              <CardTitle as="h3">Qué debes hacer ahora</CardTitle>
              <ul className="mt-3 space-y-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                <li>Usa el canal interno autorizado para reportar el bloqueo.</li>
                <li>
                  Comparte tu correo corporativo y explica si olvidaste la contraseña o si el
                  ingreso falló.
                </li>
                <li>
                  Espera la confirmación del equipo responsable antes de intentar ingresar de nuevo.
                </li>
              </ul>
            </CardContent>
          </Card>
          <Alert variant="warning">
            <p>
              Mantenemos este proceso administrado para proteger cuentas con alcance operativo y
              trazabilidad centralizada.
            </p>
          </Alert>

          <div className="mt-8 flex gap-3">
            <Button
              asChild
              variant="lime"
              className={`${AUTH_FORM_PRIMARY_BUTTON_CLASS} w-auto mt-0`}
            >
              <Link href="/auth/login">Volver al inicio de sesión</Link>
            </Button>
            <Button asChild variant="secondary" className={AUTH_FORM_SECONDARY_BUTTON_CLASS}>
              <Link href="/">Ir al inicio</Link>
            </Button>
          </div>
        </div>
      }
    />
  );
}
