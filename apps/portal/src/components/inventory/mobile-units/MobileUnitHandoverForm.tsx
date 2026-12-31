'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  Checkbox,
  ErrorState,
  Panel,
  Select,
  SkeletonBlock,
  Stepper,
} from '@iwana/ui';
import {
  UserRole,
  type MobileUnitContentLine,
  type MobileUnitDetail,
  type OpenMobileUnitHandoverInput,
  type StockBalanceCondition,
} from '@iwana/shared';
import { ApiError, inventoryApi } from '@/lib/api-client';
import { parseTypedNumber } from '../decimal-cents';
import { countError, missingText, type Counts } from './handover-count';
import { MobileUnitCountList } from './MobileUnitCountList';
import {
  contentKey,
  joinNames,
  LIST,
  mobileUnitErrorMessage,
  MUTED,
  quantityText,
  reassignNotice,
  TITLE,
} from './mobile-unit-utils';
import { useUnitCandidates } from './use-unit-candidates';

export const HANDOVER_STEPS = [
  { id: 'team', label: 'Integrantes' },
  { id: 'count', label: 'Revisar lo que hay' },
  { id: 'confirm', label: 'Confirmaciones' },
];

interface Props {
  unit: MobileUnitDetail;
  /** La unidad se está volviendo a leer. */
  refreshing: boolean;
  onBack: () => void;
  onRequested: (closedAtOnce: boolean, notice: string) => void;
  /** El servidor dijo que algo cambió: hay que volver a leer. */
  onStale: () => void;
}

