'use client';

import { FormField, TimePicker } from '@iwana/ui';
import type { TimeOption } from './schedule-event-time';

/** Último valor elegible de un día completo con paso de 15 min (sin el 23:59 del primitive). */
const LAST_STEP_OF_DAY = '23:45';

interface ScheduleTimeFieldProps {
  id: string;
  label: string;
  value: string;
  onValueChange: (next: string) => void;
  /**
   * Horas que la ventana operativa deja elegir (`getScheduleTimeOptionsForWorkType`): su primera y
   * última opción son el `min` y el `max`. Sin ella rige el día completo; con una lista vacía
   * (ventana cerrada) el campo queda deshabilitado.
   */
  options?: readonly TimeOption[] | undefined;
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  error?: string | undefined;
  /** Pinta el asterisco de obligatorio junto a la etiqueta. */
  required?: boolean | undefined;
}

/** Hora de la Agenda: `TimePicker` con paso de 15 min (contrato DS §3.19 y §3.41.2). */
export function ScheduleTimeField({
  id,
  label,
  value,
  onValueChange,
  options,
  placeholder,
  disabled = false,
  error,
  required = false,
}: ScheduleTimeFieldProps) {
  const closed = options !== undefined && options.length === 0;
  return (
    <FormField label={label} required={required} {...(error ? { error } : {})}>
      <TimePicker
        id={id}
        value={value}
        step={15}
        min={options?.[0]?.value ?? '00:00'}
        max={options?.[options.length - 1]?.value ?? LAST_STEP_OF_DAY}
        placeholder={placeholder}
        disabled={disabled || closed}
        invalid={Boolean(error)}
        onValueChange={onValueChange}
      />
    </FormField>
  );
}
