import Link from 'next/link';
import { Alert, AlertDescription, AlertTitle, Button } from '@iwana/ui';
import {
  type ExpedienteConversionFailure,
  type ExpedienteStatus,
  type ExpedienteSubscriberSummary,
} from '@/lib/api-client';

const CONVERTED_STATUSES: ExpedienteStatus[] = ['INSTALACION_AGENDADA', 'CLIENTE_ACTIVO'];

export function getExpedienteConversionFailureMessage(
  failure: ExpedienteConversionFailure,
): string {
  switch (failure.errorCode) {
    case 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED':
      return 'No se creó el suscriptor: falta la autorización de tratamiento de datos. Regístrala en Consentimientos y vuelve a intentarlo.';
    case 'PRIVACY_LEGAL_TEXT_NOT_PUBLISHED':
      return 'No se creó el suscriptor: la empresa no tiene publicado el texto de autorización. Pide a quien administra la privacidad que lo publique.';
    case 'SUBSCRIBER_STRATUM_INVALID':
      return 'No se creó el suscriptor: revisa el estrato en Dirección. Indica un estrato de 1 a 6 o, si el cliente no es residencial, elige Comercial.';
    case 'SUBSCRIBER_CONTACT_REQUIRED':
      if (failure.eventName === 'crm.expediente.activated') {
        return 'El suscriptor no se activó: registra al menos un teléfono o un correo.';
      }
      return 'No se pudo completar la conversión. Vuelve a intentarlo; si el problema continúa, contacta a soporte.';
    default:
      return 'No se pudo completar la conversión. Vuelve a intentarlo; si el problema continúa, contacta a soporte.';
  }
}

export function ExpedienteConversionBanner({
  status,
  subscriberSummary,
  conversionFailure = null,
  canRetryConversion = false,
  isRetrying = false,
  retryError = null,
  onRetryConversion,
}: {
  status: ExpedienteStatus;
  subscriberSummary?: ExpedienteSubscriberSummary | null;
  conversionFailure?: ExpedienteConversionFailure | null;
  canRetryConversion?: boolean;
  isRetrying?: boolean;
  retryError?: string | null;
  onRetryConversion?: () => void;
}) {
  if (conversionFailure) {
    const canShowRetry = canRetryConversion && Boolean(onRetryConversion);

    return (
      <Alert
        variant="error"
        action={
          canShowRetry ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={isRetrying}
              disabled={isRetrying}
              onClick={onRetryConversion}
            >
              Reintentar conversión
            </Button>
          ) : undefined
        }
      >
        <AlertTitle>Hay una conversión pendiente</AlertTitle>
        <AlertDescription>
          {getExpedienteConversionFailureMessage(conversionFailure)}
        </AlertDescription>
        {!canShowRetry ? (
          <AlertDescription>Pide a un administrador que reintente la conversión.</AlertDescription>
        ) : null}
        {retryError ? <AlertDescription role="status">{retryError}</AlertDescription> : null}
      </Alert>
    );
  }

  if (!CONVERTED_STATUSES.includes(status)) {
    return null;
  }

  return (
    <Alert
      variant="primary"
      live="off"
      action={
        subscriberSummary ? (
          <Button asChild size="sm" variant="secondary">
            <Link href={`/dashboard/crm/subscribers/${subscriberSummary.id}`}>
              Ir al suscriptor
            </Link>
          </Button>
        ) : undefined
      }
    >
      <AlertTitle>Esta oportunidad ya fue convertida a suscriptor.</AlertTitle>
      <AlertDescription>La operación posterior se gestiona desde Suscriptores.</AlertDescription>
    </Alert>
  );
}
