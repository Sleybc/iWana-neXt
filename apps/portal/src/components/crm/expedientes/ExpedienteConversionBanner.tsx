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

const CONVERTED_STATUSES: ExpedienteStatus[] = ['INSTALACION_AGENDADA', 'CLIENTE_ACTIVO'];
// Con una API anterior no llega `causeInSubscriber`: los dos códigos de datos del suscriptor lo implican.
const SUBSCRIBER_CAUSE_CODES = ['SUBSCRIBER_FISCAL_DATA_INCOMPLETE', 'SUBSCRIBER_CONTACT_REQUIRED'];
const REQUEST_REVIEW_LINE = 'Pide a quien administra suscriptores que lo revise.';

export function getExpedienteConversionFailureMessage(
  failure: ExpedienteConversionFailure,
): string {
  switch (failure.errorCode) {
    case 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED':
      return 'No se creó el suscriptor: falta la autorización de tratamiento de datos. Regístrala en Consentimientos y vuelve a intentarlo.';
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
 * Un solo aviso del suscriptor (spec MOD05 §5-bis): el fallo propio de la conversión es el único
 * que reintenta; lo que vive en el suscriptor se informa y lleva a su ficha, sin bloquear.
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

  if (subscriberSummary?.status === 'PROSPECT') {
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

    let intro: string;
    if (rows.length > 0) {
      intro = closed
        ? 'Completa estos datos en su ficha y se activará solo:'
        : 'Se activa solo cuando termina la instalación. Para que no se detenga, completa estos datos en su ficha:';
    } else if (closed) {
      intro = canOpenSubscriber
        ? 'Abre la ficha del suscriptor para revisarlo.'
        : REQUEST_REVIEW_LINE;
    } else if (!requirements) {
      // La API no informó los pendientes: no se afirma que no falte nada.
      intro = `${canOpenSubscriber ? 'Abre la ficha del suscriptor para revisarlo.' : REQUEST_REVIEW_LINE} Se activa solo cuando termina la instalación.`;
    } else {
      intro = 'No le falta ningún dato. Se activa solo cuando termina la instalación.';
    }

    return (
      <Alert
        variant={closed ? 'warning' : 'primary'}
        live="off"
        role="status"
        action={goToSubscriber}
      >
        <AlertTitle as="p">
          {closed
            ? 'La oportunidad está cerrada, pero el suscriptor sigue sin activar'
            : 'El suscriptor aún no está activo'}
        </AlertTitle>
        <AlertDescription>{intro}</AlertDescription>
        {rows.length > 0 ? <SubscriberPendingList rows={rows} subscriberId={subscriberId} /> : null}
        {rows.length > 0 && !canOpenSubscriber ? (
          <AlertDescription>{REQUEST_COMPLETION_LINE}</AlertDescription>
        ) : null}
      </Alert>
    );
  }

  if (!CONVERTED_STATUSES.includes(status)) {
    return null;
  }

  return (
    <Alert variant="primary" live="off" role="status" action={goToSubscriber}>
      <AlertTitle as="p">Esta oportunidad ya fue convertida a suscriptor.</AlertTitle>
      <AlertDescription>La operación posterior se gestiona desde Suscriptores.</AlertDescription>
    </Alert>
  );
}
