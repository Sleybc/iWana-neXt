import { Panel } from '@iwana/ui';
import type {
  MobileUnitAbsenceRecord,
  MobileUnitConfirmationRecord,
  MobileUnitDetail,
  MobileUnitHandoverRecord,
} from '@iwana/shared';
import { formatDateOnlyEsCo } from '@/lib/format-date';
import {
  formatUnitDay,
  isOpenAbsence,
  joinNames,
  LIST,
  MUTED,
  ROLE_LABELS,
} from './mobile-unit-utils';

function ClosedWithout({ confirmations }: { confirmations: MobileUnitConfirmationRecord[] }) {
  return (
    <>
      {confirmations
        .filter(({ status }) => status === 'CLOSED_WITHOUT')
        .map((confirmation) => (
          <span key={confirmation.confirmationId} className="block text-xs">
            Cerrado sin la confirmación de {confirmation.displayName}.
            {confirmation.closeNote ? ` Motivo: ${confirmation.closeNote}` : ''}
          </span>
        ))}
    </>
  );
}

function absenceText(unitId: string, absence: MobileUnitAbsenceRecord): string {
  const range = `${formatUnitDay(absence.startedAt)} al ${formatUnitDay(absence.endedAt ?? absence.voidedAt!)}`;
  if (absence.voidedAt) {
    return `Apoyo anulado en ${absence.host?.name} · motivo: ${absence.voidReason} · anulado el ${formatUnitDay(absence.voidedAt)}`;
  }
  if (absence.kind === 'AWAY') return `Fuera temporalmente · ${range}`;
  if (absence.host?.id === unitId) {
    return `Apoyo${absence.home ? ` · de ${absence.home.name}` : ''} · ${range}`;
  }
  return `Fuera temporalmente · apoyó a ${absence.host?.name} · ${range}`;
}

function handoverText(handover: MobileUnitHandoverRecord): string {
  if (handover.status === 'CANCELLED') {
    return `Descartado el ${formatUnitDay(handover.cancelledAt!)} · motivo: ${handover.cancelReason}`;
  }
  return [
    handover.leaving.length > 0
      ? `Salieron: ${joinNames(handover.leaving.map(({ displayName }) => displayName))}`
      : null,
    handover.entering.length > 0
      ? `Entraron: ${joinNames(handover.entering.map(({ displayName }) => displayName))}`
      : null,
    `A cargo: ${handover.nextLead.displayName}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function MobileUnitHistory({ unit }: { unit: MobileUnitDetail }) {
  const handovers = (unit.handovers ?? []).filter(({ status }) => status !== 'OPEN');
  const absences = (unit.absences ?? []).filter((absence) => !isOpenAbsence(absence));

  return (
    <Panel title="Historial de integrantes" headingLevel={3}>
      <ul className={LIST}>
        {(unit.history ?? []).map((entry) => (
          <li key={`${entry.userId}|${entry.role}|${entry.startedAt}`} className="py-2">
            <span className="block text-sm font-medium">{entry.displayName}</span>
            <span className={`block text-xs ${MUTED}`}>
              {ROLE_LABELS[entry.role]} · {formatUnitDay(entry.startedAt)}{' '}
              {entry.endedAt ? `al ${formatUnitDay(entry.endedAt)}` : 'hasta hoy'}
            </span>
          </li>
        ))}
        {absences.map((absence) => (
          <li key={absence.id} className="py-2">
            <span className="block text-sm font-medium">{absence.person.displayName}</span>
            <span className={`block text-xs ${MUTED}`}>
              {absenceText(unit.id, absence)}
              {absence.endReason
                ? ` · regreso previsto ${formatDateOnlyEsCo(absence.expectedReturnOn)}`
                : ''}
              <ClosedWithout confirmations={absence.confirmations} />
            </span>
          </li>
        ))}
        {handovers.map((handover) => (
          <li key={handover.id} className="py-2">
            <span className="block text-sm font-medium">
              Relevo del {formatUnitDay(handover.openedAt)}
            </span>
            <span className={`block text-xs ${MUTED}`}>
              {handoverText(handover)}
              <ClosedWithout confirmations={handover.confirmations} />
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
