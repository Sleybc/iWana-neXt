'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Checkbox,
  DatePicker,
  Input,
  ListRow,
  Select,
  Textarea,
} from '@iwana/ui';
import { WfmWorkType, WorkOrderPriority, WorkOrderSourceContext } from '@iwana/shared';
import { AlertTriangle, CircleAlert, Clock3, Info } from 'lucide-react';
import type {
  CreateWfmScheduleEventDto,
  EligibleAssignee,
  WfmScheduleRecommendation,
  WfmScheduleRecommendationRequestDto,
} from '@/lib/api-client';
import {
  WORK_ORDER_PRIORITY_OPTIONS,
  WORK_ORDER_SOURCE_CONTEXT_OPTIONS,
  WFM_WORK_TYPE_OPTIONS,
  buildTechnicianOptions,
  filterRecommendationCandidateUsers,
  filterOperationalTechnicians,
  getTechnicianDisplayName,
  toIsoFromDatetimeLocal,
} from './scheduling-ui';
import {
  QUICK_DURATION_OPTIONS,
  buildDefaultScheduleStart,
  buildScheduleWindow,
  deriveDurationMinutes,
  getDefaultDurationForWorkType,
  getScheduleTimeOptionsForWorkType,
  isScheduleStartInPast,
  isScheduleWindowAllowedForWorkType,
  SCHEDULE_PAST_NOT_ALLOWED_MESSAGE,
  toLocalDateValue,
  toLocalTimeValue,
} from './schedule-event-time';
import { civilDayToPickerDate, pickerDateToCivilDay } from '@/lib/civil-day-picker';
import { useAgendaTimeZone } from './agenda-zone';
import { ScheduleTimeField } from './ScheduleTimeField';
import { getOperatingWindowMessage, useOperatingWindow } from './useOperatingWindow';

const optionalUuidField = z
  .string()
  .trim()
  .optional()
  .or(z.literal(''))
  .refine(
    (value) => !value || z.string().guid().safeParse(value).success,
    'Ingresa un identificador válido.',
  );

const coordinatesField = z
  .string()
  .trim()
  .optional()
  .or(z.literal(''))
  .refine((value) => {
    if (!value) return true;
    const parts = value.split(',').map((s) => s.trim());
    if (parts.length !== 2) return false;
    const [latStr, lngStr] = parts;
    const lat = Number(latStr);
    const lng = Number(lngStr);
    return (
      Number.isFinite(lat) &&
      lat >= -90 &&
      lat <= 90 &&
      Number.isFinite(lng) &&
      lng >= -180 &&
      lng <= 180
    );
  }, 'Ingresa coordenadas válidas (latitud, longitud) — ej: 4.7110, -74.0721');

function parseCoordinates(value: string | undefined): {
  latitude: number | null;
  longitude: number | null;
} {
  if (!value?.trim()) {
    return { latitude: null, longitude: null };
  }

  const parts = value.split(',').map((s) => s.trim());
  if (parts.length !== 2) {
    return { latitude: null, longitude: null };
  }

  const lat = Number(parts[0]);
  const lng = Number(parts[1]);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { latitude: null, longitude: null };
  }

  return { latitude: lat, longitude: lng };
}

function formatRecommendationRange(
  recommendation: WfmScheduleRecommendation,
  timeZone: string,
): string {
  return `${toLocalDateValue(recommendation.scheduledStartAt, timeZone)} ${toLocalTimeValue(
    recommendation.scheduledStartAt,
    timeZone,
  )} - ${toLocalTimeValue(recommendation.scheduledEndAt, timeZone)}`;
}