export function MobileUnitHandoverForm({ unit, refreshing, onBack, onRequested, onStale }: Props) {
  const people = useUnitCandidates();
  const members = unit.team?.members ?? [];
  const supporters = unit.team?.supporters ?? [];
  const [step, setStep] = useState<'team' | 'count'>('team');
  const [leadId, setLeadId] = useState(unit.lead?.userId ?? '');
  const [assistantIds, setAssistantIds] = useState(() =>
    members.filter((member) => member.role === 'ASSISTANT').map((member) => member.userId),
  );
  const [counts, setCounts] = useState<Counts>({});
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const stepTextId = useId();

  useEffect(() => headingRef.current?.focus(), [step]);
  // El botón pierde el foco mientras envía: el rechazo lo recibe.
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const candidates = people.data?.data ?? [];
  const member = (userId: string) => members.find((person) => person.userId === userId);
  const eligible = candidates.filter(
    (person) => member(person.userId) || !person.unavailableReason,
  );
  const lead = candidates.find((person) => person.userId === leadId);
  const contractorLead = lead?.category === UserRole.CONTRACTOR;
  const assistants = candidates
    .filter((person) => person.canAssist && person.userId !== leadId)
    .sort((a, b) => Number(Boolean(member(b.userId))) - Number(Boolean(member(a.userId))));
  const chosen = contractorLead
    ? []
    : assistants.filter(
        (person) =>
          assistantIds.includes(person.userId) &&
          (member(person.userId) || !person.unavailableReason),
      );
  const nextIds = [leadId, ...chosen.map((person) => person.userId)];
  const nameOf = (userId: string) =>
    member(userId)?.displayName ??
    candidates.find((person) => person.userId === userId)?.displayName ??
    '';
  const leaving = members.filter((person) => !nextIds.includes(person.userId));
  const entering = nextIds.filter((id) => id && !member(id));
  const staying = members.filter((person) => nextIds.includes(person.userId));
  const leadChanged = Boolean(leadId) && leadId !== unit.lead?.userId;
  const changed = leaving.length > 0 || entering.length > 0 || leadChanged;
  const hasContents = unit.contents.length > 0;

  const valueOf = (line: MobileUnitContentLine) => {
    const entry = counts[contentKey(line)];
    return entry?.expected === line.quantity ? entry.value : '';
  };
  const setValue = (line: MobileUnitContentLine, value: string) =>
    setCounts((current) => ({
      ...current,
      [contentKey(line)]: { expected: line.quantity, value },
    }));
  const pendingLines = unit.contents.filter(
    (line) => !valueOf(line) || countError(line, valueOf(line)),
  );
  const missing = unit.contents.flatMap((line) => missingText(line, valueOf(line)) ?? []);

  function payload(): OpenMobileUnitHandoverInput {
    return {
      leadUserId: leadId,
      assistantUserIds: chosen.map((person) => person.userId),
      contentsVersion: unit.contentsVersion ?? '',
      assets: unit.contents
        .filter((line) => line.serializedAssetId)
        .map((line) => ({
          serializedAssetId: line.serializedAssetId!,
          present: valueOf(line) === 'present',
        })),
      stock: unit.contents
        .filter((line) => !line.serializedAssetId)
        .map((line) => ({
          itemId: line.itemId,
          lotId: line.lotId,
          condition: line.condition as StockBalanceCondition,
          countedQuantity: parseTypedNumber(valueOf(line)),
        })),
    };
  }

  async function submit() {
    if (hasContents && pendingLines.length > 0) {
      setAttempted(true);
      const first = document.getElementById(`count-${contentKey(pendingLines[0]!)}`);
      (first?.matches('input')
        ? first
        : first?.querySelector<HTMLElement>('[role="radio"]')
      )?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await inventoryApi.mobileUnits.openHandover(unit.id, payload());
      const reassign = leadChanged && unit.lead ? ` ${reassignNotice(unit.lead.displayName)}` : '';
      onRequested(
        !hasContents,
        `${hasContents ? 'Se pidieron las confirmaciones.' : 'Equipo cambiado.'}${reassign}`,
      );
    } catch (submitError) {
      setError(mobileUnitErrorMessage(submitError, 'No fue posible registrar el relevo.'));
      if (submitError instanceof ApiError && [400, 409].includes(submitError.status)) {
        onStale();
        people.reload();
      }
    } finally {
      setBusy(false);
    }
  }

  const errorAlert = error ? (
    <div ref={errorRef} tabIndex={-1}>
      <Alert variant="error">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    </div>
  ) : null;
  const stepNumber = step === 'count' && hasContents ? 2 : 1;

  const header = (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={onBack}>
        Volver a {unit.name}
      </Button>
      <div>
        <h2 ref={headingRef} tabIndex={-1} className={TITLE} aria-describedby={stepTextId}>
          Cambiar integrantes
        </h2>
        <span id={stepTextId} className="sr-only">
          Paso {stepNumber}: {HANDOVER_STEPS[stepNumber - 1]!.label}
        </span>
        <p className={`text-sm ${MUTED}`}>
          Cuando cambia el equipo se hace un relevo: se revisa lo que hay y todos confirman.
        </p>
      </div>
      <Stepper
        aria-label="Pasos del relevo"
        steps={hasContents ? HANDOVER_STEPS : HANDOVER_STEPS.slice(0, 1)}
        current={step}
        onStepClick={() => setStep('team')}
      />
    </>
  );

  if (people.failed || !people.data) {
    return (
      <div className="space-y-4">
        {header}
        {people.failed ? (
          <ErrorState
            message="No pudimos cargar las personas."
            retryLabel="Reintentar"
            onRetry={people.reload}
          />
        ) : (
          <SkeletonBlock className="h-64" />
        )}
      </div>
    );
  }

  const changes = (
    <ul className="space-y-1 text-sm">
      {leaving.length > 0 ? (
        <li>Salen: {joinNames(leaving.map((person) => person.displayName))}</li>
      ) : null}
      {entering.length > 0 ? <li>Entran: {joinNames(entering.map(nameOf))}</li> : null}
      {staying.length > 0 ? (
        <li>Siguen: {joinNames(staying.map((person) => person.displayName))}</li>
      ) : null}
      {leadChanged ? <li>Nuevo responsable: {nameOf(leadId)}</li> : null}
      {supporters.length > 0 ? (
        <li>
          De apoyo (también confirma): {joinNames(supporters.map((person) => person.displayName))}
        </li>
      ) : null}
    </ul>
  );
  const reassign =
    leadChanged && unit.lead ? (
      <Alert variant="warning" live="off">
        <AlertDescription>{reassignNotice(unit.lead.displayName)}</AlertDescription>
      </Alert>
    ) : null;

  if (step === 'team' || !hasContents) {
    return (
      <div className="space-y-4">
        {header}
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
          <Panel title="Cómo queda el equipo" headingLevel={3}>
            <div className="space-y-4">
              <Select
                label="Responsable"
                requiredIndicator
                placeholder="Elige una persona"
                value={leadId}
                options={eligible
                  .filter((person) => !member(person.userId)?.away)
                  .map((person) => ({ value: person.userId, label: person.displayName }))}
                onChange={(event) => setLeadId(event.target.value)}
              />
              {contractorLead ? (
                <p className="text-sm">Una unidad a cargo de un contratista no lleva auxiliares.</p>
              ) : (
                <ul className={LIST} aria-label="Auxiliares">
                  {assistants.map((person) => {
                    const current = member(person.userId);
                    return (
                      <li key={person.userId} className="py-2">
                        <Checkbox
                          checked={chosen.includes(person)}
                          disabled={!current && Boolean(person.unavailableReason)}
                          label={
                            <span className="block">
                              <span className="block text-sm font-medium">
                                {person.displayName}
                              </span>
                              <span className={`block text-xs ${MUTED}`}>
                                {current
                                  ? `Integrante actual${current.away ? ' · fuera temporalmente' : ''}`
                                  : (person.unavailableReason ?? 'Disponible')}
                              </span>
                            </span>
                          }
                          onChange={(event) =>
                            setAssistantIds((ids) =>
                              event.target.checked
                                ? [...ids, person.userId]
                                : ids.filter((id) => id !== person.userId),
                            )
                          }
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </Panel>
          <Card>
            <CardContent className="space-y-3">
              <h3 className="font-semibold text-iwana-primary dark:text-white">Qué cambia</h3>
              {changed ? changes : <p className="text-sm">El equipo queda igual.</p>}
              {reassign}
              <p className={`text-sm ${MUTED}`}>
                {hasContents
                  ? 'La unidad tiene cosas a su cargo: hay que revisarlas antes de cambiar el equipo.'
                  : 'La unidad no tiene nada a su cargo: el cambio se aplica de una vez.'}
              </p>
              {errorAlert}
              <Button
                type="button"
                loading={busy}
                disabled={!changed || !leadId || refreshing}
                onClick={() => (hasContents ? setStep('count') : void submit())}
              >
                {hasContents ? 'Revisar lo que hay' : 'Guardar cambio'}
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const reviewed = unit.contents.length - pendingLines.length;
  const deciders = [
    ...members.map((person) => ({
      id: person.userId,
      name: person.displayName,
      role: nextIds.includes(person.userId) ? 'Sigue' : 'Sale · responde hasta el cierre',
    })),
    ...entering.map((id) => ({
      id,
      name: nameOf(id),
      role: 'Entra · responde desde que confirme',
    })),
    ...supporters.map((person) => ({
      id: person.userId,
      name: person.displayName,
      role: 'No es integrante: también confirma',
    })),
  ];

  return (
    <div className="space-y-4">
      {header}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <MobileUnitCountList
          unit={unit}
          valueOf={valueOf}
          onChange={setValue}
          attempted={attempted}
          reviewed={reviewed}
        />
        <Card>
          <CardContent className="space-y-3">
            <h3 className="font-semibold text-iwana-primary dark:text-white">
              Resultado de la revisión
            </h3>
            <div role="status" className="space-y-3">
              {missing.length > 0 ? (
                <>
                  <p className="text-sm font-medium">
                    {missing.length} {missing.length === 1 ? 'faltante' : 'faltantes'}
                  </p>
                  <ul className="list-disc pl-5 text-sm">
                    {missing.map((text) => (
                      <li key={text}>{text}</li>
                    ))}
                  </ul>
                  <p className={`text-sm ${MUTED}`}>
                    Se tramita como baja a nombre de quienes integran hoy la unidad:{' '}
                    {joinNames(members.map((person) => person.displayName))}.
                    {supporters.length > 0
                      ? ` De apoyo estaba ${joinNames(supporters.map((person) => person.displayName))}.`
                      : ''}
                  </p>
                </>
              ) : reviewed === unit.contents.length ? (
                <p className="text-sm">Sin faltantes. Lo que hay coincide con lo registrado.</p>
              ) : (
                <p className="text-sm">Revisa cada cosa para ver si falta algo.</p>
              )}
            </div>
            <h3 className="font-semibold text-iwana-primary dark:text-white">Deben confirmar</h3>
            <ul className={LIST}>
              {deciders.map((person) => (
                <li key={person.id} className="py-1 text-sm">
                  <span className="block font-medium">{person.name}</span>
                  <span className={`block text-xs ${MUTED}`}>{person.role}</span>
                </li>
              ))}
            </ul>
            {reassign}
            {attempted && pendingLines.length > 0 ? (
              <Alert variant="error">
                <AlertDescription>
                  Falta revisar {pendingLines.length} {pendingLines.length === 1 ? 'cosa' : 'cosas'}{' '}
                  antes de pedir las confirmaciones.
                </AlertDescription>
              </Alert>
            ) : null}
            {errorAlert}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" onClick={() => setStep('team')}>
                Volver
              </Button>
              <Button
                type="button"
                loading={busy}
                disabled={!changed || refreshing}
                onClick={() => void submit()}
              >
                Pedir confirmaciones
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
