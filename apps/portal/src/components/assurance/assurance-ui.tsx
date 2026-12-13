import { AlertTriangle, ShieldAlert } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@iwana/ui';
import { PageHeader } from '@/components/layout/PageHeader';

/**
 * Sesión no resuelta o sin acceso a la mesa de ayuda. Igual en la bandeja y en la página del
 * ticket (spec MOD10 §3 K: misma carga y permisos).
 */
export function AssuranceAccessState({ reason }: { reason: 'session' | 'role' }) {
  if (reason === 'session') {
    return (
      <div className="space-y-6">
        <PageHeader title="Mesa de ayuda" subtitle="Error al cargar el módulo" />
        <Alert variant="error" icon={<AlertTriangle />} live="polite">
          <AlertTitle>Módulo temporalmente no disponible</AlertTitle>
          <AlertDescription>
            No fue posible resolver la sesión del portal para cargar la mesa de ayuda. Inicia sesión
            nuevamente para recuperar el acceso.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Mesa de ayuda" subtitle="Acceso restringido" />
      <Alert variant="warning" icon={<ShieldAlert />}>
        <AlertTitle>No tienes acceso a esta vista</AlertTitle>
        <AlertDescription>
          Para usar la mesa de ayuda necesitas un perfil de acceso con tickets. Solicítalo a una
          persona administradora.
        </AlertDescription>
      </Alert>
    </div>
  );
}
