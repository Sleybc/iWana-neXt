// «Nueva visita» como página de formulario (spec 2026-12-13 §5.4; contrato DS §3.13 y §3.28): crea
// la tarea, su evento de agenda y, si hace falta, su orden de trabajo en un solo paso. Reemplaza al
// asistente de tres pasos y al diálogo de celda libre de la agenda. El orquestador y las llamadas a
// CRM son los de antes (`scheduling-task-orchestration`, `new-visit-crm`).
'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, CircleAlert, Info } from 'lucide-react';
import { AccessPermissionKey, TaskExecutionMode, TaskOriginContext } from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  FormActionBar,
  FormErrorSummary,
  FormPage,
  FormPageSection,
  PageHeader,
  SkeletonBlock,
  guardLeave,
  useToast,
} from '@iwana/ui';
import { dateTimeLocalToExactZonedIso, NONEXISTENT_TIME_MESSAGE } from '@/lib/agenda-time';
import type { EligibleAssignee } from '@/lib/api-client';
import { requestArrivalFocus } from '@/components/shared/arrival-focus';
import { useInvalidSubmitFocus } from '@/components/shared/use-invalid-submit-focus';
import { leaveAfterSave } from '@/components/shared/leave-after-save';
import { TaskCoreFields } from '@/components/operations/TaskCoreFields';
import { collectErrorItems, taskErrorFields } from '@/components/operations/task-intake-fields';
import { INTERNAL_AREA_OPTIONS } from '@/components/operations/task-intake-schema';
import { FreshOnNavigation } from '@/components/shared/FreshOnNavigation';
import { AgendaZoneGate, useAgendaTimeZone } from './agenda-zone';
import { buildAgendaEventHref } from './agenda-event-link';
import {
  INVALID_EXPEDIENTE_MESSAGE,
  linkInstallationAfterCreate,
  verifyInstallationExpediente,
} from './new-visit-crm';
import type { InstallationCheck, InstallationContext } from './new-visit-crm';
import { buildAgendaWithEventHref, parseNewVisitParams } from './new-visit-link';
import type { NewVisitParams } from './new-visit-link';
import { mapSchedulingError } from './scheduling-errors';
import { buildOrchestrationFeedback, submitTaskWithAttempt } from './scheduling-task-orchestration';
import type { TaskSubmitAttempt } from './scheduling-task-orchestration';
import { loadSchedulableUsers } from './scheduling-users';
import { getTechnicianDisplayName } from './scheduling-ui';
import { VisitScheduleFields } from './VisitScheduleFields';
import { WorkOrderFields } from './WorkOrderFields';
import {
  buildVisitDefaultValues,
  visitCreateSchema,
  visitRequiresSchedule,
} from './visit-create-schema';
import type { CreateTaskSchedulingValues, VisitCreateInitial } from './visit-create-schema';

const TASKS_PATH = '/dashboard/operations/tasks';
const DESCRIPTION =
  'Registra la tarea, la visita y, si hace falta, su orden de trabajo en un solo paso. Los campos con * son obligatorios.';

const VISIT_ERROR_FIELDS = [
  { key: 'scheduledDateLocal', id: 'schedule-event-date', label: 'Fecha de visita' },
  { key: 'scheduledStartTimeLocal', id: 'schedule-event-time', label: 'Hora de llegada' },
  { key: 'durationMinutes', id: 'schedule-event-duration', label: 'Duración estimada' },
  { key: 'address', id: 'schedule-event-address', label: 'Dirección' },
  { key: 'municipality', id: 'schedule-event-municipality', label: 'Municipio' },
  { key: 'sector', id: 'schedule-event-sector', label: 'Sector o barrio' },
  { key: 'coordinates', id: 'schedule-event-coordinates', label: 'Coordenadas' },
] as const;
const WORK_ORDER_ERROR_FIELDS = [
  { key: 'workOrderSummary', id: 'work-order-summary', label: 'Resumen de la orden' },
  { key: 'workOrderSourceRef', id: 'work-order-source-ref', label: 'Referencia externa' },
  { key: 'workOrderNotes', id: 'work-order-notes', label: 'Notas para campo' },
] as const;

