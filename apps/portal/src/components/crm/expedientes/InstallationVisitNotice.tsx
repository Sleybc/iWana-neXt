import { Alert, AlertDescription, AlertTitle } from '@iwana/ui';

/** La API devolvió la oportunidad a «Listo para instalación» por su visita (spec MOD05 §5-bis.5). */
export function InstallationVisitNotice({
  notice,
}: {
  notice: { reason: string; occurredAt: string };
}) {
  const occurred = new Date(notice.occurredAt);
  const date = Number.isNaN(occurred.getTime())
    ? null
    : occurred.toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <Alert variant="primary" live="off" role="status">
      <AlertTitle as="p">La instalación quedó pendiente</AlertTitle>
      <AlertDescription>
        {notice.reason}
        {date ? ` (${date})` : ''} Agenda de nuevo la instalación en Programación.
      </AlertDescription>
    </Alert>
  );
}
