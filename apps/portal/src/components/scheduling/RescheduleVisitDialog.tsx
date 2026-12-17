'use client';

// «Reagendar visita» (spec 2026-12-17-reagendar-visitas-ux-spec §3 y §4): `Dialog md` con fecha,
// hora de llegada, duración, «Termina», responsable y motivo. Nunca guarda solo: el arrastre y el
// teclado traen sus valores en `proposal` y el motivo sigue siendo obligatorio.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Controller, useForm, type FieldErrors, type Resolver } from 'react-hook-form';
import { AlertTriangle, CircleAlert, Clock3 } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  ConfirmDialog,
  DatePicker,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  Textarea,
  type SelectOption,
} from '@iwana/ui';
import { WfmWorkType, type RescheduleVisitRequest } from '@iwana/shared';
import type { EligibleAssignee, WfmScheduleEvent } from '@/lib/api-client';
import { NONEXISTENT_TIME_MESSAGE, agendaZoneLabel, dayKeyOf, timeOfDay } from '@/lib/agenda-time';
import { civilDayToPickerDate, pickerDateToCivilDay } from '@/lib/civil-day-picker';
import { useInvalidSubmitFocus } from '@/components/shared/use-invalid-submit-focus';
import { useAgendaTimeZone } from './agenda-zone';
import { ScheduleTimeField } from './ScheduleTimeField';
import {
  QUICK_DURATION_OPTIONS,
  buildScheduleWindow,
  deriveDurationMinutes,
  getScheduleTimeOptionsForWorkType,
  toLocalDateValue,
  toLocalTimeValue,
} from './schedule-event-time';
import {
  buildTechnicianOptions,
  getScheduleEventStatusLabel,
  getScheduleEventStatusVariant,
  getTechnicianDisplayName,
  getWfmWorkTypeLabel,
  getWfmWorkTypeVariant,
} from './scheduling-ui';
import { useOperatingWindow } from './useOperatingWindow';
import {
  RESCHEDULE_DIALOG_DESCRIPTION,
  RESCHEDULE_DIALOG_TITLE,
  RESCHEDULE_OTHER_REASON,
  RESCHEDULE_OTHER_REASON_MAX,
  RESCHEDULE_REASON_OPTIONS,
  conflictMessage,
  findKnownConflict,
  formatDurationLabel,
  formatRescheduleRange,
  getRescheduleBlock,
  getScheduleWarnings,
  mapRescheduleError,
  type LinkedOrderSnapshot,
  type RescheduleErrorView,
} from './reschedule-visit-ui';

export interface RescheduleProposal {
  assignedUserId: string;
  scheduledStartAt: string;
  scheduledEndAt: string;
}

export interface RescheduleVisitDialogProps {
  open: boolean;
  event: WfmScheduleEvent | null;
  /** Orden vinculada tal como la ve el detalle; sin ella decide el servidor. */
  executionOrder?: LinkedOrderSnapshot;
  technicians: EligibleAssignee[];
  techniciansById: ReadonlyMap<string, EligibleAssignee>;
  /** Visitas ya cargadas en la agenda: el choque se avisa antes de enviar si la otra está aquí. */
  knownEvents: readonly WfmScheduleEvent[];
  /** Fantasma de teclado o arrastre: valores iniciales y foco en «Motivo». */
  proposal?: RescheduleProposal | null | undefined;
  /** `wfm.planning.read`: sin él no se lee el horario de la empresa y decide el servidor. */
  canReadPlanning: boolean;
  onOpenChange: (open: boolean) => void;
  /** Guarda; si el servidor rechaza, lanza el error tal cual (el texto sale de su `code`). */
  onSubmit: (request: RescheduleVisitRequest) => Promise<void>;
  /** Trae la visita vigente («Actualizar visita»); `null` si ya no existe. */
  onRefreshEvent: () => Promise<WfmScheduleEvent | null>;
  /** «Cerrar» tras un rechazo sin salida: la agenda se recarga. */
  onDismissed?: (() => void) | undefined;
}

interface RescheduleValues {
  date: string;
  time: string;
  duration: string;
  assigneeId: string;
  reasonKey: string;
  reasonText: string;
}

type RescheduleField = keyof RescheduleValues;

