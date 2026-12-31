import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  ProgressMeter,
} from '@iwana/ui';
import type { MyUnitConfirmation, MyUnitPlace } from '@iwana/shared';
import { entryText, formatUnitDay, joinNames, MUTED } from './mobile-unit-utils';

type Tone = 'success' | 'warning' | 'error' | 'neutral';

const STATUS_BADGE: Record<MyUnitConfirmation['status'], { label: string; tone: Tone }> = {
  PENDING: { label: 'Por confirmar', tone: 'warning' },
  ON_RETURN: { label: 'Al volver', tone: 'neutral' },
  DIFFERENCE: { label: 'Con diferencia', tone: 'error' },
  CONFIRMED: { label: 'Confirmada', tone: 'success' },
  CLOSED_WITHOUT: { label: 'Cerrada sin tu confirmación', tone: 'neutral' },
  LEFT_UNCONFIRMED: { label: 'Sin confirmar', tone: 'neutral' },
  VOIDED: { label: 'Ya no se te pide', tone: 'neutral' },
};

export const CONFIRM_LABEL: Record<MyUnitConfirmation['subject'], string> = {
  DELIVERY: 'Confirmar que la recibimos',
  HANDOVER: 'Confirmar la revisión',
  SUPPORT_START: 'Confirmar lo que hay',
  SUPPORT_END: 'Confirmar lo que hay',
};

export function confirmationTitle(confirmation: MyUnitConfirmation, userId: string): string {
  const { subject, unit, supporter, createdAt } = confirmation;
  const mine = supporter?.userId === userId;
  const name = supporter?.displayName ?? '';
  switch (subject) {
    case 'DELIVERY':
      return `Entrega del ${formatUnitDay(createdAt)}`;
    case 'HANDOVER':
      return `Relevo de ${unit.name}`;
    case 'SUPPORT_START':
      return mine ? `Empiezas a apoyar a ${unit.name}` : `${name} llega a apoyar`;
    case 'SUPPORT_END':
      return mine ? `Terminas el apoyo en ${unit.name}` : `Termina el apoyo de ${name}`;
  }
}

function explanation(
  confirmation: MyUnitConfirmation,
  userId: string,
  relation: MyUnitPlace['relation'] | undefined,
): string {
  const { subject, handover } = confirmation;
  if (subject === 'DELIVERY') return 'Puedes usar el material mientras confirmas.';
  if (subject === 'SUPPORT_START') {
    return 'Respondes por esto desde que confirmas hasta que se cierre el apoyo.';
  }
  if (subject === 'SUPPORT_END') return 'Respondes hasta que se cierre el apoyo.';
  if (handover?.leaving.some((person) => person.userId === userId)) {
    return 'Respondes por la unidad hasta que se cierre este relevo.';
  }
  if (handover?.entering.some((person) => person.userId === userId)) {
    return 'Al confirmar empiezas a responder por lo que aparece como presente.';
  }
  return relation === 'SUPPORT'
    ? 'Confirmas porque estás apoyando a esta unidad.'
    : 'Sigues en la unidad y respondes por lo que aparece como presente.';
}

interface Props {
  confirmation: MyUnitConfirmation;
  userId: string;
  relation: MyUnitPlace['relation'] | undefined;
  busy: boolean;
  onConfirm: () => void;
  onReport: () => void;
}

export function MyUnitConfirmationCard({
  confirmation,
  userId,
  relation,
  busy,
  onConfirm,
  onReport,
}: Props) {
  const { status, handover, lines, missing, confirmedCount, requestedCount } = confirmation;
  const badge = STATUS_BADGE[status];
  const open = status === 'PENDING' || status === 'DIFFERENCE' || status === 'ON_RETURN';
  const progress = `${confirmedCount} de ${requestedCount} confirmaron`;
  const titleId = `confirmation-${confirmation.id}`;
  const names = (people: { displayName: string }[]) =>
    joinNames(people.map((person) => person.displayName));

  return (
    <article aria-labelledby={titleId}>
      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id={titleId} className="text-base font-semibold text-iwana-primary dark:text-white">
              {confirmationTitle(confirmation, userId)}
            </h3>
            <Badge variant={badge.tone}>{badge.label}</Badge>
          </div>
          <p className={`text-sm ${MUTED}`}>
            {confirmation.unit.name} · {formatUnitDay(confirmation.createdAt)}
          </p>
          {handover ? (
            <ul className="text-base">
              {handover.leaving.length > 0 ? <li>Salen: {names(handover.leaving)}</li> : null}
              {handover.entering.length > 0 ? <li>Entran: {names(handover.entering)}</li> : null}
              <li>A cargo quedará {handover.nextLead.displayName}</li>
            </ul>
          ) : null}
          {open ? (
            <>
              {lines.length > 0 ? (
                <ul className="list-disc space-y-1 pl-5 text-base">
                  {lines.map((line) => (
                    <li key={`${line.itemId}|${line.serialNumber ?? ''}`}>{entryText(line)}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-base">La unidad no tiene nada en esta lista.</p>
              )}
              {missing.length > 0 ? (
                <Alert variant="warning" live="off">
                  <AlertDescription>Falta: {missing.map(entryText).join(' · ')}</AlertDescription>
                </Alert>
              ) : null}
            </>
          ) : (
            <p className="text-sm">{lines.map(entryText).join(' · ')}</p>
          )}
          {requestedCount > 0 ? (
            <>
              <ProgressMeter
                compact
                value={Math.round((confirmedCount / requestedCount) * 100)}
                ariaLabel={`Confirmaciones: ${progress}`}
              />
              <p className={`text-sm ${MUTED}`}>{progress}</p>
            </>
          ) : null}
          {status === 'DIFFERENCE' ? (
            <Alert variant="error" live="off">
              <AlertDescription>
                Reportaste: {confirmation.differenceNote} Compras y almacén la está revisando.
              </AlertDescription>
            </Alert>
          ) : null}
          {status === 'PENDING' && confirmation.resolutionNote ? (
            <Alert variant="info" live="off">
              <AlertDescription>
                Compras y almacén respondió: {confirmation.resolutionNote}. Confirma de nuevo.
              </AlertDescription>
            </Alert>
          ) : null}
          {status === 'ON_RETURN' ? (
            <p className="text-base">Estás fuera temporalmente. La confirmarás cuando vuelvas.</p>
          ) : null}
          {status === 'PENDING' ? (
            <div className="space-y-2">
              <p className="text-sm">{explanation(confirmation, userId, relation)}</p>
              <Button
                type="button"
                size="lg"
                className="min-h-12 w-full"
                loading={busy}
                aria-describedby={titleId}
                onClick={onConfirm}
              >
                {CONFIRM_LABEL[confirmation.subject]}
              </Button>
              <Button
                type="button"
                size="lg"
                variant="secondary"
                className="min-h-12 w-full"
                disabled={busy}
                aria-describedby={titleId}
                onClick={onReport}
              >
                Reportar una diferencia
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </article>
  );
}