/** El esquema depende de la zona: la ventana de la visita se valida en la hora de la empresa. */
const createScheduleEventFormSchema = (timeZone: string) =>
  z
    .object({
      type: z.nativeEnum(WfmWorkType, {
        error: (issue) =>
          issue.input === undefined ? 'Selecciona un tipo de trabajo.' : undefined,
      }),
      title: z
        .string()
        .trim()
        .min(1, 'El título es obligatorio.')
        .max(160, 'Máximo 160 caracteres.'),
      description: z
        .string()
        .trim()
        .max(500, 'Máximo 500 caracteres.')
        .optional()
        .or(z.literal('')),
      scheduledDateLocal: z.string().min(1, 'Selecciona la fecha de visita.'),
      scheduledStartTimeLocal: z.string().min(1, 'Selecciona la hora de llegada.'),
      durationMinutes: z.coerce
        .number<number>({ error: 'Ingresa una duración válida.' })
        .int('Ingresa una duración válida.')
        .min(15, 'La duración mínima es de 15 minutos.')
        .max(12 * 60, 'La duración máxima es de 12 horas.'),
      assignedUserId: z.string().guid('Selecciona un responsable válido.'),
      address: z.string().trim().max(255, 'Máximo 255 caracteres.').optional().or(z.literal('')),
      municipality: z
        .string()
        .trim()
        .max(120, 'Máximo 120 caracteres.')
        .optional()
        .or(z.literal('')),
      sector: z.string().trim().max(120, 'Máximo 120 caracteres.').optional().or(z.literal('')),
      coordinates: coordinatesField,
      expedienteId: optionalUuidField,
      subscriberId: optionalUuidField,
      ticketId: z.string().trim().max(160, 'Máximo 160 caracteres.').optional().or(z.literal('')),
      contractId: optionalUuidField,
      createWorkOrder: z.boolean(),
      workOrderSummary: z
        .string()
        .trim()
        .max(200, 'Máximo 200 caracteres.')
        .optional()
        .or(z.literal('')),
      workOrderNotes: z
        .string()
        .trim()
        .max(500, 'Máximo 500 caracteres.')
        .optional()
        .or(z.literal('')),
      workOrderPriority: z.nativeEnum(WorkOrderPriority),
      workOrderType: z.union([z.nativeEnum(WfmWorkType), z.literal('')]),
      workOrderSourceContext: z.nativeEnum(WorkOrderSourceContext),
      workOrderSourceRef: z
        .string()
        .trim()
        .max(160, 'Máximo 160 caracteres.')
        .optional()
        .or(z.literal('')),
    })
    .superRefine((values, ctx) => {
      const scheduleWindow = buildScheduleWindow(
        values.scheduledDateLocal,
        values.scheduledStartTimeLocal,
        values.durationMinutes,
        timeZone,
      );

      if (!scheduleWindow) {
        return;
      }

      if (scheduleWindow.endAt.getTime() <= scheduleWindow.startAt.getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['durationMinutes'],
          message: 'La hora de fin debe ser posterior al inicio.',
        });
      }

      if (values.createWorkOrder && !values.workOrderSummary?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['workOrderSummary'],
          message: 'Resume la orden de trabajo asociada.',
        });
      }
    });

type ScheduleEventFormValues = z.infer<ReturnType<typeof createScheduleEventFormSchema>>;

export type ScheduleEventFormInitialValues = Partial<ScheduleEventFormValues>;

interface ScheduleEventFormProps {
  technicians: EligibleAssignee[];
  onSubmit: (payload: CreateWfmScheduleEventDto) => Promise<void>;
  onFindRecommendations?: (
    payload: WfmScheduleRecommendationRequestDto,
  ) => Promise<WfmScheduleRecommendation[]>;
  onCancel: () => void;
  isSubmitting: boolean;
  error: string | null;
  expedienteDisplayLabel?: string | undefined;
  workOrderSourceRefDisplayLabel?: string | undefined;
  initialValues?: ScheduleEventFormInitialValues | undefined;
  lockOperationalFlow?: boolean | undefined;
  isManualFlow?: boolean | undefined;
}

function buildDefaultFormValues(timeZone: string): ScheduleEventFormValues {
  const startDefaults = buildDefaultScheduleStart(1, timeZone);

  return {
    type: WfmWorkType.TECHNICAL_VISIT,
    title: '',
    description: '',
    scheduledDateLocal: startDefaults.scheduledDateLocal,
    scheduledStartTimeLocal: startDefaults.scheduledStartTimeLocal,
    durationMinutes: 60,
    assignedUserId: '',
    address: '',
    municipality: '',
    sector: '',
    coordinates: '',
    expedienteId: '',
    subscriberId: '',
    ticketId: '',
    contractId: '',
    createWorkOrder: false,
    workOrderSummary: '',
    workOrderNotes: '',
    workOrderPriority: WorkOrderPriority.NORMAL,
    workOrderType: '',
    workOrderSourceContext: WorkOrderSourceContext.MANUAL,
    workOrderSourceRef: '',
  };
}

