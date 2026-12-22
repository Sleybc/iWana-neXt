import { Alert, AlertDescription, AlertTitle } from '@iwana/ui';

/** Descartar se rechaza mientras haya una visita de instalación vigente (spec MOD05 R6). */
export function DiscardBlockedAlert() {
  return (
    <Alert variant="error">
      <AlertTitle as="p">No se puede descartar la oportunidad</AlertTitle>
      <AlertDescription>
        Tiene una visita de instalación vigente. Cancélala primero en Programación; si la orden de
        trabajo aún no tiene cita, anúlala en Operaciones.
      </AlertDescription>
    </Alert>
  );
}
