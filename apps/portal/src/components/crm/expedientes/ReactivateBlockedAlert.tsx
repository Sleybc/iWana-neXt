import Link from 'next/link';
import { Alert, AlertDescription, AlertTitle, Button } from '@iwana/ui';
import type { SubscriberFiscalMissingField } from '@iwana/shared';
import { ApiError } from '@/lib/api-client';
import { readFiscalDataIncompleteError } from '@/components/crm/subscribers/subscriber-fiscal';
import {
  buildSubscriberPendingRows,
  REQUEST_COMPLETION_LINE,
  SubscriberPendingList,
} from './SubscriberPendingList';

export type ReactivateBlocked =
  | { kind: 'forbidden' }
  | { kind: 'contact' }
  | { kind: 'fiscal'; missing: SubscriberFiscalMissingField[] };

/** Motivos por los que reactivar una oportunidad que estaba como «Cliente activo» se rechaza (spec MOD05 §5-bis). */
export function classifyReactivateError(error: unknown): ReactivateBlocked | null {
  if (error instanceof ApiError) {
    if (error.status === 403 && error.code === 'EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN') {
      return { kind: 'forbidden' };
    }
    if (error.status === 422 && error.code === 'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED') {
      return { kind: 'contact' };
    }
  }
  const missing = readFiscalDataIncompleteError(error);
  return missing ? { kind: 'fiscal', missing } : null;
}

const RETURNS_TO_ACTIVE =
  'Esta oportunidad estaba como cliente activo; reactivarla la devuelve a ese estado.';

export function ReactivateBlockedAlert({
  blocked,
  subscriberId,
}: {
  blocked: ReactivateBlocked;
  /** `null` sin acceso a Suscriptores: los pendientes van como texto, sin enlaces. */
  subscriberId: string | null;
}) {
  if (blocked.kind === 'forbidden') {
    return (
      <Alert variant="error" className="mt-4">
        <AlertTitle as="p">No se puede reactivar esta oportunidad</AlertTitle>
        <AlertDescription>
          {RETURNS_TO_ACTIVE} Para hacerlo necesitas el permiso «Cerrar oportunidades como cliente
          activo». Pídelo a quien administra los permisos.
        </AlertDescription>
      </Alert>
    );
  }

  const rows =
    blocked.kind === 'fiscal' ? buildSubscriberPendingRows({ fiscalMissing: blocked.missing }) : [];
  const tab = blocked.kind === 'fiscal' ? 'tributario' : 'datos';

  return (
    <Alert
      variant="error"
      className="mt-4"
      action={
        subscriberId && rows.length === 0 ? (
          <Button asChild size="sm" variant="secondary">
            <Link href={`/dashboard/crm/subscribers/${subscriberId}?tab=${tab}`}>
              Abrir ficha del suscriptor
            </Link>
          </Button>
        ) : undefined
      }
    >
      <AlertTitle as="p">
        {blocked.kind === 'fiscal'
          ? 'Faltan datos fiscales del suscriptor'
          : 'Falta un medio de contacto'}
      </AlertTitle>
      <AlertDescription>
        {RETURNS_TO_ACTIVE}{' '}
        {blocked.kind === 'fiscal'
          ? 'No se puede reactivar hasta completar estos datos:'
          : 'El suscriptor no tiene teléfono ni correo registrados. Agrégalo en su ficha y vuelve a intentarlo.'}
      </AlertDescription>
      {rows.length > 0 ? <SubscriberPendingList rows={rows} subscriberId={subscriberId} /> : null}
      {!subscriberId ? <AlertDescription>{REQUEST_COMPLETION_LINE}</AlertDescription> : null}
    </Alert>
  );
}
