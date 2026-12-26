import { Info } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@iwana/ui';

/** CA-8 y CA-13: se puede ver y no cambiar. Cada pantalla decide cuándo pintarlo. */
export function SettingsReadOnlyNotice() {
  return (
    <Alert variant="neutral" icon={<Info />}>
      <AlertTitle>Solo puedes consultar esta configuración</AlertTitle>
      <AlertDescription>
        Tu cuenta no incluye el acceso para cambiarla. Pídelo a una persona administradora.
      </AlertDescription>
    </Alert>
  );
}
