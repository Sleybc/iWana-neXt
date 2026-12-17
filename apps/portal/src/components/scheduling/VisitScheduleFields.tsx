// Campos de la sección «Visita» de «Nueva visita» (spec 2026-12-13 §5.4): tipo de trabajo, fecha,
// hora, duración, responsable de agenda y ubicación. Sirven al formulario de la página; la lógica
// de ventana operativa y horas elegibles es la de la agenda.
'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { Controller } from 'react-hook-form';
import type { UseFormReturn } from 'react-hook-form';
import { AlertTriangle, Clock3, Info } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  DatePicker,
  FormField,
  Input,
  SegmentedControl,
  Select,
} from '@iwana/ui';
import { WfmWorkType } from '@iwana/shared';
import type { EligibleAssignee } from '@/lib/api-client';
import { civilDayToPickerDate, pickerDateToCivilDay } from '@/lib/civil-day-picker';
import { WFM_WORK_TYPE_OPTIONS, buildTechnicianOptions } from './scheduling-ui';
import {
  QUICK_DURATION_OPTIONS,
  buildScheduleWindow,
  getScheduleTimeOptionsForWorkType,
  toLocalDateValue,
  toLocalTimeValue,
} from './schedule-event-time';
import { useAgendaTimeZone } from './agenda-zone';
import { ScheduleTimeField } from './ScheduleTimeField';
import { getOperatingWindowMessage, useOperatingWindow } from './useOperatingWindow';
import type { CreateTaskSchedulingValues } from './visit-create-schema';

export interface VisitScheduleFieldsProps {
  form: UseFormReturn<CreateTaskSchedulingValues>;
  technicians: EligibleAssignee[];
  disabled?: boolean;
}

/** `2026-12-17` → `17/12/2026`, como lo muestra el selector de fecha. */
function formatCivilDay(day: string): string {
  const [year, month, date] = day.split('-');
  return year && month && date ? `${date}/${month}/${year}` : day;
}

