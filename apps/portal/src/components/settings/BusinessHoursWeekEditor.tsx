'use client';

import { useEffect, useState } from 'react';
import { BusinessHoursWeekday, type ExpectedBusinessHour } from '@iwana/shared';
import {
  Card,
  Checkbox,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TimePicker,
} from '@iwana/ui';
import {
  BUSINESS_HOURS_WEEKDAY_ORDER,
  CALENDAR_SETTINGS_COPY,
  getBusinessHoursWeekdayLabel,
} from './mod00-settings-labels';

// ─── Tipos públicos ───────────────────────────────────────────────────────────

export interface BusinessHourDay {
  weekday: BusinessHoursWeekday;
  isOpen: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

interface Props {
  days: BusinessHourDay[];
  canEdit: boolean;
  onChange: (days: BusinessHourDay[]) => void;
  validationErrors?: BusinessHoursValidationErrors;
  idPrefix?: string | undefined;
}

type BusinessHoursControlType = 'abierto' | 'desde' | 'hasta';
const MOBILE_LAYOUT_QUERY = '(max-width: 767px)';
const BUSINESS_HOUR_TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d(?:[:][0-5]\d)?$/;

export interface BusinessHoursDayErrors {
  opensAt?: string;
  closesAt?: string;
}

export type BusinessHoursValidationErrors = Partial<
  Record<BusinessHoursWeekday, BusinessHoursDayErrors>
>;

// ─── Helpers ──────────────────────────────────────────────────────────────────

export function normalizeBusinessHourTime(value: string | null | undefined): string {
  if (!value || !BUSINESS_HOUR_TIME_PATTERN.test(value)) return '';
  return value.slice(0, 5);
}

function sanitizeBusinessHourDay(entry: BusinessHourDay): BusinessHourDay {
  if (!entry.isOpen) {
    return {
      ...entry,
      opensAt: null,
      closesAt: null,
    };
  }

  return {
    ...entry,
    opensAt: normalizeBusinessHourTime(entry.opensAt) || null,
    closesAt: normalizeBusinessHourTime(entry.closesAt) || null,
  };
}

/** Construye el draft semanal completo a partir de los registros guardados. */
export function buildBusinessHoursDraft(hours: BusinessHourDay[]): BusinessHourDay[] {
  const byWeekday = new Map(hours.map((entry) => [entry.weekday, entry]));

  return BUSINESS_HOURS_WEEKDAY_ORDER.map((weekday) => {
    const current = byWeekday.get(weekday);

    return sanitizeBusinessHourDay({
      weekday,
      isOpen: current?.isOpen ?? false,
      opensAt: current?.opensAt ?? null,
      closesAt: current?.closesAt ?? null,
    });
  });
}

/** Valida el contrato común de horarios para organización y sedes. */
export function validateBusinessHours(days: BusinessHourDay[]): BusinessHoursValidationErrors {
  const errors: BusinessHoursValidationErrors = {};

  days.forEach((entry) => {
    if (!entry.isOpen) return;

    const dayErrors: BusinessHoursDayErrors = {};
    const opensAt = normalizeBusinessHourTime(entry.opensAt);
    const closesAt = normalizeBusinessHourTime(entry.closesAt);

    if (!opensAt) dayErrors.opensAt = 'required';
    if (!closesAt) dayErrors.closesAt = 'required';
    if (opensAt && closesAt && closesAt <= opensAt) {
      dayErrors.closesAt = 'order';
    }

    if (dayErrors.opensAt || dayErrors.closesAt) {
      errors[entry.weekday] = dayErrors;
    }
  });

  return errors;
}

export function areBusinessHoursEqual(left: BusinessHourDay[], right: BusinessHourDay[]): boolean {
  return (
    JSON.stringify(buildBusinessHoursDraft(left)) === JSON.stringify(buildBusinessHoursDraft(right))
  );
}

// ─── Estilos ──────────────────────────────────────────────────────────────────

function getBusinessHoursControlLabel(
  weekday: BusinessHoursWeekday,
  controlType: BusinessHoursControlType,
): string {
  const suffix =
    controlType === 'abierto'
      ? CALENDAR_SETTINGS_COPY.editorOpenAriaSuffix
      : controlType === 'desde'
        ? CALENDAR_SETTINGS_COPY.editorStartsAtAriaSuffix
        : CALENDAR_SETTINGS_COPY.editorEndsAtAriaSuffix;

  return `${getBusinessHoursWeekdayLabel(weekday)}, ${suffix}`;
}

function supportsMatchMedia(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function';
}

function getDayTestIdPrefix(weekday: BusinessHoursWeekday): string {
  return weekday.toLowerCase();
}

export function getBusinessHoursFieldId(
  idPrefix: string,
  weekday: BusinessHoursWeekday,
  control: 'opens' | 'closes',
): string {
  return `${idPrefix}-${control}-field-${getDayTestIdPrefix(weekday)}`;
}

// ─── Componente ───────────────────────────────────────────────────────────────

/**
 * Editor semanal reutilizable de horarios de apertura/cierre.
 * Sin lógica de guardado — el padre gestiona la persistencia.
 */
export function BusinessHoursWeekEditor({
  days,
  canEdit,
  onChange,
  validationErrors = {},
  idPrefix = 'bh',
}: Props) {
  const [isMobileLayout, setIsMobileLayout] = useState(false);

  useEffect(() => {
    if (!supportsMatchMedia()) {
      return undefined;
    }

    const mediaQuery = window.matchMedia(MOBILE_LAYOUT_QUERY);
    const handleChange = (event: MediaQueryListEvent) => {
      setIsMobileLayout(event.matches);
    };

    setIsMobileLayout(mediaQuery.matches);

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange);

      return () => {
        mediaQuery.removeEventListener('change', handleChange);
      };
    }

    mediaQuery.addListener(handleChange);

    return () => {
      mediaQuery.removeListener(handleChange);
    };
  }, []);

  function updateEntry(weekday: BusinessHoursWeekday, patch: Partial<BusinessHourDay>) {
    const next = days.map((entry) => {
      if (entry.weekday !== weekday) return entry;

      return sanitizeBusinessHourDay({
        ...entry,
        ...patch,
      });
    });
    onChange(next);
  }

  function renderOpenControl(entry: BusinessHourDay, options?: { compact?: boolean }) {
    const compact = options?.compact ?? false;
    const label = compact
      ? undefined
      : entry.isOpen
        ? CALENDAR_SETTINGS_COPY.editorOpenYesLabel
        : CALENDAR_SETTINGS_COPY.editorOpenNoLabel;

    return (
      <Checkbox
        aria-label={
          label
            ? `${getBusinessHoursControlLabel(entry.weekday, 'abierto')}: ${label}`
            : getBusinessHoursControlLabel(entry.weekday, 'abierto')
        }
        checked={entry.isOpen}
        disabled={!canEdit}
        onChange={(e) => updateEntry(entry.weekday, { isOpen: e.target.checked })}
        data-testid={`bh-open-${getDayTestIdPrefix(entry.weekday)}`}
        {...(label ? { label } : {})}
      />
    );
  }

  function renderTimeControl(entry: BusinessHourDay, control: 'opens' | 'closes') {
    const isOpeningTime = control === 'opens';
    const field = isOpeningTime ? 'opensAt' : 'closesAt';
    const error = validationErrors[entry.weekday]?.[field];
    const errorId = `${idPrefix}-${field}-error-${getDayTestIdPrefix(entry.weekday)}`;

    return (
      <div className="min-w-0 space-y-1">
        <TimePicker
          id={getBusinessHoursFieldId(idPrefix, entry.weekday, control)}
          aria-label={getBusinessHoursControlLabel(
            entry.weekday,
            isOpeningTime ? 'desde' : 'hasta',
          )}
          value={normalizeBusinessHourTime(isOpeningTime ? entry.opensAt : entry.closesAt)}
          step={5}
          disabled={!canEdit || !entry.isOpen}
          compact={!isMobileLayout}
          invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          onValueChange={(nextValue) =>
            updateEntry(entry.weekday, {
              [isOpeningTime ? 'opensAt' : 'closesAt']:
                normalizeBusinessHourTime(nextValue) || null,
            })
          }
          data-testid={`bh-${control}-${getDayTestIdPrefix(entry.weekday)}`}
        />
        {error ? (
          <p id={errorId} role="alert" className="text-xs text-error-700 dark:text-error-400">
            {error === 'order'
              ? CALENDAR_SETTINGS_COPY.editorCloseAfterStartError
              : CALENDAR_SETTINGS_COPY.editorTimeRequiredError}
          </p>
        ) : null}
      </div>
    );
  }

  if (isMobileLayout) {
    return (
      <Card padding="none" className="overflow-hidden" data-testid="bh-layout-mobile">
        {days.map((entry) => {
          const dayLabel = getBusinessHoursWeekdayLabel(entry.weekday);

          return (
            <section
              key={entry.weekday}
              data-testid={`bh-row-${getDayTestIdPrefix(entry.weekday)}`}
              className="space-y-4 border-b border-line-subtle p-4 last:border-b-0"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                    {dayLabel}
                  </p>
                  <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {entry.isOpen
                      ? CALENDAR_SETTINGS_COPY.editorActiveStatusLabel
                      : CALENDAR_SETTINGS_COPY.editorClosedDayStatusLabel}
                  </p>
                </div>
                {renderOpenControl(entry)}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label
                    htmlFor={getBusinessHoursFieldId(idPrefix, entry.weekday, 'opens')}
                    className="block text-sm font-medium text-iwana-primary dark:text-white/90"
                  >
                    {CALENDAR_SETTINGS_COPY.editorStartsAtMobileLabel}
                  </label>
                  {renderTimeControl(entry, 'opens')}
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor={getBusinessHoursFieldId(idPrefix, entry.weekday, 'closes')}
                    className="block text-sm font-medium text-iwana-primary dark:text-white/90"
                  >
                    {CALENDAR_SETTINGS_COPY.editorEndsAtMobileLabel}
                  </label>
                  {renderTimeControl(entry, 'closes')}
                </div>
              </div>
            </section>
          );
        })}
      </Card>
    );
  }

  return (
    <Card padding="none" className="overflow-hidden" data-testid="bh-layout-desktop">
      <Table caption="Horario semanal de apertura">
        <TableHeader>
          <TableRow>
            <TableHead>{CALENDAR_SETTINGS_COPY.editorWeekdayColumn}</TableHead>
            <TableHead>{CALENDAR_SETTINGS_COPY.editorOpenColumn}</TableHead>
            <TableHead>{CALENDAR_SETTINGS_COPY.editorStartsAtColumn}</TableHead>
            <TableHead>{CALENDAR_SETTINGS_COPY.editorEndsAtColumn}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {days.map((entry) => (
            <TableRow
              key={entry.weekday}
              data-testid={`bh-row-${getDayTestIdPrefix(entry.weekday)}`}
            >
              <TableCell rowHeader>{getBusinessHoursWeekdayLabel(entry.weekday)}</TableCell>
              <TableCell>{renderOpenControl(entry, { compact: true })}</TableCell>
              <TableCell className="align-top">{renderTimeControl(entry, 'opens')}</TableCell>
              <TableCell className="align-top">{renderTimeControl(entry, 'closes')}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

/** Edición simultánea: la precondición es la semana tal como se cargó (`[]` si no había). */
export function toExpectedBusinessHours(
  days: ReadonlyArray<BusinessHourDay>,
): ExpectedBusinessHour[] {
  return days.map(({ weekday, isOpen, opensAt, closesAt }) => ({
    weekday: weekday as ExpectedBusinessHour['weekday'],
    isOpen,
    opensAt,
    closesAt,
  }));
}

/** Por día: lo que la persona cambió frente a `base` se conserva; el resto toma lo vigente. */
export function keepEditedDays(
  base: BusinessHourDay[],
  draft: BusinessHourDay[],
  latest: BusinessHourDay[],
): BusinessHourDay[] {
  return latest.map((day) => {
    const mine = draft.find((entry) => entry.weekday === day.weekday);
    const was = base.find((entry) => entry.weekday === day.weekday);
    return mine && was && !areBusinessHoursEqual([was], [mine]) ? mine : day;
  });
}
