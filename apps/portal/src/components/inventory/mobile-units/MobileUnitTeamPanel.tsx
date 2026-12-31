import { Avatar, Badge, Button, Panel } from '@iwana/ui';
import type { MobileUnitAbsenceRecord, MobileUnitDetail } from '@iwana/shared';
import { formatDateOnlyEsCo } from '@/lib/format-date';
import type { UnitAction } from './MobileUnitActionDialog';
import {
  formatUnitDay,
  isOpenAbsence,
  isReturnOverdue,
  isWaiting,
  LIST,
  MUTED,
  ROLE_LABELS,
} from './mobile-unit-utils';

export interface TeamActions {
  onAction: (action: UnitAction) => void;
  /** Pide las confirmaciones del cierre de un apoyo, o marca que volvió quien estaba fuera. */
  onEnd: (absence: MobileUnitAbsenceRecord) => void;
}

function PersonRow({
  name,
  detail,
  badge,
  children,
}: {
  name: string;
  detail: string;
  badge: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <li className="space-y-1 py-2">
      <div className="flex items-center gap-3">
        <Avatar size="sm" name={name} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{name}</span>
          <span className={`block text-xs ${MUTED}`}>{detail}</span>
        </span>
        {badge}
      </div>
      {children}
    </li>
  );
}

function AbsenceActions({
  absence,
  actions,
}: {
  absence: MobileUnitAbsenceRecord;
  actions: TeamActions;
}) {
  const support = absence.kind === 'SUPPORT';
  const waiting = support && absence.confirmations.some(isWaiting);
  const name = absence.person.displayName;

  return (
    <div className="space-y-1 pl-11">
      {waiting ? (
        <p className={`text-xs ${MUTED}`}>
          {absence.endRequestedAt
            ? 'Cierre pedido, falta confirmar.'
            : 'Falta confirmar el inicio del apoyo.'}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {!waiting && !absence.endRequestedAt ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label={support ? `Cerrar apoyo de ${name}` : `Marcar que volvió ${name}`}
            onClick={() => actions.onEnd(absence)}
          >
            {support ? 'Cerrar apoyo' : 'Marcar que volvió'}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-label={`Cambiar fecha de regreso de ${name}`}
          onClick={() => actions.onAction({ type: 'return-date', absence })}
        >
          Cambiar fecha
        </Button>
      </div>
    </div>
  );
}

function ReturnDates({ from, until, host }: { from: string; until: string; host?: string }) {
  return (
    <p className={`flex flex-wrap items-center gap-2 pl-11 text-xs ${MUTED}`}>
      {isReturnOverdue(until) ? <Badge variant="warning">Regreso vencido</Badge> : null}
      <span>
        {formatUnitDay(from)} a {formatDateOnlyEsCo(until)}
        {host ? ` · apoya a ${host}` : ''}
      </span>
    </p>
  );
}

/** Integrantes y quien apoya. Sin `actions` solo se leen. */
export function MobileUnitTeamPanel({
  unit,
  actions,
}: {
  unit: MobileUnitDetail;
  actions?: TeamActions | undefined;
}) {
  const team = unit.team!;
  const open = (unit.absences ?? []).filter(isOpenAbsence);
  const absenceOf = (userId: string) => open.find(({ person }) => person.userId === userId);
  const canBeAway = team.members.some((member) => member.role === 'ASSISTANT' && !member.away);

  return (
    <Panel title="Integrantes" headingLevel={3}>
      <ul className={LIST}>
        {team.members.map((member) => {
          const absence = absenceOf(member.userId);
          return (
            <PersonRow
              key={member.userId}
              name={member.displayName}
              detail={`Desde el ${formatUnitDay(member.startedAt)}${member.active ? '' : ' · usuario inactivo'}`}
              badge={
                <Badge variant={member.role === 'LEAD' ? 'info' : 'neutral'}>
                  {ROLE_LABELS[member.role]}
                </Badge>
              }
            >
              {member.away ? (
                <>
                  <p className="pl-11">
                    <Badge variant="neutral">Fuera temporalmente</Badge>
                  </p>
                  <ReturnDates
                    from={member.away.startedAt}
                    until={member.away.expectedReturnOn}
                    {...(member.away.host ? { host: member.away.host.name } : {})}
                  />
                </>
              ) : null}
              {absence && actions ? <AbsenceActions absence={absence} actions={actions} /> : null}
            </PersonRow>
          );
        })}
        {team.supporters.map((supporter) => {
          const absence = absenceOf(supporter.userId);
          return (
            <PersonRow
              key={supporter.userId}
              name={supporter.displayName}
              detail={supporter.home ? `De ${supporter.home.name}` : 'Técnico sin unidad'}
              badge={<Badge variant="lime">Apoyo</Badge>}
            >
              <p className={`pl-11 text-xs ${MUTED}`}>
                Desde el {formatUnitDay(supporter.startedAt)} · regreso previsto{' '}
                {formatDateOnlyEsCo(supporter.expectedReturnOn)}
                {isReturnOverdue(supporter.expectedReturnOn) ? ' · regreso vencido' : ''}
              </p>
              {absence && actions ? <AbsenceActions absence={absence} actions={actions} /> : null}
            </PersonRow>
          );
        })}
      </ul>
      <p className={`mt-3 text-xs ${MUTED}`}>
        Todos los integrantes responden por lo que recibe la unidad.
      </p>
      {actions && canBeAway ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => actions.onAction({ type: 'away' })}
        >
          Marcar a un auxiliar fuera
        </Button>
      ) : null}
    </Panel>
  );
}
