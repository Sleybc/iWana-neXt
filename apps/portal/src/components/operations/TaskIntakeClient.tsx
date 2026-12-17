// «Nueva tarea» como página de formulario (flujo 5 de la spec 2026-12-13, §5.3; contrato DS §3.13 y
// §3.28). Vive en /dashboard/operations/tasks/new (CA-07: entrar a crear no monta el árbol de la OT).
//
// D-A3 (única excepción autorizada al refactor puro): el alta exitosa lleva a la bandeja con el
// detalle abierto (`?taskId=`): el detalle abierto ES la confirmación. D5-3: desde un caso de Mesa
// de ayuda «Cancelar» vuelve al caso, pero el éxito abre la tarea en la bandeja (el caso no puede
// mostrarla abierta).
'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Info } from 'lucide-react';
import {
  TaskExecutionMode,
  TaskOriginContext,
  TaskPriority,
  TaskRecipientType,
  TaskResponsibleType,
  TaskType,
} from '@iwana/shared';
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
  SegmentedControl,
  guardLeave,
  useToast,
} from '@iwana/ui';
import { CompanyZoneGate, useCompanyTimeZone } from '@/components/shared/company-zone';
import { requestArrivalFocus } from '@/components/shared/arrival-focus';
import { leaveAfterSave } from '@/components/shared/leave-after-save';
import { useInvalidSubmitFocus } from '@/components/shared/use-invalid-submit-focus';
import { splitPathAndQuery } from '@/components/shared/return-to';
import { dateTimeLocalToExactZonedIso, NONEXISTENT_TIME_MESSAGE } from '@/lib/agenda-time';
import { ApiError, tasksApi } from '@/lib/api-client';
import type { CreateOperationalTaskDto, OperationalTaskRecord } from '@/lib/api-client';
import { ensureIdempotencyKey } from '@/lib/idempotency-key';
import { mergeUrlSearchParams, withSearchParams } from '@/lib/merge-url-search-params';
import { mapSchedulingError } from '@/components/scheduling/scheduling-errors';
import { createTaskVisitRequestAndRoute } from '@/components/scheduling/visit-request-origin-orchestration';
import type { VisitRequestNextAction } from '@/components/scheduling/visit-request-origin-orchestration';
import { mapOperationsError } from './execution-order-requirements';
import { TaskCoreFields } from './TaskCoreFields';
import { collectErrorItems, taskErrorFields } from './task-intake-fields';
import {
  INTERNAL_AREA_OPTIONS,
  INTERNAL_RECIPIENT_TYPES,
  taskIntakeSchema,
} from './task-intake-schema';
import type { TaskIntakeValues } from './task-intake-schema';
import { TASKS_PATH, resolveTaskReturnTo } from './task-return-to';

const DEFAULT_VALUES: TaskIntakeValues = {
  title: '',
  type: TaskType.INTERNAL_OPERATION,
  priority: TaskPriority.NORMAL,
  executionMode: TaskExecutionMode.IMMEDIATE,
  dueAt: '',
  responsibleRefId: '',
  recipientType: TaskRecipientType.INTERNAL_AREA,
  recipientRefId: '',
  recipientLabel: '',
};

function requiresVisit(mode: TaskExecutionMode): boolean {
  return mode === TaskExecutionMode.SCHEDULED || mode === TaskExecutionMode.FIELD_SERVICE;
}

export function TaskIntakeClient() {
  return (
    <CompanyZoneGate title="Nueva tarea">
      <TaskIntakePage />
    </CompanyZoneGate>
  );
}

