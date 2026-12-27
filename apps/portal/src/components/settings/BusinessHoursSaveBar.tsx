'use client';

import { useId } from 'react';
import { Save } from 'lucide-react';
import { BusinessHoursWeekday } from '@iwana/shared';
import { Button, ChangeSummary, FormActionBar } from '@iwana/ui';
import { buildBusinessHoursDraft, type BusinessHourDay } from './BusinessHoursWeekEditor';
import {
  CALENDAR_SETTINGS_COPY,
  SETTINGS_SAVE_COPY,
  getBusinessHoursWeekdayLabel,
} from './mod00-settings-labels';

function formatDay(day: BusinessHourDay): string {
  if (!day.isOpen) return CALENDAR_SETTINGS_COPY.hoursClosedValue;
  if (!day.opensAt && !day.closesAt) return CALENDAR_SETTINGS_COPY.hoursOpenNoTimesValue;
  const missing = CALENDAR_SETTINGS_COPY.hoursMissingTime;
  return `${day.opensAt ?? missing} a ${day.closesAt ?? missing}`;
}

interface Props {
  baseline: BusinessHourDay[];
  draft: BusinessHourDay[];
  actionLabel: string;
  saving: boolean;
  validationError?: string | undefined;
  /** Solo el horario de la empresa: abrir el sábado mueve plazos de PQR. */
  warnSaturday?: boolean;
  /** Motivo sin cambios, si hay uno más útil que «No hay cambios por guardar». */
  unchangedReason?: string | undefined;
  /** Motivo ajeno al borrador (edición simultánea); manda sobre los demás. */
  blockedReason?: string | null | undefined;
  onSave: () => void;
}

/** Pie de guardado de un horario semanal: qué cambia, qué efecto tiene y por qué no se puede. */
export function BusinessHoursSaveBar({
  baseline,
  draft,
  actionLabel,
  saving,
  validationError,
  warnSaturday = false,
  unchangedReason = SETTINGS_SAVE_COPY.noChanges,
  blockedReason,
  onSave,
}: Props) {
  const errorId = useId();
  const before = buildBusinessHoursDraft(baseline);
  const changes = buildBusinessHoursDraft(draft).flatMap((day, index) => {
    const previous = before[index]!;
    return formatDay(previous) === formatDay(day)
      ? []
      : [{ previous, day, label: getBusinessHoursWeekdayLabel(day.weekday) }];
  });
  const opensSaturday = changes.some(
    ({ previous, day }) =>
      day.weekday === BusinessHoursWeekday.SATURDAY && !previous.isOpen && day.isOpen,
  );
  const blocked =
    blockedReason ?? (changes.length === 0 ? unchangedReason : Boolean(validationError));

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        // La barra bloquea el clic; `requestSubmit` entra por aquí.
        if (!blocked && !saving) onSave();
      }}
    >
      <FormActionBar
        pinned={false}
        className="mx-0 rounded-2xl border md:mx-0 md:px-4"
        message={SETTINGS_SAVE_COPY.unsaved(changes.length)}
        blocked={blocked}
        summary={
          <ChangeSummary
            items={changes.map(({ previous, day, label }) => ({
              id: day.weekday,
              label,
              before: formatDay(previous),
              after: formatDay(day),
            }))}
            effect={
              warnSaturday && opensSaturday
                ? `${CALENDAR_SETTINGS_COPY.hoursEffect}\n${CALENDAR_SETTINGS_COPY.hoursSaturdayEffect}`
                : CALENDAR_SETTINGS_COPY.hoursEffect
            }
            error={validationError}
            errorId={errorId}
          />
        }
        primary={
          <Button
            type="submit"
            loading={saving}
            {...(validationError ? { 'aria-describedby': errorId } : {})}
          >
            <Save aria-hidden={true} />
            {actionLabel}
          </Button>
        }
      />
    </form>
  );
}