function buildResolvedFormValues(
  timeZone: string,
  initialValues?: ScheduleEventFormInitialValues | undefined,
): ScheduleEventFormValues {
  const mergedValues = { ...buildDefaultFormValues(timeZone), ...initialValues };

  if (typeof initialValues?.durationMinutes !== 'number') {
    mergedValues.durationMinutes = getDefaultDurationForWorkType(mergedValues.type);
  }

  return mergedValues;
}

export function ScheduleEventForm({
  technicians,
  onSubmit,
  onFindRecommendations,
  onCancel,
  isSubmitting,
  error,
  expedienteDisplayLabel,
  workOrderSourceRefDisplayLabel,
  initialValues,
  lockOperationalFlow,
  isManualFlow = false,
}: ScheduleEventFormProps) {
  const timeZone = useAgendaTimeZone();
  const scheduleEventFormSchema = useMemo(
    () => createScheduleEventFormSchema(timeZone),
    [timeZone],
  );
  const technicianOptions = useMemo(() => buildTechnicianOptions(technicians), [technicians]);
  const operationalTechnicians = useMemo(
    () => filterOperationalTechnicians(technicians),
    [technicians],
  );
  const recommendationCandidates = useMemo(
    () => filterRecommendationCandidateUsers(technicians),
    [technicians],
  );
  const defaultValues = useMemo(
    () => buildResolvedFormValues(timeZone, initialValues),
    [initialValues, timeZone],
  );

  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    setError,
    setValue,
    clearErrors,
    formState: { errors },
  } = useForm<ScheduleEventFormValues>({
    resolver: zodResolver(scheduleEventFormSchema),
    defaultValues,
  });

  useEffect(() => {
    reset(defaultValues);
  }, [defaultValues, reset]);

  const createWorkOrder = watch('createWorkOrder');
  const type = watch('type');
  const scheduledDateLocal = watch('scheduledDateLocal');
  const scheduledStartTimeLocal = watch('scheduledStartTimeLocal');
  const durationMinutes = watch('durationMinutes');
  const municipality = watch('municipality');
  const sector = watch('sector');
  const coordinates = watch('coordinates');
  const assignedUserId = watch('assignedUserId');
  const [recommendations, setRecommendations] = useState<WfmScheduleRecommendation[]>([]);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  const [isLoadingRecommendations, setIsLoadingRecommendations] = useState(false);
  const [durationMode, setDurationMode] = useState<'quick' | 'custom'>(() =>
    QUICK_DURATION_OPTIONS.some((option) => option.minutes === defaultValues.durationMinutes)
      ? 'quick'
      : 'custom',
  );
  const durationInputId = useId();
  const scheduleWindow = useMemo(
    () =>
      buildScheduleWindow(scheduledDateLocal, scheduledStartTimeLocal, durationMinutes, timeZone),
    [scheduledDateLocal, scheduledStartTimeLocal, durationMinutes, timeZone],
  );
  const { operatingWindow, isLoadingOperatingWindow, operatingWindowError } = useOperatingWindow({
    workType: type,
    dateLocal: scheduledDateLocal,
    technicianId: assignedUserId || null,
  });
  const operatingWindowMessage = useMemo(
    () => getOperatingWindowMessage(operatingWindow),
    [operatingWindow],
  );
  const scheduleTimeOptions = useMemo(
    () => getScheduleTimeOptionsForWorkType(type, operatingWindow, durationMinutes),
    [durationMinutes, operatingWindow, type],
  );
  const durationHours = Math.floor(Math.max(durationMinutes || 0, 0) / 60);
  const durationRemainderMinutes = Math.max(durationMinutes || 0, 0) % 60;

  useEffect(() => {
    setDurationMode(
      QUICK_DURATION_OPTIONS.some((option) => option.minutes === defaultValues.durationMinutes)
        ? 'quick'
        : 'custom',
    );
  }, [defaultValues.durationMinutes]);

  useEffect(() => {
    if (!scheduledStartTimeLocal) {
      return;
    }

    if (!scheduleTimeOptions.some((option) => option.value === scheduledStartTimeLocal)) {
      const fallbackTime = scheduleTimeOptions[0]?.value ?? '';

      if (fallbackTime || scheduledStartTimeLocal) {
        setValue('scheduledStartTimeLocal', fallbackTime, {
          shouldDirty: false,
          shouldValidate: true,
        });
      }
    }
  }, [scheduleTimeOptions, scheduledStartTimeLocal, setValue]);

  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={handleSubmit(async (values) => {
        const scheduleValues = buildScheduleWindow(
          values.scheduledDateLocal,
          values.scheduledStartTimeLocal,
          values.durationMinutes,
          timeZone,
        );
        const { latitude, longitude } = parseCoordinates(values.coordinates);
        const sector = values.sector?.trim();
        const expedienteId = values.expedienteId?.trim();
        const subscriberId = values.subscriberId?.trim();
        const contractId = values.contractId?.trim();
        const workOrderSummary = values.workOrderSummary?.trim();

        if (!scheduleValues) {
          return;
        }

        if (
          !isScheduleWindowAllowedForWorkType(
            values.type,
            scheduleValues,
            operatingWindow,
            timeZone,
          )
        ) {
          setError('scheduledStartTimeLocal', {
            type: 'validate',
            message:
              operatingWindowMessage ??
              operatingWindowError ??
              'La fecha seleccionada no tiene una ventana operativa disponible.',
          });
          return;
        }

        if (isScheduleStartInPast(scheduleValues.startAt)) {
          setError('scheduledStartTimeLocal', {
            type: 'validate',
            message: SCHEDULE_PAST_NOT_ALLOWED_MESSAGE,
          });
          return;
        }

        clearErrors('scheduledStartTimeLocal');

        const payload: CreateWfmScheduleEventDto = {
          type: values.type,
          title: values.title.trim(),
          scheduledStartAt: scheduleValues.startAt.toISOString(),
          scheduledEndAt: scheduleValues.endAt.toISOString(),
          assignedUserId: values.assignedUserId,
        };

        if (values.description?.trim()) payload.description = values.description.trim();
        if (values.address?.trim()) payload.address = values.address.trim();
        if (values.municipality?.trim()) payload.municipality = values.municipality.trim();
        if (sector) payload.sector = sector;
        if (latitude !== null) payload.latitude = latitude;
        if (longitude !== null) payload.longitude = longitude;
        if (expedienteId) payload.expedienteId = expedienteId;
        if (subscriberId) payload.subscriberId = subscriberId;
        if (values.ticketId?.trim()) payload.ticketId = values.ticketId.trim();
        if (contractId) payload.contractId = contractId;

        if (values.createWorkOrder) {
          payload.workOrder = {
            summary: workOrderSummary ?? '',
            priority: values.workOrderPriority,
            sourceContext: values.workOrderSourceContext,
          };

          if (values.workOrderType) {
            payload.workOrder.type = values.workOrderType;
          }
          if (values.workOrderNotes?.trim()) {
            payload.workOrder.notes = values.workOrderNotes.trim();
          }
          if (values.workOrderSourceRef?.trim()) {
            payload.workOrder.sourceRef = values.workOrderSourceRef.trim();
          }
        }

        await onSubmit(payload);
      })}
    >
      {error && (
        <Alert variant="error" icon={<CircleAlert />} live="polite">
          <AlertTitle>No fue posible crear la visita</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {isManualFlow && (
        <Alert variant="neutral" icon={<Info />} live="polite">
          <AlertTitle>Solicitud manual de visita</AlertTitle>
          <AlertDescription>
            Usa este flujo solo cuando la visita no proviene de una oportunidad, mesa de ayuda o
            tareas.
          </AlertDescription>
        </Alert>
      )}

      <section className="space-y-4 rounded-2xl border border-line bg-white p-4 dark:border-dark-border dark:bg-dark-surface-2">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-iwana-primary dark:text-white">
            {isManualFlow ? 'Visita manual' : 'Tarea'}
          </h3>
          <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {isManualFlow
              ? 'Confirma técnico, franja y contexto operativo de la visita excepcional.'
              : 'Describe qué se va a realizar en campo y con qué tipo de trabajo.'}
          </p>
        </div>

        <Controller
          name="type"
          control={control}
          render={({ field }) => (
            <Select
              id="schedule-event-type"
              label="Tipo de trabajo"
              value={field.value}
              options={WFM_WORK_TYPE_OPTIONS}
              onChange={(event) => field.onChange(event.target.value as WfmWorkType)}
              disabled={isSubmitting}
              {...(errors.type?.message ? { error: errors.type.message } : {})}
            />
          )}
        />

        <Input
          id="schedule-event-title"
          label="Título operativo"
          error={errors.title?.message}
          disabled={isSubmitting}
          {...register('title')}
        />

        <Textarea
          id="schedule-event-description"
          label="Descripción"
          rows={4}
          disabled={isSubmitting}
          {...(errors.description?.message ? { error: errors.description.message } : {})}
          {...register('description')}
        />
      </section>

      <section className="space-y-4 rounded-2xl border border-line bg-iwana-surface-soft p-4 dark:border-dark-border dark:bg-dark-surface-3">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-iwana-primary dark:text-white">Programación</h3>
          <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Define cuándo inicia la visita y cuánto tiempo ocupará la cuadrilla.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Controller
            name="scheduledDateLocal"
            control={control}
            render={({ field }) => (
              <DatePicker
                id="schedule-event-date"
                label="Fecha de visita"
                requiredIndicator
                value={civilDayToPickerDate(field.value)}
                onChange={(date) => field.onChange(date ? pickerDateToCivilDay(date) : '')}
                onBlur={field.onBlur}
                disabled={isSubmitting}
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
                value={field.value}
                placeholder="Selecciona una hora"
                options={scheduleTimeOptions}
                onValueChange={field.onChange}
                disabled={isSubmitting}
                error={errors.scheduledStartTimeLocal?.message}
              />
            )}
          />
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
                Duración estimada
              </p>
              <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Duración rápida o personalizada.
              </p>
            </div>

            <div className="flex items-center gap-2 rounded-2xl border border-line bg-white p-1 dark:border-dark-border-2 dark:bg-dark-surface-2">
              <Button
                type="button"
                variant={durationMode === 'quick' ? 'primary' : 'ghost'}
                size="sm"
                aria-pressed={durationMode === 'quick'}
                disabled={isSubmitting}
                onClick={() => setDurationMode('quick')}
              >
                Duración rápida
              </Button>
              <Button
                type="button"
                variant={durationMode === 'custom' ? 'primary' : 'ghost'}
                size="sm"
                aria-pressed={durationMode === 'custom'}
                disabled={isSubmitting}
                onClick={() => setDurationMode('custom')}
              >
                Personalizada
              </Button>
            </div>
          </div>

          {durationMode === 'quick' ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Duración rápida">
              {QUICK_DURATION_OPTIONS.map((option) => {
                const isActive = durationMinutes === option.minutes;

                return (
                  <Button
                    key={option.minutes}
                    type="button"
                    variant={isActive ? 'primary' : 'secondary'}
                    size="sm"
                    aria-pressed={isActive}
                    disabled={isSubmitting}
                    onClick={() => {
                      setValue('durationMinutes', option.minutes, {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                    }}
                  >
                    {option.label}
                  </Button>
                );
              })}
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              <Input
                id={`${durationInputId}-hours`}
                type="number"
                min={0}
                max={12}
                step={1}
                label="Horas"
                value={String(durationHours)}
                disabled={isSubmitting}
                onChange={(event) => {
                  const nextHours = Number.parseInt(event.target.value || '0', 10);
                  const safeHours = Number.isNaN(nextHours)
                    ? 0
                    : Math.min(Math.max(nextHours, 0), 12);
                  setValue('durationMinutes', safeHours * 60 + durationRemainderMinutes, {
                    shouldDirty: true,
                    shouldValidate: true,
                  });
                }}
              />
              <Input
                id={`${durationInputId}-minutes`}
                type="number"
                min={0}
                max={45}
                step={15}
                label="Minutos"
                value={String(durationRemainderMinutes)}
                disabled={isSubmitting}
                onChange={(event) => {
                  const nextMinutes = Number.parseInt(event.target.value || '0', 10);
                  const normalizedMinutes = Number.isNaN(nextMinutes)
                    ? 0
                    : Math.min(Math.max(nextMinutes, 0), 45);
                  const roundedMinutes = Math.round(normalizedMinutes / 15) * 15;
                  setValue('durationMinutes', durationHours * 60 + roundedMinutes, {
                    shouldDirty: true,
                    shouldValidate: true,
                  });
                }}
              />
            </div>
          )}

          {errors.durationMinutes?.message && (
            <p
              className="text-xs text-error-700 dark:text-error-400"
              role="alert"
              id="schedule-duration-error"
            >
              {errors.durationMinutes.message}
            </p>
          )}
        </div>

        <Input
          id="schedule-event-end-preview"
          label="Termina"
          value={
            scheduleWindow
              ? `${toLocalDateValue(scheduleWindow.endAt, timeZone)} ${toLocalTimeValue(scheduleWindow.endAt, timeZone)}`
              : 'No disponible'
          }
          readOnly
          disabled={isSubmitting}
          startIcon={<Clock3 className="h-4 w-4" />}
          helperText="Se calcula automáticamente a partir de la hora de llegada y la duración estimada."
        />

        {type === WfmWorkType.INSTALLATION && operatingWindowError && (
          <Alert variant="warning" icon={<AlertTriangle />} live="polite">
            <AlertTitle>No fue posible resolver la ventana operativa</AlertTitle>
            <AlertDescription>{operatingWindowError}</AlertDescription>
          </Alert>
        )}

        {type === WfmWorkType.INSTALLATION && !operatingWindowError && operatingWindowMessage && (
          <Alert
            variant={operatingWindow?.status === 'OPEN' ? 'neutral' : 'warning'}
            icon={operatingWindow?.status === 'OPEN' ? <Info /> : <AlertTriangle />}
            live="polite"
          >
            <AlertTitle>
              {operatingWindow?.status === 'OPEN'
                ? 'Ventana operativa aplicada'
                : 'Fecha cerrada para programación'}
            </AlertTitle>
            <AlertDescription>{operatingWindowMessage}</AlertDescription>
          </Alert>
        )}

        {type === WfmWorkType.INSTALLATION && isLoadingOperatingWindow && (
          <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Resolviendo la ventana operativa configurada para la fecha seleccionada...
          </p>
        )}
      </section>

      <section className="space-y-4 rounded-2xl border border-line bg-white p-4 dark:border-dark-border dark:bg-dark-surface-2">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-iwana-primary dark:text-white">
            Persona asignada
          </h3>
          <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Define quién atenderá la tarea según disponibilidad y tipo de visita.
          </p>
        </div>

        <Controller
          name="assignedUserId"
          control={control}
          render={({ field }) => (
            <Select
              id="schedule-event-technician"
              label="Responsable"
              value={field.value}
              placeholder="Selecciona una persona"
              options={technicianOptions}
              onChange={(event) => field.onChange(event.target.value)}
              disabled={isSubmitting}
              {...(errors.assignedUserId?.message ? { error: errors.assignedUserId.message } : {})}
            />
          )}
        />
      </section>

      {onFindRecommendations && (
        <section className="space-y-4 rounded-2xl border border-line bg-white p-4 dark:border-dark-border dark:bg-dark-surface-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-iwana-secondary-700 dark:text-iwana-secondary-400">
                Asistente de agenda
              </p>
              <h3 className="text-sm font-semibold text-iwana-primary dark:text-white">
                Mejor franja por zona y ruta
              </h3>
              <p className="max-w-2xl text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Busca franjas libres y prioriza recursos operativos con tareas cercanas por
                municipio, sector/vereda y coordenadas.
              </p>
            </div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={isLoadingRecommendations}
              disabled={
                isSubmitting ||
                isLoadingRecommendations ||
                recommendationCandidates.length === 0 ||
                (type === WfmWorkType.INSTALLATION && operatingWindow?.status === 'CLOSED')
              }
              onClick={async () => {
                if (!scheduledDateLocal) {
                  setRecommendationError('Selecciona una fecha para buscar disponibilidad.');
                  return;
                }

                if (
                  type === WfmWorkType.INSTALLATION &&
                  (operatingWindow?.status === 'CLOSED' || operatingWindowError)
                ) {
                  setRecommendationError(
                    operatingWindowMessage ??
                      operatingWindowError ??
                      'La fecha seleccionada no tiene una ventana operativa disponible.',
                  );
                  return;
                }

                if (!Number.isFinite(durationMinutes) || durationMinutes < 15) {
                  setRecommendationError('Define una duración válida antes de buscar franjas.');
                  return;
                }

                const { latitude: parsedLatitude, longitude: parsedLongitude } =
                  parseCoordinates(coordinates);

                if (coordinates?.trim() && parsedLatitude === null) {
                  setRecommendationError('Corrige las coordenadas antes de buscar franjas.');
                  return;
                }

                setIsLoadingRecommendations(true);
                setRecommendationError(null);

                try {
                  const result = await onFindRecommendations({
                    workType: type,
                    durationMinutes,
                    windowStartAt: toIsoFromDatetimeLocal(`${scheduledDateLocal}T00:00`, timeZone),
                    windowEndAt: toIsoFromDatetimeLocal(`${scheduledDateLocal}T23:59`, timeZone),
                    candidateUserIds: recommendationCandidates.map((technician) => technician.id),
                    municipality: municipality?.trim() || null,
                    sector: sector?.trim() || null,
                    latitude: parsedLatitude,
                    longitude: parsedLongitude,
                    maxResults: 8,
                  });

                  setRecommendations(result);
                  if (result.length === 0) {
                    setRecommendationError(
                      operatingWindowMessage && operatingWindow?.status === 'CLOSED'
                        ? operatingWindowMessage
                        : 'No encontramos una franja libre dentro de la ventana operativa configurada.',
                    );
                  }
                } catch {
                  setRecommendationError('No fue posible calcular recomendaciones de agenda.');
                } finally {
                  setIsLoadingRecommendations(false);
                }
              }}
            >
              Buscar horarios sugeridos
            </Button>
          </div>

          {recommendationError && (
            <Alert variant="warning" icon={<AlertTriangle />} live="polite">
              <AlertTitle>Sin recomendación aplicable</AlertTitle>
              <AlertDescription>{recommendationError}</AlertDescription>
            </Alert>
          )}

          {recommendations.length > 0 && (
            <div className="grid gap-3 md:grid-cols-2">
              {recommendations.map((recommendation) => {
                const technician = technicians.find(
                  (item) => item.id === recommendation.technicianId,
                );
                const isSelected = assignedUserId === recommendation.technicianId;

                return (
                  <ListRow
                    key={`${recommendation.technicianId}-${recommendation.scheduledStartAt}`}
                    selected={
                      isSelected &&
                      scheduledStartTimeLocal ===
                        toLocalTimeValue(recommendation.scheduledStartAt, timeZone)
                    }
                    onClick={() => {
                      const startAt = new Date(recommendation.scheduledStartAt);
                      setValue('assignedUserId', recommendation.technicianId, {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                      setValue('scheduledDateLocal', toLocalDateValue(startAt, timeZone), {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                      setValue('scheduledStartTimeLocal', toLocalTimeValue(startAt, timeZone), {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                    }}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium text-iwana-primary dark:text-white">
                          {technician
                            ? getTechnicianDisplayName(technician)
                            : 'Responsable no disponible'}
                        </p>
                        <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                          {formatRecommendationRange(recommendation, timeZone)}
                        </p>
                      </div>
                      <Badge variant="lime">{recommendation.score} pts</Badge>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {recommendation.labels.map((label) => (
                        <Badge key={label} variant="neutral">
                          {label}
                        </Badge>
                      ))}
                    </div>
                    <p className="mt-3 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      {recommendation.distanceKm !== null
                        ? `Referencia cercana a ${recommendation.distanceKm} km.`
                        : 'Recomendación basada en disponibilidad, carga y horario.'}
                    </p>
                  </ListRow>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section className="space-y-4 rounded-2xl border border-line bg-white p-4 dark:border-dark-border dark:bg-dark-surface-2">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-iwana-primary dark:text-white">Ubicación</h3>
          <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Registra dirección y referencias geográficas para facilitar la visita.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Input
            id="schedule-event-address"
            label="Dirección"
            error={errors.address?.message}
            disabled={isSubmitting}
            {...register('address')}
          />
          <Input
            id="schedule-event-municipality"
            label="Municipio"
            error={errors.municipality?.message}
            disabled={isSubmitting}
            {...register('municipality')}
          />
          <Input
            id="schedule-event-sector"
            label="Sector / vereda"
            error={errors.sector?.message}
            disabled={isSubmitting}
            {...register('sector')}
          />
        </div>

        <Input
          id="schedule-event-coordinates"
          label="Coordenadas"
          placeholder="4.7110, -74.0721"
          helperText="Latitud y longitud separadas por coma"
          error={errors.coordinates?.message}
          disabled={isSubmitting}
          {...register('coordinates')}
        />
      </section>

      <section className="space-y-4 rounded-2xl border border-line bg-white p-4 dark:border-dark-border dark:bg-dark-surface-2">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-iwana-primary dark:text-white">
            Datos relacionados
          </h3>
          <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Vincula ticket, contrato, oportunidad y otros datos para continuidad operativa.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Input
            id="schedule-event-ticket"
            label="Ticket o referencia"
            error={errors.ticketId?.message}
            disabled={isSubmitting || Boolean(lockOperationalFlow)}
            {...register('ticketId')}
          />
          <Input
            id="schedule-event-contract"
            label="Contrato"
            helperText="Identificador opcional del contrato vinculado."
            error={errors.contractId?.message}
            disabled={isSubmitting}
            {...register('contractId')}
          />
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {expedienteDisplayLabel ? (
            <>
              <input type="hidden" {...register('expedienteId')} />
              <Input
                id="schedule-event-expediente"
                label="Oportunidad"
                helperText="Referencia corta de la oportunidad. El vínculo interno conserva el identificador real."
                value={expedienteDisplayLabel}
                readOnly
                disabled={isSubmitting}
              />
            </>
          ) : (
            <Input
              id="schedule-event-expediente"
              label="Oportunidad"
              helperText="Identificador opcional de la oportunidad."
              error={errors.expedienteId?.message}
              disabled={isSubmitting}
              {...register('expedienteId')}
            />
          )}
          <Input
            id="schedule-event-subscriber"
            label="Suscriptor"
            helperText="Identificador opcional del suscriptor vinculado."
            error={errors.subscriberId?.message}
            disabled={isSubmitting}
            {...register('subscriberId')}
          />
        </div>

        <Checkbox
          disabled={isSubmitting || Boolean(lockOperationalFlow)}
          label={
            <>
              <span className="block font-medium text-iwana-primary dark:text-white">
                Crear orden de trabajo asociada
              </span>
              <span className="mt-1 block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Crea una orden de trabajo para dar continuidad operativa a la visita.
              </span>
            </>
          }
          {...register('createWorkOrder')}
        />

        {createWorkOrder && (
          <div className="space-y-4 rounded-2xl border border-line bg-iwana-surface-soft p-4 dark:border-dark-border dark:bg-dark-surface-3">
            <div className="grid gap-4 md:grid-cols-2">
              <Controller
                name="workOrderPriority"
                control={control}
                render={({ field }) => (
                  <Select
                    id="schedule-work-order-priority"
                    label="Prioridad"
                    value={field.value}
                    options={WORK_ORDER_PRIORITY_OPTIONS}
                    onChange={(event) => field.onChange(event.target.value as WorkOrderPriority)}
                    disabled={isSubmitting}
                  />
                )}
              />
              <Controller
                name="workOrderType"
                control={control}
                render={({ field }) => (
                  <Select
                    id="schedule-work-order-type"
                    label="Tipo de orden"
                    value={field.value}
                    placeholder="Heredar de la visita"
                    options={WFM_WORK_TYPE_OPTIONS}
                    onChange={(event) => field.onChange(event.target.value as WfmWorkType | '')}
                    disabled={isSubmitting}
                  />
                )}
              />
            </div>

            <Controller
              name="workOrderSourceContext"
              control={control}
              render={({ field }) => (
                <Select
                  id="schedule-work-order-source-context"
                  label="Origen"
                  value={field.value}
                  options={WORK_ORDER_SOURCE_CONTEXT_OPTIONS}
                  onChange={(event) => field.onChange(event.target.value as WorkOrderSourceContext)}
                  disabled={isSubmitting}
                />
              )}
            />

            <Input
              id="schedule-work-order-summary"
              label="Resumen operativo"
              error={errors.workOrderSummary?.message}
              disabled={isSubmitting}
              {...register('workOrderSummary')}
            />
            {workOrderSourceRefDisplayLabel ? (
              <>
                <input type="hidden" {...register('workOrderSourceRef')} />
                <Input
                  id="schedule-work-order-source-ref"
                  label="Referencia de origen"
                  helperText="Referencia corta visible del origen. El vínculo interno conserva el identificador real."
                  value={workOrderSourceRefDisplayLabel}
                  readOnly
                  disabled={isSubmitting}
                />
              </>
            ) : (
              <Input
                id="schedule-work-order-source-ref"
                label="Referencia de origen"
                error={errors.workOrderSourceRef?.message}
                disabled={isSubmitting}
                {...register('workOrderSourceRef')}
              />
            )}

            <Textarea
              id="schedule-work-order-notes"
              label="Notas internas"
              rows={3}
              disabled={isSubmitting}
              {...register('workOrderNotes')}
            />
          </div>
        )}
      </section>

      <div className="flex justify-end gap-3">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={isSubmitting}>
          Cancelar
        </Button>
        <Button type="submit" loading={isSubmitting}>
          Crear tarea
        </Button>
      </div>
    </form>
  );
}
