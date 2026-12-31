import { Alert, AlertDescription, AlertTitle, Button } from '@iwana/ui';
import type { MobileUnitDetail } from '@iwana/shared';
import { formatDateOnlyEsCo } from '@/lib/format-date';
import { handoverProgress, isReturnOverdue, joinNames } from './mobile-unit-utils';

/** Lo que está sin terminar; la API solo lo envía a quien gestiona unidades. */
export function MobileUnitNotices({
  unit,
  onShowHandover,
}: {
  unit: MobileUnitDetail;
  onShowHandover?: (() => void) | undefined;
}) {
  const handover = unit.handovers?.find(({ status }) => status === 'OPEN');
  const confirmations = [
    ...(unit.deliveries ?? []).flatMap((delivery) => delivery.confirmations),
    ...(unit.handovers ?? [])
      .filter(({ status }) => status === 'CLOSED')
      .flatMap((closed) => closed.confirmations),
  ];
  const namesWith = (status: 'PENDING' | 'ON_RETURN') => [
    ...new Set(confirmations.filter((c) => c.status === status).map((c) => c.displayName)),
  ];
  const pending = namesWith('PENDING');
  const onReturn = namesWith('ON_RETURN');
  const overdue = [
    ...(unit.team?.members ?? []).flatMap(({ displayName, away }) =>
      away ? [{ displayName, expectedReturnOn: away.expectedReturnOn }] : [],
    ),
    ...(unit.team?.supporters ?? []),
  ].filter(({ expectedReturnOn }) => isReturnOverdue(expectedReturnOn));

  return (
    <>
      {handover ? (
        <Alert
          variant="info"
          {...(onShowHandover
            ? {
                action: (
                  <Button type="button" variant="secondary" size="sm" onClick={onShowHandover}>
                    Ver relevo
                  </Button>
                ),
              }
            : {})}
        >
          <AlertTitle>Hay un relevo en curso</AlertTitle>
          <AlertDescription>
            {handoverProgress(handover)}. Quien sale responde hasta que se cierre.
          </AlertDescription>
        </Alert>
      ) : null}
      {pending.length > 0 ? (
        <Alert variant="warning">
          <AlertTitle>
            {pending.length === 1 ? 'Falta que confirme' : 'Faltan por confirmar'}{' '}
            {joinNames(pending)}
          </AlertTitle>
          <AlertDescription>
            El material ya salió a la unidad y se puede usar mientras tanto.
          </AlertDescription>
        </Alert>
      ) : null}
      {onReturn.length > 0 ? (
        <Alert variant="info">
          <AlertTitle>
            {joinNames(onReturn)} {onReturn.length === 1 ? 'confirma' : 'confirman'} al volver
          </AlertTitle>
          <AlertDescription>La confirmación sigue faltando.</AlertDescription>
        </Alert>
      ) : null}
      {overdue.map((person) => (
        <Alert key={person.displayName} variant="warning">
          <AlertTitle>Regreso vencido: {person.displayName}</AlertTitle>
          <AlertDescription>
            Debía volver el {formatDateOnlyEsCo(person.expectedReturnOn)}. Sigue abierto hasta que
            lo cierres o cambies la fecha.
          </AlertDescription>
        </Alert>
      ))}
    </>
  );
}