interface ValidationContext {
  current: WfmScheduleEvent;
  timeZone: string;
  now: Date;
  installationWindow: ReturnType<typeof useOperatingWindow>['operatingWindow'];
}

const OTHER_REASON_LABEL = 'Otro motivo';

/** Errores por campo en el orden de §3: sin cambios, hora pasada, motivo y texto del motivo. */
export function validateReschedule(
  values: RescheduleValues,
  ctx: ValidationContext,
): Partial<Record<RescheduleField, string>> {
  const errors: Partial<Record<RescheduleField, string>> = {};
  const { current, timeZone } = ctx;
  const window = buildScheduleWindow(values.date, values.time, Number(values.duration), timeZone);

  if (!values.date) errors.date = 'Elige la fecha de la visita.';
  if (!values.time) errors.time = 'Elige la hora de llegada.';

  if (values.date && values.time && window) {
    const unchanged =
      window.startAt.getTime() === new Date(current.scheduledStartAt).getTime() &&
      window.endAt.getTime() === new Date(current.scheduledEndAt).getTime() &&
      values.assigneeId === current.assignedUserId;
    if (unchanged) {
      errors.date = 'No cambiaste el día, la hora, la duración ni el responsable.';
    } else if (window.startAt.getTime() < ctx.now.getTime()) {
      errors.time = 'Elige una hora que todavía no haya pasado.';
    }
  } else if (values.date && values.time) {
    errors.time = NONEXISTENT_TIME_MESSAGE;
  }

  // Instalación: la ventana operativa es un límite, no un aviso (E2).
  const open = ctx.installationWindow;
  if (current.type === WfmWorkType.INSTALLATION && open && values.date && values.time) {
    if (open.status !== 'OPEN' || !open.startTime || !open.endTime) {
      errors.date = 'Ese día no se hacen instalaciones. Elige otra fecha.';
    } else if (window && !errors.time) {
      const [start, end] = [open.startTime.slice(0, 5), open.endTime.slice(0, 5)];
      const startLocal = timeOfDay(window.startAt, timeZone);
      const endLocal = timeOfDay(window.endAt, timeZone);
      if (
        startLocal < start ||
        endLocal > end ||
        dayKeyOf(window.startAt, timeZone) !== dayKeyOf(window.endAt, timeZone)
      ) {
        errors.time = `Las instalaciones se hacen de ${start} a ${end}. Elige una hora dentro de ese horario.`;
      }
    }
  }

  if (!values.reasonKey) {
    errors.reasonKey = 'Elige un motivo.';
  } else if (values.reasonKey === RESCHEDULE_OTHER_REASON) {
    const text = values.reasonText.trim();
    if (text.length < 1 || text.length > RESCHEDULE_OTHER_REASON_MAX) {
      errors.reasonText = 'Cuéntanos el motivo.';
    }
  }
  return errors;
}

/** `reason` que viaja: el texto visible de la opción, o lo escrito en «Otro motivo». */
export function buildReason(values: Pick<RescheduleValues, 'reasonKey' | 'reasonText'>): string {
  if (values.reasonKey === RESCHEDULE_OTHER_REASON) return values.reasonText.trim();
  return RESCHEDULE_REASON_OPTIONS.find((option) => option.value === values.reasonKey)?.label ?? '';
}

const FIELD_IDS: Record<RescheduleField, string> = {
  date: 'reschedule-date',
  time: 'reschedule-time',
  duration: 'reschedule-duration',
  assigneeId: 'reschedule-assignee',
  reasonKey: 'reschedule-reason',
  reasonText: 'reschedule-reason-text',
};
const FIELD_ORDER: RescheduleField[] = [
  'date',
  'time',
  'duration',
  'assigneeId',
  'reasonKey',
  'reasonText',
];

function initialValues(
  event: WfmScheduleEvent,
  proposal: RescheduleProposal | null | undefined,
  timeZone: string,
): RescheduleValues {
  const start = proposal?.scheduledStartAt ?? event.scheduledStartAt;
  const end = proposal?.scheduledEndAt ?? event.scheduledEndAt;
  return {
    date: toLocalDateValue(start, timeZone),
    time: toLocalTimeValue(start, timeZone),
    duration: String(deriveDurationMinutes(start, end)),
    assigneeId: proposal?.assignedUserId ?? event.assignedUserId,
    reasonKey: '',
    reasonText: '',
  };
}

