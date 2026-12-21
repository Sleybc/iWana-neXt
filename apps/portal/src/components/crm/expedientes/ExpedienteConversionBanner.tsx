import Link from 'next/link';
import { Alert, AlertDescription, AlertTitle, Button } from '@iwana/ui';
import {
  type ExpedienteConversionFailure,
  type ExpedienteStatus,
  type ExpedienteSubscriberSummary,
} from '@/lib/api-client';
import {
  FISCAL_MISSING_FIELD_LABELS,
  FISCAL_MISSING_FIELD_TABS,
  filterFiscalMissingFields,
} from '@/components/crm/subscribers/subscriber-fiscal';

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
      return 'No se creó el suscriptor: revisa el estrato en Dirección. Indica un estrato de 1 a 6 o, si el cliente no es residencial, elige 0.';
    case 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE':
      return failure.missing?.length
        ? 'El suscriptor no se activó porque faltan datos fiscales. Se completan en la ficha del suscriptor, no en la Gestión de la oportunidad. Después reintenta la conversión.'
        : 'El suscriptor no se activó por datos fiscales incompletos. Revisa los datos fiscales en la ficha del suscriptor, no en la Gestión de la oportunidad, y reintenta la conversión.';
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
    const isFiscalFailure = conversionFailure.errorCode === 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE';
    const fiscalMissing = isFiscalFailure
      ? filterFiscalMissingFields(conversionFailure.missing)
      : [];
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
        {fiscalMissing.length > 0 ? (
          <AlertDescription>
            Datos que faltan:
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {fiscalMissing.map((field) => {
                const { tab, label } = FISCAL_MISSING_FIELD_TABS[field];
                const text = `${FISCAL_MISSING_FIELD_LABELS[field]} — ficha del suscriptor, pestaña ${label}`;
                return (
                  <li key={field}>
                    {subscriberSummary ? (
                      <Link
                        href={`/dashboard/crm/subscribers/${subscriberSummary.id}?tab=${tab}`}
                        className="underline underline-offset-2"
                      >
                        {text}
                      </Link>
                    ) : (
                      text
                    )}
                  </li>
                );
              })}
            </ul>
          </AlertDescription>
        ) : isFiscalFailure && subscriberSummary ? (
          <AlertDescription>
            <Link
              href={`/dashboard/crm/subscribers/${subscriberSummary.id}?tab=tributario`}
              className="underline underline-offset-2"
            >
              Completar datos fiscales en la ficha del suscriptor
            </Link>
          </AlertDescription>
        ) : null}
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
