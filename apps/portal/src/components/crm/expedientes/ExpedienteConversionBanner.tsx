import Link from 'next/link';
import { Alert, AlertDescription, AlertTitle, Button } from '@iwana/ui';
import {
  type ExpedienteConversionFailure,
  type ExpedienteStatus,
  type ExpedienteSubscriberSummary,
} from '@/lib/api-client';
import { INSTALLATION_STATUSES } from './expediente-ui';
import {
  buildSubscriberPendingRows,
  REQUEST_COMPLETION_LINE,
  SubscriberPendingList,
} from './SubscriberPendingList';

// Con una API anterior no llega `causeInSubscriber`: los dos códigos de datos del suscriptor lo implican.
const SUBSCRIBER_CAUSE_CODES = ['SUBSCRIBER_FISCAL_DATA_INCOMPLETE', 'SUBSCRIBER_CONTACT_REQUIRED'];
const REQUEST_REVIEW_LINE = 'Pide a quien administra suscriptores que lo revise.';

export function getExpedienteConversionFailureMessage(
  failure: ExpedienteConversionFailure,
): string {
  switch (failure.errorCode) {
    case 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED':
      return 'No se creó el suscriptor: falta la autorización de tratamiento de datos. Regístrala en Autorizaciones o, si el titular la retiró, en Cumplimiento, en la ficha de su suscriptor, y vuelve a intentarlo.';
    case 'PRIVACY_DATA_BLOCKED':
      return 'No se creó el suscriptor: los datos del titular o de su representante legal están bloqueados. Pide a quien administra la privacidad que lo revise.';
    case 'PRIVACY_TITULAR_ANONYMIZED':
      return 'No se creó el suscriptor: los datos de este titular fueron anonimizados.';
    case 'PRIVACY_LEGAL_TEXT_NOT_PUBLISHED':
      return 'No se creó el suscriptor: la empresa no tiene publicado el texto de autorización. Pide a quien administra la privacidad que lo publique.';
    case 'SUBSCRIBER_STRATUM_INVALID':
      return 'No se creó el suscriptor: revisa el estrato en Dirección. Indica un estrato de 1 a 6 o, si el cliente no es residencial, elige 0.';
    default:
      return 'No se pudo completar la conversión. Vuelve a intentarlo; si el problema continúa, contacta a soporte.';
  }
}

function isCauseInSubscriber(failure: ExpedienteConversionFailure): boolean {
  return failure.causeInSubscriber ?? SUBSCRIBER_CAUSE_CODES.includes(failure.errorCode);
}

/**
 * Avisos de la conversión (spec MOD05 ficha §1): fallo propio (E7, el único que reintenta junto con
 * E8), activación pendiente sin datos que faltan (E8) y oportunidad cerrada con el suscriptor sin
 * activar (E4). Los demás pendientes del suscriptor viven en «Pendientes» y «Siguiente paso».
 */
export function ExpedienteConversionBanner({
  status,
  subscriberSummary,
  conversionFailure = null,
  canRetryConversion = false,
  isRetrying = false,
  retryError = null,
  onRetryConversion,
  canOpenSubscriber = true,
}: {
  status: ExpedienteStatus;
  subscriberSummary?: ExpedienteSubscriberSummary | null;
  conversionFailure?: ExpedienteConversionFailure | null;
  canRetryConversion?: boolean;
  isRetrying?: boolean;
  retryError?: string | null;
  onRetryConversion?: () => void;
  /** Sin `crm.subscribers.read` el aviso lista los pendientes como texto, sin enlaces. */
  canOpenSubscriber?: boolean;
}) {
  const canShowRetry = canRetryConversion && Boolean(onRetryConversion);
  const retryButton = canShowRetry ? (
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
  ) : undefined;
  const retryNotes = (
    <>
      {!canShowRetry ? (
        <AlertDescription>Pide a un administrador que reintente la conversión.</AlertDescription>
      ) : null}
      {retryError ? <AlertDescription role="status">{retryError}</AlertDescription> : null}
    </>
  );

  // Sin resumen del suscriptor no hay ficha a la que mandar: el fallo se trata como propio.
  if (conversionFailure && (!isCauseInSubscriber(conversionFailure) || !subscriberSummary)) {
    return (
      <Alert variant="error" action={retryButton}>
        <AlertTitle>Hay una conversión pendiente</AlertTitle>
        <AlertDescription>
          {getExpedienteConversionFailureMessage(conversionFailure)}
        </AlertDescription>
        {retryNotes}
      </Alert>
    );
  }

  const subscriberId = subscriberSummary && canOpenSubscriber ? subscriberSummary.id : null;
  const goToSubscriber = subscriberId ? (
    <Button asChild size="sm" variant="secondary">
      <Link href={`/dashboard/crm/subscribers/${subscriberId}`}>Ir al suscriptor</Link>
    </Button>
  ) : undefined;

  if (subscriberSummary?.status !== 'PROSPECT') {
    return null;
  }
  const closed = status === 'CLIENTE_ACTIVO';
  if (!closed && !INSTALLATION_STATUSES.includes(status)) {
    return null;
  }
  const requirements = subscriberSummary.activationRequirements;
  const rows = buildSubscriberPendingRows(requirements);

  // Con la causa en el suscriptor y nada por completar, solo queda reintentar la activación.
  if (conversionFailure && requirements && rows.length === 0) {
    return (
      <Alert variant="primary" live="off" role="status" action={retryButton ?? goToSubscriber}>
        <AlertTitle as="p">El suscriptor aún no está activo</AlertTitle>
        <AlertDescription>
          Ya no le falta ningún dato, pero la activación no se completó. Vuelve a intentarlo.
        </AlertDescription>
        {retryNotes}
      </Alert>
    );
  }

  if (!closed) {
    return null;
  }

  return (
    <Alert variant="warning" live="off" role="status" action={goToSubscriber}>
      <AlertTitle as="p">
        La oportunidad está cerrada, pero el suscriptor sigue sin activar
      </AlertTitle>
      <AlertDescription>
        {rows.length > 0
          ? 'Completa estos datos en su ficha y se activará solo:'
          : canOpenSubscriber
            ? 'Abre la ficha del suscriptor para revisarlo.'
            : REQUEST_REVIEW_LINE}
      </AlertDescription>
      {rows.length > 0 ? <SubscriberPendingList rows={rows} subscriberId={subscriberId} /> : null}
      {rows.length > 0 && !canOpenSubscriber ? (
        <AlertDescription>{REQUEST_COMPLETION_LINE}</AlertDescription>
      ) : null}
    </Alert>
  );
}