export function NewVisitClient() {
  return (
    <AgendaZoneGate title="Nueva visita">
      <FreshOnNavigation>
        <NewVisitPage />
      </FreshOnNavigation>
    </AgendaZoneGate>
  );
}

const SLOT_DEFAULT_RECIPIENT = 'operations-area';

function NewVisitPage() {
  const searchParams = useSearchParams();
  const timeZone = useAgendaTimeZone();
  const headingId = `${useId()}-title`;
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const noticeRef = useRef<HTMLDivElement | null>(null);

  const query = searchParams.toString();
  // Entrada no confiable: se valida una vez por carga y lo inválido se descarta.
  const params = useMemo(
    () => parseNewVisitParams(new URLSearchParams(query), timeZone),
    [query, timeZone],
  );

  const [technicians, setTechnicians] = useState<EligibleAssignee[] | null>(null);
  const [techniciansFailed, setTechniciansFailed] = useState(false);
  const [check, setCheck] = useState<InstallationCheck | null>(null);

  // El endpoint de responsables exige `wfm.planning.read`: sin la clave no se pide (respondería 403)
  // y la lista queda vacía sin aviso. Se espera a que los permisos estén cargados.
  const { status: permissionsStatus, hasPermission } = usePermissions();
  const canReadPlanning = hasPermission(AccessPermissionKey.WFM_PLANNING_READ);
  useEffect(() => {
    if (permissionsStatus === 'loading') return;
    if (!canReadPlanning) {
      setTechnicians([]);
      return;
    }
    let active = true;
    loadSchedulableUsers().then(
      (users) => active && setTechnicians(users),
      () => {
        if (!active) return;
        setTechniciansFailed(true);
        setTechnicians([]);
      },
    );
    return () => {
      active = false;
    };
  }, [permissionsStatus, canReadPlanning]);

  // La verificación de CRM corre una vez por carga: la promesa vive en un ref para que React Strict
  // Mode (que monta el efecto dos veces) no cree dos veces el ticket de instalación.
  const verificationRef = useRef<Promise<InstallationCheck> | null>(null);
  useEffect(() => {
    if (!params.expedienteId) return;
    verificationRef.current ??= verifyInstallationExpediente(params.expedienteId);
    let active = true;
    void verificationRef.current.then((result) => active && setCheck(result));
    return () => {
      active = false;
    };
  }, [params.expedienteId]);

  const blocked: { message: string; activeEventId?: string } | null = params.expedienteInvalid
    ? { message: INVALID_EXPEDIENTE_MESSAGE }
    : check && !check.ok
      ? check
      : null;
  const loading = !blocked && (technicians === null || (params.expedienteId && !check));

  // Foco: al `h1` al llegar y, si CRM bloquea, a la alerta (R4/§3.13).
  const isBlocked = blocked !== null;
  useEffect(() => {
    if (isBlocked) noticeRef.current?.focus();
    else headingRef.current?.focus();
  }, [isBlocked]);

  return (
    <div className="space-y-6">
      <PageHeader
        headingId={headingId}
        headingRef={headingRef}
        title="Nueva visita"
        description={DESCRIPTION}
      />
      {blocked ? (
        <div ref={noticeRef} tabIndex={-1} className="space-y-4 outline-none">
          <Alert variant="warning" icon={<AlertTriangle />} live="polite">
            <AlertTitle as="p">No se puede agendar esta visita</AlertTitle>
            <AlertDescription>{blocked.message}</AlertDescription>
          </Alert>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="secondary">
              <Link href={params.returnTo}>Volver a la agenda</Link>
            </Button>
            {blocked.activeEventId ? (
              <Button asChild variant="primary">
                <Link href={buildAgendaEventHref(blocked.activeEventId)}>Ver visita</Link>
              </Button>
            ) : null}
          </div>
        </div>
      ) : loading ? (
        <>
          <div role="status" className="sr-only">
            Cargando los datos de la visita…
          </div>
          <div aria-hidden="true" className="max-w-3xl space-y-6">
            <SkeletonBlock className="h-72 w-full" />
            <SkeletonBlock className="h-80 w-full" />
            <SkeletonBlock className="h-40 w-full" />
          </div>
        </>
      ) : (
        <NewVisitForm
          headingId={headingId}
          params={params}
          technicians={technicians ?? []}
          techniciansFailed={techniciansFailed}
          installation={check?.ok ? check.context : null}
        />
      )}
    </div>
  );
}