export function VisitScheduleFields({
  form,
  technicians,
  disabled = false,
}: VisitScheduleFieldsProps) {
  const timeZone = useAgendaTimeZone();
  const {
    register,
    control,
    watch,
    setValue,
    formState: { errors },
  } = form;

  const technicianOptions = useMemo(() => buildTechnicianOptions(technicians), [technicians]);

  const scheduleWorkType = watch('scheduleWorkType') || WfmWorkType.TECHNICAL_VISIT;
  const scheduledDateLocal = watch('scheduledDateLocal');
  const scheduledStartTimeLocal = watch('scheduledStartTimeLocal');
  const durationMinutes = watch('durationMinutes') || 60;
  const agendaResponsibleRefId = watch('agendaResponsibleRefId') || watch('responsibleRefId');

  const [durationMode, setDurationMode] = useState<'quick' | 'custom'>(() =>
    QUICK_DURATION_OPTIONS.some((option) => option.minutes === (watch('durationMinutes') || 60))
      ? 'quick'
      : 'custom',
  );
  const durationId = useId();

  const scheduleWindow = useMemo(
    () =>
      buildScheduleWindow(
        scheduledDateLocal ?? '',
        scheduledStartTimeLocal ?? '',
        durationMinutes,
        timeZone,
      ),
    [scheduledDateLocal, scheduledStartTimeLocal, durationMinutes, timeZone],
  );

  const { operatingWindow, operatingWindowError } = useOperatingWindow({
    workType: scheduleWorkType,
    dateLocal: scheduledDateLocal,
    technicianId: agendaResponsibleRefId || null,
  });
  const operatingWindowMessage = useMemo(
    () => getOperatingWindowMessage(operatingWindow),
    [operatingWindow],
  );
  const scheduleTimeOptions = useMemo(
    () => getScheduleTimeOptionsForWorkType(scheduleWorkType, operatingWindow, durationMinutes),
    [durationMinutes, operatingWindow, scheduleWorkType],
  );

  const durationHours = Math.floor(Math.max(durationMinutes, 0) / 60);
  const durationRemainderMinutes = Math.max(durationMinutes, 0) % 60;

  // Una hora que la ventana operativa ya no permite se reemplaza por la primera elegible.
  useEffect(() => {
    if (!scheduledStartTimeLocal) return;
    if (!scheduleTimeOptions.some((option) => option.value === scheduledStartTimeLocal)) {
      setValue('scheduledStartTimeLocal', scheduleTimeOptions[0]?.value ?? '', {
        shouldDirty: false,
        shouldValidate: true,
      });
    }
  }, [scheduleTimeOptions, scheduledStartTimeLocal, setValue]);

  const setDuration = (minutes: number) =>
    setValue('durationMinutes', minutes, { shouldDirty: true, shouldValidate: true });

  return (
    <>
      <Controller
        name="scheduleWorkType"
        control={control}
        render={({ field }) => (
          <Select
            id="schedule-event-type"
            label="Tipo de trabajo"
            required
            requiredIndicator
            value={field.value}
            options={WFM_WORK_TYPE_OPTIONS}
            disabled={disabled}
            onChange={(event) => field.onChange(event.target.value as WfmWorkType)}
            {...(errors.scheduleWorkType?.message
              ? { error: errors.scheduleWorkType.message }
              : {})}
          />
        )}
      />

      <Controller
        name="agendaResponsibleRefId"
        control={control}
        render={({ field }) => (
          <Select
            id="schedule-event-technician"
            label="Responsable de agenda"
            value={field.value || agendaResponsibleRefId}
            placeholder="Elige una persona"
            options={technicianOptions}
            disabled={disabled}
            onChange={(event) => field.onChange(event.target.value)}
            helperText="Quién atiende la visita en campo."
            {...(errors.agendaResponsibleRefId?.message
              ? { error: errors.agendaResponsibleRefId.message }
              : {})}
          />
        )}
      />

      <Controller
        name="scheduledDateLocal"
        control={control}
        render={({ field }) => (
          <DatePicker
            id="schedule-event-date"
            label="Fecha de visita"
            placeholder="Elige una fecha"
            requiredIndicator
            value={civilDayToPickerDate(field.value)}
            onChange={(date) => field.onChange(date ? pickerDateToCivilDay(date) : '')}
            onBlur={field.onBlur}
            disabled={disabled}
            {...(errors.scheduledDateLocal?.message
              ? { error: errors.scheduledDateLocal.message }
              : {})}
          />
        )}
      />

      <Controller
        name="scheduledStartTimeLocal"
        control={control}
        render={({ field }) => (
          <ScheduleTimeField
            id="schedule-event-time"
            label="Hora de llegada"
            required
            value={field.value ?? ''}
            placeholder="Elige una hora"
            options={scheduleTimeOptions}
            disabled={disabled}
            onValueChange={field.onChange}
            error={errors.scheduledStartTimeLocal?.message}
          />
        )}
      />

      {/* `min-w-0`: el grupo de duraciones no impone su ancho a la rejilla (390 px). */}
      <FormField
        label="Duración"
        required
        className="min-w-0 md:col-span-2"
        {...(errors.durationMinutes?.message ? { error: errors.durationMinutes.message } : {})}
      >
        <div
          id="schedule-event-duration"
          role="group"
          aria-label="Duración"
          tabIndex={-1}
          className="flex min-w-0 flex-wrap items-center gap-3 outline-none"
        >
          <SegmentedControl
            size="sm"
            wrap="scroll"
            aria-label="Tipo de duración"
            value={durationMode}
            disabled={disabled}
            onValueChange={(value) => setDurationMode(value === 'custom' ? 'custom' : 'quick')}
            options={[
              { value: 'quick', label: 'Rápida' },
              { value: 'custom', label: 'Personalizada' },
            ]}
          />
          {durationMode === 'quick' ? (
            <SegmentedControl
              size="sm"
              wrap="scroll"
              aria-label="Duración rápida"
              value={String(durationMinutes)}
              disabled={disabled}
              onValueChange={(value) => setDuration(Number(value))}
              options={QUICK_DURATION_OPTIONS.map((option) => ({
                value: String(option.minutes),
                label: option.label,
              }))}
            />
          ) : (
            <div className="grid w-full gap-4 md:grid-cols-2">
              <Input
                id={`${durationId}-hours`}
                type="number"
                min={0}
                max={12}
                label="Horas"
                value={String(durationHours)}
                disabled={disabled}
                onChange={(event) => {
                  const next = Number.parseInt(event.target.value || '0', 10);
                  const hours = Number.isNaN(next) ? 0 : Math.min(Math.max(next, 0), 12);
                  setDuration(hours * 60 + durationRemainderMinutes);
                }}
              />
              <Input
                id={`${durationId}-minutes`}
                type="number"
                min={0}
                max={45}
                step={15}
                label="Minutos"
                value={String(durationRemainderMinutes)}
                disabled={disabled}
                onChange={(event) => {
                  const next = Number.parseInt(event.target.value || '0', 10);
                  const minutes = Number.isNaN(next) ? 0 : Math.min(Math.max(next, 0), 45);
                  setDuration(durationHours * 60 + Math.round(minutes / 15) * 15);
                }}
              />
            </div>
          )}
        </div>
      </FormField>

      {/* Solo lectura: fecha y hora con el mismo formato local que «Fecha de visita» y «Hora de llegada». */}
      <Input
        id="schedule-event-end-preview"
        label="Termina"
        value={
          scheduleWindow
            ? `${formatCivilDay(toLocalDateValue(scheduleWindow.endAt, timeZone))} ${toLocalTimeValue(scheduleWindow.endAt, timeZone)}`
            : 'No disponible'
        }
        readOnly
        disabled
        containerClassName="md:col-span-2"
        startIcon={<Clock3 className="h-4 w-4" />}
        helperText="Se calcula a partir de la duración."
      />

      {scheduleWorkType === WfmWorkType.INSTALLATION && operatingWindowError ? (
        <Alert variant="warning" icon={<AlertTriangle />} live="polite" className="md:col-span-2">
          <AlertTitle>No fue posible resolver la ventana operativa</AlertTitle>
          <AlertDescription>{operatingWindowError}</AlertDescription>
        </Alert>
      ) : null}

      {scheduleWorkType === WfmWorkType.INSTALLATION &&
      !operatingWindowError &&
      operatingWindowMessage ? (
        <Alert
          variant={operatingWindow?.status === 'OPEN' ? 'neutral' : 'warning'}
          icon={operatingWindow?.status === 'OPEN' ? <Info /> : <AlertTriangle />}
          live="polite"
          className="md:col-span-2"
        >
          <AlertTitle>
            {operatingWindow?.status === 'OPEN' ? 'Ventana operativa aplicada' : 'Fecha cerrada'}
          </AlertTitle>
          <AlertDescription>{operatingWindowMessage}</AlertDescription>
        </Alert>
      ) : null}

      <Input
        id="schedule-event-address"
        label="Dirección"
        containerClassName="md:col-span-2"
        disabled={disabled}
        {...(errors.address?.message ? { error: errors.address.message } : {})}
        {...register('address')}
      />
      <Input
        id="schedule-event-municipality"
        label="Municipio"
        disabled={disabled}
        {...(errors.municipality?.message ? { error: errors.municipality.message } : {})}
        {...register('municipality')}
      />
      <Input
        id="schedule-event-sector"
        label="Sector o barrio"
        disabled={disabled}
        {...(errors.sector?.message ? { error: errors.sector.message } : {})}
        {...register('sector')}
      />
      <Input
        id="schedule-event-coordinates"
        label="Coordenadas (opcional)"
        helperText="Latitud y longitud separadas por coma."
        containerClassName="md:col-span-2"
        disabled={disabled}
        {...(errors.coordinates?.message ? { error: errors.coordinates.message } : {})}
        {...register('coordinates')}
      />
    </>
  );
}
