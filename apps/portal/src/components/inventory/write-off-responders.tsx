import type { WriteOffResponder, WriteOffResponders } from '@iwana/shared';
import type { InventoryWriteOffRecord } from '@/lib/api-client';
import { formatDateOnlyEsCo } from '@/lib/format-date';

const ROLE_TEXT = { LEAD: 'responsable', ASSISTANT: 'auxiliar', SUPPORT: 'apoyo' } as const;

export function responderText(person: WriteOffResponder): string {
  const notes = [
    ROLE_TEXT[person.role],
    person.supportConfirmed === false ? 'sin confirmar' : null,
    person.voided ? 'apoyo anulado' : null,
    person.away ? 'fuera temporalmente' : null,
    person.startedThatDay ? 'empezó ese día' : null,
    person.endedThatDay ? 'salió ese día' : null,
  ].filter(Boolean);
  return `${person.displayName} (${notes.join(', ')})`;
}

const SIDE_TEXT = { BEFORE: 'Antes del relevo', AFTER: 'Después del relevo' } as const;

const LINE =
  'mt-1 block whitespace-normal break-words text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400';

/** Cuándo ocurrió la pérdida; la hora llega `HH:mm:ss`. */
export function WriteOffIncidentLine({
  writeOff: { occurredOn, occurredTime },
}: {
  writeOff: InventoryWriteOffRecord;
}) {
  if (!occurredOn) return null;
  const time = occurredTime ? `, ${occurredTime.slice(0, 5)}` : '';
  return <span className={LINE}>{`Hecho: ${formatDateOnlyEsCo(occurredOn)}${time}`}</span>;
}

/** La API solo envía `responders` a quien puede verlo; sin la clave no se dice nada. */
export function WriteOffRespondersLine({
  responders,
}: {
  responders: WriteOffResponders | null | undefined;
}) {
  if (!responders) return null;
  return (
    <span className={LINE}>
      {responders.side ? (
        <span className="block">
          {`Quedó elegido: ${SIDE_TEXT[responders.side].toLowerCase()}.`}
          {responders.chosenBy ? ` Lo eligió ${responders.chosenBy.displayName}.` : ''}
        </span>
      ) : null}
      {responders.teams.map((team, index) => (
        <span key={team.side ?? index} className="block">
          Integrantes ese día{team.side ? ` · ${SIDE_TEXT[team.side].toLowerCase()}` : ''}:{' '}
          {team.people.map(responderText).join(', ') ||
            'sin registro de integrantes para esa fecha'}
        </span>
      ))}
    </span>
  );
}