interface NewVisitFormProps {
  headingId: string;
  params: NewVisitParams;
  technicians: EligibleAssignee[];
  techniciansFailed: boolean;
  installation: InstallationContext | null;
}

interface CompletedWithWarning {
  taskId: string;
  eventId: string | null;
  warning: string;
}

function NewVisitForm({
  headingId,
  params,
  technicians,
  techniciansFailed,
  installation,
}: NewVisitFormProps) {
  const router = useRouter();
  const { toast } = useToast();
  const timeZone = useAgendaTimeZone();
  const formId = `new-visit-${useId()}`;
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const submittingRef = useRef(false);
  // Llave y progreso del envío: un reintento no duplica la tarea ni el evento.
  const attemptRef = useRef<TaskSubmitAttempt | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [taskExists, setTaskExists] = useState(false);
  const [eventExists, setEventExists] = useState(false);
  const warningRef = useRef<HTMLDivElement | null>(null);
  const [saved, setSaved] = useState(false);
  const [completed, setCompleted] = useState<CompletedWithWarning | null>(null);
  const [attempted, setAttempted] = useState(false);

  const responsibleLabelById = useMemo(
    () => new Map(technicians.map((tech) => [tech.id, getTechnicianDisplayName(tech)])),
    [technicians],
  );

  const defaultValues = useMemo(() => {
    const initial: VisitCreateInitial = {
      ...(params.date ? { scheduledDateLocal: params.date } : {}),
      ...(params.start ? { scheduledStartTimeLocal: params.start } : {}),
      ...(params.durationMinutes ? { durationMinutes: params.durationMinutes } : {}),
      ...(params.technicianId
        ? { responsibleRefId: params.technicianId, agendaResponsibleRefId: params.technicianId }
        : {}),
      // Desde una celda libre (fecha y hora en la URL) el destinatario arranca en «Operaciones», como
      // el alta rápida anterior; desde el botón y desde una instalación de CRM, no.
      ...(params.date && params.start && !installation
        ? { recipientRefId: SLOT_DEFAULT_RECIPIENT }
        : {}),
      ...installation?.initial,
    };
    return buildVisitDefaultValues(initial);
    // Los valores iniciales se calculan una vez: la URL no reinicia un formulario ya editado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const form = useForm<CreateTaskSchedulingValues>({
    resolver: zodResolver(visitCreateSchema),
    defaultValues,
    // El foco al primer campo inválido lo decide `useInvalidSubmitFocus` (R4).
    shouldFocusError: false,
  });
  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    clearErrors,
    formState: { errors, isDirty, submitCount },
  } = form;

  const executionMode = watch('executionMode');
  const recipientType = watch('recipientType');
  const createWorkOrder = watch('createWorkOrder');
  const requiresVisit = visitRequiresSchedule(executionMode);
  const allowsWorkOrder = executionMode === TaskExecutionMode.FIELD_SERVICE;

  // La orden de trabajo solo existe en trabajo de campo (CA-TR-15); «Vence», solo con fecha límite.
  useEffect(() => {
    if (!allowsWorkOrder && form.getValues('createWorkOrder')) setValue('createWorkOrder', false);
  }, [allowsWorkOrder, form, setValue]);
  useEffect(() => {
    if (executionMode === TaskExecutionMode.DUE_DATE) return;
    setValue('dueAt', '');
    clearErrors('dueAt');
  }, [clearErrors, executionMode, setValue]);

  // R4: solo los campos que se ven entran en el resumen de errores.
  const errorItems = [
    ...collectErrorItems(errors, taskErrorFields(executionMode, recipientType)),
    ...(requiresVisit ? collectErrorItems(errors, VISIT_ERROR_FIELDS) : []),
    ...(allowsWorkOrder && createWorkOrder
      ? collectErrorItems(errors, WORK_ORDER_ERROR_FIELDS)
      : []),
  ];
  // Con 2 o más errores el foco va al resumen; con 1, al campo (R4): al publicarse los errores.
  const { request: requestErrorFocus } = useInvalidSubmitFocus({
    items: errorItems,
    summaryRef,
    submitCount,
  });

  const markAttempt = () => {
    setAttempted(true);
    requestErrorFocus();
  };

  const cancel = () =>
    guardLeave(() => {
      requestArrivalFocus();
      router.replace(params.returnTo);
    });

  const submit = handleSubmit(
    async (values) => {
      if (submittingRef.current || completed) return;
      setAttempted(true);
      setSubmitError(null);

      // Fechas y horas se escriben en la hora de la empresa; una que el cambio de horario salta se
      // avisa en el campo y no se envía.
      if (
        values.executionMode === TaskExecutionMode.DUE_DATE &&
        values.dueAt?.trim() &&
        dateTimeLocalToExactZonedIso(values.dueAt, timeZone) === undefined
      ) {
        setError('dueAt', { type: 'validate', message: NONEXISTENT_TIME_MESSAGE });
        markAttempt();
        return;
      }
      if (
        visitRequiresSchedule(values.executionMode) &&
        dateTimeLocalToExactZonedIso(
          `${values.scheduledDateLocal}T${values.scheduledStartTimeLocal}`,
          timeZone,
        ) === undefined
      ) {
        setError('scheduledStartTimeLocal', {
          type: 'validate',
          message: NONEXISTENT_TIME_MESSAGE,
        });
        markAttempt();
        return;
      }

      submittingRef.current = true;
      setIsSubmitting(true);
      try {
        const result = await submitTaskWithAttempt(attemptRef, {
          values,
          timeZone,
          sourceContext: installation ? TaskOriginContext.CRM : TaskOriginContext.MANUAL,
          linkedTicketId: installation?.ticketId ?? null,
          linkedExpedienteId: installation?.expedienteId ?? null,
        });

        let feedback = buildOrchestrationFeedback(result);
        let warning: string | null = null;
        if (installation && result.event) {
          const outcome = await linkInstallationAfterCreate(
            installation,
            result.event.workOrderId,
            true,
          );
          feedback += outcome.feedbackSuffix;
          warning = outcome.warning;
        }

        if (warning) {
          // La tarea y la visita existen: la página se queda, sin reenviar, con el aviso a la vista.
          setCompleted({ taskId: result.task.id, eventId: result.event?.id ?? null, warning });
          return;
        }

        // R6: la pantalla cambia, así que el aviso es un Toast (sobrevive a la navegación).
        toast({
          title: result.event ? 'Visita creada.' : 'Tarea creada.',
          description: feedback,
        });
        setSaved(true);
        leaveAfterSave(() => {
          requestArrivalFocus();
          router.replace(
            result.event
              ? buildAgendaWithEventHref(params.returnTo, result.event.id)
              : params.returnTo,
          );
        });
      } catch (error) {
        // Con la tarea ya creada, salir pide confirmación aunque no haya cambios nuevos.
        if (attemptRef.current?.progress.task) setTaskExists(true);
        if (attemptRef.current?.progress.event) setEventExists(true);
        setSubmitError(mapSchedulingError(error));
      } finally {
        submittingRef.current = false;
        setIsSubmitting(false);
      }
    },
    () => markAttempt(),
  );

  // CA-TR-16: el botón que tenía el foco desaparece; el foco pasa al aviso.
  useEffect(() => {
    if (completed) warningRef.current?.focus();
  }, [completed]);

  // Con la tarea (o el evento) ya creados, reenviar los reutiliza: lo ya creado no se edita.
  const taskLocked = isSubmitting || Boolean(completed) || taskExists;
  const visitLocked = isSubmitting || Boolean(completed) || eventExists;

  const dirty = (isDirty || taskExists) && !saved && !completed;
  const agendaHref = completed?.eventId
    ? buildAgendaWithEventHref(params.returnTo, completed.eventId)
    : params.returnTo;

  return (
    <FormPage
      id={formId}
      labelledBy={headingId}
      dirty={dirty}
      busy={isSubmitting}
      onSubmit={(event) => void submit(event)}
      actions={
        completed ? (
          <FormActionBar
            message=""
            secondary={
              <Button asChild variant="secondary">
                <Link href={`${TASKS_PATH}?taskId=${encodeURIComponent(completed.taskId)}`}>
                  Ver tarea
                </Link>
              </Button>
            }
            primary={
              <Button asChild variant="primary">
                <Link href={agendaHref}>Ir a la agenda</Link>
              </Button>
            }
          />
        ) : (
          <FormActionBar
            message={dirty ? 'Cambios sin guardar' : ''}
            secondary={
              <Button type="button" variant="secondary" disabled={isSubmitting} onClick={cancel}>
                Cancelar
              </Button>
            }
            primary={
              <Button type="submit" variant="primary" loading={isSubmitting}>
                {taskExists
                  ? 'Completar visita'
                  : requiresVisit
                    ? 'Crear tarea y visita'
                    : 'Crear tarea'}
              </Button>
            }
          />
        )
      }
    >
      <FormErrorSummary errors={errorItems} attempted={attempted} ref={summaryRef} />
      {completed ? (
        <div ref={warningRef} tabIndex={-1} className="outline-none">
          <Alert variant="warning" icon={<AlertTriangle />} live="polite">
            <AlertTitle as="p">La visita se creó con un aviso</AlertTitle>
            <AlertDescription>{completed.warning}</AlertDescription>
          </Alert>
        </div>
      ) : null}
      {installation ? (
        <Alert variant="primary" icon={<Info />} live="polite">
          <AlertTitle as="p">{`Agendando instalación para ${installation.label}.`}</AlertTitle>
        </Alert>
      ) : null}
      {submitError ? (
        <Alert variant="error" icon={<CircleAlert />} live="polite">
          <AlertTitle as="p">
            {taskExists
              ? 'La tarea se creó, pero falta completar la visita'
              : 'No se pudo crear la tarea'}
          </AlertTitle>
          <AlertDescription>{submitError}</AlertDescription>
        </Alert>
      ) : null}
      {techniciansFailed ? (
        <Alert variant="warning" icon={<AlertTriangle />} live="polite">
          <AlertTitle as="p">No se pudo cargar la lista de responsables de agenda</AlertTitle>
          <AlertDescription>
            Puedes seguir: la visita se asigna al responsable de la tarea.
          </AlertDescription>
        </Alert>
      ) : null}

      <FormPageSection titleAs="h2" title="Tarea">
        <TaskCoreFields
          parts="all"
          control={control}
          register={register}
          watch={watch}
          setValue={setValue}
          errors={errors}
          internalAreaOptions={INTERNAL_AREA_OPTIONS}
          responsibleLabelById={responsibleLabelById}
          disabled={taskLocked}
        />
      </FormPageSection>

      {requiresVisit ? (
        <FormPageSection titleAs="h2" title="Visita">
          <VisitScheduleFields form={form} technicians={technicians} disabled={visitLocked} />
        </FormPageSection>
      ) : null}

      {allowsWorkOrder ? (
        <FormPageSection
          titleAs="h2"
          title="Orden de trabajo (opcional)"
          description="Solo para trabajo de campo."
        >
          <WorkOrderFields
            form={form}
            disabled={visitLocked}
            hideSourceRef={Boolean(installation)}
          />
        </FormPageSection>
      ) : null}
    </FormPage>
  );
}