function TaskIntakePage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const timeZone = useCompanyTimeZone();
  const formId = `new-task-${useId()}`;
  const headingId = `${formId}-title`;
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const submittingRef = useRef(false);
  // La tarea ya creada cuando el seguimiento de la visita falla: reenviar no la duplica.
  const createdTaskRef = useRef<OperationalTaskRecord | null>(null);
  // Misma llave en todos los reintentos de esta página, aunque se edite el formulario; solo en memoria.
  const idempotencyKeyRef = useRef<string | null>(null);

  const [followUpAction, setFollowUpAction] = useState<VisitRequestNextAction | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [partial, setPartial] = useState(false);
  const [alreadyCreated, setAlreadyCreated] = useState(false);
  const [saved, setSaved] = useState(false);
  const [attempted, setAttempted] = useState(false);

  const linkedTicketId = searchParams.get('ticketId')?.trim() || null;
  const fromAssurance = searchParams.get('fromAssurance') === '1';
  const originContext =
    linkedTicketId && fromAssurance ? TaskOriginContext.ASSURANCE : TaskOriginContext.MANUAL;
  const returnTo = resolveTaskReturnTo(searchParams.get('returnTo'));

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    clearErrors,
    formState: { errors, isDirty, submitCount },
  } = useForm<TaskIntakeValues>({
    resolver: zodResolver(taskIntakeSchema),
    defaultValues: DEFAULT_VALUES,
    // El foco al primer campo inválido lo decide `useInvalidSubmitFocus` (R4).
    shouldFocusError: false,
  });
  const executionMode = watch('executionMode');
  const recipientType = watch('recipientType');
  const showVisit = requiresVisit(executionMode);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Sin visita no hay seguimiento que elegir.
  useEffect(() => {
    if (!showVisit) setFollowUpAction(null);
  }, [showVisit]);

  // «Vence» solo existe con «Con fecha límite»: al salir de ese modo se limpia su valor y su error.
  useEffect(() => {
    if (executionMode === TaskExecutionMode.DUE_DATE) return;
    setValue('dueAt', '');
    clearErrors('dueAt');
  }, [clearErrors, executionMode, setValue]);

  // R4: solo los campos que se ven; un campo oculto no entra en el resumen.
  const errorItems = collectErrorItems(errors, taskErrorFields(executionMode, recipientType));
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

  // «Cancelar» y la salida sin cambios vuelven al origen (sin `taskId` si era la bandeja).
  const cancelHref = useMemo(() => {
    if (!returnTo) return TASKS_PATH;
    const { path, query } = splitPathAndQuery(returnTo);
    return path === TASKS_PATH
      ? withSearchParams(path, mergeUrlSearchParams(query, { taskId: null }))
      : returnTo;
  }, [returnTo]);

  const replaceTo = (href: string) => {
    if (splitPathAndQuery(href).path === TASKS_PATH) requestArrivalFocus();
    router.replace(href);
  };

  const cancel = () => guardLeave(() => replaceTo(cancelHref));

  const submit = handleSubmit(
    async (values) => {
      if (submittingRef.current) return;
      setAttempted(true);
      setSubmitError(null);
      setAlreadyCreated(false);

      // La fecha se escribe y se guarda en la hora de la empresa; una hora que el cambio de horario
      // salta se avisa en el campo y no se envía.
      const dueAt =
        values.executionMode === TaskExecutionMode.DUE_DATE && values.dueAt?.trim()
          ? dateTimeLocalToExactZonedIso(values.dueAt, timeZone)
          : null;
      if (dueAt === undefined) {
        setError('dueAt', { type: 'validate', message: NONEXISTENT_TIME_MESSAGE });
        markAttempt();
        return;
      }

      // El destinatario de área usa el catálogo fijo; el de usuario fija su etiqueta en el buscador.
      const recipientLabel = INTERNAL_RECIPIENT_TYPES.includes(values.recipientType)
        ? values.recipientType === TaskRecipientType.INTERNAL_USER
          ? values.recipientLabel?.trim() || null
          : (INTERNAL_AREA_OPTIONS.find((option) => option.value === values.recipientRefId)
              ?.label ?? null)
        : values.recipientLabel?.trim() || null;

      const payload: CreateOperationalTaskDto = {
        type: values.type,
        priority: values.priority,
        title: values.title.trim(),
        originContext,
        ticketId: linkedTicketId,
        responsibleType: TaskResponsibleType.USER,
        responsibleRefId: values.responsibleRefId,
        recipientType: values.recipientType,
        recipientRefId: values.recipientRefId?.trim() ? values.recipientRefId.trim() : null,
        recipientLabel,
        executionMode: values.executionMode,
        dueAt,
        scheduledRequired: requiresVisit(values.executionMode),
      };

      submittingRef.current = true;
      setIsSubmitting(true);
      try {
        const createdTask = (createdTaskRef.current ??= await tasksApi.create(
          payload,
          ensureIdempotencyKey(idempotencyKeyRef),
        ));

        let destination: string;
        if (requiresVisit(values.executionMode) && followUpAction) {
          const result = await createTaskVisitRequestAndRoute({
            taskId: createdTask.id,
            taskType: createdTask.type,
            title: createdTask.title,
            ticketId: createdTask.ticketId ?? null,
            municipality: null,
            address: null,
            nextAction: followUpAction,
          });
          destination = result.href;
        } else {
          // D-A3: el detalle abierto en la bandeja es la confirmación. D5-3: desde un caso se abre
          // en la bandeja por defecto, no en el caso.
          const { path, query } = splitPathAndQuery(
            returnTo && splitPathAndQuery(returnTo).path === TASKS_PATH ? returnTo : TASKS_PATH,
          );
          destination = withSearchParams(
            path,
            mergeUrlSearchParams(query, { taskId: createdTask.id }),
          );
        }

        // R6: la pantalla cambia, así que el aviso es un Toast (sobrevive a la navegación).
        toast({ title: 'Tarea creada.' });
        setSaved(true);
        leaveAfterSave(() => router.replace(destination));
      } catch (error) {
        // Con la tarea ya creada, salir pide confirmación aunque no haya cambios nuevos.
        if (createdTaskRef.current) setPartial(true);
        // La tarea de un intento anterior sí existe: no es un fallo de este envío.
        const conflict = error instanceof ApiError && error.code === 'IDEMPOTENCY_CONFLICT';
        setAlreadyCreated(conflict);
        setSubmitError(conflict ? mapSchedulingError(error) : mapOperationsError(error));
      } finally {
        submittingRef.current = false;
        setIsSubmitting(false);
      }
    },
    () => markAttempt(),
  );

  const dirty = (isDirty || followUpAction !== null || partial) && !saved;

  return (
    <div className="space-y-6">
      <PageHeader
        headingId={headingId}
        headingRef={headingRef}
        title="Nueva tarea"
        description="Registra el trabajo, a quién se asigna y para quién es. Los campos con * son obligatorios."
      />
      <FormPage
        id={formId}
        labelledBy={headingId}
        dirty={dirty}
        busy={isSubmitting}
        onSubmit={(event) => void submit(event)}
        actions={
          <FormActionBar
            message={dirty ? 'Cambios sin guardar' : ''}
            secondary={
              <Button type="button" variant="secondary" disabled={isSubmitting} onClick={cancel}>
                Cancelar
              </Button>
            }
            primary={
              <Button type="submit" variant="primary" loading={isSubmitting}>
                {partial ? 'Continuar' : 'Crear tarea'}
              </Button>
            }
          />
        }
      >
        <FormErrorSummary errors={errorItems} attempted={attempted} ref={summaryRef} />
        {linkedTicketId && fromAssurance ? (
          <Alert variant="primary" icon={<Info />} live="polite">
            <AlertTitle as="p">Tarea vinculada a un caso</AlertTitle>
            <AlertDescription>
              El formulario quedó prellenado para crear una tarea asociada al caso de la mesa de
              ayuda.
            </AlertDescription>
          </Alert>
        ) : null}
        {submitError ? (
          <Alert variant="error">
            <AlertTitle as="p">
              {alreadyCreated
                ? 'La tarea ya existe'
                : partial
                  ? 'La tarea se creó, pero no se pudo seguir con la visita'
                  : 'No se pudo crear la tarea'}
            </AlertTitle>
            <AlertDescription>{submitError}</AlertDescription>
          </Alert>
        ) : null}

        <FormPageSection titleAs="h2" title="Datos de la tarea">
          <TaskCoreFields
            parts="task"
            control={control}
            register={register}
            watch={watch}
            setValue={setValue}
            errors={errors}
            internalAreaOptions={INTERNAL_AREA_OPTIONS}
            disabled={isSubmitting || partial}
          />
        </FormPageSection>

        <FormPageSection
          titleAs="h2"
          title="Responsable y destinatario"
          description="Quién hace la tarea y para quién es. Son personas distintas, aunque a veces coincidan."
        >
          <TaskCoreFields
            parts="responsible"
            control={control}
            register={register}
            watch={watch}
            setValue={setValue}
            errors={errors}
            internalAreaOptions={INTERNAL_AREA_OPTIONS}
            disabled={isSubmitting || partial}
          />
        </FormPageSection>

        {showVisit ? (
          <FormPageSection
            titleAs="h2"
            title="Visita"
            description="Esta tarea requiere coordinar una visita. Después de crearla, elige cómo seguir."
          >
            <div className="space-y-2 md:col-span-2">
              <SegmentedControl
                shape="pill"
                aria-label="Cómo seguir después de crear la tarea"
                aria-describedby={`${formId}-follow-up-help`}
                value={followUpAction ?? ''}
                onValueChange={(value) => setFollowUpAction(value as VisitRequestNextAction)}
                options={[
                  { value: 'schedule-now', label: 'Agendar ahora' },
                  { value: 'send-to-pending', label: 'Enviar a pendientes' },
                ]}
              />
              <p
                id={`${formId}-follow-up-help`}
                className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
              >
                Si no eliges, la tarea se crea sin solicitud de visita.
              </p>
            </div>
          </FormPageSection>
        ) : null}
      </FormPage>
    </div>
  );
}
