'use client';

import { useEffect, useId, useRef } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Panel,
  ProgressMeter,
  Stepper,
} from '@iwana/ui';
import type { MobileUnitDetail, MobileUnitHandoverRecord } from '@iwana/shared';
import type { UnitAction } from './MobileUnitActionDialog';
import { HANDOVER_STEPS } from './MobileUnitHandoverForm';
import {
  CONFIRMATION_TEXT,
  formatUnitDay,
  handoverProgress,
  joinNames,
  LIST,
  MUTED,
  quantityText,
  reassignNotice,
  TITLE,
} from './mobile-unit-utils';

interface Props {
  unit: MobileUnitDetail;
  handover: MobileUnitHandoverRecord;
  onBack: () => void;
  onAction: (action: UnitAction) => void;
}

export function MobileUnitHandoverStatus({ unit, handover, onBack, onAction }: Props) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stepTextId = useId();
  useEffect(() => headingRef.current?.focus(), []);

  const members = unit.team?.members ?? [];
  const isMember = (userId: string) => members.some((person) => person.userId === userId);
  const has = (people: MobileUnitHandoverRecord['leaving'], userId: string) =>
    people.some((person) => person.userId === userId);
  const roleOf = (userId: string) => {
    if (has(handover.leaving, userId)) return 'Sale · responde hasta el cierre';
    if (has(handover.entering, userId)) return 'Entra · responde desde que confirme';
    return isMember(userId) ? 'Sigue' : 'No es integrante: también confirma';
  };
  const asked = handover.confirmations.filter(({ status }) => status !== 'VOIDED');
  const confirmed = asked.filter(({ status }) => status === 'CONFIRMED').length;
  const missing = handover.lines.filter(
    (line) => Number(line.quantity) > Number(line.countedQuantity),
  );
  const previousLead = unit.lead;

  return (
    <div className="space-y-4">
      <Button type="button" variant="ghost" size="sm" onClick={onBack}>
        Volver a {unit.name}
      </Button>
      <h2 ref={headingRef} tabIndex={-1} className={TITLE} aria-describedby={stepTextId}>
        Cambiar integrantes
      </h2>
      <span id={stepTextId} className="sr-only">
        Paso 3: Confirmaciones
      </span>
      <Stepper aria-label="Pasos del relevo" steps={HANDOVER_STEPS} current="confirm" />
      {previousLead && previousLead.userId !== handover.nextLead.userId ? (
        <Alert variant="warning" live="off">
          <AlertDescription>{reassignNotice(previousLead.displayName)}</AlertDescription>
        </Alert>
      ) : null}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <Panel
          title={handoverProgress(handover)}
          headingLevel={3}
          description="Cada persona confirma desde su celular. Nadie confirma por otra, tampoco un Administrador."
          actions={<Badge variant="info">Relevo en curso</Badge>}
        >
          <ProgressMeter
            compact
            value={asked.length > 0 ? Math.round((confirmed / asked.length) * 100) : 0}
            ariaLabel={`Confirmaciones del relevo: ${confirmed} de ${asked.length}`}
          />
          <ul className={LIST}>
            {asked.map((confirmation) => {
              // Quien entra a cargo confirma o se descarta el relevo.
              const enteringLead =
                confirmation.userId === handover.nextLead.userId && !isMember(confirmation.userId);
              return (
                <li key={confirmation.confirmationId} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <span className="block text-sm font-medium">{confirmation.displayName}</span>
                      <span className={`block text-xs ${MUTED}`}>
                        {roleOf(confirmation.userId)}
                      </span>
                    </span>
                    <span className={`text-sm ${MUTED}`}>
                      {CONFIRMATION_TEXT[confirmation.status]}
                    </span>
                  </div>
                  {confirmation.status === 'DIFFERENCE' ? (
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
                      <AlertTitle>{confirmation.displayName} no está de acuerdo</AlertTitle>
                      <AlertDescription>{confirmation.differenceNote}</AlertDescription>
                    </Alert>
                  ) : null}
                  {confirmation.status === 'PENDING' ? (
                    enteringLead ? (
                      <p className={`text-xs ${MUTED}`}>
                        Quien entra a cargo debe confirmar. Si no lo hará, descarta el relevo.
                      </p>
                    ) : (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        aria-label={`Cerrar sin su confirmación: ${confirmation.displayName}`}
                        onClick={() =>
                          onAction({
                            type: 'close-without',
                            confirmationId: confirmation.confirmationId,
                            name: confirmation.displayName,
                            entering: has(handover.entering, confirmation.userId),
                          })
                        }
                      >
                        Cerrar sin su confirmación
                      </Button>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
          {(unit.team?.supporters.length ?? 0) > 0 ? (
            <p className={`text-xs ${MUTED}`}>
              Si quien apoya no confirma, se puede cerrar su apoyo y el relevo deja de esperarle.
            </p>
          ) : null}
        </Panel>
        <Panel
          title="Revisión hecha"
          headingLevel={3}
          description={`Revisado el ${formatUnitDay(handover.openedAt)}. El equipo cambia cuando todos confirmen.`}
        >
          <p className="text-sm">A cargo quedará {handover.nextLead.displayName}.</p>
          {handover.leaving.length > 0 ? (
            <p className="text-sm">
              Salen: {joinNames(handover.leaving.map((person) => person.displayName))}
            </p>
          ) : null}
          {handover.entering.length > 0 ? (
            <p className="text-sm">
              Entran: {joinNames(handover.entering.map((person) => person.displayName))}
            </p>
          ) : null}
          {missing.length > 0 ? (
            <ul className="mt-2 list-disc pl-5 text-sm">
              {missing.map((line) => (
                <li
                  key={`${line.serializedAssetId ?? line.itemId}|${line.lotId}|${line.condition}`}
                >
                  Falta: {line.itemName}
                  {line.serialNumber
                    ? ` · ${line.serialNumber}`
                    : ` · ${quantityText(
                        (Number(line.quantity) - Number(line.countedQuantity)).toFixed(2),
                        line.unitOfMeasure,
                      )}`}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm">Sin faltantes.</p>
          )}
          <Button
            type="button"
            variant="secondary"
            className="mt-3"
            onClick={() => onAction({ type: 'cancel-handover', handoverId: handover.id })}
          >
            Descartar relevo
          </Button>
        </Panel>
      </div>
    </div>
  );
}
