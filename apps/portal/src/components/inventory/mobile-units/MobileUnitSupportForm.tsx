'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  ErrorState,
  Input,
  Panel,
  Radio,
  RadioGroup,
  SkeletonBlock,
} from '@iwana/ui';
import { bogotaCivilDate, UserRole, type MobileUnitDetail } from '@iwana/shared';
import { inventoryApi } from '@/lib/api-client';
import { formatDateOnlyEsCo } from '@/lib/format-date';
import { mobileUnitErrorMessage, MUTED, TITLE } from './mobile-unit-utils';
import { useUnitCandidates } from './use-unit-candidates';

interface Props {
  unit: MobileUnitDetail;
  onBack: () => void;
  onCreated: () => void;
}

export function MobileUnitSupportForm({ unit, onBack, onCreated }: Props) {
  const people = useUnitCandidates();
  const [userId, setUserId] = useState('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const today = bogotaCivilDate();

  useEffect(() => headingRef.current?.focus(), []);

  const candidates = people.data?.data ?? [];
  const lead = candidates.find((person) => person.userId === unit.lead?.userId);
  const ownIds = (unit.team?.members ?? []).map((member) => member.userId);
  const options = candidates
    .filter((person) => person.canAssist)
    .map((person) => ({
      ...person,
      reason: ownIds.includes(person.userId)
        ? 'Ya es de esta unidad'
        : (person.supportUnavailableReason ?? null),
    }));
  const chosen = options.find((person) => person.userId === userId && !person.reason);
  const ready = Boolean(chosen) && date >= today;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await inventoryApi.mobileUnits.openSupport(unit.id, { userId, expectedReturnOn: date });
      onCreated();
    } catch (submitError) {
      setError(mobileUnitErrorMessage(submitError, 'No fue posible registrar el apoyo.'));
      people.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Button type="button" variant="ghost" size="sm" onClick={onBack}>
        Volver a {unit.name}
      </Button>
      <div>
        <h2 ref={headingRef} tabIndex={-1} className={TITLE}>
          Apoyo temporal
        </h2>
        <p className={`text-sm ${MUTED}`}>
          Alguien ayuda a otra cuadrilla por unos días y sigue siendo de la suya.
        </p>
      </div>
      {people.failed ? (
        <ErrorState
          message="No pudimos cargar las personas."
          retryLabel="Reintentar"
          onRetry={people.reload}
        />
      ) : !people.data ? (
        <SkeletonBlock className="h-64" />
      ) : lead?.category === UserRole.CONTRACTOR ? (
        <Alert variant="info">
          <AlertDescription>Una unidad a cargo de un contratista no recibe apoyo.</AlertDescription>
        </Alert>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="space-y-4">
            <Panel title="A quién apoya y cuándo" headingLevel={3}>
              <p className="mb-3 text-sm">
                Unidad que recibe el apoyo: <span className="font-medium">{unit.name}</span>. Desde
                hoy, {formatDateOnlyEsCo(today)}.
              </p>
              <Input
                type="date"
                label="Regreso previsto"
                requiredIndicator
                min={today}
                value={date}
                error={date && date < today ? 'Elige una fecha de hoy en adelante.' : undefined}
                onChange={(event) => setDate(event.target.value)}
              />
            </Panel>
            <Panel title="Quién apoya" headingLevel={3}>
              {options.length === 0 ? (
                <p className="text-sm">No hay técnicos que puedan apoyar.</p>
              ) : (
                <RadioGroup legend="Técnico" value={userId} onValueChange={setUserId}>
                  {options.map((person) => (
                    <Radio
                      key={person.userId}
                      value={person.userId}
                      label={person.displayName}
                      description={person.reason ?? person.unavailableReason ?? 'Sin unidad'}
                      disabled={Boolean(person.reason)}
                    />
                  ))}
                </RadioGroup>
              )}
            </Panel>
          </div>
          <Card>
            <CardContent className="space-y-3">
              <h3 className="font-semibold text-iwana-primary dark:text-white">
                Antes de registrar
              </h3>
              {chosen ? (
                <>
                  <p className="text-sm">
                    {chosen.displayName} apoya a {unit.name}
                    {date >= today ? ` hasta el ${formatDateOnlyEsCo(date)}` : ''}.
                  </p>
                  <ul className="list-disc space-y-1 pl-5 text-sm">
                    <li>
                      {chosen.unavailableReason
                        ? `${chosen.unavailableReason}. Sigue siendo integrante de allí: queda «Fuera temporalmente» y lo que llegue lo confirma al volver.`
                        : 'Es un técnico sin unidad.'}
                    </li>
                    <li>Responde por lo de {unit.name} desde que confirma.</li>
                    <li>
                      Para empezar confirman {chosen.displayName}
                      {unit.lead ? ` y ${unit.lead.displayName}, responsable de la unidad` : ''}.
                    </li>
                  </ul>
                </>
              ) : (
                <p className="text-sm">Elige quién va a apoyar.</p>
              )}
              <p className={`text-sm ${MUTED}`}>
                No hay relevo: el apoyo no cambia los integrantes de ninguna cuadrilla.
              </p>
              {error ? (
                <Alert variant="error">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              <Button type="button" loading={busy} disabled={!ready} onClick={() => void submit()}>
                Registrar apoyo
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
