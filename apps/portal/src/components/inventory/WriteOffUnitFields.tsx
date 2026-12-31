'use client';

import { useEffect, useState } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
  Input,
  Radio,
  RadioGroup,
  SkeletonBlock,
} from '@iwana/ui';
import {
  bogotaCivilDate,
  StockLocationType,
  type MobileUnitRespondersPreview,
  type WriteOffSide,
} from '@iwana/shared';
import { ApiError, inventoryApi } from '@/lib/api-client';
import { drainInventoryLocations } from './inventory-list-pagination';
import { useStockQuery } from './use-stock-query';
import { responderText } from './write-off-responders';

export interface WriteOffIncident {
  occurredOn?: string;
  occurredTime?: string;
  side?: WriteOffSide | '';
}

const SIDE_LABELS: Record<WriteOffSide, string> = {
  BEFORE: 'Los de antes del relevo',
  AFTER: 'Los de después del relevo',
};
const NO_MEMBERS = 'Sin registro de integrantes para esa fecha';

/** Unidades móviles entre las ubicaciones: el buscador no dice el tipo. */
export function useMobileUnitLocation(locationId: string, userId = '') {
  const query = useStockQuery(
    async () =>
      locationId
        ? drainInventoryLocations((params) =>
            inventoryApi.listLocations({ ...params, type: StockLocationType.MOBILE_TECHNICIAN }),
          )
        : null,
    locationId ? `units|${userId}` : '',
  );
  return {
    isUnit: Boolean(locationId) && Boolean(query.data?.some(({ id }) => id === locationId)),
    loading: Boolean(locationId) && query.loading && !query.data,
    failed: Boolean(locationId) && query.failed,
    reload: query.reload,
  };
}

function IncidentInputs({
  value,
  onChange,
  required = false,
}: {
  value: WriteOffIncident;
  onChange: (next: WriteOffIncident) => void;
  required?: boolean;
}) {
  const today = bogotaCivilDate();
  const { occurredOn = '', occurredTime = '' } = value;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Input
        type="date"
        label="Fecha"
        requiredIndicator={required}
        max={today}
        value={occurredOn}
        helperText={required ? undefined : 'Obligatoria si el equipo salió de una unidad móvil.'}
        error={occurredOn > today ? 'No puede ser una fecha futura.' : undefined}
        onChange={(event) => onChange({ ...value, occurredOn: event.target.value })}
      />
      <Input
        type="time"
        label="Hora (opcional)"
        value={occurredTime}
        onChange={(event) => onChange({ ...value, occurredTime: event.target.value })}
      />
    </div>
  );
}

/** Equipo en tránsito: la API dice si salió de una unidad y si falta la fecha; sin vista previa. */
export function WriteOffTransitFields({
  value,
  onChange,
}: {
  value: WriteOffIncident;
  onChange: (next: WriteOffIncident) => void;
}) {
  return (
    <fieldset className="space-y-3 md:col-span-2 xl:col-span-3">
      <legend className="text-sm font-semibold">Fecha y hora del hecho</legend>
      <IncidentInputs value={value} onChange={onChange} />
    </fieldset>
  );
}

interface Props {
  unitId: string;
  /** Vuelve a leer si cambia la persona. */
  userId?: string | undefined;
  value: WriteOffIncident;
  onChange: (next: WriteOffIncident) => void;
  /** `false` mientras falte elegir o no se sepa quiénes respondían. */
  onReady: (ready: boolean) => void;
}

/** Cuándo ocurrió la pérdida en una unidad móvil y quiénes respondían (ADR-123 D8). */
export function WriteOffUnitFields({ unitId, userId = '', value, onChange, onReady }: Props) {
  const { occurredOn = '', occurredTime = '', side = '' } = value;
  const today = bogotaCivilDate();
  const validDate = Boolean(occurredOn) && occurredOn <= today;
  const [failure, setFailure] = useState<string | null>(null);
  const key = validDate ? `${unitId}|${occurredOn}|${occurredTime}|${userId}` : '';
  const preview = useStockQuery<(MobileUnitRespondersPreview & { key: string }) | null>(
    async () => {
      if (!key) return null;
      setFailure(null);
      try {
        const data = await inventoryApi.mobileUnits.responders(unitId, {
          occurredOn,
          ...(occurredTime ? { occurredTime } : {}),
        });
        return { ...data, key };
      } catch (error) {
        setFailure(error instanceof ApiError ? error.message : null);
        throw error;
      }
    },
    key,
  );
  const current = key && preview.data?.key === key ? preview.data : null;
  const choice = current?.choice;
  const ready =
    validDate &&
    !(choice === 'SIDE' && !side) &&
    !(choice === 'TIME' && !occurredTime) &&
    (Boolean(current) || preview.failed);
  useEffect(() => onReady(ready), [onReady, ready]);

  const teams = current?.teams;

  return (
    <fieldset className="space-y-3 md:col-span-2 xl:col-span-3">
      <legend className="text-sm font-semibold">Fecha y hora del hecho</legend>
      <IncidentInputs value={value} onChange={(next) => onChange({ ...next, side: '' })} required />

      {preview.failed ? (
        <Alert variant="warning">
          <AlertDescription>
            {failure ?? 'No pudimos consultar quiénes integraban la unidad.'}
          </AlertDescription>
          <Button type="button" size="sm" variant="secondary" onClick={preview.reload}>
            Reintentar
          </Button>
        </Alert>
      ) : null}
      {key && !current && !preview.failed ? <SkeletonBlock className="h-16" /> : null}

      {choice === 'TIME' ? (
        <Alert variant="warning">
          <AlertDescription>
            Ese día hubo más de un relevo. Escribe la hora del hecho.
          </AlertDescription>
        </Alert>
      ) : null}
      {choice === 'SIDE' ? (
        <RadioGroup
          legend="Ese día hubo un relevo. Escribe la hora del hecho o elige quiénes estaban."
          value={side}
          onValueChange={(next) => onChange({ ...value, side: next as WriteOffSide })}
        >
          {(['BEFORE', 'AFTER'] as const).map((option) => {
            const team = teams?.find((entry) => entry.side === option);
            return (
              <Radio
                key={option}
                value={option}
                label={SIDE_LABELS[option]}
                {...(team
                  ? { description: team.people.map(responderText).join(', ') || NO_MEMBERS }
                  : {})}
              />
            );
          })}
        </RadioGroup>
      ) : null}
      {choice === 'NONE' && teams ? (
        <div className="space-y-1 text-sm">
          <h4 className="font-semibold">Quiénes integraban la unidad ese día</h4>
          {teams.some((team) => team.people.length > 0) ? (
            <ul className="list-disc pl-5">
              {teams
                .flatMap((team) => team.people)
                .map((person) => (
                  <li key={person.userId}>{responderText(person)}</li>
                ))}
            </ul>
          ) : (
            <p>{NO_MEMBERS}</p>
          )}
        </div>
      ) : null}
      <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        El sistema registra quién estaba. No decide si responde: eso lo define Recursos Humanos.
      </p>
    </fieldset>
  );
}
