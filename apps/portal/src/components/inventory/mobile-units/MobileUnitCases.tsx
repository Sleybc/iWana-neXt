import { Alert, AlertDescription, AlertTitle, Badge, Button, Panel } from '@iwana/ui';
import type {
  MobileUnitAbsenceRecord,
  MobileUnitConfirmationRecord,
  MobileUnitDetail,
} from '@iwana/shared';
import type { UnitAction } from './MobileUnitActionDialog';
import {
  CONFIRMATION_TEXT,
  formatUnitDay,
  isOpenAbsence,
  isWaiting,
  LIST,
  MUTED,
} from './mobile-unit-utils';

type OnAction = (action: UnitAction) => void;

function Difference({
  confirmation,
  onAction,
}: {
  confirmation: MobileUnitConfirmationRecord;
  onAction: OnAction;
}) {
  return (
    <Alert
      variant="error"
      action={
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() =>
            onAction({
              type: 'resolve',
              confirmationId: confirmation.confirmationId,
              name: confirmation.displayName,
            })
          }
        >
          Resolver diferencia
        </Button>
      }
    >
      <AlertTitle>{confirmation.displayName} reportó</AlertTitle>
      <AlertDescription>{confirmation.differenceNote}</AlertDescription>
    </Alert>
  );
}

function SupportCase({
  absence,
  onAction,
}: {
  absence: MobileUnitAbsenceRecord;
  onAction: OnAction;
}) {
  const phase = absence.endRequestedAt ? 'SUPPORT_END' : 'SUPPORT_START';
  const asked = absence.confirmations.filter(
    ({ subject, status }) => subject === phase && status !== 'VOIDED',
  );
  const person = absence.person.displayName;
  const missing = asked.filter(({ status }) => status === 'PENDING' || status === 'DIFFERENCE');
  const supporterConfirmed = absence.confirmations.some(
    ({ userId, status }) => userId === absence.person.userId && status === 'CONFIRMED',
  );

  return (
    <Panel
      title={`${absence.endRequestedAt ? 'Cierre' : 'Inicio'} del apoyo de ${person} en ${absence.host?.name ?? ''}`}
      headingLevel={3}
      description="Confirman la lista de lo que hay quien apoya y quien es responsable de la unidad."
      actions={<Badge variant="warning">Apoyo por confirmar</Badge>}
    >
      <ul className={LIST}>
        {asked.map((confirmation) => (
          <li
            key={confirmation.confirmationId}
            className="flex flex-wrap justify-between gap-2 py-2"
          >
            <span className="text-sm">
              <span className="font-medium">{confirmation.displayName}</span>{' '}
              <span className={MUTED}>
                · {confirmation.userId === absence.person.userId ? 'Quien apoya' : 'Responsable'}
              </span>
            </span>
            <span className={`text-sm ${MUTED}`}>{CONFIRMATION_TEXT[confirmation.status]}</span>
          </li>
        ))}
      </ul>
      {asked
        .filter(({ status }) => status === 'DIFFERENCE')
        .map((confirmation) => (
          <Difference
            key={confirmation.confirmationId}
            confirmation={confirmation}
            onAction={onAction}
          />
        ))}
      <p className={`my-3 text-xs ${MUTED}`}>
        Si falta alguien, puedes cerrar el apoyo con un motivo. Si se registró por error, anúlalo.
      </p>
      <div className="flex flex-wrap gap-2">
        {missing.length > 0 ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() =>
              onAction({
                type: 'close-support',
                absence,
                names: missing.map(({ displayName }) => displayName),
              })
            }
          >
            Cerrar apoyo con motivo
          </Button>
        ) : null}
        {supporterConfirmed ? null : (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onAction({ type: 'void', absence })}
          >
            Anular apoyo
          </Button>
        )}
      </div>
    </Panel>
  );
}

/** Apoyos por confirmar y relevos ya cerrados a los que todavía les falta alguien. */
export function MobileUnitCases({
  unit,
  onAction,
}: {
  unit: MobileUnitDetail;
  onAction: OnAction;
}) {
  const supports = (unit.absences ?? []).filter(
    (absence) =>
      absence.kind === 'SUPPORT' && isOpenAbsence(absence) && absence.confirmations.some(isWaiting),
  );
  const reviews = (unit.handovers ?? [])
    .filter(({ status }) => status === 'CLOSED')
    .flatMap((handover) =>
      handover.confirmations.filter(isWaiting).map((confirmation) => ({ handover, confirmation })),
    );

  return (
    <>
      {supports.map((absence) => (
        <SupportCase key={absence.id} absence={absence} onAction={onAction} />
      ))}
      {reviews.map(({ handover, confirmation }) => (
        <Panel
          key={confirmation.confirmationId}
          title={`Relevo del ${formatUnitDay(handover.openedAt)}: falta ${confirmation.displayName}`}
          headingLevel={3}
          description={
            confirmation.status === 'ON_RETURN'
              ? 'El relevo ya quedó cerrado. Confirmará lo que quedó cuando vuelva.'
              : 'Falta que confirme lo que quedó en la unidad.'
          }
        >
          {confirmation.status === 'DIFFERENCE' ? (
            <Difference confirmation={confirmation} onAction={onAction} />
          ) : null}
          {confirmation.status === 'PENDING' ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() =>
                onAction({
                  type: 'close-without',
                  confirmationId: confirmation.confirmationId,
                  name: confirmation.displayName,
                })
              }
            >
              Cerrar sin su confirmación
            </Button>
          ) : null}
        </Panel>
      ))}
    </>
  );
}