const GONE_ERROR: RescheduleErrorView = {
  kind: 'gone',
  terminal: true,
  focus: 'close',
  message: 'Esta visita ya no está en la agenda. Otra persona la canceló o la movió a pendientes.',
};

const BLOCK_ALERT: Record<string, string> = {
  closed: 'Esta visita ya se cerró y no se puede reagendar.',
  overdue: 'Esta visita venció sin cierre. Decide qué hacer en Visitas sin realizar.',
  enRoute: 'La visita ya está en ruta o en curso y no se puede reagendar.',
  inProgress: 'La visita ya está en ruta o en curso y no se puede reagendar.',
  orderInExecution:
    'La orden vinculada ya está en curso. Coordina con el responsable antes de cambiar el horario.',
  orderClosed:
    'La orden vinculada ya se cerró o se anuló, así que la visita no se puede reagendar.',
};

export function RescheduleVisitDialog(props: RescheduleVisitDialogProps) {
  const { open, event, onOpenChange } = props;
  // `initialFocusRef` lo lee el diálogo al abrir; el formulario lo apunta al campo que corresponde.
  const focusRef = useRef<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" busy={busy} initialFocusRef={focusRef}>
        {event ? (
          <RescheduleVisitForm
            key={`${event.id}|${props.proposal?.scheduledStartAt ?? ''}`}
            {...props}
            event={event}
            focusRef={focusRef}
            onBusyChange={setBusy}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function RescheduleVisitForm({
  event: initialEvent,
  executionOrder,
  technicians,
  techniciansById,
  knownEvents,
  proposal,
  canReadPlanning,
  onOpenChange,
  onSubmit,
  onRefreshEvent,
  onDismissed,
  focusRef,
  onBusyChange,
}: RescheduleVisitDialogProps & {
  event: WfmScheduleEvent;
  focusRef: React.MutableRefObject<HTMLElement | null>;
  onBusyChange: (busy: boolean) => void;
}) {
  const timeZone = useAgendaTimeZone();
  const formId = `reschedule-${useId()}`;
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const submitRef = useRef<HTMLButtonElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const refreshRef = useRef<HTMLButtonElement | null>(null);
  const submittingRef = useRef(false);

  // La visita vigente: «Actualizar visita» la reemplaza; `expectedUpdatedAt` sale de ella.
  const [event, setEvent] = useState(initialEvent);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [serverError, setServerError] = useState<RescheduleErrorView | null>(null);
  const [confirmWarnings, setConfirmWarnings] = useState<string[] | null>(null);
  const confirmedRef = useRef(false);

  const nameOfUser = useCallback(
    (userId: string) => {
      const user = techniciansById.get(userId);
      return user ? getTechnicianDisplayName(user) : 'Responsable no disponible';
    },
    [techniciansById],
  );

  const defaults = useMemo(
    () => initialValues(initialEvent, proposal, timeZone),
    // Los valores iniciales se calculan una vez por apertura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const validationRef = useRef<ValidationContext | null>(null);
  const resolver = useCallback<Resolver<RescheduleValues>>((values) => {
    const ctx = validationRef.current;
    const errors = ctx ? validateReschedule(values, ctx) : {};
    const fields = Object.keys(errors) as RescheduleField[];
    if (fields.length === 0) return { values, errors: {} };
    return {
      values: {},
      errors: Object.fromEntries(
        fields.map((field) => [field, { type: 'validate', message: errors[field] }]),
      ) as FieldErrors<RescheduleValues>,
    };
  }, []);

  const form = useForm<RescheduleValues>({
    resolver,
    defaultValues: defaults,
    // El foco al primer campo inválido lo decide `useInvalidSubmitFocus` (R4).
    shouldFocusError: false,
  });
  const {
    control,
    handleSubmit,
    watch,
    formState: { errors, submitCount },
  } = form;
  const values = watch();

  const durationMinutes = Number(values.duration) || 0;
  const slot = useMemo(
    () => buildScheduleWindow(values.date, values.time, durationMinutes, timeZone),
    [values.date, values.time, durationMinutes, timeZone],
  );

  const { operatingWindow, isLoadingOperatingWindow, operatingWindowError } = useOperatingWindow({
    workType: event.type,
    dateLocal: values.date,
    organizationSiteId: event.organizationSiteId,
    technicianId: values.assigneeId || null,
    enabled: canReadPlanning && Boolean(values.date),
    anyWorkType: true,
  });
  const isInstallation = event.type === WfmWorkType.INSTALLATION;
  validationRef.current = {
    current: event,
    timeZone,
    now: new Date(),
    installationWindow: isInstallation ? operatingWindow : null,
  };

  const timeOptions = useMemo(
    () => getScheduleTimeOptionsForWorkType(event.type, operatingWindow, durationMinutes),
    [durationMinutes, event.type, operatingWindow],
  );
  const warnings = useMemo(
    () => (isInstallation ? [] : getScheduleWarnings(operatingWindow, slot, timeZone)),
    [isInstallation, operatingWindow, slot, timeZone],
  );

  const technicianOptions = useMemo<SelectOption[]>(() => {
    const options = buildTechnicianOptions(technicians);
    return options.some((option) => option.value === event.assignedUserId)
      ? options
      : [{ value: event.assignedUserId, label: nameOfUser(event.assignedUserId) }, ...options];
  }, [technicians, event.assignedUserId, nameOfUser]);
  const durationOptions = useMemo<SelectOption[]>(() => {
    const options = QUICK_DURATION_OPTIONS.map((option) => ({
      value: String(option.minutes),
      label: option.label,
    }));
    const known = new Set(options.map((option) => option.value));
    for (const minutes of [
      Number(defaults.duration),
      deriveDurationMinutes(event.scheduledStartAt, event.scheduledEndAt),
    ]) {
      if (minutes > 0 && !known.has(String(minutes))) {
        known.add(String(minutes));
        options.push({ value: String(minutes), label: formatDurationLabel(minutes) });
      }
    }
    return options.sort((left, right) => Number(left.value) - Number(right.value));
  }, [defaults.duration, event.scheduledStartAt, event.scheduledEndAt]);

  const knownConflict = useMemo(
    () =>
      slot && values.assigneeId
        ? findKnownConflict(knownEvents, {
            eventId: event.id,
            assignedUserId: values.assigneeId,
            startAt: slot.startAt,
            endAt: slot.endAt,
          })
        : null,
    [knownEvents, event.id, slot, values.assigneeId],
  );
  const conflictText = knownConflict
    ? conflictMessage(
        nameOfUser(values.assigneeId),
        { start: knownConflict.scheduledStartAt, end: knownConflict.scheduledEndAt },
        timeZone,
      )
    : null;

  // Un rechazo del servidor que pertenece a un campo se escribe en él y se limpia al editarlo.
  const fieldServerError = serverError?.field ? serverError : null;

  const firstInvalid = FIELD_ORDER.find((field) => errors[field]?.message);
  const { request: requestErrorFocus } = useInvalidSubmitFocus({
    items: firstInvalid ? [{ fieldId: FIELD_IDS[firstInvalid] }] : [],
    summaryRef,
    submitCount,
  });

  // Foco inicial: «Fecha de visita»; con fantasma, «Motivo» (§5).
  useEffect(() => {
    focusRef.current = document.getElementById(proposal ? FIELD_IDS.reasonKey : FIELD_IDS.date);
    return () => {
      focusRef.current = null;
    };
  }, [focusRef, proposal]);

  useEffect(() => {
    onBusyChange(isSubmitting);
    return () => onBusyChange(false);
  }, [isSubmitting, onBusyChange]);

  // Foco tras un rechazo (§4). El cuerpo sigue `inert` (busy) hasta que el padre recibe el fin del
  // envío, un render después: el foco se reintenta hasta que el destino deje de estar inerte.
  useEffect(() => {
    if (!serverError) return;
    const targetOf = () =>
      serverError.focus === 'time'
        ? document.getElementById(FIELD_IDS.time)
        : serverError.focus === 'date'
          ? document.getElementById(FIELD_IDS.date)
          : serverError.focus === 'assignee'
            ? document.getElementById(FIELD_IDS.assigneeId)
            : serverError.focus === 'close'
              ? closeRef.current
              : serverError.focus === 'refresh'
                ? refreshRef.current
                : submitRef.current;
    let frame = 0;
    let tries = 0;
    const focusWhenReady = () => {
      const target = targetOf();
      if (target && !target.closest('[inert]')) {
        target.focus();
        return;
      }
      if (tries++ < 20) frame = window.requestAnimationFrame(focusWhenReady);
    };
    focusWhenReady();
    return () => window.cancelAnimationFrame(frame);
  }, [serverError]);

  // Lo escrito en un campo con rechazo del servidor lo deja de ser.
  useEffect(() => {
    setServerError((current) => (current?.field || current?.kind === 'conflict' ? null : current));
  }, [values.date, values.time, values.duration, values.assigneeId]);

  const sendRequest = useCallback(
    async (window: { startAt: Date; endAt: Date }) => {
      if (submittingRef.current) return;
      submittingRef.current = true;
      setIsSubmitting(true);
      setServerError(null);
      const current = form.getValues();
      try {
        await onSubmit({
          scheduledStartAt: window.startAt.toISOString(),
          scheduledEndAt: window.endAt.toISOString(),
          ...(current.assigneeId !== event.assignedUserId
            ? { assignedUserId: current.assigneeId }
            : {}),
          reason: buildReason(current),
          expectedUpdatedAt: event.updatedAt,
        });
      } catch (error) {
        setServerError(
          mapRescheduleError(error, {
            timeZone,
            assigneeName: nameOfUser(current.assigneeId),
            nameOfUser,
          }),
        );
      } finally {
        submittingRef.current = false;
        setIsSubmitting(false);
      }
    },
    [event.assignedUserId, event.updatedAt, form, nameOfUser, onSubmit, timeZone],
  );

  const submit = handleSubmit(
    async () => {
      // «Revisando el horario…»: «Reagendar» queda inerte hasta que termine la lectura.
      if (submittingRef.current || isLoadingOperatingWindow || !slot) return;
      if (conflictText) {
        document.getElementById(FIELD_IDS.time)?.focus();
        return;
      }
      if (warnings.length > 0 && !confirmedRef.current) {
        setConfirmWarnings(warnings);
        return;
      }
      confirmedRef.current = false;
      await sendRequest(slot);
    },
    () => requestErrorFocus(),
  );

  const refresh = async () => {
    setIsRefreshing(true);
    try {
      const fresh = await onRefreshEvent();
      if (!fresh) {
        setServerError(GONE_ERROR);
        return;
      }
      setEvent(fresh);
      const block = getRescheduleBlock(fresh, executionOrder);
      setServerError(
        block
          ? {
              kind: 'blocked',
              terminal: true,
              focus: 'close',
              message: BLOCK_ALERT[block.kind] ?? BLOCK_ALERT['closed']!,
            }
          : null,
      );
    } catch {
      setServerError({
        kind: 'generic',
        message: 'No se pudo reagendar la visita. No se cambió nada. Intenta de nuevo.',
        focus: 'refresh',
      });
    } finally {
      setIsRefreshing(false);
    }
  };

  const assigneeChanged = Boolean(values.assigneeId) && values.assigneeId !== event.assignedUserId;
  const materialsNotice =
    assigneeChanged && event.executionOrderId
      ? `Los materiales que ya tenga ${nameOfUser(event.assignedUserId)} para esta orden no pasan solos a ${nameOfUser(values.assigneeId)}.`
      : null;
  const terminal = serverError?.terminal === true;
  const isChanged = serverError?.kind === 'changed';
  const endLabel = slot
    ? `${toLocalDateValue(slot.endAt, timeZone).split('-').reverse().join('/')} ${toLocalTimeValue(slot.endAt, timeZone)}`
    : 'No disponible';
  const startedBeforeNow = new Date(event.scheduledStartAt).getTime() < Date.now();
  const closeTitle = RESCHEDULE_DIALOG_TITLE;

  const timeHelper = isLoadingOperatingWindow ? (
    <span aria-busy="true">Revisando el horario…</span>
  ) : startedBeforeNow && values.time === toLocalTimeValue(event.scheduledStartAt, timeZone) ? (
    'La hora actual ya pasó. Elige una nueva.'
  ) : undefined;

  const dateError =
    errors.date?.message ??
    (fieldServerError?.field === 'date' ? fieldServerError.message : undefined);
  const timeError =
    errors.time?.message ??
    (fieldServerError?.field === 'time' ? fieldServerError.message : undefined);

  return (
    <>
      <DialogHeader closeLabel={`Cerrar ${closeTitle}`}>
        <DialogTitle>{RESCHEDULE_DIALOG_TITLE}</DialogTitle>
        <DialogDescription>{RESCHEDULE_DIALOG_DESCRIPTION}</DialogDescription>
      </DialogHeader>

      <DialogBody>
        <form id={formId} noValidate onSubmit={submit} aria-busy={isSubmitting || undefined}>
          <div className="space-y-4" inert={isSubmitting || undefined}>
            <div className="rounded-2xl border border-line bg-iwana-surface-soft p-4 dark:border-dark-border dark:bg-dark-surface-3">
              <p className="text-sm font-semibold text-iwana-primary break-words dark:text-white">
                {event.title}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Badge variant={getWfmWorkTypeVariant(event.type)}>
                  {getWfmWorkTypeLabel(event.type)}
                </Badge>
                <Badge variant={getScheduleEventStatusVariant(event.status)}>
                  {getScheduleEventStatusLabel(event.status)}
                </Badge>
              </div>
              <p className="mt-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                Ahora:{' '}
                {formatRescheduleRange(event.scheduledStartAt, event.scheduledEndAt, timeZone)} ·{' '}
                {nameOfUser(event.assignedUserId)}
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0">
                <Controller
                  name="date"
                  control={control}
                  render={({ field }) => (
                    <DatePicker
                      id={FIELD_IDS.date}
                      label="Fecha de visita"
                      placeholder="Elige una fecha"
                      requiredIndicator
                      value={civilDayToPickerDate(field.value)}
                      onChange={(date) => field.onChange(date ? pickerDateToCivilDay(date) : '')}
                      onBlur={field.onBlur}
                      {...(dateError ? { error: dateError } : {})}
                    />
                  )}
                />
              </div>
              <div className="min-w-0">
                <Controller
                  name="time"
                  control={control}
                  render={({ field }) => (
                    <ScheduleTimeField
                      id={FIELD_IDS.time}
                      label="Hora de llegada"
                      required
                      value={field.value}
                      placeholder="Elige una hora"
                      options={timeOptions}
                      onValueChange={field.onChange}
                      error={timeError}
                    />
                  )}
                />
                {timeHelper ? (
                  <p className="mt-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {timeHelper}
                  </p>
                ) : null}
              </div>
              <div className="min-w-0">
                <Controller
                  name="duration"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id={FIELD_IDS.duration}
                      label="Duración"
                      required
                      requiredIndicator
                      value={field.value}
                      options={durationOptions}
                      onChange={(changeEvent) => field.onChange(changeEvent.target.value)}
                    />
                  )}
                />
              </div>
              <Input
                id="reschedule-end-preview"
                label="Termina"
                value={endLabel}
                readOnly
                disabled
                containerClassName="min-w-0"
                startIcon={<Clock3 className="h-4 w-4" />}
              />
              <div className="min-w-0 sm:col-span-2">
                <Controller
                  name="assigneeId"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id={FIELD_IDS.assigneeId}
                      label="Responsable de agenda"
                      value={field.value}
                      options={technicianOptions}
                      onChange={(changeEvent) => field.onChange(changeEvent.target.value)}
                      {...(fieldServerError?.field === 'assignee'
                        ? { error: fieldServerError.message }
                        : {})}
                    />
                  )}
                />
                {materialsNotice ? (
                  <Alert variant="warning" icon={<AlertTriangle />} live="polite" className="mt-2">
                    <AlertDescription>{materialsNotice}</AlertDescription>
                  </Alert>
                ) : null}
              </div>
              <div className="min-w-0 sm:col-span-2">
                <Controller
                  name="reasonKey"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id={FIELD_IDS.reasonKey}
                      label="Motivo"
                      required
                      requiredIndicator
                      placeholder="Elige un motivo"
                      value={field.value}
                      options={RESCHEDULE_REASON_OPTIONS.map((option) => ({
                        value: option.value,
                        label: option.label,
                      }))}
                      onChange={(changeEvent) => field.onChange(changeEvent.target.value)}
                      {...(errors.reasonKey?.message ? { error: errors.reasonKey.message } : {})}
                    />
                  )}
                />
              </div>
              {values.reasonKey === RESCHEDULE_OTHER_REASON ? (
                <div className="min-w-0 sm:col-span-2">
                  <Controller
                    name="reasonText"
                    control={control}
                    render={({ field }) => (
                      <Textarea
                        id={FIELD_IDS.reasonText}
                        label="Cuéntanos el motivo"
                        requiredIndicator
                        rows={3}
                        maxLength={RESCHEDULE_OTHER_REASON_MAX}
                        showCount
                        value={field.value}
                        onChange={(changeEvent) => field.onChange(changeEvent.target.value)}
                        helperText="No escribas datos del cliente, como nombre, documento, teléfono o dirección."
                        {...(errors.reasonText?.message
                          ? { error: errors.reasonText.message }
                          : {})}
                      />
                    )}
                  />
                </div>
              ) : null}
            </div>

            {operatingWindowError ? (
              <Alert variant="warning" icon={<AlertTriangle />} live="polite">
                <AlertDescription>
                  No pudimos revisar el horario de la empresa. Puedes guardar; si es una
                  instalación, lo revisamos al guardar.
                </AlertDescription>
              </Alert>
            ) : null}
            {warnings.length > 0 ? (
              <Alert variant="warning" icon={<AlertTriangle />} live="polite">
                <AlertTitle>Revisa el horario</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc space-y-1 pl-4">
                    {warnings.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            ) : null}
            {conflictText ? (
              <Alert variant="error" icon={<CircleAlert />}>
                <AlertDescription>{conflictText}</AlertDescription>
              </Alert>
            ) : null}
            {serverError && !serverError.field ? (
              <Alert variant="error" icon={<CircleAlert />}>
                <AlertDescription>{serverError.message}</AlertDescription>
              </Alert>
            ) : null}

            <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
              {agendaZoneLabel(timeZone)}. El cliente no recibe aviso: avísale tú.
            </p>
          </div>
        </form>
      </DialogBody>

      <DialogFooter>
        {terminal ? (
          <Button
            ref={closeRef}
            type="button"
            variant="secondary"
            onClick={() => {
              onOpenChange(false);
              if (serverError?.kind === 'gone') onDismissed?.();
            }}
          >
            Cerrar
          </Button>
        ) : (
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={isSubmitting}
              onClick={() => onOpenChange(false)}
            >
              Cancelar
            </Button>
            {isChanged ? (
              <Button
                ref={refreshRef}
                type="button"
                loading={isRefreshing}
                onClick={() => void refresh()}
              >
                Actualizar visita
              </Button>
            ) : (
              <Button
                ref={submitRef}
                type="submit"
                form={formId}
                loading={isSubmitting}
                aria-disabled={isSubmitting || isLoadingOperatingWindow || undefined}
              >
                {isSubmitting ? 'Reagendando' : 'Reagendar'}
              </Button>
            )}
          </>
        )}
      </DialogFooter>

      <ConfirmDialog
        open={confirmWarnings !== null}
        title="¿Guardar de todas formas?"
        description={
          <>
            Esta visita quedaría así:
            <ul className="mt-2 list-disc space-y-1 pl-4">
              {(confirmWarnings ?? []).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </>
        }
        cancelLabel="Elegir otra hora"
        confirmLabel="Guardar igual"
        onOpenChange={(next) => {
          if (next) return;
          const confirmed = confirmedRef.current;
          setConfirmWarnings(null);
          // Escape y «Elegir otra hora» devuelven el foco a «Hora de llegada».
          if (!confirmed)
            window.setTimeout(() => document.getElementById(FIELD_IDS.time)?.focus(), 0);
        }}
        onConfirm={() => {
          confirmedRef.current = true;
          setConfirmWarnings(null);
          void submit();
        }}
      />
    </>
  );
}
